Edit only `clinic-receptionist/src/webhook.ts` and `clinic-receptionist/src/mcp.ts`. Two small changes.

## 1. webhook.ts: tell a wrong signature apart from a crypto failure

Problem: in `verifySignature`, the last `try/catch` returns `"bad_signature"` both when `crypto.subtle.verify` returns `false` and when `importKey` or `verify` throws. A runtime that can't do Ed25519 would look exactly like a wrong key.

Change:

- Make `verifySignature` return `Promise<{ reason: string; error?: string }>` instead of `Promise<string>`. Every existing `return "<reason>"` becomes `return { reason: "<reason>" }`, and the success case becomes `return { reason: "ok" }`.
- In the last `try/catch` only:
  - if `verify` returns `false`, return `{ reason: "bad_signature" }` (unchanged meaning)
  - if `importKey` or `verify` throws, return `{ reason: "crypto_error", error }`, where `error` is the thrown value's `name` and `message` joined as `"<name>: <message>"` (use `String(err)` if it isn't an `Error`), cut to at most 200 characters
- In `handleWebhook`, read `const { reason, error } = await verifySignature(req, rawBody);`. In the denied log line, add the field `error` only when it is set. Change nothing else in that log line or in the 403 response.

Do not log the public key, the signature header or the request body.

## 2. mcp.ts: make `clinic_status` touch the actor and KV

Goal: one `tools/call` to `clinic_status` proves the actor and KV both work on Edge.

- Rename the `_env` parameter of `handleMcp` to `env`.
- Inside the `clinic_status` handler, inside a `try`:
  - `const modeRaw = await env.CLINIC_KV.get("clinic_mode");` and `const clinic_mode = modeRaw === "after_hours" ? "after_hours" : "open";`
  - `const checks = await env.CALENDAR.idFromName("sunrise").visit();`
  - text: `` `The clinic booking system is online. Clinic mode is ${clinic_mode}. This is check number ${checks}. The time in Singapore is ${...same toLocaleString as now...}.` ``
  - log `{ route: "mcp", event: "tool.clinic_status", outcome: "ok", clinic_mode, checks, duration_ms }`
  - return `{ content: [{ type: "text", text }] }`
- In the `catch (err)`:
  - log `{ route: "mcp", event: "tool.clinic_status", outcome: "error", reason: <err message or String(err)>, duration_ms }`
  - return `{ content: [{ type: "text", text: "The clinic booking system is not reachable right now." }], isError: true }`
- Keep the tool name, description and everything else in the file as it is.

Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in those two files only. Change nothing else.
