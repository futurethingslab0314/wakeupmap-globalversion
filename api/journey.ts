import { createHash, timingSafeEqual } from "node:crypto";
import { normalizePage } from "./notion-data.js";
import { callOpenAIText, loadWorldCities } from "./wake-up-now.js";
import { callOpenAIImage } from "./wake-up-image.js";
import { createJourneyStore, recordJourneyPress } from "../src/server/services/journeyStore.js";
import { findWakeAcknowledgementPage, getDailyAwakeningId } from "../src/server/services/wakeuphereAcknowledgement.js";
import { getJourneyDaylight } from "../src/server/services/journeyDaylight.js";
import type { JourneyEvent, JourneyPoint } from "../src/journey.js";
import type { NotionRecord } from "../src/types.js";

const notBlank = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const point = (value: unknown): value is JourneyPoint => Array.isArray(value) && value.length === 2
  && Number.isFinite(value[0]) && Math.abs(value[0]) <= 90 && Number.isFinite(value[1]) && Math.abs(value[1]) <= 180;
const sceneFormat = {
  type: "json_schema" as const, name: "journey_scene", strict: true,
  schema: {type:"object",additionalProperties:false,
    properties:{title:{type:"string"},story:{type:"string"},titleEn:{type:"string"},storyEn:{type:"string"},meal:{type:["object","null"],
      additionalProperties:false,properties:{name:{type:"string"},ingredients:{type:"array",items:{type:"string"}},
        steps:{type:"array",items:{type:"string"}}},required:["name","ingredients","steps"]}},
    required:["title","story","titleEn","storyEn","meal"]},
};
const normalize = (value: string) => value.trim().toLowerCase().replace(/[\s_-]+/g, "");
const timeIn = (time: Date, zone: string) => new Intl.DateTimeFormat("en-GB", {
  timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).format(time);

async function getLandmark(center: JourneyPoint, used: JourneyEvent[], city: string) {
  const known = new Set([city, ...used.map(event => event.place)].map(normalize));
  function pick(rows: Array<{point: unknown; name: unknown}>) {
    for (const {point: coordinates, name} of rows) {
      if (point(coordinates) && notBlank(name) && !known.has(normalize(name))) return {point: coordinates, place: name.trim()};
    }
    throw Error("No unvisited nearby landmark");
  }
  const query = `[out:json][timeout:4];node(around:1600,${center[0]},${center[1]})["name"]["tourism"~"^(attraction|museum|gallery|viewpoint)$"];out 16;`;
  const osm = new URL(process.env.WAKEUPMAP_OVERPASS_URL || "https://overpass.private.coffee/api/interpreter");
  osm.searchParams.set("data", query);
  const wiki = new URL("https://en.wikipedia.org/w/api.php");
  wiki.search = new URLSearchParams({action:"query", list:"geosearch", gscoord:center.join("|"), gsradius:"1600", gslimit:"16", format:"json"}).toString();
  const read = async (url: URL) => {
    const response = await fetch(url, {headers: {"User-Agent": "WakeUpMap/1.0 (https://wakeupmap-globalversion.vercel.app)"},
      signal: AbortSignal.timeout(6000)});
    if (!response.ok) throw Error("Landmark provider unavailable");
    return response.json();
  };
  try {
    return await Promise.any([
      read(osm).then(data => pick((data.elements || []).map((entry: {lat: number; lon: number; tags?: Record<string, string>}) =>
        ({point:[entry.lat, entry.lon],name:entry.tags?.["name:zh"] || entry.tags?.name})))),
      read(wiki).then(data => pick((data.query?.geosearch || []).map((entry: {lat: number; lon: number; title: string}) =>
        ({point:[entry.lat, entry.lon],name:entry.title})))),
    ]);
  } catch {
    // A city pin remains usable when both landmark providers are unavailable.
  }
}

async function getWalkingRoute(from: JourneyPoint, to: JourneyPoint): Promise<JourneyPoint[]> {
  if (from[0] === to[0] && from[1] === to[1]) return [];
  const base = process.env.WAKEUPMAP_WALKING_ROUTER || "https://routing.openstreetmap.de/routed-foot";
  const coordinates = [from, to].map(([lat, lon]) => `${lon},${lat}`).join(";");
  try {
    const response = await fetch(`${base.replace(/\/$/, "")}/route/v1/driving/${coordinates}?overview=simplified&geometries=geojson`, {signal: AbortSignal.timeout(6500)});
    if (!response.ok) return [];
    const result = await response.json();
    const line = result.routes?.[0]?.geometry?.coordinates;
    return Array.isArray(line) ? line.map(([lon, lat]: number[]) => [lat, lon]).filter(point) : [];
  } catch { return []; }
}

function getJourneyTimeZone(record: NotionRecord, now: Date) {
  return loadWorldCities(now.toISOString()).find(item =>
    normalize(item.city) === normalize(record.city) && normalize(item.country) === normalize(record.country))?.timezone;
}

async function generateEvent(id: string, record: NotionRecord, now: Date, events: JourneyEvent[]): Promise<JourneyEvent> {
  const anchor: JourneyPoint = [record.latitude, record.longitude];
  if (!point(anchor)) throw Error("Awakening coordinates are missing");
  const timeZone = getJourneyTimeZone(record, now);
  if (!timeZone) throw Error("The awakening city has no local timezone");
  const localTime = timeIn(now, timeZone);
  const previous = events.at(-1);
  const frequent = Boolean(previous && now.getTime() - Date.parse(previous.pressedAt) < 30_000);
  const location = !previous || (!frequent && previous.localTime.slice(0, 2) !== localTime.slice(0, 2))
    ? await getLandmark(anchor, events, record.city) : undefined;
  const stop = location || previous || {point: anchor, place: record.city_zh || record.city};
  const hour = Number(localTime.slice(0, 2));
  const isMeal = (value: number) => value >= 18 && value <= 21 ? "晚餐" : value >= 11 && value <= 13 ? "午餐" : "";
  const meal = isMeal(hour);
  const includeMeal = Boolean(meal && !events.some(event => event.meal && isMeal(Number(event.localTime.slice(0, 2))) === meal));
  const prompt = JSON.stringify({
    city: record.city, country: record.country, actualLandmark: stop.place, localTime,
    localDate: new Intl.DateTimeFormat("sv-SE", {timeZone, dateStyle: "short"}).format(now),
    daylight: getJourneyDaylight(now, stop.point),
    tone: frequent ? "日常街巷中一個只有細看才會發現的微奇幻瞬間，貼近這座城市" : "一個具體、安靜、帶有在地特色的街巷小事",
    alreadySeen: events.map(event => ({title: event.title, story: event.story})),
    meal: includeMeal ? meal : null,
  });
  const routeWork = getWalkingRoute(previous?.point || anchor, stop.point);
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callOpenAIText(`寫一則虛構旅人的繁體中文小事件，60 至 100 字。中英文故事皆以旅人第一人稱「我」／“I”敘述，只寫我做了什麼、看見什麼或怎麼感受。不得明說或暗示敘事者的性別、年齡、人種或族裔，避免用稱謂、身體特徵或人生階段暗示身分。以 localDate、localTime 和 daylight 為場景事實。daylight 是白天，不能寫日出、夕陽、薄暮或入夜；dark 是夜間，不能寫陽光或日出日落；around dawn 才能描寫破曉，around dusk 才能描寫暮色。若沒有天氣資訊，不要宣稱當時的實際天氣。以提供的真實地標和可信的在地日常為背景，使用符合當地文化、地貌和時段的細節；不確定時只寫感官和動作，不要虛構店名、營業時間、地標旁的設施、景觀或風俗。每次只讓小事件本身保有想像空間。每次事件的動作和情節須有別於 alreadySeen。同時提供忠實自然的英文標題和故事，英文須與中文描述同一個事件，保留相同地標、動作和細節。僅輸出 JSON：{"title":"繁體中文短標題","story":"繁體中文故事","titleEn":"English title","storyEn":"English story","meal":{"name":"在地菜名","ingredients":["材料"],"steps":["步驟"]}}。meal 沒有指定餐別時回傳 null，材料要附份量。資料：${prompt}`, sceneFormat);
    const parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    if (!notBlank(parsed.title) || !notBlank(parsed.story) || !notBlank(parsed.titleEn) || !notBlank(parsed.storyEn) || events.some(event =>
      normalize(event.title) === normalize(parsed.title) || normalize(event.story) === normalize(parsed.story))) continue;
    const candidate = parsed.meal;
    const validMeal = includeMeal && candidate && notBlank(candidate.name) && Array.isArray(candidate.ingredients)
      && candidate.ingredients.length && candidate.ingredients.every(notBlank)
      && Array.isArray(candidate.steps) && candidate.steps.length && candidate.steps.every(notBlank);
    return {id, pressedAt: now.toISOString(), localTime, place: stop.place, point: stop.point,
      route: await routeWork, title: parsed.title.trim(), story: parsed.story.trim(),
      titleEn: parsed.titleEn.trim(), storyEn: parsed.storyEn.trim(),
      ...(validMeal ? {meal: {name: candidate.name, ingredients: candidate.ingredients, steps: candidate.steps}} : {})};
  }
  throw Error("No new journey event was generated");
}

