import { log } from "./log";
import { spokenSlot } from "./spoken";

// A fallback fires no token, so the call gets no booking tools. Telnyx webhook timeout is 8 s, so 4 s stays safe.
const TIME_LIMIT_MS = 4000;

const TELNYX_SIP_DOMAINS = new Set(["sip.telnyx.com", "sip.telnyx.com.au", "sip.telnyx.eu", "sip.telnyx.ca", "sip.telnyx.me", "sip.telnyx.asia"]);

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const buf = new ArrayBuffer(s.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < s.length; i++) view[i] = s.charCodeAt(i);
  return view;
}

function b64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  let t = s.replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4) t += "=";
  return b64ToBytes(t);
}

function b64UrlEncode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Telnyx signs "timestamp|body" with Ed25519. This rejects a missing header, a timestamp more than 5 minutes
// off, and a signature that doesn't verify.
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

// Wait for p, but fail with "timeout" once the shared deadline has passed. step names the call, for the log.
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

// Work out who is calling. A phone number is used as it is. A web call has only a SIP address, so it is
// hashed into a stand-in number starting with 0, which no real number does. A withheld caller gets null.
async function resolveCaller(target: string): Promise<string | null> {
  if (/^\+?\d{1,15}$/.test(target)) {
    return target.replace(/^\+/, "");
  }
  if (target.includes("@")) {
    const userPart = target.split("@")[0].replace(/^(?:sips?|sip):/i, "").toLowerCase();
    if (
      userPart === "" ||
      userPart === "anonymous" ||
      userPart === "unknown" ||
      userPart === "restricted" ||
      userPart === "private" ||
      userPart === "unavailable"
    ) {
      return null;
    }
    // Portal web dialer sends the same user on more than one Telnyx regional domain, so every Telnyx SIP domain counts as sip.telnyx.com.
    const at = target.lastIndexOf("@");
    const domain = target.slice(at + 1).toLowerCase();
    const hashInput = TELNYX_SIP_DOMAINS.has(domain) ? target.slice(0, at + 1) + "sip.telnyx.com" : target;
    const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashInput));
    const bytes = new Uint8Array(hashBuf);
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    const digits = hex.replace(/[a-f]/g, "").slice(0, 10);
    return "0" + digits;
  }
  return null;
}

export async function handleWebhook(req: Request, env: Env): Promise<Response> {
  const started = Date.now();
  const deadline = started + TIME_LIMIT_MS;
  const rawBody = await req.text();

  const step_ms: Record<string, number> = {};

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
  const call_control_id: string = String(payload.call_control_id ?? "");
  const target: string = String(payload.telnyx_end_user_target ?? "").trim();
  const caller = await resolveCaller(target);
  const caller_last4 = caller ? caller.slice(-4) : "";

  // Record how long a step took. If it fails, tag the error with the step's name, so the fallback log line
  // can say which step it was.
  const timed = async <T>(stepName: string, p: Promise<T>): Promise<T> => {
    const s = Date.now();
    try {
      const r = await p;
      step_ms[stepName] = Date.now() - s;
      return r;
    } catch (err) {
      if (err instanceof Error && err.message !== "timeout") {
        (err as Error & { step: string }).step = stepName;
      }
      throw err;
    }
  };

  try {
    if (caller) {
      const tokenBytes = new Uint8Array(32);
      crypto.getRandomValues(tokenBytes);
      const token = b64UrlEncode(tokenBytes);

      const mcp_token = await timed("encrypt", (async () => {
        const encKeyB64 = process.env.MCP_ENC_KEY;
        if (!encKeyB64) throw new Error("missing key");
        let keyBytes: Uint8Array<ArrayBuffer>;
        try {
          keyBytes = b64UrlToBytes(encKeyB64);
        } catch {
          throw new Error("bad key");
        }
        if (keyBytes.length !== 32) throw new Error("bad key length");
        const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);
        const nonce = new Uint8Array(12);
        crypto.getRandomValues(nonce);
        const tokenUtf8 = new TextEncoder().encode(token);
        const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, cryptoKey, tokenUtf8);
        const ct = new Uint8Array(ctBuf);
        const combined = new Uint8Array(nonce.length + ct.length);
        combined.set(nonce, 0);
        combined.set(ct, nonce.length);
        return b64UrlEncode(combined);
      })());

      // Three independent calls run together under one deadline: read the flag, look up the booking, save the
      // session.
      const [modeRaw, booking] = await Promise.all([
        timed("kv", withDeadline(env.CLINIC_KV.get("clinic_mode"), deadline, "kv")),
        timed("actor", withDeadline((async () => env.CALENDAR.idFromName("sunrise").getBooking(caller))(), deadline, "actor")),
        timed("session", withDeadline(
          env.CLINIC_KV.put(
            "session/" + token,
            JSON.stringify({ caller, call_control_id }),
            { expirationTtl: 3600 },
          ),
          deadline,
          "session",
        )),
      ]);
      const clinic_mode = modeRaw === "after_hours" ? "after_hours" : "open";

      const duration_ms = Date.now() - started;
      log({
        call_control_id,
        route: "webhook",
        event: "webhook.vars",
        caller: caller_last4,
        outcome: "ok",
        verified: payload.telnyx_end_user_target_verified === true,
        duration_ms,
        step_ms,
        token: true,
      });

      if (booking) {
        return Response.json({
          dynamic_variables: {
            caller_name: booking.name,
            has_booking: "yes",
            booking_time: spokenSlot(booking.slotId),
            clinic_mode,
          },
          encrypted_dynamic_variables: { mcp_token },
        });
      }
      return Response.json({
        dynamic_variables: {
          caller_name: "there",
          has_booking: "no",
          booking_time: "",
          clinic_mode,
        },
        encrypted_dynamic_variables: { mcp_token },
      });
    } else {
      const modeRaw = await timed("kv", withDeadline(env.CLINIC_KV.get("clinic_mode"), deadline, "kv"));
      const clinic_mode = modeRaw === "after_hours" ? "after_hours" : "open";

      const duration_ms = Date.now() - started;
      log({
        call_control_id,
        route: "webhook",
        event: "webhook.vars",
        caller: caller_last4,
        outcome: "ok",
        verified: payload.telnyx_end_user_target_verified === true,
        duration_ms,
        step_ms,
        token: false,
        reason: "no_caller",
      });

      return Response.json({
        dynamic_variables: {
          caller_name: "there",
          has_booking: "unknown",
          booking_time: "",
          clinic_mode,
        },
      });
    }
  } catch (err) {
    const duration_ms = Date.now() - started;
    // Any failure ends here: greet with safe defaults and send no token, so the assistant has no booking
    // tools on this call.
    const isTimeout = err instanceof Error && err.message === "timeout";
    const errStep = (err && typeof err === "object" && "step" in err)
      ? (err as { step?: unknown }).step
      : undefined;
    const stepName = typeof errStep === "string" ? errStep : "";
    let reason: string;
    if (isTimeout) {
      reason = "timeout";
    } else if (stepName === "encrypt" || stepName === "session") {
      reason = "failed";
    } else {
      reason = (err instanceof Error ? err.message : String(err)).replace(/\d{5,}/g, "#");
    }
    log({
      call_control_id,
      route: "webhook",
      event: "webhook.vars",
      caller: caller_last4,
      outcome: "fallback",
      verified: payload.telnyx_end_user_target_verified === true,
      reason,
      step: stepName,
      step_ms,
      duration_ms,
    });
    return Response.json({
      dynamic_variables: {
        caller_name: "there",
        has_booking: "unknown",
        booking_time: "",
        clinic_mode: "open",
      },
    });
  }
}
