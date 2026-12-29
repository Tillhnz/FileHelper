// ===========================================================================
// 3D-Modelle einlesen (läuft im Hintergrund, damit die Seite flüssig bleibt)
//   STL (binär + ASCII), OBJ, 3MF: eigener Leser
//   STEP/STP, IGES: OpenCascade (occt-import-js, WebAssembly) – wird beim Installieren geladen
// Ergebnis: { meshes: [{ positions: Float32Array, normals: Float32Array|null, indices: Uint32Array|null, color: [r,g,b]|null }], triangles }
// ===========================================================================
const OCCT_BASE = "/static/vendor/occt/";
let occtPromise = null;

function loadOcct() {
  if (!occtPromise) {
    occtPromise = (async () => {
      try { importScripts(OCCT_BASE + "occt-import-js.js"); }
      catch { throw new Error("STEP-Unterstützung ist nicht installiert. Im Container „filehelper update“ ausführen."); }
      // eslint-disable-next-line no-undef
      return occtimportjs({ locateFile: (p) => OCCT_BASE + p });
    })();
  }
  return occtPromise;
}

function parseStl(buf) {
  const dv = new DataView(buf);
  const isBinary = buf.byteLength >= 84 && 84 + dv.getUint32(80, true) * 50 === buf.byteLength;
  if (isBinary) {
    const n = dv.getUint32(80, true);
    const pos = new Float32Array(n * 9);
    let colored = false;
    const col = new Float32Array(n * 9);
    for (let i = 0, o = 84; i < n; i++, o += 50) {
      for (let k = 0; k < 9; k++) pos[i * 9 + k] = dv.getFloat32(o + 12 + k * 4, true);
      // Farbe nach VisCAM/SolidView-Art (Bit 15 gesetzt = Farbe gültig)
      const attr = dv.getUint16(o + 48, true);
      if (attr & 0x8000) {
        colored = true;
        const r = (attr & 31) / 31, g = ((attr >> 5) & 31) / 31, b = ((attr >> 10) & 31) / 31;
        for (let v = 0; v < 3; v++) { col[i * 9 + v * 3] = r; col[i * 9 + v * 3 + 1] = g; col[i * 9 + v * 3 + 2] = b; }
      }
    }
    return [{ positions: pos, normals: null, indices: null, color: null, colors: colored ? col : null }];
  }
  const text = new TextDecoder().decode(buf);
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  const out = [];
  let m;
  while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
  if (!out.length) throw new Error("Das sieht nicht wie eine STL-Datei aus.");
  return [{ positions: new Float32Array(out.slice(0, out.length - (out.length % 9))), normals: null, indices: null, color: null }];
}

function parseObj(buf) {
  const text = new TextDecoder().decode(buf);
  const v = [];
  const pos = [];
  for (const line of text.split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "v") v.push([+p[1], +p[2], +p[3]]);
    else if (p[0] === "f") {
      const idx = p.slice(1).map(s => { const i = parseInt(s, 10); return i < 0 ? v.length + i : i - 1; });
      for (let k = 1; k + 1 < idx.length; k++) for (const i of [idx[0], idx[k], idx[k + 1]]) { const q = v[i]; if (q) pos.push(q[0], q[1], q[2]); else pos.push(0, 0, 0); }
    }
  }
  if (!pos.length) throw new Error("Keine Flächen in der OBJ-Datei gefunden.");
  return [{ positions: new Float32Array(pos), normals: null, indices: null, color: null }];
}

// ---------- 3MF: ZIP mit XML darin ----------
const MAX_XML = 400 * 1024 * 1024;
async function unzipModels(buf) {
  const dv = new DataView(buf), out = new Map();
  let end = buf.byteLength - 22;
  while (end >= 0 && dv.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Das ist keine gültige 3MF-Datei.");
  let total = 0;
  for (let i = 0, o = dv.getUint32(end + 16, true), n = dv.getUint16(end + 10, true); i < n; i++) {
    const method = dv.getUint16(o + 10, true), csize = dv.getUint32(o + 20, true), usize = dv.getUint32(o + 24, true);
    const nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), local = dv.getUint32(o + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, o + 46, nl)).replace(/^\//, "");
    o += 46 + nl + xl + cl;
    if (!/\.model$/i.test(name)) continue;
    total += usize;
    if (total > MAX_XML) throw new Error("Das Modell ist zu groß für die Vorschau im Browser.");
    const data = new Uint8Array(buf, local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true), csize);
    if (method === 0) out.set(name, new TextDecoder().decode(data));
    else if (method === 8) out.set(name, await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text());
    else throw new Error("Unbekannte Komprimierung in der 3MF-Datei.");
  }
  return out;
}

