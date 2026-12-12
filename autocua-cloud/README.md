# AutoCua cloud computer

Shared remote browser agent for the team. It runs on an AWS EC2 box; you connect from your laptop over SSH, then point Cursor (or any MCP client) at the local MCP endpoint.

**MCP consumers only:** use **[MCP.md](MCP.md)** — tunnel, Cursor config, tools. Nothing else required.

**You do not install AutoCua.** You only need the SSH key, the bearer token, and the instance IP (ask whoever is running the box).

---

## Connect to the MCP (teammates)

### 1. Get these three things from the person who set it up

| Thing | What it looks like |
|---|---|
| Instance IP | e.g. `<public-ip>` |
| SSH private key | file `autocua-computer.pem` |
| Bearer token | long hex string |

Put the key at `~/.ssh/autocua-computer.pem` and lock it down:

```bash
chmod 600 ~/.ssh/autocua-computer.pem
```

Save the token:

```bash
umask 077
echo 'PASTE_TOKEN_HERE' > ~/.autocua-cloud-token
```

If SSH is refused, your public IP is not in the security group yet — send them the output of:

```bash
curl -s https://checkip.amazonaws.com
```

### 2. Open the tunnel

```bash
cd autocua-cloud
export AUTOCUA_HOST=PASTE_IP_HERE
./ac.sh tunnel
```

That forwards:

- MCP → `http://127.0.0.1:18081/mcp`
- Task API → `http://127.0.0.1:18080`
- Live browser view → `http://127.0.0.1:18080/live?token=…` (optional)

Leave that terminal alone (or run any `./ac.sh` / `demo_server.py` command; they reopen the tunnel if needed).

### 3. Add the MCP server in Cursor

Cursor → Settings → MCP → add a server (or edit your MCP config JSON):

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

Use the same token as in `~/.autocua-cloud-token`. Reload MCP / restart Cursor if the tools do not appear.

### 4. Use it

Ask the agent to use the **autocua-computer** tools, for example:

- `start_task` — queue work; returns `live_url` / `mjpeg_url` so you can watch
- `wait_for_task` — wait and stream step progress
- `run_task` — start + wait in one call (fine for short jobs)
- `get_screenshot` — current browser frame
- `cancel_task` / `list_tasks`

Example prompt: *“Using autocua-computer, open Hacker News and tell me the top 3 stories.”*

**Watch live (optional):**

```bash
python3 demo_server.py
# → http://127.0.0.1:8765/
```

Or open the `live_url` / `mjpeg_url` returned by `start_task`.

---

## Tools at a glance

| Tool | What it does |
|---|---|
| `start_task` | Queue a browser (or coder) task; returns id + live URLs |
| `wait_for_task` | Poll until done; streams each agent step as progress |
| `run_task` | `start` + `wait`; returns answer + final screenshot |
| `get_task` | Status / answer for one id |
| `get_task_steps` | Goals and actions so far |
| `get_screenshot` | JPEG of the cloud Chrome right now |
| `get_live_view_url` | HTML + MJPEG + MCP resource URIs |
| `cancel_task` | Stop a queued/running task |
| `list_tasks` | Recent tasks |

Resource: `autocua://screen/live` — current JPEG frame.

Default model: `claude-opus-4.7` on Bedrock (no personal API key needed).

---

## Smoke test without Cursor

With the tunnel open:

```bash
python3 smoke_mcp.py "Go to example.com and quote the first paragraph"
```

---

## Ops (for whoever runs the box)

```bash
export AUTOCUA_HOST=<public-ip>
./deploy.sh "$AUTOCUA_HOST"    # push code + restart services
./ac.sh run "…"                # CLI task
```

First-time machine setup: `setup.sh` as EC2 user-data (Chrome, Python, AutoCua). IAM instance profile needs Bedrock invoke. SSH security group: only teammate IPs.

Stop the instance when idle to save money; after start the public IP may change — update `AUTOCUA_HOST` for everyone.

Tokens live only on laptops (`~/.autocua-cloud-*`) and on the instance env file — **do not commit them**.
