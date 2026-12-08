# Portal notes: what the portal actually showed (5 Dec)

Notes from setting up the first test assistant in the Telnyx portal on 5 Dec, before the six-node workflow existed. They record where the portal differed from the docs, for anyone doing the same setup. `clinic_status` was the first dummy MCP tool, since removed.

The live workflow is `assistant/workflow.json`, and the rebuild steps are in the [README](../README.md#rebuild-it).

- **Menu path:** AI suite (left menu), then AI Assistants, then Assistants or Tools. At narrow widths the assistant's tabs (Agent, Voice, Workflow, Integrations, Analysis, Calling, Advanced…) collapse into a dropdown under the version line.
- **MCP server:** Tools, then the "MCP servers" tab, then Create MCP Server. There is no play button. Telnyx discovers the tools by itself on save. The form also has "Dynamic variable assignments", which store tool result fields as variables.
- **Creating the assistant:** Start building, then choose "Conversation Workflow", then the "Blank Workflow" template. Continue creates the assistant at once, named "Blank Workflow".
- **Webhook fields:** these don't show until the greeting or instructions use a custom variable. Add `{{caller_name}}`, and a "Dynamic Variables" box appears on the Agent tab, with a default value for each variable, "Dynamic Variables Webhook URL" and "Dynamic Variables Webhook Timeout (ms)" (1500 by default).
- **Greeting:** the Agent tab's Greeting field takes `{{caller_name}}`, so no speak node is needed for it.
- **Attaching MCP:** Integrations tab, then MCP Servers, then Add MCP server, then pick it. It shows "Allowed tools: clinic_status", with an "Override allowed tools" button.
- **Workflow:** the blank template has one prompt node, "Start". Its Tools tab lists only Hang Up, and MCP tools don't appear there. Its "Override assistant tools" switch was on, and was turned off so the node inherits every tool.
- **Test call:** Test assistant (top right), then "Call your assistant". The call arrives as `phone_call` from "Telnyx Web Dialer", with a SIP address, not a phone number, as `telnyx_end_user_target`. The Claude desktop app's built-in browser blocks microphone access, so test calls were made from a normal browser. On 5 Dec two calls from Safari had no sound on the caller's side, though the transcripts show both sides talking. Restarting Safari fixed it.
- **After a call:** Analysis tab, then Conversation History, then the eye icon. The "Dynamic Variable Webhook Logs" tab shows the exact payload Telnyx sent, our response and the response time.
