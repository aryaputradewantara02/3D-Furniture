import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js"
import { legOutward, makeSplayedLeg } from "./legShape"
import { createMetalEnvironment } from "./metalEnvironment"
import { isSoftShape, makeSoftGeometry, type SoftShape, type Tufts } from "./softShapes"
import { applySurfaceUv, makeSurfaceMaterial, type SurfaceKind } from "./surfaceMaterials"
import { applyFurnitureToneMapping } from "./toneMapping"

export type ModelStats = {
  width: number   // raw bounding box X (units)
  depth: number   // raw bounding box Z (units)
  height: number  // raw bounding box Y (units)
  meshes: number
  triangles: number
}

export const DEFAULT_EXPOSURE = 1

const SNAPSHOT_FOV = 18

export type CameraView = "persp" | "front" | "side" | "top"

export type PartActionType = "flip_open" | "pop_up" | "slide_out" | "hinge_left" | "hinge_right"

export type PartAction = {
  type: PartActionType
  label?: string
  amount?: number // derajat untuk flip/hinge (default 80), meter untuk pop_up/slide_out
}

type AttachedChild = {
  mesh: THREE.Mesh
  basePos: THREE.Vector3
  baseQuat: THREE.Quaternion
}

type AnimEntry = {
  mesh: THREE.Mesh
  action: PartAction
  basePos: THREE.Vector3
  baseEuler: THREE.Euler
  baseQuat: THREE.Quaternion
  boxSize: THREE.Vector3
  current: number // 0 = tertutup, 1 = terbuka
  target: number
  interior?: THREE.Group
  attached: AttachedChild[]
}

export class GlbViewer {
  private el: HTMLElement
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private controls: OrbitControls
  private pmrem: THREE.PMREMGenerator
  private envTex: THREE.Texture
  private metalEnvTex: THREE.Texture
  private modelGroup: THREE.Group | null = null
  private baseDimsMm = { w: 1000, d: 1000, h: 1000 }
  private grid: THREE.GridHelper
  private loader = new GLTFLoader()
  private raycaster = new THREE.Raycaster()
  private selectionHighlights = new Map<number, { mesh: THREE.Mesh; outline: THREE.LineSegments }>()
  private meshByPartIndex = new Map<number, THREE.Mesh>()
  private anims = new Map<number, AnimEntry>()
  private onPartSelect?: (partIndex: number | null, meshName: string | null) => void
  private onBoxSelect?: (partIndices: number[]) => void
  private onActionToggle?: (partIndex: number, isOpen: boolean) => void
  private handleDblClick: (ev: MouseEvent) => void
  private handlePointerDown: (ev: PointerEvent) => void
  private handlePointerMove: (ev: PointerEvent) => void
  private handlePointerUp: (ev: PointerEvent) => void
  private pointerDownPos = { x: 0, y: 0 }
  private boxSelectMode = false
  private isDraggingBox = false
  private boxStart = { x: 0, y: 0 }
  private boxEl: HTMLDivElement
  private raf = 0
  private ro: ResizeObserver
  private radius = 2.4
  private center = new THREE.Vector3(0, 0.45, 0)
  private wireframe = false
  private insetLeft = 0
  private insetRight = 0
  private currentOffsetX = 0
  private targetOffsetX = 0

