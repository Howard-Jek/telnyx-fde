Edit only `clinic-receptionist/scripts/trace-call.ts`. Make this one change and nothing else. Do not run the script.

## Why

A test run printed `node change: greeting -> intent (expression,)`. The transition's `kind` must be only the first word inside the brackets, without the comma that follows it.

## The change

Replace the `TRANSITION_RE` line with:

`const TRANSITION_RE = /^(\S+)\s+(\S+)\s+->\s+(\S+)\s+\((\w+)/;`
