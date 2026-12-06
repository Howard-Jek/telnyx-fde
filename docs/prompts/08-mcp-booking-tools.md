Edit `clinic-receptionist/src/mcp.ts` and `clinic-receptionist/package.json`, and create `clinic-receptionist/src/spoken.ts`. Change no other file.

Goal: replace the dummy `clinic_status` tool with the four booking tools. Only callers with a valid session token can reach them.

## 1. Add zod

Add `"zod": "^4.6.7"` to `dependencies` in `package.json`, then run `npm install` inside `clinic-receptionist/`. Use `import { z } from "zod";` for the tool input schemas.

## 2. New file `src/spoken.ts`: dates and times in words

Use pure functions only, with no I/O and no logging. Work out Singapore time the same way as `calendar.ts`: add 8 hours to `Date.now()` and read the `getUTC*` fields. Don't use `Intl`, `toLocaleString` or the server's time zone. Export these:

- `dateForDay(day: string): string | null`
  - Trim and lowercase `day`.
  - `"today"` returns today's Singapore date and `"tomorrow"` the next one.
  - A full English weekday name (`"monday"` … `"sunday"`) returns the first date 1 to 7 days after today that falls on that weekday. So "monday" said on a Monday means next Monday.
  - Anything else returns `null`.
  - The result is formatted as `YYYY-MM-DD`.
- `spokenDate(date: string): string`: turns `2026-12-10` into `"Thursday the 10th"`.
  - Ordinals: 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st, 22nd, 23rd … 31st.
- `spokenClock(slotId: string): string`: turns a slotId like `2026-12-10T09:30+08:00` into a 12-hour time.
  - Examples: `"9:30 AM"`, `"9 AM"`, `"12 PM"`, `"12:30 PM"`, `"5:30 PM"`.
  - Show the minutes only when they aren't `:00`.
- `spokenSlot(slotId: string): string`: returns `` `${spokenDate(date part)} at ${spokenClock(slotId)}` ``, for example `"Thursday the 10th at 3 PM"`.

## 3. `mcp.ts`: check the session token first

Keep the non-POST 405 branch exactly as it is. Then, before anything else:

1. Read the `authorization` header. It must be `Bearer <token>`, where `<token>` matches `/^[A-Za-z0-9_-]{43}$/`.
2. Read `await env.CLINIC_KV.get("session/" + token)`. The value is a JSON string, `{"caller": "<digits>", "call_control_id": "<id>"}`.
3. If the check fails, set `reason`:
   - `"no_token"` if the header is missing
   - `"bad_token"` if it isn't `Bearer` plus a matching token
   - `"unknown_token"` if the KV value is missing, isn't valid JSON, or `caller` isn't a non-empty string of digits only
4. On failure, log `{ route: "mcp", event: "mcp.request", outcome: "denied", reason }` and return HTTP 401:
   - header `WWW-Authenticate: Bearer`
   - JSON body `{"jsonrpc":"2.0","error":{"code":-32001,"message":"Unauthorized"},"id":null}`
5. Never log or return the token or the header value.

On success, keep the existing `mcp.request` log line with these changes:

- add `call_control_id` (from the session)
- add `caller`, which is the last 4 digits of the session's caller
- remove `has_auth`

## 4. `mcp.ts`: the four tools

- Remove `clinic_status` completely.
- Keep the server name and the stateless transport setup as they are.
- Register the four tools below. Each one reads `caller` and `call_control_id` from the session, and calls the actor through `env.CALENDAR.idFromName("sunrise")`. The actor's methods and result types are in `calendar.ts`. Don't change that file.
- Each tool returns `{ content: [{ type: "text", text }] }`.
- Each tool logs exactly one line: `{ call_control_id, route: "mcp", event: "tool.<name>", caller: <last 4 digits>, outcome, reason?, duration_ms }`. The outcome is one of:
  - `"ok"`
  - `"declined"`: the tool ran but the answer is no. Add `reason`.
  - `"error"`: something threw. Set `reason` to the error message, and return the text `"The booking system isn't reachable right now."` with `isError: true`.
- Never log patient names or callback reasons.

### find_slots

- Description: `"List up to 3 free appointment times on one day. Pass day as today, tomorrow or a weekday name. Read only the spoken times to the caller, never the slot IDs."`
- Input: `day` (string, described as `"today, tomorrow, or a weekday name such as monday"`).
- If `dateForDay(day)` is `null`, decline with reason `invalid_day`. Text: `"I can only look up today, tomorrow or a day of the week in the next 7 days."`
- Otherwise call `findSlots(date)`.
- If it returns no slots, decline with reason `none_free`. Text:
  - on a Sunday: `"The clinic is closed on Sundays."`
  - on any other day: `` `There are no free times left on ${spokenDate(date)}.` ``
- If it returns slots, the text is `` `Free times on ${spokenDate(date)}: ${list}.` `` followed by a new line and `` `Slot IDs for book_slot, not to be read out: ${pairs}.` ``
  - `list` joins the `spokenClock` values: "9 AM" for one, "9 AM or 9:30 AM" for two, "9 AM, 9:30 AM or 10 AM" for three.
  - `pairs` is `` `${spokenClock(id)} = ${id}` `` for each slot, joined with `"; "`.

### book_slot

- Description: `"Book a slot from find_slots, or move the caller's existing booking to it. Call only after the caller has clearly said yes to that time. patient_name is needed only when the caller has no booking yet."`
- Input: `slot_id` (string) and optional `patient_name` (string).
- Call `book(caller, patient_name ?? "", slot_id)`.
- If it succeeds:
  - with `movedFrom`: `` `Done. The booking has moved from ${spokenSlot(movedFrom)} to ${spokenSlot(slotId)}.` ``
  - without it: `` `Done. Booked for ${spokenSlot(slotId)}.` ``
- If it fails, decline with the actor's reason:
  - `taken`: `"That time has just been taken. Find another time with find_slots."`
  - `invalid_slot`: `"That time can't be booked. Find another time with find_slots."`
  - `name_needed`: `"Ask for the patient's name, then call book_slot again with patient_name."`

### cancel_booking

- Description: `"Cancel the caller's upcoming booking. Call only after the caller has clearly said yes to cancelling it."`
- No input.
- Call `cancel(caller)`.
- If it succeeds: `` `Cancelled the booking for ${spokenSlot(slotId)}.` ``
- If there's no booking, decline with reason `no_booking`. Text: `"There is no upcoming booking to cancel."`

### request_callback

- Description: `"Ask clinic staff to call the caller back. Pass one short sentence on what it is about."`
- Input: `reason` (string).
- Call `requestCallback(caller, reason)`.
- If it succeeds: `"Saved. A staff member will call back during opening hours."`
- If it fails, decline with the actor's reason. Text: `"The callback request couldn't be saved."`

Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in `mcp.ts` and `spoken.ts` only.
