Create one new file, `assistant/workflow.json`, at the repo root (not inside `clinic-receptionist/`). Edit no other file and run no commands.

It is the body of an Update Assistant request (`POST /v2/ai/assistants/{id}` in the Telnyx API) that sets the clinic receptionist's conversation workflow. Copy every text below exactly, character for character. Write valid JSON with 2-space indentation.

## Top-level fields

- `"version_name"`: `"Six-node workflow (prompt 11)"`
- `"greeting"`: `""` (an empty string: the Greeting speak node does the greeting)
- `"dynamic_variables"`: `{"caller_name": "there", "has_booking": "no", "booking_time": "", "clinic_mode": "open"}`
- `"conversation_flow"`: an object with `"start_node_id": "greeting"`, `"nodes"` and `"edges"` as below.

## Nodes, in this order

Every node except `greeting` has `"type": "prompt"`, `"shared_tool_ids": []` and `"tools_mode": "append"`. Each node has the `position` given.

1. `greeting`: `"type": "speak"`, `"name": "Greeting"`, position x 0, y 0, and
   `"message": "Hi {{caller_name}}, thanks for calling Sunrise Family Clinic. You're speaking with the clinic's AI assistant, and this call may be recorded."`
   A speak node has no `instructions`, `instructions_mode`, `shared_tool_ids` or `tools_mode`.
2. `intent`: `"name": "Intent"`, `"instructions_mode": "append"`, position x 300, y 0, and
   `"instructions": "Find out what the caller needs. They can book, move or cancel an appointment, ask about the clinic, or ask for a person. If {{has_booking}} is yes, mention their appointment on {{booking_time}} and ask whether they want to keep, move or cancel it. As soon as you know what they need, move to the matching step."`
3. `after_hours`: `"name": "After-hours"`, `"instructions_mode": "replace"`, position x 600, y -250, and
   `"instructions": "You are the phone receptionist for Sunrise Family Clinic in Singapore, and the clinic is closed right now. Say so once. You can book an appointment or take a message for a callback, but you can't connect the caller to staff. Use find_slots and book_slot to book, and request_callback to take a message. Keep every reply to one or two short sentences. Read the time back and get a clear yes before booking. Never tell a caller an appointment is booked unless book_slot confirmed it during this call. Never give medical advice. If the caller describes a medical emergency, tell them to hang up and call 995 right away."`
4. `bookings`: `"name": "Bookings"`, `"instructions_mode": "append"`, position x 600, y 0, and
   `"instructions": "Help the caller book, move or cancel an appointment. Use find_slots to look up free times, book_slot to book or move, and cancel_booking to cancel. Offer no more than three times at once. If the caller has no booking and you don't have their name, ask for it before booking. Read the time back and get a clear yes before you book or cancel. When you're done, ask if there's anything else."`
5. `faq`: `"name": "FAQ"`, `"instructions_mode": "append"`, position x 600, y 250, and
   `"instructions": "Answer questions about the clinic using only these facts. We're open Monday to Friday from 9 AM to 1 PM and 2 PM to 6 PM, and Saturday from 9 AM to 1 PM. We're closed on Sunday. The address is 1 Example Road, unit 01-01, Singapore. A consultation is 40 dollars. If you don't know an answer, say so and offer a callback."`
6. `escalate`: `"name": "Escalate"`, `"instructions_mode": "append"`, position x 900, y 125, and
   `"instructions": "Tell the caller a staff member will call them back during opening hours. Ask for one sentence on what it's about, save it with request_callback, then confirm it's done and say goodbye."`

## Edges, in this order

Each edge is `{"id": ..., "start_node_id": ..., "target": {"type": "node", "node_id": ...}, "condition": ...}`.

1. `e_greeting_intent`: `greeting` to `intent`, condition `{"type": "default"}`.
2. `e_intent_after_hours`: `intent` to `after_hours`, condition
   `{"type": "expression", "expression": {"type": "comparison", "op": "==", "left": {"type": "variable", "name": "clinic_mode"}, "right": {"type": "string_literal", "value": "after_hours"}}}`
3. `e_intent_bookings`: `intent` to `bookings`, condition `{"type": "llm", "prompt": "The caller wants to book, move or cancel an appointment."}`
4. `e_intent_faq`: `intent` to `faq`, condition `{"type": "llm", "prompt": "The caller asks about opening hours, the address, fees or services."}`
5. `e_intent_escalate`: `intent` to `escalate`, condition `{"type": "llm", "prompt": "The caller asks for a person, is upset, or needs something the assistant can't do."}`
6. `e_bookings_intent`: `bookings` to `intent`, condition `{"type": "llm", "prompt": "The caller wants something other than booking, moving or cancelling an appointment."}`
7. `e_bookings_escalate`: `bookings` to `escalate`, condition `{"type": "llm", "prompt": "The caller asks for a person."}`
8. `e_faq_intent`: `faq` to `intent`, condition `{"type": "llm", "prompt": "The caller wants something other than information about the clinic."}`
9. `e_faq_escalate`: `faq` to `escalate`, condition `{"type": "llm", "prompt": "The caller asks for a person."}`

`after_hours` and `escalate` have no outgoing edges.

Add nothing else to the file: no comments, no extra fields.
