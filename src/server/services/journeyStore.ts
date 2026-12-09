import { createHmac, randomUUID } from "node:crypto";
import { createR2ObjectRequester } from "../../../api/wake-up-image.js";
import type { JourneyEvent, JourneyPress } from "../../journey.js";

export type JourneyState = {
  events: JourneyEvent[];
  presses: JourneyPress[];
  pending?: { id: string; startedAt?: string };
};
export function createJourneyStore(recordId: string) {
  const request = createR2ObjectRequester();
  const prefix = "journeys/v1/" + createHmac("sha256", process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY!)
    .update(recordId.replaceAll("-", "").toLowerCase()).digest("hex");
  return {
    async withNotionEventLock<T>(eventId: string, sync: () => Promise<T>) {
      const key = prefix + "/notion/" + encodeURIComponent(eventId) + ".lock";
      const claim = async (condition: Record<string, string>) =>
        request("PUT", key, Buffer.from(JSON.stringify({lease: randomUUID()})), "application/json", condition);
      for (const delay of [0, 200, 500, 1200, 2500]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        let locked = await claim({"if-none-match": "*"});
        if (locked.status === 409 || locked.status === 412) {
          const prior = await request("GET", key);
          if (prior.status === 404) continue;
          const tag = prior.headers.get("etag");
          if (!prior.ok || !tag) continue;
          const lease = await prior.json();
          if (!lease.released && !(Date.now() - Date.parse(prior.headers.get("last-modified") || "") > 45_000)) continue;
          locked = await claim({"if-match": tag});
          if (locked.status === 409 || locked.status === 412) continue;
        }
        if (!locked.ok) throw Error(`Journey Notion lock failed (${locked.status})`);
        const tag = locked.headers.get("etag");
        try {
          return await sync();
        } finally {
          if (tag) await request("PUT", key, Buffer.from('{"released":true}'), "application/json", {"if-match": tag});
        }
      }
      throw Error("Journey Notion sync is busy");
    },
    async read(): Promise<{state: JourneyState; tag?: string}> {
      const response = await request("GET", prefix + "/state.json");
      if (response.status === 404) return {state: {events: [], presses: []}};
      if (!response.ok) throw Error(`Journey storage read failed (${response.status})`);
      const tag = response.headers.get("etag");
      if (!tag) throw Error("Journey storage response omitted the ETag");
      const strongTag = tag.replace(/^W\//, "");
      return {state: await response.json(), tag: strongTag.startsWith('"') ? strongTag : `"${strongTag}"`};
    },
    async save(state: JourneyState, tag?: string) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const response = await request("PUT", prefix + "/state.json", Buffer.from(JSON.stringify(state)), "application/json",
          tag ? {"if-match": tag} : {"if-none-match": "*"});
        if (response.status === 412) return false;
        if (response.status === 409) {
          const failure = await response.text();
          const code = /<Code>([A-Za-z]+)<\/Code>/.exec(failure)?.[1] || "Conflict";
          if (code !== "ConditionalRequestConflict") throw Error(`Journey storage write failed (409) [${code}]`);
          return false;
        }
        if (response.ok) return true;
        if (![429, 503].includes(response.status) || attempt === 4) {
          throw Error(`Journey storage write failed (${response.status})`);
        }
        await new Promise(resolve => setTimeout(resolve, 1100 * (attempt + 1)));
      }
      return false;
    },
    async findExistingEventImage(eventIds: string[]): Promise<string | undefined> {
      const publicBase = process.env.CLOUDFLARE_R2_PUBLIC_URL;
      if (!publicBase) throw Error("Missing image storage public URL");
      for (const eventId of eventIds) {
        const key = prefix + "/" + eventId + ".png";
        const object = await request("HEAD", key);
        if (object.ok) return publicBase.replace(/\/$/, "") + "/" + key;
        if (object.status !== 404) throw Error(`Journey photo lookup failed (${object.status})`);
      }
    },
    async mealImage(eventId: string, generate: () => Promise<Uint8Array>) {
      const publicBase = process.env.CLOUDFLARE_R2_PUBLIC_URL;
      if (!publicBase) throw Error("Missing image storage public URL");
      const key = prefix + "/" + eventId + ".png";
      const object = await request("HEAD", key);
      if (object.ok) return publicBase.replace(/\/$/, "") + "/" + key;
      if (object.status !== 404) throw Error("Meal image lookup failed");
      const claimKey = key + ".pending";
      const claimBody = Buffer.from(JSON.stringify({startedAt: new Date().toISOString()}));
      let claim = await request("PUT", claimKey, claimBody, "application/json", {"if-none-match": "*"});
      if ([409, 412].includes(claim.status)) {
        const pending = await request("HEAD", claimKey);
        const lastModified = Date.parse(pending.headers.get("last-modified") || "");
        const tag = pending.headers.get("etag")?.replace(/^W\//, "");
        // Recover claims left behind when a function times out before uploading.
        if (!pending.ok || !tag || !(Date.now() - lastModified > 210_000)) return null;
        const existingImage = await request("HEAD", key);
        if (existingImage.ok) return publicBase.replace(/\/$/, "") + "/" + key;
        if (existingImage.status !== 404) throw Error("Journey image lookup failed");
        claim = await request("PUT", claimKey, claimBody, "application/json", {
          "if-match": tag.startsWith('"') ? tag : `"${tag}"`,
        });
        if ([409, 412].includes(claim.status)) return null;
      }
      if (!claim.ok) throw Error("Journey image claim failed");
      try {
        const image = await generate();
        const saved = await request("PUT", key, image, "image/png");
        if (!saved.ok) throw Error("Meal image upload failed");
        return publicBase.replace(/\/$/, "") + "/" + key;
      } catch (error) {
        if ((error as {confirmedNoImage?: boolean}).confirmedNoImage) await request("DELETE", key + ".pending");
        throw error;
      }
    },
  };
}
export type JourneyStore = Pick<ReturnType<typeof createJourneyStore>, "read" | "save">;