  constructor(el: HTMLElement, opts?: {
    onPartSelect?: (partIndex: number | null, meshName: string | null) => void
    onBoxSelect?: (partIndices: number[]) => void
    onActionToggle?: (partIndex: number, isOpen: boolean) => void
  }) {
    this.el = el
    this.onPartSelect = opts?.onPartSelect
    this.onBoxSelect = opts?.onBoxSelect
    this.onActionToggle = opts?.onActionToggle
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color("#f3f1ec")
    this.scene.fog = new THREE.Fog("#f3f1ec", 11, 26)

    const w = Math.max(1, el.clientWidth)
    const h = Math.max(1, el.clientHeight)
    this.camera = new THREE.PerspectiveCamera(35, w / h, 0.02, 100)
    this.camera.position.set(2.8, 2.1, 3.2)

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(w, h)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
<<<<<<< HEAD
    // Menjaga warna bahan tetap dekat dengan hex di spec; ACES menggeser warna dan kontrasnya
    applyFurnitureToneMapping(this.renderer)
    this.renderer.toneMappingExposure = DEFAULT_EXPOSURE
=======
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.04
>>>>>>> 05c143a (enhance 3D design, changing ui/ux)
    el.appendChild(this.renderer.domElement)

    this.pmrem = new THREE.PMREMGenerator(this.renderer)
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.metalEnvTex = createMetalEnvironment(this.pmrem)
    this.scene.environment = this.envTex
<<<<<<< HEAD
    // RoomEnvironment sudah jadi cahaya ambient; intensitas penuh membuat warna bahan terlalu terang
    this.scene.environmentIntensity = 0.45
=======

    // Pencahayaan 3-titik fotografi studio (Key hangat, Fill sejuk, Rim belakang untuk kilau tepi kain)
    const hemi = new THREE.HemisphereLight(0xfffdf8, 0xd8d3c8, 0.65)
    this.scene.add(hemi)
>>>>>>> 05c143a (enhance 3D design, changing ui/ux)

    const key = new THREE.DirectionalLight(0xfff6e9, 1.55)
    key.position.set(4.2, 6.8, 4.8)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.near = 0.5
    key.shadow.camera.far = 22
    const d = 3.6
    key.shadow.camera.left = -d
    key.shadow.camera.right = d
    key.shadow.camera.top = d
    key.shadow.camera.bottom = -d
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.015
    key.shadow.radius = 4
    this.scene.add(key)

    const fill = new THREE.DirectionalLight(0xdbeafe, 0.45)
    fill.position.set(-5.0, 3.2, 2.5)
    this.scene.add(fill)

    const rim = new THREE.DirectionalLight(0xfef3c7, 0.6)
    rim.position.set(-3.2, 4.5, -5.2)
    this.scene.add(rim)

    // Lantai bayangan lembut & grid halus
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 36),
      new THREE.ShadowMaterial({ opacity: 0.22 })
    )
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.scene.add(floor)

    this.grid = new THREE.GridHelper(12, 24, 0xd6d2c8, 0xe7e4dc)
    this.grid.position.y = 0.001
    this.scene.add(this.grid)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.07
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.minDistance = 0.5
    this.controls.maxDistance = 20
    this.controls.target.copy(this.center)

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(el)

    this.handleDblClick = (ev: MouseEvent) => {
      if (!this.modelGroup) return
      const rect = this.renderer.domElement.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1
      )
      this.raycaster.setFromCamera(ndc, this.camera)
      const targets: THREE.Object3D[] = []
      const outlineSet = new Set(Array.from(this.selectionHighlights.values()).map((h) => h.outline))
      this.modelGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && !outlineSet.has(o as THREE.LineSegments) && !o.userData.isInterior) targets.push(o)
      })
      const hits = this.raycaster.intersectObjects(targets, false)
      if (!hits.length) {
        this.onPartSelect?.(null, null)
        return
      }
      // Jika beberapa mesh menempel tipis hampir sebidang, prioritaskan partIndex lebih tinggi (komponen baru)
      const nearestDist = hits[0].distance
      let chosen = hits[0].object as THREE.Mesh
      let chosenIdx = typeof chosen.userData.partIndex === "number" ? chosen.userData.partIndex : -1
      for (const h of hits) {
        if (h.distance - nearestDist > 0.02) break
        const m = h.object as THREE.Mesh
        const mIdx = typeof m.userData.partIndex === "number" ? m.userData.partIndex : -1
        if (mIdx > chosenIdx) {
          chosen = m
          chosenIdx = mIdx
        }
      }
      const idx = chosenIdx >= 0 ? chosenIdx : null
      this.onPartSelect?.(idx, chosen.name || null)
    }
    this.boxEl = document.createElement("div")
    this.boxEl.style.cssText =
      "position:fixed;display:none;pointer-events:none;z-index:40;border:1.5px solid #2563eb;background:rgba(37,99,235,0.14);border-radius:4px;"
    document.body.appendChild(this.boxEl)

    this.handlePointerDown = (ev: PointerEvent) => {
      this.pointerDownPos = { x: ev.clientX, y: ev.clientY }
      if (ev.button === 0 && (this.boxSelectMode || ev.shiftKey) && this.modelGroup) {
        this.isDraggingBox = true
        this.boxStart = { x: ev.clientX, y: ev.clientY }
        this.controls.enabled = false
        this.boxEl.style.left = `${ev.clientX}px`
        this.boxEl.style.top = `${ev.clientY}px`
        this.boxEl.style.width = "0px"
        this.boxEl.style.height = "0px"
        this.boxEl.style.display = "block"
      }
    }
    this.handlePointerMove = (ev: PointerEvent) => {
      if (!this.isDraggingBox) return
      const x1 = Math.min(this.boxStart.x, ev.clientX)
      const y1 = Math.min(this.boxStart.y, ev.clientY)
      const w = Math.abs(ev.clientX - this.boxStart.x)
      const h = Math.abs(ev.clientY - this.boxStart.y)
      this.boxEl.style.left = `${x1}px`
      this.boxEl.style.top = `${y1}px`
      this.boxEl.style.width = `${w}px`
      this.boxEl.style.height = `${h}px`
    }
    this.handlePointerUp = (ev: PointerEvent) => {
      if (this.isDraggingBox) {
        this.isDraggingBox = false
        this.boxEl.style.display = "none"
        this.controls.enabled = !this.boxSelectMode
        const x1 = Math.min(this.boxStart.x, ev.clientX)
        const y1 = Math.min(this.boxStart.y, ev.clientY)
        const x2 = Math.max(this.boxStart.x, ev.clientX)
        const y2 = Math.max(this.boxStart.y, ev.clientY)
        if (x2 - x1 > 6 || y2 - y1 > 6) {
          const picked = this.pickPartsInScreenRect(x1, y1, x2, y2)
          this.onBoxSelect?.(picked)
          return
        }
      }
      if (ev.button !== 0 || !this.modelGroup || this.anims.size === 0 || this.boxSelectMode) return
      const dx = ev.clientX - this.pointerDownPos.x
      const dy = ev.clientY - this.pointerDownPos.y
      if (dx * dx + dy * dy > 25) return // abaikan drag kamera
      const rect = this.renderer.domElement.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1
      )
      this.raycaster.setFromCamera(ndc, this.camera)
      const actionTargets: THREE.Object3D[] = []
      const meshToActionIdx = new Map<THREE.Object3D, number>()
      for (const [idx, a] of this.anims) {
        actionTargets.push(a.mesh)
        meshToActionIdx.set(a.mesh, idx)
        for (const ch of a.attached) {
          actionTargets.push(ch.mesh)
          meshToActionIdx.set(ch.mesh, idx)
        }
      }
      const hits = this.raycaster.intersectObjects(actionTargets, false)
      if (!hits.length) return
      const idx = meshToActionIdx.get(hits[0].object) ?? -1
      if (idx >= 0) this.togglePartAction(idx)
    }
    this.renderer.domElement.addEventListener("pointerdown", this.handlePointerDown)
    window.addEventListener("pointermove", this.handlePointerMove)
    window.addEventListener("pointerup", this.handlePointerUp)
    this.renderer.domElement.addEventListener("dblclick", this.handleDblClick)

    const tick = () => {
      this.raf = requestAnimationFrame(tick)
      this.stepAnimations()
      this.stepCameraOffset()
      this.controls.update()
      this.renderer.render(this.scene, this.camera)
    }
    tick()
  }

  setBoxSelectMode(on: boolean) {
    this.boxSelectMode = on
    this.controls.enabled = !on
    this.renderer.domElement.style.cursor = on ? "crosshair" : ""
  }

  private pickPartsInScreenRect(x1: number, y1: number, x2: number, y2: number): number[] {
    const rect = this.renderer.domElement.getBoundingClientRect()
    const picked: number[] = []
    const v = new THREE.Vector3()
    const box = new THREE.Box3()
    const ctr = new THREE.Vector3()

    const toScreen = (pt: THREE.Vector3) => {
      v.copy(pt).project(this.camera)
      return {
        x: rect.left + ((v.x + 1) / 2) * rect.width,
        y: rect.top + ((-v.y + 1) / 2) * rect.height,
        inFront: v.z >= -1 && v.z <= 1,
      }
    }
    const inside = (sx: number, sy: number) => sx >= x1 && sx <= x2 && sy >= y1 && sy <= y2

    for (const [idx, mesh] of this.meshByPartIndex) {
      mesh.updateWorldMatrix(true, false)
      box.setFromObject(mesh)
      box.getCenter(ctr)
      const sc = toScreen(ctr)
      if (sc.inFront && inside(sc.x, sc.y)) {
        picked.push(idx)
        continue
      }
      // Cek 8 sudut bounding box komponen: jika minimal 2 sudut masuk kotak seleksi, ikut terpilih
      const xs = [box.min.x, box.max.x], ys = [box.min.y, box.max.y], zs = [box.min.z, box.max.z]
      let hits = 0
      for (const cx of xs) for (const cy of ys) for (const cz of zs) {
        const p = toScreen(new THREE.Vector3(cx, cy, cz))
        if (p.inFront && inside(p.x, p.y)) hits++
      }
      if (hits >= 2) picked.push(idx)
    }
    return picked
  }

  setViewportInsets(leftPx: number, rightPx: number) {
    this.insetLeft = Math.max(0, leftPx)
    this.insetRight = Math.max(0, rightPx)
    this.targetOffsetX = (this.insetRight - this.insetLeft) / 2
  }

  private stepCameraOffset() {
    const diff = this.targetOffsetX - this.currentOffsetX
    if (Math.abs(diff) < 0.3) {
      if (this.currentOffsetX !== this.targetOffsetX) {
        this.currentOffsetX = this.targetOffsetX
        this.applyCameraOffset()
      }
      return
    }
    this.currentOffsetX += diff * 0.16
    this.applyCameraOffset()
  }

  private applyCameraOffset() {
    const w = Math.max(1, this.el.clientWidth)
    const h = Math.max(1, this.el.clientHeight)
    if (Math.abs(this.currentOffsetX) < 0.5) this.camera.clearViewOffset()
    else this.camera.setViewOffset(w, h, this.currentOffsetX, 0, w, h)
    this.camera.updateProjectionMatrix()
  }

  private resize() {
    const w = Math.max(1, this.el.clientWidth)
    const h = Math.max(1, this.el.clientHeight)
    this.camera.aspect = w / h
    this.applyCameraOffset()
    this.renderer.setSize(w, h)
  }

  private clearSelectionHighlight() {
    for (const { mesh, outline } of this.selectionHighlights.values()) {
      outline.parent?.remove(outline)
      outline.geometry.dispose()
      ;(outline.material as THREE.Material).dispose()
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mt of mats) {
        if ("emissive" in mt) (mt as THREE.MeshStandardMaterial).emissive.setHex(0x000000)
      }
    }
    this.selectionHighlights.clear()
  }

  selectParts(partIndices: number[]) {
    this.clearSelectionHighlight()
    for (const idx of partIndices) {
      const mesh = this.meshByPartIndex.get(idx)
      if (!mesh || this.selectionHighlights.has(idx)) continue
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mt of mats) {
        if ("emissive" in mt) {
          ;(mt as THREE.MeshStandardMaterial).emissive.setHex(0x1d4ed8)
          ;(mt as THREE.MeshStandardMaterial).emissiveIntensity = 0.22
        }
      }
      const outline = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry, 25),
        new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false, transparent: true, opacity: 0.9 })
      )
      outline.renderOrder = 999
      mesh.add(outline)
      this.selectionHighlights.set(idx, { mesh, outline })
    }
  }

  selectPart(partIndex: number | null) {
    this.selectParts(partIndex == null ? [] : [partIndex])
  }

  private disposeGroup(g?: THREE.Group) {
    if (!g) return
    g.parent?.remove(g)
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        for (const mt of mats) mt?.dispose()
      }
    })
  }

  private buildActionInterior(mesh: THREE.Mesh, action: PartAction, basePos: THREE.Vector3, baseEuler: THREE.Euler, boxSize: THREE.Vector3): THREE.Group | undefined {
    const [w, h, d] = [boxSize.x, boxSize.y, boxSize.z]
    const po = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }
    const darkMetal = new THREE.MeshStandardMaterial({ color: "#18181b", roughness: 0.4, metalness: 0.6, ...po })
    const innerCavity = new THREE.MeshStandardMaterial({ color: "#111216", roughness: 0.9, metalness: 0.05, ...po })
    const socketPlate = new THREE.MeshStandardMaterial({ color: "#27272a", roughness: 0.5, metalness: 0.25, ...po })
    const portSilver = new THREE.MeshStandardMaterial({ color: "#a1a1aa", roughness: 0.25, metalness: 0.85, ...po })
    const ledGreen = new THREE.MeshStandardMaterial({ color: "#22c55e", emissive: "#22c55e", emissiveIntensity: 1.4, roughness: 0.2, ...po })
    const birchWood = makeSurfaceMaterial("wood", "#c9b394")
    const shelfWood = makeSurfaceMaterial("wood", "#9c7e5d")
    Object.assign(shelfWood, po)

    const addBox = (parent: THREE.Group, sx: number, sy: number, sz: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const size: [number, number, number] = [Math.max(0.002, sx), Math.max(0.002, sy), Math.max(0.002, sz)]
      const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat)
      if (mat.name === "wood") applySurfaceUv(m.geometry, "box", size, "wood", parent.children.length)
      m.position.set(x, y, z)
      m.userData.isInterior = true
      parent.add(m)
      return m
    }

    if (action.type === "flip_open") {
      // Modul soket charging station di bawah tutup yang terbuka
      const g = new THREE.Group()
      g.position.copy(basePos)
      g.rotation.copy(baseEuler)
      const bayH = Math.max(0.006, h * 0.7)
      const bw = w * 0.94, bd = d * 0.92
      // Bak gelap & bingkai logam
      addBox(g, bw, bayH, bd, 0, -h * 0.15, 0, innerCavity)
      const topY = bayH * 0.36
      const alongX = bw >= bd
      const span = alongX ? bw : bd
      const cross = alongX ? bd : bw
      const count = span > 0.22 ? 3 : 2
      // 2-3 stop kontak AC + port USB
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) / 2) * (span * 0.28)
        const sx = alongX ? span * 0.2 : cross * 0.56
        const sz = alongX ? cross * 0.56 : span * 0.2
        const px = alongX ? offset : 0
        const pz = alongX ? 0 : offset
        // Faceplate stop kontak
        addBox(g, sx, 0.004, sz, px, topY, pz, socketPlate)
        // 2 lubang colokan AC
        const holeS = Math.min(sx, sz) * 0.18
        addBox(g, holeS, 0.005, holeS, px - holeS * 1.1, topY + 0.001, pz, innerCavity)
        addBox(g, holeS, 0.005, holeS, px + holeS * 1.1, topY + 0.001, pz, innerCavity)
      }
      // Port USB-A & USB-C di ujung kanan/bawah + LED hijau
      const usbOff = (span * 0.41)
      addBox(g, alongX ? 0.014 : 0.022, 0.0045, alongX ? 0.022 : 0.014, alongX ? usbOff : 0, topY + 0.0005, alongX ? 0 : usbOff, portSilver)
      addBox(g, 0.006, 0.005, 0.006, alongX ? -usbOff : 0, topY + 0.001, alongX ? 0 : -usbOff, ledGreen)
      g.visible = false
      mesh.parent?.add(g)
      return g
    }

    if (action.type === "pop_up") {
      // Menara soket vertikal yang ikut naik dari bawah tutup saat pop-up
      const g = new THREE.Group()
      const towerH = Math.max(0.06, action.amount ?? 0.11)
      const tw = w * 0.86, td = d * 0.86
      addBox(g, tw, towerH, td, 0, -h / 2 - towerH / 2, 0, darkMetal)
      // 2 stop kontak + USB di sisi depan (+Z) & belakang (-Z)
      for (const faceSign of [1, -1]) {
        const fz = faceSign * (td / 2 + 0.0015)
        addBox(g, tw * 0.68, towerH * 0.34, 0.003, 0, -h / 2 - towerH * 0.32, fz, socketPlate)
        addBox(g, tw * 0.12, towerH * 0.1, 0.004, -tw * 0.14, -h / 2 - towerH * 0.32, fz, innerCavity)
        addBox(g, tw * 0.12, towerH * 0.1, 0.004, tw * 0.14, -h / 2 - towerH * 0.32, fz, innerCavity)
        // USB port & LED
        addBox(g, tw * 0.32, towerH * 0.12, 0.004, 0, -h / 2 - towerH * 0.68, fz, portSilver)
        addBox(g, 0.007, 0.007, 0.004, tw * 0.25, -h / 2 - towerH * 0.68, fz, ledGreen)
      }
      g.visible = false
      mesh.add(g)
      return g
    }

    if (action.type === "slide_out") {
      // Boks laci berongga yang ikut meluncur keluar di belakang panel depan
      const g = new THREE.Group()
      const boxD = Math.max(0.24, (action.amount ?? 0.28) * 1.15)
      const bw = w * 0.92, bh = Math.max(0.06, h * 0.82), wall = 0.014
      const zCenter = -d / 2 - boxD / 2
      // Alas bawah laci
      addBox(g, bw, wall, boxD, 0, -bh / 2 + wall / 2, zCenter, birchWood)
      // Dinding kiri & kanan
      addBox(g, wall, bh, boxD, -bw / 2 + wall / 2, 0, zCenter, birchWood)
      addBox(g, wall, bh, boxD, bw / 2 - wall / 2, 0, zCenter, birchWood)
      // Dinding belakang
      addBox(g, bw, bh, wall, 0, 0, -d / 2 - boxD + wall / 2, birchWood)
      // Rel logam kiri & kanan
      addBox(g, 0.008, 0.022, boxD * 0.92, -bw / 2 - 0.004, 0, zCenter, portSilver)
      addBox(g, 0.008, 0.022, boxD * 0.92, bw / 2 + 0.004, 0, zCenter, portSilver)
      g.visible = false
      mesh.add(g)
      return g
    }

    if (action.type === "hinge_left" || action.type === "hinge_right") {
      // Ruang dalam lemari gelap + rak horizontal tepat di balik pintu (maju +4mm dari dinding belakang agar bebas Z-fighting)
      const g = new THREE.Group()
      g.position.copy(basePos)
      g.rotation.copy(baseEuler)
      const iw = w * 0.94, ih = h * 0.94
      const frameT = Math.min(0.024, iw * 0.06)
      const backZ = -d / 2 + 0.004
      // Panel belakang gelap bersih di depan permukaan badan lemari
      addBox(g, iw, ih, 0.004, 0, 0, backZ, innerCavity)
      // Bingkai ruang dalam (kiri, kanan, atas, bawah)
      addBox(g, frameT, ih, 0.012, -iw / 2 + frameT / 2, 0, backZ + 0.006, darkMetal)
      addBox(g, frameT, ih, 0.012, iw / 2 - frameT / 2, 0, backZ + 0.006, darkMetal)
      addBox(g, iw, frameT, 0.012, 0, ih / 2 - frameT / 2, backZ + 0.006, darkMetal)
      addBox(g, iw, frameT, 0.012, 0, -ih / 2 + frameT / 2, backZ + 0.006, darkMetal)
      // 1 atau 2 rak horizontal di dalam lemari
      const shelfCount = ih > 0.5 ? 2 : 1
      for (let i = 1; i <= shelfCount; i++) {
        const sy = -ih / 2 + (ih / (shelfCount + 1)) * i
        addBox(g, iw - frameT * 2, 0.018, 0.016, 0, sy, backZ + 0.009, shelfWood)
      }
      // 2 engsel logam perak realistis di sisi engsel pintu
      const hingeX = (action.type === "hinge_left" ? -1 : 1) * (iw / 2 - frameT * 0.65)
      for (const hy of [-ih * 0.32, ih * 0.32]) {
        addBox(g, 0.018, 0.042, 0.018, hingeX, hy, backZ + 0.01, portSilver)
      }
      g.visible = false
      mesh.parent?.add(g)
      return g
    }

    return undefined
  }

  private findAttachedAccessories(parentIdx: number, parentMesh: THREE.Mesh, boxSize: THREE.Vector3, allActionIndices: Set<number>): AttachedChild[] {
    const pPos = parentMesh.position
    const pMinX = pPos.x - boxSize.x / 2, pMaxX = pPos.x + boxSize.x / 2
    const pMinY = pPos.y - boxSize.y / 2, pMaxY = pPos.y + boxSize.y / 2
    const pMinZ = pPos.z - boxSize.z / 2, pMaxZ = pPos.z + boxSize.z / 2
    const pVol = Math.max(0.00001, boxSize.x * boxSize.y * boxSize.z)
    const margin = 0.04 // 4 cm toleransi menempel untuk gagang/knob/list
    const result: AttachedChild[] = []

    for (const [idx, other] of this.meshByPartIndex) {
      if (idx === parentIdx || allActionIndices.has(idx) || other.parent !== parentMesh.parent) continue
      other.geometry.computeBoundingBox()
      const obb = other.geometry.boundingBox
      if (!obb) continue
      const oSize = new THREE.Vector3()
      obb.getSize(oSize)
      const oVol = oSize.x * oSize.y * oSize.z
      // Hanya komponen aksesori yang jauh lebih kecil dari pintu/laci (mis. gagang, knob, tombol)
      if (oVol > pVol * 0.45) continue
      const oPos = other.position
      const oMinX = oPos.x - oSize.x / 2, oMaxX = oPos.x + oSize.x / 2
      const oMinY = oPos.y - oSize.y / 2, oMaxY = oPos.y + oSize.y / 2
      const oMinZ = oPos.z - oSize.z / 2, oMaxZ = oPos.z + oSize.z / 2
      const overlapX = oMaxX >= pMinX - 0.01 && oMinX <= pMaxX + 0.01
      const overlapY = oMaxY >= pMinY - 0.01 && oMinY <= pMaxY + 0.01
      const overlapZ = oMaxZ >= pMinZ - margin && oMinZ <= pMaxZ + margin
      const centerInsideXY = oPos.x >= pMinX - 0.01 && oPos.x <= pMaxX + 0.01 && oPos.y >= pMinY - 0.01 && oPos.y <= pMaxY + 0.01
      const centerInsideXZ = oPos.x >= pMinX - 0.01 && oPos.x <= pMaxX + 0.01 && oPos.z >= pMinZ - 0.01 && oPos.z <= pMaxZ + 0.01
      const touchTopY = oMinY <= pMaxY + margin && oMaxY >= pMinY - 0.01
      if ((overlapX && overlapY && overlapZ && centerInsideXY) || (overlapX && touchTopY && centerInsideXZ)) {
        result.push({
          mesh: other,
          basePos: other.position.clone(),
          baseQuat: other.quaternion.clone(),
        })
      }
    }
    return result
  }

  private restoreEntry(entry: AnimEntry) {
    entry.mesh.position.copy(entry.basePos)
    entry.mesh.rotation.copy(entry.baseEuler)
    for (const ch of entry.attached) {
      ch.mesh.position.copy(ch.basePos)
      ch.mesh.quaternion.copy(ch.baseQuat)
    }
    this.disposeGroup(entry.interior)
  }

  setPartActions(actions: Record<number, PartAction>) {
    const actionIdxSet = new Set(Object.keys(actions).map(Number))
    // Kembalikan posisi & hapus interior mesh lama yang tidak lagi punya action
    for (const [idx, entry] of this.anims) {
      if (!actions[idx]) {
        this.restoreEntry(entry)
        this.anims.delete(idx)
      }
    }
    for (const [k, action] of Object.entries(actions)) {
      const idx = Number(k)
      const mesh = this.meshByPartIndex.get(idx)
      if (!mesh) continue
      const prev = this.anims.get(idx)
      if (prev && prev.mesh === mesh && prev.action.type === action.type) {
        prev.action = action
        continue
      }
      if (prev) this.restoreEntry(prev)
      mesh.geometry.computeBoundingBox()
      const bb = mesh.geometry.boundingBox
      const boxSize = new THREE.Vector3(0.2, 0.05, 0.2)
      if (bb) bb.getSize(boxSize)
      const basePos = mesh.position.clone()
      const baseEuler = mesh.rotation.clone()
      const baseQuat = mesh.quaternion.clone()
      const interior = this.buildActionInterior(mesh, action, basePos, baseEuler, boxSize)
      const attached = this.findAttachedAccessories(idx, mesh, boxSize, actionIdxSet)
      this.anims.set(idx, {
        mesh,
        action,
        basePos,
        baseEuler,
        baseQuat,
        boxSize,
        current: 0,
        target: 0,
        interior,
        attached,
      })
    }
  }

  togglePartAction(partIndex: number, forceOpen?: boolean): boolean {
    const entry = this.anims.get(partIndex)
    if (!entry) return false
    entry.target = forceOpen != null ? (forceOpen ? 1 : 0) : (entry.target > 0.5 ? 0 : 1)
    const isOpen = entry.target > 0.5
    this.onActionToggle?.(partIndex, isOpen)
    return isOpen
  }

  setAllActions(open: boolean) {
    for (const [idx, entry] of this.anims) {
      entry.target = open ? 1 : 0
      this.onActionToggle?.(idx, open)
    }
  }

  private stepAnimations() {
    for (const entry of this.anims.values()) {
      const diff = entry.target - entry.current
      if (Math.abs(diff) < 0.0008) {
        if (entry.current !== entry.target) {
          entry.current = entry.target
          this.applyAnimPose(entry)
        }
        continue
      }
      entry.current += diff * 0.14
      this.applyAnimPose(entry)
    }
  }

  private applyAnimPose(entry: AnimEntry) {
    const t = entry.current
    const { mesh, action, basePos, baseEuler, baseQuat, boxSize, interior, attached } = entry
    mesh.position.copy(basePos)
    mesh.rotation.copy(baseEuler)
    if (interior) interior.visible = t > 0.015

    if (t <= 0) {
      for (const ch of attached) {
        ch.mesh.position.copy(ch.basePos)
        ch.mesh.quaternion.copy(ch.baseQuat)
      }
      return
    }

    if (action.type === "flip_open") {
      // Engsel di sisi belakang atas (-Z), tutup berputar ke atas membuka ruang di bawahnya
      const deg = action.amount ?? 80
      const angle = (deg * Math.PI) / 180 * t
      const pivotOffset = new THREE.Vector3(0, 0, -boxSize.z / 2)
      const rotated = pivotOffset.clone().negate().applyAxisAngle(new THREE.Vector3(1, 0, 0), -angle)
      mesh.rotation.x = baseEuler.x - angle
      mesh.position.copy(basePos).add(pivotOffset).add(rotated)
    } else if (action.type === "pop_up") {
      // Naik lurus ke atas (pop-up charging socket)
      const dist = action.amount ?? 0.10
      mesh.position.y = basePos.y + dist * t
    } else if (action.type === "slide_out") {
      // Meluncur keluar ke depan (+Z, seperti laci)
      const dist = action.amount ?? 0.28
      mesh.position.z = basePos.z + dist * t
    } else if (action.type === "hinge_left" || action.type === "hinge_right") {
      // Pintu lemari berputar pada engsel kiri/kanan
      const sign = action.type === "hinge_left" ? -1 : 1
      const deg = action.amount ?? 95
      const angle = ((deg * Math.PI) / 180) * t * sign
      const pivotOffset = new THREE.Vector3(sign * (boxSize.x / 2), 0, 0)
      const rotated = pivotOffset.clone().negate().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)
      mesh.rotation.y = baseEuler.y + angle
      mesh.position.copy(basePos).add(pivotOffset).add(rotated)
    }

    // Ikutkan gagang / knob / aksesori menempel 100% pada transformasi pintu/laci
    if (attached.length > 0) {
      const deltaQuat = mesh.quaternion.clone().multiply(baseQuat.clone().invert())
      for (const ch of attached) {
        const rel = ch.basePos.clone().sub(basePos).applyQuaternion(deltaQuat)
        ch.mesh.position.copy(mesh.position).add(rel)
        ch.mesh.quaternion.copy(deltaQuat).multiply(ch.baseQuat)
      }
    }
  }

  private clearModel() {
    this.clearSelectionHighlight()
    for (const entry of this.anims.values()) this.disposeGroup(entry.interior)
    this.meshByPartIndex.clear()
    this.anims.clear()
    if (!this.modelGroup) return
    this.scene.remove(this.modelGroup)
    this.modelGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        for (const mt of mats) {
          const std = mt as THREE.MeshStandardMaterial | undefined
          std?.map?.dispose()
          std?.normalMap?.dispose()
          mt?.dispose()
        }
      }
    })
    this.modelGroup = null
  }

  async loadUrl(url: string, opts?: { preserveCamera?: boolean; selectedPartIndices?: number[] }): Promise<ModelStats> {
    const gltf = await this.loader.loadAsync(url)
    return this.mountScene(gltf.scene, opts)
  }

  async loadBlob(blob: Blob, opts?: { preserveCamera?: boolean; selectedPartIndices?: number[] }): Promise<ModelStats> {
    const url = URL.createObjectURL(blob)
    try {
      return await this.loadUrl(url, opts)
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  private mountScene(root: THREE.Object3D, opts?: { preserveCamera?: boolean; selectedPartIndices?: number[] }): ModelStats {
    const prevScale = this.modelGroup ? this.modelGroup.scale.clone() : null
    this.clearModel()
    const wrap = new THREE.Group()
    wrap.add(root)

    // Hitung bounding box asli
    const rawBox = new THREE.Box3().setFromObject(root)
    const rawSize = new THREE.Vector3()
    rawBox.getSize(rawSize)
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.001)

    // Normalisasi ke skala visual studio (~2.8 unit lebar terpanjang) agar kamera selalu pas
    const normScale = 2.8 / maxDim
    root.scale.multiplyScalar(normScale)

    const normBox = new THREE.Box3().setFromObject(root)
    const normCenter = new THREE.Vector3()
    normBox.getCenter(normCenter)
    root.position.x -= normCenter.x
    root.position.z -= normCenter.z
    root.position.y -= normBox.min.y

    let meshes = 0
    let triangles = 0
    wrap.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh
        m.castShadow = true
        m.receiveShadow = true
        const match = m.name.match(/^part_(\d+)__(?:(fabric|leather|wood|metal|glass|marble|plastic)__)?/)
        const idx = match ? Number(match[1]) : meshes
        const matType = (match?.[2] as Vision3dPart["material"] | undefined)
        m.userData.partIndex = idx
        this.meshByPartIndex.set(idx, m)
        meshes++
        const g = m.geometry
        if (g.index) triangles += g.index.count / 3
        else if (g.attributes.position) triangles += g.attributes.position.count / 3
        // Upgrade ke MeshPhysicalMaterial + tekstur PBR studio (serat kain+sheen, urat kayu, kulit, marmer, brushed metal)
        if (matType && !Array.isArray(m.material) && m.material && "color" in m.material) {
          const hex = "#" + (m.material as THREE.MeshStandardMaterial).color.getHexString()
          m.material.dispose()
          m.material = createStudioPhysicalMaterial(matType, hex)
        } else if (Array.isArray(m.material)) {
          m.material = m.material.map((mt) => mt.clone())
        } else if (m.material) {
          m.material = m.material.clone()
        }
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        for (const mt of mats) {
          if ("wireframe" in mt) (mt as THREE.MeshStandardMaterial).wireframe = this.wireframe
          // Tanpa anisotropy, tekstur jadi buram saat permukaan dilihat miring
          const { map, normalMap } = mt as THREE.MeshStandardMaterial
          for (const tex of [map, normalMap]) if (tex) tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
          if ((mt as THREE.MeshStandardMaterial).metalness > 0.5) (mt as THREE.MeshStandardMaterial).envMap = this.metalEnvTex
          // Bayangan three.js tidak mengenal tembus pandang; kaca akan berbayang sepekat kayu
          if (mt.transparent) m.castShadow = false
        }
      }
    })

    if (opts?.preserveCamera && prevScale) wrap.scale.copy(prevScale)
    this.modelGroup = wrap
    this.scene.add(wrap)

    const finalBox = new THREE.Box3().setFromObject(wrap)
    const sphere = new THREE.Sphere()
    finalBox.getBoundingSphere(sphere)
    this.center.copy(sphere.center)
    this.radius = Math.max(sphere.radius, 0.6)
    if (!opts?.preserveCamera) this.setView("persp")
    if (opts?.selectedPartIndices?.length) this.selectParts(opts.selectedPartIndices)

    return {
      width: rawSize.x,
      depth: rawSize.z,
      height: rawSize.y,
      meshes,
      triangles: Math.round(triangles),
    }
  }

  setView(view: CameraView) {
    const dist = this.radius * 2.5
    this.controls.target.copy(this.center)
    if (view === "persp") this.camera.position.set(this.center.x + dist * 0.72, this.center.y + dist * 0.56, this.center.z + dist * 0.78)
    else if (view === "front") this.camera.position.set(this.center.x, this.center.y + dist * 0.08, this.center.z + dist * 1.15)
    else if (view === "side") this.camera.position.set(this.center.x + dist * 1.15, this.center.y + dist * 0.08, this.center.z)
    else if (view === "top") this.camera.position.set(this.center.x, this.center.y + dist * 1.35, this.center.z + 0.01)
    this.controls.update()
  }

  setWireframe(on: boolean) {
    this.wireframe = on
    if (!this.modelGroup) return
    this.modelGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mats = Array.isArray((o as THREE.Mesh).material) ? (o as THREE.Mesh).material as THREE.Material[] : [(o as THREE.Mesh).material as THREE.Material]
        for (const mt of mats) if ("wireframe" in mt) (mt as THREE.MeshStandardMaterial).wireframe = on
      }
    })
  }

  setAutoRotate(on: boolean) {
    this.controls.autoRotate = on
    this.controls.autoRotateSpeed = 1.6
  }

  setGrid(on: boolean) {
    this.grid.visible = on
  }

  setBaseDimsMm(w: number, d: number, h: number) {
    this.baseDimsMm = {
      w: Math.max(1, w),
      d: Math.max(1, d),
      h: Math.max(1, h),
    }
    if (this.modelGroup) this.modelGroup.scale.set(1, 1, 1)
  }

  setDimensions(w: number, d: number, h: number) {
    if (!this.modelGroup) return
    const sx = Math.max(0.05, w / this.baseDimsMm.w)
    const sz = Math.max(0.05, d / this.baseDimsMm.d)
    const sy = Math.max(0.05, h / this.baseDimsMm.h)
    this.modelGroup.scale.set(sx, sy, sz)
  }

  async exportCurrentGlb(wMm: number, dMm: number, hMm: number): Promise<Blob | null> {
    if (!this.modelGroup) return null
    const clone = this.modelGroup.clone(true)
    const box = new THREE.Box3().setFromObject(clone)
    const sz = new THREE.Vector3()
    box.getSize(sz)
    // Ubah skala ekspor agar ukuran file GLB persis sesuai meter nyata (mm / 1000)
    const sx = sz.x > 0 ? (wMm / 1000) / sz.x : 1
    const sy = sz.y > 0 ? (hMm / 1000) / sz.y : 1
    const szScale = sz.z > 0 ? (dMm / 1000) / sz.z : 1
    const root = new THREE.Group()
    clone.scale.multiply(new THREE.Vector3(sx, sy, szScale))
    root.add(clone)
    const exporter = new GLTFExporter()
    const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(root, (res) => resolve(res as ArrayBuffer), (err) => reject(err), { binary: true })
    })
    return new Blob([buf], { type: "model/gltf-binary" })
  }

