// Times are kept the way a person reads a calendar: local wall-clock stamps "YYYY-MM-DDTHH:MM" in the
// container's time zone (the TZ variable). Stamps of this shape sort and compare as plain strings.

const pad = (n) => String(n).padStart(2, '0');

export const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export function stamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function isStamp(value) {
  return typeof value === 'string' && STAMP.test(value) && !Number.isNaN(toDate(value).getTime())
    && stamp(toDate(value)) === value;   // rejects 2026-02-31
}

export function isDay(value) {
  return typeof value === 'string' && DAY.test(value) && isStamp(`${value}T00:00`);
}

export function toDate(value) {
  const [y, mo, d, h, mi] = value.split(/[-T:]/).map(Number);
  return new Date(y, mo - 1, d, h, mi);
}

export const dayOf = (value) => value.slice(0, 10);

export function addDays(day, count) {
  const [y, mo, d] = day.split('-').map(Number);
  const date = new Date(y, mo - 1, d + count, 12);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// The stamp `hours` later on the clock on the wall.
export function addHours(value, hours) {
  const [y, mo, d, h, mi] = value.split(/[-T:]/).map(Number);
  return stamp(new Date(y, mo - 1, d, h + hours, mi));
}

export function hoursBetween(earlier, later) {
  return (toDate(later).getTime() - toDate(earlier).getTime()) / 3_600_000;
}

export function timeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
