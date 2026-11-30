import type { Journey } from "../journey";

async function request(userName: string, action: string, values: Record<string, string> = {}) {
  const response = await fetch("/api/journey", {
    method: "POST", cache: "no-store", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({userName, action, ...values}), signal: AbortSignal.timeout(action === "event-image" ? 125_000 : 65_000)
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || `Journey request failed (${response.status})`);
  return {data, pending: response.status === 202};
}
export async function readJourney(userName: string): Promise<Journey> {
  return (await request(userName, "read")).data;
}
export async function peekJourney(userName: string, clientPressedAt: string): Promise<Journey> {
  const requestId = crypto.randomUUID();
  const clientTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (let attempt = 0; attempt < 40; attempt++) {
    const {data, pending} = await request(userName, "peek", {requestId, clientPressedAt, clientTimeZone});
    if (!pending) return data;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw Error("Journey event is still being prepared");
}
const pendingImages = new Map<string, Promise<string>>();

export function getJourneyEventImage(userName: string, eventId: string): Promise<string> {
  const key = JSON.stringify([userName, eventId]);
  const pending = pendingImages.get(key);
  if (pending) return pending;
  const image = pollJourneyImage(userName, eventId).finally(() => pendingImages.delete(key));
  pendingImages.set(key, image);
  return image;
}

async function pollJourneyImage(userName: string, eventId: string): Promise<string> {
  for (let attempt = 0; attempt < 52; attempt++) {
    const {data, pending} = await request(userName, "event-image", {eventId});
    if (!pending) return data.imageUrl;
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  throw Error("Journey image is still being prepared");
}
