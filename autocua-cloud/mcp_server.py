"""MCP server for the AutoCua cloud computer, over streamable HTTP at /mcp.

A thin adapter over the task API in server.py. Every request needs
`Authorization: Bearer $AUTOCUA_SERVER_TOKEN`.

Live computer use is exposed three ways:
  1. notifications/progress on wait_for_task / run_task (each agent step)
  2. resource autocua://screen/live (current JPEG; subscribe for updates)
  3. get_live_view_url → HTTP MJPEG at /live.mjpg (continuous video for a
     browser, <img>, or a download-stream client that speaks multipart)
"""
import asyncio
import base64
import os
import secrets
import time

import httpx
import uvicorn
from mcp.server.fastmcp import Context, FastMCP, Image
from mcp.server.session import ServerSession
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ImageContent

API = os.environ.get("AUTOCUA_API", "http://127.0.0.1:8080")
TOKEN = os.environ["AUTOCUA_SERVER_TOKEN"]
VIEW_TOKEN = os.environ.get("AUTOCUA_VIEW_TOKEN") or TOKEN
# Where consumers reach the task API (for the live view link).
PUBLIC_URL = os.environ.get("AUTOCUA_PUBLIC_URL", "http://127.0.0.1:18080").rstrip("/")
DONE = ("succeeded", "failed", "cancelled")

mcp = FastMCP(
    "autocua-computer",
    instructions=(
        "A cloud computer with a real Chrome browser driven by an AI agent (AutoCua). "
        "Use run_task for short jobs. For long ones, call start_task, give the user its "
        "live_url (MJPEG) or the autocua://screen/live resource to watch, then call "
        "wait_for_task until the state is succeeded, failed or cancelled. "
        "get_screenshot / read_resource show what the browser looks like right now."
    ),
    # Public bind + bearer auth: allow any Host (DNS-rebinding guard would 421 the IP).
    transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
)


async def api(method, path, **kw):
    async with httpx.AsyncClient(base_url=API, headers={"Authorization": f"Bearer {TOKEN}"},
                                 timeout=30) as c:
        r = await c.request(method, path, **kw)
        r.raise_for_status()
        return r.json() if "json" in r.headers.get("content-type", "") else r.content


def live_url():
    return f"{PUBLIC_URL}/live?token={VIEW_TOKEN}"


def mjpeg_url():
    return f"{PUBLIC_URL}/live.mjpg?token={VIEW_TOKEN}"


def summary(st):
    out = {"id": st["id"], "state": st["state"], "task": st.get("task"), "model": st.get("model")}
    if st.get("note"):
        out["note"] = st["note"]
    if "result" in st:
        out["answer"] = st["result"].get("message")
    if st.get("started"):
        out["seconds"] = round((st.get("finished") or time.time()) - st["started"])
    out["screenshots_saved"] = len(st.get("screens", []))
    if st["state"] in ("queued", "running"):
        out["live_url"] = live_url()
        out["mjpeg_url"] = mjpeg_url()
        out["live_resource"] = "autocua://screen/live"
    return out


async def follow(task_id, ctx: Context[ServerSession, None], timeout_s, frame_every_s=0):
    """Report each new agent step as MCP progress until the task ends or timeout_s passes.

    When frame_every_s > 0, also push a JPEG of the live screen into the log stream
    every that many seconds (ImageContent in a logging notification), and notify
    subscribers that autocua://screen/live changed.
    """
    seen = 0
    deadline = time.time() + timeout_s
    next_frame = time.time()
    last_jpeg = None
    while True:
        for s in await api("GET", f"/tasks/{task_id}/steps", params={"since": seen}):
            seen = s["step"]
            did = ", ".join(s["actions"]) or "thinking"
            msg = f"Step {s['step']}: {s['goal'] or did} [{did}]"
            await ctx.report_progress(progress=seen, message=msg)
            await ctx.info(msg)

        if frame_every_s > 0 and time.time() >= next_frame:
            next_frame = time.time() + frame_every_s
            try:
                jpeg = await api("GET", "/screen.jpg")
            except Exception:
                jpeg = None
            if jpeg and jpeg != last_jpeg:
                last_jpeg = jpeg
                # Logging notification carrying an image: clients that understand
                # multimodal logs can render frames live; others ignore the content.
                await ctx.session.send_log_message(
                    level="info",
                    data=ImageContent(type="image", data=base64.b64encode(jpeg).decode(),
                                      mimeType="image/jpeg"),
                    logger="autocua.screen",
                    related_request_id=ctx.request_id,
                )
                try:
                    await ctx.session.send_resource_updated("autocua://screen/live")
                except Exception:
                    pass

        st = await api("GET", f"/tasks/{task_id}")
        if st["state"] in DONE or time.time() > deadline:
            return st
        await asyncio.sleep(1.5)


# --- Tools -------------------------------------------------------------------

@mcp.tool()
async def start_task(task: str, model: str = "claude-opus-4.7", mode: str = "browser") -> dict:
    """Queue a task for the cloud computer and return at once with its id and live view URLs.

    task: what to do, in plain language, e.g. "find the cheapest flight from London to Lisbon next Friday".
    model: AutoCua model name on Bedrock: claude-opus-4.7 (default, most reliable), claude-opus-4.6, claude-sonnet-4.6.
    mode: "browser" (default, a real Chrome) or "coder" (a shell and code workspace).

    Returns live_url (HTML page), mjpeg_url (raw multipart JPEG stream for download-stream
    clients / <img>), and live_resource (MCP URI autocua://screen/live).
    """
    created = await api("POST", "/tasks", json={"task": task, "model": model, "mode": mode})
    return {**created, "live_url": live_url(), "mjpeg_url": mjpeg_url(),
            "live_resource": "autocua://screen/live"}


