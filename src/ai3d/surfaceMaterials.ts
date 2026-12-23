import * as THREE from "three"

/**
 * Tekstur bahan furnitur yang dibuat lewat kode, tanpa file gambar.
 * Map warna hanya menyimpan pola terang-gelap; warna aslinya tetap dari hex di spec,
 * lalu diimbangi supaya rata-rata warna di layar sama dengan hex tersebut.
 */

export type SurfaceKind = "fabric" | "leather" | "wood" | "metal" | "glass" | "marble" | "plastic"
export type UvShape = "box" | "cylinder" | "sphere"
/** Permukaan bentuk empuk sebelum dilengkungkan, supaya tekstur mengikuti lekukan tanpa melar. */
export type RestSurface = { flat: Float32Array; facing: Uint8Array }

type Rgb = [number, number, number]
type Painted = { size: number; tone: Float32Array; normalMap: THREE.CanvasTexture }
type ColorMap = { map: THREE.CanvasTexture; mean: Rgb }

/** Ukuran satu ubin tekstur di dunia nyata (meter): [melintang serat, searah serat]. */
const TILE_M: Record<SurfaceKind, [number, number]> = {
  fabric: [0.32, 0.32],
  leather: [0.2, 0.2],
  wood: [0.9, 2.4],
  metal: [0.25, 1],
  glass: [1, 1],
  marble: [1.2, 1.2],
  plastic: [0.12, 0.12],
}

// ---------- alat bantu ----------

// Acak tapi selalu sama, supaya tekstur tidak berubah setiap model dibangun ulang
function seededRandom(seed: number) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const fract = (n: number) => n - Math.floor(n)
const smoothstep = (a: number, b: number, n: number) => {
  const t = clamp01((n - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Noise halus 0..1 yang tepinya menyambung. u dan v dalam satuan ubin. */
function tileableNoise(cellsU: number, cellsV: number, rand: () => number) {
  const grid = Float32Array.from({ length: cellsU * cellsV }, rand)
  return (u: number, v: number) => {
    const gu = fract(u) * cellsU, gv = fract(v) * cellsV
    const u0 = Math.floor(gu), v0 = Math.floor(gv)
    const tu = smoothstep(0, 1, gu - u0), tv = smoothstep(0, 1, gv - v0)
    const at = (i: number, j: number) => grid[(j % cellsV) * cellsU + (i % cellsU)]
    const a = at(u0, v0) * (1 - tu) + at(u0 + 1, v0) * tu
    const b = at(u0, v0 + 1) * (1 - tu) + at(u0 + 1, v0 + 1) * tu
    return a * (1 - tv) + b * tv
  }
}

/** Beberapa lapis noise, dari pola besar ke detail kecil. */
function layeredNoise(cells: number, layers: number, rand: () => number) {
  const noises = Array.from({ length: layers }, (_, i) => tileableNoise(cells * 2 ** i, cells * 2 ** i, rand))
  const total = 2 - 2 ** (1 - layers)
  return (u: number, v: number) => noises.reduce((sum, n, i) => sum + n(u, v) / 2 ** i, 0) / total
}

function toTexture(pixels: Uint8ClampedArray<ArrayBuffer>, size: number) {
  const c = document.createElement("canvas")
  c.width = c.height = size
  c.getContext("2d")!.putImageData(new ImageData(pixels, size, size), 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 8
  tex.userData.mimeType = "image/jpeg" // dibaca GLTFExporter; PNG membuat GLB beberapa kali lebih besar
  return tex
}

function toNormalMap(height: Float32Array, size: number, strength: number) {
  const px = new Uint8ClampedArray(size * size * 4)
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      px.set([(dx / len * 0.5 + 0.5) * 255, (dy / len * 0.5 + 0.5) * 255, (1 / len * 0.5 + 0.5) * 255, 255], (y * size + x) * 4)
    }
  }
  return toTexture(px, size)
}

/** Jalankan `at` untuk tiap piksel; hasilnya [terang 0..1, tinggi permukaan 0..1]. */
function paint(size: number, normalStrength: number, at: (u: number, v: number, x: number, y: number) => [number, number]): Painted {
  const tone = new Float32Array(size * size), height = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [t, h] = at(x / size, y / size, x, y)
      tone[y * size + x] = clamp01(t)
      height[y * size + x] = h
    }
  }
  return { size, tone, normalMap: toNormalMap(height, size, normalStrength) }
}

// ---------- pola tiap bahan ----------

