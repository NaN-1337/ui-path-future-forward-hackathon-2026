// Schedules of automatic runs, one per shop: when the next run is due and how to say it in words. Pure functions, no
// clock of their own (the caller passes "now"), used by the server's scheduler (console/lib/scheduler.js) and by the
// shop page to preview "Next run: …" while the owner edits. Times are the clock of the machine that runs the console.

export const EVERY = ['off', 'daily', 'weekly', 'biweekly', 'monthly'];
export const EVERY_LABEL = { off: 'Off', daily: 'Every day', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month' };
export const EVERY_SHORT = { daily: 'daily', weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly' };
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DEFAULT_SCHEDULE = { every: 'off', time: '09:00', weekday: 1, day: 1 };
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 86400000;

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Whole days between two local calendar dates (DST-proof: counted on UTC midnights of the same Y/M/D). */
const dayIndex = (d) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
const parseYmd = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/**
 * A schedule from the owner's form, checked. every: off | daily | weekly | biweekly | monthly; time "HH:MM";
 * weekday 0–6 (Sunday = 0, weekly and every 2 weeks); day 1–28 (monthly; 28 so every month has it).
 * Every 2 weeks counts from `anchor`, the date of its first run: set to the next matching day when saved.
 * Throws an Error with a plain sentence on bad input.
 */
export function normalizeSchedule(input = {}, now = new Date()) {
  const every = String(input.every ?? 'off');
  if (!EVERY.includes(every)) throw new Error(`"${every}" is not a schedule. Pick off, daily, weekly, every 2 weeks or monthly.`);
  const time = String(input.time ?? DEFAULT_SCHEDULE.time).trim();
  if (!TIME.test(time)) throw new Error('Time of day must be like 09:00 (24-hour clock).');
  const weekday = input.weekday === undefined || input.weekday === '' ? DEFAULT_SCHEDULE.weekday : Number(input.weekday);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new Error('Pick a day of the week.');
  const day = input.day === undefined || input.day === '' ? DEFAULT_SCHEDULE.day : Number(input.day);
  if (!Number.isInteger(day) || day < 1 || day > 28) throw new Error('Day of the month must be from 1 to 28, so every month has it.');
  const s = { every, time, weekday, day };
  if (every === 'biweekly') {
    const first = nextRunAt({ ...s, every: 'weekly' }, now);
    s.anchor = ymd(first);
  }
  return s;
}

/** The first time this schedule is due strictly after `after`, or null when it is off. */
export function nextRunAt(s, after = new Date()) {
  if (!s || !s.every || s.every === 'off') return null;
  const m = TIME.exec(s.time || '');
  if (!m) return null;
  const [h, mi] = [Number(m[1]), Number(m[2])];
  const anchor = s.every === 'biweekly' ? parseYmd(s.anchor) : null;
  const a = new Date(after);
  for (let i = 0; i <= 70; i++) {
    const d = new Date(a.getFullYear(), a.getMonth(), a.getDate() + i, h, mi, 0, 0);
    if (d <= a) continue;
    const ok =
      s.every === 'daily' ||
      (s.every === 'weekly' && d.getDay() === s.weekday) ||
      (s.every === 'biweekly' && d.getDay() === s.weekday && (!anchor || (((dayIndex(d) - dayIndex(anchor)) % 14) + 14) % 14 === 0)) ||
      (s.every === 'monthly' && d.getDate() === s.day);
    if (ok) return d;
  }
  return null;
}

/** "Every week on Monday at 09:00"; "Off". */
export function describeSchedule(s) {
  if (!s || !s.every || s.every === 'off') return 'Off';
  if (s.every === 'daily') return `Every day at ${s.time}`;
  if (s.every === 'weekly') return `Every week on ${WEEKDAYS[s.weekday]} at ${s.time}`;
  if (s.every === 'biweekly') return `Every 2 weeks on ${WEEKDAYS[s.weekday]} at ${s.time}`;
  return `Every month on the ${ordinal(s.day)} at ${s.time}`;
}

/**
 * "Mon 17 Nov, 09:00", on the clock of `timeZone` (the console server's, so it matches the schedule's time of day even
 * when the browser is elsewhere). Without a zone: this machine's clock.
 */
export function whenText(d, timeZone) {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  const opts = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  let parts;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { ...opts, ...(timeZone ? { timeZone } : {}) }).formatToParts(x).map((p) => [p.type, p.value]));
  } catch {
    parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', opts).formatToParts(x).map((p) => [p.type, p.value]));
  }
  return `${parts.weekday} ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute}`;
}