<<<<<<< HEAD
  /** Potret model dari sudut kamera tertentu, memenuhi bingkai. Dipakai untuk dibandingkan dengan foto referensi. */
  snapshot({ yaw, pitch }: PhotoCamera): string {
    this.renderer.setPixelRatio(1) // cukup untuk AI; resolusi retina hanya memperbesar kiriman
    // Foto produk umumnya memakai lensa agak panjang; sudut lebar membuat bagian belakang tampak terlalu kecil
    this.camera.fov = SNAPSHOT_FOV
    this.camera.updateProjectionMatrix()
    const box = new THREE.Box3().setFromObject(this.modelGroup ?? this.scene)
    const center = box.getCenter(new THREE.Vector3())
    const [a, b] = [THREE.MathUtils.degToRad(yaw), THREE.MathUtils.degToRad(pitch)]
    const back = new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b))
    const right = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a))
    const up = new THREE.Vector3().crossVectors(back, right)
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 0.88
    const tanH = tanV * this.camera.aspect
    let dist = 0.5
    for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center)
      dist = Math.max(dist, corner.dot(back) + Math.max(Math.abs(corner.dot(right)) / tanH, Math.abs(corner.dot(up)) / tanV))
    }
    this.controls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(back, dist)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    return this.renderer.domElement.toDataURL("image/jpeg", 0.88)
