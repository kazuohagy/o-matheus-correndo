import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { cropTexture, hairTexture, loadImage, PHOTO_DUENDE, PHOTO_PERUANO, weaveTexture, type Crop } from './textures';

export type FormName = 'peruano' | 'duende';

/** regiões das fotos (em pixels da imagem original) */
const CROPS = {
  peruano: {
    face: { x: 477, y: 30, w: 540, h: 760 },
    eyes: [
      [0.33, 0.585],
      [0.67, 0.585],
    ],
    poncho: { x: 100, y: 1080, w: 280, h: 356 },
    hat: { x: 640, y: 110, w: 380, h: 190 },
  },
  duende: {
    face: { x: 707, y: 690, w: 470, h: 560 },
    eyes: [
      [0.36, 0.4],
      [0.64, 0.45],
    ],
    shirt: { x: 217, y: 1360, w: 950, h: 480 },
    pants: { x: 300, y: 2000, w: 700, h: 600 },
  },
} as const;

export interface Rig {
  group: THREE.Group;
  legL: THREE.Object3D;
  legR: THREE.Object3D;
  armL: THREE.Object3D;
  armR: THREE.Object3D;
  head: THREE.Object3D;
  eyes: THREE.Mesh[];
  eyeMat: THREE.MeshBasicMaterial;
  isGlb: boolean;
  anim?: GlbAnimator;
  /** comemorando depois de pegar alguém (o modelo animado pula) */
  celebrate?: boolean;
  form: FormName;
}

export interface CharacterAssets {
  photos: { peruano: HTMLImageElement; duende: HTMLImageElement };
  tex: Record<string, THREE.Texture>;
  glb: Partial<Record<FormName, { scene: THREE.Group; animations: THREE.AnimationClip[] }>>;
  jumpscareCanvas: HTMLCanvasElement;
  resultCanvas: HTMLCanvasElement;
}

export async function loadCharacterAssets(): Promise<CharacterAssets> {
  const [peruano, duende] = await Promise.all([loadImage(PHOTO_PERUANO), loadImage(PHOTO_DUENDE)]);
  const c = CROPS;
  const tex: Record<string, THREE.Texture> = {
    pFace: cropTexture(peruano, c.peruano.face, { oval: true, size: 512 }).texture,
    pPoncho: cropTexture(peruano, c.peruano.poncho, { size: 512 }).texture,
    pHat: cropTexture(peruano, c.peruano.hat, { size: 512 }).texture,
    dFace: cropTexture(duende, c.duende.face, { oval: true, size: 512 }).texture,
    dShirt: cropTexture(duende, c.duende.shirt, { size: 512 }).texture,
    dPants: cropTexture(duende, c.duende.pants, { size: 256 }).texture,
    weave: weaveTexture(5),
    weave2: weaveTexture(17),
    hair: hairTexture(),
  };
  tex.weave.repeat.set(2, 1);
  // recortes só do MatLouz (sem outras pessoas da foto)
  const jumpCrop: Crop = { x: 650, y: 650, w: 520, h: 600 };
  const jumpscareCanvas = cropTexture(duende, jumpCrop, { size: 1024 }).canvas;
  const resultCanvas = cropTexture(duende, { x: 0, y: 560, w: 1150, h: 2236 }, { size: 900 }).canvas;

  // modelos .glb gerados automaticamente (se existirem)
  const glb: CharacterAssets['glb'] = {};
  try {
    const res = await fetch('models/manifest.json', { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
      const manifest = (await res.json()) as { models?: Partial<Record<FormName, string>> };
      const loader = new GLTFLoader();
      // o .glb vem comprimido com meshopt (geometria) e texturas WebP
      loader.setMeshoptDecoder(MeshoptDecoder);
      for (const form of ['peruano', 'duende'] as FormName[]) {
        const url = manifest.models?.[form];
        if (!url) continue;
        try {
          const gltf = await loader.loadAsync(url);
          glb[form] = { scene: gltf.scene, animations: gltf.animations.map(stripRootMotion) };
        } catch (err) {
          console.warn('[MatLouz] falha ao carregar', url, '-> fallback com fotos', err);
        }
      }
    }
  } catch {
    /* sem manifest: fallback */
  }
  return { photos: { peruano, duende }, tex, glb, jumpscareCanvas, resultCanvas };
}

const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });

