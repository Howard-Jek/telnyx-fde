import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { log } from "./log";
import { dateForDay, spokenClock, spokenDate, spokenSlot } from "./spoken";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const CALLER_RE = /^\d+$/;
const KV_TRY_MS = 2000;

type Session = { caller: string; call_control_id: string };
type SessionResult =
  | Session
  | { reason: "no_token" | "bad_token" | "unknown_token" }
  | { reason: "kv_error"; detail: string };

async function kvReadOnce(env: Env, token: string): Promise<
  { ok: true; value: string | null } | { ok: false; label: string }
> {
  const kvRaw = env.CLINIC_KV.get(`session/${token}`);
  let caught: unknown;
  const kvSafe = kvRaw.catch((e) => {
    caught = e;
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<"__timeout__">((resolve) => {
    timer = setTimeout(() => resolve("__timeout__"), KV_TRY_MS);
  });
  const winner = await Promise.race([kvSafe, timeoutPromise]);
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (winner === "__timeout__") return { ok: false, label: "timeout" };
  if (caught !== undefined) return { ok: false, label: safeErrorLabel(caught, token) };
  return { ok: true, value: winner as string | null };
}

function parseSessionRaw(raw: string | null): SessionResult {
  if (!raw) return { reason: "unknown_token" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { reason: "unknown_token" };
  }
  if (!parsed || typeof parsed !== "object") return { reason: "unknown_token" };
  const obj = parsed as { caller?: unknown; call_control_id?: unknown };
  if (typeof obj.caller !== "string" || !CALLER_RE.test(obj.caller) || obj.caller.length === 0) {
    return { reason: "unknown_token" };
  }
  const call_control_id = typeof obj.call_control_id === "string" ? obj.call_control_id : "";
  return { caller: obj.caller, call_control_id };
}

async function readSession(req: Request, env: Env): Promise<SessionResult> {
  const header = req.headers.get("authorization");
  if (header === null) return { reason: "no_token" };
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return { reason: "bad_token" };
  const token = match[1];
  if (!TOKEN_RE.test(token)) return { reason: "bad_token" };

  const first = await kvReadOnce(env, token);
  if (first.ok) return parseSessionRaw(first.value);

  log({ route: "mcp", event: "mcp.kv_retry", reason: first.label });

  const second = await kvReadOnce(env, token);
  if (second.ok) return parseSessionRaw(second.value);

  return { reason: "kv_error", detail: second.label };
}

function joinOr(values: string[]): string {
  if (values.length <= 1) return values.join("");
  if (values.length === 2) return `${values[0]} or ${values[1]}`;
  return `${values.slice(0, -1).join(", ")} or ${values[values.length - 1]}`;
}

function isSunday(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\d{5,}/g, "#");
}

function safeErrorLabel(err: unknown, token: string): string {
  const base = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return base
    .split(token)
    .join("<token>")
    .replace(/[A-Za-z0-9_-]{43,}/g, "<token>")
    .replace(/\d{5,}/g, "#")
    .slice(0, 200);
}

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method !== "POST") {
    log({
      route: "mcp",
      event: "mcp.request",
      outcome: "denied",
      reason: "method_not_allowed",
    });
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json",
          Allow: "POST",
        },
      },
    );
  }

  const session = await readSession(req, env);
  if ("reason" in session) {
    if (session.reason === "kv_error") {
      log({
        route: "mcp",
        event: "mcp.request",
        outcome: "error",
        reason: "kv_error",
        detail: session.detail,
      });
      const body = await req.clone().json().catch(() => null) as { id?: unknown } | null;
      const id =
        body !== null && (typeof body.id === "string" || typeof body.id === "number")
          ? body.id
          : null;
      if (id !== null) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32603, message: "The booking system is busy. Please try again." },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Session check failed" },
          id: null,
        }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
          },
        },
      );
    }
    log({ route: "mcp", event: "mcp.request", outcome: "denied", reason: session.reason });
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      }),
      {
        status: 401,
        headers: {
          "Content-Type": "application/json",
          "WWW-Authenticate": "Bearer",
        },
      },
    );
  }

  const rpc = await req.clone().json().catch(() => null) as { method?: string } | null;
  const callerLast4 = session.caller.slice(-4);
  log({
    route: "mcp",
    event: "mcp.request",
    http_method: req.method,
    rpc_method: rpc?.method ?? null,
    call_control_id: session.call_control_id,
    caller: callerLast4,
    outcome: "ok",
  });

  const server = new McpServer({ name: "sunrise-clinic", version: "0.1.0" });
  const actor = env.CALENDAR.idFromName("sunrise");

  server.registerTool(
    "find_slots",
    {
      description:
        "List up to 3 free appointment times on one day. Pass day as today, tomorrow or a weekday name. Read only the spoken times to the caller, never the slot IDs.",
      inputSchema: {
        day: z.string().describe("today, tomorrow, or a weekday name such as monday"),
      },
    },
    async ({ day }) => {
      const started = Date.now();
      const date = dateForDay(day);
      if (!date) {
        const duration_ms = Date.now() - started;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.find_slots",
          caller: callerLast4,
          outcome: "declined",
          reason: "invalid_day",
          duration_ms,
        });
        return {
          content: [
            { type: "text", text: "I can only look up today, tomorrow or a day of the week in the next 7 days." },
          ],
        };
      }
      try {
        const slots = await actor.findSlots(date);
        const duration_ms = Date.now() - started;
        if (slots.length === 0) {
          const text = isSunday(date)
            ? "The clinic is closed on Sundays."
            : `There are no free times left on ${spokenDate(date)}.`;
          log({
            call_control_id: session.call_control_id,
            route: "mcp",
            event: "tool.find_slots",
            caller: callerLast4,
            outcome: "declined",
            reason: "none_free",
            duration_ms,
          });
          return { content: [{ type: "text", text }] };
        }
        const list = joinOr(slots.map(spokenClock));
        const pairs = slots.map((s) => `${spokenClock(s)} = ${s}`).join("; ");
        const text = `Free times on ${spokenDate(date)}: ${list}.\nSlot IDs for book_slot, not to be read out: ${pairs}.`;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.find_slots",
          caller: callerLast4,
          outcome: "ok",
          duration_ms,
        });
        return { content: [{ type: "text", text }] };
      } catch (err) {
        const duration_ms = Date.now() - started;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.find_slots",
          caller: callerLast4,
          outcome: "error",
          reason: errorMessage(err),
          duration_ms,
        });
        return {
          content: [{ type: "text", text: "The booking system isn't reachable right now." }],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "book_slot",
    {
      description:
        "Book a slot from find_slots, or move the caller's existing booking to it. Call only after the caller has clearly said yes to that time. patient_name is needed only when the caller has no booking yet.",
      inputSchema: {
        slot_id: z.string(),
        patient_name: z.string().nullish(),
      },
    },
    async ({ slot_id, patient_name }) => {
      const started = Date.now();
      try {
        const result = await actor.book(session.caller, patient_name ?? "", slot_id);
        const duration_ms = Date.now() - started;
        if (!result.ok) {
          const messages: Record<typeof result.reason, string> = {
            taken: "That time has just been taken. Find another time with find_slots.",
            invalid_slot: "That time can't be booked. Find another time with find_slots.",
            name_needed: "Ask for the patient's name, then call book_slot again with patient_name.",
          };
          log({
            call_control_id: session.call_control_id,
            route: "mcp",
            event: "tool.book_slot",
            caller: callerLast4,
            outcome: "declined",
            reason: result.reason,
            duration_ms,
          });
          return { content: [{ type: "text", text: messages[result.reason] }] };
        }
        const text = result.movedFrom
          ? `Done. The booking has moved from ${spokenSlot(result.movedFrom)} to ${spokenSlot(slot_id)}.`
          : `Done. Booked for ${spokenSlot(slot_id)}.`;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.book_slot",
          caller: callerLast4,
          outcome: "ok",
          duration_ms,
        });
        return { content: [{ type: "text", text }] };
      } catch (err) {
        const duration_ms = Date.now() - started;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.book_slot",
          caller: callerLast4,
          outcome: "error",
          reason: errorMessage(err),
          duration_ms,
        });
        return {
          content: [{ type: "text", text: "The booking system isn't reachable right now." }],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "cancel_booking",
    {
      description:
        "Cancel the caller's upcoming booking. Call only after the caller has clearly said yes to cancelling it.",
    },
    async () => {
      const started = Date.now();
      try {
        const result = await actor.cancel(session.caller);
        const duration_ms = Date.now() - started;
        if (!result.ok) {
          log({
            call_control_id: session.call_control_id,
            route: "mcp",
            event: "tool.cancel_booking",
            caller: callerLast4,
            outcome: "declined",
            reason: result.reason,
            duration_ms,
          });
          return {
            content: [{ type: "text", text: "There is no upcoming booking to cancel." }],
          };
        }
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.cancel_booking",
          caller: callerLast4,
          outcome: "ok",
          duration_ms,
        });
        return {
          content: [{ type: "text", text: `Cancelled the booking for ${spokenSlot(result.slotId)}.` }],
        };
      } catch (err) {
        const duration_ms = Date.now() - started;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.cancel_booking",
          caller: callerLast4,
          outcome: "error",
          reason: errorMessage(err),
          duration_ms,
        });
        return {
          content: [{ type: "text", text: "The booking system isn't reachable right now." }],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "request_callback",
    {
      description: "Ask clinic staff to call the caller back. Pass one short sentence on what it is about.",
      inputSchema: { reason: z.string() },
    },
    async ({ reason }) => {
      const started = Date.now();
      try {
        const result = await actor.requestCallback(session.caller, reason);
        const duration_ms = Date.now() - started;
        if (!result.ok) {
          log({
            call_control_id: session.call_control_id,
            route: "mcp",
            event: "tool.request_callback",
            caller: callerLast4,
            outcome: "declined",
            reason: result.reason,
            duration_ms,
          });
          return {
            content: [{ type: "text", text: "The callback request couldn't be saved." }],
          };
        }
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.request_callback",
          caller: callerLast4,
          outcome: "ok",
          duration_ms,
        });
        return {
          content: [
            { type: "text", text: "Saved. A staff member will call back during opening hours." },
          ],
        };
      } catch (err) {
        const duration_ms = Date.now() - started;
        log({
          call_control_id: session.call_control_id,
          route: "mcp",
          event: "tool.request_callback",
          caller: callerLast4,
          outcome: "error",
          reason: errorMessage(err),
          duration_ms,
        });
        return {
          content: [{ type: "text", text: "The booking system isn't reachable right now." }],
          isError: true,
        };
      }
    },
  );

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