=======
  captureThumbnail(width = 512, height = 320): string | null {
    if (!this.modelGroup) return null
    const prevGrid = this.grid.visible
    this.grid.visible = false
    this.camera.clearViewOffset()
    this.camera.updateProjectionMatrix()
    const hiddenOutlines: THREE.LineSegments[] = []
    for (const { mesh, outline } of this.selectionHighlights.values()) {
      if (outline.visible) { outline.visible = false; hiddenOutlines.push(outline) }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mt of mats) if ("emissive" in mt) (mt as THREE.MeshStandardMaterial).emissive.setHex(0x000000)
    }
    this.renderer.render(this.scene, this.camera)
    const src = this.renderer.domElement
    const out = document.createElement("canvas")
    out.width = width
    out.height = height
    const ctx = out.getContext("2d")
    let dataUrl: string | null = null
    if (ctx && src.width > 0 && src.height > 0) {
      ctx.fillStyle = "#f3f2ee"
      ctx.fillRect(0, 0, width, height)
      const scale = Math.min(width / src.width, height / src.height) * 1.15
      const dw = src.width * scale
      const dh = src.height * scale
      ctx.drawImage(src, (width - dw) / 2, (height - dh) / 2, dw, dh)
      dataUrl = out.toDataURL("image/jpeg", 0.86)
    }
    this.grid.visible = prevGrid
    this.applyCameraOffset()
    for (const o of hiddenOutlines) o.visible = true
    for (const { mesh } of this.selectionHighlights.values()) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mt of mats) {
        if ("emissive" in mt) {
          ;(mt as THREE.MeshStandardMaterial).emissive.setHex(0x1d4ed8)
          ;(mt as THREE.MeshStandardMaterial).emissiveIntensity = 0.22
        }
      }
    }
    this.renderer.render(this.scene, this.camera)
    return dataUrl
>>>>>>> 05c143a (enhance 3D design, changing ui/ux)
  }

  setExposure(val: number) {
    this.renderer.toneMappingExposure = val
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown)
    window.removeEventListener("pointermove", this.handlePointerMove)
    window.removeEventListener("pointerup", this.handlePointerUp)
    this.renderer.domElement.removeEventListener("dblclick", this.handleDblClick)
    this.boxEl.remove()
    this.ro.disconnect()
    this.clearModel()
    this.controls.dispose()
    this.envTex.dispose()
    this.metalEnvTex.dispose()
    this.pmrem.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

// ---------- Mode Demo: ekstrak warna dominan foto & bangun GLB furnitur empuk sungguhan ----------

async function sampleDominantColor(dataUrl?: string): Promise<string | null> {
  if (!dataUrl) return null
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement("canvas")
      c.width = 48
      c.height = 48
      const ctx = c.getContext("2d")
      if (!ctx) return resolve(null)
      ctx.drawImage(img, 0, 0, 48, 48)
      const data = ctx.getImageData(0, 0, 48, 48).data
      let rSum = 0, gSum = 0, bSum = 0, weightSum = 0
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        const max = Math.max(r, g, b), min = Math.min(r, g, b)
        const sat = max === 0 ? 0 : (max - min) / max
        const lum = (r + g + b) / 3
        // Abaikan latar lantai putih/terang agar warna furnitur yang dominan
        if (lum > 215 && sat < 0.15) continue
        const w = 0.2 + sat * 2.5
        rSum += r * w; gSum += g * w; bSum += b * w; weightSum += w
      }
      if (weightSum < 1) return resolve(null)
      const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")
      resolve(`#${hex(rSum / weightSum)}${hex(gSum / weightSum)}${hex(bSum / weightSum)}`)
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

function colorFromPrompt(prompt: string): string {
  const p = prompt.toLowerCase()
  if (/merah|maroon|marun|burgundy|crimson/.test(p)) return "#7b2029"
  if (/hijau|emerald|olive|sage/.test(p)) return "#2f5742"
  if (/biru|navy|denim/.test(p)) return "#284366"
  if (/coklat|cokelat|kulit|leather|tan|cognac/.test(p)) return "#6f472d"
  if (/krem|cream|beige|putih/.test(p)) return "#d8cebe"
  if (/hitam|charcoal|gelap/.test(p)) return "#2c2e33"
  if (/kuning|mustard|ochre/.test(p)) return "#b88a2e"
  return "#7b2029"
}

