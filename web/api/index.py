"""Accounts, saved reports and a small camera-image relay.

All video analysis happens in the visitor's browser; this API never sees footage
apart from relaying one allow-listed public image feed that lacks CORS headers.
"""

import hashlib
import hmac
import json
import os
import re
import secrets
import time
import urllib.request
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import (
    BigInteger, Column, ForeignKey, Index, Integer, MetaData, String, Table, Text,
    create_engine, delete, event, func, insert, select,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import NullPool

ON_VERCEL = bool(os.getenv("VERCEL"))
COOKIE = "session"
SESSION_SECONDS = 30 * 24 * 3600
MAX_REPORTS = 100

app = FastAPI(title="Smart Traffic API", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
meta = MetaData()

users = Table(
    "users", meta,
    Column("id", Integer, primary_key=True),
    Column("email", String(254), nullable=False, unique=True),
    Column("name", String(60), nullable=False),
    Column("password", String(200), nullable=False),
    Column("created", BigInteger, nullable=False),
)
sessions = Table(
    "sessions", meta,
    Column("token", String(64), primary_key=True),  # SHA-256 of the cookie, never the cookie itself
    Column("user_id", ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("expires", BigInteger, nullable=False),
)
reports = Table(
    "reports", meta,
    Column("id", Integer, primary_key=True),
    Column("user_id", ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("camera", String(120), nullable=False),
    Column("data", Text, nullable=False),
    Column("created", BigInteger, nullable=False),
)
attempts = Table(
    "attempts", meta,
    Column("id", Integer, primary_key=True),
    Column("bucket", String(64), nullable=False),
    Column("at", BigInteger, nullable=False),
    Index("ix_attempts_bucket_at", "bucket", "at"),
)

_engine = None


def engine():
    """Connect on first use, so the site still loads if no database is configured."""
    global _engine
    if _engine is None:
        url = os.getenv("DATABASE_URL", "")
        if not url:
            if ON_VERCEL:
                raise HTTPException(503, "Accounts aren't set up on this deployment yet. The live demo works without one.")
            url = f"sqlite:///{Path(__file__).parent.parent.as_posix()}/local.db"
        url = re.sub(r"^postgres(ql)?://", "postgresql+psycopg://", url)
        if url.startswith("sqlite"):
            eng = create_engine(url)
            event.listen(eng, "connect", lambda c, _: c.execute("PRAGMA foreign_keys=ON"))
        else:
            # Serverless functions are short-lived; the provider's pooler does the pooling.
            eng = create_engine(url, poolclass=NullPool, connect_args={"prepare_threshold": None})
        meta.create_all(eng)
        _engine = eng
    return _engine


# --- passwords and sessions -------------------------------------------------

SCRYPT = {"n": 2**15, "r": 8, "p": 3, "maxmem": 64 * 1024 * 1024, "dklen": 32}


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}${hashlib.scrypt(password.encode(), salt=salt, **SCRYPT).hex()}"


def check_password(password: str, stored: str) -> bool:
    salt, digest = stored.split("$")
    actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), **SCRYPT)
    return hmac.compare_digest(actual.hex(), digest)


DUMMY_HASH = hash_password(secrets.token_hex(16))


def sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def start_session(db, response: Response, user_id: int) -> None:
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    db.execute(delete(sessions).where(sessions.c.expires < now))
    db.execute(insert(sessions).values(token=sha(token), user_id=user_id, expires=now + SESSION_SECONDS))
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, secure=ON_VERCEL, samesite="lax", path="/")


def limit(request: Request, action: str, who: str, most: int, window: int = 900) -> None:
    """Allow `most` tries per window. Stored in the database because functions share no memory."""
    bucket = sha(f"{action}:{who}")
    now = int(time.time())
    with engine().begin() as db:
        db.execute(delete(attempts).where(attempts.c.at < now - 3600))
        used = db.scalar(select(func.count()).select_from(attempts).where(attempts.c.bucket == bucket, attempts.c.at > now - window))
        if used < most:
            db.execute(insert(attempts).values(bucket=bucket, at=now))
    if used >= most:
        raise HTTPException(429, "Too many tries. Wait 15 minutes, then try again.")


def client_ip(request: Request) -> str:
    # Vercel sets x-real-ip itself, so visitors can't spoof it there.
    return (request.headers.get("x-real-ip") if ON_VERCEL else None) or (request.client.host if request.client else "?")


def current_user(request: Request) -> dict:
    token = request.cookies.get(COOKIE)
    if token:
        with engine().connect() as db:
            row = db.execute(
                select(users.c.id, users.c.email, users.c.name)
                .join(sessions, sessions.c.user_id == users.c.id)
                .where(sessions.c.token == sha(token), sessions.c.expires > int(time.time()))
            ).mappings().first()
        if row:
            return dict(row)
    raise HTTPException(401, "Sign in to continue.")


