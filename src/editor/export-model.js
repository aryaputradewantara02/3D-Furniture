// Ubah hasil engine.resolve() jadi model.json untuk mesin ekspor (engine/export.py). Satuan mm.
// Dipakai editor (kirim ke server) dan tes Node.
export function exportModel(model, meta = {}) {
  const parts = []
  for (const p of model.parts) {
    if (!p.active || !p.instances.length) continue
    const m = p.instances[0].m
    const f = p.instances[0].finish
    parts.push({
      id: p.id, name: p.name, kind: p.kind, axis: p.axis ?? null, shape: p.shape ?? null,
      coil: p.coil ?? null, turns: p.turns ?? null, devLength: p.devLength ?? null,
      material: { id: m.id, name: m.name, kind: m.kind, t: m.t ?? null, p: m.p ?? null, wall: m.wall ?? null, sheet: m.sheet ?? null, stock: m.stock ?? null },
      finish: { id: f.id, name: f.name, color: f.color, opacity: f.opacity ?? null },
      instances: p.instances.map((i) => ({
        idx: i.idx, label: i.label,
        pos: { x: r(i.pos.x), y: r(i.pos.y), z: r(i.pos.z) },
        size: { x: r(i.size.x), y: r(i.size.y), z: r(i.size.z) },
        material: i.m.id !== m.id ? i.m.name : undefined,
      })),
    })
  }
  return { name: meta.name || 'Desain InCAD', client: meta.client || '', template: meta.template || '', parts }
}
const r = (v) => Math.round(v * 100) / 100