function addRounded(parent: THREE.Group, w: number, h: number, d: number, r: number, x: number, y: number, z: number, mat: THREE.Material, rotX = 0, rotY = 0, rotZ = 0) {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 5, Math.min(r, w / 2.2, h / 2.2, d / 2.2)), mat)
  applySurfaceUv(mesh.geometry, "box", [w, h, d], mat.name as SurfaceKind, parent.children.length)
  mesh.position.set(x, y, z)
  mesh.rotation.set(rotX, rotY, rotZ)
  parent.add(mesh)
  return mesh
}

export async function generateDemoGlb(opts: { prompt?: string; imageDataUrl?: string }): Promise<{ blob: Blob; label: string; colorHex: string }> {
  const sampled = await sampleDominantColor(opts.imageDataUrl)
  const colorHex = sampled || colorFromPrompt(opts.prompt || "")
  const promptLower = (opts.prompt || "").toLowerCase()

  const baseColor = new THREE.Color(colorHex)
  const accentColor = baseColor.clone().offsetHSL(0, -0.05, -0.06)
  const pillowColor = baseColor.clone().offsetHSL(0.01, -0.08, 0.07)

  const fabricMat = makeSurfaceMaterial("fabric", baseColor)
  const frameMat = makeSurfaceMaterial("fabric", accentColor)
  const pillowMat = makeSurfaceMaterial("fabric", pillowColor)
  const woodMat = makeSurfaceMaterial("wood", "#7a5436")

  const group = new THREE.Group()
  let label = "Sofa U Modular (Demo AI 3D)"

  if (/meja|table|desk/.test(promptLower) && !/sofa/.test(promptLower)) {
    label = "Meja Kayu Modern (Demo AI 3D)"
    // Papan meja dengan tepi membulat + 4 kaki silinder miring halus
    addRounded(group, 1.8, 0.055, 0.9, 0.025, 0, 0.74, 0, woodMat)
    const legGeo = new THREE.CylinderGeometry(0.028, 0.02, 0.72, 24)
    applySurfaceUv(legGeo, "cylinder", [0.056, 0.72, 0.056], "wood")
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, woodMat)
      leg.position.set(sx * 0.74, 0.36, sz * 0.34)
      leg.rotation.z = sx * -0.06
      leg.rotation.x = sz * 0.06
      group.add(leg)
    }
  } else if (/kursi|chair|armchair|lounge/.test(promptLower) && !/sofa/.test(promptLower)) {
    label = "Kursi Lounge Empuk (Demo AI 3D)"
    addRounded(group, 0.88, 0.18, 0.86, 0.05, 0, 0.14, 0, frameMat)
    addRounded(group, 0.74, 0.18, 0.72, 0.07, 0, 0.31, 0.03, fabricMat)
    addRounded(group, 0.72, 0.44, 0.18, 0.07, 0, 0.57, -0.29, fabricMat, -0.14)
    addRounded(group, 0.14, 0.38, 0.84, 0.05, -0.40, 0.38, 0, frameMat)
    addRounded(group, 0.14, 0.38, 0.84, 0.05, 0.40, 0.38, 0, frameMat)
  } else {
    // Sofa U Modular empuk sesuai struktur foto referensi (5 dudukan belakang, 2 sayap + 2 chaise, ottoman, bantal dekorasi)
    const baseH = 0.18
    const seatH = 0.19
    const seatY = baseH + seatH / 2 - 0.015
    const backY = baseH + seatH + 0.18
    const zBack = -0.82

    // Rangka belakang penuh + rangka samping kiri & kanan
    addRounded(group, 3.34, 0.70, 0.18, 0.05, 0, 0.36, zBack - 0.38, frameMat)
    addRounded(group, 0.18, 0.68, 1.56, 0.05, -1.60, 0.35, zBack + 0.36, frameMat)
    addRounded(group, 0.18, 0.68, 1.56, 0.05, 1.60, 0.35, zBack + 0.36, frameMat)

    // 5 modul dudukan belakang (terpisah rapi seperti foto)
    const modW = 0.62
    for (let i = 0; i < 5; i++) {
      const x = -1.24 + i * 0.62
      addRounded(group, modW - 0.025, baseH, 0.76, 0.04, x, baseH / 2, zBack + 0.04, frameMat)
      addRounded(group, modW - 0.025, seatH, 0.76, 0.075, x, seatY, zBack + 0.05, fabricMat)
      addRounded(group, modW - 0.05, 0.38, 0.19, 0.08, x, backY, zBack - 0.22, fabricMat, -0.15)
    }

    // Sayap kiri & kanan (masing-masing: 1 modul tengah + 1 chaise depan)
    for (const side of [-1, 1]) {
      const x = side * 1.24
      // Modul sayap tengah
      addRounded(group, 0.64, baseH, 0.74, 0.04, x, baseH / 2, zBack + 0.80, frameMat)
      addRounded(group, 0.64, seatH, 0.74, 0.075, x, seatY, zBack + 0.80, fabricMat)
      // Bantal sandaran samping (2 per sisi)
      addRounded(group, 0.18, 0.37, 0.62, 0.075, side * 1.44, backY - 0.01, zBack + 0.05, fabricMat, 0, 0, side * 0.12)
      addRounded(group, 0.18, 0.37, 0.66, 0.075, side * 1.44, backY - 0.01, zBack + 0.78, fabricMat, 0, 0, side * 0.12)

      // Chaise ujung depan
      addRounded(group, 0.74, baseH, 0.78, 0.04, x + side * 0.03, baseH / 2, zBack + 1.58, frameMat)
      addRounded(group, 0.74, seatH, 0.78, 0.08, x + side * 0.03, seatY, zBack + 1.58, fabricMat)
    }

    // Ottoman di tengah
    addRounded(group, 0.88, baseH, 0.72, 0.04, 0, baseH / 2, zBack + 1.18, frameMat)
    addRounded(group, 0.88, seatH, 0.72, 0.085, 0, seatY, zBack + 1.18, fabricMat)

    // Bantal dekoratif di sudut kiri & kanan
    addRounded(group, 0.32, 0.30, 0.11, 0.05, -1.16, 0.50, zBack - 0.04, pillowMat, -0.2, 0.55, 0.08)
    addRounded(group, 0.30, 0.28, 0.11, 0.05, -0.88, 0.49, zBack - 0.10, pillowMat, -0.25, 0.25, -0.05)
    addRounded(group, 0.32, 0.30, 0.11, 0.05, 1.16, 0.50, zBack - 0.04, pillowMat, -0.2, -0.55, -0.08)
    addRounded(group, 0.30, 0.28, 0.11, 0.05, 0.88, 0.49, zBack - 0.10, pillowMat, -0.25, -0.25, 0.05)
  }

  const exporter = new GLTFExporter()
  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      group,
      (res) => resolve(res as ArrayBuffer),
      (err) => reject(err),
      { binary: true }
    )
  })
  fabricMat.dispose(); frameMat.dispose(); pillowMat.dispose(); woodMat.dispose()

  return {
    blob: new Blob([arrayBuffer], { type: "model/gltf-binary" }),
    label,
    colorHex,
  }
}

// ---------- Builder GLB dari spesifikasi AI Vision → 3D ----------

export type Vision3dPart = {
  label: string
<<<<<<< HEAD
  shape: SoftShape | "splayed_leg" | "rounded_box" | "box" | "cylinder" | "sphere" | "cone"
=======
  shape: "cushion" | "pillow" | "rounded_box" | "box" | "cylinder" | "sphere" | "cone" | "arc" | "path_wall"
>>>>>>> 05c143a (enhance 3D design, changing ui/ux)
  size: [number, number, number]
  pos: [number, number, number]
  rot: [number, number, number]
  radius: number
  cornerRadius?: number
  thickness?: number
  points?: [number, number][]
  roundCaps?: boolean
  color: string
  material: "fabric" | "leather" | "wood" | "metal" | "glass" | "marble" | "plastic"
  isAdded?: boolean
  action?: PartAction
  /** Khusus "tufted_back": [kancing di baris atas, jumlah baris] */
  tufts?: Tufts
}

/** Sudut pengambilan foto dalam derajat. yaw 0 = tepat dari depan, positif = kamera bergeser ke kanan furnitur. */
export type PhotoCamera = { yaw: number; pitch: number }

export type Vision3dSpec = {
  name: string
  widthMm: number
  camera?: PhotoCamera
  parts: Vision3dPart[]
}

<<<<<<< HEAD
=======
// ---------- Generator Tekstur PBR Prosedural Studio (512×512) ----------

type PbrMapSet = { map?: THREE.CanvasTexture; bumpMap?: THREE.CanvasTexture; roughnessMap?: THREE.CanvasTexture }
const pbrMapCache = new Map<string, PbrMapSet>()

function hash2d(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123
  return n - Math.floor(n)
}

