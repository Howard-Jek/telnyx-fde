Edit only `assistant/workflow.json`. Make these changes and nothing else, keeping 2-space indentation and valid JSON. Copy every text exactly, character for character. Keep `{{has_booking}}` and `{{booking_time}}` exactly as written, with the double braces.

## Why

When the dynamic-variables webhook can't be reached, Telnyx uses the assistant's default variables, and the default `has_booking` is `no`. On the 6 Dec 7:25 PM test call the webhook was down, the caller had a booking, and Sunny said "I don't see any appointment under your name", because she read `no` as a fact. With the webhook down there are no booking tools either, so she can't check. The default must say "we don't know", and the prompt must say what that means.

## The changes

1. Set the top-level `"version_name"` to `"Booking state unknown (14)"`.

2. In the top-level `"dynamic_variables"`, change `"has_booking"` from `"no"` to `"unknown"`. Leave the other three variables as they are.

3. The sentence `If yes, it was on {{booking_time}}, so tell them when they ask.` appears twice: once in the top-level `"instructions"`, and once in the `"instructions"` of the node with `"id": "after_hours"`. In both places, insert this sentence straight after it, with one space before it:
   `If it's unknown, you can't look up or change appointments on this call, so say so and ask them to ring the clinic during opening hours.`

Leave every other field, node, edge and text exactly as it is. Run no commands.
