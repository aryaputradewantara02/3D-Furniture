// Mesin generik: membaca template (data) + state, menghasilkan daftar bagian 3D,
// hasil pemeriksaan produksi, dan kebutuhan bahan. Tidak ada kode khusus "meja" di sini.

const fnCache = new Map();
export function ev(expr, ctx) {
  if (typeof expr === 'number') return expr;
  if (typeof expr === 'boolean') return expr;
  let f = fnCache.get(expr);
  if (!f) {
    // eslint-disable-next-line no-new-func
    f = new Function('ctx', `with (ctx) { return (${expr}); }`);
    fnCache.set(expr, f);
  }
  return f(ctx);
}

export function initialState(template) {
  const params = {};
  for (const [k, p] of Object.entries(template.params)) params[k] = p.value;
  const parts = {};
  for (const p of template.parts) {
    parts[p.id] = { material: p.material, finish: p.finish, overrides: {} };
    if (p.load != null) parts[p.id].load = p.load;
  }
  return { params, parts };
}

function finishOf(m, fid) {
  return m.finishes.find((f) => f.id === fid) || m.finishes[0];
}

export function resolve(template, state, mats) {
  const P = {};
  for (const def of template.parts) P[def.id] = { m: mats[state.parts[def.id].material] };
  const ctx = { ...state.params, P };
  for (const [k, expr] of Object.entries(template.derived || {})) ctx[k] = ev(expr, ctx);

  const parts = [];
  for (const def of template.parts) {
    const st = state.parts[def.id];
    const active = def.when ? !!ev(def.when, ctx) : true;
    const m = mats[st.material];
    const partCtx = { ...ctx, m };
    const finish = finishOf(m, st.finish);
    const part = { id: def.id, name: def.name, kind: def.kind, axis: def.axis, shape: def.shape || null, def, active, m, finish, load: st.load, instances: [] };
    if (!active) { parts.push(part); continue; }
    let length = null;
    if (def.kind === 'bar') length = ev(def.length, partCtx);
    part.length = length;
    // batang spiral: bounding = diameter lilitan (coil), panjang bahan = panjang heliks
    let coil = null, turns = null;
    if (def.kind === 'bar' && def.shape === 'spiral') {
      coil = Math.max(ev(def.coil ?? '140', partCtx), m.p * 4);
      turns = Math.max(0.5, def.turns != null ? ev(def.turns, partCtx) : Math.round(length / 160));
      const R = (coil - m.p) / 2;
      part.coil = coil; part.turns = turns;
      part.devLength = Math.hypot(2 * Math.PI * R * turns, length);
    }
    // repeat: setiap posisi "at" diulang count kali bergeser step (untuk kisi-kisi, rak bertingkat, dsb.)
    let count = 1, step = null;
    if (def.repeat) {
      count = Math.max(1, Math.min(80, Math.round(ev(def.repeat.count, partCtx)) || 1));
      step = { x: ev(def.repeat.step?.x ?? '0', partCtx), y: ev(def.repeat.step?.y ?? '0', partCtx), z: ev(def.repeat.step?.z ?? '0', partCtx) };
    }
    const spots = [];
    def.at.forEach((a, ai) => { for (let k = 0; k < count; k++) spots.push({ a, k }) });
    spots.forEach(({ a, k }, idx) => {
      const ov = st.overrides[idx];
      const im = ov ? mats[ov.material] : m;
      const ifin = ov ? finishOf(im, ov.finish) : finish;
      let size;
      if (def.kind === 'panel') {
        size = { x: ev(def.size.x, partCtx), y: ev(def.size.y, partCtx), z: ev(def.size.z, partCtx) };
      } else {
        const p = coil ?? im.p;
        size = { x: p, y: p, z: p };
        size[def.axis] = length;
      }
      part.instances.push({
        idx, label: a.label ? (count > 1 ? `${a.label} ${k + 1}` : a.label) : null,
        pos: { x: ev(a.x, partCtx) + (step ? k * step.x : 0), y: ev(a.y, partCtx) + (step ? k * step.y : 0), z: ev(a.z, partCtx) + (step ? k * step.z : 0) },
        size, m: im, finish: ifin, overridden: !!ov,
      });
    });
    parts.push(part);
  }
  return { ctx, parts };
}

