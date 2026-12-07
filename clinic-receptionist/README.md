# clinic-receptionist

The Telnyx Edge Compute function behind Sunny. One function serves `/webhook`, `/mcp` and `/call`, and holds the `ClinicCalendar` Stateful Actor. It started from the `telnyx-edge new-func --actor` scaffold.

Everything is documented in the [root README](../README.md): the architecture, what each file does ("Repo layout"), and how to ship it ("Rebuild it").

| Command, run from this folder | What it does |
| --- | --- |
| `npm install` | Installs the dependencies |
| `npm run typecheck` | Type-checks with `tsc --noEmit` |
| `telnyx-edge ship --yes` | Bundles and deploys the function |
| `node scripts/double-book.ts tomorrow` | The live double-booking test (needs Node 26 and a logged-in `telnyx-edge`) |
| `node scripts/trace-call.ts` | The most recent call as one timeline (needs Node 26, a logged-in `telnyx-edge` and `TELNYX_API_KEY`) |
