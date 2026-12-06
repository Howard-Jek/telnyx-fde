Edit only `clinic-receptionist/src/mcp.ts`. Make two small changes.

## 1. A KV failure during the token check must not log the token

**Problem.** In `readSession`, `await env.CLINIC_KV.get(\`session/${token}\`)` has no `try/catch`. When KV fails, the runtime throws an error whose message contains the key, and so the token. The error reaches the catch-all in `index.ts`, which logs `err.message`, so the token ends up in the logs.

**Change.**

- Wrap only that `CLINIC_KV.get` call in `try/catch`.
- On an error, return a new result, `{ reason: "kv_error" }`. Don't log, keep or return anything from the error object.
- In `handleMcp`, when the reason is `"kv_error"`:
  - log `{ route: "mcp", event: "mcp.request", outcome: "error", reason: "kv_error" }`
  - return HTTP 503 with header `Content-Type: application/json` and body `{"jsonrpc":"2.0","error":{"code":-32603,"message":"Session check failed"},"id":null}`
- The three existing denied reasons and their 401 response stay exactly as they are.

## 2. Accept a null patient_name

In `book_slot`'s input schema, change `patient_name: z.string().optional()` to `patient_name: z.string().nullish()`. The handler already passes `patient_name ?? ""`, so null becomes an empty name.

Change nothing else. Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in `mcp.ts` only.
