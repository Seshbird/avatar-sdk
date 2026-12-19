"""The server half in Python: hand a session token to your page.

    pip install fastapi uvicorn httpx
    SESHBIRD_AVATAR_KEY=sbk_... SESHBIRD_AVATAR_FACE=<face id> uvicorn server:app
"""

import os

import httpx
from fastapi import FastAPI, HTTPException

API = os.environ.get("SESHBIRD_AVATAR_URL", "https://avatarapi.seshbird.com")
app = FastAPI()


@app.post("/avatar-session")
async def avatar_session() -> dict:
    async with httpx.AsyncClient(timeout=20) as c:
        r = await c.post(
            f"{API}/v1/sessions",
            headers={"Authorization": f"Bearer {os.environ['SESHBIRD_AVATAR_KEY']}"},
            json={"avatar_id": os.environ["SESHBIRD_AVATAR_FACE"], "mode": "talk", "max_session_seconds": 600},
        )
    if r.status_code != 200:
        raise HTTPException(r.status_code, r.json().get("error", "avatar API error"))
    return {"session_token": r.json()["session_token"]}
