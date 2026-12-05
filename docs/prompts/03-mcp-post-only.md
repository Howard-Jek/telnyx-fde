Edit only `clinic-receptionist/src/mcp.ts`.

Problem: a `GET /mcp` request never gets a response. In stateless mode the transport opens an event stream for GET and keeps it open forever.

Fix: in `handleMcp`, after the existing `mcp.request` log line and before the server is created, add a check. If `req.method` is not `"POST"`:

- log `{ route: "mcp", event: "mcp.request", outcome: "denied", reason: "method_not_allowed" }`
- return status 405 with header `Allow: POST` and JSON body `{ "jsonrpc": "2.0", "error": { "code": -32000, "message": "Method not allowed." }, "id": null }`

Also change the existing `mcp.request` log line so it is only written for POST requests (move it after the new check), so each request logs one line, not two.

Then run `npm run typecheck` inside `clinic-receptionist/`. Change nothing else.