function limb(radiusTop: number, radiusBottom: number, length: number, mat: THREE.Material) {
  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 14), mat);
  mesh.position.y = -length / 2;
  pivot.add(mesh);
  return { pivot, mesh };
}

/** posição na calota esférica do rosto para (u, v) da foto */
function capPoint(u: number, v: number, r: number, phiStart: number, phiLen: number, thetaStart: number, thetaLen: number) {
  const phi = phiStart + u * phiLen;
  const theta = thetaStart + v * thetaLen;
  return new THREE.Vector3(-r * Math.cos(phi) * Math.sin(theta), r * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta));
}

function buildHead(faceTex: THREE.Texture, eyesUV: readonly (readonly number[])[], r: number) {
  const head = new THREE.Group();
  const hair = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18), std({ color: 0x2a1a10, roughness: 1 }));
  head.add(hair);
  const phiLen = Math.PI * 0.78;
  const phiStart = Math.PI / 2 - phiLen / 2;
  const thetaStart = Math.PI * 0.04;
  const thetaLen = Math.PI * 0.82;
  const face = new THREE.Mesh(
    new THREE.SphereGeometry(r * 1.03, 32, 24, phiStart, phiLen, thetaStart, thetaLen),
    std({ map: faceTex, transparent: true, alphaTest: 0.04, roughness: 0.7 }),
  );
  head.add(face);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff1a00, transparent: true, opacity: 0 });
  const eyes = eyesUV.map(([u, v]) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(r * 0.075, 10, 8), eyeMat);
    e.position.copy(capPoint(u, v, r * 1.06, phiStart, phiLen, thetaStart, thetaLen));
    head.add(e);
    return e;
  });
  head.scale.set(1, 1.18, 1);
  return { head, eyes, eyeMat };
}

function panFlute(scale = 1) {
  const g = new THREE.Group();
  const bamboo = std({ color: 0xc8a060, roughness: 0.6 });
  for (let i = 0; i < 8; i++) {
    const len = (0.34 - i * 0.025) * scale;
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.022 * scale, 0.022 * scale, len, 8), bamboo);
    tube.position.set((i - 3.5) * 0.047 * scale, -len / 2, 0);
    g.add(tube);
  }
  const band = new THREE.Mesh(
    new THREE.BoxGeometry(0.42 * scale, 0.05 * scale, 0.06 * scale),
    std({ color: 0x9b1b30, roughness: 0.9 }),
  );
  band.position.y = -0.07 * scale;
  g.add(band);
  return g;
}

function pompom(color: number, r: number) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), std({ color, roughness: 1 }));
}

