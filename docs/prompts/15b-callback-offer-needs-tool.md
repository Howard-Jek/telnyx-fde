Edit only `assistant/workflow.json`. Make these changes and nothing else, keeping 2-space indentation and valid JSON. Copy every text exactly, character for character.

## Why

On the 6 Dec 8:08 PM test call the webhook was down, so the call had no tools. Sunny twice offered "Would you like me to save a callback?" though she had no callback tool, and gave the opening hours only on the third ask. The prompt told her to offer a callback without making the offer depend on having the tool.

## The changes

1. Set the top-level `"version_name"` to `"Callback offer needs the tool (15b)"`.

2. Each of the two sentences below appears exactly twice: once in the top-level `"instructions"`, and once in the `"instructions"` of the node with `"id": "after_hours"`. Replace it in both places.

   a. Replace
   `If it's unknown, you can't book, look up or change appointments on this call.`
   with
   `If it's unknown, you can't book, look up or change appointments or save a callback on this call, so say so and ask them to ring the clinic during opening hours.`

   b. Replace
   `If you can't do something, because a tool failed or there's no tool for it on this call, say so briefly and offer to save a callback with request_callback. If you can't save one either, ask them to ring the clinic during opening hours.`
   with
   `If you can't do something, because a tool failed or there's no tool for it on this call, say so briefly. Offer to save a callback only if request_callback is among your tools on this call. If it isn't, or saving fails, ask them to ring the clinic during opening hours.`

Leave every other field, node, edge and text exactly as it is. Run no commands.
