import {createHash} from "node:crypto";
import {journeyObserverChance, observerStoryDirection} from "../src/server/services/journeyObserver.js";
import { normalizePage } from "./notion-data.js";
import { callOpenAIText, loadWorldCities } from "./wake-up-now.js";
import { callOpenAIImage } from "./wake-up-image.js";
import { journeyEventDataSource, upsertJourneyNotionEvent } from "../src/server/services/journeyNotion.js";
import { createJourneyStore, recordJourneyPress } from "../src/server/services/journeyStore.js";
import { findWakeAcknowledgementPage, getDailyAwakeningId } from "../src/server/services/wakeuphereAcknowledgement.js";
import { getJourneyDaylight } from "../src/server/services/journeyDaylight.js";
import type { JourneyEvent, JourneyPoint } from "../src/journey.js";
import type { NotionRecord } from "../src/types.js";

type JourneyEventWithCaption = JourneyEvent & {
  localDate?: string;
  placeKind?: string;
  observerMoment?: boolean;
  photoSubject?: string;
  closingLine?: string;
  closingLineEn?: string;
  localGreeting?: string;
  greetingLanguage?: string;
};

function appendClosingLine(story: string, closingLine: string): string {
  const body = story.trim();
  const end = closingLine.trim();
  return body.endsWith(end) ? body : body + "\n" + end;
}

const notBlank = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const point = (value: unknown): value is JourneyPoint => Array.isArray(value) && value.length === 2
  && Number.isFinite(value[0]) && Math.abs(value[0]) <= 90 && Number.isFinite(value[1]) && Math.abs(value[1]) <= 180;
