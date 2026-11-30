import { createHmac } from "node:crypto";
import { createR2ObjectRequester } from "../../../api/wake-up-image.js";
import type { JourneyEvent, JourneyPress } from "../../journey.js";

export type JourneyState = {
  events: JourneyEvent[];
  presses: JourneyPress[];
  pending?: { id: string };
};
export function createJourneyStore(recordId: string) {
  const request = createR2ObjectRequester();
  const prefix = "journeys/v1/" + createHmac("sha256", process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY!)
    .update(recordId.replaceAll("-", "").toLowerCase()).digest("hex");
  return {
    async read(): Promise<{state: JourneyState; tag?: string}> {
      const response = await request("GET", prefix + "/state.json");
      if (response.status === 404) return {state: {events: [], presses: []}};
      const tag = response.headers.get("etag");
      if (!response.ok || !tag) throw Error("Journey storage could not be read");
      return {state: await response.json(), tag};
    },
    async save(state: JourneyState, tag?: string) {
      const response = await request("PUT", prefix + "/state.json", Buffer.from(JSON.stringify(state)), "application/json",
        tag ? {"if-match": tag} : {"if-none-match": "*"});
      if ([409, 412].includes(response.status)) return false;
      if (!response.ok) throw Error("Journey storage could not be updated");
      return true;
    },
    async mealImage(eventId: string, generate: () => Promise<Uint8Array>) {
      const publicBase = process.env.CLOUDFLARE_R2_PUBLIC_URL;
      if (!publicBase) throw Error("Missing image storage public URL");
      const key = prefix + "/" + eventId + ".png";
      const object = await request("HEAD", key);
      if (object.ok) return publicBase.replace(/\/$/, "") + "/" + key;
      if (object.status !== 404) throw Error("Meal image lookup failed");
      const claim = await request("PUT", key + ".pending", Buffer.from("{}"), "application/json", {"if-none-match": "*"});
      if ([409, 412].includes(claim.status)) return null;
      if (!claim.ok) throw Error("Meal image claim failed");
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

export async function recordJourneyPress(store: JourneyStore, press: {id: string; pressedAt: string},
  generate: (id: string, events: JourneyEvent[]) => Promise<JourneyEvent>) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const {state, tag} = await store.read();
    const known = state.presses.find(row => row.id === press.id);
    if (known) return {state, event: state.events.find(event => event.id === known.eventId), pending: state.pending?.id === known.eventId};
    const id = state.pending?.id || press.id;
    const next = {...state, pending: {id}, presses: [...state.presses, {...press, eventId: id}]};
    if (!await store.save(next, tag)) continue;
    if (state.pending) return {state: next, pending: true};
    let event: JourneyEvent;
    try {
      event = await generate(id, next.events);
    } catch (error) {
      await finishJourneyPress(store, id);
      throw error;
    }
    const completed = await finishJourneyPress(store, id, event);
    return {state: completed, event, pending: false};
  }
  throw Error("Journey is busy");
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
