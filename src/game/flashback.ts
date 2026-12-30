import * as THREE from 'three';
import type { AudioEngine } from './audio';
import { animateRig, buildRig, type CharacterAssets, type Rig } from './character';
import type { EnvAssets } from './environment';
import { FLASHBACK } from './story';
import { glowSprite, weaveTexture } from './textures';

// Lembrança jogável do MatLouz, em primeira pessoa e numa cena separada do labirinto:
// correr até o bondinho -> equilibrar a cabine -> anos depois, o altar e o poncho.
// Nenhuma parte tem derrota: quem fica parado avança sozinho no tempo limite.

export interface FlashInput {
  forward: boolean;
  run: boolean;
  /** -1 esquerda, 1 direita */
  steer: number;
}

export interface FlashHud {
  /** tela preta com título entre as cenas */
  card: string | null;
  caption: string;
  hint: string;
  progress: number | null;
}

type Stage = 'corrida' | 'bondinho' | 'altar' | 'fim';

const CARD_SECS = 2.4;
const RUN_SECS = 9; // tempo correndo
const RUN_LIMIT = 20;
const RUN_SPEED = 7.5;
const TRACK = RUN_SECS * RUN_SPEED;
const RIDE_SECS = 8; // tempo equilibrado
const RIDE_LIMIT = 16;
const ALTAR_LIMIT = 24;
const END_SECS = 3;
/** duração máxima: o host segura o MatLouz por esse tempo */
export const FLASH_MAX = CARD_SECS * 3 + RUN_LIMIT + RIDE_LIMIT + ALTAR_LIMIT + END_SECS + 2;

const SAFE_TILT = 0.24;
const MAX_TILT = 0.5;

export class Flashback {
  done = false;
  private stage: Stage = 'corrida';
  private card = CARD_SECS;
  private t = 0;
  private time = 0;
  private scene!: THREE.Scene;
  private camera = new THREE.PerspectiveCamera(75, 1, 0.05, 260);
  private owned: { dispose(): void }[] = [];

  private x = 0;
  private z = 0;
  private yaw = 0;
  private pitch = 0;
  private work = 0;
  private bob = 0;
  private stepAcc = 0;
  private stumble = 0;
  private rocks: { x: number; z: number; hit: boolean }[] = [];
  private cabin: THREE.Object3D | null = null;
  private tilt = 0;
  private tiltV = 0;
  private playedFlute = false;
  private flute: THREE.Object3D | null = null;
  private poncho: THREE.Object3D | null = null;
  private lights: THREE.PointLight[] = [];
  private rig: Rig | null = null;

  constructor(
    private assets: CharacterAssets,
    private env: EnvAssets,
    private audio: AudioEngine,
  ) {
    this.buildRun();
    this.say(FLASHBACK.corrida.caption);
  }

  // ---------------------------------------------------------------- entrada
  look(dx: number, dy: number) {
    this.yaw = Math.max(-1.1, Math.min(1.1, this.yaw - dx * 0.0022));
    this.pitch = Math.max(-0.8, Math.min(0.8, this.pitch - dy * 0.0022));
  }

  press() {
    if (this.card > 0 || this.stage !== 'altar' || !this.nearAltar()) return;
    if (!this.playedFlute) this.playFlute();
    else this.next();
  }

  // ---------------------------------------------------------------- simulação
  update(dt: number, input: FlashInput) {
    if (this.done) return;
    this.time += dt;
    if (this.card > 0) {
      this.card -= dt;
      return;
    }
    this.t += dt;
    if (this.stage === 'corrida') this.updateRun(dt, input);
    else if (this.stage === 'bondinho') this.updateRide(dt, input);
    else if (this.stage === 'altar') this.updateAltar(dt, input);
    else this.updateEnd(dt);
  }

