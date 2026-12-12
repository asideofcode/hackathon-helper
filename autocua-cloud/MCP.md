# AutoCua cloud — MCP consumer guide

Use the shared cloud browser agent from Cursor (or any MCP client). You do not install AutoCua.

Ask the person running the box for three things: **instance IP**, **SSH key** (`autocua-computer.pem`), and **bearer token**.

---

## 1. One-time setup on your laptop

```bash
# SSH key
chmod 600 ~/.ssh/autocua-computer.pem

# Bearer token (same value you put in the MCP config below)
umask 077
echo 'PASTE_TOKEN_HERE' > ~/.autocua-cloud-token
```

If SSH is refused, send them your public IP so they can allow it:

```bash
curl -s https://checkip.amazonaws.com
```

---

## 2. Open the tunnel

Keep this running while you use the MCP server:

```bash
cd autocua-cloud
export AUTOCUA_HOST=PASTE_IP_HERE
./ac.sh tunnel
```

MCP endpoint locally: **`http://127.0.0.1:18081/mcp`**

---

## 3. Add the server in Cursor

Settings → MCP (or your MCP config JSON):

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

Reload MCP if the tools do not show up.

---

## 4. Tools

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

Default model: `claude-opus-4.7` (Bedrock on the box; no personal API key).

---

## 5. Typical flow

1. `start_task` with a plain-language instruction (e.g. “Open Hacker News and list the top 3 stories”).
2. Optionally open `live_url` or `mjpeg_url` from the result to watch the browser.
3. `wait_for_task` until `state` is `succeeded`, `failed`, or `cancelled` (call again if it is still `running`).
4. Read `answer` from the result (or use `run_task` instead of steps 1+3).

Example prompt to your coding agent: *“Using autocua-computer, go to example.com and quote the first paragraph.”*
