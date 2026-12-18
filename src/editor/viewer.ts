import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/* Viewer 3D generik: menggambar daftar bagian dari mesin (engine.js) sebagai kotak,
   menangani klik/hover per bagian, dan highlight pilihan. Tidak tahu jenis furniturnya. */

export type Pick = { partId: string; idx: number; overridden: boolean }
export type Selection = { partId: string; idx: number | null; single: boolean } | null

const S = 0.001 // mm -> meter
const css = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

export class Viewer {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100)
  private controls: OrbitControls
  private furniture = new THREE.Group()
  private meshes: THREE.Mesh[] = []
  private hovered: THREE.Mesh | null = null
  private sel: Selection = null
  private ray = new THREE.Raycaster()
  private down: { x: number; y: number } | null = null
  private raf = 0
  private ro: ResizeObserver
  private selColor: THREE.Color
  private canvas: HTMLCanvasElement
  private onPick: (p: Pick | null) => void
  private insetEls: { left: HTMLElement | null; right: HTMLElement | null } = { left: null, right: null }
  private insetL = 0   // lebar (px) sisi kiri kanvas yang tertutup panel melayang (chat AI)
  private insetR = 0   // lebar (px) sisi kanan kanvas yang tertutup panel melayang (panel kanan)

  constructor(canvas: HTMLCanvasElement, onPick: (p: Pick | null) => void) {
    this.canvas = canvas
    this.onPick = onPick
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
    const r = this.renderer
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    r.shadowMap.enabled = true
    r.shadowMap.type = THREE.PCFSoftShadowMap
    r.outputColorSpace = THREE.SRGBColorSpace
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = 1.05

    // warna dari token InCAD (shadcn) supaya 3D dan panel konsisten
    this.scene.background = new THREE.Color(toHex(css('--incad-stage', '#f4f5f7')))
    this.selColor = new THREE.Color(toHex(css('--incad-selection', '#1f5fbf')))

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.maxPolarAngle = Math.PI * 0.495
    this.controls.addEventListener('change', () => this.render())

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#b9b4a8', 1.4))
    const sun = new THREE.DirectionalLight('#ffffff', 2.2)
    sun.position.set(2.5, 4, 3)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 12 })
    sun.shadow.bias = -0.0005
    this.scene.add(sun)
    const fill = new THREE.DirectionalLight('#ffffff', 1.0)
    fill.position.set(-3, 1.5, 2.5)
    this.scene.add(fill)
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: 0.16 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.scene.add(floor)
    this.scene.add(this.furniture)

    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointerup', this.onUp)
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerleave', this.onLeave)
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(canvas)
    this.resize()
  }

  dispose() {
    this.ro.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onDown)
    this.canvas.removeEventListener('pointerup', this.onUp)
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerleave', this.onLeave)
    this.clear()
    this.controls.dispose()
    this.renderer.dispose()
  }

  /** model = hasil resolve(), issues = hasil validate() yang mau ditampilkan (boleh kosong) */
  setModel(model: any, issues: any[]) {
    this.clear()
    const levelOf = new Map<string, string>()
    for (const it of issues) for (const idx of it.idxs) {
      const k = it.partId + ':' + idx
      if (levelOf.get(k) !== 'error') levelOf.set(k, it.level)
    }
    for (const part of model.parts) {
      if (!part.active) continue
      for (const inst of part.instances) {
        const { x, y, z } = inst.size
        if (!(x > 0 && y > 0 && z > 0)) continue
        const f = inst.finish
        const mat = new THREE.MeshStandardMaterial({
          color: f.color, roughness: f.rough ?? 0.6, metalness: f.metal ?? 0,
          transparent: f.opacity != null, opacity: f.opacity ?? 1, depthWrite: f.opacity == null,
        })
        const mesh = new THREE.Mesh(shapeGeometry(part, inst), mat)
        mesh.position.set(inst.pos.x * S, inst.pos.y * S, inst.pos.z * S)
        mesh.castShadow = f.opacity == null // kaca tidak menjatuhkan bayangan pekat
        mesh.receiveShadow = true
        // garis tepi pilihan. Bagian tembus pandang (kaca) pakai garis rusuk, karena kotak
        // garis tepi di belakangnya akan terlihat menembus kaca sebagai isian biru.
        let outline: THREE.Object3D
        if (f.opacity != null) {
          outline = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), new THREE.LineBasicMaterial({ color: this.selColor }))
        } else if (part.shape && part.shape !== 'box' && part.shape !== 'square') {
          // bentuk lengkung: salinan geometri sisi belakang, diperbesar sedikit
          const t = 7
          outline = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: this.selColor, side: THREE.BackSide }))
          outline.scale.set(1 + (2 * t) / Math.max(x, 1), 1 + (2 * t) / Math.max(y, 1), 1 + (2 * t) / Math.max(z, 1))
        } else {
          const t = 7
          outline = new THREE.Mesh(
            new THREE.BoxGeometry((x + 2 * t) * S, (y + 2 * t) * S, (z + 2 * t) * S),
            new THREE.MeshBasicMaterial({ color: this.selColor, side: THREE.BackSide }),
          )
        }
        outline.visible = false
        outline.raycast = () => {}
        mesh.add(outline)
        mesh.userData = { partId: part.id, idx: inst.idx, overridden: inst.overridden, level: levelOf.get(part.id + ':' + inst.idx) ?? null, outline }
        this.furniture.add(mesh)
        this.meshes.push(mesh)
      }
    }
    this.paint()
  }

  setSelection(sel: Selection) {
    this.sel = sel
    this.paint()
  }

  frame() {
    const b = new THREE.Box3().setFromObject(this.furniture)
    if (b.isEmpty()) return
    const c = b.getCenter(new THREE.Vector3())
    const r = b.getSize(new THREE.Vector3()).length() / 2
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    const visAspect = h ? Math.max(0.3, (w - this.insetL - this.insetR) / h) : this.camera.aspect
    // kanvas kecil (HP): beri ruang lebih karena bagian atas tertutup tombol & badge melayang
    const small = h > 0 && h < 520
    const dist = (r / Math.sin((this.camera.fov * Math.PI) / 360)) * (visAspect < 1 ? 1.35 : small ? 1.28 : 1.05)
    if (small) c.y += r * 0.16   // geser pusat pandang ke atas → model turun menjauhi badge di atas
    const dir = new THREE.Vector3(0.75, 0.55, 1.05).normalize()
    this.camera.position.copy(c).addScaledVector(dir, dist)
    this.controls.target.copy(c)
    this.camera.near = dist / 100
    this.camera.far = dist * 20
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.render()
  }

  /** paskan kamera lagi kalau model keluar layar */
  keepInView() {
    const b = new THREE.Box3().setFromObject(this.furniture)
    if (b.isEmpty()) return
    const v = new THREE.Vector3()
    const w = this.canvas.clientWidth || 1
    const minX = -1 + (2 * this.insetL) / w, maxX = 1 - (2 * this.insetR) / w   // area yang tidak tertutup panel
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(this.camera)
      if (v.x < minX + 0.03 || v.x > maxX - 0.03 || Math.abs(v.y) > 0.97 || v.z > 1) return this.frame()
    }
  }

  /** posisi layar sebuah bagian (dipakai tes otomatis) */
  screenOf(partId: string, idx = 0) {
    const m = this.meshes.find((x) => x.userData.partId === partId && x.userData.idx === idx)
    if (!m) return null
    const v = m.getWorldPosition(new THREE.Vector3()).project(this.camera)
    const r = this.canvas.getBoundingClientRect()
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }

  // ---------- internal ----------
  private clear() {
    for (const o of [...this.furniture.children]) {
      o.traverse((c: any) => { c.geometry?.dispose(); c.material?.dispose?.() })
      this.furniture.remove(o)
    }
    this.meshes = []
    this.hovered = null
  }

  private isSelected(ud: any) {
    const s = this.sel
    if (!s || s.partId !== ud.partId) return false
    return s.single ? ud.idx === s.idx : !ud.overridden
  }

  private paint() {
    const h = this.hovered?.userData
    for (const m of this.meshes) {
      const ud = m.userData
      const selected = this.isSelected(ud)
      ud.outline.visible = selected
      let em = '#000000', ei = 0
      if (ud.level === 'error') { em = '#d92d20'; ei = 0.45 }
      else if (ud.level === 'warn') { em = '#dc6803'; ei = 0.35 }
      else if (!selected && h && h.partId === ud.partId && (h.overridden ? this.hovered === m : !ud.overridden)) {
        em = '#5b8fe0'; ei = 0.25
      }
      const mat = m.material as THREE.MeshStandardMaterial
      mat.emissive.set(em)
      mat.emissiveIntensity = ei
    }
    this.render()
  }

  /** elemen melayang di atas kanvas (chat kiri, panel kanan); pusat tampilan digeser ke area yang masih terlihat */
  setInsets(left: HTMLElement | null, right: HTMLElement | null) {
    this.insetEls = { left, right }
    this.ro.disconnect()
    this.ro.observe(this.canvas)
    for (const el of [left, right]) if (el) this.ro.observe(el)
    this.resize()
  }

  private measureInset(el: HTMLElement | null, side: 'left' | 'right') {
    if (!el || !el.isConnected) return 0
    const c = this.canvas.getBoundingClientRect(), a = el.getBoundingClientRect()
    const overlapY = Math.min(c.bottom, a.bottom) - Math.max(c.top, a.top)
    if (a.width === 0 || overlapY < c.height * 0.5) return 0
    if (side === 'right') return a.left <= c.left ? 0 : Math.max(0, c.right - a.left)
    return a.right >= c.right ? 0 : Math.max(0, a.right - c.left)
  }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.insetL = Math.min(this.measureInset(this.insetEls.left, 'left'), w * 0.4)
    this.insetR = Math.min(this.measureInset(this.insetEls.right, 'right'), w * 0.4)
    const d = this.insetR - this.insetL
    if (d !== 0) {
      // bingkai virtual diperlebar ke sisi yang lebih tertutup: pusat proyeksi = tengah area yang terlihat
      this.camera.aspect = (w + Math.abs(d)) / h
      this.camera.setViewOffset(w + Math.abs(d), h, d > 0 ? d : 0, 0, w, h)
    } else {
      this.camera.aspect = w / h
      this.camera.clearViewOffset()
    }
    this.camera.updateProjectionMatrix()
    this.render()
  }

  render() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.renderer.render(this.scene, this.camera)
    })
  }

  private hit(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    this.ray.setFromCamera(ndc, this.camera)
    return (this.ray.intersectObjects(this.meshes, false)[0]?.object as THREE.Mesh) ?? null
  }

  private onDown = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY } }
  private onUp = (e: PointerEvent) => {
    if (!this.down) return
    const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y)
    this.down = null
    if (moved > 5) return
    const m = this.hit(e)
    this.onPick(m ? { partId: m.userData.partId, idx: m.userData.idx, overridden: m.userData.overridden } : null)
  }
  private onMove = (e: PointerEvent) => {
    if (e.buttons) return
    const m = this.hit(e)
    if (m !== this.hovered) {
      this.hovered = m
      this.canvas.style.cursor = m ? 'pointer' : 'grab'
      this.paint()
    }
  }
  private onLeave = () => { if (this.hovered) { this.hovered = null; this.paint() } }
}

