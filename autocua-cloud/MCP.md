# AutoCua cloud — MCP consumer guide

Shared cloud browser agent. You need the instance IP, SSH key, and bearer token from whoever runs the box (never stored in this repo). Prefer the SSH tunnel so ports 8080/8081 stay closed to the internet.

Full connect steps: [README.md](README.md). Deploy / ops: [DEPLOY.md](DEPLOY.md).

---

## 1. Tunnel

```bash
export AUTOCUA_HOST=<public-ip>
./ac.sh tunnel
```

MCP is then at `http://127.0.0.1:18081/mcp`.

---

## 2. Cursor MCP config

Settings → MCP → add:

```json
{
  "mcpServers": {
    "autocua-computer": {
      "url": "http://127.0.0.1:18081/mcp",
      "headers": {
        "Authorization": "Bearer PASTE_TOKEN_HERE"
      }
    }
  }
}
```

Use the same value as in `~/.autocua-cloud-token`. Reload MCP if the tools do not appear.

**Live browser (optional):** after `./ac.sh tunnel`, open the URL printed by `./ac.sh tunnel` (uses `~/.autocua-cloud-view-token`), or run `python3 demo_server.py` → `http://127.0.0.1:8765/`.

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