export function buildPeruano(a: CharacterAssets): Rig {
  const t = a.tex;
  const group = new THREE.Group();
  const skin = std({ color: 0xc99272 });
  const pants = std({ color: 0x2b2420 });
  // pernas
  const legL = limb(0.17, 0.14, 0.85, pants);
  const legR = limb(0.17, 0.14, 0.85, pants);
  legL.pivot.position.set(-0.2, 0.88, 0);
  legR.pivot.position.set(0.2, 0.88, 0);
  group.add(legL.pivot, legR.pivot);
  // tronco
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 0.75, 18), std({ map: t.weave2 }));
  torso.position.y = 1.2;
  group.add(torso);
  // poncho (cone aberto com tecido listrado + painéis com a foto do poncho de lhamas)
  const poncho = new THREE.Mesh(
    new THREE.CylinderGeometry(0.33, 0.9, 0.95, 24, 1, true),
    std({ map: t.weave, side: THREE.DoubleSide }),
  );
  poncho.position.y = 1.18;
  group.add(poncho);
  for (const side of [0, Math.PI]) {
    const panel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.335, 0.905, 0.95, 16, 1, true, side - 0.65, 1.3),
      std({ map: t.pPoncho, side: THREE.DoubleSide }),
    );
    panel.position.y = 1.18;
    group.add(panel);
  }
  // franja
  const fringe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 0.92, 0.08, 24, 1, true),
    std({ color: 0x8b1a1a, side: THREE.DoubleSide }),
  );
  fringe.position.y = 0.68;
  group.add(fringe);
  // braços (saem por baixo do poncho)
  const armMat = std({ map: t.weave });
  const armL = limb(0.12, 0.1, 0.62, armMat);
  const armR = limb(0.12, 0.1, 0.62, armMat);
  armL.pivot.position.set(-0.45, 1.5, 0.05);
  armR.pivot.position.set(0.45, 1.5, 0.05);
  for (const arm of [armL, armR]) {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), skin);
    hand.position.y = -0.66;
    arm.pivot.add(hand);
  }
  group.add(armL.pivot, armR.pivot);
  // cabeça com a foto do rosto + chullo
  const { head, eyes, eyeMat } = buildHead(t.pFace, CROPS.peruano.eyes, 0.27);
  head.position.y = 1.83;
  const hatMat = std({ map: t.pHat });
  const hatCap = new THREE.Mesh(new THREE.SphereGeometry(0.29, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), hatMat);
  hatCap.position.y = 0.01;
  hatCap.rotation.y = Math.PI; // a parte da foto fica para trás; a frente já tem o gorro da foto
  head.add(hatCap);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.2, 16), hatMat);
  cone.position.y = 0.33;
  head.add(cone);
  const topPom = pompom(0xa3142a, 0.08);
  topPom.position.y = 0.45;
  head.add(topPom);
  for (const sx of [-1, 1]) {
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.15), hatMat);
    flap.position.set(sx * 0.27, -0.07, 0);
    head.add(flap);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6), std({ color: 0xe8dcc0 }));
    cord.position.set(sx * 0.27, -0.28, 0.02);
    head.add(cord);
    const pom = pompom(0xb3122a, 0.065);
    pom.position.set(sx * 0.27, -0.4, 0.02);
    head.add(pom);
  }
  // flauta de pã na boca (como na foto)
  const flute = panFlute(1);
  flute.position.set(0, -0.1, 0.33);
  flute.rotation.x = 0.15;
  head.add(flute);
  group.add(head);

  return {
    group,
    legL: legL.pivot,
    legR: legR.pivot,
    armL: armL.pivot,
    armR: armR.pivot,
    head,
    eyes,
    eyeMat,
    isGlb: false,
    form: 'peruano',
  };
}

