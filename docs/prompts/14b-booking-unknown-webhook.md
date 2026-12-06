Edit only `clinic-receptionist/src/webhook.ts`, and only two string values in `handleWebhook`. Change nothing else.

## Why

`has_booking` tells the assistant whether the caller had a booking when the call started. Today it is `"no"` in two places where the webhook doesn't actually know, and the assistant then tells a caller who has a booking that they have none. The assistant now treats `"unknown"` as "can't look up bookings on this call". In both places below there is no session token either, so the caller can't use the booking tools.

## The changes

1. In the response returned in the branch that logs `reason: "no_caller"` (a caller with no usable number, so no lookup and no token), change `has_booking: "no"` to `has_booking: "unknown"`.
2. In the response returned in the `catch (err)` block, the one that logs `outcome: "fallback"` (a KV, actor, encryption or session step failed or timed out), change `has_booking: "no"` to `has_booking: "unknown"`.

Leave `has_booking: "no"` in the branch where the caller was looked up and has no booking: there it is a real answer. Leave `"yes"` as it is. Don't change any other value, log line or logic.

Then run `npm run typecheck` inside `clinic-receptionist/` (run `cd clinic-receptionist` and `npm run typecheck` as two separate commands) and fix any type error in `webhook.ts`.
