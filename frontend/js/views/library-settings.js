// ===========================================================================
// Einstellungen der 3D-Bibliothek: Zielordner, Sammlungen, verbundene Macs
// ===========================================================================
import { h, icon, clear, api, state, toast, errorToast, field, input, openSheet, confirmDialog, relTime, callout, withBusy, copyText } from "../core.js";
import { pickFolder } from "./picker.js";

export async function drawLibrarySettings(box) {
  let s;
  try { s = await api("/library/settings"); } catch (e) { clear(box).append(callout("bad", null, e.message)); return; }
  const redraw = () => drawLibrarySettings(box);
  const save = async (body, msg) => { try { await api("/library/settings", { method: "PUT", body }); toast(msg); redraw(); } catch (e) { errorToast(e); } };

  const choose = h("button", { class: "btn sm", onclick: async () => {
    const t = await pickFolder({ title: "Ordner für Modelle vom Mac", confirm: "Diesen Ordner nehmen", writableOnly: true, share: s.target?.share, path: s.target?.path });
    if (t) save({ target: { share: t.share, path: t.path } }, "Zielordner gespeichert");
  } }, icon("folder", "sm"), s.target ? "Ändern" : "Wählen");

  const addDevice = h("button", { class: "btn sm", disabled: !s.target, onclick: () => connect(redraw) }, icon("plus", "sm"), "Mac verbinden");
  const cols = s.collections;
  const addCol = h("button", { class: "btn sm", onclick: () => openSheet((sheet, close) => {
    const d = { name: "", folder: "" };
    sheet.append(h("h2", null, "Sammlung hinzufügen"), h("p", { class: "sheet-sub" }, "Zeigt in der Bibliothek einen Filter für alle Modelle, die irgendwo in einem Ordner mit diesem Namen liegen."),
      h("div", { class: "form-grid" }, field("Anzeigename", input({ placeholder: "z. B. Shop", oninput: (e) => { d.name = e.target.value; } })),
        field("Ordnername", input({ placeholder: "z. B. Online-Shop", oninput: (e) => { d.folder = e.target.value; } }))),
      h("div", { class: "sheet-foot" }, h("button", { class: "btn", onclick: () => close() }, "Abbrechen"),
        h("button", { class: "btn primary", onclick: () => { if (!d.name.trim() || !d.folder.trim()) return; close(); save({ collections: [...cols, d] }, "Sammlung gespeichert"); } }, "Hinzufügen")));
  }) }, icon("plus", "sm"), "Sammlung");

  clear(box).append(h("div", { class: "card pad-0" }, h("div", { class: "list" },
    h("div", { class: "list-item" }, h("div", { class: "grow" }, h("div", { class: "title" }, "Zielordner für Modelle vom Mac"),
      h("div", { class: "meta" }, s.target ? [s.target.share, s.target.path].filter(Boolean).join("/") : "Noch nicht gewählt")), choose),
    s.devices.map(d => h("div", { class: "list-item" }, icon("monitor", "sm"), h("div", { class: "grow" }, h("div", { class: "title" }, d.folder),
      h("div", { class: "meta" }, d.last_seen ? `zuletzt abgeglichen ${relTime(d.last_seen)}` : "noch nicht abgeglichen")),
      h("button", { class: "btn sm danger-ghost", onclick: async () => {
        if (!(await confirmDialog({ title: `„${d.folder}“ trennen?`, text: "Dieser Mac kann danach nichts mehr abliefern. Schon übertragene Modelle bleiben erhalten.", confirmText: "Trennen", danger: true }))) return;
        try { await api(`/library/devices/${d.id}`, { method: "DELETE" }); redraw(); } catch (e) { errorToast(e); }
      } }, "Trennen"))),
    h("div", { class: "list-item" }, h("div", { class: "grow" }, h("div", { class: "title" }, "Mac verbinden"),
      h("div", { class: "meta" }, s.target ? "Neue und geänderte Modelle kommen dann alle 5 Minuten von selbst." : "Zuerst den Zielordner wählen.")), addDevice),
    cols.map((c, i) => h("div", { class: "list-item" }, icon("star", "sm"), h("div", { class: "grow" }, h("div", { class: "title" }, c.name), h("div", { class: "meta" }, `Sammlung · Ordner „${c.folder}“`)),
      h("button", { class: "btn sm ghost", onclick: () => save({ collections: cols.filter((_, j) => j !== i) }, "Sammlung entfernt") }, "Entfernen"))),
    h("div", { class: "list-item" }, h("div", { class: "grow" }, h("div", { class: "meta" }, "Sammlungen sind Filter für bestimmte Ordner.")), addCol))));
}

function connect(done) {
  openSheet((sheet, close) => {
    const d = { name: "Mac" };
    const content = h("div");
    const go = h("button", { class: "btn primary" }, "Weiter");
    go.addEventListener("click", () => withBusy(go, async () => {
      let r;
      try { r = await api("/library/devices", { method: "POST", body: { name: d.name } }); } catch (e) { errorToast(e); return; }
      const cmd = `curl -fsSL '${location.origin}/api/sync/client.sh' -o /tmp/filehelper-sync.sh && zsh /tmp/filehelper-sync.sh install '${location.origin}'`;
      const line = (v) => { const i = input({ value: v, readonly: true, class: "input mono", onclick: (e) => e.target.select() });
        return h("div", { class: "row" }, i, h("button", { class: "btn", onclick: async () => { if (await copyText(v)) toast("Kopiert"); } }, icon("copy", "sm"))); };
      clear(content).append(h("div", { class: "stack", style: { gap: "16px" } },
        field("1. Auf dem Mac im Terminal ausführen", line(cmd)),
        field("2. Diesen Schlüssel eingeben, wenn danach gefragt wird", line(r.token), "Er wird nur jetzt angezeigt und liegt danach im Schlüsselbund des Macs. Er darf nur Modelle abliefern, nichts lesen oder löschen.")),
        h("div", { class: "sheet-foot" }, h("button", { class: "btn primary", onclick: () => close() }, "Fertig")));
    }));
    content.append(field("Name des Macs", input({ value: d.name, oninput: (e) => { d.name = e.target.value; } }), "So heißt auch der Unterordner auf der NAS."),
      h("div", { class: "sheet-foot" }, h("button", { class: "btn", onclick: () => close() }, "Abbrechen"), go));
    sheet.append(h("h2", null, "Mac verbinden"), h("p", { class: "sheet-sub" }, "Der Mac kopiert seine 3D-Modelle hierher. Die Originale bleiben, wo sie sind."), content);
  }, { onClose: done });
}
