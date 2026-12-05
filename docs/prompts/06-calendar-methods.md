Edit only `clinic-receptionist/src/calendar.ts`. Add five booking methods to the `ClinicCalendar` actor. Keep the existing `visit()` method exactly as it is, because other files still call it. No new files and no new dependencies. Don't log from the actor.

## Clinic rules

All times are Singapore time (UTC+8, no daylight saving).

- Open Monday to Friday 09:00 to 13:00 and 14:00 to 18:00, Saturday 09:00 to 13:00. Closed Sunday.
- Slots are 30 minutes and must end by closing. So Monday to Friday slots start at 09:00, 09:30 … 12:30 and 14:00, 14:30 … 17:30. Saturday slots start at 09:00, 09:30 … 12:30.
- Booking window: today and the next 7 days, by Singapore date.
- Only slots that start after the current time can be offered or booked.
- Don't use the server's time zone, `toLocaleString` or `Intl`. Get Singapore time by adding 8 hours to `Date.now()` and reading the `getUTC*` fields of that `Date`. Always call `Date.now()` for the current time.

## IDs and storage keys

- A slotId is the slot's start written as `YYYY-MM-DDTHH:MM+08:00`, for example `2026-12-10T15:00+08:00`.
- Every method strips its `phone` argument to digits only before using it.
- Keys in `this.ctx.storage`:
  - `booking/<slotId>` holds `{ phone, name, bookedAt }`, where `bookedAt` is `new Date().toISOString()`
  - `caller/<phone>` holds the caller's slotId as a string
  - `callback/<Date.now()>-<phone>` holds `{ phone, reason, createdAt }`

## Methods

All are `async` public methods. Export a type for each result.

1. `findSlots(date: string): Promise<string[]>`
   - `date` is `YYYY-MM-DD`. Return `[]` if it's malformed, outside the booking window, or a Sunday.
   - Walk that day's slots in time order. Skip any that start at or before now. Check each one with `get("booking/<slotId>")`. Return the first 3 free slotIds.

2. `book(phone: string, name: string, slotId: string)`
   - Returns `{ ok: true, slotId: string, movedFrom?: string }` or `{ ok: false, reason: "invalid_slot" | "taken" | "name_needed" }`.
   - Steps, in this order:
     1. If the phone has no digits, or `slotId` isn't a real slot by the rules above (exact format, a real slot start time for that weekday, starts after now, inside the window), return `invalid_slot`.
     2. Read `caller/<phone>` to get the caller's current slotId, if any.
     3. If it equals `slotId`, return `{ ok: true, slotId }` and change nothing.
     4. If `booking/<slotId>` exists, return `taken`.
     5. Name: use `name.trim()`. If that's empty and the caller has a current booking, reuse the name stored in that booking. If it's still empty, return `name_needed`.
     6. If the caller has a current booking whose slot starts after now, delete its `booking/<oldSlotId>` key and set `movedFrom` to the old slotId. If the old slot has already started, leave its key alone and don't set `movedFrom`.
     7. Write `booking/<slotId>` and `caller/<phone>`, then return `{ ok: true, slotId }` plus `movedFrom` if it was set.
   - Inside this method, only `await` calls to `this.ctx.storage`.

3. `cancel(phone: string)`
   - Returns `{ ok: true, slotId: string }` or `{ ok: false, reason: "no_booking" }`.
   - If the caller has a booking whose slot starts after now, delete both `booking/<slotId>` and `caller/<phone>` and return ok. Otherwise return `no_booking`.

4. `getBooking(phone: string): Promise<{ slotId: string; name: string } | null>`
   - Return the caller's booking if its slot starts after now. Otherwise return `null`. Don't delete anything.

5. `requestCallback(phone: string, reason: string)`
   - Returns `{ ok: true, key: string }` or `{ ok: false, reason: "invalid_phone" }` when the phone has no digits.
   - Store `reason.trim()` cut to at most 200 characters.

Keep the code small and plain: a few small private helpers for Singapore time and slot checks are fine.

Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in `calendar.ts` only.
