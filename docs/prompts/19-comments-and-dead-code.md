Edit only these six files, all under `clinic-receptionist/`: `src/mcp.ts`, `src/calendar.ts`, `src/webhook.ts`, `src/spoken.ts`, `scripts/double-book.ts`, `scripts/trace-call.ts`. Do not run the scripts.

## Why

People will read this code. Most files have no comments, and a reader can't tell why some lines exist. This prompt adds short comments and deletes one unused method. It must not change what the code does.

## Rules

- Add each comment below directly above the code line quoted for it, with the same indentation as that line.
- Use `//` comments only. If a comment is longer than 110 characters, split it over two or more `//` lines at a word boundary.
- Use the comment text word for word.
- Do not change, move, reorder or reformat any code line. The only code you remove is the `visit` method named below.

## `src/mcp.ts`

1. Above `const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;`
   A session token is 32 random bytes in base64url, which is 43 characters. The webhook makes it.
2. Above `const KV_TRY_MS = 2000;`
   Each session read from KV gets 2 seconds, and readSession tries twice. A slow read once left a caller with 15 seconds of silence.
3. Above `async function kvReadOnce(env: Env, token: string): Promise<`
   One KV read with a time limit. The catch is attached straight away, so a read that fails after the timer has won can't become an unhandled rejection.
4. Above `async function readSession(req: Request, env: Env): Promise<SessionResult> {`
   Find the caller for this request: take the bearer token, check its shape, then look it up in KV, with one retry.
5. Above `function safeErrorLabel(err: unknown, token: string): string {`
   KV puts the key in its error text, and the key holds the token. Mask the token and any long number before logging.
6. Above `const body = await req.clone().json().catch(() => null) as { id?: unknown } | null;`
   If the request has an id, answer 200 with a JSON-RPC error, so the assistant gets a reply it can act on. Otherwise answer 503.
7. Above `const server = new McpServer({ name: "sunrise-clinic", version: "0.1.0" });`
   A new server for each request, because the transport below keeps no state between requests.
8. Above `const actor = env.CALENDAR.idFromName("sunrise");`
   Every tool takes the caller from the session, never from the model's arguments, so the model can't act for another caller.

## `src/calendar.ts`

1. Above `const SG_OFFSET_MS = 8 * 60 * 60 * 1000;`
   Every time is worked out in Singapore time (UTC+8), whatever the server's clock says.
2. Above `function parseSlotId(`
   A slot ID is the slot's start in Singapore time, for example 2026-12-10T15:00+08:00. Rebuilding the date rejects impossible ones such as 31 February.
3. Above `function slotMinutesForDay(dow: number): number[] {`
   Slot start times as minutes from midnight. Mon to Fri: 9:00 to 12:30 and 2:00 to 5:30. Sat: mornings only. Sun: closed.
4. Above `function inWindow(ord: number, todayOrd: number): boolean {`
   Bookable days are today and the next 7.
5. Above `export class ClinicCalendar extends StatefulActor {`
   One instance of this actor holds every booking. The platform runs one call at a time per instance, so a method can read and then write without a lock.
6. Above `if (free.length === 3) break;`
   Offer at most three times, earliest first.
7. Above `let movedFrom: string | undefined;`
   A move: free the caller's old slot if it is still in the future, then take the new one.
8. Delete the whole `async visit(): Promise<number> { ... }` method from the class, and the blank line after it. Nothing calls it.

## `src/webhook.ts`

1. Above `async function verifySignature(req: Request, rawBody: string): Promise<{ reason: string; error?: string }> {`
   Telnyx signs "timestamp|body" with Ed25519. This rejects a missing header, a timestamp more than 5 minutes off, and a signature that doesn't verify.
2. Above `async function withDeadline<T>(p: Promise<T>, deadline: number, step: string): Promise<T> {`
   Wait for p, but fail with "timeout" once the shared deadline has passed. step names the call, for the log.
3. Above `async function resolveCaller(target: string): Promise<string | null> {`
   Work out who is calling. A phone number is used as it is. A web call has only a SIP address, so it is hashed into a stand-in number starting with 0, which no real number does. A withheld caller gets null.
4. Above `const timed = async <T>(stepName: string, p: Promise<T>): Promise<T> => {`
   Record how long a step took. If it fails, tag the error with the step's name, so the fallback log line can say which step it was.
5. Above `const [modeRaw, booking] = await Promise.all([`
   Three independent calls run together under one deadline: read the flag, look up the booking, save the session.
6. Above `const isTimeout = err instanceof Error && err.message === "timeout";`
   Any failure ends here: greet with safe defaults and send no token, so the assistant has no booking tools on this call.

## `src/spoken.ts`

1. As the first line of the file, above `const SG_OFFSET_MS = 8 * 60 * 60 * 1000;`
   Turns day words into dates, and dates and slot IDs into words Sunny can say.
2. Above `export function dateForDay(day: string): string | null {`
   "today", "tomorrow" or a weekday name becomes a YYYY-MM-DD date in Singapore time. A weekday name means the next such day after today. Anything else is null.
3. Above `export function spokenDate(date: string): string {`
   2026-12-10 becomes "Thursday the 10th".
4. Above `export function spokenClock(slotId: string): string {`
   2026-12-10T15:00+08:00 becomes "3 PM".
5. Above `export function spokenSlot(slotId: string): string {`
   2026-12-10T15:00+08:00 becomes "Thursday the 10th at 3 PM".

## `scripts/double-book.ts`

1. Above `async function cancelWithRetry(token: string): Promise<CallResult | null> {`
   A new session can take a few seconds to show up in KV. cancel_booking is used as a harmless probe: 401 means "not visible yet", so wait and try again.
2. Above `function classify(text: string): Class {`
   These two phrases are the exact replies book_slot gives in src/mcp.ts.

## `scripts/trace-call.ts`

1. Above `const TRANSITION_RE = /^(\S+)\s+(\S+)\s+->\s+(\S+)\s+\((\w+)/;`
   Matches a line such as: 2026-12-07T02:45:40Z greeting -> intent (expression, edge e_greeting_intent)
2. Above `const toolCallMap = buildToolCallMap(messages);`
   Our log lines don't carry the workflow node. The nth log line for a tool is paired with the nth assistant message that called that tool, and that message's node is used.

## Then

Run `cd clinic-receptionist` and `npm run typecheck` as two separate commands. Fix nothing else.
