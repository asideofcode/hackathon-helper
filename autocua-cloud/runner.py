"""Run one AutoCua task in this process and write its outcome into the task folder.

Usage: python runner.py <task_dir>
server.py starts one of these per task, with the working directory set to the
shared AutoCua work folder (where AutoCua_data, and so the browser profile, lives).
"""
import json
import os
import sys
import threading
import time
import traceback
from pathlib import Path

import cdp

SCREEN_EVERY_S = 3.0


def bedrock_token(region):
    """A short-lived Bedrock API key minted from the instance role's credentials."""
    try:
        from aws_bedrock_token_generator import provide_token
        return provide_token(region=region)
    except ImportError:
        import boto3
        from aws_bedrock_token_generator import BedrockTokenGenerator
        creds = boto3.Session().get_credentials()
        return BedrockTokenGenerator().get_token(creds, region)


def capture_screens(out_dir, stop):
    """Save a JPEG of the single sticky tab every few seconds (not every open tab)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    last = None
    n = 0
    while not stop.wait(SCREEN_EVERY_S):
        jpeg, target = cdp.current_screen()
        if not jpeg or jpeg == last:
            continue
        last = jpeg
        n += 1
        (out_dir / f"{n:04d}.jpg").write_bytes(jpeg)
        with open(out_dir / "index.jsonl", "a") as f:
            f.write(json.dumps({"file": f"{n:04d}.jpg", "t": time.time(),
                                "url": (target or {}).get("url", ""),
                                "title": (target or {}).get("title", "")}) + "\n")


def main():
    task_dir = Path(sys.argv[1])
    req = json.loads((task_dir / "request.json").read_text())
    region = os.environ.get("AWS_BEDROCK_REGION", "eu-west-2")
    os.environ["AWS_API_KEY"] = bedrock_token(region)
    os.environ.setdefault("AutoCua_AUTO_DOWNLOAD", "1")

    from AutoCua.agent_launcher import run_agent

    kwargs = dict(mode=req["mode"], provider=req["provider"], model=req["model"],
                  task=req["task"])
    if req["mode"] == "browser":
        # Kill leftover Chrome so AutoCua gets a clean DevTools port (closing
        # tabs alone can leave :9222 held with no working endpoint).
        cdp.kill_chrome()
        kwargs.update(headless=True, browser_port=cdp.CDP_PORT)
    if req.get("speed"):
        kwargs["speed"] = req["speed"]
    if req.get("extra_tasks"):
        kwargs["extra_tasks"] = req["extra_tasks"]

    stop = threading.Event()
    shooter = threading.Thread(target=capture_screens, args=(task_dir / "screens", stop), daemon=True)
    if req["mode"] == "browser":
        shooter.start()
    try:
        result = run_agent(**kwargs)
        status = "succeeded" if (result or {}).get("status", "success") == "success" else "failed"
    except Exception as e:
        result = {"status": "error", "message": f"{type(e).__name__}: {e}",
                  "traceback": traceback.format_exc()}
        status = "failed"
    finally:
        stop.set()
    (task_dir / "result.json").write_text(json.dumps(
        {"status": status, "result": result}, indent=2, default=str))


if __name__ == "__main__":
    main()