function paintFabric(): Painted {
  const size = 512, threads = 64, cell = size / threads
  const rand = seededRandom(7)
  const warpTone = Float32Array.from({ length: threads }, rand)
  const weftTone = Float32Array.from({ length: threads }, rand)
  const stitchTone = Float32Array.from({ length: threads * threads }, rand)
  const blotch = tileableNoise(9, 9, rand)
  return paint(size, 1.1, (u, v, x, y) => {
    const i = Math.floor(x / cell), j = Math.floor(y / cell)
    const across = Math.sin(Math.PI * ((x % cell) + 0.5) / cell)
    const along = Math.sin(Math.PI * ((y % cell) + 0.5) / cell)
    // Anyaman polos: benang lungsi dan pakan bergantian di atas
    const warpOnTop = (i + j) % 2 === 0
    const h = warpOnTop ? across * (0.55 + 0.45 * along) : along * (0.55 + 0.45 * across)
    const thread = warpOnTop ? warpTone[i] : weftTone[j]
    return [0.6 + 0.17 * h + 0.07 * thread + 0.13 * stitchTone[j * threads + i] + 0.07 * blotch(u, v) + 0.04 * (rand() - 0.5), h]
  })
}

function paintWood(): Painted {
  const rand = seededRandom(21)
  const bend = tileableNoise(2, 2, rand), wobble = tileableNoise(9, 5, rand)
  const spacing = tileableNoise(13, 1, rand) // jarak lingkar tidak rata, tapi tetap lurus searah serat
  const ringStrength = tileableNoise(8, 3, rand), blotch = tileableNoise(4, 3, rand)
  const fiber = tileableNoise(400, 14, rand), fineFiber = tileableNoise(512, 48, rand), pore = tileableNoise(300, 60, rand)
  return paint(1024, 0.55, (u, v) => {
    // Lingkar tahun: menggelap pelan lalu kembali terang, dibengkokkan supaya tidak lurus seperti garis
    const ring = fract(30 * u + 7 * bend(u, v) + 0.7 * wobble(u, v) + 3 * spacing(u, v))
    const late = ring ** 3.2 * smoothstep(1, 0.88, ring) * smoothstep(0.15, 0.95, ringStrength(u, v))
    const fib = 0.6 * fiber(u, v) + 0.4 * fineFiber(u, v)
    const pores = smoothstep(0.74, 0.92, pore(u, v)) * (0.4 + 0.6 * late)
    // Hanya serat dan pori yang punya kedalaman; lingkar tahun itu warna, bukan tonjolan
    return [1 - 0.3 * late - 0.16 * fib - 0.18 * pores - 0.12 * blotch(u, v), 0.3 * fib - 0.7 * pores]
  })
}

function paintLeather(): Painted {
  const size = 512, cells = 54
  const rand = seededRandom(33)
  const px = Float32Array.from({ length: cells * cells }, rand), py = Float32Array.from({ length: cells * cells }, rand)
  const blotch = layeredNoise(4, 3, rand), stretch = tileableNoise(12, 12, rand)
  return paint(size, 0.7, (u, v) => {
    // Butiran kulit: jarak ke dua titik terdekat, celah di antaranya jadi kerutan
    const gu = u * cells, gv = v * cells
    const cu = Math.floor(gu), cv = Math.floor(gv)
    let near = 9, second = 9
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const k = ((cv + j + cells) % cells) * cells + ((cu + i + cells) % cells)
        const d = Math.hypot(cu + i + px[k] - gu, cv + j + py[k] - gv)
        if (d < near) { second = near; near = d } else if (d < second) second = d
      }
    }
    const pebble = smoothstep(0, 0.32 + 0.2 * stretch(u, v), second - near)
    return [0.76 + 0.09 * pebble + 0.15 * blotch(u, v), pebble]
  })
}

function paintMarble(): Painted {
  const rand = seededRandom(58)
  const warpU = layeredNoise(3, 3, rand), warpV = layeredNoise(3, 3, rand)
  const main = layeredNoise(2, 5, rand), thin = layeredNoise(5, 4, rand)
  const strength = layeredNoise(3, 2, rand), cloud = layeredNoise(3, 5, rand)
  return paint(1024, 0, (u, v) => {
    const wu = u + 0.22 * (warpU(u, v) - 0.5), wv = v + 0.22 * (warpV(u, v) - 0.5)
    // Urat muncul di garis tempat noise melewati nilai tengah
    const vein = (n: number, width: number) => 1 - smoothstep(0, width, Math.abs(n - 0.5))
    const zone = smoothstep(0.3, 0.55, strength(u, v))
    const bold = vein(main(wu, wv), 0.03) * zone
    const halo = vein(main(wu, wv), 0.12) * zone
    const hair = vein(thin(wu, wv), 0.016) * smoothstep(0.35, 0.6, strength(v, u))
    return [1 - 0.3 * bold - 0.13 * halo - 0.2 * hair - 0.1 * cloud(u, v), 0]
  })
}