@app.middleware("http")
async def same_origin(request: Request, call_next):
    """Second CSRF layer on top of SameSite cookies: browsers can't forge Sec-Fetch-Site."""
    if request.method not in ("GET", "HEAD") and request.headers.get("sec-fetch-site", "same-origin") != "same-origin":
        return Response('{"detail":"Cross-site request blocked."}', 403, media_type="application/json")
    response = await call_next(request)
    response.headers.setdefault("Cache-Control", "no-store")
    return response


# --- routes -------------------------------------------------------------------


class Login(BaseModel):
    email: str = Field(max_length=254, pattern=r"^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$")
    password: str = Field(max_length=128)


class Signup(Login):
    name: str = Field(min_length=1, max_length=60, pattern=r"\S")
    password: str = Field(min_length=10, max_length=128)


class Report(BaseModel):
    camera: str = Field(min_length=1, max_length=120)
    data: dict


def public(user) -> dict:
    return {"email": user["email"], "name": user["name"]}


@app.post("/api/auth/signup", status_code=201)
def signup(body: Signup, request: Request, response: Response):
    limit(request, "signup", client_ip(request), 10)
    user = {"email": body.email.strip().lower(), "name": body.name.strip()}
    try:
        with engine().begin() as db:
            made = db.execute(insert(users).values(**user, password=hash_password(body.password), created=int(time.time())))
            start_session(db, response, made.inserted_primary_key[0])
    except IntegrityError:
        raise HTTPException(409, "That email already has an account. Sign in instead.")
    return user


@app.post("/api/auth/login")
def login(body: Login, request: Request, response: Response):
    email = body.email.strip().lower()
    limit(request, "login-ip", client_ip(request), 30)
    limit(request, "login", f"{email}:{client_ip(request)}", 8)
    with engine().begin() as db:
        user = db.execute(select(users).where(users.c.email == email)).mappings().first()
        # Always hash, so response time doesn't reveal which emails exist.
        valid = check_password(body.password, user["password"] if user else DUMMY_HASH)
        if not (user and valid):
            raise HTTPException(401, "Email or password is incorrect.")
        start_session(db, response, user["id"])
    return public(user)


@app.post("/api/auth/logout", status_code=204)
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        with engine().begin() as db:
            db.execute(delete(sessions).where(sessions.c.token == sha(token)))
    response.delete_cookie(COOKIE, path="/")


@app.get("/api/auth/me")
def me(request: Request):
    """Null rather than 401 when signed out: that's a normal state, not an error."""
    if not request.cookies.get(COOKIE):
        return None
    try:
        return public(current_user(request))
    except HTTPException:
        return None


@app.delete("/api/auth/me", status_code=204)
def delete_account(response: Response, user=Depends(current_user)):
    with engine().begin() as db:
        db.execute(delete(users).where(users.c.id == user["id"]))
    response.delete_cookie(COOKIE, path="/")


@app.get("/api/reports")
def list_reports(user=Depends(current_user)):
    with engine().connect() as db:
        rows = db.execute(select(reports).where(reports.c.user_id == user["id"]).order_by(reports.c.id.desc())).mappings()
        return [{"id": r["id"], "camera": r["camera"], "created": r["created"], "data": json.loads(r["data"])} for r in rows]


@app.post("/api/reports", status_code=201)
def save_report(body: Report, user=Depends(current_user)):
    data = json.dumps(body.data)
    if len(data) > 100_000:
        raise HTTPException(413, "That report is too large to save.")
    with engine().begin() as db:
        have = db.scalar(select(func.count()).select_from(reports).where(reports.c.user_id == user["id"]))
        if have >= MAX_REPORTS:
            raise HTTPException(409, f"You have {MAX_REPORTS} saved reports. Delete one to save another.")
        made = db.execute(insert(reports).values(user_id=user["id"], camera=body.camera, data=data, created=int(time.time())))
    return {"id": made.inserted_primary_key[0]}


@app.delete("/api/reports/{report_id}", status_code=204)
def delete_report(report_id: int, user=Depends(current_user)):
    with engine().begin() as db:
        gone = db.execute(delete(reports).where(reports.c.id == report_id, reports.c.user_id == user["id"]))
    if not gone.rowcount:
        raise HTTPException(404, "That report no longer exists.")


SINGAPORE = {"2701", "2702", "2704", "4703", "4712", "4713"}


def fetch(url: str):
    # data.gov.sg refuses Python's default client name, so say who is asking.
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "smart-traffic-demo/3.0"}), timeout=6)


@app.get("/api/still/{camera_id}")
def still(camera_id: str):
    """Relay a Singapore LTA image. Only fixed cameras and the official image host are reachable."""
    if camera_id not in SINGAPORE:
        raise HTTPException(404, "Unknown camera.")
    try:
        with fetch("https://api.data.gov.sg/v1/transport/traffic-images") as r:
            cameras = json.load(r)["items"][0]["cameras"]
        url = next(c["image"] for c in cameras if c["camera_id"] == camera_id)
        if not url.startswith("https://images.data.gov.sg/"):
            raise ValueError("unexpected image host")
        with fetch(url) as r:
            image = r.read(4_000_000)
    except Exception:
        raise HTTPException(502, "Singapore's camera service didn't answer.")
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=15, s-maxage=20"})
