const DAY = 86400000;

/** The Monday of the week holding the given day, in UTC to match how dates are stored and shown. */
export function weekStart(value: string | undefined, now = new Date()) {
  const given = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : now;
  const day = Number.isNaN(given.getTime()) ? now : given;
  const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  return new Date(midnight - ((day.getUTCDay() + 6) % 7) * DAY);
}

export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
export const isoDay = (date: Date) => date.toISOString().slice(0, 10);
