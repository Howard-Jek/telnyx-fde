import { execFile as execFileCb } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

const MCP_URL = "https://clinic-receptionist-2a675989-3.telnyxcompute.com/mcp";
const KV_NAMESPACE = "f85e2582-885b-4988-bc89-495c27689308";
const CLI = "telnyx-edge";

const CALLER_A = "6500000001";
const CALLER_B = "6500000002";
const NAME_A = "Test Patient A";
const NAME_B = "Test Patient B";

type CallResult = {
  status: number;
  text: string;
  startMs: number;
  endMs: number;
};

type Class = "booked" | "taken" | "other";

async function callTool(
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<CallResult> {
  const startMs = performance.now();
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
      "Authorization": `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const bodyText = await res.text();
  const endMs = performance.now();
  let text = "";
  try {
    const parsed = JSON.parse(bodyText) as {
      result?: { content?: Array<{ text?: unknown }> };
    };
    const content = parsed?.result?.content;
    if (Array.isArray(content) && content.length > 0) {
      const first = content[0];
      if (first && typeof first.text === "string") {
        text = first.text;
      }
    }
  } catch {
    text = "";
  }
  return { status: res.status, text, startMs, endMs };
}

async function saveSession(
  token: string,
  caller: string,
  callControlId: string,
): Promise<boolean> {
  const json = JSON.stringify({ caller, call_control_id: callControlId });
  try {
    await execFile(CLI, [
      "storage",
      "kv",
      "key",
      "put",
      KV_NAMESPACE,
      `session/${token}`,
      json,
      "--ttl",
      "10m",
    ]);
    return true;
  } catch (err) {
    const code = String((err as { code?: number | string }).code ?? "?");
    console.log(`Could not save a test session (exit code ${code}).`);
    return false;
  }
}

// A new session can take a few seconds to show up in KV. cancel_booking is used as a harmless probe: 401
// means "not visible yet", so wait and try again.
async function cancelWithRetry(token: string): Promise<CallResult | null> {
  for (let i = 0; i < 10; i++) {
    const r = await callTool(token, "cancel_booking", {});
    if (r.status !== 401) return r;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return null;
}

// These two phrases are the exact replies book_slot gives in src/mcp.ts.
function classify(text: string): Class {
  if (text.startsWith("Done.")) return "booked";
  if (text.includes("just been taken")) return "taken";
  return "other";
}

async function cleanup(
  tokenA: string,
  tokenB: string,
  savedA: boolean,
  savedB: boolean,
): Promise<void> {
  if (savedA) {
    await callTool(tokenA, "cancel_booking", {}).catch(() => {});
  }
  if (savedB) {
    await callTool(tokenB, "cancel_booking", {}).catch(() => {});
  }
  let deleteFailed = false;
  if (savedA) {
    try {
      await execFile(CLI, [
        "storage",
        "kv",
        "key",
        "delete",
        KV_NAMESPACE,
        `session/${tokenA}`,
        "--yes",
      ]);
    } catch {
      deleteFailed = true;
    }
  }
  if (savedB) {
    try {
      await execFile(CLI, [
        "storage",
        "kv",
        "key",
        "delete",
        KV_NAMESPACE,
        `session/${tokenB}`,
        "--yes",
      ]);
    } catch {
      deleteFailed = true;
    }
  }
  if (deleteFailed) {
    console.log(
      "Cleanup: a test session could not be deleted. It expires in 10 minutes.",
    );
  } else if (savedA || savedB) {
    console.log("Cleaned up: test bookings cancelled, test sessions deleted.");
  }
}

async function main(): Promise<void> {
  const day = process.argv[2] ?? "tomorrow";
  const runId = Date.now().toString(36);
  const tokenA = randomBytes(32).toString("base64url");
  const tokenB = randomBytes(32).toString("base64url");

  let exitCode = 0;
  let savedA = false;
  let savedB = false;

  try {
    savedA = await saveSession(
      tokenA,
      CALLER_A,
      `double-book-${runId}-a`,
    );
    if (!savedA) {
      exitCode = 2;
      return;
    }
    savedB = await saveSession(
      tokenB,
      CALLER_B,
      `double-book-${runId}-b`,
    );
    if (!savedB) {
      exitCode = 2;
      return;
    }

    const warmupResults = await Promise.all([
      cancelWithRetry(tokenA),
      cancelWithRetry(tokenB),
    ]);
    const warmupA = warmupResults[0];
    const warmupB = warmupResults[1];
    if (warmupA === null || warmupB === null) {
      console.log("Test session not visible to /mcp after 20 s.");
      exitCode = 2;
      return;
    }
    if (warmupA.status !== 200 || warmupB.status !== 200) {
      console.log(
        `cancel_booking returned ${warmupA.status}/${warmupB.status}`,
      );
      exitCode = 2;
      return;
    }

    const findResult = await callTool(tokenA, "find_slots", { day });
    const match = findResult.text.match(
      /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+08:00/,
    );
    if (!match) {
      console.log(findResult.text);
      console.log(
        "Try another day, for example: node scripts/double-book.ts monday",
      );
      exitCode = 2;
      return;
    }
    const slotId = match[0];
    console.log(`Slot: ${slotId}`);

    const aPromise = callTool(tokenA, "book_slot", {
      slot_id: slotId,
      patient_name: NAME_A,
    });
    const bPromise = callTool(tokenB, "book_slot", {
      slot_id: slotId,
      patient_name: NAME_B,
    });
    const [aResult, bResult] = await Promise.all([aPromise, bPromise]);

    const aClass = classify(aResult.text);
    const bClass = classify(bResult.text);

    const baseMs = Math.min(aResult.startMs, bResult.startMs);
    const aSent = Math.round(aResult.startMs - baseMs);
    const aAnswered = Math.round(aResult.endMs - baseMs);
    const bSent = Math.round(bResult.startMs - baseMs);
    const bAnswered = Math.round(bResult.endMs - baseMs);

    const pad = (s: string): string => s.padEnd(6);
    console.log(
      `Caller A (…0001): ${pad(aClass)} sent +${aSent} ms, answered +${aAnswered} ms  "${aResult.text}"`,
    );
    console.log(
      `Caller B (…0002): ${pad(bClass)} sent +${bSent} ms, answered +${bAnswered} ms  "${bResult.text}"`,
    );

    const laterStart = Math.max(aResult.startMs, bResult.startMs);
    const earlierEnd = Math.min(aResult.endMs, bResult.endMs);
    const inFlightTogether = laterStart < earlierEnd;
    console.log(
      `In flight together: ${inFlightTogether ? "yes (both sent before either was answered)" : "no"}`,
    );

    const bookedCount = [aClass, bClass].filter((c) => c === "booked").length;
    const takenCount = [aClass, bClass].filter((c) => c === "taken").length;
    const pass =
      bookedCount === 1 && takenCount === 1 && inFlightTogether;

    if (pass) {
      console.log(`Result: PASS, one booking and one clean "taken"`);
    } else {
      let msg = `Result: FAIL (booked=${bookedCount}, taken=${takenCount})`;
      if (!inFlightTogether) {
        msg += " Not a real race: run it again.";
      }
      console.log(msg);
      exitCode = 1;
    }

    console.log(
      `Logs: telnyx-edge logs clinic-receptionist --since 5m | grep double-book-${runId}`,
    );
  } finally {
    await cleanup(tokenA, tokenB, savedA, savedB);
    process.exitCode = exitCode;
  }
}

main().catch((err: unknown) => {
  console.log(err);
  process.exitCode = 1;
});
