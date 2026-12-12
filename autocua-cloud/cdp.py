"""Screenshots of the agent's Chrome over its DevTools port."""
import base64
import json
import time
import urllib.request

CDP_PORT = 9222


def page_targets(port=CDP_PORT):
    """Open page targets the agent can work in (not chrome:// / about:blank)."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=2) as r:
            targets = json.load(r)
    except Exception:
        return []
    out = []
    for t in targets:
        if t.get("type") != "page" or not t.get("webSocketDebuggerUrl"):
            continue
        url = t.get("url", "")
        if url.startswith(("chrome:", "chrome-untrusted:", "devtools:")):
            continue
        if url.startswith("about:"):
            continue
        out.append(t)
    return out


def _cdp_call(target, method, params=None, timeout=5):
    from websockets.sync.client import connect

    with connect(target["webSocketDebuggerUrl"], max_size=None, open_timeout=3) as ws:
        ws.send(json.dumps({"id": 1, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            msg = json.loads(ws.recv(timeout=timeout))
            if msg.get("id") == 1:
                if "error" in msg:
                    return None
                return msg.get("result")
    return None


def screenshot(target, quality=70):
    """JPEG bytes of one page target, or None when Chrome does not answer."""
    try:
        result = _cdp_call(target, "Page.captureScreenshot",
                           {"format": "jpeg", "quality": quality})
        data = (result or {}).get("data")
        return base64.b64decode(data) if data else None
    except Exception:
        return None


def page_focus(target):
    """How likely this tab is the one in front: 2 focused, 1 visible, 0 otherwise."""
    try:
        result = _cdp_call(target, "Runtime.evaluate", {
            "expression": "({f: document.hasFocus(), v: document.visibilityState, u: location.href})",
            "returnByValue": True,
        }, timeout=2)
        val = (result or {}).get("result", {}).get("value") or {}
        if val.get("f"):
            return 2, val.get("u") or target.get("url", "")
        if val.get("v") == "visible":
            return 1, val.get("u") or target.get("url", "")
        return 0, val.get("u") or target.get("url", "")
    except Exception:
        return 0, target.get("url", "")


def current_screen(quality=70, prefer_url=None):
    """(jpeg, target) for the page the agent is using.

    Prefers, in order: a URL match for prefer_url (from the task's latest saved
    screen), the focused tab, a visible tab, then the first page that answers.
    """
    targets = page_targets()
    if not targets:
        return None, None

    ranked = []
    for t in targets:
        score, url = page_focus(t)
        if prefer_url:
            # Same origin/path prefix counts — agent may add a hash or query.
            if url == prefer_url or url.startswith(prefer_url) or prefer_url.startswith(url):
                score += 10
            elif prefer_url.rstrip("/") in url or url.rstrip("/") in prefer_url:
                score += 5
        ranked.append((score, t, url))
    ranked.sort(key=lambda x: x[0], reverse=True)

    for score, t, url in ranked:
        jpeg = screenshot(t, quality)
        if jpeg:
            t = {**t, "url": url or t.get("url", "")}
            return jpeg, t
    return None, None