// ---------- pemeriksaan produksi (generik per jenis bagian + data material) ----------

const G = 9.81;
const box = (i) => ({
  x0: i.pos.x - i.size.x / 2, x1: i.pos.x + i.size.x / 2,
  y0: i.pos.y - i.size.y / 2, y1: i.pos.y + i.size.y / 2,
  z0: i.pos.z - i.size.z / 2, z1: i.pos.z + i.size.z / 2,
});
const overlapPlan = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
const touches = (a, b, eps = 1) =>
  a.x0 <= b.x1 + eps && b.x0 <= a.x1 + eps && a.y0 <= b.y1 + eps && b.y0 <= a.y1 + eps && a.z0 <= b.z1 + eps && b.z0 <= a.z1 + eps;
const maxGap = (vals) => {
  const s = [...new Set(vals.map((v) => Math.round(v)))].sort((a, b) => a - b);
  if (s.length < 2) return null;
  let g = 0;
  for (let i = 1; i < s.length; i++) g = Math.max(g, s[i] - s[i - 1]);
  return g;
};
const fmt = (n) => Math.round(n).toLocaleString('id-ID');
const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString('id-ID');

function deflection({ w, L, E, I }) {
  return (5 * w * L ** 4) / (384 * E * I);
}
function sagLevel(d, L) {
  if (d <= L / 300) return null;
  return d <= L / 200 ? 'warn' : 'error';
}
function barI(m) {
  if (!m.wall) return m.p ** 4 / 12;
  const i = m.p - 2 * m.wall;
  return (m.p ** 4 - i ** 4) / 12;
}

