import * as THREE from "three"

/**
 * Sekeliling khusus untuk pantulan logam: ruangan abu dengan panel lampu tegak.
 * Tanpa kontras terang-gelap seperti ini, kuningan dan stainless tampak seperti plastik berwarna.
 */
export function createMetalEnvironment(pmrem: THREE.PMREMGenerator): THREE.Texture {
  const room = new THREE.Scene()
  const add = (geo: THREE.BufferGeometry, brightness: number, side: THREE.Side = THREE.DoubleSide) => {
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side }))
    mesh.material.color.setScalar(brightness)
    room.add(mesh)
    return mesh
  }
  add(new THREE.SphereGeometry(10, 32, 16), 0.55)
  add(new THREE.CircleGeometry(9, 32).rotateX(-Math.PI / 2), 0.8).position.y = -3 // lantai terang
  add(new THREE.PlaneGeometry(7, 7).rotateX(Math.PI / 2), 2.6).position.y = 6 // lampu atap

  const panels: [angle: number, width: number, brightness: number][] = [[25, 2.4, 3], [80, 1, 2], [150, 2, 2.4], [215, 1.2, 2], [280, 2.4, 2.8], [330, 0.8, 1.6]]
  for (const [angle, width, brightness] of panels) {
    const a = THREE.MathUtils.degToRad(angle)
    const panel = add(new THREE.PlaneGeometry(width, 8), brightness)
    panel.position.set(Math.sin(a) * 7, 1.5, Math.cos(a) * 7)
    panel.lookAt(0, 1.5, 0)
  }

  const texture = pmrem.fromScene(room, 0.01).texture
  room.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    o.geometry.dispose()
    o.material.dispose()
  })
  return texture
}