const attr = (s, name) => { const m = s.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`)); return m ? m[1] : null; };
const hexColor = (c) => (/^#[0-9a-f]{6}/i.test(c || "") ? [1, 3, 5].map(i => parseInt(c.substr(i, 2), 16) / 255) : null);
const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const matrix = (s) => { const m = (s || "").trim().split(/\s+/).map(Number); return m.length === 12 && m.every(isFinite) ? m : IDENT; };
// a zuerst, dann b (3MF rechnet mit Zeilenvektoren)
const chain = (a, b) => { const o = []; for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0)); return o; };

async function parse3mf(buf) {
  const files = await unzipModels(buf);
  const rootName = [...files.keys()].find(n => /^3d\/3dmodel\.model$/i.test(n)) || files.keys().next().value;
  if (!rootName) throw new Error("In der 3MF-Datei ist kein Modell.");
  const UNIT = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
  const parsed = new Map();
  const load = (name) => {
    if (parsed.has(name)) return parsed.get(name);
    const xml = files.get(name) || "";
    const colors = new Map(), objects = new Map();
    for (const g of xml.matchAll(/<(?:\w+:)?(basematerials|colorgroup)\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?\1>/g)) {
      colors.set(attr(g[2], "id"), [...g[3].matchAll(/(?:displaycolor|\scolor)="([^"]*)"/g)].map(c => hexColor(c[1])));
    }
    for (const ob of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
      const body = ob[2], pid = attr(ob[1], "pid"), pindex = Number(attr(ob[1], "pindex") || 0);
      const verts = [], tris = [], cols = [];
      for (const v of body.matchAll(/<vertex\b([^>]*)>/g)) verts.push(+attr(v[1], "x"), +attr(v[1], "y"), +attr(v[1], "z"));
      for (const t of body.matchAll(/<triangle\b([^>]*)>/g)) {
        tris.push(+attr(t[1], "v1"), +attr(t[1], "v2"), +attr(t[1], "v3"));
        const tp = attr(t[1], "pid") || pid, p1 = attr(t[1], "p1");
        cols.push(colors.get(tp)?.[p1 === null ? pindex : +p1] || null);
      }
      const parts = [...body.matchAll(/<component\b([^>]*)>/g)].map(c => ({ id: attr(c[1], "objectid"), path: attr(c[1], "(?:\\w+:)?path"), m: matrix(attr(c[1], "transform")) }));
      objects.set(attr(ob[1], "id"), { verts, tris, cols, parts });
    }
    const res = { objects, xml, unit: UNIT[attr((xml.match(/<model\b([^>]*)>/) || ["", ""])[1], "unit")] || 1 };
    parsed.set(name, res);
    return res;
  };
  const meshes = [];
  const add = (file, id, m, depth) => {
    const ob = load(file).objects.get(id);
    if (!ob || depth > 8) return;
    if (ob.tris.length) {
      const pos = new Float32Array(ob.tris.length * 3), colored = ob.cols.some(Boolean), col = colored ? new Float32Array(pos.length) : null;
      ob.tris.forEach((vi, k) => {
        const x = ob.verts[vi * 3], y = ob.verts[vi * 3 + 1], z = ob.verts[vi * 3 + 2];
        for (let c = 0; c < 3; c++) pos[k * 3 + c] = x * m[c] + y * m[3 + c] + z * m[6 + c] + m[9 + c];
        if (col) col.set(ob.cols[Math.floor(k / 3)] || [0.56, 0.66, 0.84], k * 3);
      });
      meshes.push({ positions: pos, normals: null, indices: null, color: null, colors: col });
    }
    for (const p of ob.parts) add(p.path ? p.path.replace(/^\//, "") : file, p.id, chain(p.m, m), depth + 1);
  };
  const root = load(rootName);
  const u = root.unit, scale = [u, 0, 0, 0, u, 0, 0, 0, u, 0, 0, 0];
  for (const it of root.xml.matchAll(/<item\b([^>]*)>/g)) {
    const p = attr(it[1], "(?:\\w+:)?path");
    add(p ? p.replace(/^\//, "") : rootName, attr(it[1], "objectid"), chain(matrix(attr(it[1], "transform")), scale), 0);
  }
  if (!meshes.length) throw new Error("In der 3MF-Datei sind keine Körper.");
  return meshes;
}

async function parseCad(buf, kind) {
  const occt = await loadOcct();
  const data = new Uint8Array(buf);
  const params = { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.5 };
  const res = kind === "iges" ? occt.ReadIgesFile(data, params) : occt.ReadStepFile(data, params);
  if (!res || !res.success) throw new Error("Die Datei konnte nicht gelesen werden (keine gültige STEP/IGES-Datei?).");
  const norm = (c) => (c ? (c.some(x => x > 1) ? c.map(x => x / 255) : c) : null);
  const meshes = [];
  for (const m of res.meshes) {
    const positions = new Float32Array(m.attributes.position.array);
    const normals = m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null;
    const indices = new Uint32Array(m.index.array);
    // Einzelne Flächen können eigene Farben haben → pro Ecke einfärben
    let colors = null;
    const faceCols = (m.brep_faces || []).filter(f => f.color);
    if (faceCols.length) {
      colors = new Float32Array(positions.length);
      const base = norm(m.color) || [0.62, 0.68, 0.76];
      for (let i = 0; i < colors.length; i += 3) colors.set(base, i);
      for (const f of m.brep_faces) {
        if (!f.color) continue;
        const c = norm(f.color);
        for (let t = f.first; t <= f.last; t++) for (let k = 0; k < 3; k++) colors.set(c, indices[t * 3 + k] * 3);
      }
    }
    meshes.push({ positions, normals, indices, color: norm(m.color), colors, name: m.name });
  }
  if (!meshes.length) throw new Error("Die Datei enthält keine Körper, die angezeigt werden können.");
  return meshes;
}

onmessage = async (ev) => {
  const { buffer, ext } = ev.data;
  try {
    let meshes;
    if (ext === "stl") meshes = parseStl(buffer);
    else if (ext === "obj") meshes = parseObj(buffer);
    else if (ext === "3mf") meshes = await parse3mf(buffer);
    else if (ext === "stp" || ext === "step") meshes = await parseCad(buffer, "step");
    else if (ext === "igs" || ext === "iges") meshes = await parseCad(buffer, "iges");
    else throw new Error("Dieses 3D-Format wird nicht unterstützt.");
    const triangles = meshes.reduce((s, m) => s + (m.indices ? m.indices.length : m.positions.length / 3) / 3, 0);
    const transfer = [];
    for (const m of meshes) for (const k of ["positions", "normals", "indices", "colors"]) if (m[k]) transfer.push(m[k].buffer);
    postMessage({ ok: true, meshes, triangles }, transfer);
  } catch (e) {
    postMessage({ ok: false, error: e.message || String(e) });
  }
};
