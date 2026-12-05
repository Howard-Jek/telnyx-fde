import { log } from "./log";

const TIME_LIMIT_MS = 2500;

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const buf = new ArrayBuffer(s.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < s.length; i++) view[i] = s.charCodeAt(i);
  return view;
}

async function verifySignature(req: Request, rawBody: string): Promise<{ reason: string; error?: string }> {
  const pubB64 = process.env.TELNYX_PUBLIC_KEY;
  if (!pubB64) return { reason: "no_public_key" };
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = b64ToBytes(pubB64);
  } catch {
    return { reason: "no_public_key" };
  }
  if (keyBytes.length !== 32) return { reason: "no_public_key" };

  const sigHeader = req.headers.get("telnyx-signature-ed25519");
  const tsHeader = req.headers.get("telnyx-timestamp");
  if (!sigHeader || !tsHeader) return { reason: "missing_headers" };

  const ts = Number(tsHeader);
  if (!Number.isInteger(ts)) return { reason: "stale_timestamp" };
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > 300) return { reason: "stale_timestamp" };

  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = b64ToBytes(sigHeader);
  } catch {
    return { reason: "bad_signature" };
  }

  const messageBytes = new TextEncoder().encode(`${ts}|${rawBody}`);

  try {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("Ed25519", key, sigBytes, messageBytes);
    if (!ok) return { reason: "bad_signature" };
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { reason: "crypto_error", error: detail.slice(0, 200) };
  }

  return { reason: "ok" };
}

async function withDeadline<T>(p: Promise<T>, deadline: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error("timeout") as Error & { step: string };
      err.step = step;
      reject(err);
    }, Math.max(0, deadline - Date.now()));
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function handleWebhook(req: Request, env: Env): Promise<Response> {
  const started = Date.now();
  const deadline = started + TIME_LIMIT_MS;
  const rawBody = await req.text();

  const step_ms: Record<string, number> = {};
  let step = "";

  const verifyStart = Date.now();
  const { reason, error } = await verifySignature(req, rawBody);
  step_ms.verify = Date.now() - verifyStart;
  if (reason !== "ok") {
    const duration_ms = Date.now() - started;
    log({ route: "webhook", event: "webhook.vars", outcome: "denied", reason, duration_ms, ...(error ? { error } : {}) });
    return Response.json({ error: "invalid signature" }, { status: 403 });
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  const payload = parsed?.data?.payload ?? {};
  const callerRaw: string = String(payload.telnyx_end_user_target ?? "");
  const call_control_id: string = String(payload.call_control_id ?? "");
  const caller = callerRaw.replace(/\D/g, "");
  const caller_last4 = caller.slice(-4);

  try {
    const kvStart = Date.now();
    step = "kv";
    const modeRaw = await withDeadline(env.CLINIC_KV.get("clinic_mode"), deadline, "kv");
    step_ms.kv = Date.now() - kvStart;
    const clinic_mode = modeRaw === "after_hours" ? "after_hours" : "open";

    const actorStart = Date.now();
    step = "actor";
    const visits = await withDeadline(env.CALENDAR.idFromName("sunrise").visit(), deadline, "actor");
    step_ms.actor = Date.now() - actorStart;

    const duration_ms = Date.now() - started;
    log({
      call_control_id,
      route: "webhook",
      event: "webhook.vars",
      caller: caller_last4,
      outcome: "ok",
      duration_ms,
      step_ms,
    });
    return Response.json({
      dynamic_variables: {
        caller_name: `caller number ${visits}`,
        clinic_mode,
      },
    });
  } catch (err) {
    const duration_ms = Date.now() - started;
    const isTimeout = err instanceof Error && err.message === "timeout";
    log({
      call_control_id,
      route: "webhook",
      event: "webhook.vars",
      caller: caller_last4,
      outcome: "fallback",
      reason: isTimeout ? "timeout" : err instanceof Error ? err.message : String(err),
      step,
      step_ms,
      duration_ms,
    });
    return Response.json({
      dynamic_variables: {
        caller_name: "there",
        clinic_mode: "open",
      },
    });
  }
}
