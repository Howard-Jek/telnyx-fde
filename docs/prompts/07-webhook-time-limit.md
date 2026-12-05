Edit only `clinic-receptionist/src/webhook.ts`. No new files and no new dependencies.

## Why

On a live call the webhook's KV read or actor call hung. Telnyx gave up after 8 seconds and the caller sat in silence. The handler logged nothing, because it only logs after both calls finish. Two changes fix this:

1. The webhook always answers within 2.5 seconds.
2. Every log line shows how long each step took.

## 1. A time limit on the KV read and the actor call

- Add a constant `TIME_LIMIT_MS = 2500`. The deadline is `started + TIME_LIMIT_MS`, where `started` is the existing `Date.now()` at the top of `handleWebhook`.
- Add a small private helper that waits for a promise until the deadline. If the promise settles first, return its value, or rethrow its error. If the deadline comes first, throw an error that records the step name and has the message `"timeout"`. Clear the timer once the wait is over, whichever way it ends.
- Run `env.CLINIC_KV.get("clinic_mode")` through the helper with step name `"kv"`, then `env.CALENDAR.idFromName("sunrise").visit()` with step name `"actor"`. Both use the same deadline. Don't start the actor call until the KV read has finished, as now.
- Keep the existing `catch` that returns the defaults (`caller_name: "there"`, `clinic_mode: "open"`, status 200). It now also catches the timeout.

## 2. Step timings in the log

- Keep a `step_ms` object. After each step finishes, record its time in milliseconds under its name:
  - `verify`: the `verifySignature` call
  - `kv`: the KV read
  - `actor`: the actor call
- Don't record a step that timed out or threw.
- Track which step is running: set it to `"kv"` before the KV read, then to `"actor"` before the actor call.
- Add `step_ms` to the `ok` log line.
- In the `fallback` log line:
  - add `step` (the step that was running when it failed or timed out)
  - add `step_ms`
  - set `reason` to `"timeout"` for a timeout, and to the error message as now for any other error
- Leave the `denied` log line and the 403 response exactly as they are.

Keep every other field, the response shapes and the signature check unchanged. Don't log the request body, headers or keys.

Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in `webhook.ts` only.
