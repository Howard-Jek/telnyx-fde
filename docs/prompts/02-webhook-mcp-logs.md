Work only inside the `clinic-receptionist/` folder. It is a Telnyx Edge Compute TypeScript project. `src/index.ts` exports a `fetch(req, env)` handler. The global `Env` type (in `telnyx-env.d.ts`, do not edit it) has `env.CALENDAR` (actor namespace, `ClinicCalendar` with `visit(): Promise<number>`) and `env.CLINIC_KV` (KV namespace with `get(key): Promise<string | null>`).

Build the four pieces below. Keep each file short.

## 1. `package.json`

Add the dependency `"@modelcontextprotocol/sdk": "^1.32.2"`. Then run `npm install` inside `clinic-receptionist/`.

## 2. `src/log.ts`

Export `function log(fields: Record<string, unknown>): void`. It writes exactly one line: `console.log(JSON.stringify({ ts: new Date().toISOString(), ...fields }))`.

## 3. `src/webhook.ts`

Export `async function handleWebhook(req: Request, env: Env): Promise<Response>`.

Steps, in order:

1. Record the start time. Read the raw body once with `await req.text()`.
2. Verify the Telnyx signature. Write this as a separate function that returns `"ok"` or a failure reason string.
   - Public key: `process.env.TELNYX_PUBLIC_KEY`, base64 of 32 raw bytes. If missing or not 32 bytes, reason `no_public_key`.
   - Headers: `telnyx-signature-ed25519` (base64 signature) and `telnyx-timestamp` (unix seconds). If either is missing, reason `missing_headers`.
   - If the timestamp is not an integer, or is more than 300 seconds from now in either direction, reason `stale_timestamp`.
   - The signed message is the bytes of `` `${timestamp}|${rawBody}` ``.
   - Verify with Web Crypto: `crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"])`, then `crypto.subtle.verify("Ed25519", key, signatureBytes, messageBytes)`. If it returns false or anything throws, reason `bad_signature`.
3. If verification failed: log `{ route: "webhook", event: "webhook.vars", outcome: "denied", reason, duration_ms }` and return status 403 with JSON `{ "error": "invalid signature" }`.
4. Parse the body as JSON. If parsing fails return status 400. Read `data.payload.telnyx_end_user_target` (the caller's number) and `data.payload.call_control_id`. Strip the caller's number to digits only.
5. Inside a try block:
   - Read `clinic_mode` with `env.CLINIC_KV.get("clinic_mode")`. Use `"after_hours"` only if the value is exactly `"after_hours"`, otherwise `"open"`.
   - Call `env.CALENDAR.idFromName("sunrise").visit()`.
   - Return JSON `{ "dynamic_variables": { "caller_name": "caller number <visits>", "clinic_mode": <mode> } }`.
   - Log with outcome `"ok"`.
6. In the catch block: return JSON `{ "dynamic_variables": { "caller_name": "there", "clinic_mode": "open" } }` with status 200, and log with outcome `"fallback"` and `reason` set to the error message.

Every log line from steps 5 and 6 has: `call_control_id`, `route: "webhook"`, `event: "webhook.vars"`, `caller` (last 4 digits only), `outcome`, `duration_ms`. Never log the full number, the public key, the signature, or any header value.

## 4. `src/mcp.ts`

Export `async function handleMcp(req: Request, env: Env): Promise<Response>`.

Imports:

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
```

Steps:

1. Read the JSON-RPC method name for logging without consuming the body: `const rpc = await req.clone().json().catch(() => null)`.
2. Log one line: `{ route: "mcp", event: "mcp.request", http_method: req.method, rpc_method: rpc?.method ?? null, has_auth: req.headers.has("authorization"), outcome: "ok" }`. Never log the header's value.
3. Create a new server and a new transport on every request (stateless mode does not allow reuse):
   - `new McpServer({ name: "sunrise-clinic", version: "0.1.0" })`
   - Register one tool with `server.registerTool("clinic_status", { description: "Check that the clinic booking system is reachable. Takes no input." }, async () => { ... })`. The callback returns `{ content: [{ type: "text", text }] }` where `text` is `"The clinic booking system is online. The time in Singapore is <time>."` and `<time>` comes from `new Date().toLocaleString("en-SG", { timeZone: "Asia/Singapore" })`. Inside the callback log `{ route: "mcp", event: "tool.clinic_status", outcome: "ok", duration_ms }`.
   - `new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`
   - `await server.connect(transport)` then `return transport.handleRequest(req)`.

## 5. `src/index.ts`

Keep the line `export { ClinicCalendar } from "./calendar";` and its comment. Replace the handler body with routing on `new URL(req.url).pathname`:

- `POST /webhook` goes to `handleWebhook`.
- `/mcp` (any HTTP method) goes to `handleMcp`.
- Anything else returns status 404 with JSON `{ "error": "not found" }`.

Wrap the routing in try/catch. On an uncaught error, log `{ route: <pathname>, event: "unhandled", outcome: "error", reason: <error message> }` and return status 500 with JSON `{ "error": "internal error" }`.

## Finish

Run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in the files you wrote. Do not change `tsconfig.json`, `telnyx.toml`, `telnyx-env.d.ts` or `src/calendar.ts`. Do not add tests, comments beyond one line per function, or any other file.
