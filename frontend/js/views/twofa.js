// ===========================================================================
// Zwei-Faktor-Anmeldung: einrichten, Wiederherstellungscodes, ausschalten
// ===========================================================================
import { h, icon, clear, api, state, toast, errorToast, field, input, openSheet, callout, withBusy, copyText } from "../core.js";

/** Feld für den sechsstelligen Code; ruft onFull auf, sobald alle Ziffern da sind. */
export function codeInput(onFull) {
  const el = input({ class: "input code-input", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "7", placeholder: "000000" });
  let last = "";
  el.addEventListener("input", () => {
    const v = el.value.replace(/\D/g, "").slice(0, 6);
    el.value = v;
    if (v.length === 6 && v !== last) onFull?.();
    last = v;
  });
  return el;
}

function qrCode(rows) {
  const ns = "http://www.w3.org/2000/svg", quiet = 4, size = rows.length + quiet * 2;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", "qr");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR-Code für die Authenticator-App");
  svg.setAttribute("shape-rendering", "crispEdges");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", rows.flatMap((row, y) => [...row].map((c, x) => (c === "1" ? `M${x + quiet} ${y + quiet}h1v1h-1z` : ""))).join(""));
  svg.append(path);
  return svg;
}

export function drawTwofa(box) {
  const on = state.user.twofa, left = state.recoveryLeft;
  const redraw = () => drawTwofa(box);
  clear(box).append(h("div", { class: "card stack" },
    h("div", { class: "row wrap" },
      h("div", { style: { flex: 1, minWidth: "200px" } },
        h("div", { class: "row", style: { gap: "8px", fontWeight: 650 } }, "Code aus der Authenticator-App", h("span", { class: `badge ${on ? "ok" : ""}` }, on ? "Ein" : "Aus")),
        h("div", { class: "muted small" }, on ? `Beim Anmelden wird zusätzlich ein Code gefragt. Noch ${left} ${left === 1 ? "Wiederherstellungscode" : "Wiederherstellungscodes"} übrig.`
          : "Schützt dein Konto auch dann, wenn jemand dein Passwort kennt.")),
      on ? [h("button", { class: "btn", onclick: () => confirmSheet("recovery", redraw) }, icon("key", "sm"), "Neue Codes"),
        h("button", { class: "btn danger-ghost", onclick: () => confirmSheet("disable", redraw) }, "Ausschalten")]
        : h("button", { class: "btn primary", onclick: () => setup(redraw) }, icon("shield", "sm"), "Einrichten")),
    on && left <= 3 ? callout("warn", "Nur noch wenige Wiederherstellungscodes", "Erzeuge neue, damit du auch ohne Handy hineinkommst.") : null));
}

function setup(done) {
  let finished = false;
  openSheet((sheet, close) => {
    const cancel = () => h("button", { class: "btn", type: "button", onclick: () => close() }, "Abbrechen");

    function askPassword() {
      const pw = input({ type: "password", autocomplete: "current-password" });
      const go = h("button", { class: "btn primary", type: "submit" }, "Weiter");
      const form = h("form", null, field("Dein Passwort", pw), h("div", { class: "sheet-foot" }, cancel(), go));
      form.addEventListener("submit", (e) => { e.preventDefault(); withBusy(go, async () => {
        try { scan(await api("/me/2fa/setup", { method: "POST", body: { password: pw.value } })); } catch (x) { errorToast(x); pw.select(); }
      }); });
      clear(sheet).append(h("h2", null, "2FA einrichten"), h("p", { class: "sheet-sub" }, "Du brauchst eine Authenticator-App auf dem Handy, zum Beispiel Apple Passwörter, Google Authenticator oder 2FAS."), form);
    }

    function scan(s) {
      const go = h("button", { class: "btn primary", type: "submit" }, "Einschalten");
      const form = h("form");
      const code = codeInput(() => form.requestSubmit());
      form.append(field("Code aus der App", code), h("div", { class: "sheet-foot" }, cancel(), go));
      form.addEventListener("submit", (e) => { e.preventDefault(); if (go.disabled) return; withBusy(go, async () => {
        try {
          const r = await api("/me/2fa/enable", { method: "POST", body: { code: code.value } });
          state.user.twofa = true; state.recoveryLeft = r.recovery.length; finished = true;
          showCodes(sheet, close, r.recovery, "2FA ist eingeschaltet", "Andere Geräte müssen sich neu anmelden.");
        } catch (x) { errorToast(x); code.select(); }
      }); });
      clear(sheet).append(h("h2", null, "QR-Code scannen"), h("p", { class: "sheet-sub" }, "Scanne den Code mit der App und gib danach die sechs Ziffern ein, die sie anzeigt."),
        qrCode(s.qr),
        h("p", { class: "small", style: { textAlign: "center" } }, h("a", { href: s.uri }, "Auf diesem Gerät in der App öffnen")),
        h("details", { class: "small", style: { margin: "0 0 16px" } }, h("summary", { class: "muted", style: { cursor: "pointer" } }, "Scannen geht nicht?"),
          h("p", null, "Trag diesen Schlüssel von Hand in der App ein:"), h("div", { class: "mono", style: { wordBreak: "break-all" } }, s.secret.match(/.{1,4}/g).join(" "))),
        form);
      code.focus();
    }
    askPassword();
  }, { onClose: () => { if (finished) done(); } });
}

