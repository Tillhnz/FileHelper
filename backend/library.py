"""3D-Bibliothek: findet alle 3D-Modelle in den Freigaben und nimmt Modelle vom Mac entgegen.

Das Durchsuchen liest nur Namen, Größe und Datum – vorhandene Dateien werden nie verändert.
Der Abgleich vom Mac (mac/filehelper-sync.sh) schreibt ausschließlich in den eingestellten Zielordner.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import threading
import time
import unicodedata

from . import fsops, store
from .fsops import FsError

INDEX_FILE = store.STATE_DIR / "library.json"
MAX_ITEMS = 50_000
RESCAN_SECONDS = float(os.environ.get("FH_LIBRARY_RESCAN_H", "6")) * 3600
DEFAULT_COLLECTIONS = [{"name": "Shop", "folder": "Online-Shop"}]

_lock = threading.Lock()
_index: dict | None = None
_pending: set[str] = set()
_running = False


def is_model(name: str) -> bool:
    return fsops.kind_of(name) == "model" and not fsops.is_hidden(name)


# ---------------------------------------------------------------------------
# Verzeichnis der Modelle
# ---------------------------------------------------------------------------
def _load() -> dict:
    global _index
    with _lock:
        if _index is None:
            try:
                data = json.loads(INDEX_FILE.read_text())
                _index = data if isinstance(data.get("shares"), dict) else {"shares": {}}
            except (OSError, ValueError, AttributeError):
                _index = {"shares": {}}  # nur ein Zwischenspeicher – wird neu aufgebaut
        return _index


def _save() -> None:
    with _lock:
        raw = json.dumps(_index, ensure_ascii=False, separators=(",", ":"))
    tmp = INDEX_FILE.with_suffix(".tmp")
    tmp.write_text(raw)
    os.replace(tmp, INDEX_FILE)


def scan_share(share: str) -> dict:
    root = fsops.share_root(share)
    os.scandir(root).close()  # nicht erreichbar → Fehler, der alte Stand bleibt erhalten
    items, stack, complete = [], [(root, "")], True
    while stack:
        cur, rel = stack.pop()
        try:
            with os.scandir(cur) as it:
                for e in it:
                    if fsops.is_hidden(e.name):
                        continue
                    sub = f"{rel}/{e.name}" if rel else e.name
                    try:
                        if e.is_dir(follow_symlinks=False):
                            stack.append((e.path, sub))
                        elif is_model(e.name) and e.is_file(follow_symlinks=False):
                            st = e.stat(follow_symlinks=False)
                            items.append([sub, st.st_size, int(st.st_mtime)])
                    except OSError:
                        complete = False
        except OSError:
            complete = False
        if len(items) >= MAX_ITEMS:
            complete = False
            break
    return {"ts": int(time.time()), "items": items, "complete": complete, "error": None}


def _worker() -> None:
    global _running
    while True:
        with _lock:
            if not _pending:
                _running = False
                return
            share = _pending.pop()
        try:
            result = scan_share(share)
        except (FsError, OSError):
            old = _load()["shares"].get(share, {"items": [], "complete": False})
            result = {**old, "ts": int(time.time()), "error": "nicht erreichbar"}
        with _lock:
            _index["shares"][share] = result
        try:
            _save()
        except OSError:
            pass


def scan(shares: list[str] | None = None) -> None:
    """Startet die Suche im Hintergrund (alle sichtbaren Freigaben oder nur die genannten)."""
    global _running
    _load()
    names = shares if shares is not None else [s["name"] for s in fsops.list_shares()]
    with _lock:
        _pending.update(names)
        if _running or not _pending:
            return
        _running = True
    threading.Thread(target=_worker, daemon=True).start()


def overview() -> dict:
    """Alle Modelle, gleichnamige Dateien eines Ordners (.sc, .3mf, .step …) zusammengefasst."""
    index = _load()
    visible = [s["name"] for s in fsops.list_shares()]
    now = time.time()
    stale = [n for n in visible if now - index["shares"].get(n, {}).get("ts", 0) > RESCAN_SECONDS]
    if stale:
        scan(stale)
    target = settings()["target"]
    devices = {d["folder"]: d["id"] for d in store.devices().values()}
    models: dict[tuple, dict] = {}
    unreachable, complete = [], True
    for share in visible:
        data = index["shares"].get(share)
        if not data:
            continue
        if data.get("error"):
            unreachable.append(share)
        complete = complete and data.get("complete", True)
        for rel, size, mtime in data["items"]:
            folder, _, name = rel.rpartition("/")
            stem = name.rsplit(".", 1)[0]
            m = models.get((share, folder, stem.lower()))
            if m is None:
                m = models[(share, folder, stem.lower())] = {"share": share, "folder": folder, "name": stem, "mtime": 0, "files": []}
                sub = _below_target(target, share, folder)
                if sub and sub[0] in devices:
                    m["device"] = devices[sub[0]]
                    m["origin"] = "/".join(sub[1:])
            m["files"].append({"name": name, "ext": fsops.ext_of(name), "size": size, "mtime": mtime})
            m["mtime"] = max(m["mtime"], mtime)
    with _lock:
        scanning = _running
    ts = [index["shares"][n]["ts"] for n in visible if n in index["shares"]]
    return {"models": list(models.values()), "scanning": scanning, "scanned": min(ts) if ts else None,
            "complete": complete, "unreachable": unreachable, "collections": settings()["collections"],
            "devices": len(devices)}


def _below_target(target: dict | None, share: str, folder: str) -> list[str] | None:
    if not target or target["share"] != share:
        return None
    base, parts = [p for p in target["path"].split("/") if p], [p for p in folder.split("/") if p]
    return parts[len(base):] if parts[:len(base)] == base else None


# ---------------------------------------------------------------------------
# Einstellungen
# ---------------------------------------------------------------------------
def settings() -> dict:
    s = store.settings().get("library") or {}
    return {"target": s.get("target"), "collections": s.get("collections", DEFAULT_COLLECTIONS)}


def save_settings(data: dict) -> dict:
    cur = settings()
    if "target" in data:
        t = data["target"]
        if t is not None:
            if not isinstance(t, dict):
                raise FsError(400, "Ungültiger Zielordner")
            _r, path, parts = fsops.resolve(t.get("share"), t.get("path", ""))
            if not os.path.isdir(path):
                raise FsError(400, "Das Ziel ist kein Ordner.")
            if not fsops._fs_info(path)["writable"]:
                raise FsError(403, "In diesen Ordner darf FileHelper nicht schreiben.")
            t = {"share": t["share"], "path": "/".join(parts)}
        cur["target"] = t
    if "collections" in data:
        cols = data["collections"]
        if not isinstance(cols, list) or len(cols) > 30:
            raise FsError(400, "Ungültige Sammlungen")
        clean = []
        for c in cols:
            name, folder = (str(c.get(k, "")).strip() if isinstance(c, dict) else "" for k in ("name", "folder"))
            if name and folder:
                clean.append({"name": name[:40], "folder": folder[:200]})
        cur["collections"] = clean
    store.set_setting("library", cur)
    return cur


# ---------------------------------------------------------------------------
# Verbundene Macs: eigener Schlüssel, der nur Modelle abliefern darf
# ---------------------------------------------------------------------------
def add_device(name: str, user: str) -> tuple[dict, str]:
    folder = unicodedata.normalize("NFC", name.strip())
    if not fsops.valid_name(folder) or fsops.is_hidden(folder) or not re.fullmatch(r"[\w .()-]{1,40}", folder):
        raise FsError(400, "Name: 1–40 Zeichen, nur Buchstaben, Zahlen, Leerzeichen, Punkt, - und _.")
    if any(d["folder"].lower() == folder.lower() for d in store.devices().values()):
        raise FsError(409, "Ein Gerät mit diesem Namen gibt es schon.")
    token = "fhs_" + secrets.token_urlsafe(32)
    dev = {"id": secrets.token_hex(6), "folder": folder, "user": user, "created": int(time.time()), "last_seen": None,
           "hash": hashlib.sha256(token.encode()).hexdigest()}
    store.save_device(dev)
    return dev, token


def device_by_token(token: str) -> dict | None:
    digest = hashlib.sha256(token.encode()).hexdigest()
    for d in store.devices().values():
        if secrets.compare_digest(d["hash"], digest):
            owner = store.get_user(d["user"])
            return d if owner and (owner.get("admin") or not owner.get("readonly")) else None
    return None


def public_device(d: dict) -> dict:
    return {k: d.get(k) for k in ("id", "folder", "user", "created", "last_seen")}


def sync_path(device: dict, rel: str) -> tuple[str, str]:
    """(Freigabe, Pfad) für eine Datei des Geräts. Nur 3D-Modelle, nur unterhalb des Geräte-Ordners."""
    target = settings()["target"]
    if not target:
        raise FsError(409, "Im FileHelper ist noch kein Zielordner für die 3D-Bibliothek eingestellt.")
    parts = fsops.clean_rel(unicodedata.normalize("NFC", rel))
    if not parts or not all(fsops.valid_name(p) and not fsops.is_hidden(p) for p in parts) or not is_model(parts[-1]):
        raise FsError(400, "Diese Datei gehört nicht in die 3D-Bibliothek.")
    return target["share"], "/".join([p for p in (target["path"], device["folder"]) if p] + parts)


def sync_plan(device: dict, text: str) -> list[int]:
    """Zeilen „Größe<Tab>Änderungszeit<Tab>Pfad“ → Nummern (ab 1) der Dateien, die fehlen oder sich geändert haben."""
    need = []
    for i, line in enumerate(text.split("\n"), 1):
        cols = line.split("\t", 2)
        if len(cols) != 3 or not cols[0].isdigit() or not cols[1].isdigit():
            continue
        try:
            share, rel = sync_path(device, cols[2])
            _r, path, _ = fsops.resolve(share, rel, must_exist=False)
        except FsError as e:
            if e.status == 400:
                continue
            raise
        try:
            st = os.stat(path)
            if st.st_size == int(cols[0]) and abs(st.st_mtime - int(cols[1])) <= 2:
                continue
        except (FileNotFoundError, NotADirectoryError):
            pass
        need.append(i)
    return need
