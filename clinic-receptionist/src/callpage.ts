const ASSISTANT_ID = "assistant-c7eebabe-64d9-491f-a1dd-5e46cafeba83";
// pinned to the version tested on 7 Dec
const WIDGET_SRC = "https://unpkg.com/@telnyx/ai-agent-widget@0.37.0";

export function handleCallPage(): Response {
  const body = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Call Sunny, the Sunrise Family Clinic receptionist (demo)</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Literata:opsz,wght@7..72,400;7..72,600&display=swap" rel="stylesheet">
<style>
:root {
  color-scheme: light dark;
  --bg: light-dark(#ffffff, #0f1217);
  --ink: light-dark(#10131a, #e8e9ec);
  --muted: light-dark(#545862, #a3a7b0);
  --line: light-dark(#e3e4e8, #262a33);
  --plate: light-dark(#fafafb, #151922);
  --accent: light-dark(#3c3489, #cecbf6);
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --serif: "Literata", Georgia, serif;
}
* { box-sizing: border-box; min-width: 0; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.6 var(--serif); overflow-x: clip; }
main { max-width: 640px; margin: 0 auto; padding: clamp(32px, 6vw, 72px) max(5vw, 20px) 140px; }
.eyebrow { font: 600 14px/1.4 var(--sans); color: var(--accent); margin: 0 0 12px; }
h1 { font-size: clamp(34px, 6vw, 48px); line-height: 1.08; font-weight: 600; margin: 0 0 16px; }
h2 { font-size: 22px; line-height: 1.2; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 0 12px; }
.lede { font-size: 19px; }
section { margin: 28px 0; }
.plate { border: 1px solid var(--line); border-radius: 12px; background: var(--plate); padding: 18px 20px; }
ul { margin: 0; padding-left: 20px; }
li { margin: 6px 0; }
.note { font: 14px/1.5 var(--sans); color: var(--muted); margin: 28px 0 0; }
</style>
</head>
<body>
<main>
<p class="eyebrow">Sunrise Family Clinic, a demo</p>
<h1>Call Sunny</h1>
<p class="lede">Sunny is an AI phone receptionist for a made-up Singapore GP clinic. This page calls her from your browser. No phone number is needed.</p>
<p>Press <strong>Let's chat</strong> in the bottom right corner, then allow the microphone.</p>
<section class="plate">
<h2>Things to try</h2>
<ul>
<li>“Do you have anything free tomorrow morning?” Then pick a time and give a name.</li>
<li>“Can you move my appointment to Thursday?”</li>
<li>“What time do you close on Saturday?”</li>
<li>“Can someone call me back?”</li>
</ul>
</section>
<section>
<h2>Good to know</h2>
<ul>
<li>The clinic is made up, so nothing you book is real.</li>
<li>Sunny is an AI, and calls may be recorded.</li>
<li>Each call from this page counts as a new caller, so Sunny won't remember you on a second call.</li>
<li>A call ends after 30 seconds of silence.</li>
</ul>
</section>
<p class="note">Built on a Telnyx AI Assistant, Edge Compute, KV and a Stateful Actor, for the Telnyx Forward Deployed Engineer challenge.</p>
</main>
<telnyx-ai-agent agent-id="${ASSISTANT_ID}"></telnyx-ai-agent>
<script async src="${WIDGET_SRC}"></script>
</body>
</html>`;
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
