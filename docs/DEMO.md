# Demo script (about 9 minutes)

Three calls and two scripts show every requirement, in the order a clinic owner would care about them.

The calls are web calls from the Telnyx portal (Test assistant, then "Call your assistant"), because the account has no phone number (see the [README](../README.md#how-to-try-it)). The portal sends the same caller each time, which the returning-caller step needs. Anyone can also call Sunny from the public page: https://clinic-receptionist-2a675989-3.telnyxcompute.com/call

## Before the demo

- `clinic_mode` is `open`.
- The portal's test caller has no upcoming booking. If it has one, cancel it by voice on the warm-up call. There is no reset tool.
- One warm-up call 15 minutes before, so the first demo call doesn't meet a cold start.
- Screen: the live log on the left, the portal's test call and transcript on the right, sound from the laptop.
- `TELNYX_API_KEY` is set in the terminal that will run the trace script.

```bash
telnyx-edge logs clinic-receptionist --tail
```

Lines reach the live log some seconds after the request, so point at them once they appear rather than waiting on them.

## Run of show

| Time | Step | What it shows |
| --- | --- | --- |
| 0:00 | **The problem.** "A clinic front desk misses calls at lunch and after six. Every missed call is a patient who books somewhere else." | Why this exists |
| 0:45 | **Call one: a new caller books.** Ask for an appointment tomorrow, pick a time, give a name. | The speak node, AI routing from Intent to Bookings, and two MCP tool calls (`find_slots`, `book_slot`) |
| 2:45 | **Call two: the same caller.** Sunny greets by name. Ask when the appointment is, then move it. | The dynamic-variables webhook, state kept in the actor, and a move done in one step |
| 4:15 | **Flip the flag, then call three.** The call goes to After-hours. Leave a callback request. "I changed one value in KV. Nothing was redeployed, and the call took a different path." | KV driving a variable-comparison edge, and `request_callback` |
| 6:15 | **Run the double-booking script.** "Two requests hit the same slot at the same moment. The actor handles them one at a time, so one gets the slot and the other gets a clear no." | Why bookings live in a Stateful Actor |
| 7:15 | **Trace the call just made**, then show the metrics. One timeline from the webhook to the tool, with the workflow node on every line. | Observability, joined by `call_control_id` |
| 8:15 | **Close.** What a real clinic would need next: a check that callers are who they say before a booking is changed, a real calendar behind the tools, and a text message that confirms each booking. | Known limits |

## Commands

Flip the flag to after-hours, and back to open afterwards. The namespace ID is in `clinic-receptionist/telnyx.toml`.

```bash
telnyx-edge storage kv key put <namespace-id> clinic_mode after_hours
```

```bash
telnyx-edge storage kv key put <namespace-id> clinic_mode open
```

The double-booking test, the call trace and the metrics, each run from `clinic-receptionist/`:

```bash
node scripts/double-book.ts tomorrow
```

```bash
node scripts/trace-call.ts
```

```bash
telnyx-edge metrics clinic-receptionist
```

## If a live call fails

Retry once. If that fails too, say plainly what failed, read the webhook line for that call in the log to show which hop it was, and carry on with the flag flip, the double-booking script and the trace from the terminal. The README's "How would you know, within a minute, that it broke?" section is the checklist.
