Edit only `clinic-receptionist/src/webhook.ts`, and only the function `resolveCaller`. Change nothing else.

## Why

Portal test calls have no phone number. `resolveCaller` gives a SIP address a stand-in number made from the SHA-256 of the whole address. On 6 Dec the portal's web dialer sent the same SIP user as `portal-user@sip.telnyx.com` on one call and as `portal-user@sip.telnyx.com.au` on the next. Those are two stand-ins, so a booking made on one call was missing on the next. Both domains are Telnyx's own, so treat them as one.

## The change

In the branch for a target containing `@`, keep the anonymous check exactly as it is. Then, before hashing:

- Make `const hashInput` equal to `target`, except when `target.toLowerCase()` ends with `@sip.telnyx.com.au`. In that case, `hashInput` is `target` with its last 3 characters (`.au`) removed, so `portal-user@sip.telnyx.com.au` becomes `portal-user@sip.telnyx.com`.
- Hash `hashInput` instead of `target`. Everything else stays the same: the digits taken from the hex, the leading `0`, and the length.

So an address on `sip.telnyx.com` keeps exactly the stand-in it has today, and the same user on `sip.telnyx.com.au` now gets that same stand-in. Every other address, and every phone number, gets exactly what it gets today.

Add one short comment above the new line saying why: the portal's web dialer sends the same user on both Telnyx domains.

Then run `npm run typecheck` inside `clinic-receptionist/` (run `cd clinic-receptionist` and `npm run typecheck` as two separate commands) and fix any type error in `webhook.ts`.