  private updateRun(dt: number, input: FlashInput) {
    this.stumble = Math.max(0, this.stumble - dt);
    const speed = !input.forward ? 0 : this.stumble > 0 ? 1.5 : input.run ? RUN_SPEED : 3;
    this.z -= speed * dt;
    this.x = Math.max(-2.3, Math.min(2.3, this.x + input.steer * 3.6 * dt));
    for (const r of this.rocks)
      if (!r.hit && Math.abs(r.z - this.z) < 0.7 && Math.abs(r.x - this.x) < 0.8) {
        r.hit = true;
        this.stumble = 0.8;
        this.audio.matStep(0, 0);
      }
    this.walkFeel(dt, speed);
    if (this.cabin) this.cabin.position.y = 3.1 + Math.sin(this.time * 1.4) * 0.06;
    this.work = Math.min(1, -this.z / TRACK);
    if (this.work >= 1 || this.t > RUN_LIMIT) this.next();
  }

  private updateRide(dt: number, input: FlashInput) {
    // rajadas de vento empurram a cabine; A e D fazem contrapeso
    const gust = Math.sin(this.t * 0.9) * 0.9 + Math.sin(this.t * 2.3 + 1) * 0.5;
    this.tiltV += (gust - input.steer * 2.6 + this.tilt * 0.8 - this.tiltV * 1.2) * dt;
    this.tilt += this.tiltV * dt;
    if (Math.abs(this.tilt) > MAX_TILT) {
      this.tilt = Math.sign(this.tilt) * MAX_TILT;
      this.tiltV *= -0.2;
    }
    if (Math.abs(this.tilt) < SAFE_TILT) this.work = Math.min(1, this.work + dt / RIDE_SECS);
    this.z -= dt * 3.2;
    if (this.work >= 1 || this.t > RIDE_LIMIT) this.next();
  }

  private updateAltar(dt: number, input: FlashInput) {
    const speed = !input.forward || this.nearAltar() ? 0 : input.run ? 4 : 2.6;
    this.z -= speed * dt;
    this.x = Math.max(-1.6, Math.min(1.6, this.x + input.steer * 2 * dt));
    this.walkFeel(dt, speed);
    const flick = 0.8 + Math.sin(this.time * 12) * 0.12 + Math.random() * 0.08;
    this.lights.forEach((l) => (l.intensity = (this.playedFlute ? 9 : 7) * flick));
    if (this.flute) this.flute.rotation.y += dt * 0.6;
    if (!this.playedFlute && this.t > ALTAR_LIMIT / 2) this.playFlute();
    if (this.t > ALTAR_LIMIT) this.next();
  }

  private updateEnd(dt: number) {
    if (this.rig) animateRig(this.rig, dt, 0, false, 2, 0, this.time);
    this.lights.forEach((l) => (l.intensity = 9 * (Math.random() < 0.15 ? 0.2 : 1)));
    if (this.t > END_SECS) this.finish();
  }

  private nearAltar() {
    return this.z < -7.2;
  }

  private playFlute() {
    this.playedFlute = true;
    this.audio.chaseSting();
    this.lights.forEach((l) => l.color.setHex(0xff3018));
    if (this.flute) this.flute.visible = false;
    if (this.poncho) this.poncho.visible = true;
    this.say(FLASHBACK.altar.after);
  }

  private walkFeel(dt: number, speed: number) {
    if (speed <= 0) return;
    this.bob += dt * (speed > 5 ? 13 : 8.5);
    this.stepAcc += speed * dt;
    if (this.stepAcc > 2) {
      this.stepAcc = 0;
      this.audio.footstep(speed > 5);
    }
  }

  private say(text: string) {
    this.audio.narrate(text, { pitch: 0.8, rate: 1 });
  }

  private next() {
    this.t = this.work = this.x = this.z = this.yaw = this.pitch = this.bob = 0;
    if (this.stage === 'corrida') {
      this.stage = 'bondinho';
      this.card = CARD_SECS;
      this.buildRide();
      this.say(FLASHBACK.bondinho.caption);
    } else if (this.stage === 'bondinho') {
      this.stage = 'altar';
      this.card = CARD_SECS;
      this.buildAltar();
      this.say(FLASHBACK.altar.caption);
    } else if (this.stage === 'altar') {
      this.stage = 'fim';
      this.buildEnd();
      this.audio.jumpscare();
    } else this.finish();
  }