function getProceduralPbrMaps(type: Vision3dPart["material"]): PbrMapSet {
  const cached = pbrMapCache.get(type)
  if (cached) return cached

  const makeTex = (draw: (ctx: CanvasRenderingContext2D, sz: number) => void, sz = 512, repX = 4, repY = 4, srgb = false) => {
    const c = document.createElement("canvas")
    c.width = sz; c.height = sz
    const ctx = c.getContext("2d")!
    draw(ctx, sz)
    const tex = new THREE.CanvasTexture(c)
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(repX, repY)
    tex.anisotropy = 8
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace
    return tex
  }

  let set: PbrMapSet = {}

  if (type === "fabric") {
    // Anyaman linen/bouclé alami (serat horizontal + vertikal halus)
    const bumpMap = makeTex((ctx, sz) => {
      ctx.fillStyle = "#808080"
      ctx.fillRect(0, 0, sz, sz)
      for (let y = 0; y < sz; y += 2) {
        const rowTone = 120 + Math.floor(hash2d(0, y) * 18)
        ctx.fillStyle = `rgb(${rowTone},${rowTone},${rowTone})`
        ctx.fillRect(0, y, sz, 1)
      }
      for (let x = 0; x < sz; x += 2) {
        const colTone = 118 + Math.floor(hash2d(x, 1) * 20)
        ctx.fillStyle = `rgba(${colTone},${colTone},${colTone},0.65)`
        ctx.fillRect(x, 0, 1, sz)
      }
      // Micro-slub serat linen
      for (let i = 0; i < 450; i++) {
        const x = Math.floor(hash2d(i, 2) * sz)
        const y = Math.floor(hash2d(i, 3) * sz)
        const len = 6 + Math.floor(hash2d(i, 4) * 18)
        const v = hash2d(i, 5) > 0.5 ? 168 : 92
        ctx.fillStyle = `rgba(${v},${v},${v},0.45)`
        if (i % 2 === 0) ctx.fillRect(x, y, len, 1.5)
        else ctx.fillRect(x, y, 1.5, len)
      }
    }, 256, 6, 6)
    const roughnessMap = makeTex((ctx, sz) => {
      ctx.fillStyle = "#e6e6e6"
      ctx.fillRect(0, 0, sz, sz)
      for (let y = 0; y < sz; y += 4) {
        for (let x = 0; x < sz; x += 4) {
          const v = 212 + Math.floor(hash2d(x, y) * 36)
          ctx.fillStyle = `rgb(${v},${v},${v})`
          ctx.fillRect(x, y, 4, 4)
        }
      }
    }, 256, 6, 6)
    set = { bumpMap, roughnessMap }
  } else if (type === "wood") {
    // Urat kayu alami (subtle tonal variation + pori halus)
    const map = makeTex((ctx, sz) => {
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, sz, sz)
      for (let y = 0; y < sz; y++) {
        const wave = Math.sin(y * 0.09) * 12 + Math.sin(y * 0.27) * 5
        const grain = Math.sin((y + wave) * 0.45) * 0.5 + 0.5
        const v = Math.round(224 + grain * 26 - hash2d(1, y) * 8)
        ctx.fillStyle = `rgb(${v},${v},${v})`
        ctx.fillRect(0, y, sz, 1)
      }
      // Garis serat panjang halus
      for (let i = 0; i < 180; i++) {
        const y = hash2d(i, 7) * sz
        const v = 205 + Math.floor(hash2d(i, 8) * 28)
        ctx.fillStyle = `rgba(${v},${v},${v},0.35)`
        ctx.fillRect(0, y, sz, 1 + hash2d(i, 9) * 1.5)
      }
    }, 256, 2, 2, true)
    const bumpMap = makeTex((ctx, sz) => {
      ctx.fillStyle = "#808080"
      ctx.fillRect(0, 0, sz, sz)
      for (let y = 0; y < sz; y += 2) {
        const v = 115 + Math.floor((Math.sin(y * 0.35) * 0.5 + 0.5) * 26)
        ctx.fillStyle = `rgb(${v},${v},${v})`
        ctx.fillRect(0, y, sz, 2)
      }
    }, 256, 2, 2)
    set = { map, bumpMap }
  } else if (type === "leather") {
    // Tekstur pori kulit (pebble grain halus)
    const bumpMap = makeTex((ctx, sz) => {
      ctx.fillStyle = "#7c7c7c"
      ctx.fillRect(0, 0, sz, sz)
      for (let i = 0; i < 1600; i++) {
        const x = hash2d(i, 11) * sz
        const y = hash2d(i, 12) * sz
        const r = 1.5 + hash2d(i, 13) * 3.2
        const v = 138 + Math.floor(hash2d(i, 14) * 34)
        ctx.fillStyle = `rgba(${v},${v},${v},0.45)`
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()
      }
    }, 256, 5, 5)
    set = { bumpMap }
  } else if (type === "marble") {
    // Urat batu marmer organik
    const map = makeTex((ctx, sz) => {
      ctx.fillStyle = "#fafafa"
      ctx.fillRect(0, 0, sz, sz)
      for (let v = 0; v < 14; v++) {
        ctx.beginPath()
        let x = hash2d(v, 20) * sz
        let y = 0
        ctx.moveTo(x, y)
        for (let step = 0; step < 30; step++) {
          x += (hash2d(v * 31 + step, 21) - 0.45) * 24
          y += sz / 28
          ctx.lineTo(x, y)
        }
        ctx.strokeStyle = `rgba(145,145,152,${0.12 + hash2d(v, 22) * 0.16})`
        ctx.lineWidth = 0.8 + hash2d(v, 23) * 2.2
        ctx.stroke()
      }
    }, 256, 2, 2, true)
    set = { map }
  } else if (type === "metal") {
    // Tekstur brushed metal halus
    const bumpMap = makeTex((ctx, sz) => {
      ctx.fillStyle = "#808080"
      ctx.fillRect(0, 0, sz, sz)
      for (let y = 0; y < sz; y++) {
        const v = 118 + Math.floor(hash2d(2, y) * 20)
        ctx.fillStyle = `rgb(${v},${v},${v})`
        ctx.fillRect(0, y, sz, 1)
      }
    }, 256, 3, 3)
    set = { bumpMap }
  }

  pbrMapCache.set(type, set)
  return set
}

function createStudioPhysicalMaterial(type: Vision3dPart["material"], hex: string): THREE.MeshPhysicalMaterial {
  const color = new THREE.Color(hex || "#8c857b")
  const maps = getProceduralPbrMaps(type)

  if (type === "fabric") {
    const sheenColor = color.clone().lerp(new THREE.Color("#ffffff"), 0.32)
    return new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.94,
      metalness: 0.0,
      bumpMap: maps.bumpMap,
      bumpScale: 0.0085,
      roughnessMap: maps.roughnessMap,
      sheen: 0.78,
      sheenRoughness: 0.62,
      sheenColor,
      envMapIntensity: 0.42,
    })
  }
  if (type === "leather") {
    return new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.46,
      metalness: 0.02,
      bumpMap: maps.bumpMap,
      bumpScale: 0.004,
      clearcoat: 0.18,
      clearcoatRoughness: 0.42,
      envMapIntensity: 0.75,
    })
  }
  if (type === "wood") {
    return new THREE.MeshPhysicalMaterial({
      color,
      map: maps.map,
      bumpMap: maps.bumpMap,
      bumpScale: 0.0035,
      roughness: 0.56,
      metalness: 0.02,
      clearcoat: 0.14,
      clearcoatRoughness: 0.48,
      envMapIntensity: 0.65,
    })
  }
  if (type === "metal") {
    return new THREE.MeshPhysicalMaterial({
      color,
      bumpMap: maps.bumpMap,
      bumpScale: 0.002,
      roughness: 0.28,
      metalness: 0.88,
      envMapIntensity: 1.15,
    })
  }
  if (type === "glass") {
    return new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.06,
      metalness: 0.0,
      transmission: 0.78,
      ior: 1.5,
      thickness: 0.02,
      transparent: true,
      opacity: 0.48,
      envMapIntensity: 1.25,
    })
  }
  if (type === "marble") {
    return new THREE.MeshPhysicalMaterial({
      color,
      map: maps.map,
      roughness: 0.2,
      metalness: 0.02,
      clearcoat: 0.62,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.95,
    })
  }
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.4,
    metalness: 0.02,
    envMapIntensity: 0.65,
  })
}

function makeMaterialFor(type: Vision3dPart["material"], hex: string, fabricBump: THREE.CanvasTexture): THREE.MeshStandardMaterial {
  const color = new THREE.Color(hex || "#8c857b")
  if (type === "fabric") return new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.02, bumpMap: fabricBump, bumpScale: 0.006 })
  if (type === "leather") return new THREE.MeshStandardMaterial({ color, roughness: 0.44, metalness: 0.04 })
  if (type === "wood") return new THREE.MeshStandardMaterial({ color, roughness: 0.54, metalness: 0.04 })
  if (type === "metal") return new THREE.MeshStandardMaterial({ color, roughness: 0.24, metalness: 0.86 })
  if (type === "glass") return new THREE.MeshStandardMaterial({ color, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.36 })
  if (type === "marble") return new THREE.MeshStandardMaterial({ color, roughness: 0.18, metalness: 0.05 })
  return new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.02 })
}

function makeArcGeometry(w: number, h: number, d: number, thickness?: number, bevelRadius?: number): THREE.BufferGeometry {
  const R = Math.max(0.08, (w + d) / 2)
  const T = Math.max(0.03, Math.min(R * 0.85, thickness || Math.min(R * 0.35, 0.2)))
  const rInner = Math.max(0.01, R - T)
  const bevel = Math.min(bevelRadius || 0.014, T * 0.22, h * 0.18)
  const cx = R / 2
  const cz = R / 2
  const segs = 32

  // Kurangi radius 2D sebesar bevel agar setelah ExtrudeGeometry menambahkan bevelSize,
  // ukuran luar & ketebalan ujung tetap 100% R dan T (menyambung rata tanpa tonjolan!).
  const rOutEff = Math.max(0.03, R - bevel)
  const rInEff = Math.min(rOutEff - 0.01, rInner + bevel)

  const shape2d = new THREE.Shape()
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI + (i / segs) * (Math.PI / 2)
    const px = cx + rOutEff * Math.cos(a)
    const pz = cz + rOutEff * Math.sin(a)
    if (i === 0) shape2d.moveTo(px, -pz)
    else shape2d.lineTo(px, -pz)
  }
  for (let i = segs; i >= 0; i--) {
    const a = Math.PI + (i / segs) * (Math.PI / 2)
    const px = cx + rInEff * Math.cos(a)
    const pz = cz + rInEff * Math.sin(a)
    shape2d.lineTo(px, -pz)
  }
  shape2d.closePath()

  const extrudeDepth = Math.max(0.008, h - bevel * 2)
  const geo = new THREE.ExtrudeGeometry(shape2d, {
    depth: extrudeDepth,
    bevelEnabled: bevel > 0.002,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: segs,
  })
  geo.rotateX(-Math.PI / 2)
  // Pusatkan & paskan tepat ke kotak [w, h, d] agar menempel presisi milimeter dengan panel lurus
  geo.computeBoundingBox()
  const bb = geo.boundingBox!
  const bc = new THREE.Vector3()
  const bs = new THREE.Vector3()
  bb.getCenter(bc)
  bb.getSize(bs)
  geo.translate(-bc.x, -bc.y, -bc.z)
  if (bs.x > 0.001 && bs.y > 0.001 && bs.z > 0.001) {
    geo.scale(w / bs.x, h / bs.y, d / bs.z)
  }
  geo.computeVertexNormals()
  return geo
}

/** Bantal dudukan / sandaran sofa yang empuk menggembung halus di tengah (crowned upholstery, bukan balok kaku) */
function makePlushCushionGeometry(w: number, h: number, d: number, radius?: number): THREE.BufferGeometry {
  const r = Math.min(radius || Math.min(w, h, d) * 0.28, w / 2.15, h / 2.15, d / 2.15)
  const geo = new RoundedBoxGeometry(w, h, d, 8, Math.max(0.012, r))
  const pos = geo.attributes.position
  const hw = Math.max(0.001, w / 2)
  const hh = Math.max(0.001, h / 2)
  const hd = Math.max(0.001, d / 2)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const nx = Math.min(1, Math.abs(x) / hw)
    const ny = Math.min(1, Math.abs(y) / hh)
    const nz = Math.min(1, Math.abs(z) / hd)
    // Menggembung lembut di bagian tengah permukaan atas/depan seperti busa jok asli
    const crownY = 1 + 0.08 * Math.cos(nx * Math.PI * 0.5) * Math.cos(nz * Math.PI * 0.5)
    const crownXZ = 1 + 0.035 * Math.cos(ny * Math.PI * 0.5)
    pos.setXYZ(i, x * crownXZ, y * crownY, z * crownXZ)
  }
  // Jaga total tinggi tetap sesuai ukuran h agar tumpukan tidak tembus
  geo.computeBoundingBox()
  const bs = new THREE.Vector3()
  geo.boundingBox!.getSize(bs)
  if (bs.x > 0 && bs.y > 0 && bs.z > 0) geo.scale(w / bs.x, h / bs.y, d / bs.z)
  geo.computeVertexNormals()
  return geo
}

