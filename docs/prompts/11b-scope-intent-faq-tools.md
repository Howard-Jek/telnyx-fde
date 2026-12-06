Edit only `assistant/workflow.json`. Make these changes and nothing else, keeping 2-space indentation.

1. In the node with `"id": "intent"` and the node with `"id": "faq"`, set `"tools_mode": "replace"` and `"shared_tool_ids": ["tool-c197145f-507c-4aae-81af-e27119417232"]`. That ID is the assistant's shared Hang Up tool, so these two nodes keep only Hang Up.
2. Set the top-level `"version_name"` to `"Intent and FAQ keep only Hang Up (prompt 11b)"`.

Leave every other node, edge and text exactly as it is. Run no commands.
