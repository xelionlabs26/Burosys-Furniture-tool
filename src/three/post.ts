import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * The "model on a table" finish: a soft focus that falls off in front of and behind the point the
 * camera looks at, a warm colour grade, and a vignette. At night the shadows cool towards blue.
 *
 * The depth comes from the ambient-occlusion pass, which has already drawn the scene with a depth
 * buffer, so this costs one full-screen pass and no second render of the scene.
 */
export class LensPass extends Pass {
  private quad: FullScreenQuad;
  readonly uniforms = {
    tColor: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uNear: { value: 0.5 },
    uFar: { value: 600 },
    uFocus: { value: 30 },
    /** 0 = no soft focus (eye-level walk, pictures that must be sharp) */
    uBlur: { value: 1 },
    uMax: { value: 3 },
    uRes: { value: new THREE.Vector2(1, 1) },
    /** 0 day … 1 night */
    uNight: { value: 0 },
  };

  constructor(private depth: () => THREE.Texture | null) {
    super();
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tColor, tDepth;
        uniform float uNear, uFar, uFocus, uBlur, uMax, uNight;
        uniform vec2 uRes;
        float viewZ(vec2 uv) {
          float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
          return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
        }
        // circle of confusion, 0..1: sharp around the focus, softer far behind, a little softer close in front
        float coc(float z) {
          float d = (z - uFocus) / uFocus;
          return d > 0.0 ? smoothstep(0.16, 0.9, d) * (1.0 + 0.6 * smoothstep(0.9, 1.8, d)) : smoothstep(0.18, 0.55, -d) * 0.7;
        }
        void main() {
          vec3 col = texture2D(tColor, vUv).rgb;
          if (uBlur > 0.001) {
            float c0 = coc(viewZ(vUv)) * uBlur, rad = c0 * uMax;
            if (rad > 0.35) {
              vec3 acc = col; float wsum = 1.0;
              for (int i = 1; i < 24; i++) {
                float fi = float(i), r = sqrt(fi / 24.0) * rad, a = fi * 2.39996;
                vec2 uv = vUv + vec2(cos(a), sin(a)) * r / uRes;
                float cs = coc(viewZ(uv)) * uBlur;
                // a sharp sample in front does not bleed into a blurred background
                float w = mix(clamp(cs * uMax / max(r, 0.5), 0.0, 1.0), 1.0, step(c0, cs));
                acc += min(texture2D(tColor, uv).rgb, vec3(12.0)) * w; wsum += w;
              }
              col = acc / wsum;
            }
          }
          // grade: a touch warm by day; at night the darkest tones go blue
          col *= mix(vec3(1.025, 1.0, 0.955), vec3(0.97, 0.99, 1.04), uNight);
          float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(col, l * vec3(0.72, 0.88, 1.25), uNight * 0.5 * (1.0 - smoothstep(0.015, 0.16, l)));
          vec2 q = vUv - 0.5;
          col *= 1.0 - dot(q, q) * (0.34 + 0.22 * uNight);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }));
  }

  setSize(w: number, h: number) { this.uniforms.uRes.value.set(w, h); this.uniforms.uMax.value = Math.max(1.5, (h / 720) * 3); }

  render(r: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    this.uniforms.tColor.value = read.texture;
    const d = this.depth(); this.uniforms.tDepth.value = d;
    if (!d) this.uniforms.uBlur.value = 0;
    r.setRenderTarget(this.renderToScreen ? null : write);
    this.quad.render(r);
  }

  dispose() { this.quad.dispose(); (this.quad.material as THREE.Material).dispose(); }
}

/** A soft image-based light: a warm dome, light above and earthy below, for glossy finishes to reflect. */
export function warmEnvironment(r: THREE.WebGLRenderer): THREE.Texture {
  const pm = new THREE.PMREMGenerator(r), scene = new THREE.Scene(), g = new THREE.SphereGeometry(10, 32, 16), p = g.attributes.position;
  const top = new THREE.Color('#fff4e6'), mid = new THREE.Color('#e6ddd0'), low = new THREE.Color('#5a4c3f'), col: number[] = [];
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 10, c = y > 0 ? mid.clone().lerp(top, y) : mid.clone().lerp(low, -y); col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  scene.add(new THREE.Mesh(g, m));
  const tex = pm.fromScene(scene, 0.03).texture;
  pm.dispose(); g.dispose(); m.dispose();
  return tex;
}