/** Bantal dekorasi sofa (throw pillow) empuk dengan sudut memipih alami */
function makeThrowPillowGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.5, 28, 22)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * 2 // -1..1
    const y = pos.getY(i) * 2 // -1..1
    const z = pos.getZ(i) * 2 // -1..1
    // Superellipsoid lembut (kotak bantal gembung dengan tepi jahitan memipih)
    const sx = Math.sign(x) * Math.pow(Math.abs(x), 0.72) * 0.5
    const sy = Math.sign(y) * Math.pow(Math.abs(y), 0.72) * 0.5
    const pinch = Math.max(0.35, 1 - 0.32 * (x * x + y * y) * 0.5)
    const sz = z * 0.5 * pinch
    pos.setXYZ(i, sx * w, sy * h, sz * d)
  }
  geo.computeVertexNormals()
  return geo
}

/** Kotak / bantal dengan radius sudut horizontal besar di bidang X-Z (mis. ujung chaise curve, meja kapsul, alas sofa lengkung) */
function makePlanRoundedGeometry(w: number, h: number, d: number, cornerR: number, edgeBevel: number, isCushion: boolean): THREE.BufferGeometry {
  const bevel = Math.min(edgeBevel, h * 0.28, w * 0.15, d * 0.15)
  const ew = Math.max(0.02, w - bevel * 2)
  const ed = Math.max(0.02, d - bevel * 2)
  const r = Math.max(0.005, Math.min(cornerR - bevel, ew / 2 - 0.002, ed / 2 - 0.002))
  const hw = ew / 2, hd = ed / 2

  const s = new THREE.Shape()
  s.moveTo(-hw + r, -hd)
  s.lineTo(hw - r, -hd)
  s.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false)
  s.lineTo(hw, hd - r)
  s.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false)
  s.lineTo(-hw + r, hd)
  s.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false)
  s.lineTo(-hw, -hd + r)
  s.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false)
  s.closePath()

  const depth = Math.max(0.008, h - bevel * 2)
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0.002,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: isCushion ? 5 : 3,
    curveSegments: 24,
  })
  geo.rotateX(-Math.PI / 2)
  geo.computeBoundingBox()
  const bc = new THREE.Vector3(), bs = new THREE.Vector3()
  geo.boundingBox!.getCenter(bc)
  geo.boundingBox!.getSize(bs)
  geo.translate(-bc.x, -bc.y, -bc.z)

  if (isCushion) {
    const pos = geo.attributes.position
    const rx = Math.max(0.001, bs.x / 2), rz = Math.max(0.001, bs.z / 2)
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      const nx = Math.min(1, Math.abs(x) / rx)
      const nz = Math.min(1, Math.abs(z) / rz)
      const crownY = 1 + 0.07 * Math.cos(nx * Math.PI * 0.5) * Math.cos(nz * Math.PI * 0.5)
      pos.setY(i, y * crownY)
    }
    geo.computeBoundingBox()
    geo.boundingBox!.getSize(bs)
  }
  if (bs.x > 0.001 && bs.y > 0.001 && bs.z > 0.001) {
    geo.scale(w / bs.x, h / bs.y, d / bs.z)
  }
  geo.computeVertexNormals()
  return geo
}

/** Dinding / sandaran / rangka jalur kontinyu (U-shape, L-shape, S-curve) dengan fillet lengkung otomatis & ujung membulat */
function makePathWallGeometry(
  rawPts: [number, number][],
  targetW: number,
  h: number,
  targetD: number,
  thickness = 0.2,
  cornerRadius = 0.4,
  roundCaps = true,
  bevelRadius = 0.02
): THREE.BufferGeometry {
  // Bersihkan titik duplikat berdekatan
  const pts: [number, number][] = []
  for (const p of rawPts) {
    if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.02) {
      pts.push([p[0], p[1]])
    }
  }
  if (pts.length < 2) return makePlushCushionGeometry(targetW, h, targetD, bevelRadius)

  const bevel = Math.min(bevelRadius || 0.016, thickness * 0.22, h * 0.2)
  const halfT = Math.max(0.015, thickness / 2 - bevel)
  const reqR = Math.max(halfT + 0.015, cornerRadius || halfT + 0.02)

  // 1) Fillet setiap sudut belokan menjadi busur lingkaran halus (selalu cembung ke arah belokan yang benar!)
  const centerPts: [number, number][] = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1], curr = pts[i], next = pts[i + 1]
    const ux = prev[0] - curr[0], uz = prev[1] - curr[1]
    const vx = next[0] - curr[0], vz = next[1] - curr[1]
    const L1 = Math.hypot(ux, uz), L2 = Math.hypot(vx, vz)
    if (L1 < 0.02 || L2 < 0.02) { centerPts.push(curr); continue }
    const u0 = ux / L1, u1 = uz / L1
    const v0 = vx / L2, v1 = vz / L2
    const dot = Math.max(-1, Math.min(1, u0 * v0 + u1 * v1))
    const theta = Math.acos(dot)
    if (theta < 0.08 || Math.PI - theta < 0.08) { centerPts.push(curr); continue }

    const half = theta / 2
    const maxTDist = 0.47 * Math.min(L1, L2)
    const tDist = Math.min(reqR / Math.tan(half), maxTDist)
    const rEff = tDist * Math.tan(half)
    const t1: [number, number] = [curr[0] + u0 * tDist, curr[1] + u1 * tDist]
    const t2: [number, number] = [curr[0] + v0 * tDist, curr[1] + v1 * tDist]
    const bx = u0 + v0, bz = u1 + v1
    const bLen = Math.hypot(bx, bz)
    if (bLen < 1e-4) { centerPts.push(curr); continue }
    const cDist = rEff / Math.sin(half)
    const cx = curr[0] + (bx / bLen) * cDist
    const cz = curr[1] + (bz / bLen) * cDist

    const a1 = Math.atan2(t1[1] - cz, t1[0] - cx)
    const a2 = Math.atan2(t2[1] - cz, t2[0] - cx)
    let da = a2 - a1
    while (da > Math.PI) da -= Math.PI * 2
    while (da < -Math.PI) da += Math.PI * 2

    const arcSegs = 20
    for (let s = 0; s <= arcSegs; s++) {
      const a = a1 + (da * s) / arcSegs
      centerPts.push([cx + rEff * Math.cos(a), cz + rEff * Math.sin(a)])
    }
  }
  centerPts.push(pts[pts.length - 1])

  // Saring titik terlalu rapat setelah fillet
  const C: [number, number][] = []
  for (const p of centerPts) {
    if (!C.length || Math.hypot(p[0] - C[C.length - 1][0], p[1] - C[C.length - 1][1]) > 0.004) C.push(p)
  }
  if (C.length < 2) return makePlushCushionGeometry(targetW, h, targetD, bevelRadius)

  // 2) Hitung tangen & normal halus di sepanjang kurva
  const M = C.length - 1
  const tans: [number, number][] = []
  const norms: [number, number][] = []
  for (let k = 0; k <= M; k++) {
    let tx = 0, tz = 0
    if (k === 0) { tx = C[1][0] - C[0][0]; tz = C[1][1] - C[0][1] }
    else if (k === M) { tx = C[M][0] - C[M - 1][0]; tz = C[M][1] - C[M - 1][1] }
    else {
      const d1x = C[k][0] - C[k - 1][0], d1z = C[k][1] - C[k - 1][1]
      const l1 = Math.hypot(d1x, d1z) || 1
      const d2x = C[k + 1][0] - C[k][0], d2z = C[k + 1][1] - C[k][1]
      const l2 = Math.hypot(d2x, d2z) || 1
      tx = d1x / l1 + d2x / l2
      tz = d1z / l1 + d2z / l2
    }
    const tl = Math.hypot(tx, tz) || 1
    tx /= tl; tz /= tl
    tans.push([tx, tz])
    norms.push([-tz, tx])
  }

  // 3) Bangun kontur 2D di bidang (x, -z) untuk ExtrudeGeometry
  const outline: [number, number][] = []
  for (let k = 0; k <= M; k++) {
    outline.push([C[k][0] + norms[k][0] * halfT, C[k][1] + norms[k][1] * halfT])
  }
  if (roundCaps) {
    const capSegs = 14
    for (let s = 1; s < capSegs; s++) {
      const a = (Math.PI * s) / capSegs
      const ca = Math.cos(a), sa = Math.sin(a)
      outline.push([
        C[M][0] + (norms[M][0] * ca + tans[M][0] * sa) * halfT,
        C[M][1] + (norms[M][1] * ca + tans[M][1] * sa) * halfT,
      ])
    }
  }
  for (let k = M; k >= 0; k--) {
    outline.push([C[k][0] - norms[k][0] * halfT, C[k][1] - norms[k][1] * halfT])
  }
  if (roundCaps) {
    const capSegs = 14
    for (let s = 1; s < capSegs; s++) {
      const a = (Math.PI * s) / capSegs
      const ca = Math.cos(a), sa = Math.sin(a)
      outline.push([
        C[0][0] + (-norms[0][0] * ca - tans[0][0] * sa) * halfT,
        C[0][1] + (-norms[0][1] * ca - tans[0][1] * sa) * halfT,
      ])
    }
  }

  const shape2d = new THREE.Shape()
  outline.forEach(([px, pz], idx) => {
    if (idx === 0) shape2d.moveTo(px, -pz)
    else shape2d.lineTo(px, -pz)
  })
  shape2d.closePath()

  const extrudeDepth = Math.max(0.008, h - bevel * 2)
  const geo = new THREE.ExtrudeGeometry(shape2d, {
    depth: extrudeDepth,
    bevelEnabled: bevel > 0.002,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 20,
  })
  geo.rotateX(-Math.PI / 2)
  geo.computeBoundingBox()
  const bc = new THREE.Vector3(), bs = new THREE.Vector3()
  geo.boundingBox!.getCenter(bc)
  geo.boundingBox!.getSize(bs)
  geo.translate(-bc.x, -bc.y, -bc.z)
  if (bs.x > 0.001 && bs.y > 0.001 && bs.z > 0.001) {
    geo.scale(targetW / bs.x, h / bs.y, targetD / bs.z)
  }
  geo.computeVertexNormals()
  return geo
}

function buildPartGeometry(part: Vision3dPart): THREE.BufferGeometry {
  const [w, h, d] = part.size
  if (part.shape === "path_wall" && Array.isArray(part.points) && part.points.length >= 2) {
    return makePathWallGeometry(part.points, w, h, d, part.thickness, part.cornerRadius, part.roundCaps !== false, part.radius)
  }
  if (part.shape === "arc") return makeArcGeometry(w, h, d, part.thickness, part.radius)
  if ((part.shape === "cushion" || part.shape === "rounded_box") && part.cornerRadius && part.cornerRadius > (part.radius || 0.03) * 1.3) {
    return makePlanRoundedGeometry(w, h, d, part.cornerRadius, part.radius || (part.shape === "cushion" ? 0.045 : 0.015), part.shape === "cushion")
  }
  if (part.shape === "cushion") return makePlushCushionGeometry(w, h, d, part.radius)
  if (part.shape === "pillow") return makeThrowPillowGeometry(w, h, d)
  if (part.shape === "rounded_box") return new RoundedBoxGeometry(w, h, d, 5, Math.min(part.radius || 0.02, w / 2.2, h / 2.2, d / 2.2))
  if (part.shape === "cylinder") return new THREE.CylinderGeometry(w / 2, d / 2, h, 32)
  if (part.shape === "sphere") {
    const g = new THREE.SphereGeometry(0.5, 28, 20)
    g.scale(w, h, d)
    return g
  }
  if (part.shape === "cone") return new THREE.ConeGeometry(Math.max(w, d) / 2, h, 32)
  return new THREE.BoxGeometry(w, h, d)
}

