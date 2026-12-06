Create one new file, `clinic-receptionist/scripts/double-book.ts`. Edit no other file.

It is a test script run from a laptop with `node scripts/double-book.ts [day]` from inside `clinic-receptionist/`. Node 26 runs TypeScript directly by stripping the types, so use only erasable syntax: no enums, namespaces, parameter properties or decorators. Use only Node built-ins (`node:child_process`, `node:crypto`, `node:util`) and the global `fetch` and `performance`. Add no dependencies.

## What it proves

Two different callers ask the live `/mcp` endpoint to book the same slot at the same moment. The `ClinicCalendar` actor handles one call at a time, so exactly one caller gets the slot and the other gets `taken`. The script must also show that both requests really were in flight at the same time.

## Constants

- `MCP_URL = "https://clinic-receptionist-2a675989-3.telnyxcompute.com/mcp"`
- `KV_NAMESPACE = "f85e2582-885b-4988-bc89-495c27689308"`
- `CLI = "telnyx-edge"` (expected on the PATH)
- Two test callers, digits only: A is `6500000001`, B is `6500000002`. Their names are `Test Patient A` and `Test Patient B`.
- `day` is the first command-line argument, or `"tomorrow"` if there is none.

## Steps

1. Make a run id with `Date.now().toString(36)`. Caller A's `call_control_id` is `double-book-<runId>-a`, and B's is `double-book-<runId>-b`.
2. Make one token per caller: 32 bytes from `randomBytes`, encoded base64url with no padding (43 characters). Never print, log or write a token anywhere except as an argument to the KV commands below.
3. Save each caller's session: run `telnyx-edge storage kv key put <KV_NAMESPACE> session/<token> <json> --ttl 10m` with `execFile` (promisified, no shell), where `<json>` is `JSON.stringify({ caller, call_control_id })`. Discard the command's output. If it fails, print `Could not save a test session (exit code N).` without its stderr, which may contain the key, and exit with code 2.
4. Write a helper `callTool(token, name, args)`. It POSTs to `MCP_URL` with the headers `Content-Type: application/json`, `Accept: application/json, text/event-stream` and `Authorization: Bearer <token>`, and the body `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":<name>,"arguments":<args>}}`. It returns `{ status, text, startMs, endMs }`: `text` is `result.content[0].text` from the JSON response, or `""` if missing; `startMs` is `performance.now()` just before `fetch`, and `endMs` is `performance.now()` just after the body has been read. It does not throw on a non-200 status; it returns the status.
5. Warm up and clear old state: call `cancel_booking` (arguments `{}`) for A and B at the same time with `Promise.all`. This also opens two connections, so the race starts evenly. A 401 means `/mcp` can't see the new session in KV yet: wait 2 seconds and retry that caller, up to 10 tries. If it is still 401, print `Test session not visible to /mcp after 20 s.` and go to cleanup with exit code 2. Any other non-200 status: print it and go to cleanup with exit code 2.
6. Find a slot: call `find_slots` with `{ day }` using A's token. Take the first slot ID in the text matching `/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+08:00/`. If there is none, print the tool's text and `Try another day, for example: node scripts/double-book.ts monday`, then go to cleanup with exit code 2. Otherwise print `Slot: <slotId>`.
7. The race: create both `book_slot` promises in the same tick, before awaiting either. A sends `{ slot_id, patient_name: "Test Patient A" }`, and B sends `{ slot_id, patient_name: "Test Patient B" }`. Then await both with `Promise.all`.
8. Classify each answer: `booked` if the text starts with `Done.`, `taken` if the text includes `just been taken`, otherwise `other`.
9. Print a report with times in ms relative to the earlier of the two `startMs`, in this shape:
   ```
   Caller A (…0001): booked  sent +0 ms, answered +612 ms  "Done. Booked for ..."
   Caller B (…0002): taken   sent +1 ms, answered +655 ms  "That time has just been taken. ..."
   In flight together: yes (both sent before either was answered)
   Result: PASS, one booking and one clean "taken"
   ```
   "In flight together" is yes when the later `startMs` is earlier than the earlier `endMs`. PASS needs exactly one `booked`, exactly one `taken`, and in flight together. Otherwise print `Result: FAIL` with the counts, and if the requests were not in flight together, add `Not a real race: run it again.`
10. Print `Logs: telnyx-edge logs clinic-receptionist --since 5m | grep double-book-<runId>`.
11. Cleanup always runs (wrap steps 5 to 10 in `try`/`finally`): call `cancel_booking` for both callers and ignore the results, then delete both session keys with `telnyx-edge storage kv key delete <KV_NAMESPACE> session/<token> --yes` (`execFile`, output discarded). Print `Cleaned up: test bookings cancelled, test sessions deleted.` If a delete failed, print `Cleanup: a test session could not be deleted. It expires in 10 minutes.` instead.
12. Set `process.exitCode`: 0 on PASS, 1 on FAIL, 2 on a setup problem. Don't call `process.exit` before cleanup has run.

Never print a token, a full phone number, or a command's stderr. Keep it one short, plain file.

Then run `npm run typecheck` inside `clinic-receptionist/` to confirm nothing else broke. This new file is outside `tsconfig.json`'s `include`, so it isn't checked there. Don't change `tsconfig.json`.
