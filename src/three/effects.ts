import * as THREE from 'three';
import { materialFor, textureFor } from './textures.ts';

/**
 * A stand-in for a finish's material that still shows the previous finish outside a growing
 * sphere, so a new finish spreads across a surface from the point where it was applied.
 * Set `radius.value` each frame; swap the real material back when the sweep is done.
 */
export function wipeMaterial(toId: string, fromId: string, centre: THREE.Vector3): { mat: THREE.MeshStandardMaterial; radius: { value: number } } {
  const mat = materialFor(toId).clone(), radius = { value: 0 };
  const U = { uOld: { value: textureFor(fromId) }, uCentre: { value: centre.clone() }, uRadius: radius };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWipePos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWipePos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWipePos; uniform sampler2D uOld; uniform vec3 uCentre; uniform float uRadius;')
      .replace('#include <map_fragment>', `#ifdef USE_MAP
        vec4 wipeNew = texture2D(map, vMapUv), wipeOld = texture2D(uOld, vMapUv);
        // a ragged edge: each 20 cm cell reaches the front a little early or late
        float wipeJit = fract(sin(dot(floor(vWipePos.xz * 5.0) + floor(vWipePos.y * 5.0), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        float wipeKeep = smoothstep(uRadius - 0.3, uRadius, distance(vWipePos, uCentre) + wipeJit * 0.45);
        diffuseColor *= mix(wipeNew, wipeOld, wipeKeep);
      #endif`);
  };
  mat.customProgramCacheKey = () => 'finish-wipe';
  return { mat, radius };
}
