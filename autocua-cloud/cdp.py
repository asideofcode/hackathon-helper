"""Screenshots of the agent's Chrome over its DevTools port.

The live view sticks to one tab (the one the agent is using). Extra tabs from
earlier runs are closed at the start of each browser task so the preview
does not jump around.
"""
import base64
import json
import os
import time
import urllib.request

CDP_PORT = 9222

# Target id of the tab the live view is locked to. Reset when a new task starts.
_sticky_id = None


def reset_sticky():
    global _sticky_id
    _sticky_id = None


def _json(path, port=CDP_PORT):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=2) as r:
        return json.load(r)


def all_page_targets(port=CDP_PORT, include_blank=False):
    """Every page target, including about:blank when include_blank is set."""
    try:
        targets = _json("/json", port)
    except Exception:
        return []
    out = []
    for t in targets:
        if t.get("type") != "page" or not t.get("webSocketDebuggerUrl"):
            continue
        url = t.get("url", "")
        if url.startswith(("chrome:", "chrome-untrusted:", "devtools:")):
            continue
        if not include_blank and url.startswith("about:"):
            continue
        out.append(t)
    return out


def page_targets(port=CDP_PORT):
    """Real pages the agent works in (not about:blank / chrome://)."""
    return all_page_targets(port, include_blank=False)


def close_target(target_id, port=CDP_PORT):
    """Close one tab via Chrome's HTTP helper."""
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{target_id}", timeout=3).read()
        return True
    except Exception:
        return False


def close_all_pages(port=CDP_PORT):
    """Close every page tab (kept for callers that only want tabs gone)."""
    reset_sticky()
    for t in all_page_targets(port, include_blank=True):
        close_target(t["id"], port)
    time.sleep(0.3)


def kill_chrome():
    """Hard-reset the agent's Chrome so the next run gets a fresh DevTools port.

    Closing every tab can leave Chrome holding :9222 with no working endpoint;
    AutoCua then fails with ScannerError. Kill the process instead — AutoCua
    relaunches Chrome on the next browser task.
    """
    import signal
    import subprocess

    reset_sticky()
    try:
        out = subprocess.check_output(["pgrep", "-f", f"remote-debugging-port={CDP_PORT}"],
                                      text=True)
        pids = [int(p) for p in out.split() if p.strip().isdigit()]
    except (subprocess.CalledProcessError, ValueError):
        pids = []
    for pid in pids:
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    # Wait until the port is free (up to ~5s).
    deadline = time.time() + 5
    while time.time() < deadline:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json/version", timeout=0.5)
            time.sleep(0.2)
        except Exception:
            return
    # Last resort: something still answers — ignore and let AutoCua attach.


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


def page_meta(target):
    """(focus_score, url) — 2 focused, 1 visible, 0 otherwise."""
    try:
        result = _cdp_call(target, "Runtime.evaluate", {
            "expression": "({f: document.hasFocus(), v: document.visibilityState, u: location.href})",
            "returnByValue": True,
        }, timeout=2)
        val = (result or {}).get("result", {}).get("value") or {}
        url = val.get("u") or target.get("url", "")
        if val.get("f"):
            return 2, url
        if val.get("v") == "visible":
            return 1, url
        return 0, url
    except Exception:
        return 0, target.get("url", "")


def _pick_target(targets):
    """Choose one tab and stick to it.

    Stay on the sticky tab unless it closed, it is still about:blank while a
    real page exists (upgrade), or another tab clearly has focus (the agent
    switched). Do not bounce between background tabs.
    """
    global _sticky_id
    by_id = {t["id"]: t for t in targets}
    real = [t for t in targets if not t.get("url", "").startswith("about:")]

    focused = None
    for t in targets:
        score, _ = page_meta(t)
        if score >= 2:
            focused = t
            break

    if focused and focused["id"] != _sticky_id:
        _sticky_id = focused["id"]
        return focused

    if _sticky_id and _sticky_id in by_id:
        sticky = by_id[_sticky_id]
        if sticky.get("url", "").startswith("about:") and real:
            _sticky_id = real[0]["id"]
            return real[0]
        return sticky

    chosen = (real[0] if real else None) or (targets[0] if targets else None)
    if chosen:
        _sticky_id = chosen["id"]
    return chosen


def current_screen(quality=70, prefer_url=None):
    """(jpeg, target) for the single tab the live view is locked to.

    prefer_url is ignored for picking (kept for call-site compatibility); the
    sticky tab is the source of truth so the preview does not jump.
    """
    del prefer_url  # sticky tab only — URL hints used to cause tab thrashing
    targets = page_targets()
    if not targets:
        # Fall back to about:blank so we still show something mid-navigation.
        targets = all_page_targets(include_blank=True)
    if not targets:
        return None, None

    chosen = _pick_target(targets)
    if not chosen:
        return None, None

    score, url = page_meta(chosen)
    jpeg = screenshot(chosen, quality)
    if not jpeg:
        return None, None
    return jpeg, {**chosen, "url": url or chosen.get("url", "")}
