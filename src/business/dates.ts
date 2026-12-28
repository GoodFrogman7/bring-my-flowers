/**
 * Date helpers pinned to the business timezone. The shop runs on IST but the
 * bot's machine may not, so every "today" in business logic must come from
 * todayIST(), never a bare `new Date()`.
 */

export const BUSINESS_TZ = 'Asia/Kolkata';
const DAY_MS = 86400000;
const WEEKDAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = ['0th', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

/** Parsed as UTC midnight so date arithmetic never depends on the machine's zone. */
function utcDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** Five-field cron expression for a daily run at `time` (HH:mm). */
export function cronFor(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  return `${minute} ${hour} * * *`;
}

/** Today's date in IST, YYYY-MM-DD. */
export function todayIST(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ });
}

export function addDays(date: string, days: number): string {
  const d = utcDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().split('T')[0];
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcDate(to).getTime() - utcDate(from).getTime()) / DAY_MS);
}

/** 0=Sunday … 6=Saturday. */
export function weekdayOf(date: string): number {
  return utcDate(date).getUTCDay();
}

/** Next occurrence of `weekday` strictly after `date`. */
export function nextWeekdayAfter(date: string, weekday: number): string {
  let candidate = addDays(date, 1);
  while (weekdayOf(candidate) !== weekday) candidate = addDays(candidate, 1);
  return candidate;
}

/** "Thursday" → 4; -1 when the label isn't a plain weekday name. */
export function weekdayIndex(label: string): number {
  const target = label.trim().toLowerCase();
  return WEEKDAY_LABELS.findIndex(d => d.toLowerCase() === target);
}

/** Every weekday named in free text ("Thu n Sun", "Thursday and Sunday"), in order, deduped. */
export function weekdaysMentioned(text: string): number[] {
  const found: number[] = [];
  for (const match of text.toLowerCase().matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/g)) {
    const index = WEEKDAY_LABELS.findIndex(d => d.toLowerCase().startsWith(match[1]));
    if (index >= 0 && !found.includes(index)) found.push(index);
  }
  return found;
}

export function weekdayLabel(index: number): string {
  return WEEKDAY_LABELS[index] ?? '';
}

/**
 * Delivery dates for one cycle starting on `firstDate`: one per week. BIWEEKLY
 * adds the customer's second visit each week (`day2`), or +3 days when no
 * second day is on record.
 */
export function cycleDates(firstDate: string, frequency: string, day2: string, weeks: number = 4): string[] {
  const biweekly = frequency === 'BIWEEKLY';
  const secondDay = weekdayIndex(day2);
  const dates: string[] = [];
  let weekStart = firstDate;
  for (let week = 0; week < weeks; week++) {
    dates.push(weekStart);
    if (biweekly) dates.push(secondDay >= 0 ? nextWeekdayAfter(weekStart, secondDay) : addDays(weekStart, 3));
    weekStart = addDays(weekStart, 7);
  }
  return dates;
}

/** dd/mm stamp the owner writes in remarks, e.g. "(06/07)". */
export function remarkStamp(date: string): string {
  const [, month, day] = date.split('-');
  return `(${day}/${month})`;
}

export function ordinal(n: number): string {
  return ORDINALS[n] ?? `${n}th`;
}
