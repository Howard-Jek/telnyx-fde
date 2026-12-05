# Builder rules (for OpenCode)

You write code for this repo. `CLAUDE.md` is a handover note for a different tool. Do not read it or follow it.

- Do exactly what the prompt asks and nothing more. If the prompt asks a question, answer it and stop.
- Edit only the files the prompt names.
- The only shell commands you may run are `cd clinic-receptionist`, `npm run typecheck` and `npm install`. Every other shell command is blocked. Use your file tools to read and edit files.
- Write TypeScript. Add no dependencies unless the prompt names them.
- Never print or log secrets, keys or tokens. Never create or read `.env` files.
- Do not add `/health` routes.
- Keep code small and plain. Build no feature the prompt didn't ask for.
