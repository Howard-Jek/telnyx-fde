import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

const API = "https://api.telnyx.com/v2";
const ASSISTANT_ID = "assistant-c7eebabe-64d9-491f-a1dd-5e46cafeba83";
const FUNC = "clinic-receptionist";
const CLI = "telnyx-edge";

// Matches a line such as: 2026-12-07T02:45:40Z greeting -> intent (expression, edge e_greeting_intent)
const TRANSITION_RE = /^(\S+)\s+(\S+)\s+->\s+(\S+)\s+\((\w+)/;

type Transition = {
  at: string;
  from: string;
  to: string;
  kind: string;
};

type Conversation = {
  id: string;
  created_at: string;
  metadata: {
    call_control_id: string;
    flow_transitions: string[] | null;
    called_tools: string[] | null;
  };
};

type Message = {
  sent_at: string;
  role: "assistant" | "user" | "tool" | "system";
  text: string;
  tool_calls: Array<{ function: { name: string; arguments: unknown } }> | null;
  metadata?: { flow_node_id?: string } | null;
};

type LogLine = {
  ts: string;
  call_control_id: string;
  event: string;
  caller?: string;
  rpc_method?: string;
  outcome?: string;
  reason?: string;
  duration_ms?: number;
};

type Row = {
  time: string;
  source: "telnyx" | "edge";
  node: string;
  description: string;
};

function parseTransition(s: string): Transition | null {
  const m = TRANSITION_RE.exec(s);
  if (!m) return null;
  return { at: m[1], from: m[2], to: m[3], kind: m[4] };
}

async function apiGet<T>(path: string, key: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    console.error(`${res.status} ${path}`);
    process.exit(1);
  }
  return (await res.json()) as T;
}

function cleanText(text: string): string {
  const replaced = text.replace(/\r?\n/g, " ");
  return replaced.length > 70 ? replaced.slice(0, 70) : replaced;
}

function nodeFromTransitions(ts: string, transitions: Transition[]): string {
  if (transitions.length === 0) return "greeting";
  const lineMs = Date.parse(ts);
  let current = "greeting";
  for (const t of transitions) {
    if (Date.parse(t.at) <= lineMs) current = t.to;
    else break;
  }
  return current;
}

function buildToolCallMap(messages: Message[]): Map<string, Message[]> {
  const map = new Map<string, Message[]>();
  for (const m of messages) {
    if (m.role !== "assistant" || !m.tool_calls) continue;
    const names = new Set<string>();
    for (const tc of m.tool_calls) names.add(tc.function.name);
    for (const name of names) {
      const arr = map.get(name) ?? [];
      arr.push(m);
      map.set(name, arr);
    }
  }
  return map;
}

function edgeLineDescription(line: LogLine): string {
  const parts: string[] = [line.event];
  if (line.rpc_method) parts.push(line.rpc_method);
  if (line.outcome) parts.push(line.outcome);
  if (line.reason) parts.push(line.reason);
  if (typeof line.duration_ms === "number") parts.push(`${line.duration_ms} ms`);
  return parts.join(" ");
}

function stringArgs(args: unknown): string {
  if (typeof args === "string") return args;
  try {
    return JSON.stringify(args) ?? "";
  } catch {
    return String(args);
  }
}

function messageDescription(msg: Message): string {
  if (
    msg.role === "assistant" &&
    msg.tool_calls &&
    msg.tool_calls.length > 0
  ) {
    const first = msg.tool_calls[0].function;
    return `calls ${first.name}(${stringArgs(first.arguments)})`;
  }
  let text = msg.text;
  if (text.startsWith("[{")) {
    try {
      const parsed = JSON.parse(text) as Array<{ text?: unknown }>;
      if (Array.isArray(parsed)) {
        text = parsed
          .map((x) => (typeof x.text === "string" ? x.text : ""))
          .join(" ");
      }
    } catch {}
  }
  if (msg.role === "tool") {
    return `tool result: ${cleanText(text)}`;
  }
  return `${msg.role}: ${cleanText(text)}`;
}

function formatSGT(iso: string): string {
  const d = new Date(iso);
  const sg = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const HH = String(sg.getUTCHours()).padStart(2, "0");
  const MM = String(sg.getUTCMinutes()).padStart(2, "0");
  const SS = String(sg.getUTCSeconds()).padStart(2, "0");
  const mmm = String(sg.getUTCMilliseconds()).padStart(3, "0");
  return `${HH}:${MM}:${SS}.${mmm}`;
}

