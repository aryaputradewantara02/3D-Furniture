import * as THREE from "three"

/** Tebal ujung bawah dibanding pangkal atas. */
const FOOT_RATIO = 0.52

/**
 * Kaki furnitur yang meruncing dan miring keluar. Ujung atas dan bawahnya tetap rata, jadi menempel pas di rangka
 * dan menapak penuh di lantai; silinder yang diputar tidak bisa begitu.
 * `size` = ukuran total termasuk kemiringannya, `radius` = setengah tebal pangkal atas.
 * `outward` = arah miring di sumbu X dan Z (-1, 0, atau 1).
 */
export function makeSplayedLeg([w, h, d]: [number, number, number], radius: number, outward: [number, number]) {
  const top = Math.max(0.001, Math.min(radius || 0.025, w / 2, d / 2))
  const foot = top * FOOT_RATIO
  // Jarak geser titik tengah dari pangkal ke ujung, supaya sisi terluarnya pas di batas `size`
  const slideX = outward[0] * (w - top - foot), slideZ = outward[1] * (d - top - foot)
  const startX = outward[0] * (top - w / 2), startZ = outward[1] * (top - d / 2)

  const geo = new THREE.CylinderGeometry(top, foot, h, 28)
  const pos = geo.attributes.position, nor = geo.attributes.normal
  const n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    const down = 0.5 - pos.getY(i) / h
    pos.setX(i, pos.getX(i) + startX + slideX * down)
    pos.setZ(i, pos.getZ(i) + startZ + slideZ * down)
    if (Math.abs(nor.getY(i)) > 0.99) continue // tutup atas dan bawah tetap datar
    n.fromBufferAttribute(nor, i)
    n.y += (n.x * slideX + n.z * slideZ) / h
    n.normalize()
    nor.setXYZ(i, n.x, n.y, n.z)
  }
  return { geo, girth: top * 2 }
}

/** Arah keluar dari pusat furnitur. Kaki yang tepat di tengah tidak miring. */
export const legOutward = (at: number) => (Math.abs(at) < 0.02 ? 0 : Math.sign(at))