function showCodes(sheet, close, codes, title, sub) {
  const text = `FileHelper – Wiederherstellungscodes für ${state.user.name}\nJeder Code gilt einmal.\n\n${codes.join("\n")}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  clear(sheet).append(h("h2", null, title), h("p", { class: "sheet-sub" }, sub),
    callout("warn", "Diese Codes jetzt sichern", "Sie werden nur einmal angezeigt. Mit ihnen kommst du hinein, wenn das Handy weg ist. Bewahre sie nicht nur auf dem Handy auf."),
    h("div", { class: "recovery-codes mono" }, codes.map(c => h("span", null, c))),
    h("div", { class: "sheet-foot" },
      h("button", { class: "btn", onclick: async () => { (await copyText(codes.join("\n"))) ? toast("Codes kopiert") : toast("Kopieren ging nicht", "", "bad"); } }, icon("copy", "sm"), "Kopieren"),
      h("a", { class: "btn", href: url, download: "FileHelper-Wiederherstellungscodes.txt" }, icon("download", "sm"), "Speichern"),
      h("button", { class: "btn primary", onclick: () => close() }, "Codes sind gesichert")));
}

function confirmSheet(action, done) {
  const off = action === "disable";
  let changed = false;
  openSheet((sheet, close) => {
    const pw = input({ type: "password", autocomplete: "current-password" });
    const code = input({ autocomplete: "one-time-code", autocapitalize: "off", spellcheck: "false" });
    const go = h("button", { class: `btn ${off ? "danger" : "primary"}`, type: "submit" }, off ? "Ausschalten" : "Neue Codes erzeugen");
    const form = h("form", { class: "stack", style: { gap: "16px" } }, field("Dein Passwort", pw), field("Code aus der App", code, "Ein Wiederherstellungscode geht auch."),
      h("div", { class: "sheet-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Abbrechen"), go));
    form.addEventListener("submit", (e) => { e.preventDefault(); withBusy(go, async () => {
      try {
        const r = await api(`/me/2fa/${action}`, { method: "POST", body: { password: pw.value, code: code.value } });
        changed = true;
        if (off) { state.user.twofa = false; state.recoveryLeft = null; close(); toast("2FA ist ausgeschaltet"); }
        else { state.recoveryLeft = r.recovery.length; showCodes(sheet, close, r.recovery, "Neue Wiederherstellungscodes", "Die alten Codes gelten nicht mehr."); }
      } catch (x) { errorToast(x); }
    }); });
    sheet.append(h("h2", null, off ? "2FA ausschalten" : "Neue Wiederherstellungscodes"),
      h("p", { class: "sheet-sub" }, off ? "Danach reicht für die Anmeldung wieder dein Passwort." : "Die bisherigen Codes werden ungültig."), form);
  }, { onClose: () => { if (changed) done(); } });
}
