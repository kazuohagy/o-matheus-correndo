import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Quality } from './environment';

const fullscreenVert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/**
 * Oclusão ambiente (SSAO pela profundidade) + neblina volumétrica no feixe da lanterna, numa passada só.
 * SSAO: reconstrói posição e normal a partir do buffer de profundidade e testa amostras num hemisfério.
 * Neblina: para cada pixel, anda pelo raio da câmera até a
 * superfície (buffer de profundidade) somando a luz espalhada dentro do cone da lanterna,
 * com ruído 3D animado para a névoa "se mexer".
 */
class VolumetricLightPass extends Pass {
  material: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  private camera: THREE.PerspectiveCamera;

  constructor(camera: THREE.PerspectiveCamera, steps: number, aoSamples: number) {
    super();
    this.camera = camera;
    const defines: Record<string, number> = { STEPS: steps, AO_SAMPLES: Math.max(1, aoSamples) };
    if (aoSamples > 0) defines.USE_AO = 1;
    this.material = new THREE.ShaderMaterial({
      defines,
      uniforms: {
        proj: { value: new THREE.Matrix4() },
        aoRadius: { value: 0.55 },
        aoStrength: { value: 1.25 },
        tDiffuse: { value: null },
        tDepth: { value: null },
        projInv: { value: new THREE.Matrix4() },
        camWorld: { value: new THREE.Matrix4() },
        camPos: { value: new THREE.Vector3() },
        lightPos: { value: new THREE.Vector3() },
        lightDir: { value: new THREE.Vector3(0, 0, -1) },
        cosOuter: { value: Math.cos(0.6) },
        cosInner: { value: Math.cos(0.35) },
        intensity: { value: 1 },
        lightColor: { value: new THREE.Color(1, 0.92, 0.78) },
        time: { value: 0 },
        maxDist: { value: 16 },
        density: { value: 0.07 },
      },
      vertexShader: fullscreenVert,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform mat4 projInv;
        uniform mat4 proj;
        uniform mat4 camWorld;
        uniform float aoRadius, aoStrength;
        uniform vec3 camPos, lightPos, lightDir, lightColor;
        uniform float cosOuter, cosInner, intensity, time, maxDist, density;
        varying vec2 vUv;

        float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float noise(vec3 x) {
          vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

        vec3 viewPos(vec2 uv) {
          float d = texture2D(tDepth, uv).x;
          vec4 v = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
          return v.xyz / v.w;
        }

        void main() {
          vec4 base = texture2D(tDiffuse, vUv);
          float depth = texture2D(tDepth, vUv).x;
          vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 view = projInv * ndc; view /= view.w;

          #ifdef USE_AO
          if (depth < 1.0) {
            vec3 P = view.xyz;
            vec3 N = normalize(cross(dFdx(P), dFdy(P)));
            float rot = ign(gl_FragCoord.xy) * 6.2831853;
            vec3 rv = normalize(vec3(cos(rot), sin(rot), 0.3));
            vec3 T = normalize(rv - N * dot(rv, N));
            vec3 B = cross(N, T);
            float occ = 0.0;
            for (int i = 0; i < AO_SAMPLES; i++) {
              float fi = float(i);
              // espiral de amostras no hemisfério
              float a = fi * 2.39996 + rot;
              float r = (fi + 0.5) / float(AO_SAMPLES);
              float z = sqrt(1.0 - r);
              vec3 k = vec3(cos(a) * sqrt(r), sin(a) * sqrt(r), z);
              float scale = mix(0.15, 1.0, r * r);
              vec3 S = P + (T * k.x + B * k.y + N * k.z) * aoRadius * scale;
              vec4 c = proj * vec4(S, 1.0);
              vec2 suv = c.xy / c.w * 0.5 + 0.5;
              if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
              float sceneZ = viewPos(suv).z;
              float range = smoothstep(0.0, 1.0, aoRadius / max(abs(P.z - sceneZ), 1e-3));
              occ += (sceneZ >= S.z + 0.02 ? 1.0 : 0.0) * range;
            }
            float ao = clamp(1.0 - occ / float(AO_SAMPLES) * aoStrength, 0.0, 1.0);
            base.rgb *= ao;
          }
          #endif

          vec3 world = (camWorld * vec4(view.xyz, 1.0)).xyz;
          vec3 rd = world - camPos;
          float dist = min(length(rd), maxDist);
          rd = normalize(rd);
          float stepLen = dist / float(STEPS);
          float jitter = ign(gl_FragCoord.xy + time * 60.0);
          float acc = 0.0;
          float trans = 1.0;
          for (int i = 0; i < STEPS; i++) {
            float t = (float(i) + jitter) * stepLen;
            vec3 p = camPos + rd * t;
            vec3 toP = p - lightPos;
            float d = length(toP);
            float c = dot(toP / max(d, 1e-3), lightDir);
            float cone = smoothstep(cosOuter, cosInner, c);
            if (cone > 0.0) {
              // fiapos de fumaça: ruído em duas escalas, com contraste
              float n = noise(p * 0.8 + vec3(time * 0.15, time * 0.05, time * 0.1));
              n *= noise(p * 2.1 - vec3(time * 0.2, 0.0, time * 0.12));
              n = smoothstep(0.05, 0.6, n);
              // nada de véu colado na lanterna: a névoa aparece a partir de ~0,5 m
              float nearFade = smoothstep(0.4, 2.5, d);
              acc += cone * n * nearFade * trans / (1.0 + d * d * 0.05);
            }
            trans *= exp(-density * stepLen);
          }
          vec3 scatter = lightColor * acc * stepLen * intensity * 0.075;
          gl_FragColor = vec4(base.rgb + scatter, base.a);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = readBuffer.depthTexture;
    u.projInv.value.copy(this.camera.projectionMatrixInverse);
    u.proj.value.copy(this.camera.projectionMatrix);
    u.camWorld.value.copy(this.camera.matrixWorld);
    u.camPos.value.setFromMatrixPosition(this.camera.matrixWorld);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}

/** granulação de filme, vinheta, aberração cromática e correção de cor (estilo found footage) */
const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    grain: { value: 0.06 },
    vignette: { value: 0.55 },
    aberration: { value: 1 },
    danger: { value: 0 },
    fury: { value: 0 },
    ki: { value: 0 },
    ssj: { value: 0 },
    whiteFlash: { value: 0 },
  },
  vertexShader: fullscreenVert,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float time, grain, vignette, aberration, danger, fury, ki, ssj, whiteFlash;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * aberration * (0.006 + danger * 0.014) * (0.4 + r2 * 2.0);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - off).b;
      // correção de cor: dessaturado, sombras frias, luzes quentes
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, 0.78 - fury * 0.03);
      col = mix(col * vec3(0.88, 0.95, 1.06), col * vec3(1.06, 1.0, 0.9), smoothstep(0.15, 0.7, l));
      col = mix(col, col * vec3(1.35, 0.7, 0.68), clamp(danger * 0.35 + fury * 0.03, 0.0, 0.6));
      // poderes: brilho azul do kamehameha, tom dourado do super saiyajin e clarão
      col += vec3(0.2, 0.45, 1.0) * ki * 0.22 * (1.0 - clamp(r2 * 1.8, 0.0, 1.0));
      col = mix(col, col * vec3(1.3, 1.12, 0.65) + vec3(0.035, 0.025, 0.0), ssj * 0.55);
      // contraste levemente maior
      col = (col - 0.5) * 1.06 + 0.5;
      // vinheta
      col *= 1.0 - vignette * smoothstep(0.08, 0.55, r2 * 1.5);
      // super saiyajin: energia dourada contornando a tela, mais forte nos cantos e ondulando como chama
      vec2 b = abs(d) * 2.0;
      float edge = pow(pow(b.x, 5.0) + pow(b.y, 5.0), 0.2);
      float wave = sin(vUv.x * 17.0 + time * 4.3) * sin(vUv.y * 13.0 - time * 5.7) + 0.5 * sin((vUv.x - vUv.y) * 31.0 + time * 9.0);
      float rim = smoothstep(0.78 - wave * 0.035, 1.1, edge);
      col += mix(vec3(1.0, 0.62, 0.05), vec3(1.0, 0.86, 0.3), rim) * pow(rim, 1.4) * ssj * (2.6 + 0.25 * sin(time * 12.0));
      // granulação animada
      float n = rand(vUv * vec2(1920.0, 1080.0) + fract(time * 7.13));
      col += (n - 0.5) * grain * (0.7 + 0.6 * (1.0 - l));
      col = mix(col, vec3(1.0, 0.98, 0.9), clamp(whiteFlash, 0.0, 1.0));
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

class FinalPass extends Pass {
  material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(FinalShader.uniforms),
    vertexShader: FinalShader.vertexShader,
    fragmentShader: FinalShader.fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  private quad = new FullScreenQuad(this.material);
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}

export interface PostFxFrame {
  time: number;
  flashOn: boolean;
  flashIntensity: number; // 0..1 (inclui a oscilação)
  lightPos: THREE.Vector3;
  lightDir: THREE.Vector3;
  danger: number;
  fury: number;
  ki?: number;
  ssj?: number;
  whiteFlash?: number;
}

export class PostFX {
  composer: EffectComposer;
  private volumetric: VolumetricLightPass;
  private bloom: UnrealBloomPass;
  private final: FinalPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, quality: Quality, w: number, h: number) {
    const high = quality === 'alto';
    // sem MSAA: o buffer de profundidade multisample não pode ser lido pela neblina/AO.
    // O antialiasing vem do SMAA no fim da cadeia.
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      depthTexture: new THREE.DepthTexture(w, h),
    });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    // AO + neblina precisam da profundidade da cena: vem logo depois do RenderPass
    this.volumetric = new VolumetricLightPass(camera, high ? 28 : 12, high ? 16 : 0);
    this.composer.addPass(this.volumetric);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.55, 0.5, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    if (high) this.composer.addPass(new SMAAPass());
    this.final = new FinalPass();
    this.composer.addPass(this.final);
  }

  setSize(w: number, h: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
  }

  render(dt: number, f: PostFxFrame) {
    const v = this.volumetric.material.uniforms;
    v.time.value = f.time;
    v.lightPos.value.copy(f.lightPos);
    v.lightDir.value.copy(f.lightDir);
    v.intensity.value = f.flashOn ? f.flashIntensity : 0;
    const u = this.final.material.uniforms;
    u.time.value = f.time;
    u.danger.value = f.danger;
    u.fury.value = f.fury;
    u.ki.value = f.ki ?? 0;
    u.ssj.value = f.ssj ?? 0;
    u.whiteFlash.value = f.whiteFlash ?? 0;
    this.composer.render(dt);
  }

  dispose() {
    this.composer.dispose();
    this.volumetric.dispose();
    this.final.dispose();
    this.bloom.dispose();
  }
}