/** Goresan halus searah pada logam telanjang. */
function paintBrushed(): Painted {
  const rand = seededRandom(80)
  const long = tileableNoise(512, 5, rand), short = tileableNoise(512, 22, rand)
  return paint(512, 0.35, (u, v) => [1, 0.6 * long(u, v) + 0.4 * short(u, v)])
}

/** Bintik halus untuk plastik. */
function paintGrain(): Painted {
  const bumps = tileableNoise(96, 96, seededRandom(91))
  return paint(256, 0.5, (u, v) => [1, bumps(u, v)])
}

/** Bintik halus untuk cat powder coating; lebih rapat ke arah V karena ubin logam memanjang (lihat TILE_M). */
function paintPowderCoat(): Painted {
  const [across, along] = TILE_M.metal
  const bumps = tileableNoise(60, Math.round(60 * along / across), seededRandom(95))
  return paint(512, 0.4, (u, v) => [1, bumps(u, v)])
}

// ---------- cache ----------

const paintedCache = new Map<() => Painted, Painted>()
function painted(painter: () => Painted) {
  let p = paintedCache.get(painter)
  if (!p) { p = painter(); paintedCache.set(painter, p) }
  return p
}

const mapCache = new Map<string, ColorMap>()
/** `tint` > 1 membuat kanal itu lebih gelap di bagian pola, mis. serat kayu jadi kecokelatan, bukan abu-abu. */
function colorMap(key: string, painter: () => Painted, adjust: (tone: number) => number, tint: Rgb = [1, 1, 1]) {
  const hit = mapCache.get(key)
  if (hit) return hit
  const { size, tone } = painted(painter)
  const px = new Uint8ClampedArray(size * size * 4)
  const sum: Rgb = [0, 0, 0]
  for (let i = 0; i < tone.length; i++) {
    const t = clamp01(adjust(tone[i]))
    for (let k = 0; k < 3; k++) {
      const c = t ** tint[k]
      px[i * 4 + k] = c * 255
      sum[k] += srgbToLinear(c)
    }
    px[i * 4 + 3] = 255
  }
  const map = toTexture(px, size)
  map.colorSpace = THREE.SRGBColorSpace
  const entry: ColorMap = { map, mean: sum.map((s) => s / tone.length) as Rgb }
  mapCache.set(key, entry)
  return entry
}

const contrast = (amount: number) => (tone: number) => 1 - amount * (1 - tone)

// glTF membatasi warna maksimal 1, jadi map gelap tidak bisa diimbangi untuk bahan yang sangat terang
const fits = (color: THREE.Color, { mean }: ColorMap) => color.r <= mean[0] && color.g <= mean[1] && color.b <= mean[2]

function applyColorMap(mat: THREE.MeshStandardMaterial, { map, mean }: ColorMap) {
  const c = mat.color
  c.setRGB(c.r / mean[0], c.g / mean[1], c.b / mean[2])
  c.multiplyScalar(1 / Math.max(1, c.r, c.g, c.b))
  mat.map = map
}

// ---------- material ----------

/** Logam telanjang (stainless, krom, kuningan, tembaga) dibedakan dari besi yang dicat lewat warnanya. */
function isBareMetal(color: THREE.Color) {
  const { h, s, l } = color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace)
  const steel = s < 0.16 && l > 0.42 && l < 0.9
  const brass = h > 0.03 && h < 0.17 && s >= 0.16 && s < 0.75 && l > 0.32 && l < 0.85
  return steel || brass
}