export async function recordJourneyPress(store: JourneyStore, press: Omit<JourneyPress, "eventId">,
  generate: (id: string, events: JourneyEvent[], firstPressedAt: string) => Promise<JourneyEvent>) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const {state, tag} = await store.read();
    const known = state.presses.find(row => row.id === press.id);
    const pending = state.pending;
    const originalTime = pending && (pending.startedAt || state.presses.find(row => row.eventId === pending.id)?.pressedAt);
    // The serverless function may time out before it can clear its claim.
    const claimExpired = Boolean(originalTime && Date.parse(press.pressedAt) - Date.parse(originalTime) > 120_000);
    if (known && (!claimExpired || pending?.id !== known.eventId)) {
      return {state, event: state.events.find(event => event.id === known.eventId), pending: pending?.id === known.eventId};
    }
    const id = pending?.id || press.id;
    const next = {
      ...state,
      pending: pending && !claimExpired ? pending : {id, startedAt: press.pressedAt},
      presses: known ? state.presses : [...state.presses, {...press, eventId: id}],
    };
    if (!await store.save(next, tag)) continue;
    if (pending && !claimExpired) return {state: next, pending: true};
    let event: JourneyEvent;
    try {
      event = await generate(id, next.events, next.presses.find(row => row.eventId === id)?.pressedAt || press.pressedAt);
    } catch (error) {
      await finishJourneyPress(store, id);
      throw error;
    }
    const completed = await finishJourneyPress(store, id, event);
    return {state: completed, event, pending: false};
  }
  throw Error("Journey storage write failed (412) [PreconditionFailed]");
}

async function finishJourneyPress(store: JourneyStore, id: string, event?: JourneyEvent) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const {state, tag} = await store.read();
    if (state.pending?.id !== id) return state;
    const next = {
      events: event ? [...state.events, event] : state.events,
      presses: event ? state.presses : state.presses.filter(press => press.eventId !== id),
    };
    if (await store.save(next, tag)) return next;
  }
  throw Error("Journey event could not be saved");
}