  finish() {
    this.done = true;
    this.audio.hush();
  }

  // ---------------------------------------------------------------- HUD e desenho
  hud(): FlashHud {
    if (this.stage === 'fim') return { card: null, caption: FLASHBACK.fim, hint: '', progress: null };
    const s = FLASHBACK[this.stage];
    if (this.card > 0) return { card: s.card, caption: '', hint: '', progress: null };
    if (this.stage === 'altar')
      return {
        card: null,
        caption: this.playedFlute ? FLASHBACK.altar.after : s.caption,
        hint: !this.nearAltar() ? s.hint : this.playedFlute ? '[E] Vestir o poncho' : '[E] Tocar a flauta',
        progress: null,
      };
    return { card: null, caption: s.caption, hint: s.hint, progress: this.work };
  }

  render(renderer: THREE.WebGLRenderer, aspect: number) {
    const c = this.camera;
    if (c.aspect !== aspect) {
      c.aspect = aspect;
      c.updateProjectionMatrix();
    }
    let roll = 0;
    let y = 1.62 + Math.sin(this.bob) * 0.06;
    if (this.stage === 'corrida' && this.stumble > 0) {
      y -= Math.sin((this.stumble / 0.8) * Math.PI) * 0.5;
      roll = this.stumble * 0.15;
    }
    if (this.stage === 'bondinho') {
      roll = this.tilt;
      y = 1.62;
    }
    // na cabine o mundo é que passa: a câmera anda junto com ela
    c.position.set(this.x, y, this.z);
    if (this.stage === 'bondinho' && this.cabin) {
      this.cabin.position.z = this.z;
      this.cabin.rotation.z = this.tilt;
      // a cabeça balança junto com a cabine (que gira a partir do chão)
      c.position.x = -Math.sin(this.tilt) * 1.62;
      c.position.y = Math.cos(this.tilt) * 1.62;
    }
    c.rotation.set(this.pitch, this.yaw, roll, 'YXZ');
    renderer.setRenderTarget(null);
    renderer.render(this.scene, c);
  }

  dispose() {
    for (const o of this.owned) o.dispose();
    this.owned = [];
  }

