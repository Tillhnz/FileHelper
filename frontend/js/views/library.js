// ===========================================================================
// 3D-Bibliothek: alle 3D-Modelle aus allen Freigaben als Karten mit Vorschaubild
// ===========================================================================
import {
  h, icon, clear, api, state, toast, errorToast, pageHead, empty, callout, loader, bytes, shortDate, relTime, select, plural,
  fileUrl, thumbUrl, joinPath, openMenu, openSheet, fileIcon,
} from "../core.js";
import * as A from "../actions.js";
import { MODEL_EXTS, snapshotModel } from "../model3d.js";

const CAD_EXTS = ["sc", "solidcraft", "scprt", "scasm"];
const OPEN_ORDER = [...CAD_EXTS, "step", "stp", "3mf", "stl", "igs", "iges"]; // womit SolidCraft am besten weiterarbeitet
const VIEW_ORDER = ["3mf", "stl", "step", "stp", "obj", "igs", "iges"]; // was die 3D-Ansicht am schnellsten zeigt
const THUMB_ORDER = [...CAD_EXTS, "3mf", "stl", "obj", "step", "stp", "igs", "iges"];
const SNAP_LIMIT = { stl: 80e6, obj: 40e6, "3mf": 40e6, step: 25e6, stp: 25e6, igs: 25e6, iges: 25e6 };
const PAGE = 60;

const pick = (m, order) => order.map(e => m.files.find(f => f.ext === e)).find(Boolean) || null;
const pathOf = (m, f) => joinPath(m.folder, f.name);
const isMac = /Mac/.test(navigator.platform || "") && !(navigator.maxTouchPoints > 1);
const shareLabel = (name) => state.shares.find(s => s.name === name)?.label || name;
const inFolder = (m, folder) => m.folder.toLowerCase().split("/").includes(folder.toLowerCase());
const title = (m) => m.name.replace(/[_+]+/g, " ").trim() || m.name;

// Modelle ohne eingebautes Bild zeichnet der Browser selbst – eins nach dem anderen, nur was gerade zu sehen ist
let queue = [], busy = false;
async function work() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    queue.sort((a, b) => a.f.size - b.f.size); // kleine zuerst, große STEP-Dateien halten sonst alle auf
    const { m, f, img, fail } = queue.shift();
    if (!img.isConnected) continue;
    try {
      const blob = await snapshotModel({ url: fileUrl(m.share, pathOf(m, f)), ext: f.ext, size: f.size });
      img.addEventListener("load", () => URL.revokeObjectURL(img.src), { once: true });
      img.src = URL.createObjectURL(blob);
      if (!state.user?.readonly) {
        fetch(`/api/library/snapshot?${new URLSearchParams({ share: m.share, path: pathOf(m, f) })}`,
          { method: "POST", headers: { "X-FileHelper": "1" }, credentials: "same-origin", body: blob }).catch(() => {});
      }
    } catch { fail(); }
  }
  busy = false;
}

function preview(m, size = 512) {
  const box = h("div", { class: "lib-thumb" });
  const none = () => clear(box).append(fileIcon({ kind: "model" }, { size: 64 }));
  const candidates = THUMB_ORDER.map(e => m.files.find(f => f.ext === e)).filter(Boolean);
  let i = 0;
  const img = h("img", { alt: "", loading: "lazy", decoding: "async" });
  const next = () => {
    const f = candidates[i++];
    if (f) { img.src = thumbUrl(m.share, pathOf(m, f), size) + `&v=${f.mtime}`; return; }
    img.removeEventListener("error", next);
    const own = VIEW_ORDER.map(e => m.files.find(x => x.ext === e)).find(x => x && x.size <= (SNAP_LIMIT[x.ext] || 0)
      && !(state.features?.step === false && /^(st(e?)p|ige?s)$/.test(x.ext)));
    if (!own) return none();
    queue.push({ m, f: own, img, fail: none });
    work();
  };
  img.addEventListener("error", next);
  if (!candidates.length) none(); else { box.append(img); next(); }
  return box;
}

function openInSolidCraft(m) {
  const f = pick(m, OPEN_ORDER);
  if (m.device && isMac) {
    location.href = "filehelper://open?path=" + encodeURIComponent(joinPath(m.origin, f.name));
    toast("SolidCraft wird geöffnet", "Geöffnet wird das Original auf deinem Mac. Passiert nichts, ist der Abgleich auf diesem Mac noch nicht eingerichtet.", "info");
  } else {
    A.download({ share: m.share, path: m.folder }, [f]);
    toast("Wird heruntergeladen", `Öffne „${f.name}“ danach mit SolidCraft.`, "info");
  }
}

