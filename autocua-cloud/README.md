# AutoCua cloud computer

Shared remote browser agent for the team. It runs on an AWS EC2 box; you connect from your laptop over SSH, then point Cursor (or any MCP client) at the local MCP endpoint.

| Audience | Doc |
|---|---|
| **Deploy / ops** (create the box) | **[DEPLOY.md](DEPLOY.md)** |
| **MCP only** (Cursor config + tools) | **[MCP.md](MCP.md)** |

You do **not** install AutoCua on your laptop. You need the SSH key, the bearer token, and the instance IP from whoever runs the box — shared out of band, never committed.

---

## Connect (teammates)

### 1. Get these from the person who set it up

| Thing | What it looks like |
|---|---|
| Instance IP | public IPv4 of the EC2 box |
| SSH private key | file `autocua-computer.pem` |
| Bearer token | long hex string |

```bash
chmod 600 ~/.ssh/autocua-computer.pem

umask 077
echo 'PASTE_TOKEN_HERE' > ~/.autocua-cloud-token
```

If SSH is refused, your public IP is not in the security group yet — send them:

```bash
curl -s https://checkip.amazonaws.com
```

### 2. Open the tunnel

```bash
cd autocua-cloud
export AUTOCUA_HOST=PASTE_IP_HERE
./ac.sh tunnel
```

Forwards:

- MCP → `http://127.0.0.1:18081/mcp`
- Task API → `http://127.0.0.1:18080`
- Live browser → URL printed by `./ac.sh tunnel`

### 3. Cursor MCP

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

### 4. Optional local demo UI

```bash
export AUTOCUA_HOST=PASTE_IP_HERE
./ac.sh tunnel          # if not already open
python3 demo_server.py  # → http://127.0.0.1:8765/
```

---

## Smoke test

```bash
python3 smoke_mcp.py "Go to example.com and quote the first paragraph"
```

---

## Ops (short)

See **[DEPLOY.md](DEPLOY.md)** for first-time AWS setup. Day to day:

```bash
export AUTOCUA_HOST=<public-ip>
./deploy.sh "$AUTOCUA_HOST"    # push code + restart services
./ac.sh run "…"                # CLI task
```

**Stop the instance when idle.** After start, the public IP may change — update `AUTOCUA_HOST` for everyone.

Tokens live only on laptops (`~/.autocua-cloud-*`) and on the instance env file — **do not commit them**.
