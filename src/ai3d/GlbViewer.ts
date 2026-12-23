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
  private onActionToggle?: (partIndex: number, isOpen: boolean) => void
  private handleDblClick: (ev: MouseEvent) => void
  private handlePointerDown: (ev: PointerEvent) => void
  private handlePointerUp: (ev: PointerEvent) => void
  private pointerDownPos = { x: 0, y: 0 }
  private raf = 0
  private ro: ResizeObserver
  private radius = 2.4
  private center = new THREE.Vector3(0, 0.45, 0)
  private wireframe = false

  constructor(el: HTMLElement, opts?: {
    onPartSelect?: (partIndex: number | null, meshName: string | null) => void
    onActionToggle?: (partIndex: number, isOpen: boolean) => void
  }) {
    this.el = el
    this.onPartSelect = opts?.onPartSelect
    this.onActionToggle = opts?.onActionToggle
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color("#f3f2ee")

    const w = Math.max(1, el.clientWidth)
    const h = Math.max(1, el.clientHeight)
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.02, 100)
    this.camera.position.set(2.8, 2.1, 3.2)

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(w, h)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    // Menjaga warna bahan tetap dekat dengan hex di spec; ACES menggeser warna dan kontrasnya
    applyFurnitureToneMapping(this.renderer)
    this.renderer.toneMappingExposure = DEFAULT_EXPOSURE
    el.appendChild(this.renderer.domElement)

    this.pmrem = new THREE.PMREMGenerator(this.renderer)
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.metalEnvTex = createMetalEnvironment(this.pmrem)
    this.scene.environment = this.envTex
    // RoomEnvironment sudah jadi cahaya ambient; intensitas penuh membuat warna bahan terlalu terang
    this.scene.environmentIntensity = 0.45

    const key = new THREE.DirectionalLight(0xfffaf2, 1.35)
    key.position.set(4.5, 7.5, 5.0)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.near = 0.5
    key.shadow.camera.far = 25
    const d = 4.5
    key.shadow.camera.left = -d
    key.shadow.camera.right = d
    key.shadow.camera.top = d
    key.shadow.camera.bottom = -d
    key.shadow.bias = -0.0005
    key.shadow.radius = 3
    this.scene.add(key)

    const rim = new THREE.DirectionalLight(0xeef4ff, 0.45)
    rim.position.set(-4, 3.5, -4)
    this.scene.add(rim)

    // Lantai bayangan & grid
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.ShadowMaterial({ opacity: 0.18 })
    )
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.scene.add(floor)

    this.grid = new THREE.GridHelper(8, 16, 0xd4d1c8, 0xe5e3dc)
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
    this.handlePointerDown = (ev: PointerEvent) => {
      this.pointerDownPos = { x: ev.clientX, y: ev.clientY }
    }
    this.handlePointerUp = (ev: PointerEvent) => {
      if (ev.button !== 0 || !this.modelGroup || this.anims.size === 0) return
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
    this.renderer.domElement.addEventListener("pointerup", this.handlePointerUp)
    this.renderer.domElement.addEventListener("dblclick", this.handleDblClick)

    const tick = () => {
      this.raf = requestAnimationFrame(tick)
      this.stepAnimations()
      this.controls.update()
      this.renderer.render(this.scene, this.camera)
    }
    tick()
  }

  private resize() {
    const w = Math.max(1, this.el.clientWidth)
    const h = Math.max(1, this.el.clientHeight)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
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
        const match = m.name.match(/^part_(\d+)__/)
        const idx = match ? Number(match[1]) : meshes
        m.userData.partIndex = idx
        this.meshByPartIndex.set(idx, m)
        meshes++
        const g = m.geometry
        if (g.index) triangles += g.index.count / 3
        else if (g.attributes.position) triangles += g.attributes.position.count / 3
        // Clone material per mesh agar highlight & properti tiap komponen 100% terpisah
        if (Array.isArray(m.material)) m.material = m.material.map((mt) => mt.clone())
        else if (m.material) m.material = m.material.clone()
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
  }

  setExposure(val: number) {
    this.renderer.toneMappingExposure = val
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown)
    this.renderer.domElement.removeEventListener("pointerup", this.handlePointerUp)
    this.renderer.domElement.removeEventListener("dblclick", this.handleDblClick)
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
  shape: SoftShape | "splayed_leg" | "rounded_box" | "box" | "cylinder" | "sphere" | "cone"
  size: [number, number, number]
  pos: [number, number, number]
  rot: [number, number, number]
  radius: number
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
    const [w, h, d] = part.size
    const [x, y, z] = part.pos
    const [rx, ry, rz] = part.rot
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
    const mesh = new THREE.Mesh(geo, getMat(part.material, part.color))
    mesh.name = `part_${idx}__${part.label.replace(/[^a-zA-Z0-9_-]/g, "_")}`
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
