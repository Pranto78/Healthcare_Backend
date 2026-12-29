const MINUTE = 60_000;

/** The calendar date in a time zone, as YYYY-MM-DD. */
export const localDate = (time: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(
    time,
  );

/** The moment when a branch's clock shows `minutes` after midnight on `date`. */
export function zonedTime(
  date: string,
  minutes: number,
  timeZone: string,
): Date {
  const wanted = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE;
  // The offset depends on the moment itself, so the first guess is corrected.
  const guess = wanted - offsetOf(wanted, timeZone);
  return new Date(wanted - offsetOf(guess, timeZone));
}

export const weekdayOf = (date: string): number =>
  new Date(`${date}T00:00:00Z`).getUTCDay();

/** Start and end of a calendar day in a time zone. */
export const dayRange = (date: string, timeZone: string) => ({
  gte: zonedTime(date, 0, timeZone),
  lt: zonedTime(date, 24 * 60, timeZone),
});

function offsetOf(time: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(time)
      .map(({ type, value }) => [type, Number(value)]),
  );
  const local = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return local - Math.floor(time / 1000) * 1000;
}
