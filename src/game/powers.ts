import * as THREE from 'three';

// Poderes do modo invencível: Kamehameha (feixe de energia) e Super Saiyajin (aura dourada).
// Cores acima de 1.0 são HDR: o bloom do pós-processamento faz o brilho "estourar" como no anime.

const BLUE = new THREE.Color(0.12, 0.42, 2.4);
const GOLD = new THREE.Color(4.0, 2.6, 0.5);

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function flameTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 96, 2, 32, 80, 60);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(32, 0);
  ctx.quadraticCurveTo(64, 70, 50, 128);
  ctx.lineTo(14, 128);
  ctx.quadraticCurveTo(0, 70, 32, 0);
  ctx.fill();
  return new THREE.CanvasTexture(c);
}

let GLOW: THREE.Texture | null = null;
let FLAME: THREE.Texture | null = null;
const glowTex = () => (GLOW ??= glowTexture());
const flameTex = () => (FLAME ??= flameTexture());

/** material do feixe: brilho nas bordas (fresnel), listras de energia correndo e pulsação */
function beamMaterial(color: THREE.Color, core: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, color: { value: color.clone() }, intensity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, intensity;
      uniform vec3 color;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float body = ${core ? 'pow(facing, 0.6)' : 'pow(facing, 1.8) * 0.9 + pow(1.0 - facing, 3.0) * 0.6'};
        // listras de energia correndo para frente
        float stripes = 0.75 + 0.25 * sin(vUv.y * 60.0 - time * 45.0 + sin(vUv.x * 6.2831 * 3.0 + time * 8.0) * 2.0);
        float flick = 0.85 + 0.15 * sin(time * 70.0);
        vec3 col = color * body * stripes * flick * intensity;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
}

/** Kamehameha: bola de energia, feixe e impacto */
export class KiBeam {
  root = new THREE.Group();
  private ball = new THREE.Group();
  private ballCore: THREE.Mesh;
  private ballGlow: THREE.Sprite;
  private sparks: THREE.LineSegments;
  private intake: THREE.Points;
  private intakeVel: Float32Array;
  private beam = new THREE.Group();
  private core: THREE.Mesh;
  private shell: THREE.Mesh;
  private rings: THREE.Mesh[] = [];
  private impact = new THREE.Group();
  private impactGlow: THREE.Sprite;
  private debris: THREE.Points;
  private sparkT = 0;
  private time = 0;
  /** primeira pessoa: bola e feixe colados na câmera precisam de menos brilho para não estourar a tela */
  private fp: boolean;

