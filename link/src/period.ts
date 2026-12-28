/** The day in UTC, as the database writes it. */
export const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** How many periods the usage is kept for, with the one that `now` is in. */
export const KEPT = 12;

/** The first day of the billing period that `now` is in, or of one `back` before it. `from` is at most 28, so every month has it. */
export function periodStart(now: number, from: number, back = 0) {
  const d = new Date(now);
  return day(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (d.getUTCDate() < from ? 1 : 0) - back, from));
}
