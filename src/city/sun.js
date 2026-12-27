import * as SunCalc from 'suncalc';

export const LAT = 59.4385, LON = 24.754;
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Tallinn', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Wall-clock parts in Tallinn for an instant. */
export function tallinnParts(t) {
  const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, +x.value]));
  return { y: p.year, m: p.month, d: p.day, h: p.hour + p.minute / 60 };
}
/** The instant at which Tallinn clocks show the given date and decimal hour. */
export function tallinnInstant({ y, m, d }, hour) {
  const guess = Date.UTC(y, m - 1, d, 0, Math.round(hour * 60));
  const p = tallinnParts(guess);
  const shown = Date.UTC(p.y, p.m - 1, p.d, 0, Math.round(p.h * 60));
  return new Date(guess - (shown - guess));
}
/** Sun altitude and azimuth in degrees; azimuth is clockwise from north. */
export function sunAt(t) {
  const p = SunCalc.getPosition(t, LAT, LON);
  return { alt: p.altitude, az: p.azimuth };
}
export function dayInfo(date) {
  const noon = tallinnInstant(date, 12);
  const t = SunCalc.getTimes(noon, LAT, LON);
  const rise = tallinnParts(t.sunrise).h, set = tallinnParts(t.sunset).h;
  return { rise, set, noon: tallinnParts(t.solarNoon).h, minutes: Math.round((t.sunset - t.sunrise) / 6e4), noonAlt: sunAt(t.solarNoon).alt };
}
export const dayOfYear = ({ y, m, d }) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 864e5);
export const fromDayOfYear = (y, n) => { const t = new Date(Date.UTC(y, 0, 1 + n)); return { y, m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
/** Unit vector towards the sun in scene axes: +x east, +y up, -z north. */
export function sunVector({ alt, az }) {
  const l = alt * Math.PI / 180, a = az * Math.PI / 180;
  return [Math.sin(a) * Math.cos(l), Math.sin(l), -Math.cos(a) * Math.cos(l)];
}
export const clock = (h) => { const m = Math.round(h * 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
