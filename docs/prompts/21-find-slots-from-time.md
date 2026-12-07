Edit only `clinic-receptionist/src/calendar.ts` and `clinic-receptionist/src/mcp.ts`. Change no other file.

## Why

On a test call a caller asked for an afternoon appointment. `find_slots` only takes a day and returns the earliest three free times, so the assistant said only mornings were free. That was false. This prompt lets the tool start from a given time, and makes its reply say when later times are free.

## 1. `src/calendar.ts`

- Change the type `FindSlotsResult` to `{ slots: string[]; more: boolean }`.
- Change the method to `async findSlots(date: string, fromMinutes: number): Promise<FindSlotsResult>`.
  - `fromMinutes` is minutes from midnight in Singapore time. Skip every slot that starts earlier than `fromMinutes`.
  - `slots` holds at most three free slot IDs, earliest first, as the method returns now.
  - `more` is true only if at least one more free slot exists later that day, after the three in `slots`. To find out, keep looking after the third free slot and stop at the fourth.
  - Every place that returns `[]` now returns `{ slots: [], more: false }`.
- Replace the comment `// Offer at most three times, earliest first.` with `// Offer at most three times, earliest first. A fourth free time only sets "more".`
- Change nothing else in the file.

## 2. `src/mcp.ts`, the `find_slots` tool only

- The description becomes exactly: `List up to 3 free appointment times on one day, earliest first. Pass day as today, tomorrow or a weekday name. If the caller wants a later time, such as the afternoon or after 10:30, also pass from_time. Read only the spoken times to the caller, never the slot IDs.`
- Add this to `inputSchema`, after `day`: `from_time: z.string().nullish().describe("Optional. The earliest time the caller wants, as 24-hour HH:MM, such as 14:00 for the afternoon. Only times at or after it are listed.")`
- In the handler, after the `invalid_day` check and before the `try`, work out `fromMinutes`:
  - If `from_time` is missing, null, or empty after trimming, `fromMinutes` is 0.
  - Otherwise trim it and match it against `/^([01]\d|2[0-3]):([0-5]\d)$/`.
    - No match: call `logTool("find_slots", "declined", started, "invalid_time")` and return `say("Pass from_time as a 24-hour time such as 14:00.")`.
    - Match: `fromMinutes` is the hours times 60 plus the minutes.
- Call `actor.findSlots(date, fromMinutes)` and take `slots` and `more` from the result.
- When `slots` is empty, pick the text with these checks, in this order. The log line stays `declined` with `none_free`.
  1. The day is a Sunday: `The clinic is closed on Sundays.` (as now)
  2. `fromMinutes` is greater than 0: `There are no free times on ${spokenDate(date)} at or after ${fromSpoken}.` Here `fromSpoken` is `spokenClock` called with the string made of `date`, then `T`, then the trimmed `from_time`, then `+08:00`.
  3. Otherwise: `There are no free times left on ${spokenDate(date)}.` (as now)
- When `slots` is not empty, the first line of the text is `Free times on ${spokenDate(date)}: ${list}.` as now. If `more` is true, add one space and then this sentence to the end of that first line: `Later times are free too. To list them, call find_slots again with from_time.` The second line, starting `Slot IDs for book_slot, not to be read out:`, stays as it is.
- Keep `logTool`, `say`, `unreachable`, the `try` and `catch`, and the other three tools exactly as they are.

Add no new feature, no new tool, no new log field and no new dependency.

## Then

Run `cd clinic-receptionist` and `npm run typecheck` as two separate commands, and fix any type error in the two files.
