import * as THREE from 'three';
import type { AudioEngine } from './audio';
import { PlayerAvatar } from './avatars';
import { animateRig, buildRig, type CharacterAssets, type Rig } from './character';
import type { EnvAssets } from './environment';
import { FLASHBACK } from './story';
import { glowSprite, weaveTexture } from './textures';

// Lembrança jogável do MatLouz, em primeira pessoa e numa cena separada do labirinto:
// no Rio, pela câmera do vlog, o Matheus sai correndo do nada até o bondinho -> equilibrar a cabine -> pular o muro da casa abandonada -> anos depois, no Peru, o altar e o poncho.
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
  /** segundos de gravação do vlog; null fora dele */
  rec: number | null;
}

type Stage = 'corrida' | 'bondinho' | 'muro' | 'altar' | 'fim';

const CARD_SECS = 2.4;
const RUN_SECS = 9; // tempo correndo
const RUN_LIMIT = 20;
const RUN_SPEED = 7.5;
// o vlog: a turma caminha, o Matheus passa correndo e só então dá para correr atrás
const VLOG_WALK = 1.6;
const BOLT_AT = 5; // segundo em que ele dispara lá de trás
const VLOG_SECS = 9.4;
const ARRIVE_SECS = 3.2;
const TRACK = RUN_SECS * RUN_SPEED;
// o muro gigante da casa abandonada
const WALL_Z = -20;
const WALL_H = 8;
const JUMP_FROM = 7; // distância em que já dá para pular
const JUMP_SECS = 2.8;
const WALL_LIMIT = 9; // sem ninguém pular até aqui, ele pula sozinho
const HOUSE_Z = WALL_Z - 19;
const YARD_LIMIT = 9; // tempo máximo no quintal
const RIDE_SECS = 8; // tempo equilibrado
const RIDE_LIMIT = 16;
const ALTAR_LIMIT = 24;
const END_SECS = 3;
/** duração máxima: o host segura o MatLouz por esse tempo */
export const FLASH_MAX = CARD_SECS * 4 + VLOG_SECS + RUN_LIMIT + ARRIVE_SECS + RIDE_LIMIT + WALL_LIMIT + JUMP_SECS + YARD_LIMIT + ALTAR_LIMIT + END_SECS + 2;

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
  /** pulo do muro: -1 antes, 0..1 no ar, 2 depois */
  private jump = -1;
  private jumpFrom = 0;
  /** o Matheus visto de fora durante o pulo */
  private jumper: THREE.Object3D | null = null;
  private jumpPose: ((k: number) => void) | null = null;
  private rocks: { x: number; z: number; hit: boolean }[] = [];
  private cabin: THREE.Object3D | null = null;
  private tilt = 0;
  private tiltV = 0;
  private playedFlute = false;
  private flute: THREE.Object3D | null = null;
  private poncho: THREE.Object3D | null = null;
  private lights: THREE.PointLight[] = [];
  private rig: Rig | null = null;
  private friends: PlayerAvatar[] = [];
  /** o Matheus correndo na frente da câmera */
  private runner: Rig | null = null;
  private vlog: 'andando' | 'gritou' | 'jason' | 'correndo' | 'chegou' = 'andando';
  private recT = 0;

  constructor(
    private assets: CharacterAssets,
    private env: EnvAssets,
    private audio: AudioEngine,
  ) {
    this.buildRun();
    this.z = VLOG_SECS * VLOG_WALK;
    this.say(FLASHBACK.corrida.caption);
  }

  // ---------------------------------------------------------------- entrada
  look(dx: number, dy: number) {
    this.yaw = Math.max(-1.1, Math.min(1.1, this.yaw - dx * 0.0022));
    this.pitch = Math.max(-0.8, Math.min(0.8, this.pitch - dy * 0.0022));
  }

  /** Espaço pula a lembrança, menos na frente do muro: ali ele pula o muro */
  skip() {
    if (this.stage === 'muro' && this.card <= 0 && this.jump < 1) {
      if (this.atWall()) this.leap();
      if (this.jump >= 0) return;
    }
    this.finish();
  }

  press() {
    if (this.stage === 'muro' && this.card <= 0 && this.atWall()) return this.leap();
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
    else if (this.stage === 'muro') this.updateWall(dt, input);
    else if (this.stage === 'altar') this.updateAltar(dt, input);
    else this.updateEnd(dt);
  }

  /** o Matheus e a turma */
  private updateRunner(dt: number) {
    const r = this.runner;
    if (!r) return;
    const p = r.group.position;
    const bolted = this.vlog !== 'andando' || this.t > BOLT_AT;
    const goal = -TRACK - 3.4;
    let speed = 0;
    if (!bolted) speed = VLOG_WALK;
    else if (p.z > goal) {
      // sempre na frente, mas sem sumir do quadro
      const lead = this.z - p.z;
      speed = lead < 6 ? 10.5 : lead > 9 ? 3 : RUN_SPEED;
    }
    p.z = Math.max(goal, p.z - speed * dt);
    // chegou primeiro: vira para a câmera e fica lá, tranquilo
    r.group.rotation.y = p.z > goal ? Math.PI : 0;
    animateRig(r, dt, speed, false, 0, this.time * 8, this.time);
    const walk = bolted && this.vlog !== 'correndo' ? 0 : this.vlog === 'correndo' ? 3 : VLOG_WALK;
    for (const f of this.friends) {
      const q = f.root.position;
      q.z = Math.max(-TRACK + 4, q.z - walk * dt);
      f.root.rotation.y = bolted ? Math.atan2(p.x - q.x, p.z - q.z) : Math.PI;
      f.update(dt, walk, 0, false, 0);
    }
  }

  private atWall() {
    return this.jump < 0 && this.z < WALL_Z + JUMP_FROM;
  }

  private leap() {
    this.jump = 0;
    this.jumpFrom = this.z;
    this.stumble = 0;
    this.audio.footstep(true);
    this.say(FLASHBACK.muro.jumped);
  }

  /** sobe, passa por cima do muro lá no alto e cai do outro lado */
  private updateJump(dt: number) {
    this.jump = Math.min(1, this.jump + dt / JUMP_SECS);
    const land = WALL_Z - 5;
    this.z = this.jumpFrom + (land - this.jumpFrom) * THREE.MathUtils.smoothstep(this.jump, 0.2, 0.85);
    if (this.jump >= 1) {
      this.jump = 2;
      this.t = 0;
      this.stumble = 0.35;
      this.audio.matStep(0, 0);
    }
  }

  private buildJumper() {
    const rig = buildRig(this.assets, 'duende');
    rig.group.rotation.y = Math.PI;
    rig.group.visible = false;
    this.scene.add(rig.group);
    this.jumper = rig.group;
    const clips = this.assets.glb.duende?.animations;
    const up = clips?.find((c) => c.name === 'Jump');
    const down = clips?.find((c) => c.name === 'JumpWall') ?? up;
    let hips: THREE.Object3D | null = null;
    rig.group.traverse((o) => {
      if (/hips$/i.test(o.name)) hips ??= o;
    });
    this.jumpPose = null;
    if (!rig.anim || !up || !down || !hips) return;
    const mixer = rig.anim.mixer;
    const rise = mixer.clipAction(up).play();
    const fall = mixer.clipAction(down).play();
    const bone: THREE.Object3D = hips;
    const p = new THREE.Vector3();
    this.jumpPose = (k) => {
      // sobe com o pulo e, no alto do muro, passa para o "Jump From Wall"
      const mix = THREE.MathUtils.smoothstep(k, 0.42, 0.55);
      if (down !== up) {
        rise.setEffectiveWeight(1 - mix);
        fall.setEffectiveWeight(mix);
      }
      rise.time = Math.min(0.99, k / 0.55) * up.duration;
      fall.time = THREE.MathUtils.clamp((k - 0.42) / 0.58, 0, 0.99) * down.duration;
      mixer.update(0);
      // as animações já têm altura própria: quem manda na altura é o quadril
      const g = rig.group;
      const y = g.position.y;
      g.updateMatrixWorld(true);
      g.position.y += y + 1 - bone.getWorldPosition(p).y;
    };
  }

  private jumpHeight() {
    return this.jump >= 0 && this.jump < 1 ? (WALL_H + 2.2) * Math.sqrt(Math.sin(this.jump * Math.PI)) : 0;
  }

  private updateRun(dt: number, input: FlashInput) {
    this.recT += dt;
    this.updateRunner(dt);
    if (this.vlog === 'chegou') {
      if (this.t > ARRIVE_SECS) this.next();
      return;
    }
    if (this.vlog !== 'correndo') {
      // gravando: a turma anda junto e a câmera acompanha
      this.z -= VLOG_WALK * dt;
      this.walkFeel(dt, VLOG_WALK);
      if (this.vlog === 'andando' && this.t > BOLT_AT + 1.3) {
        this.vlog = 'gritou';
        this.audio.narrate(FLASHBACK.corrida.shout, { pitch: 1.05, rate: 1.15 });
      } else if (this.vlog === 'gritou' && this.t > BOLT_AT + 3) {
        this.vlog = 'jason';
        this.audio.narrate(FLASHBACK.corrida.shout, { pitch: 1.35, rate: 1.2 });
      } else if (this.t > VLOG_SECS) {
        this.vlog = 'correndo';
        this.t = 0;
      }
      return;
    }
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
    if (this.work >= 1 || this.t > RUN_LIMIT) {
      this.vlog = 'chegou';
      this.t = 0;
      this.stumble = 0;
      // quem ficou parado chega junto com o corte da gravação
      this.z = Math.min(this.z, -TRACK);
      this.work = 1;
      if (this.runner) this.runner.group.position.z = Math.min(this.runner.group.position.z, -TRACK - 3.4);
      this.say(FLASHBACK.corrida.arrived);
    }
  }

  private updateWall(dt: number, input: FlashInput) {
    this.lights.forEach((l) => (l.intensity = 14 * (0.8 + Math.sin(this.time * 7) * 0.15)));
    if (this.jump >= 0 && this.jump < 1) return this.updateJump(dt);
    this.stumble = Math.max(0, this.stumble - dt);
    const over = this.jump >= 1;
    const speed = !input.forward || this.stumble > 0 ? 0 : input.run ? 6 : 3;
    // antes do pulo o muro barra; depois, vai até a porta da casa
    this.z = Math.max(over ? HOUSE_Z + 1.5 : WALL_Z + 1.2, this.z - speed * dt);
    this.x = Math.max(-2.3, Math.min(2.3, this.x + input.steer * 3 * dt));
    this.walkFeel(dt, speed);
    if (!over && this.t > WALL_LIMIT) {
      this.z = Math.min(this.z, WALL_Z + JUMP_FROM);
      this.leap();
    } else if (over && (this.z <= HOUSE_Z + 1.6 || this.t > YARD_LIMIT)) this.next();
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
      this.stage = 'muro';
      this.card = CARD_SECS;
      this.stumble = 0;
      this.jump = -1;
      this.buildWall();
      this.say(FLASHBACK.muro.caption);
    } else if (this.stage === 'muro') {
      this.stage = 'altar';
      this.stumble = 0;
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
    if (this.stage === 'fim') return { card: null, caption: FLASHBACK.fim, hint: '', progress: null, rec: null };
    const s = FLASHBACK[this.stage];
    if (this.card > 0) return { card: s.card, caption: '', hint: '', progress: null, rec: null };
    if (this.stage === 'altar')
      return {
        card: null,
        caption: this.playedFlute ? FLASHBACK.altar.after : s.caption,
        hint: !this.nearAltar() ? s.hint : this.playedFlute ? '[E] Vestir o poncho' : '[E] Tocar a flauta',
        progress: null,
        rec: null,
      };
    if (this.stage === 'muro') {
      const m = FLASHBACK.muro;
      if (this.jump >= 0) return { card: null, caption: m.jumped, hint: this.jump < 1 ? '' : m.after, progress: null, rec: null };
      return { card: null, caption: m.caption, hint: this.atWall() ? '[E] ou [Espaço] PULA O MURO!' : m.hint, progress: null, rec: null };
    }
    if (this.stage === 'corrida') {
      const c = FLASHBACK.corrida;
      const caption = { andando: c.caption, gritou: c.shout, jason: c.jason, correndo: c.chase, chegou: c.arrived }[this.vlog];
      const chase = this.vlog === 'correndo';
      return { card: null, caption, hint: chase ? c.hint : '', progress: chase ? this.work : null, rec: this.recT };
    }
    return { card: null, caption: s.caption, hint: s.hint, progress: this.work, rec: null };
  }

  render(renderer: THREE.WebGLRenderer, aspect: number) {
    const c = this.camera;
    if (c.aspect !== aspect) {
      c.aspect = aspect;
      c.updateProjectionMatrix();
    }
    let roll = 0;
    let y = 1.62 + Math.sin(this.bob) * 0.06;
    if ((this.stage === 'corrida' || this.stage === 'muro') && this.stumble > 0) {
      y -= Math.sin((this.stumble / 0.8) * Math.PI) * 0.5;
      roll = this.stumble * 0.15;
    }
    const up = this.stage === 'muro' ? this.jumpHeight() : 0;
    y += up;
    const fov = this.stage === 'muro' && this.jump >= 0 && this.jump < 1 ? 58 : 75;
    if (Math.abs(c.fov - fov) > 0.01) {
      c.fov = fov;
      c.updateProjectionMatrix();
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
    if (this.jumper) {
      const flying = this.stage === 'muro' && this.jump >= 0 && this.jump < 1;
      this.jumper.visible = flying;
      if (flying) {
        // de fora: do alto da rua, dá para ver os dois lados do muro
        this.jumper.position.set(this.x, up, this.z);
        this.jumpPose?.(this.jump);
        c.position.set(this.x + 6, 11, WALL_Z + 7);
        c.lookAt(this.x, up * 0.85 + 1, this.z);
        renderer.setRenderTarget(null);
        renderer.render(this.scene, c);
        return;
      }
    }
    c.rotation.set(this.pitch, this.yaw, roll, 'YXZ');
    renderer.setRenderTarget(null);
    renderer.render(this.scene, c);
  }

  dispose() {
    for (const f of this.friends) f.dispose();
    this.friends = [];
    for (const o of this.owned) o.dispose();
    this.owned = [];
  }

  // ---------------------------------------------------------------- cenários
  private reset(bg: number, near: number, far: number) {
    this.dispose();
    this.lights = [];
    this.jumper = null;
    this.runner = null;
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

  /** morro arredondado de pedra, com mata na base */
  private hill(x: number, y: number, z: number, w: number, h: number) {
    const rock = this.mesh(new THREE.SphereGeometry(1, 28, 20), this.std({ color: 0x7d7468 }), x, y, z);
    rock.scale.set(w, h, w);
    const woods = this.mesh(new THREE.SphereGeometry(1, 24, 14), this.std({ color: 0x3f6b35 }), x, y, z);
    woods.scale.set(w * 1.45, h * 0.42, w * 1.45);
  }

  private sea(y: number) {
    const m = this.mesh(new THREE.PlaneGeometry(700, 700), this.std({ color: 0x2f7fa0, roughness: 0.25, metalness: 0.1 }), 0, y, -120);
    m.rotation.x = -Math.PI / 2;
  }

  /** calçadão de ondas em pedra portuguesa */
  private promenadeTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#e9e4d8';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#26241f';
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      for (let x = 0; x <= 256; x += 4) ctx.lineTo(x, k * 128 + 32 + Math.sin((x / 256) * Math.PI * 2) * 26);
      for (let x = 256; x >= 0; x -= 4) ctx.lineTo(x, k * 128 + 90 + Math.sin((x / 256) * Math.PI * 2) * 26);
      ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2, (TRACK + 40) / 3);
    t.anisotropy = 8;
    t.colorSpace = THREE.SRGBColorSpace;
    this.owned.push(t);
    return t;
  }

  private palm(x: number, z: number) {
    const trunk = this.mesh(new THREE.CylinderGeometry(0.1, 0.17, 5.4, 8), this.std({ color: 0x7a5c3c }), x, 2.7, z);
    trunk.rotation.z = Math.sin(z) * 0.08;
    for (let i = 0; i < 7; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 5.4, z);
      pivot.rotation.set(0, (i / 7) * Math.PI * 2, -0.45, 'YXZ');
      this.scene.add(pivot);
      this.mesh(new THREE.BoxGeometry(2.3, 0.04, 0.42), this.std({ color: 0x3c7a34, side: THREE.DoubleSide }), 1.1, 0, 0, pivot);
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

  /** muro de tijolos com chapisco e grafite */
  private wallTexture() {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#8d8478';
    ctx.fillRect(0, 0, 1024, 256);
    for (let row = 0; row < 16; row++)
      for (let i = -1; i < 26; i++) {
        const n = (row * 31 + i * 17 + 40) % 13;
        ctx.fillStyle = `hsl(${12 + (n % 5)}, 38%, ${36 + n}%)`;
        ctx.fillRect(i * 40 + (row % 2) * 20 + 1, row * 16 + 1, 37, 13);
      }
    ctx.font = '900 64px Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#17120e';
    ctx.fillStyle = '#ffd23f';
    ctx.strokeText('NÃO PULE', 358, 176);
    ctx.fillText('NÃO PULE', 358, 176);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    this.owned.push(t);
    return t;
  }

  /** Rio de Janeiro: calçadão à beira-mar até a estação do bondinho */
  private buildRun() {
    this.reset(0x9fd0e6, 60, 260);
    this.scene.add(new THREE.HemisphereLight(0xdff2ff, 0x8a7a5a, 1.7));
    const sun = new THREE.DirectionalLight(0xfff0cc, 2.4);
    sun.position.set(-20, 30, 10);
    this.scene.add(sun);
    this.sea(-1.2);
    // calçada, com a mureta do lado do mar e o gramado do outro
    this.mesh(new THREE.PlaneGeometry(6, TRACK + 40), this.std({ map: this.promenadeTexture() }), 0, 0, -TRACK / 2).rotation.x = -Math.PI / 2;
    this.mesh(new THREE.BoxGeometry(0.4, 0.7, TRACK + 40), this.std({ color: 0xd8d0c0 }), -3.2, 0.1, -TRACK / 2);
    this.mesh(new THREE.BoxGeometry(26, 1.4, TRACK + 60), this.std({ color: 0x5f9a48 }), 16, -0.72, -TRACK / 2);
    for (let i = 0; i < 9; i++) this.palm(4.4 + (i % 2) * 1.6, -4 - i * 8.5);
    // Pão de Açúcar ao fundo e o morro da Urca antes dele
    this.hill(-6, -4, -205, 34, 78);
    this.hill(48, -4, -165, 34, 40);
    const lanes = [-1.6, 0.4, 1.5, -0.6, 1.7, -1.7, 0];
    this.rocks = lanes.map((x, i) => ({ x, z: -13 - i * 7.6, hit: false }));
    // cocos verdes no caminho
    for (const r of this.rocks) this.mesh(new THREE.SphereGeometry(0.36, 14, 10), this.std({ color: 0x5d9a3a, roughness: 0.6 }), r.x, 0.34, r.z);
    const start = VLOG_SECS * VLOG_WALK;
    const spots: [string, string, number, number][] = [
      ['Jason', '#ffd166', 1.3, 3.4],
      ['João', '#4cc9f0', 2.3, 4.8],
      ['Corvo', '#6c5ce7', -2.3, 4.2],
      ['Mudinho', '#f72585', 1.5, 6.6],
      ['Gatinho', '#ff924c', -2.1, 6.4],
    ];
    spots.forEach(([name, color, x, ahead]) => {
      const f = new PlayerAvatar(name, color, false);
      f.root.position.set(x, 0, start - ahead);
      this.scene.add(f.root);
      this.friends.push(f);
    });
    this.runner = buildRig(this.assets, 'duende');
    this.runner.group.position.set(-0.75, 0, start + 9);
    this.scene.add(this.runner.group);
    // estação com a cabine esperando
    const end = -TRACK - 5;
    for (const sx of [-1, 1]) this.mesh(new THREE.BoxGeometry(0.5, 6, 0.5), this.std({ color: 0xe8e2d4 }), sx * 2.6, 3, end + 2);
    this.mesh(new THREE.BoxGeometry(7, 0.3, 5), this.std({ color: 0xd8d0c0 }), 0, 6.1, end);
    this.cabin = this.buildCabin(this.scene);
    this.cabin.position.set(0, 3.1, end - 3);
    this.cable(7.3, 200);
  }

  /** fim de tarde: a rua, o muro gigante e a casa abandonada atrás dele */
  private buildWall() {
    this.reset(0x4a4a63, 25, 95);
    this.scene.add(new THREE.HemisphereLight(0xb4b6dc, 0x6a5648, 2.3));
    const sun = new THREE.DirectionalLight(0xffa870, 2.4);
    sun.position.set(14, 9, 18);
    this.scene.add(sun);
    this.buildJumper();
    // rua, calçada e o mato alto do quintal
    this.mesh(new THREE.PlaneGeometry(60, 40), this.std({ color: 0x4b4744 }), 0, 0, 0).rotation.x = -Math.PI / 2;
    this.mesh(new THREE.PlaneGeometry(60, 60), this.std({ color: 0x45523a }), 0, 0.01, WALL_Z - 29.6).rotation.x = -Math.PI / 2;
    this.mesh(new THREE.BoxGeometry(60, 0.16, 3), this.std({ color: 0x8a837a }), 0, 0.02, WALL_Z + 2);
    const grass = this.std({ color: 0x5f7040, side: THREE.DoubleSide });
    for (let i = 0; i < 220; i++) {
      const x = ((i * 137) % 280) / 10 - 14;
      if (Math.abs(x) < 1.6) continue;
      this.mesh(new THREE.ConeGeometry(0.05, 0.7 + (i % 5) * 0.18, 3), grass, x, 0.4, WALL_Z - 2 - ((i * 53) % 150) / 10).rotation.z = ((i % 7) - 3) * 0.08;
    }
    this.mesh(new THREE.BoxGeometry(WALL_H * 4, WALL_H, 0.7), this.std({ map: this.wallTexture() }), 4.8, WALL_H / 2, WALL_Z);
    this.mesh(new THREE.BoxGeometry(WALL_H * 4 + 0.3, 0.3, 1), this.std({ color: 0xb9b0a2 }), 4.8, WALL_H + 0.15, WALL_Z);
    for (const x of [-15, 25]) this.mesh(new THREE.BoxGeometry(9, WALL_H - 2, 7), this.std({ color: 0x6d6258 }), x, WALL_H / 2 - 1, WALL_Z - 2);
    // a casa: reboco manchado, telhado torto, janelas quebradas
    const wall = () => this.std({ map: this.tex('wall_broken', 4, 2), color: 0xb8b0a4 });
    const dark = () => new THREE.MeshBasicMaterial({ color: 0x07060a });
    this.mesh(new THREE.BoxGeometry(12, 6.4, 7), wall(), 0, 3.2, HOUSE_Z - 3.5);
    const roof = this.mesh(new THREE.ConeGeometry(9.4, 3.4, 4), this.std({ color: 0x4a2c24 }), 0, 8, HOUSE_Z - 3.5);
    roof.rotation.set(0, Math.PI / 4, 0.05);
    this.mesh(new THREE.PlaneGeometry(1.5, 2.6), dark(), 0, 1.3, HOUSE_Z + 0.02);
    for (const [x, y] of [[-3.6, 1.8], [3.6, 1.8], [-3.6, 4.7], [0, 4.7]]) this.mesh(new THREE.PlaneGeometry(1.5, 1.4), dark(), x, y, HOUSE_Z + 0.02);
    for (const [x, y, a] of [[-3.6, 1.8, 0.35], [3.6, 1.7, -0.3], [3.6, 2.1, 0.12]]) this.mesh(new THREE.BoxGeometry(2, 0.22, 0.06), this.std({ color: 0x6b4e33 }), x, y, HOUSE_Z + 0.08).rotation.z = a;
    // uma única janela acesa: é de lá que vem a flauta
    this.mesh(new THREE.PlaneGeometry(1.5, 1.4), new THREE.MeshBasicMaterial({ color: 0xffa040, fog: false }), 3.6, 4.7, HOUSE_Z + 0.02);
    const glow = glowSprite('rgba(255,150,50,1)');
    glow.scale.setScalar(4);
    glow.position.set(3.6, 4.7, HOUSE_Z + 0.3);
    this.scene.add(glow);
    const l = new THREE.PointLight(0xff9a40, 14, 16, 1.3);
    l.position.set(3.6, 4.4, HOUSE_Z + 2);
    this.scene.add(l);
    this.lights.push(l);
  }

  /** dentro do bondinho, subindo para o Pão de Açúcar com o mar lá embaixo */
  private buildRide() {
    this.reset(0xf0b98a, 70, 300);
    this.tilt = 0.05;
    this.tiltV = 0;
    this.scene.add(new THREE.HemisphereLight(0xffe0bc, 0x5a6a70, 1.6));
    const sun = new THREE.DirectionalLight(0xffa868, 2.2);
    sun.position.set(-30, 14, -20);
    this.scene.add(sun);
    this.sea(-48);
    this.hill(4, -52, -150, 38, 74);
    this.hill(-88, -52, -170, 44, 44);
    this.hill(95, -52, -190, 50, 56);
    this.hill(62, -52, -70, 26, 26);
    // a cidade na beira d'água
    for (let i = 0; i < 46; i++) {
      const h = 4 + ((i * 17) % 11);
      this.mesh(new THREE.BoxGeometry(4, h, 4), this.std({ color: i % 3 ? 0xe6ddd0 : 0xc9b8a4 }), -95 + ((i * 29) % 66), -48 + h / 2, -60 - ((i * 13) % 58));
    }
    this.cabin = this.buildCabin(this.scene);
    this.cable(4.2, 240);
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
