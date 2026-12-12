"""Smoke-test the AutoCua MCP server through the local tunnel."""
import asyncio
import os
import sys

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

URL = os.environ.get("AUTOCUA_MCP_URL", "http://127.0.0.1:18081/mcp")
TOKEN = open(os.path.expanduser("~/.autocua-cloud-token")).read().strip()


async def on_progress(progress, total, message):
    print(f"  progress {progress}: {message}", flush=True)


async def main():
    headers = {"Authorization": f"Bearer {TOKEN}"}
    async with streamablehttp_client(URL, headers=headers) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print("tools:", [t.name for t in tools.tools])
            resources = await session.list_resources()
            print("resources:", [r.uri for r in resources.resources])

            live = await session.call_tool("get_live_view_url", {})
            print("live:", live.content[0].text if live.content else live)

            task = " ".join(sys.argv[1:]) or "Go to example.com and tell me the heading on the page."
            print("run_task:", task, flush=True)
            result = await session.call_tool(
                "run_task",
                {"task": task, "timeout_s": 180, "stream_frames": True},
                progress_callback=on_progress,
            )
            for c in result.content:
                kind = getattr(c, "type", "?")
                if kind == "text":
                    print("text:", c.text[:800])
                elif kind == "image":
                    print(f"image: {c.mimeType}, {len(c.data)} base64 chars")


asyncio.run(main())
