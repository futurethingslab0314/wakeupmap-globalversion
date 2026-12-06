import {getJourneyDaylight} from "./journeyDaylight.js";

export function breakfastLight(at: Date, timeZone: string | undefined, point?: [number, number]): string {
  const fallback = "Show plausible local breakfast light at 08:00. Use soft ambient light with no claims about current weather or exact sunrise.";
  if (!timeZone || !point || !Number.isFinite(at.getTime())) return fallback;
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    function localParts(date: Date) {
      const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, Number(part.value)]));
      return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    }
    const target = new Date(localParts(at));
    target.setUTCHours(8, 0, 0, 0);
    let timestamp = target.getTime();
    for (let i = 0; i < 3; i++) timestamp += target.getTime() - localParts(new Date(timestamp));
    const daylight = getJourneyDaylight(new Date(timestamp), point);
    const lighting = {
      daylight: "use natural daylight appropriate for a morning meal, with a neutral daylight white balance and soft shadows. Do not impose a sunrise or golden-hour look",
      "around dawn": "use cool diffuse dawn light with restrained warmth at the edge where appropriate, and soft, long shadows",
      "around dusk": "use dim diffuse skylight with restrained warm accents where appropriate, with no bright daytime sunlight",
      dark: "keep the outside dark and use soft warm indoor breakfast lighting with a natural color balance, without visible sun rays",
    }[daylight];
    return `Lighting for 08:00 local time on the recorded morning: ${lighting}. This is based on solar position, not observed weather. Follow this lighting over conflicting lighting suggestions in the recipe prompt.`;
  } catch {
    return fallback;
  }
}
