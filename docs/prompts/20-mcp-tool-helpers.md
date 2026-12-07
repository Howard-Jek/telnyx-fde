Edit only `clinic-receptionist/src/mcp.ts`. Change no other file.

## Why

`handleMcp` is over 350 lines. Each of the four tool handlers writes the same nine-line log call three times, and the same "isn't reachable" reply once. A reader can't see what a tool does for the repetition. This prompt pulls the repetition into three small helpers. It must not change what the code does: the same log lines, the same replies, the same status codes.

## What must stay exactly as it is

- Everything above the line `const rpc = await req.clone().json().catch(() => null) as { method?: string } | null;`. That is the method check, the session lookup and the three error responses. Do not touch it.
- The `mcp.request` log call, the `McpServer` line, the `const actor` line, and every comment already in the file.
- Each tool's name, description and `inputSchema`.
- The four lines at the end that create the transport, connect it and return.

## 1. Add three helpers

Put them inside `handleMcp`, directly after the `const actor = env.CALENDAR.idFromName("sunrise");` line. Give each a one-line `//` comment saying what it is for.

- `logTool(tool, outcome, started, reason)`
  - `tool` is a string, `outcome` is `"ok" | "declined" | "error"`, `started` is a number, and `reason` is an optional string.
  - It calls `log` once with these fields, in this order: `call_control_id` (from `session.call_control_id`), `route` (`"mcp"`), `event` (`tool.` followed by the tool name), `caller` (`callerLast4`), `outcome`, then `reason` only when one was passed, then `duration_ms` (`Date.now() - started`).
  - When no reason is passed, the log line must have no `reason` field at all, not an empty or undefined one.
- `say(text)`: returns the tool result `{ content: [{ type: "text", text }] }`.
- `unreachable()`: returns the tool result with the text `The booking system isn't reachable right now.` and `isError: true`.

## 2. Rewrite the four tool handlers to use them

In each handler, replace every `log({ ... })` call with one `logTool(...)` call, every `{ content: [{ type: "text", text: ... }] }` result with `say(...)`, and every "isn't reachable" result with `unreachable()`. Remove the `duration_ms` variables that are no longer used.

Keep all of this the same:

- The order of work in every branch: do the actor call, build the reply text, write the log line, then return.
- Every reply text, word for word.
- Every outcome and reason:
  - `find_slots`: `declined` with `invalid_day`; `declined` with `none_free`; `ok`; `error` with `errorMessage(err)`.
  - `book_slot`: `declined` with `result.reason`; `ok`; `error` with `errorMessage(err)`.
  - `cancel_booking`: `declined` with `result.reason`; `ok`; `error` with `errorMessage(err)`.
  - `request_callback`: `declined` with `result.reason`; `ok`; `error` with `errorMessage(err)`.
- The `messages` record in `book_slot`, typed `Record<typeof result.reason, string>`.
- The `try` and `catch` in each handler. In `find_slots` the `invalid_day` check stays before the `try`.

Add no new feature, no new tool, no new log field and no new dependency.

## Then

Run `cd clinic-receptionist` and `npm run typecheck` as two separate commands, and fix any type error in `src/mcp.ts`.
