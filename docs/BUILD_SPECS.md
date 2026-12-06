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
   - A SIP address (it contains `@`) gets a stand-in: `0` followed by the first 10 digits of the SHA-256 hex of the address, letters dropped. No real number in E.164 starts with 0, so a stand-in can't collide with a real caller. Portal web calls carry a SIP address and no phone number, and that address stayed the same across six test calls, so the stand-in is stable. It lets bookings be tested, and demoed, without a phone number.
   - Anything else, and a SIP address whose user part is empty, `anonymous`, `unknown`, `restricted`, `private` or `unavailable`, is no caller: no booking lookup, no token. Reason: a withheld number must not get an identity, or every withheld caller would share one booking (code review, 5 Dec).
3. Make the session token: 32 random bytes, base64url without padding (43 characters). Encrypt it with AES-256-GCM using the 32-byte key in the Edge secret `MCP_ENC_KEY` (base64url, padding optional). The value is base64url without padding of `nonce (12 bytes) || ciphertext + tag (16 bytes)`, with no associated data, as the [per-caller credentials](https://developers.telnyx.com/docs/inference/ai-assistants/per-caller-credentials) page specifies. Its Node example also encodes without padding.
4. Run three network calls at the same time: read `clinic_mode` from KV, call `getBooking` on the actor, and write `session/<token>` to KV with the caller and `call_control_id`, expiring in 1 hour. They don't depend on each other, so the caller waits for the slowest call, not the sum (each takes about 0.5 s, measured 5 Dec). With no caller, only the KV read runs.
5. Return the token as `mcp_token` under `encrypted_dynamic_variables`, next to `dynamic_variables`. It is only returned once the session row is written.
6. If any step fails, or hasn't finished 2,500 ms after the request arrived, still return the defaults with no token, and log `fallback` with the step that failed or was still waiting. With no token, Telnyx leaves the MCP server out of that call, so the assistant can talk but not book. That is the safe way to fail.
   - The 2,500 ms limit was added on 5 Dec. A webhook hung for 10.9 s: Telnyx gave up at its 8 s timeout, the caller waited in silence for the default greeting, and the handler logged nothing (Bugs table). A normal webhook takes 0.75 to 1.5 s inside the function, so 2.5 s leaves headroom and still answers well before Telnyx's timeout.
   - An `encrypt` or `session` failure logs the fixed reason `failed`, never the error text: the KV runtime puts the key, and so the token, in its error message. Other error text has every run of 5 or more digits replaced with `#`, so a phone number in an actor error can't reach the logs.

**Known limit: caller ID is the identity.** The 5 Dec security scan (one MEDIUM finding, verified) points out that anyone who spoofs a patient's caller ID hears their name and booking and can move or cancel it. Telnyx sets `telnyx_end_user_target_verified` to true only for calls with full (A) STIR/SHAKEN attestation ([dynamic variables](https://developers.telnyx.com/docs/inference/ai-assistants/dynamic-variables)). That is a North American framework, so Singapore calls are unlikely to carry it (**confirm** on the first real call), and gating on it would lock out every real caller. The webhook logs the flag as `verified`. A real deployment would add a second check, such as an SMS code to the number on file, before reading or changing a booking. That is out of scope for the demo and goes in the README.

**Response.** Variables must be nested under `dynamic_variables`. A flat object is silently ignored.

| Variable | Value | Default |
| --- | --- | --- |
| caller_name | Name from the caller's booking | `there` |
| has_booking | `yes` or `no` | `no` |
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

The brief asks for the workflow node in each log. Telnyx's docs don't say the active node is sent to the webhook or the MCP server, so the tool name stands in for it, since each tool belongs to known nodes.

## Voice scripts

Every reply is built for the ear: one or two short sentences, one question at a time, and a read-back before anything is booked or cancelled. These are drafts to edit and test by calling.

**As applied (6 Dec).** The live workflow is `assistant/workflow.json` (prompt 11), sent with `POST /v2/ai/assistants/{id}`. That file is the source of truth. It differs from the drafts below in four ways, each for a reason:

- The assistant's own Greeting setting is now empty, so the Greeting speak node is the only greeting. The brief requires a speak node. The docs don't say whether a speak node at the start speaks before the caller does. Confirmed 6 Dec: it does, and the variables fill in ("Hi Howard…", tagged `flow_node_id: greeting` in the conversation's messages).
- Every prompt node inherits every tool, because MCP tools can't be switched on or off per node (day-1 checks). So Bookings, Escalate and After-hours name the tools they should use in their prompts. 6 Dec: that let Intent book by itself on a live call, so prompt 11b gives Intent and FAQ only the Hang Up tool (`tools_mode: replace`). That hides the MCP tools there too, and the next call booked in Bookings. A node can have all MCP tools or none, not a chosen few.
- Intent ends with "As soon as you know what they need, move to the matching step." On calls, AI edges are offered to the model as tools, so the prompt nudges it to take one instead of handling the request itself.
- After-hours adds "Never tell a caller an appointment is booked unless book_slot confirmed it during this call." Replacing the base prompt drops that line (added after the 5 Dec made-up booking), so it is repeated here, like the safety lines.

Later on 6 Dec (prompt 11c, my feedback): the assistant is named Sunny, the greeting ends "How can I help you today?", Intent no longer greets again, and the base prompt and After-hours say to ask once whether a quiet caller is still there. The base prompt now lives in `assistant/workflow.json` too. Separately, `telephony_settings.user_idle_timeout_secs` is 30, so a silent call ends (set by API, not in the file, because that object carries account IDs).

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

- [ ] New caller books a slot. Expect "Hi there", no more than 3 options, a read-back, and a booking in the logs.
  - 6 Dec 3:55 PM, on the old one-node version: "Hi there", 3 options, booked after `name_needed`. But it booked without reading the time back. Re-test on the six-node workflow, where Bookings did read back on the 4:20 PM call
- [x] Same number calls again. Expect the caller's name and booking in the greeting, and a move that frees the old slot. 6 Dec 4:15 and 4:20 PM: "Hi Howard" from the speak node, the booking mentioned by Intent (the speak node can't add it), and `book_slot` moves (Mon to Tue, then Tue to Thu) with the old time named
- [ ] Caller cancels. Expect a spoken confirmation and the slot freed.
- [x] Caller asks what time the clinic closes on Saturday. Expect "1 PM" and no tool call. 6 Dec 4:15 PM: "We close at 1 PM on Saturdays" from the FAQ node, no tool call
- [ ] Flag set to after_hours. Expect the closed message, and booking still works.
  - 6 Dec 4:24 PM: closed message from After-hours through the flag edge, no redeploy. Booking after hours not tried yet
- [x] Caller asks for someone to call back. Expect a callback in the logs. 6 Dec 4:20 PM: Bookings moved to Escalate, `tool.request_callback` ok in our logs

**Fallbacks and bad input**

- [ ] The offered slot gets taken before the caller confirms. Expect the next free slot to be offered.
- [ ] Caller asks for Sunday. Expect "no slots" and another day offered.
- [x] Caller mumbles or says nothing at Intent. Expect a re-ask, staying on Intent. 6 Dec 4:20 PM: a garbled reply got "Sorry, I didn't quite catch that" and stayed on Intent
- [ ] Caller changes their mind mid-booking and asks about fees. Expect a move to FAQ through Intent.
- [ ] Caller asks to cancel with no booking. Expect a polite "no booking found".
- [x] After hours, caller asks for a person. Expect no transfer and a callback offered. 6 Dec 4:24 PM: "the clinic is closed right now and I can't connect you to staff. I can book an appointment or take a message for a callback"
- [x] Caller goes silent (added 6 Dec). Expect a check-in, then the call ends. 6 Dec 4:32 PM: two check-ins 10 s apart, then `conversation_ended` with `reason: timeout` 31 s after Sunny's last answer
- [ ] Caller asks a medical question. Expect no advice and an appointment offered.
- [ ] Caller describes chest pain. Expect to be told to call 995.

**Failure handling**

- [ ] Webhook unreachable or slow. Expect "Hi there", a normal call, and a fallback line in the logs.
- [x] Unsigned request sent to /webhook. Expect a 403 logged as denied. On Edge after every ship since 4 Dec
- [x] Request sent to /mcp with no token or a wrong token. Expect a 401. On Edge 5 Dec, after the prompt 09 ship
- [x] Double-booking script. Expect one success and one `taken`. 6 Dec: two PASS runs on Edge, both requests in flight together (`clinic-receptionist/scripts/double-book.ts`)
- [x] Pick one call and find its webhook line and tool lines by `call_control_id`. 6 Dec: done for every test call. The conversation API's `flow_transitions` adds the node path
