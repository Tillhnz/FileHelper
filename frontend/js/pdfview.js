// ===========================================================================
// PDF-Betrachter mit PDF.js – für Handys und Tablets, deren Browser PDFs nicht
// selbst in einer Seite anzeigen können (z. B. Chrome auf Android).
// Seiten werden erst gezeichnet, wenn sie in Sichtweite kommen; große Dateien werden
// stückweise geladen (der Server kann Range-Anfragen).
// ===========================================================================
import { h, icon, clear, bytes } from "./core.js";

const BASE = "/static/vendor/pdfjs/";
let libPromise = null;

function loadLib() {
  if (!libPromise) {
    libPromise = import(BASE + "pdf.min.mjs").then((lib) => {
      if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = BASE + "pdf.worker.min.mjs";
      return lib;
    }).catch(() => { libPromise = null; throw new Error("Der PDF-Betrachter ist nicht installiert. Im Container „filehelper update“ ausführen."); });
  }
  return libPromise;
}

/** Braucht dieses Gerät PDF.js? (Am Rechner kann der Browser PDFs meist selbst – mit Suche & Co.) */
export function needsPdfJs() {
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  return coarse || navigator.pdfViewerEnabled === false;
}

export function openPdf(container, { url, size }) {
  let destroyed = false, doc = null, task = null, zoom = 1, baseWidth = 0;
  const pagesEl = h("div", { class: "pdfv-pages" });
  const scroller = h("div", { class: "pdfv-scroll" }, pagesEl);
  const status = h("div", { class: "pdfv-status" }, icon("spinner", "spin lg"), h("div", { class: "pdfv-msg" }, "PDF wird geladen …"));
  const pageInfo = h("span", { class: "pdfv-page" }, "");
  const zoomInfo = h("button", { class: "btn sm", title: "Auf Breite anpassen" }, "100 %");
  const tools = h("div", { class: "pdfv-tools hidden" },
    pageInfo,
    h("button", { class: "btn sm icon", title: "Verkleinern", onclick: () => setZoom(zoom / 1.25) }, icon("minus", "sm")),
    zoomInfo,
    h("button", { class: "btn sm icon", title: "Vergrößern", onclick: () => setZoom(zoom * 1.25) }, icon("plus", "sm")));
  zoomInfo.addEventListener("click", () => setZoom(1));
  const root = h("div", { class: "pdfv" }, scroller, status, tools);
  clear(container).append(root);
  const setMsg = (t) => { const m = status.querySelector(".pdfv-msg"); if (m) m.textContent = t; };
  const fail = (t) => { clear(status).append(icon("alert", "lg"), h("div", { class: "pdfv-msg" }, t)); status.classList.add("error"); status.classList.remove("hidden"); };

  const pages = []; // { el, canvas, num, w, h (PDF-Einheiten), rendered, task }
  let io = null, ro = null;
  const rendered = new Set();

  (async () => {
    let lib;
    try { lib = await loadLib(); } catch (e) { if (!destroyed) fail(e.message); return; }
    if (destroyed) return;
    task = lib.getDocument({
      url, withCredentials: true, isEvalSupported: false, disableAutoFetch: true, rangeChunkSize: 1 << 20,
      cMapUrl: BASE + "cmaps/", cMapPacked: true, standardFontDataUrl: BASE + "standard_fonts/",
    });
    task.onProgress = ({ loaded, total }) => { const t = total || size; if (t) setMsg(`PDF wird geladen … ${Math.min(100, Math.floor((loaded / t) * 100))} %`); };
    try { doc = await task.promise; }
    catch (e) {
      if (destroyed) return;
      fail(e?.name === "PasswordException" ? "Dieses PDF ist mit einem Passwort geschützt. Bitte herunterladen und dort öffnen."
        : e?.name === "InvalidPDFException" ? "Die Datei ist kein gültiges PDF." : `PDF konnte nicht geladen werden${size ? ` (${bytes(size)})` : ""}: ${e?.message || e}`);
      return;
    }
    if (destroyed) { doc.destroy(); return; }
    // Platzhalter für alle Seiten – Größe der ersten Seite als Schätzung
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    for (let n = 1; n <= doc.numPages; n++) {
      const el = h("div", { class: "pdfv-pagebox", "data-n": n });
      pages.push({ el, num: n, w: vp.width, h: vp.height, canvas: null, rendered: 0, task: null, sized: n === 1 });
      pagesEl.append(el);
    }
    status.classList.add("hidden");
    tools.classList.remove("hidden");
    layout();
    io = new IntersectionObserver(onVisible, { root: scroller, rootMargin: "800px 0px" });
    pages.forEach(p => io.observe(p.el));
    ro = new ResizeObserver(() => { const w = measure(); if (Math.abs(w - baseWidth) > 4) layout(); });
    ro.observe(scroller);
    scroller.addEventListener("scroll", updatePageInfo, { passive: true });
    updatePageInfo();
  })();

  function measure() { return Math.max(200, Math.min(scroller.clientWidth - 16, 1100)); }

  function layout(keep) {
    baseWidth = measure();
    const anchor = keep || currentAnchor();
    for (const p of pages) {
      const w = baseWidth * zoom;
      p.el.style.width = `${w}px`;
      p.el.style.height = `${(w * p.h) / p.w}px`;
      if (p.rendered && p.rendered !== w) { p.rendered = 0; if (isNear(p)) render(p); }
    }
    zoomInfo.textContent = `${Math.round(zoom * 100)} %`;
    if (anchor) restoreAnchor(anchor);
  }

  // Beim Zoomen an derselben Stelle bleiben
  function currentAnchor() {
    if (!pages.length) return null;
    const top = scroller.scrollTop;
    const p = pages.find(x => x.el.offsetTop + x.el.offsetHeight > top) || pages[0];
    return { num: p.num, frac: (top - p.el.offsetTop) / Math.max(p.el.offsetHeight, 1), x: scroller.scrollLeft / Math.max(scroller.scrollWidth, 1) };
  }
  function restoreAnchor(a) {
    const p = pages[a.num - 1];
    if (!p) return;
    scroller.scrollTop = p.el.offsetTop + a.frac * p.el.offsetHeight;
    scroller.scrollLeft = a.x * scroller.scrollWidth;
  }

  function setZoom(z) {
    z = Math.min(Math.max(z, 0.5), 5);
    if (Math.abs(z - zoom) < 0.001) return;
    zoom = z;
    layout();
  }

  function isNear(p) {
    const r = p.el.getBoundingClientRect(), s = scroller.getBoundingClientRect();
    return r.bottom > s.top - 800 && r.top < s.bottom + 800;
  }

  function onVisible(entries) {
    for (const e of entries) {
      const p = pages[Number(e.target.dataset.n) - 1];
      if (e.isIntersecting) render(p);
    }
    // Speicher schonen: weit entfernte Seiten wieder freigeben
    if (rendered.size > 12) for (const p of [...rendered]) if (!isNear(p)) unrender(p);
  }

  function unrender(p) {
    p.task?.cancel?.();
    p.task = null;
    if (p.canvas) { p.canvas.width = 0; p.canvas.height = 0; p.canvas.remove(); p.canvas = null; }
    p.rendered = 0;
    rendered.delete(p);
  }

  async function render(p) {
    if (destroyed || !doc) return;
    const cssW = baseWidth * zoom;
    if (p.rendered === cssW || p.task) return;
    p.rendered = cssW;
    try {
      const page = await doc.getPage(p.num);
      if (destroyed) return;
      const vp1 = page.getViewport({ scale: 1 });
      if (!p.sized || vp1.width !== p.w || vp1.height !== p.h) {
        p.w = vp1.width; p.h = vp1.height; p.sized = true;
        p.el.style.height = `${(cssW * p.h) / p.w}px`;
      }
      // Auflösung begrenzen, damit Handys nicht der Speicher ausgeht
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let scale = (cssW / p.w) * dpr;
      const maxPx = 16e6;
      if (p.w * p.h * scale * scale > maxPx) scale = Math.sqrt(maxPx / (p.w * p.h));
      const vp = page.getViewport({ scale });
      const canvas = h("canvas", { class: "pdfv-canvas" });
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      p.task = page.render({ canvasContext: canvas.getContext("2d", { alpha: false }), viewport: vp });
      await p.task.promise;
      p.task = null;
      if (destroyed || p.rendered !== cssW) { canvas.width = 0; return; }
      if (p.canvas) { p.canvas.width = 0; p.canvas.remove(); }
      p.canvas = canvas;
      p.el.append(canvas);
      rendered.add(p);
    } catch (e) {
      p.task = null;
      if (e?.name !== "RenderingCancelledException") { p.rendered = 0; p.el.classList.add("error"); }
    }
  }

  function updatePageInfo() {
    if (!pages.length) return;
    const mid = scroller.scrollTop + scroller.clientHeight / 3;
    const p = pages.find(x => x.el.offsetTop + x.el.offsetHeight > mid) || pages[pages.length - 1];
    pageInfo.textContent = `${p.num} / ${pages.length}`;
  }

  // Zwei-Finger-Zoom (Handy): erst nur optisch skalieren, beim Loslassen scharf neu zeichnen
  let pinch = null;
  scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2 || !pages.length) return;
    const [a, b] = e.touches;
    const r = scroller.getBoundingClientRect();
    pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), mx: (a.clientX + b.clientX) / 2 - r.left, my: (a.clientY + b.clientY) / 2 - r.top, ratio: 1 };
    pagesEl.style.transformOrigin = `${scroller.scrollLeft + pinch.mx}px ${scroller.scrollTop + pinch.my}px`;
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const [a, b] = e.touches;
    pinch.ratio = Math.min(Math.max(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d, 0.5 / zoom), 5 / zoom);
    pagesEl.style.transform = `scale(${pinch.ratio})`;
  }, { passive: false });
  const endPinch = () => {
    if (!pinch) return;
    const { ratio, mx, my } = pinch;
    pinch = null;
    pagesEl.style.transform = "";
    // Punkt unter den Fingern festhalten
    const cx = scroller.scrollLeft + mx, cy = scroller.scrollTop + my;
    const old = zoom;
    zoom = Math.min(Math.max(zoom * ratio, 0.5), 5);
    layout({ num: 0 });
    const f = zoom / old;
    scroller.scrollLeft = cx * f - mx;
    scroller.scrollTop = cy * f - my;
  };
  scroller.addEventListener("touchend", (e) => { if (e.touches.length < 2) endPinch(); });
  scroller.addEventListener("touchcancel", endPinch);

  return {
    destroy() {
      destroyed = true;
      io?.disconnect(); ro?.disconnect();
      pages.forEach(unrender);
      try { task?.destroy(); } catch { /* egal */ }
      root.remove();
    },
  };
}
