import {createHash} from "node:crypto";

const percent = (key: string) => createHash("sha256").update(key).digest().readUInt32BE(0) / 0x100000000;
const wakeKey = (recordId: string) => recordId.replaceAll("-", "").toLowerCase();

export function awakeningObserverChance(recordId: string): boolean {
  return Boolean(recordId) && percent(`awakening-observer:${wakeKey(recordId)}`) < 0.08;
}

export function journeyObserverChance(recordId: string, eventId: string, hadObserverMoment: boolean): boolean {
  return !hadObserverMoment && !awakeningObserverChance(recordId)
    && percent(`journey-observer:${wakeKey(recordId)}:${eventId}`) < 0.05;
}

export function observerStoryDirection(kind: "awakening" | "journey", include: boolean, pressedAt?: Date, timeZone?: string): string {
  if (!include) return "Do not include any suggestion that somebody is watching, operating a device, or seeing the narrator from afar.";
  const regionNames: Record<string, string> = {
    Africa: "Africa", America: "the Americas", Asia: "Asia", Europe: "Europe",
    Australia: "Australia", Pacific: "the Pacific", Atlantic: "the Atlantic",
    Indian: "the Indian Ocean region", Antarctica: "Antarctica",
  };
  let hint = "";
  if (pressedAt && Number.isFinite(pressedAt.getTime()) && timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en", {timeZone, hour: "numeric", hourCycle: "h23"});
      const localZone = parts.resolvedOptions().timeZone;
      const region = regionNames[localZone.split("/")[0]];
      if (region) {
        const hour = Number(parts.formatToParts(pressedAt).find(part => part.type === "hour")?.value);
        if (Number.isFinite(hour)) {
          const period = hour < 5 ? "late night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
          hint = ` The participant's configured time zone gives a broad clue only: ${region}, ${period}. Use as a passing impression, never as confirmed physical location.`;
        }
      }
    } catch {
      // The cue still works without a trustworthy local-time hint.
    }
  }
  const moment = kind === "awakening" ? "a fragment of a dream or an impression just after waking" : "one brief sensation amid the present action";
  return `Include ${moment}: I felt as if someone far away briefly looked in. Use only I/我 for the traveler, and keep it ambiguous and quiet.${hint} Do not name or describe the participant, a city, an exact time, a hardware device, or an address. Do not say the narrator knows whether anybody is really watching. If a closing line is supplied separately, leave this sensation out of the closing line.`;
}
