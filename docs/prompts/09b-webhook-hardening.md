Edit only `clinic-receptionist/src/webhook.ts` and `clinic-receptionist/src/mcp.ts`. Make these four small changes and nothing else.

## 1. webhook.ts: a withheld SIP caller is no caller

In the caller rules, a target containing `@` gets the SHA-256 stand-in. A withheld number can also arrive as a SIP address such as `anonymous@anonymous.invalid`, and then every withheld caller would share one stand-in, and so one booking.

Change the SIP rule: take the part before the first `@`, drop a leading `sip:` or `sips:` (any case), and lowercase it. If that part is empty, `anonymous`, `unknown`, `restricted`, `private` or `unavailable`, there is no caller, exactly as for a target with no `@`. Otherwise keep the stand-in as now, hashed from the whole trimmed target.

## 2. webhook.ts: the actor call can't throw outside its step

`env.CALENDAR.idFromName("sunrise").getBooking(caller)` is evaluated while the `Promise.all` array is being built. If `idFromName` throws synchronously, the error escapes without its step name, and the KV calls already started are left unawaited.

Wrap it so it can only reject: `(async () => env.CALENDAR.idFromName("sunrise").getBooking(caller))()`. Pass that to `withDeadline` with step `"actor"`, as now.

## 3. Both files: no long digit runs in logged error text

The actor's errors come from Telnyx's runtime, and their text isn't visible to us. If one contains a storage key such as `caller/6591234567`, the full phone number would reach the logs. The log rule is last 4 digits only.

- In `webhook.ts`, where the fallback `reason` is the error message (a `kv` or `actor` error that isn't a timeout), replace every run of 5 or more digits in it with `#`.
- In `mcp.ts`, make `errorMessage` do the same: `(err instanceof Error ? err.message : String(err)).replace(/\d{5,}/g, "#")`.

## 4. webhook.ts: log whether Telnyx verified the caller ID

Add `verified` to the webhook's `ok` and `fallback` log lines: `true` only when `payload.telnyx_end_user_target_verified === true`, otherwise `false`. Don't change any response.

Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in these two files only.
