Edit only `clinic-receptionist/src/mcp.ts`. Change nothing else in it beyond what is described here.

## Why

On live calls, `env.CLINIC_KV.get("session/<token>")` in `readSession` sometimes throws: 4 of 143 requests on 6 Dec, in two Edge regions, sometimes after about 5.5 s. Each time `/mcp` answered HTTP 503 with `"id": null`, and Telnyx then waited 15 s for the tool call before giving up, so the caller heard 15 s of silence. Two changes: retry the KV read, and when it still fails, answer in a form Telnyx can match to its request.

## 1. Retry the session read in `readSession`

Replace the single `try { raw = await env.CLINIC_KV.get(...) } catch { return { reason: "kv_error" }; }` with up to two attempts:

- Add a constant `KV_TRY_MS = 2000` near `TOKEN_RE`.
- Each attempt races `env.CLINIC_KV.get(\`session/${token}\`)` against a 2,000 ms timer. Clear the timer when the race settles. Attach `.catch(() => {})` to the KV promise itself before racing, so a rejection that arrives after the timer won it is not left unhandled.
- An attempt fails if the KV call throws or the timer wins. A `null` result is not a failure: it is a real answer and still means `unknown_token`, with no retry.
- If the first attempt fails, log one line, then try once more straight away:
  `log({ route: "mcp", event: "mcp.kv_retry", reason: <first failure's label> })`
- If the second attempt also fails, return `{ reason: "kv_error", detail: <second failure's label> }`. Widen the `kv_error` member of `SessionResult` to carry `detail: string`.

A failure's label is `"timeout"` when the timer won. Otherwise it is built from the thrown value by a new function `safeErrorLabel(err: unknown, token: string): string`:
- Start from `err.name + ": " + err.message` for an `Error`, else `String(err)`.
- Replace every occurrence of the exact token string with `<token>` (use `split(token).join("<token>")`).
- Then replace any run of 43 or more characters from `[A-Za-z0-9_-]` with `<token>` (regex `/[A-Za-z0-9_-]{43,}/g`).
- Then mask runs of 5 or more digits with `#`, as `errorMessage` already does.
- Cut the result to at most 200 characters.

The runtime puts the KV key, which contains the token, into its error text. The token must never reach a log line, so both replacements are required.

## 2. Answer a failed session read in a form Telnyx can match

In `handleMcp`, in the `session.reason === "kv_error"` branch:

- Keep the log line, and add `detail: session.detail` to it.
- Read the JSON-RPC `id` from the request body: `const body = await req.clone().json().catch(() => null)`, then take `body.id` only if it is a string or a number.
- If there is such an id, return HTTP **200** with `Content-Type: application/json` and the body
  `{"jsonrpc":"2.0","id":<that id>,"error":{"code":-32603,"message":"The booking system is busy. Please try again."}}`
- If there is no such id (a notification, or a body that isn't JSON), keep the current 503 response exactly as it is now.

Run no tool and read no other KV key on this path. The `no_token`, `bad_token` and `unknown_token` paths and their 401 response stay exactly as they are.

## Rules

- Never log, return or print a token, a KV key, or an error message that hasn't been through `safeErrorLabel`.
- Keep the code plain: no new files, no new dependencies, no classes.
- Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in `mcp.ts`.