  constructor(color: THREE.Color = BLUE, opts: { firstPerson?: boolean } = {}) {
    this.fp = !!opts.firstPerson;
    const k = this.fp ? 0.3 : 1;
    // bola entre as mãos
    this.ballCore = new THREE.Mesh(
      new THREE.SphereGeometry(1, 20, 14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3.5, 4.5).multiplyScalar(k), toneMapped: false, fog: false }),
    );
    this.ballGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex(), color: color.clone().multiplyScalar(this.fp ? 0.35 : 0.8), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    );
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 2 * 3), 3));
    this.sparks = new THREE.LineSegments(
      sparkGeo,
      new THREE.LineBasicMaterial({ color: new THREE.Color(2.5, 3, 5), blending: THREE.AdditiveBlending, transparent: true, toneMapped: false, fog: false }),
    );
    const N = 90;
    const ip = new Float32Array(N * 3);
    this.intakeVel = new Float32Array(N);
    for (let i = 0; i < N; i++) this.respawnIntake(ip, i);
    const intakeGeo = new THREE.BufferGeometry();
    intakeGeo.setAttribute('position', new THREE.BufferAttribute(ip, 3));
    this.intake = new THREE.Points(
      intakeGeo,
      new THREE.PointsMaterial({ color, size: 0.035, map: glowTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, fog: false }),
    );
    this.ball.add(this.ballCore, this.ballGlow, this.sparks, this.intake);
    this.root.add(this.ball);

    // feixe: cilindro ao longo de +z com comprimento 1 (escalado)
    const geo = new THREE.CylinderGeometry(1, 1, 1, 32, 24, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, 0.5);
    this.core = new THREE.Mesh(geo, beamMaterial(new THREE.Color(1.6, 2.4, 3.6).multiplyScalar(k), true));
    this.shell = new THREE.Mesh(geo, beamMaterial(color.clone().multiplyScalar(this.fp ? 0.8 : 1.2), false));
    this.beam.add(this.core, this.shell);
    for (let i = 0; i < 8; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.08, 8, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
      );
      this.rings.push(ring);
      this.beam.add(ring);
    }
    this.root.add(this.beam);

    // impacto
    this.impactGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex(), color: color.clone().multiplyScalar(0.7), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    );
    const D = 120;
    const dp = new Float32Array(D * 3);
    const debrisGeo = new THREE.BufferGeometry();
    debrisGeo.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    this.debris = new THREE.Points(
      debrisGeo,
      new THREE.PointsMaterial({ color: new THREE.Color(2, 3, 5), size: 0.09, map: glowTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, fog: false }),
    );
    this.impact.add(this.impactGlow, this.debris);
    this.root.add(this.impact);
    this.root.visible = false;
    this.root.renderOrder = 10;
    this.root.traverse((o) => (o.frustumCulled = false));
  }

  private respawnIntake(arr: Float32Array, i: number) {
    const r = 0.6 + Math.random() * 0.9;
    const u = Math.random() * Math.PI * 2;
    const v = Math.acos(Math.random() * 2 - 1);
    arr[i * 3] = Math.sin(v) * Math.cos(u) * r;
    arr[i * 3 + 1] = Math.sin(v) * Math.sin(u) * r;
    arr[i * 3 + 2] = Math.cos(v) * r;
    this.intakeVel[i] = 1.5 + Math.random() * 2.5;
  }

  /**
   * @param charge 0..1 carregando (0 = sem bola)
   * @param firing 0..1 força do disparo (0 = sem feixe)
   * @param length comprimento do feixe até a parede/alvo
   */
  update(dt: number, origin: THREE.Vector3, dir: THREE.Vector3, charge: number, firing: number, length: number, scale = 1) {
    this.time += dt;
    const active = charge > 0 || firing > 0;
    this.root.visible = active;
    if (!active) return;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);

    // bola
    const ballR = (this.fp ? 0.04 + charge * 0.09 + firing * 0.03 : 0.05 + charge * 0.16 + firing * 0.12) * scale;
    this.ball.visible = charge > 0 || firing > 0;
    this.ball.position.copy(origin);
    this.ball.quaternion.copy(q);
    const pulse = 1 + Math.sin(this.time * 40) * 0.08;
    this.ballCore.scale.setScalar(ballR * pulse);
    this.ballGlow.scale.setScalar(ballR * (this.fp ? 3.5 : 9) * pulse);
    // faíscas elétricas
    this.sparkT -= dt;
    if (this.sparkT <= 0) {
      this.sparkT = 0.04;
      const pos = this.sparks.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < 16; i++) {
        const a = new THREE.Vector3().randomDirection().multiplyScalar(ballR * 1.1);
        const b = a.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(ballR * (1.5 + Math.random() * 2)));
        pos.setXYZ(i * 2, a.x, a.y, a.z);
        pos.setXYZ(i * 2 + 1, b.x, b.y, b.z);
      }
      pos.needsUpdate = true;
    }
    this.sparks.visible = charge > 0.15 || firing > 0;
    // partículas sendo sugadas para a bola
    this.intake.visible = charge > 0 && firing === 0;
    if (this.intake.visible) {
      const ip = this.intake.geometry.attributes.position as THREE.BufferAttribute;
      const arr = ip.array as Float32Array;
      for (let i = 0; i < this.intakeVel.length; i++) {
        const x = arr[i * 3];
        const y = arr[i * 3 + 1];
        const z = arr[i * 3 + 2];
        const d = Math.hypot(x, y, z);
        if (d < ballR * 1.2) {
          this.respawnIntake(arr, i);
          continue;
        }
        const k = Math.max(0, 1 - (this.intakeVel[i] * dt * (0.6 + charge)) / d);
        // espiral ao entrar
        const sx = x * k - y * dt * 2;
        const sy = y * k + x * dt * 2;
        arr[i * 3] = sx;
        arr[i * 3 + 1] = sy;
        arr[i * 3 + 2] = z * k;
      }
      ip.needsUpdate = true;
    }

    // feixe
    this.beam.visible = firing > 0;
    this.impact.visible = firing > 0;
    if (firing > 0) {
      const r = (0.32 + Math.sin(this.time * 55) * 0.03) * firing * scale * (this.fp ? 0.55 : 1);
      this.beam.position.copy(origin);
      this.beam.quaternion.copy(q);
      this.core.scale.set(r * 0.45, r * 0.45, length);
      this.shell.scale.set(r, r, length);
      for (const m of [this.core, this.shell]) (m.material as THREE.ShaderMaterial).uniforms.time.value = this.time;
      (this.shell.material as THREE.ShaderMaterial).uniforms.intensity.value = 0.6 + firing * 0.6;
      // anéis de energia correndo pelo feixe
      this.rings.forEach((ring, i) => {
        const t = ((this.time * 1.6 + i / this.rings.length) % 1) * Math.min(length, 12);
        ring.position.set(0, 0, t);
        ring.scale.setScalar(r * (1.3 + Math.sin(this.time * 20 + i) * 0.15));
        // em primeira pessoa os anéis perto da câmera cobririam a tela
        const near = this.fp ? Math.min(1, Math.max(0, (t - 1.5) / 2)) : 1;
        (ring.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - t / 12) * near;
      });
      // impacto na ponta
      const end = origin.clone().addScaledVector(dir, length);
      this.impact.position.copy(end);
      this.impactGlow.scale.setScalar((this.fp ? 1.5 : 2.5) * (1 + Math.sin(this.time * 35) * 0.15) * firing * scale);
      const dp = this.debris.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < dp.count; i++) {
        const v = new THREE.Vector3().randomDirection().multiplyScalar(Math.random() * 1.6 * firing * scale);
        dp.setXYZ(i, v.x, v.y, v.z);
      }
      dp.needsUpdate = true;
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | undefined;
      mat?.dispose?.();
    });
  }
}

