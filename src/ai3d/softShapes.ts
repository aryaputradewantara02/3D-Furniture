import * as THREE from "three"
import type { RestSurface } from "./surfaceMaterials"

/**
 * Bentuk empuk untuk furnitur berlapis busa: bantal menggembung, lengan mekar, dan sandaran berkancing.
 * Semuanya berawal dari kotak bersudut halus yang permukaannya rapat, lalu dilengkungkan lewat rumus.
 * Hasilnya selalu muat di `size` dari spec, jadi hitungan posisi antar komponen tetap berlaku.
 */

export type SoftShape = "cushion" | "curved_arm" | "tufted_back"
/** [kancing di baris paling atas, jumlah baris] */
export type Tufts = [number, number]
export type SoftGeometry = { geo: THREE.BufferGeometry; rest: RestSurface }

type Vec = [number, number, number]
type Warp = (p: Vec) => Vec

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const smoothstep = (a: number, b: number, n: number) => {
  const t = clamp((n - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Titik grid di satu sumbu: rapat di tepi, rata di tengah. `arc` = jarak yang ditempuh di permukaan. */
function axisStops(half: number, r: number, step: number, edgeSegs = 4) {
  const inner = half - r
  const flatSegs = clamp(Math.ceil((2 * inner) / step), 1, 110)
  const at: number[] = [], arc: number[] = []
  const add = (sign: number, angle: number) => {
    at.push(sign * (inner + r * Math.tan(angle)))
    arc.push(sign * (inner + r * angle))
  }
  for (let i = edgeSegs; i > 0; i--) add(-1, (Math.PI / 4) * (i / edgeSegs))
  for (let i = 0; i <= flatSegs; i++) {
    at.push(-inner + (2 * inner * i) / flatSegs)
    arc.push(at[at.length - 1])
  }
  for (let i = 1; i <= edgeSegs; i++) add(1, (Math.PI / 4) * (i / edgeSegs))
  return { at, arc }
}

/**
 * Lempeng empuk: tepinya membulat sebesar `edge` ke arah sumbu tipis, sudutnya membulat sebesar `corner` di bidang lebarnya.
 * Kedua radius terpisah, jadi sandaran setebal 15 cm tetap bisa punya sudut membulat 20 cm.
 */
function softSlab(opts: {
  size: Vec
  thin: number
  edge: number
  corner: (signA: number, signB: number) => number
  step: number
  warp: Warp
}): SoftGeometry {
  const { size, thin, corner, step, warp } = opts
  const half = size.map((s) => s / 2) as Vec
  const pa = (thin + 1) % 3, pb = (thin + 2) % 3
  const r = clamp(opts.edge, 0.001, Math.min(...half) * 0.98)
  const stops = half.map((h) => axisStops(h, r, step))
  const position: number[] = [], flat: number[] = [], facing: number[] = [], index: number[] = []

  const place = (raw: Vec, onCap: boolean): Vec => {
    const p: Vec = [...raw]
    // Seberapa jauh titik ini masuk dari garis tepi, setelah tepinya dibulatkan
    const gap = onCap ? Math.max(0, Math.min(half[pa] - Math.abs(raw[pa]), half[pb] - Math.abs(raw[pb]))) : 0
    let inset = gap
    if (onCap && gap < r) {
      const angle = Math.atan((r - gap) / r)
      inset = r - r * Math.sin(angle)
      p[thin] = Math.sign(raw[thin]) * (half[thin] - r + r * Math.cos(angle))
    } else if (!onCap) {
      const angle = Math.atan(Math.max(0, Math.abs(raw[thin]) - (half[thin] - r)) / r)
      inset = r - r * Math.cos(angle)
      p[thin] = Math.sign(raw[thin]) * Math.min(Math.abs(raw[thin]), half[thin] - r + r * Math.sin(angle))
    }
    const ha = half[pa] - inset, hb = half[pb] - inset
    let a = raw[pa] * (ha / Math.max(1e-6, half[pa] - gap)), b = raw[pb] * (hb / Math.max(1e-6, half[pb] - gap))
    const round = Math.min(corner(Math.sign(a), Math.sign(b)), half[pa] * 0.98, half[pb] * 0.98) - inset
    const ca = Math.abs(a) - (ha - round), cb = Math.abs(b) - (hb - round)
    if (round > 0 && ca > 0 && cb > 0) {
      const k = Math.max(ca, cb) / Math.hypot(ca, cb)
      a = Math.sign(a) * (ha - round + ca * k)
      b = Math.sign(b) * (hb - round + cb * k)
    }
    p[pa] = a
    p[pb] = b
    return warp(p)
  }

  for (let axis = 0; axis < 3; axis++) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3
    for (const sign of [1, -1]) {
      const start = position.length / 3
      const cols = stops[a].at.length, rows = stops[b].at.length
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const raw: Vec = [0, 0, 0], rest: Vec = [0, 0, 0]
          raw[axis] = rest[axis] = sign * half[axis]
          raw[a] = stops[a].at[i]
          raw[b] = stops[b].at[j]
          rest[a] = stops[a].arc[i]
          rest[b] = stops[b].arc[j]
          position.push(...place(raw, axis === thin))
          flat.push(...rest)
          facing.push(axis)
        }
      }
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const q = start + j * cols + i
          if (sign > 0) index.push(q, q + 1, q + cols + 1, q, q + cols + 1, q + cols)
          else index.push(q, q + cols + 1, q + 1, q, q + cols, q + cols + 1)
        }
      }
    }
  }
  return toGeometry(position, smoothNormals(position, index), flat, facing, index)
}

