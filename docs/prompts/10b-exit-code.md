Edit only `clinic-receptionist/scripts/double-book.ts`. Make this one change and nothing else.

In `main`, the early `return` statements inside the `try` block skip the line `process.exitCode = exitCode;` that comes after the `finally` block, so a setup failure exits with code 0 instead of 2. Move `process.exitCode = exitCode;` into the `finally` block, after `await cleanup(...)`, and delete the copy after the block.

Then run `npm run typecheck` inside `clinic-receptionist/`.
