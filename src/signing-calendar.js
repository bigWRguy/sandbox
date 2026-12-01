const HOUR = 3600e3;
const DAY = 864e5;

export function earlyStart(classYear) {
  const first = new Date(Date.UTC(classYear - 1, 11, 1)).getUTCDay();
  const saturday = 1 + ((6 - first + 7) % 7);
  return Date.UTC(classYear - 1, 11, saturday - 3, 11);
}

export function regularStart(classYear) {
  const first = new Date(Date.UTC(classYear, 1, 1)).getUTCDay();
  return Date.UTC(classYear, 1, 1 + ((3 - first + 7) % 7), 11);
}

export const cycleEnd = (classYear) => Date.UTC(classYear, 6, 1);

export function signingCycle(at) {
  const time = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(time)) return null;
  const year = new Date(time).getUTCFullYear();
  return [year, year + 1].find((classYear) => time >= earlyStart(classYear) && time < cycleEnd(classYear)) ?? null;
}

export function signingDays(at) {
  const time = typeof at === 'number' ? at : Date.parse(at);
  const cycle = signingCycle(time);
  if (cycle == null) return null;
  for (const [period, start, days] of [['early', earlyStart(cycle), 5], ['regular', regularStart(cycle), 3]]) {
    if (time >= start && time < start + days * DAY - HOUR) return { cycle, period, start };
  }
  return null;
}
