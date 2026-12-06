Edit only `clinic-receptionist/src/webhook.ts`. Make these two changes and nothing else.

## Why

An independent review of the 6 Dec test calls found two weak spots in the webhook.

1. When the webhook misses its time limit it falls back with no session token, so the whole call has no booking tools. On 6 Dec one webhook took 2,231 ms against the 2,500 ms limit. Telnyx's webhook timeout is set to 8,000 ms on the assistant, so 4,000 ms is safe.
2. Prompt 13 made `sip.telnyx.com.au` count as `sip.telnyx.com`, but Telnyx has more regional SIP domains (`sip.telnyx.eu`, `sip.telnyx.ca`, `sip.telnyx.me`, `sip.telnyx.asia`), and the portal's web dialer could send the same user on any of them. Every Telnyx SIP domain should give the same stand-in.

## 1. The time limit

Change `const TIME_LIMIT_MS = 2500;` to `const TIME_LIMIT_MS = 4000;`. Put one short comment above it: a fallback means no token and so no booking tools for the call, and Telnyx's webhook timeout is set to 8 s.

## 2. One stand-in for every Telnyx SIP domain

In `resolveCaller`, replace the prompt 13 comment and the `const hashInput = ...` line with this logic. Keep the anonymous check above it, and the hashing below it, exactly as they are.

- Add a module-level constant next to `TIME_LIMIT_MS`:
  `const TELNYX_SIP_DOMAINS = new Set(["sip.telnyx.com", "sip.telnyx.com.au", "sip.telnyx.eu", "sip.telnyx.ca", "sip.telnyx.me", "sip.telnyx.asia"]);`
- In `resolveCaller`, take `const at = target.lastIndexOf("@");` and `const domain = target.slice(at + 1).toLowerCase();`.
- If `TELNYX_SIP_DOMAINS.has(domain)`, then `hashInput` is `target.slice(0, at + 1) + "sip.telnyx.com"`. That keeps everything up to and including the `@` exactly as sent, and replaces only the domain. Otherwise `hashInput` is `target`.
- Comment above it: the portal's web dialer sends the same user on more than one Telnyx regional domain, so every Telnyx SIP domain counts as `sip.telnyx.com`.

So `user@sip.telnyx.com` hashes exactly what it hashed before, and the same user on any regional Telnyx domain gets that same stand-in. Every other address, and every phone number, is handled exactly as before.

Then run `npm run typecheck` inside `clinic-receptionist/` (run `cd clinic-receptionist` and `npm run typecheck` as two separate commands) and fix any type error in `webhook.ts`.