>>>>>>> 05c143a (enhance 3D design, changing ui/ux)
export async function buildGlbFromSpec(spec: Vision3dSpec): Promise<Blob> {
  const group = new THREE.Group()
  const matCache = new Map<string, THREE.MeshStandardMaterial>()

  const getMat = (type: Vision3dPart["material"], hex: string) => {
    const key = `${type}:${hex.toLowerCase()}`
    let m = matCache.get(key)
    if (!m) { m = makeSurfaceMaterial(type, hex || "#8c857b"); matCache.set(key, m) }
    return m
  }

  for (let idx = 0; idx < spec.parts.length; idx++) {
    const part = spec.parts[idx]
    const [x, y, z] = part.pos
    const [rx, ry, rz] = part.rot
<<<<<<< HEAD
    let geo: THREE.BufferGeometry
    if (isSoftShape(part.shape)) {
      const soft = makeSoftGeometry(part.shape, part.size, { radius: part.radius, outward: x < 0 ? -1 : 1, tufts: part.tufts })
      geo = soft.geo
      applySurfaceUv(geo, "box", part.size, part.material, idx, soft.rest)
    } else if (part.shape === "splayed_leg") {
      const leg = makeSplayedLeg(part.size, part.radius, [legOutward(x), legOutward(z)])
      geo = leg.geo
      applySurfaceUv(geo, "cylinder", [leg.girth, h, leg.girth], part.material, idx)
    } else {
      if (part.shape === "rounded_box") {
        const r = Math.min(part.radius || 0.02, w / 2.2, h / 2.2, d / 2.2)
        geo = new RoundedBoxGeometry(w, h, d, 4, r)
      } else if (part.shape === "cylinder") {
        geo = new THREE.CylinderGeometry(w / 2, d / 2, h, 32)
      } else if (part.shape === "sphere") {
        geo = new THREE.SphereGeometry(0.5, 28, 20)
        geo.scale(w, h, d)
      } else if (part.shape === "cone") {
        geo = new THREE.ConeGeometry(Math.max(w, d) / 2, h, 32)
      } else {
        geo = new THREE.BoxGeometry(w, h, d)
      }
      const uvShape = part.shape === "sphere" ? "sphere" : part.shape === "cylinder" || part.shape === "cone" ? "cylinder" : "box"
      applySurfaceUv(geo, uvShape, part.size, part.material, idx)
    }
=======
    const geo = buildPartGeometry(part)
>>>>>>> 05c143a (enhance 3D design, changing ui/ux)
    const mesh = new THREE.Mesh(geo, getMat(part.material, part.color))
    mesh.name = `part_${idx}__${part.material}__${part.label.replace(/[^a-zA-Z0-9_-]/g, "_")}`
    mesh.position.set(x, y, z)
    mesh.rotation.set(rx, ry, rz)
    group.add(mesh)
  }

  // Pastikan model menapak lantai (y = 0) dan terpusat di X/Z
  const box = new THREE.Box3().setFromObject(group)
  const ctr = new THREE.Vector3()
  box.getCenter(ctr)
  group.position.set(-ctr.x, -box.min.y, -ctr.z)

  const exporter = new GLTFExporter()
  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(group, (res) => resolve(res as ArrayBuffer), (err) => reject(err), { binary: true })
  })
  for (const m of matCache.values()) m.dispose()
  group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose() })

  return new Blob([arrayBuffer], { type: "model/gltf-binary" })
}

<<<<<<< HEAD
/** Render GLB di luar layar dari sudut foto referensi, lalu kembalikan sebagai JPEG (data URL). */
export async function renderGlbSnapshot(blob: Blob, camera: PhotoCamera, aspect = 1.5): Promise<string> {
  const el = document.createElement("div")
  const ratio = Math.max(0.6, Math.min(1.9, aspect))
  el.style.cssText = `position:fixed;left:-10000px;top:0;width:${Math.round(900 * Math.min(1, ratio))}px;height:${Math.round(900 / Math.max(1, ratio))}px`
  document.body.appendChild(el)
  let viewer: GlbViewer | undefined
  try {
    viewer = new GlbViewer(el)
    viewer.setGrid(false)
    await viewer.loadBlob(blob)
    return viewer.snapshot(camera)
  } finally {
    viewer?.dispose()
    el.remove()
  }
}
=======
/** Render thumbnail 3D studio offscreen langsung dari Vision3dSpec (untuk proyek lama yang belum punya snapshot) */
export function renderSpecThumbnail(spec: Vision3dSpec, width = 512, height = 320): string | null {
  if (!spec?.parts?.length || typeof document === "undefined") return null
  try {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setSize(width, height)
    renderer.setPixelRatio(1)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08

    const scene = new THREE.Scene()
    scene.background = new THREE.Color("#f3f2ee")
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTex

    scene.add(new THREE.HemisphereLight(0xffffff, 0xe2dfd8, 0.55))
    const key = new THREE.DirectionalLight(0xfffaf2, 1.35)
    key.position.set(4.5, 7.5, 5.0)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    scene.add(key)
    const rim = new THREE.DirectionalLight(0xeef4ff, 0.45)
    rim.position.set(-4, 3.5, -4)
    scene.add(rim)

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: 0.16 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(floor)

    const group = new THREE.Group()
    const bump = makeFabricBumpTexture()
    const matCache = new Map<string, THREE.MeshPhysicalMaterial>()
    const getMat = (type: Vision3dPart["material"], hex: string) => {
      const k = `${type}:${hex.toLowerCase()}`
      let m = matCache.get(k)
      if (!m) { m = createStudioPhysicalMaterial(type, hex); matCache.set(k, m) }
      return m
    }

    for (const part of spec.parts) {
      const mesh = new THREE.Mesh(buildPartGeometry(part), getMat(part.material, part.color))
      mesh.position.set(part.pos[0], part.pos[1], part.pos[2])
      mesh.rotation.set(part.rot[0], part.rot[1], part.rot[2])
      mesh.castShadow = true
      mesh.receiveShadow = true
      group.add(mesh)
    }

    const rawBox = new THREE.Box3().setFromObject(group)
    const rawSize = new THREE.Vector3()
    rawBox.getSize(rawSize)
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.001)
    group.scale.multiplyScalar(2.4 / maxDim)

    const normBox = new THREE.Box3().setFromObject(group)
    const normCenter = new THREE.Vector3()
    normBox.getCenter(normCenter)
    group.position.set(-normCenter.x, -normBox.min.y, -normCenter.z)
    scene.add(group)

    const finalBox = new THREE.Box3().setFromObject(group)
    const sphere = new THREE.Sphere()
    finalBox.getBoundingSphere(sphere)
    const dist = Math.max(sphere.radius, 0.6) * 2.35
    const cam = new THREE.PerspectiveCamera(34, width / height, 0.05, 50)
    cam.position.set(sphere.center.x + dist * 0.74, sphere.center.y + dist * 0.56, sphere.center.z + dist * 0.78)
    cam.lookAt(sphere.center)

    renderer.render(scene, cam)
    const dataUrl = renderer.domElement.toDataURL("image/jpeg", 0.86)

    bump.dispose()
    for (const m of matCache.values()) m.dispose()
    group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose() })
    floor.geometry.dispose()
    ;(floor.material as THREE.Material).dispose()
    envTex.dispose()
    pmrem.dispose()
    renderer.forceContextLoss()
    renderer.dispose()
    return dataUrl
  } catch {
    return null
  }
}

/** Mini interactive 3D viewer untuk kartu thumbnail proyek (drag orbit, scroll zoom, auto-rotate saat hover) */
export class MiniSpecViewer {
  private el: HTMLElement
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private controls: OrbitControls
  private pmrem: THREE.PMREMGenerator
  private envTex: THREE.Texture
  private bump: THREE.CanvasTexture
  private matCache = new Map<string, THREE.MeshStandardMaterial>()
  private group = new THREE.Group()
  private raf = 0
  private ro: ResizeObserver

  constructor(el: HTMLElement, spec: Vision3dSpec) {
    this.el = el
    const w = Math.max(1, el.clientWidth)
    const h = Math.max(1, el.clientHeight)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color("#f3f2ee")

    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.05, 50)
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(w, h)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.08
    el.appendChild(this.renderer.domElement)

    this.pmrem = new THREE.PMREMGenerator(this.renderer)
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environment = this.envTex

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xe2dfd8, 0.55))
    const key = new THREE.DirectionalLight(0xfffaf2, 1.35)
    key.position.set(4.5, 7.5, 5.0)
    key.castShadow = true
    key.shadow.mapSize.set(512, 512)
    this.scene.add(key)
    const rim = new THREE.DirectionalLight(0xeef4ff, 0.45)
    rim.position.set(-4, 3.5, -4)
    this.scene.add(rim)

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: 0.15 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.scene.add(floor)

    this.bump = makeFabricBumpTexture()
    const getMat = (type: Vision3dPart["material"], hex: string) => {
      const k = `${type}:${hex.toLowerCase()}`
      let m = this.matCache.get(k)
      if (!m) { m = makeMaterialFor(type, hex, this.bump); this.matCache.set(k, m) }
      return m
    }

    for (const part of spec.parts) {
      const mesh = new THREE.Mesh(buildPartGeometry(part), getMat(part.material, part.color))
      mesh.position.set(part.pos[0], part.pos[1], part.pos[2])
      mesh.rotation.set(part.rot[0], part.rot[1], part.rot[2])
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.group.add(mesh)
    }

    const rawBox = new THREE.Box3().setFromObject(this.group)
    const rawSize = new THREE.Vector3()
    rawBox.getSize(rawSize)
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.001)
    this.group.scale.multiplyScalar(2.4 / maxDim)

    const normBox = new THREE.Box3().setFromObject(this.group)
    const normCenter = new THREE.Vector3()
    normBox.getCenter(normCenter)
    this.group.position.set(-normCenter.x, -normBox.min.y, -normCenter.z)
    this.scene.add(this.group)

    const finalBox = new THREE.Box3().setFromObject(this.group)
    const sphere = new THREE.Sphere()
    finalBox.getBoundingSphere(sphere)
    const dist = Math.max(sphere.radius, 0.6) * 2.35
    this.camera.position.set(sphere.center.x + dist * 0.74, sphere.center.y + dist * 0.56, sphere.center.z + dist * 0.78)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.enablePan = false
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.minDistance = 0.8
    this.controls.maxDistance = 10
    this.controls.autoRotate = false
    this.controls.autoRotateSpeed = 2.0
    this.controls.target.copy(sphere.center)
    this.controls.update()

    this.ro = new ResizeObserver(() => {
      const nw = Math.max(1, this.el.clientWidth)
      const nh = Math.max(1, this.el.clientHeight)
      this.camera.aspect = nw / nh
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(nw, nh)
    })
    this.ro.observe(el)

    const tick = () => {
      this.raf = requestAnimationFrame(tick)
      this.controls.update()
      this.renderer.render(this.scene, this.camera)
    }
    tick()
  }

  setAutoRotate(on: boolean) {
    this.controls.autoRotate = on
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    this.controls.dispose()
    this.bump.dispose()
    for (const m of this.matCache.values()) m.dispose()
    this.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose() })
    this.envTex.dispose()
    this.pmrem.dispose()
    this.renderer.forceContextLoss()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

>>>>>>> 05c143a (enhance 3D design, changing ui/ux)