function openDetail(m) {
  const ctx = { share: m.share, path: m.folder, writable: false };
  let view = null;
  openSheet((sheet, close) => {
    const stage = h("div", { class: "lib-stage" }, preview(m, 1024));
    const f3d = pick(m, VIEW_ORDER.filter(e => MODEL_EXTS.has(e)));
    const btn3d = f3d ? h("button", { class: "btn lib-3d", onclick: async () => {
      const { openModel } = await import("../model3d.js");
      clear(stage);
      view = openModel(stage, { url: fileUrl(m.share, pathOf(m, f3d)), ext: f3d.ext, size: f3d.size });
    } }, icon("box", "sm"), "In 3D drehen") : null;
    if (btn3d) stage.append(btn3d);
    sheet.append(
      h("div", { class: "row", style: { alignItems: "flex-start" } }, h("h2", { style: { flex: 1, wordBreak: "break-word" } }, title(m)),
        h("button", { class: "btn icon sm ghost", "aria-label": "Schließen", onclick: () => close() }, icon("x", "sm"))),
      h("p", { class: "sheet-sub" }, [shareLabel(m.share), ...m.folder.split("/").filter(Boolean)].join(" › ")),
      stage,
      h("div", { class: "action-bar", style: { margin: "14px 0" } },
        pick(m, OPEN_ORDER) ? h("button", { class: "btn primary", onclick: () => openInSolidCraft(m) }, icon("external", "sm"), "In SolidCraft öffnen") : null,
        h("a", { class: "btn", href: `#/f/${[m.share, ...m.folder.split("/").filter(Boolean)].map(encodeURIComponent).join("/")}`, onclick: () => close() }, icon("folder", "sm"), "Ordner zeigen")),
      h("div", { class: "card pad-0 flat" }, h("div", { class: "list" }, m.files.map(f => h("div", { class: "list-item" },
        h("span", { class: "badge accent" }, f.ext.toUpperCase()),
        h("div", { class: "grow" }, h("div", { class: "title" }, f.name), h("div", { class: "meta" }, `${bytes(f.size)} · ${shortDate(f.mtime)}`)),
        !state.user.readonly ? h("button", { class: "btn icon sm ghost", title: "Link teilen", onclick: () => A.shareLink(ctx, f) }, icon("link", "sm")) : null,
        h("button", { class: "btn icon sm ghost", title: "Herunterladen", onclick: () => A.download(ctx, [f]) }, icon("download", "sm")))))));
  }, { wide: true, onClose: () => view?.destroy() });
}

