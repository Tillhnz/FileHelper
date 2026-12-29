"""Zwei-Faktor-Anmeldung: Einrichten, Anmelden, Wiederherstellung, Notausgang."""
from __future__ import annotations

import base64
import os
import subprocess
import sys
import time

import pytest

from backend import twofa
from test_api import ROOT_DIR, Client, server  # noqa: F401 – eigener Server für diese Datei

PW = "geheim123"


def test_rfc6238_vectors():
    secret = base64.b32encode(b"12345678901234567890").decode()
    for t, code in ((59, "287082"), (1111111109, "081804"), (1234567890, "005924"), (20000000000, "353130")):
        assert twofa.code_at(secret, t // 30) == code


def _code(secret: str, offset: int = 0) -> str:
    return twofa.code_at(secret, int(time.time()) // 30 + offset)


def _login(url, name, code=None, pw=PW):
    c = Client(url)
    body = {"username": name, "password": pw, **({"code": code} if code is not None else {})}
    st, r = c.json("POST", "/api/login", body)
    return c, st, r


@pytest.fixture
def account(server, request):  # noqa: F811
    """Frisches Konto mit eingeschalteter 2FA."""
    admin = Client(server["url"]).login()
    name = request.node.name[5:30]
    assert admin.json("POST", "/api/users", {"name": name, "password": PW})[0] == 200
    c = Client(server["url"]).login(name)
    other = Client(server["url"]).login(name)
    assert c.json("POST", "/api/me/2fa/setup", {"password": "falsch"})[0] == 400
    st, s = c.json("POST", "/api/me/2fa/setup", {"password": PW})
    assert st == 200 and s["secret"] in s["uri"] and len(s["qr"]) == len(s["qr"][0])
    assert _login(server["url"], name)[1] == 200  # noch nicht bestätigt, also noch kein Code nötig
    assert c.json("POST", "/api/me/2fa/enable", {"code": "abc"})[0] == 400
    st, r = c.json("POST", "/api/me/2fa/enable", {"code": _code(s["secret"], -1)})
    assert st == 200 and len(set(r["recovery"])) == 10
    assert c.json("GET", "/api/me")[1]["recovery_left"] == 10
    assert other.json("GET", "/api/me")[0] == 401  # alte Anmeldungen ohne Code sind ungültig
    return {"url": server["url"], "name": name, "secret": s["secret"], "recovery": r["recovery"], "client": c, "admin": admin}


def test_login_needs_code(account):
    c, st, r = _login(account["url"], account["name"])
    assert st == 401 and r["twofa"] is True and not list(c.jar)
    assert c.json("GET", "/api/shares")[0] == 401
    _c, st, r = _login(account["url"], account["name"], pw="falsch")
    assert st == 401 and "twofa" not in r  # verrät ohne Passwort nichts
    code = _code(account["secret"])
    c, st, r = _login(account["url"], account["name"], code)
    assert st == 200 and r["user"]["twofa"] is True and "totp" not in str(r)
    assert c.json("GET", "/api/shares")[0] == 200
    assert _login(account["url"], account["name"], code)[1] == 401  # jeder Code nur einmal


def test_recovery_and_disable(account):
    first, second, third = account["recovery"][:3]
    assert _login(account["url"], account["name"], first.upper())[1] == 200
    assert _login(account["url"], account["name"], first)[1] == 401
    c = account["client"]
    assert c.json("POST", "/api/me/2fa/recovery", {"password": PW, "code": "000"})[0] == 400
    st, r = c.json("POST", "/api/me/2fa/recovery", {"password": PW, "code": second})
    assert st == 200 and len(r["recovery"]) == 10
    assert _login(account["url"], account["name"], third)[1] == 401  # alte Codes gelten nicht mehr
    assert c.json("POST", "/api/me/2fa/disable", {"password": "falsch", "code": r["recovery"][0]})[0] == 400
    assert c.json("POST", "/api/me/2fa/disable", {"password": PW, "code": r["recovery"][0]})[0] == 200
    assert _login(account["url"], account["name"])[1] == 200


def test_too_many_codes(account):
    for _ in range(10):
        assert _login(account["url"], account["name"], "abcdef")[1] == 401
    assert _login(account["url"], account["name"], _code(account["secret"]))[1] == 429


def test_admin_reset(account):
    admin, name = account["admin"], account["name"]
    assert account["client"].json("DELETE", f"/api/users/{name}/2fa")[0] == 403
    assert admin.json("DELETE", "/api/users/till/2fa")[0] == 400
    assert next(u for u in admin.json("GET", "/api/users")[1]["users"] if u["name"] == name)["twofa"] is True
    assert admin.json("DELETE", f"/api/users/{name}/2fa")[0] == 200
    assert _login(account["url"], name)[1] == 200


def test_mac_sync_without_code(server):  # noqa: F811
    """Ein verbundener Mac liefert weiter ab, wenn sein Besitzer 2FA einschaltet."""
    c = Client(server["url"]).login()
    (server["root"] / "Dokumente" / "3D").mkdir(exist_ok=True)
    assert c.json("PUT", "/api/library/settings", {"target": {"share": "Dokumente", "path": "3D"}})[0] == 200
    auth = {"Authorization": f"Bearer {c.json('POST', '/api/library/devices', {'name': 'Mac2FA'})[1]['token']}"}
    secret = c.json("POST", "/api/me/2fa/setup", {"password": PW})[1]["secret"]
    codes = c.json("POST", "/api/me/2fa/enable", {"code": _code(secret)})[1]["recovery"]
    mac, now = Client(server["url"]), int(time.time())
    assert mac.req("POST", "/api/sync/plan", raw=f"5\t{now}\ta.stl\n".encode(), headers=auth)[2] == b"1\n"
    assert mac.req("PUT", f"/api/sync/file?size=5&mtime={now}&path=a.stl", raw=b"solid", headers=auth)[0] == 200
    assert mac.req("POST", "/api/sync/done", raw=b"", headers=auth)[0] == 200
    assert c.json("POST", "/api/me/2fa/disable", {"password": PW, "code": codes[0]})[0] == 200


def test_cli_off(tmp_path):
    env = {**os.environ, "FH_STATE_DIR": str(tmp_path)}

    def run(*args):
        return subprocess.run([sys.executable, *args], cwd=ROOT_DIR, env=env, capture_output=True, text=True)
    r = run("-c", "from backend import store, twofa; store.set_user('till', password='geheim123', admin=True); "
            "s = twofa.begin('till')['secret']; import time; assert twofa.enable('till', twofa.code_at(s, int(time.time()) // 30))")
    assert r.returncode == 0, r.stderr
    assert "2FA" in run("-m", "backend.cli", "users").stdout
    assert "ausgeschaltet" in run("-m", "backend.cli", "2fa-off", "till").stdout
    assert "2FA" not in run("-m", "backend.cli", "users").stdout
    assert run("-m", "backend.cli", "2fa-off", "niemand").returncode == 1