export function buildDuende(a: CharacterAssets): Rig {
  const t = a.tex;
  const group = new THREE.Group();
  const green = std({ color: 0x3f9a45 });
  const darkGreen = std({ color: 0x1f5a2e });
  const pantsMat = std({ map: t.dPants, color: 0xbfd8bf });
  const skin = std({ color: 0xd49a7a });
  // pernas largas
  const legL = limb(0.22, 0.17, 0.85, pantsMat);
  const legR = limb(0.22, 0.17, 0.85, pantsMat);
  legL.pivot.position.set(-0.21, 0.88, 0);
  legR.pivot.position.set(0.21, 0.88, 0);
  group.add(legL.pivot, legR.pivot);
  // barriga/calça
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.56, 24, 16), darkGreen);
  belly.scale.set(1, 0.85, 0.95);
  belly.position.y = 0.98;
  group.add(belly);
  // tronco com a foto da camisa verde
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.53, 0.62, 20), green);
  torso.position.y = 1.36;
  group.add(torso);
  const shirtPanel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.425, 0.535, 0.62, 16, 1, true, -0.9, 1.8),
    std({ map: t.dShirt }),
  );
  shirtPanel.position.y = 1.36; // theta 0 = +z = frente
  group.add(shirtPanel);
  // suspensórios
  for (const sx of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.9, 0.04), darkGreen);
    strap.position.set(sx * 0.2, 1.3, 0.5);
    strap.rotation.x = -0.12;
    group.add(strap);
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.02, 10), std({ color: 0xe8e0d0 }));
    btn.rotation.x = Math.PI / 2;
    btn.position.set(sx * 0.2, 0.92, 0.56);
    group.add(btn);
  }
  // gola branca rendada
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.46, 0.06, 24), green);
  collar.position.y = 1.68;
  group.add(collar);
  const lace = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.025, 6, 32), std({ color: 0xf5f5f0 }));
  lace.rotation.x = Math.PI / 2;
  lace.position.y = 1.66;
  group.add(lace);
  // gravata borboleta
  const bow = new THREE.Group();
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.16, 4), darkGreen);
    wing.rotation.z = (sx * Math.PI) / 2;
    wing.position.x = sx * 0.08;
    bow.add(wing);
  }
  bow.add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), darkGreen));
  bow.position.set(0, 1.64, 0.36);
  group.add(bow);
  // braços (manga verde) — o direito faz joinha
  const armL = limb(0.13, 0.11, 0.62, green);
  const armR = limb(0.13, 0.11, 0.62, green);
  armL.pivot.position.set(-0.52, 1.6, 0);
  armR.pivot.position.set(0.52, 1.6, 0);
  for (const [i, arm] of [armL, armR].entries()) {
    const fist = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), skin);
    fist.position.y = -0.66;
    arm.pivot.add(fist);
    if (i === 1) {
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.08, 4, 8), skin);
      thumb.position.set(0, -0.66, 0.12);
      thumb.rotation.x = Math.PI / 2;
      arm.pivot.add(thumb);
    }
  }
  group.add(armL.pivot, armR.pivot);
  // cabeça com a foto do sorriso
  const { head, eyes, eyeMat } = buildHead(t.dFace, CROPS.duende.eyes, 0.27);
  head.position.y = 1.92;
  group.add(head);

  return {
    group,
    legL: legL.pivot,
    legR: legR.pivot,
    armL: armL.pivot,
    armR: armR.pivot,
    head,
    eyes,
    eyeMat,
    isGlb: false,
    form: 'duende',
  };
}

/**
 * Animações do Mixamo vêm com deslocamento do quadril (o personagem anda sozinho).
 * Como o jogo move o MatLouz, travamos o eixo horizontal que mais se desloca (e o outro horizontal),
 * mantendo só o sobe-e-desce do quadril.
 */
function stripRootMotion(clip: THREE.AnimationClip): THREE.AnimationClip {
  for (const track of clip.tracks) {
    if (!/hips\.position$/i.test(track.name)) continue;
    const v = track.values;
    const n = v.length / 3;
    if (n < 2) continue;
    const drift = [0, 1, 2].map((k) => Math.abs(v[(n - 1) * 3 + k] - v[k]));
    const mean = [0, 1, 2].map((k) => {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += Math.abs(v[i * 3 + k]);
      return sum / n;
    });
    const fwd = drift.indexOf(Math.max(...drift));
    // eixo vertical: o de maior valor médio entre os que sobraram
    const others = [0, 1, 2].filter((k) => k !== fwd);
    const up = mean[others[0]] >= mean[others[1]] ? others[0] : others[1];
    const side = others.find((k) => k !== up)!;
    for (const k of [fwd, side]) {
      const first = v[k];
      for (let i = 0; i < n; i++) v[i * 3 + k] = first;
    }
  }
  return clip;
}

type AnimState = 'idle' | 'walk' | 'run' | 'jump' | 'celebrate';

