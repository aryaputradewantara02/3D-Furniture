import * as THREE from "three"

/**
 * Tone mapping untuk mencocokkan warna bahan: Khronos PBR Neutral dengan pengurang pantulan setengah dari aslinya.
 * Nilai asli (0.04) membuat bahan gelap seperti #1c1c1e tampil hitam total; tanpa pengurang, hitam jadi abu-abu.
 */
const CUSTOM_STUB = "vec3 CustomToneMapping( vec3 color ) { return color; }"

const FURNITURE_TONE_MAPPING = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
  const float HAZE = 0.02;
  const float COMPRESS_FROM = 0.78;
  color *= toneMappingExposure;
  float low = min( color.r, min( color.g, color.b ) );
  color -= low < 2.0 * HAZE ? low - low * low / ( 4.0 * HAZE ) : HAZE;
  float peak = max( color.r, max( color.g, color.b ) );
  if ( peak < COMPRESS_FROM ) return color;
  float room = 1.0 - COMPRESS_FROM;
  float newPeak = 1.0 - room * room / ( peak + room - COMPRESS_FROM );
  color *= newPeak / peak;
  float fade = 1.0 - 1.0 / ( 0.15 * ( peak - newPeak ) + 1.0 );
  return mix( color, vec3( newPeak ), fade );
}`

/** Pasang sebelum material pertama dirender; hanya berlaku untuk renderer yang memakai CustomToneMapping. */
export function applyFurnitureToneMapping(renderer: THREE.WebGLRenderer) {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment
  if (chunk.includes(CUSTOM_STUB)) THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(CUSTOM_STUB, FURNITURE_TONE_MAPPING)
  renderer.toneMapping = THREE.CustomToneMapping
}
