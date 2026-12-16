"""One-time interactive login for telegram-bridge MCP (creates local telegram.session)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from telethon import TelegramClient

from server import BASE_DIR, DEFAULT_SESSION, ENV_PATH, load_env


async def main() -> None:
    env = load_env()
    api_id = env.get("TG_API_ID") or input("TG_API_ID (from https://my.telegram.org/apps): ").strip()
    api_hash = env.get("TG_API_HASH") or input("TG_API_HASH: ").strip()
    allowed = env.get("TG_ALLOWED_CHATS") or "@maria_talent"

    if not ENV_PATH.exists():
        ENV_PATH.write_text(
            f"TG_API_ID={api_id}\nTG_API_HASH={api_hash}\nTG_ALLOWED_CHATS={allowed}\n",
            encoding="utf-8",
        )
        print(f"Saved {ENV_PATH}")

    session_path = Path(env.get("TG_SESSION") or str(DEFAULT_SESSION))
    client = TelegramClient(str(session_path), int(api_id), api_hash)
    await client.start()
    me = await client.get_me()
    print(f"Authorized as: {me.first_name} (@{me.username}), session: {session_path}")
    print(f"Allowed chats: {allowed}")
    await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
