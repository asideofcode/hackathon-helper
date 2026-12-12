# AutoCua cloud — MCP consumer guide

Shared cloud browser agent. No install, no tunnel — paste this into Cursor and go.

---

## Cursor MCP config

Settings → MCP → add:

```json
{
  "mcpServers": {
    "autocua-computer": {
      "url": "http://<public-ip>:8081/mcp",
      "headers": {
        "Authorization": "Bearer PASTE_TOKEN_HERE"
      }
    }
  }
}
```

Reload MCP if the tools do not appear.

**Live browser (optional):** open  
`http://<public-ip>:8080/live?token=PASTE_VIEW_TOKEN_HERE`

---

## Tools

| Tool | When to use it |
|---|---|
| `start_task` | Queue work; returns `id`, `live_url`, `mjpeg_url` |
| `wait_for_task` | Wait on an id; streams each agent step as progress |
| `run_task` | Start + wait in one call (short jobs) |
| `get_task` | Status / final answer |
| `get_task_steps` | Goals and actions so far |
| `get_screenshot` | Current browser JPEG |
| `get_live_view_url` | Live HTML + MJPEG URLs |
| `cancel_task` | Stop a run |
| `list_tasks` | Recent tasks |

Resource: `autocua://screen/live` — current frame as JPEG.

Default model: `claude-opus-4.7` (Bedrock on the box).

---

## Typical flow

1. `start_task` with a plain-language instruction (e.g. “Open Hacker News and list the top 3 stories”).
2. Optionally open `live_url` from the result to watch.
3. `wait_for_task` until `state` is `succeeded`, `failed`, or `cancelled`.
4. Or just use `run_task` for short jobs.

Example prompt: *“Using autocua-computer, go to example.com and quote the first paragraph.”*