@mcp.tool()
async def wait_for_task(task_id: str, ctx: Context, timeout_s: int = 50,
                        stream_frames: bool = True) -> dict:
    """Wait up to timeout_s seconds for a task, streaming each agent step as progress.

    When stream_frames is true (default), also emits the live browser JPEG into the
    log stream every few seconds and notifies autocua://screen/live subscribers.
    Call again while the task is still running.
    """
    return summary(await follow(task_id, ctx, timeout_s,
                                frame_every_s=3 if stream_frames else 0))


@mcp.tool()
async def run_task(task: str, ctx: Context, model: str = "claude-opus-4.7", mode: str = "browser",
                   timeout_s: int = 600, stream_frames: bool = True) -> list:
    """Run a task start to finish, streaming steps (and optional live frames), then return
    the answer plus a screenshot of the final page. Prefer start_task + wait_for_task for long tasks."""
    created = await api("POST", "/tasks", json={"task": task, "model": model, "mode": mode})
    await ctx.info(
        f"Task {created['id']} queued. MJPEG: {mjpeg_url()}  resource: autocua://screen/live"
    )
    st = summary(await follow(created["id"], ctx, timeout_s,
                              frame_every_s=3 if stream_frames else 0))
    out = [st]
    full = await api("GET", f"/tasks/{created['id']}")
    if full.get("screens"):
        jpeg = await api("GET", f"/tasks/{created['id']}/screens/{full['screens'][-1]}")
        out.append(Image(data=jpeg, format="jpeg"))
    return out


@mcp.tool()
async def get_task(task_id: str) -> dict:
    """State of one task: queued, running, succeeded, failed or cancelled, plus its answer when done."""
    return summary(await api("GET", f"/tasks/{task_id}"))


@mcp.tool()
async def get_task_steps(task_id: str, since: int = 0) -> list:
    """The agent's steps so far (goal and actions of each), after step number `since`."""
    return await api("GET", f"/tasks/{task_id}/steps", params={"since": since})


@mcp.tool()
async def get_screenshot(task_id: str | None = None) -> Image:
    """What the cloud browser shows right now. With task_id of a finished task, its last saved screen."""
    if task_id:
        st = await api("GET", f"/tasks/{task_id}")
        if st["state"] in DONE and st.get("screens"):
            return Image(data=await api("GET", f"/tasks/{task_id}/screens/{st['screens'][-1]}"),
                         format="jpeg")
    return Image(data=await api("GET", "/screen.jpg"), format="jpeg")


@mcp.tool()
async def cancel_task(task_id: str) -> dict:
    """Stop a queued or running task."""
    return await api("POST", f"/tasks/{task_id}/cancel")


@mcp.tool()
async def list_tasks(limit: int = 10) -> list:
    """Most recent tasks, newest first."""
    return [summary(st) for st in (await api("GET", "/tasks"))[:limit]]


@mcp.tool()
def get_live_view_url() -> dict:
    """URLs for watching the cloud browser live.

    live_url: HTML page with an <img> of the stream.
    mjpeg_url: raw multipart/x-mixed-replace JPEG stream — use this for a download-stream
               system, VLC, ffmpeg, or an <img src=...>.
    live_resource: MCP resource URI for the current frame (poll or subscribe).
    """
    return {"live_url": live_url(), "mjpeg_url": mjpeg_url(),
            "live_resource": "autocua://screen/live"}


# --- Resources (pollable / subscribable live frames) -------------------------

@mcp.resource("autocua://screen/live", mime_type="image/jpeg",
              name="Live browser frame",
              description="Current JPEG of the agent's Chrome. Subscribe for updates while a task runs.")
async def resource_live_screen() -> bytes:
    return await api("GET", "/screen.jpg")


@mcp.resource("autocua://tasks/{task_id}/status", mime_type="application/json",
              name="Task status",
              description="JSON status of one task.")
async def resource_task_status(task_id: str) -> str:
    import json
    return json.dumps(summary(await api("GET", f"/tasks/{task_id}")), indent=2)


@mcp.resource("autocua://tasks/{task_id}/screen/{name}", mime_type="image/jpeg",
              name="Saved task screenshot",
              description="One saved screenshot from a finished or in-progress task (e.g. 0001.jpg).")
async def resource_task_screen(task_id: str, name: str) -> bytes:
    return await api("GET", f"/tasks/{task_id}/screens/{name}")


class BearerAuth:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            header = dict(scope["headers"]).get(b"authorization", b"").decode()
            if not secrets.compare_digest(header, f"Bearer {TOKEN}"):
                await send({"type": "http.response.start", "status": 401,
                            "headers": [(b"content-type", b"text/plain")]})
                await send({"type": "http.response.body", "body": b"bad token"})
                return
        await self.app(scope, receive, send)


if __name__ == "__main__":
    uvicorn.run(BearerAuth(mcp.streamable_http_app()),
                host=os.environ.get("AUTOCUA_MCP_HOST", "0.0.0.0"),
                port=int(os.environ.get("AUTOCUA_MCP_PORT", "8081")))