/** escolhe a animação do modelo riggado conforme o estado do MatLouz */
export class GlbAnimator {
  mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private state: AnimState | null = null;
  private current: THREE.AnimationAction | null = null;
  private wasChasing = false;
  private jumpLeft = 0;
  private parties = 0;

  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[]) {
    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of clips) this.actions.set(clip.name.toLowerCase(), this.mixer.clipAction(clip));
  }

  private get(...names: string[]) {
    for (const n of names) {
      const a = this.actions.get(n.toLowerCase());
      if (a) return a;
    }
    return this.actions.values().next().value ?? null;
  }

  private play(state: AnimState, action: THREE.AnimationAction | null, once = false) {
    if (!action) return;
    this.state = state;
    action.reset();
    action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    action.clampWhenFinished = once;
    action.enabled = true;
    action.setEffectiveWeight(1);
    if (this.current && this.current !== action) action.crossFadeFrom(this.current, 0.25, false);
    action.play();
    this.current = action;
  }

  update(dt: number, speed: number, chasing: boolean, celebrate: boolean) {
    const jumpAction = this.get('Jump');
    let want: AnimState;
    if (celebrate) want = 'celebrate';
    else if (chasing && !this.wasChasing && jumpAction) {
      // começou a perseguição: pulo e arranque
      want = 'jump';
      this.jumpLeft = Math.min(jumpAction.getClip().duration, 1.4);
    } else if (this.jumpLeft > 0 && chasing) want = 'jump';
    else if (speed < 0.3) want = 'idle';
    else if (chasing || speed > 3.6) want = 'run';
    else want = 'walk';
    this.wasChasing = chasing;
    this.jumpLeft = Math.max(0, this.jumpLeft - dt);

    if (want !== this.state) {
      if (want === 'jump') this.play('jump', jumpAction, true);
      else if (want === 'celebrate') this.play('celebrate', this.parties++ % 2 ? this.get('Clap', 'Capoeira', 'Jump') : this.get('Capoeira', 'Jump'));
      else if (want === 'run') this.play('run', this.get('Run'));
      else if (want === 'walk') this.play('walk', this.get('SlowRun', 'Run'));
      else this.play('idle', this.get('StartWalking', 'SlowRun'));
    }
    const a = this.current;
    if (a) {
      // ritmo das pernas acompanha a velocidade real
      if (this.state === 'run') a.timeScale = THREE.MathUtils.clamp(speed / 5, 0.75, 1.5);
      else if (this.state === 'walk') a.timeScale = THREE.MathUtils.clamp(speed / 2.6, 0.55, 1.4);
      else if (this.state === 'idle') {
        // pose de pé: primeiros quadros do "Start Walking"
        a.time = 0;
        a.timeScale = 0;
      } else a.timeScale = 1;
    }
    this.mixer.update(dt);
  }
}

function buildFromGlb(src: { scene: THREE.Group; animations: THREE.AnimationClip[] }, form: FormName): Rig {
  const group = new THREE.Group();
  const model = cloneSkinned(src.scene) as THREE.Group;
  model.updateMatrixWorld(true);
  // normaliza para ~2m de altura, pés no chão
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const s = 2.05 / Math.max(size.y, 0.001);
  model.scale.multiplyScalar(s);
  model.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(model);
  const center = box2.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(center.x, box2.min.y, center.z));
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    // texturas nítidas mesmo vistas de lado
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const std = mat as THREE.MeshStandardMaterial;
      for (const t of [std.map, std.normalMap]) if (t) t.anisotropy = 8;
    }
  });
  const pivot = new THREE.Group();
  pivot.add(model);
  group.add(pivot);
  // olhos vermelhos ficam só no modelo com foto; aqui o brilho vem da luz que segue o MatLouz
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff1a00, transparent: true, opacity: 0, visible: false });
  const dummy = () => new THREE.Object3D();
  const anim = src.animations.length ? new GlbAnimator(model, src.animations) : undefined;
  return { group, legL: dummy(), legR: dummy(), armL: dummy(), armR: dummy(), head: pivot, eyes: [], eyeMat, isGlb: true, anim, form };
}

