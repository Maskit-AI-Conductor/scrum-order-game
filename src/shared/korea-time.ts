/** Korea time (UTC+9, no daylight saving): the team's calendar for "today" and "this week". */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar date in Korea at `instant`, as YYYY-MM-DD. */
export function koreaDate(instant: Date): string {
  return new Date(instant.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The Korean one-letter weekday in Korea at `instant`. */
export function koreaWeekday(instant: Date): string {
  return "일월화수목금토"[new Date(instant.getTime() + KST_OFFSET_MS).getUTCDay()]!;
}

/** The Korea date of the Monday that starts the week containing `instant`. */
export function koreaWeekStart(instant: Date): string {
  const shifted = new Date(instant.getTime() + KST_OFFSET_MS);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  return new Date(shifted.getTime() - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
}
