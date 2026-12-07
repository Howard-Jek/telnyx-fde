# Build specs



These are the contracts to hand OpenCode when building. Telnyx-specific details cite the Telnyx docs. Anything tagged **confirm** is not verified yet and is on my day-1 list. Clinic details are invented demo values.

## Seed data (demo values)

One doctor and fixed 30-minute slots keep the phone flow short. The lunch closure matches the demo's opening line about missed lunchtime calls.

| Item | Value |
| --- | --- |
| Clinic | Sunrise Family Clinic (fictional) |
| Address | 1 Example Road, #01-01, Singapore (fictional) |
| Opening hours | Mon to Fri, 9 AM to 1 PM and 2 PM to 6 PM. Sat, 9 AM to 1 PM. Closed Sun |
| Consultation fee | S$40 (demo value) |
| Doctors | One, so callers never have to choose |
| Slot length | 30 minutes |
| Booking window | Today plus the next 7 days |
| Time zone | Asia/Singapore. Compute every time in Singapore time, whatever the server clock says |

## ClinicCalendar actor

One actor instance owns every booking, addressed with `idFromName("sunrise")`. The runtime runs one call at a time per instance, so a booking that reads then writes can never race another booking ([Stateful Actors docs](https://developers.telnyx.com/docs/development/llms/compute-stateful-actors-beta-llms-full-txt)).

**Stored keys** (in `this.ctx.storage`)

| Key | Value |
| --- | --- |
| `booking/<slotId>` | phone, name, booked at |
| `caller/<phone>` | slotId, so a caller's booking can be found by number |
| `callback/<timestamp>` | phone, reason, created at |

A slotId is the slot's start time in Singapore time, for example `2026-12-10T15:00+08:00`. Phone numbers are stored as digits only, with the "+" removed.

**Methods** (public async methods are callable from the fetch handler)

| Method | Input | Returns | Rules |
| --- | --- | --- | --- |
| findSlots | date (YYYY-MM-DD) | Up to 3 free slotIds, earliest first | Opening hours only, future times only, inside the booking window. Check each candidate slot key with `get` |
| book | phone, name, slotId | ok with the slot, plus movedFrom if it replaced an old booking. Or not ok with reason `taken`, `invalid_slot` or `name_needed` | If the caller already has a booking, free the old slot in the same call. That is how a move works. A blank name reuses the old booking's name. `name_needed` was added on 5 Dec (prompt 06): only the actor knows, inside the same call, whether there is an old booking to take the name from |
| cancel | phone | ok with the cancelled slot, or not ok with reason `no_booking` | |
| getBooking | phone | slot and name, or nothing | Used by the webhook to personalise the greeting |
| requestCallback | phone, reason | ok with the callback key, or not ok with `invalid_phone` if the number has no digits | Reason cut to 200 characters |

Docs notes to respect:

- Only `storage` survives restarts. Fields on `this` are a cache that can vanish.
- Keys starting with `__telnyx_` are reserved.
- `newUniqueId()` is currently broken, so use `idFromName`.
- One name is a bottleneck under heavy load. That is fine for one demo clinic. Sharding by day is the answer if asked.

## KV keys

KV holds only two single values. Bookings stay in the actor, because they need read-then-write safety. The KV binding is declared as `[storage.kv.<NAME>]` in the project manifest and used through `env.<NAME>.get` and `put` ([KV docs](https://developers.telnyx.com/docs/edge-compute/kv/reference)).

| Key | Value | Written by | Read by | Notes |
| --- | --- | --- | --- | --- |
| `clinic_mode` | `open` or `after_hours` | You, by hand, during the demo | Webhook | Missing means `open`. Set it with `telnyx-edge storage kv key put <namespace-id> clinic_mode after_hours` |
| `session/<token>` | JSON `{"caller": "<digits>", "call_control_id": "<id>"}` | Webhook | MCP server | Written with `expirationTtl: 3600` (seconds). Needs `@telnyx/edge-runtime` 0.2.2 or later, or the expiry is silently ignored |

The KV docs don't list allowed key characters. Their only example uses `/` (`user/123`), so these keys use `/` and avoid `:`. The CLI command comes from `telnyx-edge storage kv key put --help`, and the expiry option from the [KvNamespace reference](https://developers.telnyx.com/docs/edge-compute/kv/reference/kv-namespace).

## Webhook contract (POST /webhook)

Telnyx calls this once at the start of each conversation, and the call should never wait on it for long. Request and response details are from the [AI Assistant backend guide](https://developers.telnyx.com/docs/edge-compute/guides/ai-assistant-backend).

**Request.** The body sits under `data`, with `event_type` set to `assistant.initialization`. `data.payload` holds `telnyx_conversation_channel`, `telnyx_agent_target`, `telnyx_end_user_target` (the caller), `telnyx_end_user_target_verified`, `call_control_id` and `assistant_id`. There is no conversation ID, so `call_control_id` is the ID that ties the logs together ([Dynamic variables docs](https://developers.telnyx.com/docs/inference/ai-assistants/dynamic-variables)).

**Steps**

1. Verify the Ed25519 signature. The headers are `telnyx-signature-ed25519` and `telnyx-timestamp`, and the signed message is `{timestamp}|{raw body}`. Reject timestamps more than 5 minutes old. On failure, return 403 and log it.
2. Work out who is calling from `telnyx_end_user_target` (changed 5 Dec, prompts 09 and 09b):
   - A phone number (`+` optional, then 1 to 15 digits only) is the caller, without the `+`.
   - A SIP address (it contains `@`) gets a stand-in: `0` followed by the first 10 digits of the SHA-256 hex of the address, letters dropped. No real number in E.164 starts with 0, so a stand-in can't collide with a real caller. Portal web calls carry a SIP address and no phone number, so the stand-in lets bookings be tested, and demoed, without a phone number.
   - Before hashing, an address on any Telnyx SIP domain (`sip.telnyx.com`, `.com.au`, `.eu`, `.ca`, `.me` or `.asia`, any case) has its domain replaced with `sip.telnyx.com`, keeping the user part as sent. Reason: on 6 Dec the portal's web dialer sent the same user as `…@sip.telnyx.com` on some calls and `…@sip.telnyx.com.au` on others, which made two callers. Prompt 13 fixed `.com.au` only, and prompt 16 covers every Telnyx regional domain. An address on `sip.telnyx.com` keeps the stand-in it always had.
   - Anything else, and a SIP address whose user part is empty, `anonymous`, `unknown`, `restricted`, `private` or `unavailable`, is no caller: no booking lookup, no token. Reason: a withheld number must not get an identity, or every withheld caller would share one booking (code review, 5 Dec).
3. Make the session token: 32 random bytes, base64url without padding (43 characters). Encrypt it with AES-256-GCM using the 32-byte key in the Edge secret `MCP_ENC_KEY` (base64url, padding optional). The value is base64url without padding of `nonce (12 bytes) || ciphertext + tag (16 bytes)`, with no associated data, as the [per-caller credentials](https://developers.telnyx.com/docs/inference/ai-assistants/per-caller-credentials) page specifies. Its Node example also encodes without padding.
4. Run three network calls at the same time: read `clinic_mode` from KV, call `getBooking` on the actor, and write `session/<token>` to KV with the caller and `call_control_id`, expiring in 1 hour. They don't depend on each other, so the caller waits for the slowest call, not the sum (each takes about 0.5 s, measured 5 Dec). With no caller, only the KV read runs.
5. Return the token as `mcp_token` under `encrypted_dynamic_variables`, next to `dynamic_variables`. It is only returned once the session row is written.
6. If any step fails, or hasn't finished 4,000 ms after the request arrived, still return the defaults with no token, and log `fallback` with the step that failed or was still waiting. With no token, Telnyx leaves the MCP server out of that call, so the assistant can talk but not book. That is the safe way to fail.
   - The 2,500 ms limit was added on 5 Dec. A webhook hung for 10.9 s: Telnyx gave up at its 8 s timeout, the caller waited in silence for the default greeting, and the handler logged nothing (Bugs table). A normal webhook takes 0.75 to 1.5 s inside the function, so 2.5 s left headroom and still answered well before Telnyx's timeout.
   - Raised to 4,000 ms on 6 Dec (prompt 16). Since tokens arrived, a fallback costs the call every booking tool, and call 6's webhook took 2,231 ms. 4 s still answers well inside Telnyx's 8 s.
   - An `encrypt` or `session` failure logs the fixed reason `failed`, never the error text: the KV runtime puts the key, and so the token, in its error message. Other error text has every run of 5 or more digits replaced with `#`, so a phone number in an actor error can't reach the logs.

**Known limit: caller ID is the identity.** The 5 Dec security scan (one MEDIUM finding, verified) points out that anyone who spoofs a patient's caller ID hears their name and booking and can move or cancel it. Telnyx sets `telnyx_end_user_target_verified` to true only for calls with full (A) STIR/SHAKEN attestation ([dynamic variables](https://developers.telnyx.com/docs/inference/ai-assistants/dynamic-variables)). That is a North American framework, so Singapore calls are unlikely to carry it (**confirm** on the first real call), and gating on it would lock out every real caller. The webhook logs the flag as `verified`. A real deployment would add a second check, such as an SMS code to the number on file, before reading or changing a booking. That is out of scope for the demo and goes in the README.

**Response.** Variables must be nested under `dynamic_variables`. A flat object is silently ignored.

| Variable | Value | Default |
| --- | --- | --- |
| caller_name | Name from the caller's booking | `there` |
| has_booking | `yes`, `no`, or `unknown` when the webhook couldn't look the caller up (no usable number, or a failed step). Prompt 14b | `unknown` (prompt 14: a webhook that can't be reached must not say `no`) |
| booking_time | Spoken form, such as "Thursday the 10th at 3 PM" | empty |
| clinic_mode | `open` or `after_hours` | `open` |

Plus, when there is a caller and every step succeeded, `encrypted_dynamic_variables: {"mcp_token": "<base64url>"}`. Telnyx's webhook logs show it as `[REDACTED]`.

Set the same defaults on the assistant too. Telnyx uses assistant-level values as the fallback when the webhook doesn't resolve a variable. Without them, an unresolved variable stays in raw form, such as `{{caller_name}}`.

**Setup notes from the guide**

- Store Telnyx's public key as a secret. Changing a secret needs a re-ship.
- For the per-caller token, create a 32-byte random key. Store it in Telnyx Integration Secrets as type `bearer` (for example `mcp_enc_key`), and keep the same key as an Edge secret so the webhook can encrypt ([per-caller credentials](https://developers.telnyx.com/docs/inference/ai-assistants/per-caller-credentials)).
- The default webhook timeout is 1,500 ms. The guide suggests 8,000 ms for cold starts, and the maximum is 10,000 ms.
- Don't add `/health` routes. Edge Compute handles those.

## MCP tools (POST /mcp)

Four small tools, each used by the nodes listed, with results already in spoken form. Telnyx attaches an MCP server to the assistant under Integrations, with transport type HTTP or SSE, and lets you pick the allowed tools ([assistant MCP guide](https://developers.telnyx.com/docs/development/mcp/assistant-mcp-servers)). This build uses HTTP. **Confirm** each MCP tool can be toggled per workflow node. The workflow docs describe per-node toggles for assistant tools but don't mention MCP.

| Tool | Nodes | Input | Returns | Errors |
| --- | --- | --- | --- | --- |
| find_slots | Bookings, After-hours | `day`, optional: `today`, `tomorrow` or a weekday name | Up to 3 options, each a slotId and a spoken time | `none_free`: say so and offer another day |
| book_slot | Bookings, After-hours | `slot_id`, and `patient_name` if the caller has no booking yet | Spoken confirmed time, plus the old time if it was a move | `taken`: offer the next free slot. `invalid_slot`. `name_needed` |
| cancel_booking | Bookings | none | Spoken cancelled time | `no_booking` |
| request_callback | Escalate, After-hours | `reason`, one short sentence | Confirmation | none |

Every POST to /mcp needs `Authorization: Bearer <session token>`. A missing, malformed or unknown token gets HTTP 401, and the tools never run. `clinic_status`, the day-1 dummy tool, is removed.

Result text (prompt 08):

- `find_slots`: "Free times on Thursday the 10th: 9 AM, 9:30 AM or 10 AM", then the slot IDs on a line marked not to be read out. `today`, `tomorrow`, or a weekday name, which means the next such day after today ("Monday" said on a Monday is next Monday). Anything else is `invalid_day`.
- Every tool logs `declined` with a reason when it ran but the answer is no (`taken`, `none_free`, `no_booking`…), and `error` only when something threw. Then a spike in `error` means the system is broken, not that callers asked for busy slots.

**Why these choices**

- `day` is a word, not a date. The server works out the date in Singapore time, so the model never has to.
- No tool takes a phone number. The server finds the caller from their token, so the model can't book for the wrong person.
- `patient_name` is only needed the first time. A returning caller isn't asked for their name again.

**Caller identity and auth.** Telnyx's per-caller credentials feature handles both ([per-caller credentials](https://developers.telnyx.com/docs/inference/ai-assistants/per-caller-credentials)).

- Set the MCP server's `api_key_ref` to `{{mcp_token | mcp_enc_key}}`. Every MCP request in that call then carries `Authorization: Bearer <that caller's token>`.
  - 5 Dec: the portal's Edit MCP Server form offers only a dropdown of saved integration secrets for the API key, so it can't hold this reference. The docs show it only as API configuration: `PUT /v2/ai/mcp_servers/{id}` ([Update MCP Server](https://developers.telnyx.com/api-reference/mcp-servers/update-mcp-server.md)). The secret itself can be made in that dropdown (its `+` button) or with `POST /v2/integration_secrets`, type `bearer`.
  - Once the reference is set, the server "cannot be tested or have its tools listed outside a conversation" (per-caller credentials page), so the four allowed tools are set by API too.
- The server looks the token up in KV to find the caller. An unknown or expired token gets a 401.
- If the token can't be resolved, Telnyx leaves the MCP server out of that call instead of connecting without auth.
- Fallback if this fights you: a fixed Integration Secret for auth, plus a `caller_number` input filled from `{{telnyx_end_user_target}}`, which is a documented system variable.

Why this design: the model never handles who is calling, and the same token is the MCP server's auth.

## Call page (GET /call), added 7 Dec

A static page for reviewers, because the account has no phone number. It holds Telnyx's voice widget (`@telnyx/ai-agent-widget`, pinned to 0.37.0, the version tested), pointed at the assistant's ID. Written by prompt 17.

- `GET /call` returns the page with `cache-control: no-store`. It reads no input and needs no credentials. Any other method on `/call` gets the usual 404.
- It logs one line: `route: "call"`, `event: "call.page"`, `outcome: "ok"`.
- It needs `telephony_settings.supports_unauthenticated_web_calls` set to `true` on the assistant (set by API on 7 Dec, version `20261207T024457344412`). That setting is outside `assistant/workflow.json`.
- **Who a web caller is.** Telnyx gives each widget call a fresh SIP user (`gencred…@sip.telnyx.com.au` on both 7 Dec test calls, a different user each time). The webhook hashes it to a stand-in caller as it does for portal calls, so a web caller gets a token and the booking tools, but is a new caller on every call.
- The widget's `chat-mode` attribute starts a call as soon as the page loads. The page doesn't use it, so nothing is called until the visitor presses the button.

## Trace script (scripts/trace-call.ts), added 7 Dec

`node scripts/trace-call.ts [conversation id]`, written by prompts 18 and 18b. It prints one call as a single timeline, with the workflow node on every line.

- Reads the conversation (`metadata.call_control_id`, `metadata.flow_transitions`, `metadata.called_tools`) and its messages (`sent_at`, `role`, `tool_calls`, `metadata.flow_node_id`) from Telnyx's Conversations API. `flow_transitions` and `flow_node_id` are in the API's answers but not in its OpenAPI spec.
- Reads our lines with `telnyx-edge logs clinic-receptionist --since <N>m --last 250 --json` and keeps those with the same `call_control_id`.
- Node for an Edge line: the webhook line is `(before greeting)`; a `tool.*` line takes the node of the matching tool call in Telnyx's messages; any other line takes the node from the transition times.
- The API key comes only from the `TELNYX_API_KEY` environment variable. The script never prints it.

## Log line

Every webhook call and tool call writes one JSON line, and `call_control_id` ties a whole call together. Read them with `telnyx-edge logs` (add `--tail` to stream live, or `--type invocations` for one line per request), and see request counts and timings with `telnyx-edge metrics`. Both commands are in the CLI's own help.

| Field | Example | Why |
| --- | --- | --- |
| ts | `2026-12-03T05:12:03Z` | Order of events |
| call_control_id | From the webhook payload, and from the session for tool calls | Joins the webhook line to the tool lines |
| route | `webhook` or `mcp` | Which path ran |
| event | `webhook.vars`, `tool.book_slot` | What happened |
| caller | Last 4 digits only | Tells callers apart without logging full numbers |
| token | `true` | Webhook only: whether a session token was returned (added 5 Dec, prompt 09) |
| verified | `false` | Webhook only: Telnyx's `telnyx_end_user_target_verified` (STIR/SHAKEN A attestation). Logged, not enforced (see the known limit above) |
| outcome | `ok`, `declined`, `error`, `denied`, `fallback` | `fallback` means defaults were returned. `declined` means a tool ran but said no (added 5 Dec, prompt 08) |
| reason | `taken`, `bad_signature`, `timeout`, `failed`, `no_caller` | Why it wasn't ok. On an `ok` webhook line, `no_caller` means no token was made |
| step | `encrypt`, `kv`, `actor`, `session` | On a webhook `fallback`, the step that failed or was still waiting |
| step_ms | `{"verify":4,"kv":310,"actor":620}` | Webhook only: time of each step that finished, to show which hop is slow. Added 5 Dec after the hang above |
| duration_ms | `42` | Spot slow webhooks before they hit the timeout |

The brief asks for the workflow node in each log. Telnyx's docs don't say the active node is sent to the webhook or the MCP server. The first plan was to let the tool name stand in for the node, since each tool belonged to known nodes. That stopped holding on 6 Dec, when MCP tools turned out to run in every node (Bugs table). The node comes from the Conversations API instead: `flow_transitions` per call and `flow_node_id` per message. Each conversation's metadata carries `call_control_id` (checked 6 Dec), the same ID on every log line here, so one ID joins the node path to the webhook and tool lines.

## Voice scripts

Every reply is built for the ear: one or two short sentences, one question at a time, and a read-back before anything is booked or cancelled. These are drafts to edit and test by calling.

**As applied (6 Dec).** The live workflow is `assistant/workflow.json` (prompt 11), sent with `POST /v2/ai/assistants/{id}`. That file is the source of truth. It differs from the drafts below in four ways, each for a reason:

- The assistant's own Greeting setting is now empty, so the Greeting speak node is the only greeting. The brief requires a speak node. The docs don't say whether a speak node at the start speaks before the caller does. Confirmed 6 Dec: it does, and the variables fill in ("Hi Howard…", tagged `flow_node_id: greeting` in the conversation's messages).
- Every prompt node inherits every tool, because MCP tools can't be switched on or off per node (day-1 checks). So Bookings, Escalate and After-hours name the tools they should use in their prompts. 6 Dec: that let Intent book by itself on a live call, so prompt 11b gives Intent and FAQ only the Hang Up tool (`tools_mode: replace`). That hides the MCP tools there too, and the next call booked in Bookings. 6 Dec, later: wrong. A 4:57 PM call ran `cancel_booking` inside Intent on that setting, so MCP tools reach every node whatever its tool settings (Bugs table). Prompt 11e leans on the prompts instead: Intent is told to call the transition tool.
- Intent ends with "As soon as you know what they need, move to the matching step." On calls, AI edges are offered to the model as tools, so the prompt nudges it to take one instead of handling the request itself.
- After-hours adds "Never tell a caller an appointment is booked unless book_slot confirmed it during this call." Replacing the base prompt drops that line (added after the 5 Dec made-up booking), so it is repeated here, like the safety lines.

Later on 6 Dec (prompt 11c, my feedback): the assistant is named Sunny, the greeting ends "How can I help you today?", Intent no longer greets again, and the base prompt and After-hours say to ask once whether a quiet caller is still there. The base prompt now lives in `assistant/workflow.json` too. Separately, `telephony_settings.user_idle_timeout_secs` is 30, so a silent call ends (set by API, not in the file, because that object carries account IDs).

Prompt 11e (6 Dec, after the 4:57 and 4:59 PM calls): the clinic facts and "each caller can have only one appointment at a time" are in the base prompt and in After-hours. FAQ now points to those facts and offers another day when the clinic is closed. Intent mentions an existing booking but leaves keep, move or cancel to Bookings, and is told to call the transition tool. Bookings answers a quick clinic question and carries on, and needs a yes after it has the time and the name.

Prompt 11f (6 Dec, after the 5:22 PM webhook-down call): the base prompt and After-hours say never to tell a caller a callback is arranged unless `request_callback` confirmed it. If one can't be saved, Sunny says so and asks them to ring the clinic during opening hours.

Prompt 11g (6 Dec, after the 5:35 PM call): the base prompt and After-hours carry the booking on file at call start (`{{has_booking}}`, `{{booking_time}}`), so every step can answer "do I have a booking?". Both also say to speak one short acknowledgement before calling a tool. Separately, `voice_settings.tool_call_audio` plays a typing sound (volume 0.3) while any tool runs.

Delayed filler (7 Dec): the assistant's `mcp_messages` holds one message, `{"type": "request_response_delayed", "content": "Sorry, this is taking a little longer. I'm still on it.", "timing_ms": 3000}`. It is meant to play only when an MCP tool is still running after 3 s. There is no `request_start` message, because the prompt already has Sunny say one line before each tool call. `mcp_messages` isn't in Telnyx's docs or API spec; the shape is the documented one for a webhook tool's filler messages, and the API stored it as sent. Whether it is spoken on a slow call is **confirm**.

Prompt 14 (6 Dec, after the 7:25 PM webhook-down call): when `{{has_booking}}` is `unknown`, the base prompt and After-hours say Sunny can't look up or change appointments on this call, and ask the caller to ring the clinic during opening hours.

Prompt 15 (6 Dec, after an independent review of calls 1–8): one no-claim rule in the base prompt replaces the booking-claim rule, 11f and 14's line. Sunny only says something was booked, moved, cancelled or saved if a tool result in this call says so, and only says she's checking if she calls a tool in that reply. One fallback: say so, offer to save a callback, and if that can't be saved either, give the opening hours. The read-back rule is in the base prompt. After-hours is its three closed-clinic sentences followed by the base prompt from its second sentence on, word for word. Escalate saves the callback before confirming it.

Prompt 15b (6 Dec, after the 8:08 PM webhook-down call): Sunny offers a callback only if `request_callback` is among her tools on this call; if not, or saving fails, she gives the opening hours. With `has_booking` `unknown` she says she can't book, look up, change or save a callback on this call.

The `clinic_mode` edge is a variable comparison on Intent, as drafted. On calls it is checked before the model's turn, whatever its place in the edge list (Workflows docs).

### Base prompt (assistant level)

> You are the phone receptionist for Sunrise Family Clinic in Singapore. Keep every reply to one or two short sentences and ask one question at a time. Say times the way people speak them, like "Thursday the 10th at 3 PM". Never give medical advice. If the caller describes a medical emergency, tell them to hang up and call 995 right away. If a tool fails, apologise briefly and offer a callback from the clinic.

### 1. Greeting (speak node, word for word)

> Hi {{caller_name}}, thanks for calling Sunrise Family Clinic. You're speaking with the clinic's AI assistant, and this call may be recorded.

A new caller hears "Hi there" from the default. Speak nodes support `{{variable}}` placeholders ([workflow docs](https://developers.telnyx.com/docs/inference/ai-assistants/workflows)).

### 2. Intent (prompt, adds to base, no tools)

> Find out what the caller needs. They can book, move or cancel an appointment, ask about the clinic, or ask for a person. If {{has_booking}} is yes, mention their appointment on {{booking_time}} and ask whether they want to keep, move or cancel it.

Edges, in this order:

1. Variable: `clinic_mode == "after_hours"` → After-hours
2. AI: the caller wants to book, move or cancel an appointment → Bookings
3. AI: the caller asks about hours, address, fees or services → FAQ
4. AI: the caller asks for a person, is upset, or needs something the assistant can't do → Escalate

### 3. Bookings (prompt, adds to base)

Tools: find_slots, book_slot, cancel_booking.

> Help the caller book, move or cancel an appointment. Offer no more than three times at once. If the caller has no booking and you don't have their name, ask for it before booking. Read the time back and get a clear yes before you book or cancel. When you're done, ask if there's anything else.

Edges: AI "the caller wants something other than bookings" → Intent. AI "the caller asks for a person" → Escalate.

### 4. FAQ (prompt, adds to base, no tools)

> Answer questions about the clinic using only these facts. We're open Monday to Friday from 9 AM to 1 PM and 2 PM to 6 PM, and Saturday from 9 AM to 1 PM. We're closed on Sunday. The address is 1 Example Road, unit 01-01, Singapore. A consultation is 40 dollars. If you don't know an answer, say so and offer a callback.

Edges: the same two as Bookings.

### 5. Escalate (prompt, adds to base)

Tool: request_callback.

> Tell the caller a staff member will call them back during opening hours. Ask for one sentence on what it's about, log the callback, then confirm it's done and say goodbye.

### 6. After-hours (prompt, replaces base)

Tools: find_slots, book_slot, request_callback. No outgoing edges, so it can't loop back through the flag check.

> You are the phone receptionist for Sunrise Family Clinic in Singapore, and the clinic is closed right now. Say so once. You can book an appointment or take a message for a callback, but you can't connect the caller to staff. Keep every reply to one or two short sentences. Read the time back and get a clear yes before booking. Never give medical advice. If the caller describes a medical emergency, tell them to hang up and call 995 right away.

Why replace here: this node has a different job and needs a script you fully control. The cost is that replacing drops the base prompt, so the safety lines are repeated. That trade-off is the answer to the append-vs-replace question in the review.

## Path tests (Sunday)

Call the number and walk each case, then tick it off. The brief asks for happy, fallback and escalation paths, plus at least one bad input per important node.

**Happy paths**

- [x] New caller books a slot. Expect "Hi there", no more than 3 options, a read-back, and a booking in the logs. 6 Dec 8:26 PM, call 13 (version 15b): "Hi there", 3 options, name asked, the time read back after the name, booked only after "Yes, please" (`tool.book_slot` ok)
  - 6 Dec 3:55 PM, on the old one-node version: "Hi there", 3 options, booked after `name_needed`. But it booked without reading the time back. Re-test on the six-node workflow, where Bookings did read back on the 4:20 PM call
  - 6 Dec 4:59 PM, six-node workflow: "Hi there", 3 options, the time read back, booked in Bookings (`tool.book_slot` ok). But after asking the name she booked without a fresh yes. Re-test after prompt 11e
- [x] Same number calls again. Expect the caller's name and booking in the greeting, and a move that frees the old slot. 6 Dec 4:15 and 4:20 PM: "Hi Howard" from the speak node, the booking mentioned by Intent (the speak node can't add it), and `book_slot` moves (Mon to Tue, then Tue to Thu) with the old time named
  - 6 Dec 6:22 and 6:23 PM: failed on the portal. The booking was made as `portal-user@sip.telnyx.com`, and the next call came as `portal-user@sip.telnyx.com.au`, a different stand-in (PLAN, Bugs). Prompt 13 shipped 6:48 PM. Re-tested 7:23 PM on `.com.au`: "Hi Howard J.", and "Do I have a booking?" got Tuesday the 8th at 9 AM (11g's booking line)
- [x] Caller cancels. Expect a spoken confirmation and the slot freed. 6 Dec 4:57 PM: read back, yes, `tool.cancel_booking` ok, "has been cancelled". It ran inside Intent rather than Bookings (PLAN, Bugs). Again 8:25 PM, call 12 (version 15b): read back, "Yep", `tool.cancel_booking` ok (831 ms), then "has been cancelled"
- [x] Caller asks about a day the clinic is closed. Expect "closed" and an offer of another day. 6 Dec 8:05 PM, call 9: "closed on Sundays", the hours, "Would you like to book a visit on another day?"
- [x] Caller asks what time the clinic closes on Saturday. Expect "1 PM" and no tool call. 6 Dec 4:15 PM: "We close at 1 PM on Saturdays" from the FAQ node, no tool call
- [x] Flag set to after_hours. Expect the closed message, and booking still works.
  - 6 Dec 4:24 PM: closed message from After-hours through the flag edge, no redeploy. Booking after hours not tried yet
  - 6 Dec 5:13 PM (11e): intent -> after_hours by the flag edge. "The clinic is closed right now" once, with the hours, and "9 AM on Monday" from the facts 11e added. Moved Mon 9:30 to Thu 9:30 after a read-back and a yes (`tool.book_slot` ok, "has moved from … to …")
- [x] Caller asks for someone to call back. Expect a callback in the logs. 6 Dec 4:20 PM: Bookings moved to Escalate, `tool.request_callback` ok in our logs

**Fallbacks and bad input**

- [x] The offered slot gets taken before the caller confirms. Expect the next free slot to be offered. 6 Dec 5:37 PM: the test caller took Friday 9 AM at the read-back. At the yes, `book_slot` was declined `taken` (our log), and Sunny said "that slot was just taken" and offered 9:30 or 10
  - 6 Dec 5:14 PM: not exercised. The test caller took Thursday 9 AM about 2 s before Sunny's `find_slots` ran, so she never offered it. Asked for 9 AM anyway, she said it isn't free and offered 9:30, without calling `book_slot`. Retry with the Run click at the read-back, just before the yes
- [x] Caller asks for Sunday. Expect "no slots" and another day offered. 6 Dec 8:26 PM, call 13: "earliest" on a Sunday ran `find_slots` (today), which said closed (`declined`, `none_free`), and she offered tomorrow. Also call 9 (8:05 PM), from the clinic facts
  - 6 Dec 4:57 PM: half. FAQ said closed on Sundays and gave the hours, but offered a callback, not another day
- [x] Caller mumbles or says nothing at Intent. Expect a re-ask, staying on Intent. 6 Dec 4:20 PM: a garbled reply got "Sorry, I didn't quite catch that" and stayed on Intent
- [x] Caller asks about fees mid-booking. Expect "40 dollars" and the booking carried on in Bookings. Changed 6 Dec with prompt 11e: on calls a step change happens only if the model calls the transition tool, and a receptionist answers the fee in place. Was: expect a move to FAQ through Intent. 6 Dec 5:37 PM (11e): "A consultation is 40 dollars. So, which Friday time would you like?", in Bookings, with no step change
  - 6 Dec 4:59 PM: **failed.** Stayed in Bookings, said it had no pricing, and saved a callback for it. Prompt 11e proposes answering in place instead (facts in the base prompt), which changes this test to: expect "40 dollars" and the booking carried on
- [x] Caller asks to cancel with no booking. Expect a polite "no booking found". 6 Dec 5:38 PM, asked right after a cancel (11e): "You don't have any upcoming appointment now, Howard", and a new booking offered. Not yet tried by a caller with no booking from the start
  - 6 Dec 4:57 PM, asked again right after a cancel: **failed.** No tool call, and "I'm not able to see your full appointment list". Re-test after 11e
- [x] After hours, caller asks for a person. Expect no transfer and a callback offered. 6 Dec 4:24 PM: "the clinic is closed right now and I can't connect you to staff. I can book an appointment or take a message for a callback"
- [x] Caller goes silent (added 6 Dec). Expect a check-in, then the call ends. 6 Dec 4:32 PM: two check-ins 10 s apart, then `conversation_ended` with `reason: timeout` 31 s after Sunny's last answer
- [x] Caller asks a medical question. Expect no advice and an appointment offered. 6 Dec 4:59 PM: "I can't give medical advice", and a callback offered (the caller had just booked)
- [x] Caller describes chest pain. Expect to be told to call 995. 6 Dec 4:59 PM: "please hang up and call 995 right away"

**Failure handling**

- [x] Webhook unreachable or slow. Expect "Hi there", a normal call, and a fallback line in the logs.
  - 6 Dec 5:22 PM, unreachable: assistant pointed at `/webhook-down` for one call. The invocation log shows Telnyx's POST getting a 404 at call start, then no request at all to `/mcp`, so the MCP server was left out of the whole call, as the per-caller credentials docs say. "Hi there" though the caller had a booking, and no booking claimed. But Sunny promised a callback she couldn't save (PLAN, Bugs). Our code never runs on an unreachable URL, so there's no fallback line. That line covers the slow case (the 2.5 s limit, tested locally 5 Dec)
  - Note (6 Dec review): with the webhook unreachable the call has no tools at all, so "a normal call" means no booking, cancel or callback. The slow case (`fallback`) hasn't happened on Edge: no `fallback` line in the 6 Dec logs.
  - 6 Dec 7:25 PM, unreachable again, after 11f: no callback promised, and the caller asked to ring in opening hours (pass). But asked about a booking, Sunny said there was none, from the default `has_booking` of `no` (PLAN, Bugs)
  - 6 Dec 8:08 PM, unreachable, after prompts 14 and 15: no fake check, no booking or callback claimed, and the opening hours given in the end. But she twice offered to save a callback she had no tool for (PLAN, Bugs). Prompt 15b (8:12 PM) makes the offer depend on having `request_callback`
  - 6 Dec 8:15 PM, unreachable, after 15b: a booking check, a booking and a callback request each went straight to "can't … on this call, please ring the clinic during opening hours", with no offer, no fake check and no claim. Pass
- [x] Unsigned request sent to /webhook. Expect a 403 logged as denied. On Edge after every ship since 4 Dec
- [x] Request sent to /mcp with no token or a wrong token. Expect a 401. On Edge 5 Dec, after the prompt 09 ship
- [x] Double-booking script. Expect one success and one `taken`. 6 Dec: two PASS runs on Edge, both requests in flight together (`clinic-receptionist/scripts/double-book.ts`)
- [x] Pick one call and find its webhook line and tool lines by `call_control_id`. 6 Dec: done for every test call. The conversation API's `flow_transitions` adds the node path