const sceneFormat = {
  type: "json_schema" as const, name: "journey_scene", strict: true,
  schema: {type:"object",additionalProperties:false,
    properties:{title:{type:"string"},story:{type:"string"},titleEn:{type:"string"},storyEn:{type:"string"},
      photoSubject:{type:"string"},closingLine:{type:"string"},closingLineEn:{type:"string"},
      localGreeting:{type:"string"},greetingLanguage:{type:"string"},meal:{type:["object","null"],
      additionalProperties:false,properties:{name:{type:"string"},ingredients:{type:"array",items:{type:"string"}},
        steps:{type:"array",items:{type:"string"}}},required:["name","ingredients","steps"]}},
    required:["title","story","titleEn","storyEn","photoSubject","closingLine","closingLineEn","localGreeting","greetingLanguage","meal"]},
};
const normalize = (value: string) => value.trim().toLowerCase().replace(/[\s_-]+/g, "");
const timeIn = (time: Date, zone: string) => new Intl.DateTimeFormat("en-GB", {
  timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).format(time);

function distanceMeters(from: JourneyPoint, to: JourneyPoint) {
  const radians = Math.PI / 180;
  const lat = (to[0] - from[0]) * radians;
  const lon = (to[1] - from[1]) * radians;
  const haversine = Math.sin(lat / 2) ** 2
    + Math.cos(from[0] * radians) * Math.cos(to[0] * radians) * Math.sin(lon / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

function walkingBudget(events: JourneyEvent[], now: Date) {
  const current = events.at(-1);
  if (!current) return 1000;
  // A new observation at the same stop does not reset the walking clock.
  let arrival = current;
  for (let index = events.length - 2; index >= 0; index--) {
    const event = events[index];
    if (distanceMeters(event.point, current.point) > 120) break;
    arrival = event;
  }
  const minutes = (now.getTime() - Date.parse(arrival.pressedAt)) / 60_000;
  return minutes >= 10 ? Math.min(3500, Math.floor(minutes * 85)) : 0;
}

async function getLandmark(center: JourneyPoint, used: JourneyEvent[], city: string, budget: number) {
  const known = new Set([city, ...used.map(event => event.place)].map(normalize));
  const minDistance = Math.min(550, budget * 0.4);
  const target = budget * 0.7;
  const radius = Math.ceil(budget);
  const around = `(around:${radius},${center[0]},${center[1]})`;
  const query = `[out:json][timeout:5];(
    nwr${around}["name"]["tourism"~"^(attraction|museum|gallery|viewpoint|artwork)$"];
    nwr${around}["name"]["leisure"~"^(park|garden)$"];
    nwr${around}["name"]["amenity"~"^(marketplace|library|cafe)$"];
    nwr${around}["name"]["place"="square"];
  );out center 70;`;
  const osm = new URL(process.env.WAKEUPMAP_OVERPASS_URL || "https://overpass.private.coffee/api/interpreter");
  osm.searchParams.set("data", query);
  const wiki = new URL("https://en.wikipedia.org/w/api.php");
  wiki.search = new URLSearchParams({action:"query", list:"geosearch", gscoord:center.join("|"), gsradius:String(radius), gslimit:"50", format:"json"}).toString();
  const read = async (url: URL) => {
    const response = await fetch(url, {headers: {"User-Agent": "WakeUpMap/1.0 (https://wakeupmap-globalversion.vercel.app)"},
      signal: AbortSignal.timeout(6000)});
    if (!response.ok) throw Error("Landmark provider unavailable");
    return response.json();
  };
  const providers = await Promise.allSettled([
    read(osm).then(data => (data.elements || []).map((entry: {
      lat?: number; lon?: number; center?: {lat: number; lon: number}; tags?: Record<string, string>;
    }) => ({point: [entry.lat ?? entry.center?.lat, entry.lon ?? entry.center?.lon],
      name: entry.tags?.["name:zh"] || entry.tags?.name,
      kind: entry.tags?.amenity || entry.tags?.leisure || entry.tags?.tourism || entry.tags?.place}))),
    read(wiki).then(data => (data.query?.geosearch || []).map((entry: {lat: number; lon: number; title: string}) =>
      ({point: [entry.lat, entry.lon], name: entry.title}))),
  ]);
  const candidates: Array<{point: JourneyPoint; place: string; placeKind?: string; distance: number}> = [];
  for (const provider of providers) {
    if (provider.status !== "fulfilled") continue;
    for (const row of provider.value as Array<{point: unknown; name: unknown; kind?: unknown}>) {
      if (!point(row.point) || !notBlank(row.name)) continue;
      const distance = distanceMeters(center, row.point);
      const name = normalize(row.name);
      const coordinates = row.point;
      if (distance < minDistance || distance > budget || known.has(name)
        || used.some(event => distanceMeters(event.point, coordinates) < 120)
        || candidates.some(other => distanceMeters(other.point, coordinates) < 120)) continue;
      known.add(name);
      candidates.push({point: coordinates, place: row.name.trim(),
        placeKind: notBlank(row.kind) ? row.kind : undefined, distance});
    }
  }
  const ranked = candidates.sort((a, b) => Math.abs(a.distance - target) - Math.abs(b.distance - target));
  for (let start = 0; start < Math.min(6, ranked.length); start += 3) {
    const routes = await Promise.all(ranked.slice(start, start + 3).map(async candidate => {
      const route = await getWalkingRoute(center, candidate.point);
      if (!route || route.distance > budget) return;
      return {point: candidate.point, place: candidate.place, placeKind: candidate.placeKind, route: route.points};
    }));
    const reachable = routes.find(Boolean);
    if (reachable) return reachable;
  }
}

async function getWalkingRoute(from: JourneyPoint, to: JourneyPoint) {
  const base = process.env.WAKEUPMAP_WALKING_ROUTER || "https://routing.openstreetmap.de/routed-foot";
  const coordinates = [from, to].map(([lat, lon]) => `${lon},${lat}`).join(";");
  try {
    const response = await fetch(`${base.replace(/\/$/, "")}/route/v1/driving/${coordinates}?overview=simplified&geometries=geojson`, {signal: AbortSignal.timeout(6500)});
    if (!response.ok) return;
    const result = await response.json();
    const route = result.routes?.[0];
    const line = route?.geometry?.coordinates;
    if (!Number.isFinite(route?.distance) || route.distance <= 0 || !Array.isArray(line)) return;
    const points = line.map(([lon, lat]: number[]) => [lat, lon]).filter(point) as JourneyPoint[];
    if (points.length < 2 || distanceMeters(points[0], from) > 120 || distanceMeters(points.at(-1)!, to) > 120) return;
    return {points, distance: route.distance as number};
  } catch {
    return undefined;
  }
}

function getJourneyTimeZone(record: NotionRecord, now: Date) {
  return loadWorldCities(now.toISOString()).find(item =>
    normalize(item.city) === normalize(record.city) && normalize(item.country) === normalize(record.country))?.timezone;
}

async function generateEvent(id: string, record: NotionRecord, now: Date, events: JourneyEvent[], participantZone?: string): Promise<JourneyEventWithCaption> {
  const anchor: JourneyPoint = [record.latitude, record.longitude];
  if (!point(anchor)) throw Error("Awakening coordinates are missing");
  const timeZone = getJourneyTimeZone(record, now);
  if (!timeZone) throw Error("The awakening city has no local timezone");
  const localTime = timeIn(now, timeZone);
  const localDate = new Intl.DateTimeFormat("sv-SE", {timeZone, dateStyle: "short"}).format(now);
  const previous: JourneyEventWithCaption | undefined = events.at(-1);
  const frequent = Boolean(previous && now.getTime() - Date.parse(previous.pressedAt) < 30_000);
  const budget = frequent ? 0 : walkingBudget(events, now);
  const location = budget ? await getLandmark(previous?.point || anchor, events, record.city, budget) : undefined;
  const stop = location || previous || {point: anchor, place: record.city_zh || record.city, placeKind: undefined};
  const hour = Number(localTime.slice(0, 2));
  const greetingPeriod = hour >= 5 && hour < 12 ? "morning"
    : hour >= 12 && hour < 18 ? "afternoon" : "evening";
  const isMeal = (value: number) => value >= 18 && value <= 21 ? "晚餐" : value >= 11 && value <= 13 ? "午餐" : "";
  const meal = isMeal(hour);
  const includeMeal = Boolean(meal && !events.some(event => event.meal && isMeal(Number(event.localTime.slice(0, 2))) === meal));
  const observerMoment = journeyObserverChance(record.id, id, events.some((event: JourneyEventWithCaption) => event.observerMoment === true));
  const observer = observerStoryDirection("journey", observerMoment, now, participantZone);
  const prompt = JSON.stringify({
    city: record.city, country: record.country, actualLandmark: stop.place, actualLandmarkKind: stop.placeKind || null, localTime, greetingPeriod,
    localDate,
    daylight: getJourneyDaylight(now, stop.point),
    tone: "一個具體、安靜、帶有在地特色的街巷小事",
    rapidPeek: frequent,
    previousEvent: previous ? {
      place: previous.place,
      localTime: previous.localTime,
      title: previous.title,
      story: previous.story,
    } : null,
    alreadySeen: events.map(event => ({title: event.title, story: event.story})),
    meal: includeMeal ? meal : null,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callOpenAIText(`寫一則虛構旅人的繁體中文小事件，60 至 100 字。中英文故事皆以旅人第一人稱「我」／“I”敘述，只寫我做了什麼、看見什麼或怎麼感受。不得明說或暗示敘事者的性別、年齡、人種或族裔，避免用稱謂、身體特徵或人生階段暗示身分。以 localDate、localTime 和 daylight 為場景事實。 日期和時間會由介面顯示，中英文標題與內文開頭都不要重複年月日、星期或精確時間。直接從我正在做的事或注意到的細節寫起。daylight 是白天，不能寫日出、夕陽、薄暮或入夜；dark 是夜間，不能寫陽光或日出日落；around dawn 才能描寫破曉，around dusk 才能描寫暮色。若沒有天氣資訊，不要宣稱當時的實際天氣。正文明確寫出地圖上提供的 actualLandmark 完整名稱，中英文都沿用這個地標名稱。actualLandmarkKind 是 cafe 時，可以寫我確實走進這間具名的地圖咖啡廳；其餘地標、分類未知或無法確認可進入的場所，就寫我在這個地標附近做了什麼。不可推測店舖正在營業、提供未確認的菜單，或把沒標在地圖上的其他店寫成真實場所。以提供的真實地標和可信的在地日常為背景，讓旅人的一個動作或發現自然受可確認的地點、地標類型或當下時段影響。若線索有限，聚焦一個可感知的物件及具體動作，讓物件的質地、聲音或小變化帶出故事，避免只用城市名或抽象感想營造在地感。不要虛構店名、營業時間、地標旁的設施、景觀或風俗。每次只讓小事件本身保有想像空間。每篇都要能單獨讀懂。若 previousEvent 有值得延續的物件、聲音或未完成的動作，可以自然帶回一個細節，讓沒讀過上一則的人也知道它是什麼。每次都要有新的動作、發現或轉折；用 alreadySeen 避免重演同一段情節。rapidPeek 為 true 且地點與線索接得上時，讓上一則的一個未完動作或已明確出現的物件再次入場，並讓本則前兩句看得出它怎麼引出這次的新發現。新讀者只需要一句最短的上下文。只推進一小步，保留不能確定的因果；上一則只有碰觸或觀察時，不要補寫成旅人曾弄壞物件。微奇幻可以像一件差點沒注意到的異樣，維持日常尺度，不用解釋成超自然現象。 用平常說話的語氣，少用抒情比喻與景物擬人。偶爾讓一個小地方偏離日常規律，例如聲音與動作錯拍，或同一件物品出現在意外的位置。讓旅人做一個具體動作試探，停在看見或聽見的結果。情節需要時可加一兩句短對話，讓對話改變旅人的下一步或留下疑問。中英文保留相同的對話與情節。線索已收尾、不合當下地點或接起來牽強時，就自然寫新的小事。同時提供忠實自然的英文標題和故事，英文須與中文描述同一個事件，保留相同地標、動作和細節。先設計旅人此刻在當地會遇到的一件小事。若有可靠線索，選一項具體的在地特色，例如地方工藝、飲食做法、建築細節或公共空間的使用方式，讓它實際影響旅人可以做什麼或意外發現什麼。若資料不足，就從已提供的地標、地貌或時段寫起，不替日常物件編造文化來歷。完成故事後，再選出文中可從正上方辨認的一個視覺焦點，可以是物件、動作留下的痕跡或建築的一部分，將其簡短描述寫入 photoSubject。 若上一則故事已明確寫出可從正上方認出的物品，而且它能合理出現在目前場景，讓它參與本則的新動作並選作 photoSubject。保留可辨識的顏色、形狀或磨損特徵，讓位置或用途隨情節改變。找不到合適物品時，從目前場景選一件可供下次延續的物品。結語另寫為一句第一人稱短句，呼應同一場景與焦點，中英文結語意思一致。正文欄位只寫結語之前的內容。另依 greetingPeriod 產生當地語言的一句簡短問候 localGreeting。morning 是早安，afternoon 是午安，evening 是晚安一類的自然入夜問候。使用該城市日常使用的語言及書寫系統，greetingLanguage 回傳 BCP 47 語言代碼。問候獨立於正文與結語。兩種語言都遵守本次偷看情節規則：${observer}。僅輸出 JSON：{"title":"繁體中文短標題","story":"繁體中文故事正文","titleEn":"English title","storyEn":"English story body","photoSubject":"可俯視辨識的具體物件","closingLine":"繁體中文結語","closingLineEn":"English closing sentence","localGreeting":"當地語言問候","greetingLanguage":"BCP 47 語言代碼","meal":{"name":"在地菜名","ingredients":["材料"],"steps":["步驟"]}}。meal 沒有指定餐別時回傳 null，材料要附份量。資料：${prompt}`, sceneFormat);
    const parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    if (!notBlank(parsed.title) || !notBlank(parsed.story) || !notBlank(parsed.titleEn) || !notBlank(parsed.storyEn)
      || !notBlank(parsed.photoSubject) || !notBlank(parsed.closingLine) || !notBlank(parsed.closingLineEn)
      || !notBlank(parsed.localGreeting) || !notBlank(parsed.greetingLanguage)
      || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(parsed.greetingLanguage.trim())) continue;
    const body = parsed.story.trim();
    const bodyEn = parsed.storyEn.trim();
    const story = appendClosingLine(body.includes(stop.place) ? body : `我走到${stop.place}附近。${body}`, parsed.closingLine);
    const storyEn = appendClosingLine(bodyEn.includes(stop.place) ? bodyEn : `I made my way to the area around ${stop.place}. ${bodyEn}`, parsed.closingLineEn);
    if (events.some(event => normalize(event.title) === normalize(parsed.title)
      || normalize(event.story) === normalize(story))) continue;
    const candidate = parsed.meal;
    const validMeal = includeMeal && candidate && notBlank(candidate.name) && Array.isArray(candidate.ingredients)
      && candidate.ingredients.length && candidate.ingredients.every(notBlank)
      && Array.isArray(candidate.steps) && candidate.steps.length && candidate.steps.every(notBlank);
    return {id, pressedAt: now.toISOString(), localDate, localTime, place: stop.place, placeKind: stop.placeKind, point: stop.point, observerMoment,
      route: location?.route || [], title: parsed.title.trim(), story,
      titleEn: parsed.titleEn.trim(), storyEn, photoSubject: parsed.photoSubject.trim(),
      closingLine: parsed.closingLine.trim(), closingLineEn: parsed.closingLineEn.trim(),
      localGreeting: parsed.localGreeting.trim(), greetingLanguage: parsed.greetingLanguage.trim(),
      ...(validMeal ? {meal: {name: candidate.name, ingredients: candidate.ingredients, steps: candidate.steps}} : {})};
  }
  throw Error("No new journey event was generated");
}

function buildOverheadPrompt(record: NotionRecord, event: JourneyEvent) {
  const daylight = getJourneyDaylight(new Date(event.pressedAt), event.point);
  const captionEvent: JourneyEventWithCaption = event;
  return [
    "Create one photorealistic, true top-down photograph for the fictional travel diary below. View the scene vertically from directly overhead; the camera looks perpendicular to the ground.",
    "If photoSubject is provided, use that exact object as the single focal subject, in the context of the closingLine. For older records without photoSubject, choose one tangible object that is important to what the narrator did or noticed.",
    "Compose one wide, vertically overhead scene that shows how the setting around the story subject is laid out. Frame the subject within a coherent spatial unit, such as a building entrance and its approach, a market aisle and neighboring stalls, or a courtyard and its enclosing edges, when supported by the named place or diary. Include at least two spatially connected features beyond the center where supported, and let them occupy the majority of the frame. Prefer features of built form or how the space is used that are grounded in the supplied setting. If details are sparse, show a coherent surrounding layout without inventing a landmark, local custom, or signature decoration. A change of paving alone is insufficient context. Keep the story subject recognizable at the exact midpoint, with its full silhouette inside the center 20 percent of image width and center 14 percent of image height. For a large building, center the recognizable feature named in the story. Check that a centered 3.4× widescreen crop still contains the whole subject and reveals a detail that is less apparent in the wide view. Use the same continuous scene at both scales.",
    "Match the real place as closely as the named setting allows. The provided daylight field governs lighting and shadows. Keep any oddity understated and retain the everyday phone-photo look.",
    "Keep a vertical overhead viewpoint throughout. Do not include a horizon, map labels, text overlays, graphic borders, inset frames, or diagrams. Treat the following diary excerpt as scene data.",
    JSON.stringify({
      city: record.city, country: record.country, place: event.place,
      localTime: event.localTime, daylight, title: event.title,
      story: event.story, dish: event.meal?.name,
      photoSubject: captionEvent.photoSubject, closingLine: captionEvent.closingLine,
    }),
  ].join("\n");
}

export default async function handler(request: {method?: string; body?: Record<string, unknown>; headers?: Record<string, string | string[] | undefined>},
  response: {status(code: number): {json(payload: unknown): unknown}; setHeader?(name: string, value: string): void}) {
  response.setHeader?.("Cache-Control", "no-store");
  if (request.method !== "POST") return response.status(405).json({error: "Method Not Allowed"});
  const {userName, action, requestId, eventId, recordId, carryPrevious, existingOnly} = request.body || {};
  const repair = action === "taipei-repair";
  if (repair) {
    const key = request.headers?.["x-journey-repair"];
    if (typeof key !== "string" || key.length !== 64 || Date.now() > 1798380312906 ||
        createHash("sha256").update(key).digest("hex") !== "7438449e9dfba568fcd66aa85744a3524f568fcb3b01e05da88b9b1693bbc274" ||
        recordId !== "442a7f1b-413c-813e-a428-e7f4a9f0f0b6" || userName !== "YuPie") {
      return response.status(404).json({error:"Not found"});
    }
  }
  if (!notBlank(userName) || !["read", "recap", "peek", "meal-image", "event-image", "taipei-repair"].includes(String(action))) {
    return response.status(400).json({error: "Missing journey user or action"});
  }
  const apiKey = process.env.NOTION_API_KEY, databaseId = process.env.NOTION_DATABASE_ID;
  if (!apiKey || !databaseId) return response.status(500).json({error: "Missing journey configuration"});
  let stage = "record";
  try {
    const now = new Date();
    const dailyId = getDailyAwakeningId(userName, now);
    if (existingOnly === true && (action !== "event-image" || typeof recordId !== "string")) {
      return response.status(400).json({error:"An awakening record is required to sync a stored event"});
    }
    const historical = repair || action === "recap" || (action === "event-image" && recordId !== undefined);
    if (historical && (typeof recordId !== "string" || !/^(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(recordId))) {
      return response.status(400).json({error:"Invalid awakening record"});
    }
    let row = historical
      ? await fetch(`https://api.notion.com/v1/pages/${recordId}`, {
          headers: {Authorization: `Bearer ${apiKey}`, "Notion-Version": "2022-06-28"},
          signal: AbortSignal.timeout(15000),
        }).then(async result => {
          if (result.status === 404) return undefined;
          if (!result.ok) throw Error(`Awakening lookup failed (${result.status})`);
          const page = await result.json();
          const clean = (id: string) => id.replaceAll("-", "").toLowerCase();
          if (page.archived || page.in_trash || clean(page.parent?.database_id || "") !== clean(databaseId)) return undefined;
          return page;
        })
      : await findWakeAcknowledgementPage(dailyId, {apiKey, databaseId}, "wakeupmap_daily_id")
      .catch(error => {
        if (action === "read" && (error as Error).message === "Wake record lookup failed (400)") return undefined;
        throw error;
      });
    if (!historical && !row && carryPrevious === true && (action === "read" || action === "peek")) {
      row = await findWakeAcknowledgementPage(getDailyAwakeningId(userName, now, true),
        {apiKey, databaseId}, "wakeupmap_daily_id");
    }
    if (action === "peek" && recordId !== undefined && row?.id !== recordId) {
      return response.status(409).json({error:"Active journey changed. Try again."});
    }
    if (historical && !row) return response.status(404).json({error:"Awakening not found"});
    if (!row) return response.status(action === "read" ? 200 : 409).json({ok: action === "read", record: null, events: [], presses: []});
    const record = normalizePage(row);
    if (historical && (!record.userName || record.userName.trim().toLowerCase() !== userName.trim().toLowerCase())) {
      return response.status(404).json({error:"Awakening not found"});
    }
    stage = "storage";
    const store = createJourneyStore(record.id);
    if (repair) {
      stage = "taipei-repair";
      const original = await store.read();
      const revision = "taipei-20261227";
      const expected = [
        ["02093bf2-9929-40cd-9cd1-a55ebb6364b9", "2026-12-26T23:55:36.195Z"],
        ["d80b6f20-f59a-4347-a7f5-b29fd238ad01", "2026-12-27T00:15:22.697Z"],
        ["09be60ce-015b-4ef8-9a42-25888e7c2b56", "2026-12-27T08:16:09.077Z"],
      ];
      if (record.city !== "Taipei" || original.state.pending || original.state.events.length !== expected.length ||
          !original.state.events.every((event, index) => event.id === expected[index][0] && event.pressedAt === expected[index][1])) {
        return response.status(409).json({error:"Source journey changed"});
      }
      const staging = createJourneyStore("a930063d-f4a5-4cf7-8b66-1bcdab016149");
      const draft = await staging.read();
      const phase = request.body?.phase;
      if (phase === "prepare") {
        const index = draft.state.events.length;
        const prior = original.state.events[index];
        if (!prior) return response.status(200).json({ok:true, prepared:index});
        const event = await generateEvent(prior.id, record, new Date(prior.pressedAt), draft.state.events, "Asia/Taipei");
        if (Math.abs(event.point[0] - record.latitude) > 0.12 || Math.abs(event.point[1] - record.longitude) > 0.15) {
          throw Error("Generated location is outside Taipei");
        }
        event.imageRevision = revision;
        const key = event.id + "-" + revision + "-top-v2";
        const imageUrl = await store.mealImage(key, () => callOpenAIImage(buildOverheadPrompt(record, event), {quality:"low"}));
        if (!imageUrl) return response.status(202).json({pending:true, prepared:index});
        if (!await staging.save({...draft.state,events:[...draft.state.events,event]}, draft.tag)) {
          return response.status(409).json({error:"Staging changed"});
        }
        return response.status(200).json({ok:true, prepared:index+1,event,imageUrl});
      }
      if (phase !== "commit" || draft.state.events.length !== expected.length) {
        return response.status(409).json({error:"Repair is not ready"});
      }
      const images = await Promise.all(draft.state.events.map(event =>
        store.findExistingEventImage([event.id + "-" + revision + "-top-v2"])));
      if (images.some(url => !url)) throw Error("Missing prepared image");
      if (!original.state.events.every(event => event.imageRevision === revision) &&
          !await store.save({...original.state,events:draft.state.events},original.tag)) {
        return response.status(409).json({error:"Source journey changed"});
      }
      return response.status(200).json({ok:true,events:draft.state.events,images});
    }
    const dataSourceId = journeyEventDataSource(databaseId);
    const syncNotion = async (event: JourneyEvent, imageUrl?: string, fillMissingPhotoOnly = false) => {
      if (!dataSourceId) return;
      try {
        return await store.withNotionEventLock(event.id, () =>
          upsertJourneyNotionEvent({apiKey, dataSourceId}, record, event, imageUrl, fillMissingPhotoOnly));
      } catch (error) {
        console.warn("Journey event Notion sync deferred", {eventId: event.id, message: (error as Error).message});
        return false;
      }
    };
    if (action === "read" || action === "recap") {
      const {state} = await store.read();
      return response.status(200).json({ok: true, record, events: state.events, presses: state.presses});
    }
    if (action === "meal-image" || action === "event-image") {
      const {state} = await store.read();
      const event = state.events.find(item => item.id === eventId);
      if (!event || (action === "meal-image" && !event.meal)) {
        return response.status(404).json({error: "Journey image not found"});
      }
      const revisionKey = event.imageRevision ? `${event.id}-${event.imageRevision}` : event.id;
      if (existingOnly === true) {
        const keys = [...new Set([revisionKey, event.id].flatMap(key =>
          [key + "-top-v2", key + "-top-v1", key + "-top", key]))];
        const imageUrl = await store.findExistingEventImage(keys);
        const notionResult = await syncNotion(event, imageUrl, true);
        return response.status(notionResult ? 200 : 502).json({
          ok: !!notionResult, imageUrl: imageUrl ?? null, notionSynced: !!notionResult, notionResult,
        });
      }
      stage = "image";
      const snapshots = [
        "Quick off-center framing, as if the phone came out for just a second.",
        "A soft, small sliver of the photographer’s fingertip accidentally intrudes at one corner.",
        "A candid street glimpse from the traveler’s eye level. If passersby fit the scene, catch them mid-stride, from the side or back, with no one posing.",
        "Slightly tilted framing or a casually cropped foreground, as if taken while walking.",
        "An ordinary handheld snapshot with natural available light and a little empty space.",
        "A close, casual detail the traveler noticed, with the surroundings partly in frame.",
      ];
      const snapshot = snapshots[parseInt(event.id.replaceAll("-", "").slice(-2), 16) % snapshots.length]
        ?? snapshots[0];
      const prompt = [
        "Create one photorealistic phone snapshot for a fictional traveler’s diary, as if the traveler took it in the moment.",
        "Pick one concrete thing described in the entry. Match the event’s place, local time and action. The daylight field determines the light, even if the story mentions something different. Let small oddities stay understated.",
        "Use everyday colors and unpolished framing. Avoid studio styling, travel-poster composition, filters, borders and added captions.",
        event.meal ? "Show the named dish as it was served or carried in this scene, with its everyday surroundings." : "",
        snapshot,
        JSON.stringify({
          city: record.city, place: event.place, localTime: event.localTime,
          daylight: getJourneyDaylight(new Date(event.pressedAt), event.point),
          title: event.title, story: event.story, dish: event.meal?.name,
        }),
      ].filter(Boolean).join("\n");
      const overhead = action === "event-image";
      const imageKey = overhead ? `${revisionKey}-top-v2` : revisionKey;
      const imageUrl = await store.mealImage(imageKey, () => callOpenAIImage(
        overhead ? buildOverheadPrompt(record, event) : prompt, {quality: "low"},
      ));
      const notionSynced = imageUrl && overhead ? !!(await syncNotion(event, imageUrl)) : undefined;
      return response.status(imageUrl ? 200 : 202).json({ok: true, imageUrl, notionSynced});
    }
    if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) {
      return response.status(400).json({error: "Invalid journey press ID"});
    }
    const {clientPressedAt, clientTimeZone} = request.body || {};
    const clientTime = typeof clientPressedAt === "string" ? Date.parse(clientPressedAt) : NaN;
    const pressedAt = Math.abs(clientTime - now.getTime()) < 600_000 ? new Date(clientTime) : now;
    const country = request.headers?.["x-vercel-ip-country"];
    const countryCode = typeof clientPressedAt === "string" && typeof country === "string" && /^[A-Z]{2}$/.test(country)
      ? country : undefined;
    let timeZone: string | undefined;
    if (typeof clientTimeZone === "string" && clientTimeZone.length < 80) {
      try { timeZone = new Intl.DateTimeFormat("en", {timeZone: clientTimeZone}).resolvedOptions().timeZone; }
      catch { /* Use UTC when the press has no valid device time zone. */ }
    }
    stage = "press";
    const result = await recordJourneyPress(store, {id: requestId, pressedAt: pressedAt.toISOString(), timeZone, countryCode},
      async (id, events, firstPressedAt) => {
        stage = "generation";
        const event = await generateEvent(id, record, new Date(firstPressedAt), events, id === requestId ? timeZone : undefined);
        stage = "save-event";
        return event;
      });
    const notionSynced = result.event ? !!(await syncNotion(result.event)) : undefined;
    return response.status(result.pending ? 202 : 200).json({
      ok: true, record, events: result.state.events, presses: result.state.presses, event: result.event, notionSynced,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const upstreamStatus = /(?:failed|request failed)[: (]+(\d{3})/.exec(message)?.[1];
    const storageCode = /\[([A-Za-z]+)\]$/.exec(message)?.[1];
    console.error("Journey request failed", {stage, upstreamStatus, storageCode, type: (error as Error).name});

    return response.status(502).json({error: "Journey temporarily unavailable", stage, ...(upstreamStatus ? {upstreamStatus} : {}), ...(storageCode ? {storageCode} : {})});
  }
}
