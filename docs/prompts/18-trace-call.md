Create `clinic-receptionist/scripts/trace-call.ts`. Change no other file. Do not run the script.

## Why

The brief asks for log lines with caller, node and outcome. Our function logs caller and outcome, but Telnyx never tells the function which workflow node a call is in. Telnyx's Conversations API does know the node. This script joins the two by `call_control_id` and prints one call as a single timeline, with the node on every line.

It is a local script like `scripts/double-book.ts`: plain TypeScript run with `node scripts/trace-call.ts`, Node built-ins and global `fetch` only, no new dependencies.

## Usage

```
node scripts/trace-call.ts            # the most recent call
node scripts/trace-call.ts <conversation id>
```

## Constants

- `const API = "https://api.telnyx.com/v2";`
- `const ASSISTANT_ID = "assistant-c7eebabe-64d9-491f-a1dd-5e46cafeba83";`
- `const FUNC = "clinic-receptionist";`
- `const CLI = "telnyx-edge";`

## The API key

Read it from the environment variable `TELNYX_API_KEY` and from nowhere else. If it is missing, print `Set TELNYX_API_KEY first.` to stderr and exit with code 1. Never print the key, and never include it in an error message.

Every API request sends `Authorization: Bearer <key>` and `Accept: application/json`. If a response is not ok, print the HTTP status and the path (never the headers) to stderr and exit with code 1.

## Step 1: the conversation

- With no argument: `GET ${API}/ai/conversations?metadata->assistant_id=eq.${ASSISTANT_ID}&order=created_at.desc&limit=1`. The body is `{ data: [...] }`. Take `data[0]`. If there is none, print `No conversations found.` and exit with code 1.
- With an argument: `GET ${API}/ai/conversations/<argument>`. The body is `{ data: {...} }`.

From the conversation take:

- `id` (string)
- `created_at` (ISO string)
- `metadata.call_control_id` (string)
- `metadata.flow_transitions`: an array of strings, or null. Each string looks like `2026-12-07T02:45:40Z greeting -> intent (expression, edge e_greeting_intent)`. Parse each with a regular expression into `{ at, from, to, kind }`, where `at` is the first token, `from` and `to` are the node ids around `->`, and `kind` is the first word inside the brackets. Skip a string that doesn't match.
- `metadata.called_tools`: an array of strings, or null.

## Step 2: the messages

`GET ${API}/ai/conversations/<id>/messages?page[size]=100`. The body is `{ data: [...] }`, newest first. Each message has:

- `sent_at` (ISO string)
- `role`: `assistant`, `user`, `tool` or `system`
- `text` (string, may be empty)
- `tool_calls`: null, or an array of `{ function: { name, arguments } }`
- `metadata.flow_node_id` (string, may be missing)

Sort them oldest first by `sent_at`.

## Step 3: our log lines

Run the CLI with `execFile` (promisified, as `double-book.ts` does), never through a shell:

`telnyx-edge logs clinic-receptionist --since <N>m --last 250 --json`

`N` is the whole minutes from the conversation's `created_at` to now, plus 2. If `N` is more than 1440, use 1440.

Stdout holds one JSON object, sometimes after other text. Parse from the first `{`. Its shape is `{ data: [{ timestamp, level, message }] }`. Each `message` is one of our log lines as a JSON string, for example:

`{"ts":"2026-12-07T02:45:56.103Z","call_control_id":"v3:…","route":"mcp","event":"tool.find_slots","caller":"4175","outcome":"ok","duration_ms":525}`

`JSON.parse` each `message` inside a try/catch and skip the ones that fail. Keep only the lines whose `call_control_id` equals the conversation's. If the CLI fails, print its error message to stderr and carry on with no log lines.

## Step 4: the node for each of our lines

- For a line whose `event` is `webhook.vars`: the node is `(before greeting)`, because Telnyx calls the webhook before any node runs.
- For a line whose `event` starts with `tool.`: the tool name is the rest of the event. Match the nth such line for that tool name with the nth assistant message that has a tool call with that function name, in time order, and use that message's `metadata.flow_node_id`. If there is no match, fall through to the next rule.
- For every other line: use the transitions. The node is `greeting` until the first transition's `at`, and after that the `to` of the latest transition whose `at` is at or before the line's `ts`. If there are no transitions, the node is `greeting`.

## Step 5: print

First a short header, one item per line:

- `Conversation <id>`
- `Call <call_control_id>`
- `Caller …<caller>`, using `caller` from our `webhook.vars` line. Leave this line out if there is none.
- `Path greeting -> intent -> ...`, built from the transitions in order. If there are none, `Path greeting`.
- `Tools <names joined with ", ">`. If `called_tools` is null or empty, `Tools none`.

Then a blank line, then one row per event, sorted by time, oldest first. Build the rows from three sources:

- Each message: time `sent_at`, source `telnyx`, node `metadata.flow_node_id` or `-`, and a description:
  - an assistant message with tool calls: `calls <name>(<arguments>)` for the first tool call
  - a `tool` message: `tool result: ` plus the text
  - otherwise the role, a colon, a space and the text
  - If `text` starts with `[{`, try to `JSON.parse` it and join the `text` field of each item with a space. On failure use it as it is.
  - Replace line breaks with spaces and cut the description to 70 characters.
- Each transition: time `at`, source `telnyx`, node `to`, description `node change: <from> -> <to> (<kind>)`.
- Each of our log lines: time `ts`, source `edge`, the node from step 4, and a description made of `event`, then `rpc_method` if present, then `outcome`, then `reason` if present, then `<duration_ms> ms` if present, joined by single spaces.

Print each row as four columns padded with spaces: the time, the source, the node, the description. Show the time in Singapore time (UTC+8) as `HH:MM:SS.mmm`. Pad the source to 6 characters and the node to 18.

After the rows print a blank line, then `<n> Telnyx events, <m> Edge log lines.` If `m` is 0, add a second line: `No Edge log lines for this call. Log history lags by up to a minute.`

Keep the script small and plain: one file, no classes, typed with small `type` aliases.
