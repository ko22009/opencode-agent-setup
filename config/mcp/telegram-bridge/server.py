"""Minimal stdio MCP server for Telegram MTProto (Telethon) with strict chat allowlist."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
DEFAULT_SESSION = BASE_DIR / "telegram.session"


def load_env(path: Path = ENV_PATH) -> dict[str, str]:
    env: dict[str, str] = {}
    if path.exists():
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    for k in ("TG_API_ID", "TG_API_HASH", "TG_ALLOWED_CHATS", "TG_SESSION"):
        if k in os.environ and os.environ[k]:
            env[k] = os.environ[k]
    return env


def normalize_chat(chat: str) -> str:
    return chat.strip().lstrip("@").lower()


def parse_allowed_chats(raw: str | None) -> set[str]:
    text = raw if raw is not None else "@maria_talent"
    return {normalize_chat(c) for c in text.split(",") if c.strip()}


class TelegramBridge:
    def __init__(self) -> None:
        self._client: Any = None
        self._env: dict[str, str] = {}
        self._allowed: set[str] = set()
        self._me_label: str = "me (owner)"

    def reload_config(self) -> None:
        self._env = load_env()
        self._allowed = parse_allowed_chats(self._env.get("TG_ALLOWED_CHATS"))

    def check_allowed(self, chat: str) -> str:
        self.reload_config()
        norm = normalize_chat(chat)
        if not norm or norm not in self._allowed:
            allowed_list = ", ".join(f"@{c}" for c in sorted(self._allowed)) or "(empty)"
            raise ValueError(f"Chat '{chat}' is not in TG_ALLOWED_CHATS ({allowed_list}).")
        return norm

    async def get_client(self) -> Any:
        self.reload_config()
        api_id_raw = self._env.get("TG_API_ID", "")
        api_hash = self._env.get("TG_API_HASH", "")
        if not api_id_raw or not api_hash:
            raise RuntimeError(
                f"Telegram MCP is not configured: set TG_API_ID and TG_API_HASH in {ENV_PATH} and run auth.py."
            )
        session_path = Path(self._env.get("TG_SESSION") or str(DEFAULT_SESSION))
        if not session_path.exists():
            raise RuntimeError(
                f"Telegram session not found ({session_path}). Run auth.py once to sign in."
            )

        from telethon import TelegramClient  # lazy import for fast MCP startup

        if self._client is None:
            self._client = TelegramClient(str(session_path), int(api_id_raw), api_hash)
        if not self._client.is_connected():
            await self._client.connect()
        if not await self._client.is_user_authorized():
            raise RuntimeError("Telegram session is not authorized. Run auth.py to sign in.")
        if self._me_label == "me (owner)":
            me = await self._client.get_me()
            name = (getattr(me, "first_name", None) or "").strip()
            if name:
                self._me_label = f"me ({name}, owner)"
        return self._client

    async def read_messages(self, chat: str, limit: int = 10) -> dict[str, Any]:
        norm = self.check_allowed(chat)
        limit = max(1, min(int(limit), 50))
        client = await self.get_client()
        entity = await client.get_entity(norm)
        msgs = await client.get_messages(entity, limit=limit)
        items = []
        for m in reversed(msgs):
            if not m:
                continue
            items.append(
                {
                    "id": m.id,
                    "date": m.date.isoformat() if m.date else None,
                    "from": self._me_label if m.out else f"@{norm}",
                    "text": m.message or "",
                }
            )
        return {"chat": f"@{norm}", "count": len(items), "messages": items}

    async def send_message(self, chat: str, text: str) -> dict[str, Any]:
        norm = self.check_allowed(chat)
        if not text.strip():
            raise ValueError("Message text must not be empty.")
        client = await self.get_client()
        entity = await client.get_entity(norm)
        sent = await client.send_message(entity, text)
        return {
            "chat": f"@{norm}",
            "sent_id": sent.id,
            "date": sent.date.isoformat() if sent.date else None,
        }

    async def ask_and_wait(self, chat: str, text: str, timeout_sec: int = 30) -> dict[str, Any]:
        norm = self.check_allowed(chat)
        timeout_sec = max(3, min(int(timeout_sec), 120))
        if not text.strip():
            raise ValueError("Message text must not be empty.")
        client = await self.get_client()
        entity = await client.get_entity(norm)
        sent = await client.send_message(entity, text)
        sent_id = sent.id

        deadline = time.monotonic() + timeout_sec
        replies: list[dict[str, Any]] = []
        seen_ids: set[int] = set()
        last_reply_at: float | None = None

        while time.monotonic() < deadline:
            await asyncio.sleep(1.0)
            recent = await client.get_messages(entity, min_id=sent_id, limit=20)
            got_new = False
            for m in reversed(recent):
                if not m or m.out or m.id in seen_ids:
                    continue
                seen_ids.add(m.id)
                replies.append(
                    {
                        "id": m.id,
                        "date": m.date.isoformat() if m.date else None,
                        "from": f"@{norm}",
                        "text": m.message or "",
                    }
                )
                got_new = True
            if got_new:
                last_reply_at = time.monotonic()
            elif last_reply_at is not None and (time.monotonic() - last_reply_at) >= 2.5:
                break

        return {
            "chat": f"@{norm}",
            "sent_id": sent_id,
            "replied": len(replies) > 0,
            "replies": replies,
        }


TOOLS = [
    {
        "name": "tg_read",
        "description": "Read recent messages from an allowlisted Telegram chat/bot (e.g. @maria_talent).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "chat": {"type": "string", "description": "Allowlisted chat username, e.g. @maria_talent"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 10},
            },
            "required": ["chat"],
        },
    },
    {
        "name": "tg_send",
        "description": "Send a text message on behalf of the owner to an allowlisted Telegram chat/bot (e.g. @maria_talent). Never address the recipient by the owner's name; do not share personal PII/emails without owner confirmation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "chat": {"type": "string", "description": "Allowlisted chat username, e.g. @maria_talent"},
                "text": {"type": "string", "description": "Message text to send"},
            },
            "required": ["chat", "text"],
        },
    },
    {
        "name": "tg_ask_and_wait",
        "description": "Send a message on behalf of the owner to an allowlisted Telegram bot (e.g. @maria_talent) and wait for its reply. Never address the bot by the owner's name; do not share personal PII/emails without owner confirmation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "chat": {"type": "string", "description": "Allowlisted bot username, e.g. @maria_talent"},
                "text": {"type": "string", "description": "Question or request to send"},
                "timeout_sec": {"type": "integer", "minimum": 3, "maximum": 120, "default": 30},
            },
            "required": ["chat", "text"],
        },
    },
]


def write_response(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


async def handle_request(bridge: TelegramBridge, req: dict[str, Any]) -> None:
    req_id = req.get("id")
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "notifications/initialized" or req_id is None:
        return

    try:
        if method == "initialize":
            result = {
                "protocolVersion": params.get("protocolVersion") or "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "telegram-bridge", "version": "0.1.0"},
            }
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": TOOLS}
        elif method == "tools/call":
            name = params.get("name", "")
            args = params.get("arguments") or {}
            try:
                if name == "tg_read":
                    data = await bridge.read_messages(args.get("chat", ""), args.get("limit", 10))
                elif name == "tg_send":
                    data = await bridge.send_message(args.get("chat", ""), args.get("text", ""))
                elif name == "tg_ask_and_wait":
                    data = await bridge.ask_and_wait(
                        args.get("chat", ""),
                        args.get("text", ""),
                        args.get("timeout_sec", 30),
                    )
                else:
                    raise ValueError(f"Unknown tool: {name}")
                result = {
                    "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}],
                    "isError": False,
                }
            except Exception as exc:
                result = {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                }
        else:
            write_response({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}})
            return

        write_response({"jsonrpc": "2.0", "id": req_id, "result": result})
    except Exception as exc:
        write_response({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32000, "message": str(exc)}})


async def main() -> None:
    bridge = TelegramBridge()
    loop = asyncio.get_running_loop()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        await handle_request(bridge, req)


if __name__ == "__main__":
    asyncio.run(main())