/** ubah warna CSS apa pun (termasuk oklch) ke hex lewat canvas 2D */
function toHex(color: string) {
  const c = document.createElement('canvas').getContext('2d')!
  c.fillStyle = '#000'
  c.fillStyle = color
  c.fillRect(0, 0, 1, 1)
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')
}


/** geometri per bentuk bagian. Ukuran = kotak pembatas (mm), dikali skala S. */
function shapeGeometry(part: any, inst: any): THREE.BufferGeometry {
  const { x, y, z } = inst.size
  const shape = part.shape
  if (part.kind === 'panel' && (shape === 'ellipse' || shape === 'round')) {
    // silinder pipih; sumbu = sisi tertipis papan
    const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 72)
    const thin = Math.min(x, y, z)
    if (thin === x) g.rotateZ(Math.PI / 2)
    else if (thin === z) g.rotateX(Math.PI / 2)
    g.scale(x * S, y * S, z * S)
    return g
  }
  if (part.kind === 'bar' && (shape === 'round' || shape === 'spiral')) {
    const ax = part.axis as 'x' | 'y' | 'z'
    const L = inst.size[ax] * S
    let g: THREE.BufferGeometry
    if (shape === 'round') {
      const d = Math.min(...(['x', 'y', 'z'] as const).filter((k) => k !== ax).map((k) => inst.size[k]))
      g = new THREE.CylinderGeometry((d / 2) * S, (d / 2) * S, L, 32)
    } else {
      const tube = (inst.m.p / 2) * S
      const R = ((part.coil ?? 120) / 2) * S - tube
      const turns = part.turns ?? 4
      const n = Math.max(64, Math.round(turns * 48))
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= n; i++) {
        const t = i / n, a = t * turns * Math.PI * 2
        pts.push(new THREE.Vector3(Math.cos(a) * R, (t - 0.5) * (L - 2 * tube), Math.sin(a) * R))
      }
      const helix = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, tube, 12, false)
      // pelat bulat di kedua ujung (dudukan ke lantai & ke papan), tebal 6 mm
      const pt = 6 * S, pr = R + tube
      const top = new THREE.CylinderGeometry(pr, pr, pt, 40).translate(0, L / 2 - pt / 2, 0)
      const bottom = new THREE.CylinderGeometry(pr, pr, pt, 40).translate(0, -L / 2 + pt / 2, 0)
      g = mergeGeometries([helix.toNonIndexed(), top.toNonIndexed(), bottom.toNonIndexed()]) ?? helix
    }
    if (ax === 'x') g.rotateZ(Math.PI / 2)
    else if (ax === 'z') g.rotateX(Math.PI / 2)
    return g
  }
  return new THREE.BoxGeometry(x * S, y * S, z * S)
}