export async function renderLibrary({ el, page }) {
  const scanBtn = h("button", { class: "btn" }, icon("refresh", "sm"), "Neu suchen");
  const head = pageHead("3D-Bibliothek", "Alle 3D-Modelle aus deinen Freigaben.", [scanBtn]);
  const sub = head.querySelector("p");
  const body = h("div", null, loader());
  el.append(head, body);

  let data, seen = "", alive = true, timer = null;
  let filter = { q: "", chip: "all", sort: "new" }, shown = PAGE;
  try { filter = { ...filter, ...JSON.parse(sessionStorage.getItem("fh-library") || "{}") }; } catch { /* */ }
  page.cleanup.push(() => { alive = false; clearTimeout(timer); queue = []; });

  const chips = h("div", { class: "chips", style: { marginBottom: "14px" } });
  const grid = h("div", { class: "lib-grid" });
  const more = h("div", { style: { textAlign: "center", marginTop: "18px" } });
  const notes = h("div");
  const search = h("input", { class: "input", type: "search", placeholder: "Modell oder Ordner suchen", value: filter.q, oninput: (e) => { filter.q = e.target.value; shown = PAGE; draw(); } });
  const sort = select([{ value: "new", label: "Neueste zuerst" }, { value: "name", label: "Name" }, { value: "size", label: "Größe" }], filter.sort,
    { style: { width: "auto", height: "40px" }, onchange: (e) => { filter.sort = e.target.value; draw(); } });
  const tools = h("div", { class: "toolbar" }, h("div", { class: "input-wrap search" }, icon("search", "sm"), search), sort);

  const tests = {
    all: () => true,
    cad: (m) => m.files.some(f => CAD_EXTS.includes(f.ext)),
    print: (m) => m.files.some(f => f.ext === "3mf" || f.ext === "stl"),
    step: (m) => m.files.some(f => f.ext === "step" || f.ext === "stp"),
  };
  function chipList() {
    const list = [["all", "Alle"], ...data.collections.map((c, i) => [`c${i}`, c.name]), ["cad", "SolidCraft"], ["print", "Druckbar"], ["step", "STEP"]];
    data.collections.forEach((c, i) => { tests[`c${i}`] = (m) => inFolder(m, c.folder); });
    return list.map(([key, label]) => ({ key, label, n: data.models.filter(tests[key]).length })).filter(c => c.key === "all" || c.n);
  }

  function card(m) {
    const menu = h("button", { class: "btn icon sm t-more", "aria-label": "Mehr", onclick: (e) => {
      e.stopPropagation();
      openMenu(menu, [
        pick(m, OPEN_ORDER) ? { icon: "external", label: "In SolidCraft öffnen", onClick: () => openInSolidCraft(m) } : null,
        ...m.files.map(f => ({ icon: "download", label: `${f.ext.toUpperCase()} herunterladen`, onClick: () => A.download({ share: m.share, path: m.folder }, [f]) })),
      ]);
    } }, icon("more", "sm"));
    return h("div", { class: "lib-card", role: "button", tabindex: "0", onclick: () => openDetail(m),
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openDetail(m); } } },
      preview(m), menu,
      h("div", { class: "lib-body" }, h("div", { class: "lib-name", title: m.name }, title(m)),
        h("div", { class: "lib-meta" }, m.folder.split("/").pop() || shareLabel(m.share)),
        h("div", { class: "lib-foot" }, m.files.map(f => h("span", { class: "badge" }, f.ext.toUpperCase())), h("span", { class: "spacer" }), h("span", { class: "muted small" }, shortDate(m.mtime).split(",")[0]))));
  }

  function draw() {
    try { sessionStorage.setItem("fh-library", JSON.stringify(filter)); } catch { /* */ }
    queue = [];
    const list = chipList();
    if (!list.some(c => c.key === filter.chip)) filter.chip = "all";
    clear(chips).append(list.map(c => h("button", { class: `chip ${c.key === filter.chip ? "active" : ""}`, onclick: () => { filter.chip = c.key; shown = PAGE; draw(); } }, `${c.label} ${c.n.toLocaleString("de-DE")}`)));
    const words = filter.q.toLowerCase().split(/\s+/).filter(Boolean);
    const total = (m) => m.files.reduce((s, f) => s + f.size, 0);
    const hits = data.models.filter(tests[filter.chip]).filter(m => { const t = `${m.folder} ${m.name}`.toLowerCase(); return words.every(w => t.includes(w)); })
      .sort(filter.sort === "name" ? (a, b) => a.name.localeCompare(b.name, "de", { numeric: true }) : filter.sort === "size" ? (a, b) => total(b) - total(a) : (a, b) => b.mtime - a.mtime);
    clear(grid).append(hits.slice(0, shown).map(card));
    clear(more);
    if (!hits.length) more.append(empty("search", "Nichts gefunden", "Versuch einen anderen Suchbegriff oder Filter."));
    else if (hits.length > shown) more.append(h("button", { class: "btn", onclick: () => { shown += PAGE; draw(); } }, `Weitere anzeigen (${(hits.length - shown).toLocaleString("de-DE")})`));
  }

  function status() {
    sub.textContent = data.scanning ? `Ordner werden durchsucht … bisher ${plural(data.models.length, "Modell", "Modelle")}`
      : `${plural(data.models.length, "Modell", "Modelle")}${data.scanned ? ` · zuletzt gesucht ${relTime(data.scanned)}` : ""}`;
    scanBtn.disabled = data.scanning;
    clear(notes);
    if (data.unreachable.length) notes.append(callout("warn", "Nicht erreichbar", `${data.unreachable.map(shareLabel).join(", ")} – gezeigt wird der letzte bekannte Stand.`));
    else if (!data.complete && !data.scanning) notes.append(callout("info", null, "Einzelne Ordner konnten nicht gelesen werden (keine Berechtigung)."));
    if (!data.devices && state.user.admin) notes.append(h("div", { class: "callout", style: { marginBottom: "14px" } }, icon("monitor"),
      h("div", null, h("strong", null, "Modelle von deinem Mac fehlen noch?"), h("p", null, "Unter ", h("a", { href: "#/settings" }, "Einstellungen → 3D-Bibliothek"), " verbindest du den Mac. Danach landen neue Modelle, auch aus SolidCraft, von selbst hier."))));
  }

  async function load() {
    clearTimeout(timer);
    let fresh;
    try { fresh = await api("/library"); } catch (e) { if (alive && !data) clear(body).append(callout("bad", "Laden fehlgeschlagen", e.message)); return; }
    if (!alive) return;
    const print = JSON.stringify(fresh.models), changed = print !== seen;
    seen = print;
    const first = !data;
    data = fresh;
    for (const m of data.models) m.files.sort((x, y) => THUMB_ORDER.indexOf(x.ext) - THUMB_ORDER.indexOf(y.ext));
    if (first) clear(body).append(notes, tools, chips, grid, more);
    status();
    if (changed) {
      if (data.models.length) { tools.hidden = false; draw(); }
      else {
        tools.hidden = true;
        clear(chips); clear(grid); clear(more).append(data.scanning ? loader() : empty("box", "Noch keine 3D-Modelle", "Gesucht wird nach STL, 3MF, STEP, IGES, OBJ und SolidCraft-Dateien in allen Freigaben."));
      }
    } else if (!data.models.length && !data.scanning) clear(more).append(empty("box", "Noch keine 3D-Modelle", "Gesucht wird nach STL, 3MF, STEP, IGES, OBJ und SolidCraft-Dateien in allen Freigaben."));
    if (data.scanning) timer = setTimeout(load, 2000);
  }
  scanBtn.addEventListener("click", async () => {
    scanBtn.disabled = true;
    try { await api("/library/scan", { method: "POST" }); await load(); } catch (e) { errorToast(e); scanBtn.disabled = false; }
  });
  await load();
}