export default async function handler(request: {method?: string; body?: Record<string, unknown>; headers?: Record<string, string | string[] | undefined>},
  response: {status(code: number): {json(payload: unknown): unknown}; setHeader?(name: string, value: string): void}) {
  response.setHeader?.("Cache-Control", "no-store");
  if (request.method !== "POST") return response.status(405).json({error: "Method Not Allowed"});
  const {userName, action, requestId, eventId} = request.body || {};
  if (!notBlank(userName) || !["read", "peek", "meal-image", "event-image", "repair-abbottabad"].includes(String(action))) {
    return response.status(400).json({error: "Missing journey user or action"});
  }
  const apiKey = process.env.NOTION_API_KEY, databaseId = process.env.NOTION_DATABASE_ID;
  if (!apiKey || !databaseId) return response.status(500).json({error: "Missing journey configuration"});
  let stage = "record";
  try {
    const now = new Date();
    const dailyId = getDailyAwakeningId(userName, now);
    const row = await findWakeAcknowledgementPage(dailyId, {apiKey, databaseId}, "wakeupmap_daily_id")
      .catch(error => {
        if (action === "read" && (error as Error).message === "Wake record lookup failed (400)") return undefined;
        throw error;
      });
    if (!row) return response.status(action === "read" ? 200 : 409).json({ok: action === "read", record: null, events: [], presses: []});
    const record = normalizePage(row);
    stage = "storage";
    const store = createJourneyStore(record.id);
    if (action === "repair-abbottabad") {
      const authorization = request.headers?.authorization;
      const digest = createHash("sha256").update(typeof authorization === "string" ? authorization.replace(/^Bearer /, "") : "").digest();
      if (!timingSafeEqual(digest, Buffer.from("7874edf64fb544e16a29561e8ce9544f1be44a6678be9fe89f0961f3b2e5799a", "hex")) || userName !== "YuPie" || record.city.toLowerCase() !== "abbottabad") {
        return response.status(404).json({error: "Not found"});
      }
      const id = "0cb10ce2-e09c-46af-b1da-5545d4c736f0";
      const original = (await store.read()).state.events.find(event => event.id === id && event.localTime === "13:38");
      if (!original) return response.status(404).json({error: "Event not found"});
      if (original.imageRevision) return response.status(200).json({ok: true, event: original});
      stage = "repair-story";
      const copy = JSON.parse(await callOpenAIText(
        "依真實地標 Abbottabad Hockey Stadium 寫 60 至 100 字的繁體中文虛構旅人日記，以及忠實自然的英文版本。時間為巴基斯坦當地 13:38，白天午後。只描述我在球場外公共道路上的日常小事，以第一人稱我／I 呈現，不暗示旅人性別、年齡或族裔。不寫夕陽、暮色、夜晚，不聲稱當日天氣，不杜撰附近建築、店家、設施或活動。提供中英文標題與故事，meal 設為 null。", sceneFormat));
      if (![copy.title, copy.story, copy.titleEn, copy.storyEn].every(notBlank)) throw Error("Missing bilingual story");
      const replacement = {...original, title: copy.title, story: copy.story,
        titleEn: copy.titleEn, storyEn: copy.storyEn, imageRevision: "afternoon"};
      stage = "repair-image";
      const image = await store.mealImage(id + "-afternoon", () => callOpenAIImage(
        "A candid imperfect handheld phone photograph to match this fictional diary: " + copy.storyEn
        + " Location: outside Abbottabad Hockey Stadium, Abbottabad, Pakistan. 13:38 afternoon daylight, no dusk or sunset. Everyday colors and casual off-center framing, no staged subjects or readable text."));
      if (!image) return response.status(202).json({ok: true, pending: true});
      stage = "repair-save";
      for (let attempt = 0; attempt < 8; attempt++) {
        const {state, tag} = await store.read();
        const current = state.events.find(event => event.id === id);
        if (current?.imageRevision) return response.status(200).json({ok: true, event: current});
        if (current?.title !== original.title) return response.status(409).json({error: "Event changed"});
        if (await store.save({...state, events: state.events.map(event => event.id === id ? replacement : event)}, tag)) {
          return response.status(200).json({ok: true, event: replacement, image});
        }
      }
      throw Error("Event update conflicted");
    }
    if (action === "read") {
      const {state} = await store.read();
      return response.status(200).json({ok: true, record, events: state.events, presses: state.presses});
    }
    if (action === "meal-image" || action === "event-image") {
      const {state} = await store.read();
      const event = state.events.find(item => item.id === eventId);
      if (!event || (action === "meal-image" && !event.meal)) {
        return response.status(404).json({error: "Journey image not found"});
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
      const imageUrl = await store.mealImage(event.imageRevision ? `${event.id}-${event.imageRevision}` : event.id, () => callOpenAIImage(prompt));
      return response.status(imageUrl ? 200 : 202).json({ok: true, imageUrl});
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
        const event = await generateEvent(id, record, new Date(firstPressedAt), events);
        stage = "save-event";
        return event;
      });
    return response.status(result.pending ? 202 : 200).json({
      ok: true, record, events: result.state.events, presses: result.state.presses, event: result.event,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const upstreamStatus = /(?:failed|request failed)[: (]+(\d{3})/.exec(message)?.[1];
    const storageCode = /\[([A-Za-z]+)\]$/.exec(message)?.[1];
    console.error("Journey request failed", {stage, upstreamStatus, storageCode, type: (error as Error).name});

    return response.status(502).json({error: "Journey temporarily unavailable", stage, ...(upstreamStatus ? {upstreamStatus} : {}), ...(storageCode ? {storageCode} : {})});
  }
}
