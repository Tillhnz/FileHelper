"""Zwei-Faktor-Anmeldung: Codes aus einer Authenticator-App (TOTP, RFC 6238) und Wiederherstellungscodes.

Beim Benutzer gespeichert:
  totp          {"secret", "since", "last", "recovery"}   aktiv
  totp_pending  {"secret", "exp"}                         eingerichtet, aber noch nicht mit einem Code bestätigt
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import struct
import time
import urllib.parse

import segno

from . import store
from .fsops import FsError

STEP = 30
WINDOW = 1  # eine Stufe davor/danach gilt auch, falls die Uhren leicht auseinanderlaufen
PENDING_TTL = 900
RECOVERY_COUNT = 10
ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # ohne leicht verwechselbare Zeichen


def code_at(secret: str, step: int) -> str:
    digest = hmac.new(base64.b32decode(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    pos = digest[-1] & 15
    return f"{(struct.unpack('>I', digest[pos:pos + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def _match(secret: str, code: str, after: int = 0) -> int | None:
    """Zeitstufe, zu der der Code passt. Stufen bis `after` sind schon benutzt und gelten nicht mehr."""
    if not re.fullmatch(r"[0-9]{6}", code):
        return None
    now = int(time.time()) // STEP
    found = None
    for step in range(now - WINDOW, now + WINDOW + 1):
        if hmac.compare_digest(code_at(secret, step), code) and step > after:
            found = step
    return found


def _hash(code: str) -> str:
    # Die Codes sind zufällig und lang genug, ein langsames Verfahren wie bei Passwörtern ist nicht nötig
    return hashlib.sha256(code.encode()).hexdigest()


def _new_recovery() -> tuple[list[str], list[str]]:
    raw = ["".join(secrets.choice(ALPHABET) for _ in range(10)) for _ in range(RECOVERY_COUNT)]
    return [f"{c[:5]}-{c[5:]}" for c in raw], [_hash(c) for c in raw]


def active(u: dict | None) -> bool:
    return bool(u and u.get("totp"))


def begin(name: str) -> dict:
    secret = base64.b32encode(secrets.token_bytes(20)).decode()
    with store._lock:
        store.get_user(name)["totp_pending"] = {"secret": secret, "exp": int(time.time()) + PENDING_TTL}
        store.save()
    uri = f"otpauth://totp/{urllib.parse.quote(f'FileHelper:{name}')}?secret={secret}&issuer=FileHelper"
    qr = ["".join("1" if cell else "0" for cell in row) for row in segno.make(uri, error="m", micro=False).matrix]
    return {"secret": secret, "uri": uri, "qr": qr}


def enable(name: str, code: str) -> list[str] | None:
    """Erst ein gültiger Code schaltet 2FA ein. Alle bisherigen Anmeldungen werden ungültig."""
    with store._lock:
        u = store.get_user(name)
        pending = u.get("totp_pending")
        if not pending or pending["exp"] < time.time():
            raise FsError(400, "Die Einrichtung ist abgelaufen. Bitte noch einmal beginnen.")
        step = _match(pending["secret"], re.sub(r"\s", "", code))
        if step is None:
            return None
        codes, hashes = _new_recovery()
        u["totp"] = {"secret": pending["secret"], "since": int(time.time()), "last": step, "recovery": hashes}
        u.pop("totp_pending", None)
        u["ver"] = int(u.get("ver", 1)) + 1
        store.save()
        return codes


def verify(name: str, code: str) -> bool:
    """App-Code oder Wiederherstellungscode prüfen. Beide gelten nur ein einziges Mal."""
    with store._lock:
        u = store.get_user(name)
        if not active(u):
            return False
        t = u["totp"]
        clean = re.sub(r"[\s-]", "", code).lower()
        step = _match(t["secret"], clean, t.get("last", 0))
        if step is not None:
            t["last"] = step
        elif len(clean) == 10 and _hash(clean) in t["recovery"]:
            t["recovery"].remove(_hash(clean))
        else:
            return False
        store.save()
        return True


def renew_recovery(name: str) -> list[str]:
    with store._lock:
        codes, hashes = _new_recovery()
        store.get_user(name)["totp"]["recovery"] = hashes
        store.save()
        return codes


def disable(name: str) -> bool:
    with store._lock:
        u = store.get_user(name)
        found = u.pop("totp", None) is not None
        u.pop("totp_pending", None)
        store.save()
        return found
