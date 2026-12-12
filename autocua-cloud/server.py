"""A small task API in front of AutoCua: queue tasks, run them one at a time, return results.

Listens on 127.0.0.1 only; reach it through an SSH tunnel. Every request needs
`Authorization: Bearer $AUTOCUA_SERVER_TOKEN`, except the live view, which takes
`?token=$AUTOCUA_VIEW_TOKEN` (or the server token) so it works in an <img> tag.
"""
import io
import json
import os
import queue
import re
import secrets
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response, StreamingResponse
from pydantic import BaseModel

import cdp

HOME = Path.home()
TASKS = HOME / "tasks"
WORK = HOME / "work"
RUNNER = Path(__file__).with_name("runner.py")
TOKEN = os.environ["AUTOCUA_SERVER_TOKEN"]
VIEW_TOKEN = os.environ.get("AUTOCUA_VIEW_TOKEN") or TOKEN
TASK_TIMEOUT_S = int(os.environ.get("AUTOCUA_TASK_TIMEOUT_S", "1800"))
# The model sometimes answers with only its notes and no action, and AutoCua
# retries that forever; this many empty steps in a row ends the run.
MAX_EMPTY_STEPS = int(os.environ.get("AUTOCUA_MAX_EMPTY_STEPS", "8"))
LIVE_FPS = float(os.environ.get("AUTOCUA_LIVE_FPS", "2"))

TASKS.mkdir(exist_ok=True)
WORK.mkdir(exist_ok=True)
app = FastAPI(title="AutoCua cloud computer")
jobs = queue.Queue()
current = {"dir": None, "proc": None, "cancel": False}


def auth(authorization: str = Header(default="")):
    if not secrets.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "bad token")


def view_auth(token: str = Query(default=""), authorization: str = Header(default="")):
    if not (secrets.compare_digest(token, VIEW_TOKEN) or secrets.compare_digest(token, TOKEN)
            or secrets.compare_digest(authorization, f"Bearer {TOKEN}")):
        raise HTTPException(401, "bad token")


class TaskIn(BaseModel):
    task: str
    mode: str = "browser"
    provider: str = "aws"
    model: str = "claude-opus-4.7"
    speed: str | None = None
    extra_tasks: list[str] | None = None


def _read_status(d):
    return json.loads((d / "status.json").read_text())


def _write_status(d, **fields):
    path = d / "status.json"
    cur = json.loads(path.read_text()) if path.exists() else {}
    cur.update(fields)
    path.write_text(json.dumps(cur, indent=2))
    return cur


def _task_dir(task_id):
    d = TASKS / task_id
    if not task_id.isalnum() or not d.is_dir():
        raise HTTPException(404, "no such task")
    return d


_STEP = re.compile(r"^Step (\d+):")
_ACTION_TYPE = re.compile(r'"type":\s*"([a-z_]+)"')


def parse_steps(log_text):
    """The agent's steps from its log: number, goal, and the actions it took."""
    steps, cur, in_action = [], None, False
    for line in log_text.splitlines():
        if m := _STEP.match(line):
            cur = {"step": int(m.group(1)), "goal": "", "actions": []}
            steps.append(cur)
            in_action = False
        elif cur is None:
            continue
        elif line.startswith("- 🎯 Next Goal:"):
            cur["goal"] = line.split(":", 1)[1].strip()
        elif line.startswith("- ⚡ Action:"):
            in_action = not line.rstrip().endswith("[]")
        elif in_action:
            if m := _ACTION_TYPE.search(line):
                cur["actions"].append(m.group(1))
            if line.startswith("]"):
                in_action = False
    return steps


def _empty_streak(log_path):
    """How many of the latest steps in a run's log chose no action."""
    actions = [line.strip() for line in log_path.read_text(errors="replace").splitlines()
               if line.startswith("- ⚡ Action:")]
    streak = 0
    for a in reversed(actions):
        if a != "- ⚡ Action: []":
            break
        streak += 1
    return streak


def worker():
    while True:
        d = jobs.get()
        if _read_status(d).get("state") == "cancelled":
            continue
        _write_status(d, state="running", started=time.time())
        note = None
        with open(d / "log.txt", "ab") as log:
            proc = subprocess.Popen([sys.executable, str(RUNNER), str(d)], cwd=WORK,
                                    stdout=log, stderr=subprocess.STDOUT,
                                    env={**os.environ, "PYTHONUNBUFFERED": "1"},
                                    start_new_session=True)
            current.update(dir=d, proc=proc, cancel=False)
            deadline = time.time() + TASK_TIMEOUT_S
            while proc.poll() is None:
                if current["cancel"]:
                    note = "cancelled"
                elif time.time() > deadline:
                    note = f"timed out after {TASK_TIMEOUT_S}s"
                elif _empty_streak(d / "log.txt") >= MAX_EMPTY_STEPS:
                    note = f"stalled: {MAX_EMPTY_STEPS} steps in a row with no action"
                if note:
                    os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()
                    break
                time.sleep(1)
            current.update(dir=None, proc=None)
        result = json.loads((d / "result.json").read_text()) if (d / "result.json").exists() else None
        state = "cancelled" if note == "cancelled" else (result["status"] if result else "failed")
        _write_status(d, state=state, finished=time.time(), exit_code=proc.returncode,
                      **({"note": note} if note else {}))