export function buildRig(a: CharacterAssets, form: FormName): Rig {
  const g = a.glb[form];
  if (g) return buildFromGlb(g, form);
  return form === 'peruano' ? buildPeruano(a) : buildDuende(a);
}

/** o MatLouz completo: duas formas, troca na fúria */
export class MatLouzAvatar {
  root = new THREE.Group();
  rigs: Record<FormName, Rig>;
  form: FormName = 'peruano';
  private phase = 0;
  private morph = 0;

  constructor(assets: CharacterAssets) {
    this.rigs = { peruano: buildRig(assets, 'peruano'), duende: buildRig(assets, 'duende') };
    this.root.add(this.rigs.peruano.group, this.rigs.duende.group);
    this.rigs.duende.group.visible = false;
  }

  setForm(f: FormName) {
    if (f === this.form) return;
    this.form = f;
    this.morph = 0.6;
  }

  update(dt: number, speed: number, chasing: boolean, fury: number, time: number) {
    this.phase += dt * (2 + speed * 2.1);
    // efeito de "glitch" ao trocar de forma
    if (this.morph > 0) {
      this.morph -= dt;
      const flick = Math.sin(time * 70) > 0;
      this.rigs.peruano.group.visible = this.form === 'peruano' ? flick || this.morph <= 0 : !flick && this.morph > 0;
      this.rigs.duende.group.visible = this.form === 'duende' ? flick || this.morph <= 0 : !flick && this.morph > 0;
    } else {
      this.rigs.peruano.group.visible = this.form === 'peruano';
      this.rigs.duende.group.visible = this.form === 'duende';
    }
    for (const rig of [this.rigs.peruano, this.rigs.duende]) {
      if (!rig.group.visible && this.morph <= 0) continue;
      animateRig(rig, dt, speed, chasing, fury, this.phase, time);
    }
  }
}

export function animateRig(rig: Rig, dt: number, speed: number, chasing: boolean, fury: number, phase: number, time: number) {
  const amp = Math.min(1, speed / 3.5);
  const s = Math.sin(phase);
  rig.eyeMat.opacity = Math.min(1, (chasing ? 0.6 : 0.15) + fury * 0.08) * (0.75 + 0.25 * Math.sin(time * 9));
  if (rig.isGlb) {
    if (rig.anim) rig.anim.update(dt, speed, chasing, !!rig.celebrate);
    else {
      // .glb sem animação: balanço simples
      rig.head.position.y = Math.abs(s) * 0.12 * amp;
      rig.head.rotation.z = s * 0.08 * amp;
    }
    return;
  }
  rig.legL.rotation.x = s * 0.7 * amp;
  rig.legR.rotation.x = -s * 0.7 * amp;
  rig.group.position.y = Math.abs(Math.cos(phase)) * 0.07 * amp;
  rig.group.rotation.x = chasing ? 0.18 : 0.04;
  if (rig.form === 'peruano' && !chasing) {
    // segurando a flauta de pã enquanto patrulha
    rig.armL.rotation.set(-1.55, 0, -0.55);
    rig.armR.rotation.set(-1.55, 0, 0.55);
  } else {
    rig.armL.rotation.set(-s * 1.1 * amp - (chasing ? 0.5 : 0), 0, -0.15);
    rig.armR.rotation.set(s * 1.1 * amp - (chasing ? 0.5 : 0), 0, 0.15);
  }
  // tremedeira de cabeça na fúria
  const jitter = fury > 3 ? (Math.random() - 0.5) * 0.05 * (fury - 3) : 0;
  rig.head.rotation.set(jitter, Math.sin(time * 0.7) * 0.25 * (chasing ? 0.2 : 1) + jitter, jitter);
}
