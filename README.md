# Sunny: an AI phone receptionist for a Singapore GP clinic

A small clinic's front desk misses calls at lunch and after 6 PM, and every missed call is a patient who books somewhere else. Sunny answers those calls for the fictional Sunrise Family Clinic. She greets returning callers by name, books, moves and cancels appointments, answers questions about hours, address and fees, and takes callback requests. When the clinic closes, one value in Telnyx KV switches every new call to an after-hours path, with no redeploy.

It is built on a Telnyx AI Assistant with a six-node Conversation Workflow. The backend is one Telnyx Edge Compute function (TypeScript) that serves a signed dynamic-variables webhook and an MCP server. Bookings live in a Stateful Actor. Every line of code was written by a Telnyx-hosted model (MiniMax-M3) through OpenCode.

## How to try it

**There is no phone number to dial.** This was a deliberate decision on 6 Dec, and it means requirement 7 is only partly met:

- A Singapore local number (the account's country) needs a company registration number and certificate, ID and proof of a Singapore address, then about 72 hours of checks. It would have arrived on demo day at best.
- On a Trial account, only the account's verified number can call in, so reviewers couldn't dial it anyway.
- A US number needs no documents, but a Trial account can't order outside its own country, and moving to Paid needs more account setup.

So the live demo uses the portal's "Call your assistant" web call, which I place. The public endpoints are below. Both are locked, by design:

| URL | What it does without the right credentials |
| --- | --- |
| `https://clinic-receptionist-2a675989-3.telnyxcompute.com/webhook` | Unsigned, forged or stale requests get `403` (logged as `missing_headers`, `bad_signature` or `stale_timestamp`) |
| `https://clinic-receptionist-2a675989-3.telnyxcompute.com/mcp` | No token, or an unknown one, gets `401`. Only `POST` is accepted (anything else gets `405`) |

**Things to try on a call** (each one takes a different path through the workflow):

- "I'd like to book an appointment for Monday." Sunny offers up to three times, reads your pick back, asks your name, then books it.
- Call again from the same number. She greets you by name and mentions your booking. Ask to move or cancel it.
- "What time do you close on Saturday?" She answers from the FAQ node, with no tool call.
- "Can I speak to a person?" She takes a one-line message for a callback.
- Say nothing. She checks in after 10 seconds, and the call ends after 30 seconds of silence.
- With the flag set to `after_hours`, any call goes to the after-hours path: she says the clinic is closed, and can still book or take a message.

**Run the double-booking test yourself** (needs Node 26 and a logged-in `telnyx-edge` CLI on your `PATH`):

```bash
cd clinic-receptionist && node scripts/double-book.ts tomorrow
```

It saves two short-lived test sessions for two different callers, sends both `book_slot` requests for the same slot in the same instant through the live `/mcp`, and prints who got it. Expect one `booked`, one `taken` and "In flight together: yes". Then it cancels the test booking and deletes the test sessions. It never prints a token or a full number.

## Architecture

```
 Caller (portal web call)
    │
    ▼
 Telnyx AI Assistant ── six-node Conversation Workflow (assistant/workflow.json)
    │  1. at call start: POST /webhook (Ed25519-signed)
    │  2. during the call: MCP tool calls to /mcp,
    │     each carrying that caller's token as a Bearer header
    ▼
 Telnyx Edge Compute: one function, "clinic-receptionist"
    ├── /webhook ──┬── KV: read clinic_mode
    │              ├── KV: write session/<token> → {caller, call_control_id}, 1 h expiry
    │              └── Actor ClinicCalendar("sunrise"): getBooking(caller)
    │              returns caller_name, has_booking, booking_time, clinic_mode
    │              plus mcp_token, AES-256-GCM encrypted
    │
    └── /mcp ──────┬── KV: look up session/<token> → caller
                   └── Actor ClinicCalendar("sunrise"):
                       findSlots, book, cancel, requestCallback
```

A step-by-step version of one call is in [docs/architecture.html](docs/architecture.html).

## What the brief asked for, and where it is

The numbering follows the requirements table in `docs/architecture.html`.

| # | Requirement | What was built | Evidence |
| --- | --- | --- | --- |
| 1 | Workflow with a speak node, prompt nodes and conditional edges, callable by phone | Six nodes: a Greeting speak node and five prompt nodes, with AI edges and a variable-comparison edge on `clinic_mode` | Portal calls on 6 Dec walked Greeting → Intent → Bookings → Escalate, Intent → FAQ, and Intent → After-hours, read from each conversation's `flow_transitions`. **Not met: no phone number** (see above) |
| 2 | Custom MCP server with at least 3 tools | `/mcp` with `find_slots`, `book_slot`, `cancel_booking`, `request_callback`, authenticated per caller | Live calls on 6 Dec ran all four: `find_slots`, `book_slot` (a new booking and moves), `cancel_booking` (call 12) and `request_callback` |
| 3 | Dynamic variables from an Edge webhook that affect routing | `caller_name`, `has_booking`, `booking_time`, `clinic_mode`. `clinic_mode` drives the after-hours edge | A returning caller was greeted "Hi Howard". Setting `clinic_mode` to `after_hours` sent the next call to After-hours with no redeploy (6 Dec, 4:24 PM) |
| 4a | Edge Function, shipped with `telnyx-edge ship` | One project serving `/webhook` and `/mcp` | Live. The last ship (6 Dec, 8:02 PM) took 55 s |
| 4b | KV | The `clinic_mode` flag, and one-hour session tokens that map a caller's token to their number | Flag flipped live. Tokens proven: booked on one call, greeted by name on the next (6 Dec) |
| 4c | Stateful Actor doing a read-then-write that would otherwise need a lock | `ClinicCalendar` books a slot only if it is still free, and moves a booking in one step | `scripts/double-book.ts` passed twice on Edge: both requests in flight together, one `ok`, one `taken` (6 Dec) |
| 5 | Observability | One JSON log line per request, joined by `call_control_id`, with per-step timings; `telnyx-edge metrics`; a real bug found from the logs. The brief asks for caller, node and outcome on each webhook log line. Caller and outcome are there. The node isn't: the webhook runs once, before any node, and Telnyx's docs don't say the node is sent with MCP requests (**confirm**). The node path comes from Telnyx's Conversations API, joined by the same `call_control_id` | See [Observability](#observability) and [One thing that broke](#one-thing-that-broke) |
| 6 | All code written by Telnyx models through OpenCode | MiniMax-M3 wrote every code change, from 27 saved prompts | `docs/prompts/` |
| 7 | Public URLs, docs and a number reviewers can call | Public Edge URLs, this README | **Partly met.** No number (see above) |

## The workflow

The live workflow is exactly `assistant/workflow.json`. It was sent with `POST /v2/ai/assistants/{id}` (Update Assistant) and read back field by field. The file also holds the greeting, the base prompt and the variable defaults. The 30-second silence limit (`telephony_settings.user_idle_timeout_secs`) was set by a separate API call, because that object carries account IDs.

| Node | Type | Prompt | Tools | Job |
| --- | --- | --- | --- | --- |
| Greeting | Speak | Verbatim: "Hi {{caller_name}}, thanks for calling Sunrise Family Clinic. I'm Sunny, the clinic's AI assistant, and this call may be recorded. How can I help you today?" | none | Start node. Greets by name and discloses AI and recording |
| Intent | Prompt | Appends to the base prompt | Hang Up only (MCP tools still reach it, see below) | Finds out what the caller needs, mentions an existing booking, and hands off |
| Bookings | Prompt | Appends | All MCP tools | Books, moves or cancels. At most three times offered, read back, clear yes first |
| FAQ | Prompt | Appends | Hang Up only (MCP tools still reach it) | Hours, address and fee, from fixed facts only |
| Escalate | Prompt | Appends | All MCP tools | Takes a one-line reason and saves a callback with `request_callback` |
| After-hours | Prompt | **Replaces** the base prompt | All MCP tools | Says the clinic is closed once, can book or take a message, never promises a transfer |

**Append or replace.** Append is the default, because the shared rules (no medical advice, call 995 in an emergency, read the time back, never claim what a tool didn't confirm) have to reach every node. After-hours replaces the base prompt so that its very first line says the clinic is closed, instead of adding that after twenty sentences written for an open clinic. Replacing has a cost, and this build paid it. The first After-hours prompt was a hand-kept copy of the base prompt, and a review of the 6 Dec calls found it had drifted: its "only say it's done if a tool says so" rule covered booking but not cancelling, though `cancel_booking` can run there. Since prompt 15, After-hours is a new opening followed by the base prompt word for word, and each update since then was checked by script to confirm the two still match.

| Edge | Condition |
| --- | --- |
| Greeting → Intent | Default (the speak node's one required edge) |
| Intent → After-hours | Variable comparison: `clinic_mode == "after_hours"`. On calls, Telnyx checks this before the model's turn, whatever its place in the list |
| Intent → Bookings | AI: the caller wants to book, move or cancel |
| Intent → FAQ | AI: hours, address, fees or services |
| Intent → Escalate | AI: asks for a person, is upset, or needs something the assistant can't do |
| Bookings → Intent, FAQ → Intent | AI: the caller wants something else |
| Bookings → Escalate, FAQ → Escalate | AI: the caller asks for a person |

After-hours and Escalate have no outgoing edges, so an after-hours call can't loop back through the flag check.

**Tool scoping, found on live calls.** MCP tools don't appear in a node's tool list. With every node inheriting every tool, a 6 Dec call did the whole booking inside Intent and never took the Bookings edge. I set Intent and FAQ to `tools_mode: "replace"` with only the shared Hang Up tool, the next call booked in Bookings, and I took that as proof the MCP tools were hidden. A later call showed it wasn't: `cancel_booking` ran inside Intent on that same setting. A node's tool settings don't cover an attached MCP server's tools, even though the API reference says `replace` makes "only the node's tools" callable. So every node can call every booking tool. Two things keep that safe: each tool checks its own rules on the server (slot free, name given, a valid session), and the node prompts tell the model when to move on. On calls an AI edge is itself a tool the model chooses to call, so prompt 11e has Intent say "call the transition tool" rather than forbid tools, as the Workflows docs advise.

## MCP tools

| Tool | Input | Returns (already in spoken form) | Declines with |
| --- | --- | --- | --- |
| `find_slots` | `day`: `today`, `tomorrow` or a weekday name | Up to 3 free times, plus slot IDs on a line marked not to be read out | `none_free`, `invalid_day`, or "closed on Sundays" |
| `book_slot` | `slot_id`, and `patient_name` only for a first booking | The confirmed time, plus the old time if it was a move | `taken`, `invalid_slot`, `name_needed` |
| `cancel_booking` | none | The cancelled time | `no_booking` |
| `request_callback` | `reason`, one short sentence | Confirmation | none |

**No tool takes a phone number.** The model never says who is calling, so it can't book for the wrong person or be talked into it. This uses Telnyx's [per-caller credentials](https://developers.telnyx.com/docs/inference/ai-assistants/per-caller-credentials):

1. At call start, `/webhook` mints a random 32-byte token and saves `session/<token>` → `{caller, call_control_id}` in KV, expiring in 1 hour.
2. It returns the token AES-256-GCM encrypted under `encrypted_dynamic_variables.mcp_token`. The key is the Edge secret `MCP_ENC_KEY`, and the same key is stored in Telnyx as the integration secret `mcp_enc_key`.
3. The MCP server's `api_key_ref` is `{{mcp_token | mcp_enc_key}}`. Telnyx decrypts the token and sends it as `Authorization: Bearer <token>` on every MCP request in that call.
4. `/mcp` looks the token up in KV to find the caller. A missing or unknown token gets `401`, and no tool runs.

If the webhook fails, there is no token. The per-caller credentials docs say Telnyx then leaves the MCP server out of the whole call, so the assistant can still talk but can't book. That is the safe way to fail for bookings. Tested live on 6 Dec with the webhook pointed at a dead URL: Telnyx got a 404, the call greeted "Hi there" though the caller had a booking, and not one request reached `/mcp` for the whole call, so nothing could be booked or changed. One gap it found: Sunny then promised a callback she had no tool to save. Prompt 11f's fix didn't hold on the next webhook-down call (she offered a callback twice), prompt 15b tied the offer to the tool actually being there, and the call after that passed (Bugs table in my build notes).

## Dynamic variables

Telnyx calls `/webhook` once at the start of each conversation.

| Variable | Value | Default |
| --- | --- | --- |
| `caller_name` | Name on the caller's booking | `there` |
| `has_booking` | `yes`, `no`, or `unknown` when the caller couldn't be looked up | `unknown` |
| `booking_time` | Spoken form, such as "Thursday the 10th at 10 AM" | empty |
| `clinic_mode` | `open` or `after_hours`, read from KV | `open` |

- **Signature check.** Every request must carry a valid Ed25519 signature over `{timestamp}|{raw body}`, with a timestamp no more than 5 minutes off. Otherwise: `403`. Without this, anyone with the URL could feed the assistant fake data.
- **Who is calling.** A phone number is the caller. A portal web call arrives as a SIP address, which gets a stable stand-in starting with `0`, so it can't collide with a real number. The portal has sent the same user on both `sip.telnyx.com` and `sip.telnyx.com.au`, so every Telnyx SIP domain is treated as `sip.telnyx.com`. A withheld caller gets no identity and no token.
- **Parallel calls.** The KV read, the actor lookup and the session write run at the same time, so the caller waits for the slowest one, not all three.
- **Time limit.** If anything fails or takes longer than 4 s (2.5 s until 6 Dec), the webhook still answers with the defaults and no token, and logs `fallback` with the step that was slow. Telnyx's webhook timeout is set to 8,000 ms, and the same defaults are set on the assistant.

## Why an actor, KV and a plain function

| Piece | Holds | Why this one |
| --- | --- | --- |
| Actor `ClinicCalendar("sunrise")` | Slots, bookings, callback requests | Booking reads what is free, then writes. One actor runs one request at a time, so two callers can't take the same slot. No lock needed |
| KV | `clinic_mode`, and `session/<token>` | Each is a single value read often and written rarely. KV has no transactions, which is exactly why bookings are not in KV |
| Plain function code | Signature check, routing, logging, MCP handling | Holds no state, so it needs no storage |

## Observability

Every webhook call, MCP request and tool call writes one JSON line:

```json
{"ts":"2026-12-06T07:55:23.306Z","call_control_id":"v3:…","route":"webhook","event":"webhook.vars","caller":"4525","outcome":"ok","verified":false,"duration_ms":691,"step_ms":{"verify":13,"encrypt":4,"kv":340,"session":474,"actor":650},"token":true}
```

| Field | Meaning |
| --- | --- |
| `call_control_id` | Joins the webhook line to every MCP and tool line of the same call |
| `event` | `webhook.vars`, `mcp.request`, `mcp.kv_retry`, `tool.find_slots`, `tool.book_slot`… |
| `outcome` | `ok`, `declined` (a tool ran and said no, such as `taken`), `error` (something threw), `denied` (403/401), `fallback` (defaults returned) |
| `reason` | Why it wasn't `ok`: `taken`, `bad_signature`, `timeout`, `failed`… |
| `step_ms` | Webhook only: time per step, so the slow hop is obvious |
| `duration_ms` | Total time of the request or tool call |
| `caller` | Last 4 digits only. Tokens and full numbers are never logged |
| `token`, `verified` | Webhook only: whether a token was returned, and Telnyx's caller-ID verification flag |

Commands: `telnyx-edge logs clinic-receptionist --tail` streams live, `--since 10m` shows history (it lags by up to a minute), and `telnyx-edge metrics clinic-receptionist` shows request counts and timings. Telnyx's Conversations API adds the rest: `GET /v2/ai/conversations` gives each call's `flow_transitions`, the path it took through the workflow, and `GET /v2/ai/conversations/{id}/messages` tags each message with its node.

Order a call's events by `call_control_id` and each request's `duration_ms`, not by comparing `ts` across lines: on one call, a `/mcp` line was stamped 0.3 s before the webhook line that created its token, so the servers' clocks differ.

**Which node was the call in?** The brief asks for the node on each log line. Telnyx calls `/webhook` once, at `assistant.initialization`, before any node runs, so the webhook line has no node to log. Telnyx's docs don't say the node is sent with MCP requests either (**confirm**). The node path is in the Conversations API instead: `flow_transitions` for the call, and `flow_node_id` on each message. Each conversation's metadata carries the same `call_control_id` as our log lines, so that one ID joins a call's path through the workflow to its webhook, KV, actor and tool lines. That join also covers the brief's distributed-tracing stretch goal (Assistant → Function → KV/Actor → MCP) with an ID the platform already provides.

**How would you know, within a minute, that it broke? What would you look at first?**

1. `telnyx-edge metrics` shows webhook errors, 403s, or response times close to the timeout.
2. A known caller hears "Hi there" instead of their name. That means the webhook fell back to defaults.
3. In the live log, any `fallback` or `error` line is a problem. `declined` is normal (callers asking for busy slots). A burst of `401`s on `/mcp` means tokens aren't resolving. `mcp.kv_retry` lines mean the session read in KV was slow or failed once and was retried. A `kv_error` line means both tries failed, and the caller heard "the booking system is busy". A webhook line with `token: true` and no `/mcp` request after it means Telnyx couldn't decrypt the token, so check that the two copies of the key match.

What to look at first: the webhook line for that call's `call_control_id`. Did it arrive, did the signature pass, how long did each step take (`step_ms`), and did it return a token? That one line usually says which hop failed.

There is no automatic alert yet. A real deployment would push logs out with `telnyx-edge log-export` and alert on `fallback` and `error` counts (**confirm**: not set up or tested).

## One thing that broke

**Symptom (5 Dec, 3:25 PM).** A test call greeted "Hi there", the default, instead of the value the webhook should have supplied (that day a test counter, "caller number N"). The greeting came 12 seconds after the call was answered.

**Signal.** The portal's webhook log for that call showed status 0, an empty response and 8,064 ms. The Edge invocation log showed `/webhook` ran 10,895 ms and returned 0 bytes. The runtime log had "context canceled" and no `webhook.vars` line at all. The webhooks just before took 752 and 914 ms.

**Cause.** After the signature check, the handler waited on a KV read and then an actor call with no time limit, and only logged once it finished. Most likely one of those calls hung. Telnyx gave up at 8 s and the request was cancelled, so nothing was logged. Which of the two hung couldn't be proven, because nothing was logged.

**Fix.** Prompt 07 gave both calls a shared 2.5 s deadline. When it runs out, the webhook returns the defaults and logs `fallback` with the step still waiting, and every webhook line that gets past the signature check now carries `step_ms`. Local test: 17 of 17. Live check the same afternoon: `ok` in 976 ms.

The full trail is in the Bugs table in my build notes. Code review and local tests caught four more bugs before any caller hit them, including a KV error message that would have written a session token into the logs, and withheld callers who would all have shared one identity.

## Built with Telnyx inference through OpenCode

- **Model:** `telnyx/MiniMaxAI/MiniMax-M3-MXFP8`, through the `@telnyx/opencode` plugin, for all 27 prompts.
- **Prompts:** every change has a saved prompt in [docs/prompts/](docs/prompts/), run with `docs/prompts/run.sh <model> <prompt-file>`. That includes `assistant/workflow.json` and the double-booking script.
- **Builder rules:** [AGENTS.md](AGENTS.md) tells the model to edit only the files a prompt names and never print secrets.
- **Locked shell:** [.opencode/opencode.json](.opencode/opencode.json) denies every shell command except exactly `cd clinic-receptionist`, `npm run typecheck` and `npm install`. So it can't ship or push, and under `opencode run` it can't read outside the repo either.
- **Review:** each prompt's output was reviewed and tested before shipping. The local tests used fake storage and a pinned clock, and were run from scratch files that are not in this repo. What each model run got right and wrong is in the Models table in my build notes.
- **What Claude did.** I used Claude (Anthropic) alongside OpenCode. The brief says the solution must be built with Telnyx Inference through OpenCode, and that other tools are welcome "to compare". Claude's part here was wider than comparing, so this is all of it. Claude helped write the specs in `docs/BUILD_SPECS.md`, the OpenCode prompts, this README and the other docs, the OpenCode rules, and the throwaway local tests. It also reviewed each diff, read the logs, and applied the assistant settings through the Telnyx API. That is why the commits carry a Claude co-author line. It wrote none of the solution code: the TypeScript in `clinic-receptionist/`, the double-booking script and `assistant/workflow.json` all came from MiniMax-M3 through OpenCode, each from a saved prompt, on top of the `telnyx-edge new-func` scaffold.

## Known limits, and what a real clinic would need next

- **Caller ID is the only identity.** Someone who spoofs a patient's number would hear their name and booking and could move or cancel it. Telnyx's `telnyx_end_user_target_verified` flag is true only with full STIR/SHAKEN attestation. It was false on every portal call, and Singapore calls are unlikely to carry it (**confirm** with a real number), so gating on it would lock out real callers. The flag is logged on every call. The real fix is a second check, such as an SMS code to the number on file or a date of birth, before reading or changing a booking.
- **No phone number**, so reviewers can't dial in (see "How to try it").
- **Demo data.** One doctor, fixed 30-minute slots, today plus the next 7 days, and an invented clinic, address and fee.
- **MCP tools reach every node**, whatever the node's tool settings (see the workflow section). The tools check their own rules on the server, and the prompts steer when they're used.
- **Slow or failed KV reads.** On 6 Dec, 4 of 143 `/mcp` requests failed reading the caller's session from KV, two of them after 5.5 s and 5.9 s in `me-central-1`. Telnyx sends `/mcp` from four regions, and each KV read is an HTTP call from there to Telnyx's KV service. Telnyx ignored our 503 and waited out its 15 s tool timeout, so the caller heard silence. `/mcp` now limits each read to 2 s, retries once, and on a second failure answers with an error Telnyx can match to its request. Three things cover the wait: a spoken acknowledgement before each tool call, a typing sound (`voice_settings.tool_call_audio`), and since 7 Dec a filler line that plays if a tool is still running after 3 s (the assistant's `mcp_messages`, a field that isn't in Telnyx's docs). Why the reads fail, whether Telnyx now stops waiting on a double failure, and whether the typing sound and the filler line are heard on a call are **confirm**.
- **Next step:** connect a real clinic calendar instead of the actor's own slots, and add alerts on the log signals above.

## Rebuild it

These are the steps actually used. Values in angle brackets are yours.

1. **Function.** `cd clinic-receptionist && npm install && telnyx-edge ship --yes`. The actor and the KV binding are declared in `telnyx.toml` (`[[actors]]` `ClinicCalendar`, and `[storage.kv.CLINIC_KV]` with your namespace ID).
2. **KV.** Create a namespace with `telnyx-edge storage kv create`, put its ID in `telnyx.toml`, and set the flag: `telnyx-edge storage kv key put <namespace-id> clinic_mode open`.
3. **Edge secrets.** Add `TELNYX_PUBLIC_KEY` (Telnyx's public key) and `MCP_ENC_KEY` (32 random bytes, base64url) with `telnyx-edge secrets add` (see its `--help`). Re-ship after changing a secret.
4. **Integration secret.** Store the same 32-byte key in Telnyx as `mcp_enc_key`, type `bearer` (`POST /v2/integration_secrets`).
5. **MCP server.** Create it in the portal (Tools → MCP servers, type HTTP, URL `<function-url>/mcp`). Then set `api_key_ref` to `{{mcp_token | mcp_enc_key}}` and the four allowed tools with `PUT /v2/ai/mcp_servers/{id}`. The portal's form can't hold that reference.
6. **Assistant.** Create a Conversation Workflow assistant in the portal and attach the MCP server (Integrations tab, MCP Servers, Add MCP server). Set the dynamic-variables webhook URL to `<function-url>/webhook` and its timeout to 8,000 ms.
7. **Workflow.** Send `assistant/workflow.json` with `POST /v2/ai/assistants/{id}`. Replace the Hang Up tool ID in it (`tool-c197…`) with your own assistant's. Then set `telephony_settings.user_idle_timeout_secs` to 30, sending the whole `telephony_settings` object back with only that value changed.

## Repo layout

| Path | What it is |
| --- | --- |
| `clinic-receptionist/src/index.ts` | Entry point: routes `/webhook` and `/mcp`, and catches anything unhandled |
| `clinic-receptionist/src/webhook.ts` | Signature check, caller lookup, session token, the 4 s limit |
| `clinic-receptionist/src/mcp.ts` | Token check and the four MCP tools |
| `clinic-receptionist/src/calendar.ts` | The `ClinicCalendar` actor: slots, bookings, callbacks |
| `clinic-receptionist/src/spoken.ts` | Dates and times in spoken form, in Singapore time |
| `clinic-receptionist/src/log.ts` | One JSON line per event |
| `clinic-receptionist/scripts/double-book.ts` | Live double-booking test |
| `clinic-receptionist/telnyx.toml` | Function manifest: actor and KV bindings |
| `assistant/workflow.json` | The assistant's workflow, greeting, base prompt and defaults, as an API request body |
| `docs/BUILD_SPECS.md` | Contracts for the webhook, MCP tools, KV, logs, voice scripts and path tests |
| `docs/architecture.html` | One call, step by step |
| `docs/portal-setup.md` | What the portal actually showed during setup |
| `docs/prompts/` | Every OpenCode prompt, in order |
| `AGENTS.md`, `.opencode/` | Rules and permissions for the OpenCode builder |
