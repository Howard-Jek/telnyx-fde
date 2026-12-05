#!/bin/zsh
# Run one saved prompt through OpenCode on a Telnyx model.
# Usage: docs/prompts/run.sh <model> <prompt-file>
# Example: docs/prompts/run.sh MiniMaxAI/MiniMax-M3-MXFP8 docs/prompts/01-actor-and-manifest.md
#
# Run from the repo root. OPENCODE_DISABLE_CLAUDE_CODE_PROMPT stops OpenCode
# from loading any CLAUDE.md, so the model only sees AGENTS.md and the prompt.
set -e
export PATH="$HOME/.opencode/bin:$PATH"
export OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1
opencode run --model "telnyx/$1" "$(cat "$2")" </dev/null
