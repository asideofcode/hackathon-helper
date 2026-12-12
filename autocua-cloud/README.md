# AutoCua cloud computer

A remote Linux box running [AutoCua](https://github.com/ComputerUseAgent/AutoCua) (headless Chrome + AI agent), with:

- a small **task API**
- an **MCP server** (streamable HTTP) for agents / download-stream clients
- a **local demo UI** that shows the live browser while a task runs

Model calls go through **AWS Bedrock** on the instance role. No API keys are stored on the box.

---

## Quick start (demo UI)

You need: AWS CLI credentials that can use the existing EC2 instance (or create a new one), an SSH key at `~/.ssh/autocua-computer.pem`, and the server token at `~/.autocua-cloud-token` (created by `deploy.sh`).

```bash
cd autocua-cloud

# Public IP of the running instance
export AUTOCUA_HOST=<public-ip>

# Opens an SSH tunnel (API :18080, MCP :18081), then serves the UI
python3 demo_server.py
```

Open **http://127.0.0.1:8765/** — type a task, hit **Run**, and watch the left-hand live view.

CLI instead of the UI:

```bash
export AUTOCUA_HOST=...
./ac.sh run "Go to news.ycombinator.com and list the top 3 stories"
./ac.sh list
./ac.sh log <task-id>
./ac.sh screens <task-id>
./ac.sh tunnel          # print local URLs only (also opens the tunnel)
```

---

## What runs where

| Piece | Where | Port |
|---|---|---|
| AutoCua + Chrome (headless) | EC2 Ubuntu | — |
| Task API (`server.py`) | EC2, localhost only | `8080` |
| MCP server (`mcp_server.py`) | EC2, localhost only | `8081` |
| SSH tunnel | your laptop | `18080` → API, `18081` → MCP |
| Demo UI (`demo_server.py`) | your laptop | `8765` |

Nothing on the instance is exposed to the public internet except SSH (locked to your IP in the security group).

---

## First-time setup (new EC2)

If you do not already have an instance:

1. Create an IAM role/instance profile that can call Bedrock (`bedrock:InvokeModel`, etc.).
2. Launch Ubuntu 24.04 (`m7i.large` or similar), 40 GB disk, attach that profile, allow SSH from your IP only.
3. Pass `setup.sh` as user-data (or run it once over SSH). It installs Chrome, Python, AutoCua, and the `autocua` user.
4. From this folder:

```bash
export AUTOCUA_HOST=<public-ip>
./deploy.sh "$AUTOCUA_HOST"
```

That copies `server.py`, `runner.py`, `cdp.py`, and `mcp_server.py`, installs deps, and starts `autocua-server` + `autocua-mcp` via systemd. Tokens are written to:

- `~/.autocua-cloud-token` — API + MCP bearer token  
- `~/.autocua-cloud-view-token` — live view / MJPEG token  

---

## Task API

Base URL (through the tunnel): `http://127.0.0.1:18080`  
Header: `Authorization: Bearer <token from ~/.autocua-cloud-token>`

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/tasks` | Queue a task `{ "task", "mode", "model" }` |
| `GET` | `/tasks` | Recent tasks |
| `GET` | `/tasks/{id}` | Status + answer |
| `GET` | `/tasks/{id}/steps` | Agent steps so far |
| `POST` | `/tasks/{id}/cancel` | Stop a run |
| `GET` | `/tasks/{id}/log` | Raw agent log |
| `GET` | `/screen.jpg?token=…` | Current browser JPEG |
| `GET` | `/live.mjpg?token=…` | Continuous MJPEG stream |
| `GET` | `/live?token=…` | Tiny HTML page wrapping the MJPEG |

Default model: `claude-opus-4.7` (Bedrock). Mode: `browser` (headless Chrome) or `coder`.

---

## MCP server

Endpoint (through the tunnel): `http://127.0.0.1:18081/mcp`  
Same bearer token as the task API.

**Tools:** `start_task`, `wait_for_task`, `run_task`, `get_task`, `get_task_steps`, `get_screenshot`, `cancel_task`, `list_tasks`, `get_live_view_url`

**Live computer use over MCP**

1. **Progress notifications** — each agent step while `wait_for_task` / `run_task` runs  
2. **Resource** `autocua://screen/live` — current JPEG (poll or subscribe)  
3. **`mjpeg_url`** — raw multipart JPEG stream for a download-stream client, `<img>`, ffmpeg, etc.

Example client config:

```json
{
  "mcpServers": {
    "autocua-computer": {
      "url": "http://127.0.0.1:18081/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

Smoke test (with the tunnel open):

```bash
python3 smoke_mcp.py "Go to example.com and quote the first paragraph"
```

---

## Files

| File | Role |
|---|---|
| `setup.sh` | First-boot install on Ubuntu (Chrome, uv, AutoCua) |
| `deploy.sh` | Copy code + (re)start systemd services |
| `server.py` | Task queue, live screen, MJPEG |
| `runner.py` | One AutoCua run per task |
| `cdp.py` | Chrome DevTools screenshots (follows the agent's tab) |
| `mcp_server.py` | MCP over streamable HTTP |
| `ac.sh` | CLI + tunnel helper |
| `demo_server.py` / `demo.html` | Local live demo UI |
| `smoke_mcp.py` | Quick MCP client check |

---

## Ops notes

**Cost:** an `m7i.large` is on the order of ~$0.12/hour while running, plus Bedrock usage. Stop when idle:

```bash
aws ec2 stop-instances --instance-ids <id>
```

After a stop/start the public IP changes — update `AUTOCUA_HOST`.

**SSH IP changed?** Re-authorize your current IP on the `autocua-computer` security group.

**Tunnel:** `./ac.sh tunnel` (or any `./ac.sh` / `demo_server.py` command) forwards local `18080` and `18081`. Tokens never leave your machine in the demo UI; the demo server proxies with them.

**Stuck model:** Sonnet sometimes returns “thinking” with no actions; the API kills a run after several empty steps. Prefer Opus (`claude-opus-4.7`) for reliability.
