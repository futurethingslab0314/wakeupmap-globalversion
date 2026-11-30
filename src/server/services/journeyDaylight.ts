// Approximate solar position using NOAA's fractional-year equations.
export function getJourneyDaylight(at: Date, [latitude, longitude]: [number, number]) {
  const utcHours = at.getUTCHours() + at.getUTCMinutes() / 60 + at.getUTCSeconds() / 3600;
  const yearStart = Date.UTC(at.getUTCFullYear(), 0, 1);
  const nextYear = Date.UTC(at.getUTCFullYear() + 1, 0, 1);
  const yearAngle = 2 * Math.PI * (at.getTime() - yearStart - 43_200_000) / (nextYear - yearStart);
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(yearAngle)
    - 0.032077 * Math.sin(yearAngle) - 0.014615 * Math.cos(2 * yearAngle)
    - 0.040849 * Math.sin(2 * yearAngle));
  const declination = 0.006918 - 0.399912 * Math.cos(yearAngle) + 0.070257 * Math.sin(yearAngle)
    - 0.006758 * Math.cos(2 * yearAngle) + 0.000907 * Math.sin(2 * yearAngle)
    - 0.002697 * Math.cos(3 * yearAngle) + 0.00148 * Math.sin(3 * yearAngle);
  const solarMinutes = ((utcHours * 60 + equationOfTime + 4 * longitude) % 1440 + 1440) % 1440;
  const radians = Math.PI / 180;
  const latitudeAngle = latitude * radians;
  const hourAngle = (solarMinutes / 4 - 180) * radians;
  const sine = Math.sin(latitudeAngle) * Math.sin(declination)
    + Math.cos(latitudeAngle) * Math.cos(declination) * Math.cos(hourAngle);
  const elevation = Math.asin(Math.max(-1, Math.min(1, sine))) / radians;
  if (elevation > 5) return "daylight";
  if (elevation < -6) return "dark";
  return solarMinutes < 720 ? "around dawn" : "around dusk";
}