@app.on_event("startup")
def startup():
    for d in TASKS.iterdir():
        st = d / "status.json"
        if st.exists() and _read_status(d).get("state") in ("queued", "running"):
            _write_status(d, state="failed", note="server restarted")
    threading.Thread(target=worker, daemon=True).start()


@app.post("/tasks", dependencies=[Depends(auth)])
def create_task(body: TaskIn):
    task_id = time.strftime("%Y%m%d%H%M%S") + secrets.token_hex(3)
    d = TASKS / task_id
    d.mkdir()
    (d / "request.json").write_text(body.model_dump_json(indent=2))
    _write_status(d, id=task_id, state="queued", created=time.time(), task=body.task,
                  model=body.model, mode=body.mode)
    jobs.put(d)
    return {"id": task_id, "state": "queued", "position": jobs.qsize()}


@app.get("/tasks", dependencies=[Depends(auth)])
def list_tasks():
    out = [_read_status(d) for d in sorted(TASKS.iterdir(), reverse=True) if (d / "status.json").exists()]
    return out[:50]


@app.get("/tasks/{task_id}", dependencies=[Depends(auth)])
def get_task(task_id: str):
    d = _task_dir(task_id)
    status = _read_status(d)
    if (d / "result.json").exists():
        status["result"] = json.loads((d / "result.json").read_text())["result"]
    screens = d / "screens"
    status["screens"] = sorted(p.name for p in screens.glob("*.jpg")) if screens.exists() else []
    return status


@app.get("/tasks/{task_id}/steps", dependencies=[Depends(auth)])
def get_steps(task_id: str, since: int = 0):
    log = _task_dir(task_id) / "log.txt"
    steps = parse_steps(log.read_text(errors="replace")) if log.exists() else []
    return [s for s in steps if s["step"] > since]


@app.post("/tasks/{task_id}/cancel", dependencies=[Depends(auth)])
def cancel_task(task_id: str):
    d = _task_dir(task_id)
    state = _read_status(d).get("state")
    if state == "queued":
        _write_status(d, state="cancelled", finished=time.time(), note="cancelled")
    elif state == "running" and current["dir"] == d:
        current["cancel"] = True
    else:
        raise HTTPException(409, f"task is {state}")
    return {"id": task_id, "cancelling": True}


@app.get("/tasks/{task_id}/log", dependencies=[Depends(auth)], response_class=PlainTextResponse)
def get_log(task_id: str, tail: int = 200):
    log = _task_dir(task_id) / "log.txt"
    lines = log.read_text(errors="replace").splitlines() if log.exists() else []
    return "\n".join(lines[-tail:])


@app.get("/tasks/{task_id}/screens/{name}", dependencies=[Depends(auth)])
def get_screen(task_id: str, name: str):
    path = _task_dir(task_id) / "screens" / name
    if "/" in name or not path.is_file():
        raise HTTPException(404, "no such screen")
    return FileResponse(path)


_idle_frame = None


def idle_frame():
    """A placeholder frame for when Chrome has no page open."""
    global _idle_frame
    if _idle_frame is None:
        from PIL import Image, ImageDraw
        img = Image.new("RGB", (1024, 576), (24, 24, 32))
        ImageDraw.Draw(img).text((440, 280), "No page open right now", fill=(200, 200, 210))
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=80)
        _idle_frame = buf.getvalue()
    return _idle_frame


_last_agent_url = None


def preferred_page_url():
    """URL of the page the agent last worked on — keeps the live view off stale tabs."""
    global _last_agent_url
    d = current["dir"]
    if d:
        index = d / "screens" / "index.jsonl"
        if index.exists():
            last = None
            for line in index.read_text().splitlines():
                if line.strip():
                    last = line
            if last:
                try:
                    url = json.loads(last).get("url") or None
                    if url:
                        _last_agent_url = url
                        return url
                except Exception:
                    pass
    return _last_agent_url


@app.get("/screen.jpg", dependencies=[Depends(view_auth)])
def screen():
    prefer = preferred_page_url()
    jpeg, target = cdp.current_screen(prefer_url=prefer)
    headers = {"Cache-Control": "no-store"}
    if target:
        headers["X-Page-Url"] = target.get("url", "")[:500]
    elif prefer:
        headers["X-Page-Url"] = prefer[:500]
    return Response(jpeg or idle_frame(), media_type="image/jpeg", headers=headers)


@app.get("/live.mjpg", dependencies=[Depends(view_auth)])
def live_stream():
    def frames():
        last = None
        while True:
            jpeg, _ = cdp.current_screen(quality=60, prefer_url=preferred_page_url())
            jpeg = jpeg or idle_frame()
            if jpeg != last:
                last = jpeg
                yield (b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                       + str(len(jpeg)).encode() + b"\r\n\r\n" + jpeg + b"\r\n")
            time.sleep(1 / LIVE_FPS)

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-store"})


@app.get("/live", dependencies=[Depends(view_auth)], response_class=HTMLResponse)
def live_page(token: str = ""):
    return f"""<!doctype html><title>AutoCua live</title>
<body style="margin:0;background:#111;color:#ccc;font:14px system-ui">
<div style="padding:8px 12px">Live view of the agent's browser</div>
<img src="/live.mjpg?token={token}" style="width:100%;display:block">
</body>"""


@app.get("/health")
def health():
    running = current["dir"].name if current["dir"] else None
    return {"ok": True, "queued": jobs.qsize(), "running": running}
