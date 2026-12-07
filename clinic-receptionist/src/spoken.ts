// Turns day words into dates, and dates and slot IDs into words Sunny can say.
const SG_OFFSET_MS = 8 * 60 * 60 * 1000;

const WEEKDAY_LOWER = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

function sgTodayParts(): { y: number; m: number; d: number; dow: number } {
  const d = new Date(Date.now() + SG_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    dow: d.getUTCDay(),
  };
}

function addDays(
  y: number,
  m: number,
  d: number,
  days: number,
): { y: number; m: number; d: number; dow: number } {
  const utc = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return {
    y: utc.getUTCFullYear(),
    m: utc.getUTCMonth() + 1,
    d: utc.getUTCDate(),
    dow: utc.getUTCDay(),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

function formatDate(y: number, m: number, d: number): string {
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

// "today", "tomorrow" or a weekday name becomes a YYYY-MM-DD date in Singapore time. A weekday name means the
// next such day after today. Anything else is null.
export function dateForDay(day: string): string | null {
  const key = day.trim().toLowerCase();
  const today = sgTodayParts();
  if (key === "today") {
    return formatDate(today.y, today.m, today.d);
  }
  if (key === "tomorrow") {
    const next = addDays(today.y, today.m, today.d, 1);
    return formatDate(next.y, next.m, next.d);
  }
  const idx = WEEKDAY_LOWER.indexOf(key as (typeof WEEKDAY_LOWER)[number]);
  if (idx === -1) return null;
  for (let add = 1; add <= 7; add++) {
    const candidate = addDays(today.y, today.m, today.d, add);
    if (candidate.dow === idx) {
      return formatDate(candidate.y, candidate.m, candidate.d);
    }
  }
  return null;
}

function ordinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  switch (n % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

// 2026-12-10 becomes "Thursday the 10th".
export function spokenDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAY_NAMES[dow]} the ${d}${ordinalSuffix(d)}`;
}

// 2026-12-10T15:00+08:00 becomes "3 PM".
export function spokenClock(slotId: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})\+08:00$/.exec(slotId);
  if (!match) return slotId;
  let hh = Number(match[4]);
  const mm = Number(match[5]);
  const ampm = hh >= 12 ? "PM" : "AM";
  if (hh === 0) hh = 12;
  else if (hh > 12) hh -= 12;
  if (mm === 0) return `${hh} ${ampm}`;
  return `${hh}:${pad2(mm)} ${ampm}`;
}

// 2026-12-10T15:00+08:00 becomes "Thursday the 10th at 3 PM".
export function spokenSlot(slotId: string): string {
  const tIndex = slotId.indexOf("T");
  const datePart = tIndex === -1 ? slotId : slotId.slice(0, tIndex);
  return `${spokenDate(datePart)} at ${spokenClock(slotId)}`;
}