export function makeSurfaceMaterial(kind: SurfaceKind, hex: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ name: kind, color: hex, metalness: 0 })
  const { s } = mat.color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace)
  const brightest = Math.max(mat.color.r, mat.color.g, mat.color.b)

  if (kind === "fabric") {
    const regular = colorMap("fabric", paintFabric, contrast(1))
    applyColorMap(mat, fits(mat.color, regular) ? regular : colorMap("fabric-light", paintFabric, contrast(0.35)))
    mat.normalMap = painted(paintFabric).normalMap
    mat.roughness = 1
  } else if (kind === "wood") {
    // Putih, abu, dan hitam biasanya kayu cat atau HPL, jadi seratnya dibuat samar
    const neutral = s < 0.1
    const tint: Rgb = [0.8, 1, 1.35]
    const regular = neutral ? colorMap("wood-paint", paintWood, contrast(0.22)) : colorMap("wood", paintWood, contrast(1), tint)
    applyColorMap(mat, neutral || fits(mat.color, regular) ? regular : colorMap("wood-light", paintWood, contrast(0.5), tint))
    mat.normalMap = painted(paintWood).normalMap
    mat.normalScale.setScalar(neutral ? 0.35 : 1)
    mat.roughness = 0.58
  } else if (kind === "leather") {
    const regular = colorMap("leather", paintLeather, contrast(1))
    applyColorMap(mat, fits(mat.color, regular) ? regular : colorMap("leather-light", paintLeather, contrast(0.4)))
    mat.normalMap = painted(paintLeather).normalMap
    mat.roughness = 0.46
  } else if (kind === "marble") {
    // Marmer gelap punya urat terang, kebalikan dari marmer putih
    const inverted = (base: number) => (tone: number) => base + (1 - base) * clamp01((1 - tone - 0.06) * 2.2)
    const map = brightest < 0.03 ? colorMap("marble-black", paintMarble, inverted(0.15))
      : brightest < 0.09 ? colorMap("marble-dark", paintMarble, inverted(0.3))
        : colorMap("marble", paintMarble, contrast(1))
    applyColorMap(mat, map)
    mat.roughness = 0.14
  } else if (kind === "metal") {
    const bare = isBareMetal(mat.color)
    mat.metalness = bare ? 1 : 0
    mat.roughness = bare ? 0.24 : 0.5
    mat.normalMap = painted(bare ? paintBrushed : paintPowderCoat).normalMap
    mat.normalScale.setScalar(0.5)
  } else if (kind === "plastic") {
    mat.roughness = 0.38
    mat.normalMap = painted(paintGrain).normalMap
    mat.normalScale.setScalar(0.35)
  } else {
    mat.roughness = 0.04
    mat.transparent = true
    mat.opacity = 0.18
  }
  return mat
}

// ---------- UV ----------

/**
 * Ganti UV 0..1 per sisi menjadi ukuran nyata, supaya pola sama besar di komponen lebar maupun tipis.
 * Serat (sumbu V tekstur) selalu searah sisi terpanjang komponen; `seed` menggeser pola antar komponen.
 */
export function applySurfaceUv(geo: THREE.BufferGeometry, shape: UvShape, size: readonly [number, number, number], kind: SurfaceKind, seed = 0, rest?: RestSurface) {
  const pos = rest ? new THREE.BufferAttribute(rest.flat, 3) : geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv
  const [tileU, tileV] = TILE_M[kind]
  const offU = fract(seed * 0.381966), offV = fract(seed * 0.618034)
  const longest = size.indexOf(Math.max(...size))
  const girth = Math.PI * Math.max(size[0], size[2])
  // Keliling dibulatkan ke jumlah ubin utuh supaya sambungan di silinder besar tidak kelihatan
  const wrapTo = (tile: number) => (girth / tile > 0.7 ? Math.max(1, Math.round(girth / tile)) * tile : girth)

  const step = geo.index ? 1 : 3 // tanpa index, satu segitiga harus memakai arah proyeksi yang sama
  for (let i = 0; i < pos.count; i += step) {
    let nx = 0, ny = 0, nz = 0
    for (let k = i; k < i + step; k++) { nx += nor.getX(k); ny += nor.getY(k); nz += nor.getZ(k) }
    const n = [Math.abs(nx), Math.abs(ny), Math.abs(nz)]
    const facing = rest ? rest.facing[i] : n[1] >= n[0] && n[1] >= n[2] ? 1 : n[0] > n[2] ? 0 : 2
    for (let k = i; k < i + step; k++) {
      let across: number, along: number
      if (shape === "sphere") {
        across = uv.getX(k) * wrapTo(tileU)
        along = uv.getY(k) * Math.PI * size[1] / 2
      } else if (shape === "cylinder" && n[1] < 0.99 * step) {
        const standing = longest === 1
        across = standing ? uv.getX(k) * wrapTo(tileU) : pos.getY(k)
        along = standing ? pos.getY(k) : uv.getX(k) * wrapTo(tileV)
      } else {
        const p = [pos.getX(k), pos.getY(k), pos.getZ(k)]
        const [a, b] = [0, 1, 2].filter((axis) => axis !== facing)
        const alongAxis = a === longest || (b !== longest && size[a] >= size[b]) ? a : b
        across = p[alongAxis === a ? b : a]
        along = p[alongAxis]
      }
      uv.setXY(k, across / tileU + offU, along / tileV + offV)
    }
  }
  uv.needsUpdate = true
}
