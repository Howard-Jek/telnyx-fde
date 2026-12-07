Create `clinic-receptionist/src/callpage.ts` and edit `clinic-receptionist/src/index.ts`. Change no other file.

## Why

The account has no phone number, so reviewers can't dial Sunny. Telnyx's voice widget lets anyone call an assistant from a web page once the assistant allows unauthenticated web calls. That was turned on for this assistant on 7 Dec. This prompt adds one public page, `GET /call`, that holds the widget.

## 1. New file `src/callpage.ts`

Two module-level constants:

- `const ASSISTANT_ID = "assistant-c7eebabe-64d9-491f-a1dd-5e46cafeba83";`
- `const WIDGET_SRC = "https://unpkg.com/@telnyx/ai-agent-widget@0.37.0";` with a short comment above it: pinned to the version tested on 7 Dec.

One export: `export function handleCallPage(): Response`. It returns the page below with status 200 and exactly these headers:

- `content-type: text/html; charset=utf-8`
- `cache-control: no-store`
- `x-content-type-options: nosniff`
- `referrer-policy: no-referrer`

Build the page as one template literal. The only interpolations are `${ASSISTANT_ID}` and `${WIDGET_SRC}`. The page must contain no other backtick and no other `${`. The page has no inline script.

### The page

`<!DOCTYPE html>`, then `<html lang="en">`.

In `<head>`, in this order:

- `<meta charset="utf-8">`
- `<meta name="viewport" content="width=device-width, initial-scale=1">`
- `<meta name="robots" content="noindex, nofollow">`
- `<title>Call Sunny, the Sunrise Family Clinic receptionist (demo)</title>`
- `<link rel="preconnect" href="https://fonts.googleapis.com">`
- `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`
- `<link href="https://fonts.googleapis.com/css2?family=Literata:opsz,wght@7..72,400;7..72,600&display=swap" rel="stylesheet">`
- one `<style>` block, described under "The styles"

In `<body>`, one `<main>` with these children, in this order. Use the text word for word. Type the quotation marks as the curly characters shown, and type the apostrophes as plain `'`.

1. `<p class="eyebrow">Sunrise Family Clinic, a demo</p>`
2. `<h1>Call Sunny</h1>`
3. `<p class="lede">Sunny is an AI phone receptionist for a made-up Singapore GP clinic. This page calls her from your browser. No phone number is needed.</p>`
4. `<p>Press <strong>Let's chat</strong> in the bottom right corner, then allow the microphone.</p>`
5. `<section class="plate">` holding `<h2>Things to try</h2>` and a `<ul>` with these four items:
   - `“Do you have anything free tomorrow morning?” Then pick a time and give a name.`
   - `“Can you move my appointment to Thursday?”`
   - `“What time do you close on Saturday?”`
   - `“Can someone call me back?”`
6. `<section>` holding `<h2>Good to know</h2>` and a `<ul>` with these four items:
   - `The clinic is made up, so nothing you book is real.`
   - `Sunny is an AI, and calls may be recorded.`
   - `Each call from this page counts as a new caller, so Sunny won't remember you on a second call.`
   - `A call ends after 30 seconds of silence.`
7. `<p class="note">Built on a Telnyx AI Assistant, Edge Compute, KV and a Stateful Actor, for the Telnyx Forward Deployed Engineer challenge.</p>`

After `</main>`, still inside `<body>`:

- `<telnyx-ai-agent agent-id="${ASSISTANT_ID}"></telnyx-ai-agent>`
- `<script async src="${WIDGET_SRC}"></script>`

### The styles

Write plain CSS, with these rules and values and nothing extra.

- `:root`: `color-scheme: light dark;` and these custom properties:
  - `--bg: light-dark(#ffffff, #0f1217);`
  - `--ink: light-dark(#10131a, #e8e9ec);`
  - `--muted: light-dark(#545862, #a3a7b0);`
  - `--line: light-dark(#e3e4e8, #262a33);`
  - `--plate: light-dark(#fafafb, #151922);`
  - `--accent: light-dark(#3c3489, #cecbf6);`
  - `--sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;`
  - `--serif: "Literata", Georgia, serif;`
- `*`: `box-sizing: border-box; min-width: 0;`
- `body`: `margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.6 var(--serif); overflow-x: clip;`
- `main`: `max-width: 640px; margin: 0 auto; padding: clamp(32px, 6vw, 72px) max(5vw, 20px) 140px;` The 140px at the bottom keeps the text clear of the widget's button, which is fixed to the bottom right corner.
- `.eyebrow`: `font: 600 14px/1.4 var(--sans); color: var(--accent); margin: 0 0 12px;`
- `h1`: `font-size: clamp(34px, 6vw, 48px); line-height: 1.08; font-weight: 600; margin: 0 0 16px;`
- `h2`: `font-size: 22px; line-height: 1.2; font-weight: 600; margin: 0 0 8px;`
- `p`: `margin: 0 0 12px;`
- `.lede`: `font-size: 19px;`
- `section`: `margin: 28px 0;`
- `.plate`: `border: 1px solid var(--line); border-radius: 12px; background: var(--plate); padding: 18px 20px;`
- `ul`: `margin: 0; padding-left: 20px;`
- `li`: `margin: 6px 0;`
- `.note`: `font: 14px/1.5 var(--sans); color: var(--muted); margin: 28px 0 0;`

## 2. `src/index.ts`

- Import `handleCallPage` from `./callpage`.
- Inside the `try`, after the `/mcp` check and before the 404, add: if `pathname === "/call"` and `req.method === "GET"`, call `log({ route: "call", event: "call.page", outcome: "ok" })` and return `handleCallPage()`.
- Change nothing else in `index.ts`.

Then run `npm run typecheck` inside `clinic-receptionist/` (run `cd clinic-receptionist` and `npm run typecheck` as two separate commands) and fix any type error in the two files.