export function validate(model) {
  const all = [];
  for (const part of model.parts) {
    if (!part.active) continue;
    for (const inst of part.instances) all.push({ part, inst, b: box(inst) });
  }
  const issues = [];
  const add = (part, inst, level, title, detail, fix) =>
    issues.push({ partId: part.id, idx: inst ? inst.idx : null, level, title, detail, fix });

  const panelInfo = new Map();

  for (const { part, inst, b } of all) {
    const m = inst.m;
    const dims = [inst.size.x, inst.size.y, inst.size.z];
    if (dims.some((d) => !(d > 0))) {
      add(part, inst, 'error', 'Ukuran tidak masuk akal', `Salah satu ukuran ${part.name.toLowerCase()} jadi 0 atau minus.`, 'Kurangi jarak dari tepi atau perbesar ukuran keseluruhan.');
      continue;
    }

    if (part.kind === 'panel') {
      const [a, c] = [inst.size.x, inst.size.y, inst.size.z].sort((p, q) => q - p);
      const [L, S] = [...m.sheet].sort((p, q) => q - p);
      if (a > L || c > S) {
        add(part, inst, 'error', 'Lebih besar dari lembaran',
          `${part.name} ${fmt(a)} × ${fmt(c)} mm, lembaran ${m.name} cuma ${fmt(L)} × ${fmt(S)} mm.`,
          'Kecilkan ukuran, ganti material dengan lembaran lebih besar, atau pecah jadi dua papan.');
      }
      // papan mendatar: cek lendutan terhadap tumpuan di bawahnya
      const horizontal = inst.size.y <= Math.min(inst.size.x, inst.size.z);
      if (horizontal) {
        const pts = [], railsX = [], railsZ = [];
        for (const o of all) {
          if (o.part.kind !== 'bar' || Math.abs(o.b.y1 - b.y0) > 1 || !overlapPlan(o.b, b)) continue;
          if (o.part.axis === 'y') pts.push(o.inst.pos);
          else if (o.part.axis === 'x') railsX.push(o.inst.pos.z);
          else railsZ.push(o.inst.pos.x);
        }
        const loadKg = part.load || 0;
        const area = inst.size.x * inst.size.z;
        const q = (loadKg * G) / area + m.rho * 1e-9 * G * inst.size.y; // N/mm2
        let span = null, width = null, how = '';
        if (railsX.length >= 2 || railsZ.length >= 2) {
          const sz = railsX.length >= 2 ? maxGap(railsX) : null;
          const sx = railsZ.length >= 2 ? maxGap(railsZ) : null;
          if (sz != null && (sx == null || sz <= sx)) { span = sz; width = inst.size.x; how = 'antar rangka'; }
          else { span = sx; width = inst.size.z; how = 'antar rangka'; }
        } else if (pts.length >= 2) {
          const sx = maxGap(pts.map((p) => p.x)) || 0;
          const sz = maxGap(pts.map((p) => p.z)) || 0;
          if (sx >= sz) { span = sx; width = inst.size.z; } else { span = sz; width = inst.size.x; }
          how = 'antar kaki';
        }
        if (span == null) {
          add(part, inst, 'error', 'Tidak ada penopang', `${part.name} tidak menempel ke kaki atau rangka.`, 'Aktifkan rangka atau periksa tinggi kaki.');
        } else {
          const I = (width * inst.size.y ** 3) / 12;
          const d = deflection({ w: q * width, L: span, E: m.E, I });
          panelInfo.set(inst, { q, span, d, how });
          const lvl = sagLevel(d, span);
          if (lvl) {
            add(part, inst, lvl, lvl === 'error' ? 'Papan melendut' : 'Papan agak melendut',
              `Bentang ${how} ${fmt(span)} mm, beban ${loadKg} kg: turun sekitar ${fmt1(d)} mm (batas aman ±${fmt1(span / 300)} mm).`,
              'Aktifkan rangka, tambah kaki tengah, atau pakai papan yang lebih kaku/tebal.');
          }
        }
      }
    }

    if (part.kind === 'bar') {
      const len = inst.size[part.axis];
      if (m.stock && len > m.stock) {
        add(part, inst, 'error', 'Lebih panjang dari batang stok',
          `${part.name} ${fmt(len)} mm, ${m.name} dijual per ${fmt(m.stock)} mm.`, 'Perpendek, atau rencanakan sambungan las/baut.');
      }
      if (part.axis === 'y') {
        const braced = all.some((o) => o.part.kind === 'bar' && o.part.axis !== 'y' && touches(o.b, b));
        const ratio = len / m.p;
        const [warnAt, errAt] = braced ? [35, 55] : [22, 35];
        if (ratio > warnAt) {
          add(part, inst, ratio > errAt ? 'error' : 'warn', 'Kaki rawan goyang',
            `Tinggi ${fmt(len)} mm dengan profil ${m.p} mm (rasio ${fmt1(ratio)}${braced ? ', sudah ada rangka' : ', tanpa rangka'}).`,
            braced ? 'Pakai profil lebih besar.' : 'Aktifkan rangka atau pakai profil lebih besar.');
        }
      } else {
        // rangka mendatar: bentang antar tumpuan, beban dari papan di atasnya
        const axis = part.axis;
        const lo = b[axis + '0'], hi = b[axis + '1'];
        const sup = [lo, hi];
        for (const o of all) {
          if (o.part.axis === 'y' && Math.abs(o.b.y1 - b.y0) <= 1 && overlapPlan(o.b, b)) sup.push(o.inst.pos[axis]);
        }
        const span = maxGap(sup);
        let w = 0, loadFrom = null;
        for (const [pi, info] of panelInfo) {
          const pb = box(pi);
          if (Math.abs(pb.y0 - b.y1) <= 1 && overlapPlan(pb, b)) {
            const across = axis === 'x' ? pi.size.z : pi.size.x;
            w += info.q * (across / 2);
            loadFrom = pi;
          }
        }
        if (span && w > 0) {
          const d = deflection({ w, L: span, E: m.E, I: barI(m) });
          const lvl = sagLevel(d, span);
          if (lvl) {
            add(part, inst, lvl, 'Rangka melendut',
              `Bentang ${fmt(span)} mm turun sekitar ${fmt1(d)} mm (batas aman ±${fmt1(span / 300)} mm).`,
              'Pakai profil lebih besar atau tambah kaki tengah.');
          }
        }
      }
    }
  }

  // gabungkan isu kembar dalam satu kelompok
  const merged = [];
  const seen = new Map();
  for (const it of issues) {
    const key = it.partId + '|' + it.level + '|' + it.title + '|' + it.detail;
    if (seen.has(key)) { seen.get(key).idxs.push(it.idx); continue; }
    const m = { ...it, idxs: [it.idx] };
    seen.set(key, m);
    merged.push(m);
  }
  merged.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  return merged;
}

