Edit only `clinic-receptionist/src/webhook.ts`. No new files and no new dependencies.

## Why

The booking tools on `/mcp` only answer a caller who brings a session token, and today the webhook makes none. So on a real call the assistant can talk but can't book. This prompt makes the webhook:

1. work out who is calling,
2. look up their booking in the `ClinicCalendar` actor, so the greeting can use their name,
3. make a one-hour session token, save it in KV, and hand it to Telnyx encrypted.

Telnyx then sends that token as `Authorization: Bearer <token>` on every MCP request for the rest of the call. The AI never sees or passes a phone number.

## 1. Who is calling

Read `payload.telnyx_end_user_target` as a trimmed string, `target`. Work out `caller`, a string of digits, like this:

- If `target` matches `/^\+?\d{1,15}$/` (a phone number), `caller` is `target` without the `+`.
- Otherwise, if `target` contains `@` (a SIP address, which is what the portal's web test call sends), `caller` is `"0"` followed by the first 10 digits of the SHA-256 hex of `target`, with the hex letters dropped. Use `crypto.subtle.digest("SHA-256", ...)` on the UTF-8 bytes of `target`.
- Otherwise (empty, `anonymous`, a withheld number, anything else), there is no caller. Do not invent one.

`caller_last4` stays the last 4 characters of `caller` (empty when there is no caller).

## 2. The steps after the signature check

Keep the signature check, the 403 path and its `denied` log line exactly as they are. Keep `TIME_LIMIT_MS = 2500`, the `deadline` and the `withDeadline` helper.

**When there is a caller:**

1. **Make the token.** 32 random bytes from `crypto.getRandomValues`, encoded base64url without padding (43 characters).
2. **Encrypt it (step `"encrypt"`).** Read the key from `process.env.MCP_ENC_KEY`. It is 32 bytes, base64url-encoded, and may or may not end with `=` padding. If it is missing or doesn't decode to exactly 32 bytes, this step fails. Otherwise:
   - import it with `crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"])`
   - make a 12-byte random nonce with `crypto.getRandomValues`
   - encrypt the token's UTF-8 bytes with `crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, bytes)`. Pass no `additionalData` and keep the default 128-bit tag. The result is the ciphertext with the tag already appended.
   - `mcp_token` is base64url, without padding, of the nonce followed by that result.
3. **Run the three network calls at the same time**, with `Promise.all`. They don't depend on each other, so the caller waits for the slowest one, not the sum. Each one goes through `withDeadline` with the shared `deadline` and its own step name:
   - step `"kv"`: `env.CLINIC_KV.get("clinic_mode")`
   - step `"actor"`: `env.CALENDAR.idFromName("sunrise").getBooking(caller)`. It returns `{ slotId, name }` or `null`.
   - step `"session"`: `env.CLINIC_KV.put("session/" + token, JSON.stringify({ caller, call_control_id }), { expirationTtl: 3600 })`
4. Record each step's time in `step_ms` under its name when it finishes without error, as now. `step_ms.encrypt` is the encryption time.
5. Remove the `visit()` call. Nothing in the webhook uses it any more.

**When there is no caller:** skip the token, the encryption, the actor and the session. Run only the `"kv"` step.

## 3. The response

On success, return status 200 with:

```json
{
  "dynamic_variables": {
    "caller_name": "<booking name, or there>",
    "has_booking": "<yes or no>",
    "booking_time": "<spokenSlot(slotId), or empty string>",
    "clinic_mode": "<open or after_hours>"
  },
  "encrypted_dynamic_variables": { "mcp_token": "<mcp_token>" }
}
```

- `clinic_mode` is `after_hours` only when KV holds exactly `after_hours`. Otherwise it is `open`, as now.
- Import `spokenSlot` from `./spoken`.
- With no caller, return the same `dynamic_variables` with `caller_name` `there`, `has_booking` `no` and `booking_time` empty, plus the real `clinic_mode`. Leave out `encrypted_dynamic_variables`.

If any step fails or misses the deadline, keep the existing `catch`. Return status 200 with `dynamic_variables` set to the defaults, `caller_name` `there`, `has_booking` `no`, `booking_time` empty and `clinic_mode` `open`, and leave out `encrypted_dynamic_variables`.

## 4. The log lines

- `ok` line: keep the existing fields and add `token`, `true` when a token was returned and `false` otherwise. With no caller, also add `reason: "no_caller"`.
- `fallback` line: keep the existing fields.
  - `step` is the step that failed or ran out of time. The timeout error from `withDeadline` already carries its step name. For an error that isn't a timeout, tag it with its step too, so that `step` is right even though the calls run together.
  - `reason`:
    - `"timeout"` for a timeout
    - the error message for a `kv` or `actor` error, as now
    - the fixed text `"failed"` for an `encrypt` or `session` error. Never use the error's message for these two. The KV runtime puts the key in its error text, and here the key contains the token.

Never log or return the token, `mcp_token`, the encryption key, the request body or headers, or the full caller number.

Then run `npm run typecheck` inside `clinic-receptionist/` and fix any type errors in `webhook.ts` only.