/** aura dourada de Super Saiyajin em volta de um personagem (terceira pessoa) */
export class SaiyanAura {
  root = new THREE.Group();
  private flames: THREE.Sprite[] = [];
  private seeds: number[] = [];
  private hair: THREE.Group;
  private time = 0;

  constructor() {
    for (let i = 0; i < 26; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: flameTex(), color: GOLD, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }),
      );
      this.flames.push(s);
      this.seeds.push(Math.random());
      this.root.add(s);
    }
    // cabelo espetado dourado
    this.hair = new THREE.Group();
    const hairMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.5, 0.6), toneMapped: false });
    for (let i = 0; i < 9; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.32, 6), hairMat);
      const a = (i / 9) * Math.PI * 2;
      spike.position.set(Math.cos(a) * 0.1, 0.12, Math.sin(a) * 0.1);
      spike.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
      this.hair.add(spike);
    }
    const top = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.4, 6), hairMat);
    top.position.y = 0.22;
    this.hair.add(top);
    this.hair.position.y = 1.7;
    this.root.add(this.hair);
    this.root.visible = false;
  }

  update(dt: number, on: boolean, power = 1) {
    this.root.visible = on;
    if (!on) return;
    this.time += dt;
    this.flames.forEach((f, i) => {
      const s = this.seeds[i];
      const t = (this.time * (0.9 + s) + s * 10) % 1;
      const a = s * Math.PI * 2 + this.time * 0.5;
      const r = 0.45 + Math.sin(t * Math.PI) * 0.15;
      f.position.set(Math.cos(a) * r, 0.1 + t * 2.3, Math.sin(a) * r);
      const sc = (0.5 + (1 - t) * 0.6) * power;
      f.scale.set(sc * 0.6, sc * 1.4, 1);
      (f.material as THREE.SpriteMaterial).opacity = Math.sin(t * Math.PI) * 0.55;
    });
  }
}

/** aura em primeira pessoa: chamas douradas subindo nas bordas da visão */
export class FirstPersonAura {
  root = new THREE.Group();
  private flames: THREE.Sprite[] = [];
  private seeds: number[] = [];
  private time = 0;
  strength = 0;

  constructor() {
    for (let i = 0; i < 34; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: flameTex(), color: GOLD, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, toneMapped: false, fog: false }),
      );
      s.renderOrder = 20;
      this.flames.push(s);
      this.seeds.push(Math.random());
      this.root.add(s);
    }
    this.root.visible = false;
  }

  update(dt: number) {
    this.root.visible = this.strength > 0.01;
    if (!this.root.visible) return;
    this.time += dt;
    this.flames.forEach((f, i) => {
      const s = this.seeds[i];
      const t = (this.time * (1.1 + s * 0.8) + s * 7) % 1;
      // espalhadas pelas bordas da tela (perto da câmera)
      const side = i % 3 === 0 ? -1 : i % 3 === 1 ? 1 : (s - 0.5) * 2;
      const bottom = i % 3 === 2;
      const x = bottom ? side * 0.6 : side * (0.7 + s * 0.12);
      const y = -0.5 + t * 1.05;
      f.position.set(x, bottom ? -0.42 + t * 0.15 : y, -0.6);
      const sc = (0.12 + (1 - t) * 0.1) * (0.7 + this.strength * 0.5);
      f.scale.set(sc * 0.5, sc * 1.6, 1);
      (f.material as THREE.SpriteMaterial).opacity = Math.sin(t * Math.PI) * 0.22 * this.strength;
    });
  }
}

export const KI_BLUE = BLUE;
export const KI_GOLD = GOLD;