// ---------- kebutuhan bahan ----------

const KERF = 3; // mm potongan gergaji per potong

// Match engine/export.py:nest, including rotation order and fit tolerance.
function sheetCount(pieces, sheet) {
  const edge = 10, kerf = 4;
  const [width, height] = sheet.map(x => x - 2 * edge + 0.5);
  const sheets = [];
  for (const piece of [...pieces].sort((p,q) => q.a-p.a || q.c-p.c)) {
    const { a, c } = piece;
    const fits = [[a,c],[c,a]].filter(([w,h]) => w <= width && h <= height);
    if (!fits.length) {
      piece.over = true;
      sheets.push([]);
      continue;
    }
    const placed = sheets.some(rows => {
      let best;
      for (const row of rows) for (const [w,h] of fits) {
        const gap = row.h - h;
        if (row.x + w <= width && gap >= -0.5 && (!best || gap < best.gap)) best = {row,w,gap};
      }
      if (best) { best.row.x += best.w + kerf; return true; }
      const top = rows.reduce((sum,row) => sum + row.h + kerf, 0);
      const next = fits.find(([,h]) => top + h <= height);
      if (!next) return false;
      rows.push({x: next[0] + kerf, h: next[1]});
      return true;
    });
    if (!placed) sheets.push([{x: fits[0][0] + kerf, h: fits[0][1]}]);
  }
  return sheets.length;
}

export function billOfMaterials(model) {
  const groups = new Map();
  for (const part of model.parts) {
    if (!part.active) continue;
    for (const inst of part.instances) {
      const m = inst.m;
      if (!groups.has(m.id)) groups.set(m.id, { m, pieces: [] });
      const g = groups.get(m.id);
      if (part.kind === 'panel') {
        const [a, c] = [inst.size.x, inst.size.y, inst.size.z].sort((p, q) => q - p);
        g.pieces.push({ name: part.name, a, c });
      } else {
        g.pieces.push({ name: part.name + (part.shape === 'spiral' ? ' (spiral, panjang bentang)' : ''), len: part.devLength ?? inst.size[part.axis] });
      }
    }
  }
  const rows = [];
  let total = 0;
  for (const { m, pieces } of groups.values()) {
    let qty, detail;
    if (m.kind === 'panel') {
      qty = sheetCount(pieces, m.sheet);
      detail = pieces.map((p) => `${p.name} ${fmt(p.a)}×${fmt(p.c)}${p.over ? ' (perlu sambungan, biaya belum final)' : ''}`).join(', ');
    } else {
      // first-fit decreasing ke batang stok
      const lens = pieces.map((p) => p.len + KERF).sort((a, b) => b - a);
      const bins = [];
      for (const l of lens) {
        const bin = bins.find((r) => r >= l);
        if (bin != null) bins[bins.indexOf(bin)] -= l;
        else bins.push(Math.max(0, m.stock - l));
      }
      qty = bins.length;
      const byName = {};
      for (const p of pieces) {
        const k = `${p.name} ${fmt(p.len)}`;
        byName[k] = (byName[k] || 0) + 1;
      }
      detail = Object.entries(byName).map(([k, n]) => `${n}× ${k}`).join(', ');
    }
    const cost = qty * m.price.value;
    total += cost;
    rows.push({ m, qty, unit: m.price.unit, detail, cost });
  }
  return { rows, total };
}

export const rupiah = (n) => 'Rp' + Math.round(n).toLocaleString('id-ID');
