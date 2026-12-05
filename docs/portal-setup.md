# Portal setup: first web test call

Goal: a two-node assistant (Greeting, then Intent) that calls our live Edge function, so one web test call proves four things:

1. A real signed request from Telnyx passes our signature check.
2. The variables webhook fires on a portal web call.
3. The MCP server attaches and its tool runs.
4. Whether an MCP tool can be switched on or off per workflow node.

Nothing here buys a number or changes account settings. Keep test calls short.

Steps come from the Telnyx docs linked in each one. Where the docs don't name a button or field, the step says **confirm**: note what the portal actually shows.

## What the portal actually showed (5 Dec)

Done on 5 Dec. Where the portal differed from the steps below:

- **Menu path:** AI suite (left menu), then AI Assistants, then Assistants or Tools. At narrow widths the assistant's tabs (Agent, Voice, Workflow, Integrations, Analysis, Calling, Advanced…) collapse into a dropdown under the version line.
- **MCP server:** Tools, then the "MCP servers" tab, then Create MCP Server. There is no play button. Telnyx discovers the tools by itself on save. The form also has "Dynamic variable assignments", which store tool result fields as variables.
- **Creating the assistant:** Start building, then choose "Conversation Workflow", then the "Blank Workflow" template. Continue creates the assistant at once, named "Blank Workflow".
- **Webhook fields:** these don't show until the greeting or instructions use a custom variable. Add `{{caller_name}}`, and a "Dynamic Variables" box appears on the Agent tab, with a default value for each variable, "Dynamic Variables Webhook URL" and "Dynamic Variables Webhook Timeout (ms)" (1500 by default).
- **Greeting:** the Agent tab's Greeting field takes `{{caller_name}}`, so no speak node is needed for it.
- **Attaching MCP:** Integrations tab, then MCP Servers, then Add MCP server, then pick it. It shows "Allowed tools: clinic_status", with an "Override allowed tools" button.
- **Workflow:** the blank template has one prompt node, "Start". Its Tools tab lists only Hang Up, and MCP tools don't appear there. Its "Override assistant tools" switch was on, and was turned off so the node inherits every tool.
- **Test call:** Test assistant (top right), then "Call your assistant". The call arrives as `phone_call` from "Telnyx Web Dialer", with a SIP address, not a phone number, as `telnyx_end_user_target`. The Claude app's browser pane blocks microphone access, so make test calls from a normal browser. On 5 Dec two calls from Safari had no sound on the caller's side, though the transcripts show both sides talking. Restarting Safari fixed it.
- **After a call:** Analysis tab, then Conversation History, then the eye icon. The "Dynamic Variable Webhook Logs" tab shows the exact payload Telnyx sent, our response and the response time.

## URLs

- Webhook: `https://clinic-receptionist-2a675989-3.telnyxcompute.com/webhook`
- MCP: `https://clinic-receptionist-2a675989-3.telnyxcompute.com/mcp`

## 1. Add the MCP server

[Assistant MCP servers](https://developers.telnyx.com/docs/development/mcp/assistant-mcp-servers): AI Assistants, then Tools, then the MCP Servers tab, then **Create MCP Server**.

| Field | Value |
| --- | --- |
| Name | `clinic-receptionist` |
| Type | HTTP |
| URL | the MCP URL above |
| Tool timeout (ms) | leave empty |
| API Key | leave empty for now. The per-caller token comes later |

Save, then press the play button to discover its tools. Expect one tool, `clinic_status`.

## 2. Create the assistant

AI Assistants, then create a new assistant (**confirm** the button name and which fields are required; the docs don't list them).

- Name: `Sunrise Clinic Receptionist`
- Model and voice: keep the defaults for now, and note which ones they are
- Instructions:

> You are the phone receptionist for Sunrise Family Clinic in Singapore. Keep every reply to one or two short sentences and ask one question at a time. Say times the way people speak them, like "Thursday the 10th at 3 PM". Never give medical advice. If the caller describes a medical emergency, tell them to hang up and call 995 right away. If a tool fails, apologise briefly and offer a callback from the clinic.

## 3. Point the assistant at the webhook

[Edge backend guide](https://developers.telnyx.com/docs/edge-compute/guides/ai-assistant-backend), step 5, lists these as settable "in the Portal or via the API" but doesn't name the fields (**confirm** where they are):

- Dynamic variables webhook URL: the webhook URL above
- Webhook timeout: `8000` ms (the guide's suggestion for Edge; the default is 1,500 ms, maximum 10,000)

Default values ([dynamic variables](https://developers.telnyx.com/docs/inference/ai-assistants/dynamic-variables): "Configure default dynamic variables in the Assistant builder", **confirm** where):

- `caller_name` = `there`
- `clinic_mode` = `open`

Ignore the guide's "webhook tool URL". That's for webhook tools, and we use MCP instead.

## 4. Attach the MCP server to the assistant

Open the assistant, choose **Integrations**, scroll to MCP Servers, **Add MCP server**, pick `clinic-receptionist`, tick `clinic_status` under Allowed tools, then Save. Adding the server in step 1 doesn't attach it by itself.

## 5. Build the two-node workflow

[Workflows](https://developers.telnyx.com/docs/inference/ai-assistants/workflows): open the **Workflow** tab and turn workflows on if asked.

1. **Add Node**, then **Speak node**. Name it `Greeting`. Message:
   > Hi {{caller_name}}, thanks for calling Sunrise Family Clinic. You're speaking with the clinic's AI assistant, and this call may be recorded.
2. **Add Node**, then **Prompt node**. Name it `Intent`. Prompt:
   > Find out what the caller needs. If they ask whether the booking system is working, call the clinic_status tool and read its answer back in one sentence.
3. Drag an edge from Greeting to Intent. The first edge from a speak node becomes its default edge.
4. Make Greeting the start node (**confirm** how; the docs only say "choose which node begins the workflow").
5. Open Intent's **Tools** tab. Note whether `clinic_status` is listed with an on/off toggle. The docs describe per-node toggles but don't say whether MCP tools appear there. That's the day-1 check.
6. Save.

## 6. Make one web test call

Start a test call from the portal (**confirm** the button; the docs mention "Test in Portal" without naming it).

1. Listen to the greeting:
   - "Hi caller number" and a number: the webhook ran and passed the signature check.
   - "Hi there": the webhook failed or timed out, and Telnyx used the default. The Edge logs will say why.
2. Ask: "Is the booking system working?" Expect a sentence that starts "The clinic booking system is online".
3. Hang up.

## 7. Send back

- What the greeting said
- Where you found the timeout and default-value fields, if anywhere
- Whether Intent's Tools tab showed `clinic_status` with a toggle
- If the portal shows the webhook request next to the transcript: the values of `telnyx_conversation_channel` and `telnyx_end_user_target` (the docs say webhook logs are "viewable per conversation in the portal alongside the conversation transcript")

Then I'll read `telnyx-edge logs clinic-receptionist --since 15m` and match the webhook line and the tool line.