async function fetchEdgeLogs(sinceMinutes: number): Promise<LogLine[]> {
  let stdout = "";
  try {
    const result = await execFile(CLI, [
      "logs",
      FUNC,
      "--since",
      `${sinceMinutes}m`,
      "--last",
      "250",
      "--json",
    ]);
    stdout = result.stdout;
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const msg = e.stderr ?? e.stdout ?? e.message ?? "telnyx-edge logs failed";
    console.error(String(msg));
    return [];
  }
  const idx = stdout.indexOf("{");
  if (idx < 0) return [];
  let parsed: { data?: Array<{ message?: unknown }> };
  try {
    parsed = JSON.parse(stdout.slice(idx)) as typeof parsed;
  } catch {
    return [];
  }
  const out: LogLine[] = [];
  if (Array.isArray(parsed.data)) {
    for (const entry of parsed.data) {
      if (!entry || typeof entry.message !== "string") continue;
      try {
        const obj = JSON.parse(entry.message) as LogLine;
        out.push(obj);
      } catch {}
    }
  }
  return out;
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  const key = process.env.TELNYX_API_KEY;
  if (!key) {
    console.error("Set TELNYX_API_KEY first.");
    process.exit(1);
  }

  let conversation: Conversation;
  if (arg) {
    const res = await apiGet<{ data: Conversation }>(
      `/ai/conversations/${arg}`,
      key,
    );
    conversation = res.data;
  } else {
    const res = await apiGet<{ data: Conversation[] }>(
      `/ai/conversations?metadata->assistant_id=eq.${ASSISTANT_ID}&order=created_at.desc&limit=1`,
      key,
    );
    if (!res.data || res.data.length === 0) {
      console.error("No conversations found.");
      process.exit(1);
    }
    conversation = res.data[0];
  }

  const transitions: Transition[] = [];
  for (const raw of conversation.metadata.flow_transitions ?? []) {
    const t = parseTransition(raw);
    if (t) transitions.push(t);
  }
  transitions.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const calledTools = conversation.metadata.called_tools ?? [];

  const messagesRes = await apiGet<{ data: Message[] }>(
    `/ai/conversations/${conversation.id}/messages?page[size]=100`,
    key,
  );
  const messages = [...messagesRes.data].sort(
    (a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at),
  );

  const diffMin =
    Math.floor((Date.now() - Date.parse(conversation.created_at)) / 60000) + 2;
  const sinceMinutes = Math.min(diffMin, 1440);

  const allLogs = await fetchEdgeLogs(sinceMinutes);
  const callLogs = allLogs
    .filter(
      (l) => l.call_control_id === conversation.metadata.call_control_id,
    )
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

  // Our log lines don't carry the workflow node. The nth log line for a tool is paired with the nth assistant
  // message that called that tool, and that message's node is used.
  const toolCallMap = buildToolCallMap(messages);
  const toolCallIndex = new Map<string, number>();
  const logRows: Row[] = callLogs.map((line): Row => {
    let node: string;
    if (line.event === "webhook.vars") {
      node = "(before greeting)";
    } else if (line.event.startsWith("tool.")) {
      const toolName = line.event.slice("tool.".length);
      const idx = toolCallIndex.get(toolName) ?? 0;
      toolCallIndex.set(toolName, idx + 1);
      const arr = toolCallMap.get(toolName) ?? [];
      const matched = arr.length > idx ? arr[idx] : undefined;
      const fromMatch = matched?.metadata?.flow_node_id;
      node = fromMatch ?? nodeFromTransitions(line.ts, transitions);
    } else {
      node = nodeFromTransitions(line.ts, transitions);
    }
    return {
      time: line.ts,
      source: "edge",
      node,
      description: edgeLineDescription(line),
    };
  });

  const messageRows: Row[] = messages.map((m): Row => ({
    time: m.sent_at,
    source: "telnyx",
    node: m.metadata?.flow_node_id ?? "-",
    description: messageDescription(m),
  }));

  const transitionRows: Row[] = transitions.map((t): Row => ({
    time: t.at,
    source: "telnyx",
    node: t.to,
    description: `node change: ${t.from} -> ${t.to} (${t.kind})`,
  }));

  const allRows = [...messageRows, ...transitionRows, ...logRows].sort(
    (a, b) => Date.parse(a.time) - Date.parse(b.time),
  );

  console.log(`Conversation ${conversation.id}`);
  console.log(`Call ${conversation.metadata.call_control_id}`);
  const callerLine = callLogs.find((l) => l.event === "webhook.vars");
  if (callerLine?.caller) {
    console.log(`Caller …${callerLine.caller}`);
  }
  const pathNodes = ["greeting", ...transitions.map((t) => t.to)];
  if (pathNodes.length === 1) {
    console.log("Path greeting");
  } else {
    console.log(`Path ${pathNodes.join(" -> ")}`);
  }
  if (calledTools.length === 0) {
    console.log("Tools none");
  } else {
    console.log(`Tools ${calledTools.join(", ")}`);
  }
  console.log();

  for (const row of allRows) {
    const t = formatSGT(row.time);
    const src = row.source.padEnd(6);
    const node = row.node.padEnd(18);
    console.log(`${t} ${src} ${node} ${row.description}`);
  }

  console.log();
  const telnyxCount = messageRows.length + transitionRows.length;
  const edgeCount = logRows.length;
  console.log(`${telnyxCount} Telnyx events, ${edgeCount} Edge log lines.`);
  if (edgeCount === 0) {
    console.log(
      "No Edge log lines for this call. Log history lags by up to a minute.",
    );
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(msg);
  process.exit(1);
});
