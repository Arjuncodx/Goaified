"""How the agent reaches the MCP server: always as a specific person, for one minute."""
import asyncio
import json

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

from .auth import sign
from .config import settings


class ToolRefused(Exception):
    pass


async def call_tools(emp_id: str, calls: list[tuple[str, dict]], write: bool = False) -> list[dict]:
    token = sign(emp_id, "staffdesk-mcp", 60, "read write" if write else "read")
    async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}, timeout=15) as http:
        async with Client(streamable_http_client(settings().mcp_url, http_client=http), cache=None) as client:
            results = await asyncio.gather(*(client.call_tool(name, args) for name, args in calls))
    out = []
    for r in results:
        text = "".join(getattr(c, "text", "") for c in r.content)
        if r.is_error:
            raise ToolRefused(text)
        out.append(r.structured_content if r.structured_content is not None else json.loads(text))
    return out