  // ---------------------------------------------------------------- cenários
  private reset(bg: number, near: number, far: number) {
    this.dispose();
    this.lights = [];
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(bg);
    this.scene.fog = new THREE.Fog(bg, near, far);
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = this.scene) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    this.owned.push(geo, mat);
    return m;
  }

  private tex(name: string, rx: number, ry: number) {
    const t = this.env.tex[name].diff.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    this.owned.push(t);
    return t;
  }

  private std(opts: THREE.MeshStandardMaterialParameters) {
    return new THREE.MeshStandardMaterial({ roughness: 0.95, ...opts });
  }

  private mountains(count: number, y: number, zFrom: number, zTo: number) {
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const h = 35 + ((i * 37) % 30);
      const m = this.mesh(
        new THREE.ConeGeometry(h * 0.75, h, 6),
        this.std({ color: i % 3 ? 0x5d6b45 : 0x6f6248, flatShading: true }),
        side * (38 + ((i * 23) % 34)),
        y + h / 2,
        zFrom + ((zTo - zFrom) * i) / count,
      );
      m.rotation.y = i;
    }
  }

  /** cabine do bondinho com janelas; origem no chão */
  private buildCabin(parent: THREE.Object3D) {
    const g = new THREE.Group();
    const red = () => this.std({ color: 0xa8281c, roughness: 0.6 });
    const dark = () => this.std({ color: 0x2b2320 });
    this.mesh(new THREE.BoxGeometry(2.6, 0.12, 3.4), dark(), 0, 0, 0, g);
    this.mesh(new THREE.BoxGeometry(2.7, 0.14, 3.5), red(), 0, 2.5, 0, g);
    for (const sx of [-1, 1]) {
      this.mesh(new THREE.BoxGeometry(0.08, 0.95, 3.4), red(), sx * 1.3, 0.5, 0, g);
      for (const sz of [-1.65, 0, 1.65]) this.mesh(new THREE.BoxGeometry(0.09, 2.5, 0.09), dark(), sx * 1.28, 1.25, sz, g);
    }
    for (const sz of [-1, 1]) this.mesh(new THREE.BoxGeometry(2.6, 0.95, 0.08), red(), 0, 0.5, sz * 1.68, g);
    this.mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.7, 8), dark(), 0, 3.4, 0, g);
    parent.add(g);
    return g;
  }

  private cable(y: number, len: number) {
    const c = this.mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 6), this.std({ color: 0x1a1614 }), 0, y, -len / 2 + 20);
    c.rotation.x = Math.PI / 2;
  }

  private buildRun() {
    this.reset(0xe2b98a, 25, 130);
    this.scene.add(new THREE.HemisphereLight(0xffe2b8, 0x5a4a30, 1.6));
    const sun = new THREE.DirectionalLight(0xffc888, 2.2);
    sun.position.set(-20, 18, -30);
    this.scene.add(sun);
    this.mesh(new THREE.PlaneGeometry(260, 300), this.std({ color: 0x77804c }), 0, -0.02, -80).rotation.x = -Math.PI / 2;
    this.mesh(new THREE.PlaneGeometry(6, TRACK + 40), this.std({ map: this.tex('floor', 3, 50) }), 0, 0, -TRACK / 2).rotation.x = -Math.PI / 2;
    for (const sx of [-1, 1])
      this.mesh(new THREE.BoxGeometry(0.5, 0.9, TRACK + 30), this.std({ map: this.tex('wall_stone', 50, 0.6) }), sx * 3.3, 0.45, -TRACK / 2 + 5);
    this.mountains(18, -4, 0, -150);
    const lanes = [-1.6, 0.4, 1.5, -0.6, 1.7, -1.7, 0];
    this.rocks = lanes.map((x, i) => ({ x, z: -11 - i * 7.6, hit: false }));
    for (const r of this.rocks) this.mesh(new THREE.DodecahedronGeometry(0.5), this.std({ color: 0x6d635a, flatShading: true }), r.x, 0.25, r.z);
    // estação com a cabine esperando
    const end = -TRACK - 5;
    for (const sx of [-1, 1]) this.mesh(new THREE.BoxGeometry(0.5, 6, 0.5), this.std({ map: this.tex('wood', 0.5, 3) }), sx * 2.6, 3, end + 2);
    this.mesh(new THREE.BoxGeometry(7, 0.3, 5), this.std({ color: 0x7a2c1e }), 0, 6.1, end);
    this.cabin = this.buildCabin(this.scene);
    this.cabin.position.set(0, 3.1, end - 3);
    this.cable(7.3, 200);
  }

  private buildRide() {
    this.reset(0xc9a487, 30, 150);
    this.tilt = 0.05;
    this.tiltV = 0;
    this.scene.add(new THREE.HemisphereLight(0xffd9b0, 0x4a4038, 1.5));
    const sun = new THREE.DirectionalLight(0xff9a58, 2);
    sun.position.set(-30, 12, -40);
    this.scene.add(sun);
    this.mountains(26, -52, 20, -150);
    this.mesh(new THREE.PlaneGeometry(400, 400), this.std({ color: 0x4b5a3a }), 0, -50, -80).rotation.x = -Math.PI / 2;
    this.cabin = this.buildCabin(this.scene);
    this.cable(4.2, 240);
    // a entrada do labirinto, acesa na encosta à frente
    this.mesh(new THREE.BoxGeometry(17, 20, 8), this.std({ map: this.tex('wall_stone', 3, 3) }), 19, -8, -82);
    this.mesh(new THREE.PlaneGeometry(5, 8), new THREE.MeshBasicMaterial({ color: 0x120404 }), 19, -9, -77.9);
    const glow = glowSprite('rgba(255,60,30,1)');
    glow.scale.setScalar(15);
    glow.position.set(19, -9, -76);
    this.scene.add(glow);
  }

  private room(red: boolean) {
    this.reset(0x070504, 4, 22);
    this.scene.add(new THREE.HemisphereLight(0x6a5648, 0x1a100c, 0.6));
    this.mesh(new THREE.PlaneGeometry(7, 16), this.std({ map: this.tex('floor', 3, 7) }), 0, 0, -5).rotation.x = -Math.PI / 2;
    this.mesh(new THREE.PlaneGeometry(7, 16), this.std({ map: this.tex('ceiling', 3, 7) }), 0, 3.6, -5).rotation.x = Math.PI / 2;
    for (const sx of [-1, 1])
      this.mesh(new THREE.PlaneGeometry(16, 3.6), this.std({ map: this.tex('wall_stone', 7, 1.6) }), sx * 3.5, 1.8, -5).rotation.y = (-sx * Math.PI) / 2;
    this.mesh(new THREE.PlaneGeometry(7, 3.6), this.std({ map: this.tex('wall_broken', 3, 1.6) }), 0, 1.8, -13);
    for (const sx of [-1, 1]) {
      const l = new THREE.PointLight(red ? 0xff3018 : 0xff9a40, 7, 12, 1.4);
      l.position.set(sx * 1.9, 1.7, -8.4);
      this.scene.add(l);
      this.lights.push(l);
      this.mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.4, 8), this.std({ color: 0xe0d4b4 }), sx * 1.9, 0.7, -8.8);
      const f = glowSprite('rgba(255,170,60,1)');
      f.scale.setScalar(0.7);
      f.position.set(sx * 1.9, 1.5, -8.8);
      this.scene.add(f);
    }
  }

  private buildAltar() {
    this.room(false);
    this.playedFlute = false;
    this.mesh(new THREE.BoxGeometry(1.8, 0.95, 0.9), this.std({ map: this.tex('wall_broken', 1, 0.6) }), 0, 0.475, -9);
    const flute = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const len = 0.5 - i * 0.05;
      this.mesh(new THREE.CylinderGeometry(0.03, 0.03, len, 8), this.std({ color: 0xd9a94a, roughness: 0.5 }), (i - 3) * 0.065, 0.25 - len / 2, 0, flute);
    }
    flute.position.set(0, 1.4, -9);
    this.scene.add(flute);
    this.flute = flute;
    // poncho e gorro: surgem quando a flauta toca
    const poncho = new THREE.Group();
    const cloth = weaveTexture(5);
    this.owned.push(cloth);
    this.mesh(new THREE.ConeGeometry(0.62, 0.75, 12, 1, true), this.std({ map: cloth, side: THREE.DoubleSide }), 0, 0.38, 0, poncho);
    this.mesh(new THREE.ConeGeometry(0.17, 0.3, 12), this.std({ map: cloth }), 0, 0.88, 0, poncho);
    this.mesh(new THREE.SphereGeometry(0.06, 10, 8), this.std({ color: 0xb01c28 }), 0, 1.05, 0, poncho);
    poncho.position.set(0, 0.95, -9);
    poncho.visible = false;
    this.scene.add(poncho);
    this.poncho = poncho;
  }

  /** ele já de poncho, visto de frente */
  private buildEnd() {
    this.room(true);
    this.rig = buildRig(this.assets, 'peruano');
    this.rig.group.position.set(0, 0, -2.3);
    this.scene.add(this.rig.group);
    const l = new THREE.PointLight(0xff5a30, 9, 9, 1.2);
    l.position.set(0.5, 2, -0.4);
    this.scene.add(l);
    this.lights.push(l);
  }
}