/** Normal rata-rata per posisi, supaya sambungan antar sisi tidak terlihat sebagai garis. */
function smoothNormals(position: number[], index: number[]): number[] {
  const count = position.length / 3
  const slot = new Uint32Array(count)
  const seen = new Map<string, number>()
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(position[i * 3] * 2e4)},${Math.round(position[i * 3 + 1] * 2e4)},${Math.round(position[i * 3 + 2] * 2e4)}`
    const first = seen.get(key)
    if (first === undefined) seen.set(key, i)
    slot[i] = first ?? i
  }
  const sum = new Float64Array(count * 3)
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  for (let i = 0; i < index.length; i += 3) {
    a.fromArray(position, index[i] * 3)
    b.fromArray(position, index[i + 1] * 3).sub(a)
    c.fromArray(position, index[i + 2] * 3).sub(a)
    n.crossVectors(b, c)
    for (let k = 0; k < 3; k++) {
      const at = slot[index[i + k]] * 3
      sum[at] += n.x
      sum[at + 1] += n.y
      sum[at + 2] += n.z
    }
  }
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    n.fromArray(sum, slot[i] * 3).normalize()
    out.push(n.x, n.y, n.z)
  }
  return out
}

function toGeometry(position: number[], normal: number[], flat: number[], facing: number[], index: number[]): SoftGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(position, 3))
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3))
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2))
  geo.setIndex(index)
  return { geo, rest: { flat: Float32Array.from(flat), facing: Uint8Array.from(facing) } }
}

/** Bantal: paling tebal di tengah, menipis ke tepi, sudutnya membulat. Berlaku untuk dudukan maupun sandaran. */
function cushion(size: Vec, radius: number): SoftGeometry {
  const thin = size[1] <= size[0] && size[1] <= size[2] ? 1 : size[2] <= size[0] ? 2 : 0
  const a = (thin + 1) % 3, b = (thin + 2) % 3
  const [ha, hb] = [size[a] / 2, size[b] / 2]
  const thickness = size[thin]
  const corner = clamp(thickness * 0.5, 0, Math.min(ha, hb) * 0.6)
  // Sisi yang diduduki/disandari (atas atau depan) menggembung lebih banyak daripada sisi yang menempel rangka
  const front = thin === 0 ? 0.14 : 0.22, back = thin === 0 ? 0.14 : 0.06

  return softSlab({
    size,
    thin,
    edge: clamp(radius || 0.07, thickness * 0.34, thickness * 0.46),
    corner: () => corner,
    step: 0.045,
    warp: (p) => {
      const out: Vec = [...p]
      const u = Math.min(1, Math.abs(p[a] / ha)), v = Math.min(1, Math.abs(p[b] / hb))
      out[a] = p[a] * (1 - 0.018 * v * v)
      out[b] = p[b] * (1 - 0.018 * u * u)
      const dome = (1 - u ** 3) * (1 - v ** 3)
      const side = smoothstep(-0.4, 0.4, p[thin] / (thickness / 2))
      out[thin] = p[thin] * (1 - (back + (front - back) * side) * (1 - dome))
      return out
    },
  })
}

/**
 * Lengan sofa yang mekar ke luar: ramping di bawah, menebal dan membulat di atas.
 * `outward` = arah luar di sumbu X (-1 untuk lengan kiri, 1 untuk kanan). size[0] sudah termasuk kemekarannya.
 */
function curvedArm([w, h, d]: Vec, outward: number): SoftGeometry {
  const thick = w * 0.56
  const foot = 0.8 // tebal bagian bawah dibanding bagian atas
  const from = -w / 2 + (thick * foot) / 2, to = w / 2 - thick / 2
  const top = Math.min(h, d) * 0.42
  const edge = Math.min(thick * 0.46, h * 0.3, d * 0.3)

  return softSlab({
    // Dibuat lebih panjang lalu dipotong rata di bawah, supaya kakinya menyatu dengan rangka dan tidak membulat
    size: [thick, h + edge, d],
    thin: 0,
    edge,
    // Sudut depan atas paling membulat; sudut bawah menyatu dengan rangka
    corner: (y, z) => (y > 0 ? (z > 0 ? top : top * 0.5) : 0),
    step: 0.035,
    warp: ([px, py, z]) => {
      const y = Math.max(-h / 2, py - edge / 2)
      const t = clamp(y / h + 0.5, 0, 1)
      const lean = Math.sin((Math.PI / 2) * t) ** 1.25
      const x = px * outward * (foot + (1 - foot) * smoothstep(0, 0.85, t)) + from + (to - from) * lean
      return [x * outward, y, z]
    },
  })
}

function tuftPoints(w: number, h: number, tufts?: Tufts) {
  const cols = clamp(Math.round(tufts?.[0] ?? w / 0.22), 2, 14)
  const rows = clamp(Math.round(tufts?.[1] ?? 2), 1, 8)
  const gapX = w / (cols - 1 + 1.4)
  const gapY = Math.min(gapX * 0.75, h / (rows + 0.6))
  const points: [number, number][][] = []
  for (let row = 0; row < rows; row++) {
    const count = row % 2 ? cols - 1 : cols
    // Dihitung dari atas karena bagian bawah sandaran biasanya tertutup dudukan
    const y = h / 2 - gapY * (0.8 + row)
    points.push(Array.from({ length: count }, (_, i) => [(i - (count - 1) / 2) * gapX, y]))
  }
  return { points, gapX }
}

/** Sandaran berkancing: kain tertarik masuk di tiap kancing, dengan lipatan halus antar kancing. Depan = +Z. */
function tuftedBack([w, h, d]: Vec, radius: number, tufts?: Tufts): SoftGeometry {
  const { points, gapX } = tuftPoints(w, h, tufts)
  const buttons = points.flat()
  const folds: [number, number, number, number][] = []
  for (let row = 0; row < points.length - 1; row++) {
    for (const [x1, y1] of points[row]) {
      for (const [x2, y2] of points[row + 1]) if (Math.abs(x1 - x2) < gapX * 0.75) folds.push([x1, y1, x2, y2])
    }
  }

  const depth = clamp(d * 0.17, 0.006, 0.032)
  const reach = clamp(gapX * 0.15, 0.012, 0.045)
  const foldWidth = clamp(gapX * 0.09, 0.008, 0.024)
  const corner = clamp(radius || 0.08, 0.01, Math.min(w, h) * 0.45)
  const pull = (x: number, y: number) => {
    let hole = 0, crease = 0
    for (const [bx, by] of buttons) hole = Math.max(hole, Math.exp(-Math.hypot(x - bx, y - by, 0.006) / reach))
    for (const [x1, y1, x2, y2] of folds) {
      const dx = x2 - x1, dy = y2 - y1
      const t = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy), 0, 1)
      crease = Math.max(crease, Math.exp(-(((x - x1 - dx * t) ** 2 + (y - y1 - dy * t) ** 2) / foldWidth ** 2)))
    }
    return depth * Math.min(1, hole + 0.09 * crease)
  }

  const warp: Warp = ([x, y, z]) => {
    const front = smoothstep(-0.1, 0.95, z / (d / 2))
    const edge = 1 - (1 - Math.min(1, Math.abs((2 * x) / w) ** 8)) * (1 - Math.min(1, Math.abs((2 * y) / h) ** 5))
    return [x, y, z - front * (pull(x, y) + d * 0.1 * edge)]
  }
  const body = softSlab({ size: [w, h, d], thin: 2, edge: d * 0.44, corner: () => corner, step: 0.018, warp })
  return addButtons(body, buttons.map(([x, y]) => warp([x, y, d / 2])), clamp(Math.min(gapX * 0.062, h * 0.1), 0.001, 0.016))
}

function addButtons({ geo, rest }: SoftGeometry, centers: Vec[], r: number): SoftGeometry {
  const dome = new THREE.SphereGeometry(r, 12, 6)
  const position = Array.from(geo.attributes.position.array), normal = Array.from(geo.attributes.normal.array)
  const flat = Array.from(rest.flat), facing = Array.from(rest.facing), index = Array.from(geo.index!.array)
  const at = dome.attributes.position, nor = dome.attributes.normal
  for (const [cx, cy, cz] of centers) {
    const start = position.length / 3
    for (let i = 0; i < at.count; i++) {
      const p: Vec = [cx + at.getX(i), cy + at.getY(i), cz + r * 0.25 + at.getZ(i) * 0.55]
      position.push(...p)
      normal.push(nor.getX(i), nor.getY(i), nor.getZ(i))
      flat.push(...p)
      facing.push(2)
    }
    for (const i of dome.index!.array) index.push(start + i)
  }
  dome.dispose()
  geo.dispose()
  return toGeometry(position, normal, flat, facing, index)
}

export const isSoftShape = (shape: string): shape is SoftShape =>
  shape === "cushion" || shape === "curved_arm" || shape === "tufted_back"

export function makeSoftGeometry(shape: SoftShape, size: Vec, opts: { radius: number; outward: number; tufts?: Tufts }): SoftGeometry {
  if (shape === "curved_arm") return curvedArm(size, opts.outward)
  if (shape === "tufted_back") return tuftedBack(size, opts.radius, opts.tufts)
  return cushion(size, opts.radius)
}
