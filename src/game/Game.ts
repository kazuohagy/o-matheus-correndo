import * as THREE from 'three';
import { AudioEngine } from './audio';
import { PlayerAvatar } from './avatars';
import { buildRig, MatLouzAvatar, animateRig, type CharacterAssets, type Rig } from './character';
import { generateMaze, MazeWorld, mulberry32, TILE, WALL_H, type Tile } from './maze';
import { placeClues, type Clue } from './clues';
import { Flashback, FLASH_MAX, type FlashHud } from './flashback';
import { introCaption, playIntro } from './intro';
import { DIARY, DOOR_OPENED_COOP, DUO_PIECES, INTRO_LINES, INTRO_SECS, OBJECTIVE, PIECES, RAGE, RITUAL_DONE, RITUAL_DONE_COOP, WAITING_MEMORY, WHISPERS } from './story';
import type { Difficulty, GameResultMsg, LobbyPlayer, Net, NetMsg, PoseMsg, Snapshot } from './net';
import { glowSprite } from './textures';
import { buildEnvironment, type BuiltEnvironment, type EnvAssets, type Quality } from './environment';
import { PostFX } from './postfx';
import { KiBeam, SaiyanAura } from './powers';

export type Mode = 'solo' | 'host' | 'client';
export type Status = 0 | 1 | 2; // vivo, caído, escapou

export interface GameConfig {
  mode: Mode;
  seed: number;
  difficulty: Difficulty;
  bots: number;
  localId: string;
  localName: string;
  players: LobbyPlayer[];
  net?: Net;
  /** modo invencível: o MatLouz não consegue pegar o jogador local */
  invincible?: boolean;
  /** mostra a cena de abertura */
  intro?: boolean;
  /** celular: controles de toque no lugar de teclado e mouse */
  touch?: boolean;
  /** qualidade gráfica: alto (sombras, GTAO, MSAA) ou baixo */
  quality?: Quality;
}

export interface HudPlayer {
  id: string;
  name: string;
  color: string;
  status: Status;
  isBot: boolean;
  isLocal: boolean;
  /** por que o jogador está parado, se for o caso */
  away: 'sem sinal' | 'entrando...' | null;
}

export interface HudState {
  symbols: number;
  stamina: number;
  exhausted: boolean;
  fury: number;
  alert: number; // 0..1 intensidade do alerta "Ó O MATHEUS CORRENDO!"
  danger: number;
  players: HudPlayer[];
  prompt: string | null;
  progress: number;
  spectating: string | null;
  elapsed: number;
  doorOpen: boolean;
  /** co-op: quantos já estão na porta, com o ritual completo */
  gather: { here: number; total: number } | null;
  flashlight: boolean;
  message: string | null;
  /** página do diário recém-encontrada (1 a 6), enquanto está na tela */
  diaryPage: number | null;
  /** legenda da cena de abertura, enquanto ela passa */
  intro: string | null;
  /** lembrança jogável em andamento */
  flash: FlashHud | null;
  /** bilhete ou foto sendo visto de perto */
  clue: { kind: Clue['kind']; text: string; image?: string } | null;
  paused: boolean;
  invincible: boolean;
  /** poderes (só no modo invencível) */
  power: HudPower | null;
}

export interface HudPower {
  ssj: boolean;
  transforming: boolean;
  charging: boolean;
  charge: number;
  firing: boolean;
  /** 0 = pronto, 1 = acabou de usar */
  cooldown: number;
}

export interface GameCallbacks {
  onHud: (h: HudState) => void;
  onJumpscare: () => void;
  onEnd: (r: GameResultMsg) => void;
  onLockChange: (locked: boolean) => void;
}

interface Actor {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  isLocal: boolean;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  // alvo de interpolação (rede)
  tx: number;
  tz: number;
  tyaw: number;
  flash: boolean;
  running: boolean;
  interact: boolean;
  status: Status;
  revive: number;
  speed: number;
  avatar?: PlayerAvatar;
  bot?: BotBrain;
  stamina: number;
  invincible: boolean;
  /** segundos desde a última mensagem dele (no host) */
  silence: number;
  absent: boolean;
  idle: boolean;
  /** poderes: super saiyajin, carga do kamehameha (0..1) e força do disparo (0..1) */
  ssj: boolean;
  kiCharge: number;
  kiFire: number;
  kiFx?: { beam: KiBeam; aura: SaiyanAura };
}

interface BotBrain {
  path: Tile[];
  repath: number;
  mode: 'explore' | 'flee' | 'exit' | 'revive';
  goal: Tile | null;
  stuck: number;
  lastX: number;
  lastZ: number;
}

interface Symbol3D {
  id: number;
  tile: Tile;
  x: number;
  z: number;
  group: THREE.Group;
  collected: boolean;
  /** peça em dupla: progresso (0..1) e quantos estão segurando E */
  hold: number;
  helpers: number;
}

type MatState = 'idle' | 'patrol' | 'investigate' | 'chase' | 'search' | 'celebrate';

const PLAYER_R = 0.35;
const KI_COOLDOWN = 5;
const KI_COOLDOWN_SSJ = 2.5;
const SSJ_TRANSFORM = 1.8;
const EYE = 1.62;
const WALK = 3.2;
const RUN = 5.6;
const BOT_NAMES = ['Quíron', 'Paçoca', 'Tainá', 'Bidu', 'Jurema'];
/** segundos que a página do diário fica na tela */
const DIARY_SECS = 11;
/** co-op: distância para puxar uma peça e para contar como reunido na porta */
const HOLD_R = 2.4;
const HOLD_SECS = 2.5;
const DOOR_R = 6;
/** sem mensagens por este tempo, o jogador conta como ausente (fechou a aba, caiu a internet) */
const ABSENT_SECS = 5;

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(75, 1, 0.05, 90);
  private world: MazeWorld;
  private audio = new AudioEngine();
  private cfg: GameConfig;
  private cb: GameCallbacks;
  private assets: CharacterAssets;
  private rnd: () => number;

  private actors = new Map<string, Actor>();
  private local!: Actor;
  private symbols: Symbol3D[] = [];
  private mat: MatLouzAvatar;
  private matS = {
    x: 0,
    z: 0,
    yaw: 0,
    tx: 0,
    tz: 0,
    tyaw: 0,
    state: 'idle' as MatState,
    timer: 0,
    targetId: '' as string,
    path: [] as Tile[],
    repath: 0,
    lastKnown: { x: 0, z: 0 },
    lostT: 0,
    speed: 0,
    chasing: false,
    form: 0,
    stepAcc: 0,
    celebrate: false,
    /** tempo restante atordoado/arremessado pelo kamehameha */
    hitT: 0,
  };
  // poderes do jogador local
  private pw = {
    charging: false,
    charge: 0,
    fireT: 0,
    fireDur: 0,
    firePower: 0,
    cooldown: 0,
    ssj: false,
    transformT: -1,
    hitMsg: false,
    flash: 0,
    kiGlow: 0,
    ssjFade: 0,
  };
  private localBeam = new KiBeam(undefined, { firstPerson: true });
  private kiLights: THREE.PointLight[] = [];
  private auraLight: THREE.PointLight;
  private fovKick = 0;
  private flashlight: THREE.SpotLight;
  private spotPool: THREE.SpotLight[] = [];
  private doorLight: THREE.PointLight;
  private matGlow: THREE.PointLight;
  private doorPanel!: THREE.Mesh;
  private doorLamps: THREE.Mesh[] = [];
  private exitGlow!: THREE.Mesh;
  private fog: THREE.FogExp2;
  private jumpRig: Rig;
  private jumpHead: THREE.Object3D | null = null;

  private keys = new Set<string>();
  private locked = false;
  private running = true;
  private paused = false;
  private raf = 0;
  private last = performance.now();
  private time = 0;
  private elapsed = 0;
  private stepAcc = 0;
  private bob = 0;
  private exhausted = false;
  private shake = 0;
  private alert = 0;
  private hudT = 0;
  private netT = 0;
  private message: { text: string; t: number } | null = null;
  private diaryT = 0;
  /** cena de abertura: segundos decorridos, ou -1 quando não está passando */
  private introT = -1;
  private introLine = -1;
  private introTurned = false;
  /** boneco do jogador local, que só aparece na abertura */
  private selfAvatar: PlayerAvatar | null = null;
  private clues: Clue[] = [];
  private reading: Clue | null = null;
  private whisperT = 20;
  /** lembrança jogável: toca uma vez, na primeira peça */
  private flash: Flashback | null = null;
  private flashSeen = false;
  /** host: a partida espera todos terminarem a lembrança */
  private memoryHold = false;
  private memoryDone = new Set<string>();
  /** peças já anunciadas na tela */
  private announced = new Set<number>();
  private jumpT = -1;
  private ended = false;
  private finished = false;
  private endSent: GameResultMsg | null = null;
  private spectateIdx = 0;
  private prevChasing = false;
  private prevCollected = 0;
  private prevDoor = false;
  private prevLocalStatus: Status = 0;
  private interactHeld = false;
  private unsub: (() => void) | null = null;
  private container: HTMLElement;
  private grace: number;
  private ticker: Worker | null = null;
  private lastTick = performance.now();
  private env: EnvAssets;
  private quality: Quality;
  private post: PostFX;
  private built!: BuiltEnvironment;
  private candleLights: THREE.PointLight[] = [];
  private candleT = 0;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();

  constructor(container: HTMLElement, assets: CharacterAssets, env: EnvAssets, cfg: GameConfig, cb: GameCallbacks) {
    this.container = container;
    this.env = env;
    this.quality = cfg.quality ?? 'alto';
    const high = this.quality === 'alto';
    this.cfg = cfg;
    this.cb = cb;
    this.assets = assets;
    this.rnd = mulberry32(cfg.seed ^ 0x9e3779b9);
    this.world = new MazeWorld(generateMaze(cfg.seed));
    this.grace = cfg.difficulty === 'pesadelo' ? 4 : 7;
    if (cfg.intro) {
      this.introT = 0;
      // no co-op cada um pode pular a sua abertura; o MatLouz espera a duração inteira
      if (cfg.mode !== 'solo') this.grace += INTRO_SECS;
    }

    // o antialias fica no render target do pós-processamento (MSAA)
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(high ? Math.min(window.devicePixelRatio, 1.25) : 1);
    this.renderer.shadowMap.enabled = high;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';

    const fogColor = new THREE.Color(0x07080c);
    this.fog = new THREE.FogExp2(fogColor.getHex(), cfg.difficulty === 'pesadelo' ? 0.085 : 0.07);
    this.scene.fog = this.fog;
    this.scene.background = fogColor.clone();
    this.scene.add(new THREE.HemisphereLight(0x5a5060, 0x140f0c, 0.32));
    this.scene.add(this.camera);

    // lanterna do jogador
    this.flashlight = new THREE.SpotLight(0xfff0d0, 14, 32, 0.6, 0.45, 1);
    this.flashlight.position.set(0.18, -0.15, 0.1);
    this.camera.add(this.flashlight);
    this.camera.add(this.flashlight.target);
    this.flashlight.target.position.set(0, -0.1, -5);
    if (high) {
      // sombras da lanterna: a silhueta do MatLouz e das coisas nas paredes
      this.flashlight.castShadow = true;
      this.flashlight.shadow.mapSize.set(2048, 2048);
      this.flashlight.shadow.camera.near = 0.2;
      this.flashlight.shadow.camera.far = 30;
      this.flashlight.shadow.bias = -0.0004;
      this.flashlight.shadow.normalBias = 0.03;
      this.flashlight.shadow.radius = 2;
    }
    // luz real das velas mais próximas (pool fixo)
    for (let i = 0; i < (high ? 4 : 2); i++) {
      const l = new THREE.PointLight(0xff9a40, 0, 7, 2);
      this.candleLights.push(l);
      this.scene.add(l);
    }    // lanternas dos outros (pool fixo para não recompilar shaders)
    for (let i = 0; i < 5; i++) {
      const s = new THREE.SpotLight(0xfff0d0, 0, 22, 0.5, 0.5, 1);
      this.spotPool.push(s);
      this.scene.add(s);
      this.scene.add(s.target);
    }
    this.doorLight = new THREE.PointLight(0xff3020, 3, 12, 1.5);
    this.scene.add(this.doorLight);
    this.matGlow = new THREE.PointLight(0xff2010, 0, 6, 1.5);
    this.scene.add(this.matGlow);
    // luzes do kamehameha (bola e impacto) e da aura: criadas desligadas para não recompilar shaders
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0x5aa8ff, 0, 14, 1.4);
      this.kiLights.push(l);
      this.scene.add(l);
    }
    this.auraLight = new THREE.PointLight(0xffc840, 0, 8, 1.5);
    this.scene.add(this.auraLight);
    this.scene.add(this.localBeam.root);

    this.buildLevel();
    this.mat = new MatLouzAvatar(assets);
    this.scene.add(this.mat.root);
    this.mat.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = high;
    });
    const ms = this.world.center(this.world.data.matSpawn);
    Object.assign(this.matS, { x: ms.x, z: ms.z, tx: ms.x, tz: ms.z });
    this.matGlow.position.set(ms.x, 1.8, ms.z);

    // modelo do jumpscare preso na câmera
    this.jumpRig = buildRig(assets, 'duende');
    this.jumpRig.group.traverse((o) => {
      if (/head$/i.test(o.name)) this.jumpHead = o;
    });
    this.jumpRig.group.visible = false;
    this.camera.add(this.jumpRig.group);

    this.spawnActors();
    for (const a of this.actors.values())
      a.avatar?.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o !== a.avatar!.beam) o.castShadow = high;
      });

    const w0 = container.clientWidth || window.innerWidth;
    const h0 = container.clientHeight || window.innerHeight;
    this.post = new PostFX(this.renderer, this.scene, this.camera, this.quality, w0, h0);

    if (cfg.net) this.unsub = cfg.net.on((from, msg) => this.onNet(from, msg));

    this.onResize();
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mousemove', this.onMouse);
    document.addEventListener('pointerlockchange', this.onLock);
    this.renderer.domElement.addEventListener('click', this.requestLock);
    this.audio.init();
    this.audio.loadCustom();
    if (cfg.intro) {
      this.selfAvatar = new PlayerAvatar(cfg.localName, this.local.color, false);
      this.scene.add(this.selfAvatar.root);
    } else this.showMessage(OBJECTIVE, 6);
    this.paused = cfg.mode === 'solo';
    if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = this; // gancho para testes
    this.raf = requestAnimationFrame(this.loop);
    this.startBackgroundTicker();
  }

  /**
   * O navegador congela o requestAnimationFrame em abas ocultas ou em segundo plano. No multiplayer, isso
   * travaria a partida de todos se o host trocasse de aba; um Worker mantém a simulação viva.
   */
  private startBackgroundTicker() {
    if (!this.cfg.net || typeof Worker === 'undefined') return;
    try {
      const src = 'setInterval(() => postMessage(0), 50);';
      this.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      this.ticker.onmessage = () => {
        const now = performance.now();
        // só entra em ação quando o requestAnimationFrame parou (aba oculta/minimizada)
        if (!this.running || now - this.lastTick < 150) return;
        const dt = Math.min(0.1, (now - this.lastTick) / 1000);
        this.lastTick = now;
        this.last = now;
        this.time += dt;
        this.step(dt);
      };
    } catch {
      this.ticker = null;
    }
  }

  // ---------------------------------------------------------------- cenário
  private buildLevel() {
    const d = this.world.data;
    // cenário realista: materiais PBR, vigas, rodapés, batentes, objetos, teias, mantas, poças e velas
    this.built = buildEnvironment(this.scene, this.world, this.env, this.rnd, this.quality, [
      ...d.symbols,
      d.door.inner,
      d.spawn,
    ]);
    this.world.props = this.built.props;

    // símbolos peruanos
    this.world.data.symbols.forEach((tile, id) => {
      const c = this.world.center(tile);
      const group = this.makeSymbol(id % 3);
      if (this.isDuo(id)) {
        // dois anéis vermelhos: precisa de duas pessoas
        for (const y of [0.78, 1.55]) {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.42, 0.025, 8, 32),
            new THREE.MeshStandardMaterial({ color: 0xff3a20, emissive: 0xff2a10, emissiveIntensity: 2 }),
          );
          ring.rotation.x = Math.PI / 2;
          ring.position.y = y;
          group.add(ring);
        }
      }
      group.position.set(c.x, 0, c.z);
      this.scene.add(group);
      this.symbols.push({ id, tile, x: c.x, z: c.z, group, collected: false, hold: 0, helpers: 0 });
    });

    // bilhetes e fotos nas paredes
    this.clues = placeClues(this.scene, this.world, { peruano: this.assets.photos.peruano, duende: this.assets.resultCanvas }, this.cfg.seed, this.isCoop());

    // porta de saída
    const { tile, inner, dir } = this.world.data.door;
    const dc = this.world.center(tile);
    const ic = this.world.center(inner);
    const bx = (dc.x + ic.x) / 2;
    const bz = (dc.z + ic.z) / 2;
    const rotY = dir[0] !== 0 ? Math.PI / 2 : 0;
    const frameMat = new THREE.MeshStandardMaterial({ map: this.env.tex.wood.diff, normalMap: this.env.tex.wood.nor, color: 0x6b4a34, roughness: 0.8 });
    const frame = new THREE.Group();
    const postGeo = new THREE.BoxGeometry(0.3, WALL_H, 0.5);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(sx * (TILE / 2 - 0.15), WALL_H / 2, 0);
      frame.add(post);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(TILE, 0.3, 0.5), frameMat);
    lintel.position.y = WALL_H - 0.15;
    frame.add(lintel);
    this.doorPanel = new THREE.Mesh(
      new THREE.BoxGeometry(TILE - 0.3, WALL_H - 0.3, 0.2),
      new THREE.MeshStandardMaterial({
        map: this.env.tex.wood.diff,
        normalMap: this.env.tex.wood.nor,
        color: 0x9a6a4a,
        roughness: 0.75,
        emissive: 0x220000,
      }),
    );
    this.doorPanel.position.y = (WALL_H - 0.3) / 2;
    frame.add(this.doorPanel);
    for (let i = 0; i < 6; i++) {
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0x330000 }),
      );
      lamp.position.set((i - 2.5) * 0.35, WALL_H - 0.55, -0.15 * (dir[0] + dir[1] >= 0 ? 1 : -1));
      frame.add(lamp);
      this.doorLamps.push(lamp);
    }
    frame.position.set(bx, 0, bz);
    frame.rotation.y = rotY;
    this.scene.add(frame);
    this.exitGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE, WALL_H),
      new THREE.MeshBasicMaterial({ color: 0xfff6dd, fog: false, transparent: true, opacity: 0 }),
    );
    this.exitGlow.position.set(dc.x + dir[0] * 1.2, WALL_H / 2, dc.z + dir[1] * 1.2);
    this.exitGlow.rotation.y = rotY;
    this.scene.add(this.exitGlow);
    this.doorLight.position.set(ic.x, 2.4, ic.z);
  }

  private makeSymbol(kind: number) {
    const g = new THREE.Group();
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc94a, emissive: 0xc98a10, emissiveIntensity: 1.4, metalness: 0.6, roughness: 0.3 });
    const turq = new THREE.MeshStandardMaterial({ color: 0x3fe0d0, emissive: 0x1aa59a, emissiveIntensity: 1.2, roughness: 0.4 });
    const item = new THREE.Group();
    if (kind === 0) {
      // relíquia de lhama
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.18), gold);
      const neck = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.32, 0.1), gold);
      neck.position.set(0.17, 0.22, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.09), gold);
      head.position.set(0.22, 0.4, 0);
      item.add(body, neck, head);
      for (const [lx, lz] of [[-0.15, -0.06], [-0.15, 0.06], [0.15, -0.06], [0.15, 0.06]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.05), gold);
        leg.position.set(lx, -0.18, lz);
        item.add(leg);
      }
      const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.2), turq);
      blanket.position.y = 0.12;
      item.add(blanket);
    } else if (kind === 1) {
      // flauta de pã mística
      for (let i = 0; i < 7; i++) {
        const len = 0.5 - i * 0.05;
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, len, 8), gold);
        tube.position.set((i - 3) * 0.065, 0.25 - len / 2, 0);
        item.add(tube);
      }
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.08), turq);
      band.position.y = 0.12;
      item.add(band);
    } else {
      // totem andino
      for (let i = 0; i < 3; i++) {
        const block = new THREE.Mesh(new THREE.BoxGeometry(0.26 - i * 0.03, 0.2, 0.22), i % 2 ? turq : gold);
        block.position.y = -0.2 + i * 0.21;
        item.add(block);
        const eyeMat = new THREE.MeshBasicMaterial({ color: 0x220000 });
        for (const ex of [-0.05, 0.05]) {
          const e = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.01), eyeMat);
          e.position.set(ex, -0.17 + i * 0.21, 0.115);
          item.add(e);
        }
      }
      const sun = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.025, 6, 16), gold);
      sun.position.y = 0.32;
      item.add(sun);
    }
    item.position.y = 1.1;
    item.name = 'item';
    g.add(item);
    const glow = glowSprite('rgba(255,200,80,1)');
    glow.scale.setScalar(2.2);
    glow.position.y = 1.1;
    g.add(glow);
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.38, 0.7, 8),
      new THREE.MeshStandardMaterial({ color: 0x4a3a30, roughness: 1 }),
    );
    pedestal.position.y = 0.35;
    g.add(pedestal);
    return g;
  }

  // ---------------------------------------------------------------- atores
  private spawnActors() {
    const sp = this.world.center(this.world.data.spawn);
    const offsets = [
      [0, 0], [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6], [1.6, 1.6], [-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6],
    ];
    const list: { id: string; name: string; color: string; isBot: boolean }[] = this.cfg.players.map((p) => ({ ...p, isBot: false }));
    if (this.cfg.mode === 'solo') {
      for (let i = 0; i < this.cfg.bots; i++)
        list.push({ id: `bot${i}`, name: BOT_NAMES[i % BOT_NAMES.length], color: ['#06d6a0', '#4cc9f0', '#f72585', '#b5179e', '#f8961e'][i % 5], isBot: true });
    }
    let poolIdx = 0;
    list.forEach((p, i) => {
      const [ox, oz] = offsets[i % offsets.length];
      const isLocal = p.id === this.cfg.localId;
      const a: Actor = {
        ...p,
        isLocal,
        x: sp.x + ox,
        z: sp.z + oz,
        yaw: 0,
        pitch: 0,
        tx: sp.x + ox,
        tz: sp.z + oz,
        tyaw: 0,
        flash: true,
        running: false,
        interact: false,
        status: 0,
        revive: 0,
        speed: 0,
        stamina: 1,
        invincible: isLocal && !!this.cfg.invincible,
        silence: 0,
        absent: false,
        idle: false,
        ssj: false,
        kiCharge: 0,
        kiFire: 0,
      };
      // olha para o corredor mais aberto
      a.yaw = this.bestYaw(this.world.data.spawn);
      a.tyaw = a.yaw;
      if (!isLocal) {
        a.avatar = new PlayerAvatar(p.name, p.color, p.isBot);
        if (poolIdx < this.spotPool.length) a.avatar.attachLight(this.spotPool[poolIdx++]);
        this.scene.add(a.avatar.root);
      }
      if (p.isBot) a.bot = { path: [], repath: 0, mode: 'explore', goal: null, stuck: 0, lastX: a.x, lastZ: a.z };
      this.actors.set(p.id, a);
      if (isLocal) this.local = a;
    });
  }

  private bestYaw(t: Tile) {
    let best = 0;
    let bestLen = -1;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let len = 0;
      while (!this.world.solidTile(t[0] + dx * (len + 1), t[1] + dz * (len + 1)) && len < 20) len++;
      if (len > bestLen) {
        bestLen = len;
        best = Math.atan2(-dx, -dz);
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- entrada
  /** ainda não assumiu o controle do boneco */
  private isIdle() {
    return this.introT >= 0 || !!this.flash || (!this.locked && this.local.status === 0);
  }

  // ---------------------------------------------------------------- toque (celular)
  /** controle: x para a direita, y para baixo, de -1 a 1; no limite, corre */
  touchMove(x: number, y: number) {
    const set = (code: string, on: boolean) => (on ? this.keys.add(code) : this.keys.delete(code));
    set('KeyW', y < -0.35);
    set('KeyS', y > 0.35);
    set('KeyA', x < -0.35);
    set('KeyD', x > 0.35);
    set('ShiftLeft', Math.hypot(x, y) > 0.95);
  }

  touchLook(dx: number, dy: number) {
    // o dedo anda menos que o mouse: mais sensível
    this.turn(dx * 2.4, dy * 2.4);
  }

  touchKey(code: string, down: boolean) {
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  }

  private requestLock = () => {
    this.audio.init();
    if (this.ended) return;
    if (this.local.status !== 0) {
      this.spectateIdx++;
      return;
    }
    if (this.cfg.touch) {
      // no celular não existe trava de mouse: começar a jogar é só tocar
      this.setLocked(true);
      return;
    }
    const el = this.renderer.domElement as HTMLCanvasElement & { requestPointerLock(o?: unknown): Promise<void> | void };
    try {
      const r = el.requestPointerLock({ unadjustedMovement: true });
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => el.requestPointerLock());
    } catch {
      el.requestPointerLock();
    }
  };

  lock() {
    this.requestLock();
  }

  private onLock = () => {
    if (!this.cfg.touch) this.setLocked(document.pointerLockElement === this.renderer.domElement);
  };

  private setLocked(locked: boolean) {
    this.locked = locked;
    this.paused = this.cfg.mode === 'solo' && !this.locked && !this.ended && this.local.status === 0;
    this.cb.onLockChange(this.locked);
  }

  private onMouse = (e: MouseEvent) => {
    if (this.locked && !this.cfg.touch) this.turn(e.movementX, e.movementY);
  };

  private turn(dx: number, dy: number) {
    if (this.flash) {
      this.flash.look(dx, dy);
      return;
    }
    if (!this.locked || this.local.status !== 0 || this.jumpT >= 0) return;
    this.local.yaw -= dx * 0.0022;
    this.local.pitch = Math.max(-1.35, Math.min(1.35, this.local.pitch - dy * 0.0022));
  }

  private onKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.code);
    if (this.introT >= 0) {
      if (e.code === 'Space' && !this.paused) this.endIntro();
      return;
    }
    if (this.flash) {
      if (e.code === 'Space' && !this.paused) this.flash.skip();
      if (e.code === 'KeyE' && !e.repeat) this.flash.press();
      if (e.code === 'KeyM' && !e.repeat) this.audio.setMuted(!this.audio.muted);
      return;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      this.local.flash = !this.local.flash;
      this.audio.footstep(false);
    }
    if (e.code === 'KeyE' && !e.repeat) this.tryInteract();
    if (e.code === 'Space' && this.local.status !== 0) this.spectateIdx++;
    if (e.code === 'KeyM' && !e.repeat) this.audio.setMuted(!this.audio.muted);
    if (e.code === 'KeyQ' && !e.repeat) this.startCharge();
    if (e.code === 'KeyT' && !e.repeat) this.toggleSaiyan();
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === 'KeyQ') this.releaseCharge();
  };

  // ---------------------------------------------------------------- poderes (modo invencível)
  private canUsePowers() {
    return this.local.invincible && this.local.status === 0 && !this.paused && !this.ended && this.jumpT < 0;
  }

  private startCharge() {
    const p = this.pw;
    if (!this.canUsePowers()) return;
    if (p.charging || p.fireT > 0 || p.transformT >= 0) return;
    if (p.cooldown > 0) {
      this.showMessage(`Kamehameha recarregando... ${p.cooldown.toFixed(1)}s`, 1.2);
      return;
    }
    p.charging = true;
    p.charge = 0;
    this.audio.kiChargeStart();
    if (!this.audio.playCustom('kamehameha-carga')) this.audio.speak('Kaaaa... meeee... haaaa... meeee...', { force: true, rate: 0.75, pitch: 1.3 });
  }

  private releaseCharge() {
    const p = this.pw;
    if (!p.charging) return;
    p.charging = false;
    this.audio.kiChargeStop();
    const power = Math.max(0.3, p.charge);
    p.firePower = power;
    p.fireDur = p.fireT = 1.1 + power * 1.3;
    p.hitMsg = false;
    p.flash = 0.25 + power * 0.25;
    this.shake = Math.max(this.shake, 0.35 + power * 0.4);
    this.fovKick = 1;
    this.audio.kiFire(p.fireDur, 0.6 + power * 0.4);
    if (!this.audio.playCustom('kamehameha')) {
      if (this.audio.hasCustom('kamehameha-carga')) return;
      this.audio.speak('HAAAAAAAAAA!', { force: true, rate: 0.7, pitch: 1.6 });
    }
  }

  private toggleSaiyan() {
    const p = this.pw;
    if (!this.canUsePowers() || p.transformT >= 0 || p.charging || p.fireT > 0) return;
    if (p.ssj) {
      p.ssj = false;
      this.audio.aura(false);
      this.showMessage('Você voltou ao normal.', 2);
      return;
    }
    p.transformT = 0;
    this.audio.ssjTransform(SSJ_TRANSFORM);
    if (!this.audio.playCustom('super-saiyajin')) this.audio.speak('Aaaaaaaaaaahhhhhhhhhh!', { force: true, rate: 0.55, pitch: 0.4 });
    this.showMessage('⚡ TRANSFORMANDO EM SUPER SAIYAJIN... ⚡', SSJ_TRANSFORM);
  }

  /** estado dos poderes do jogador local (chamado a cada passo) */
  private updatePowers(dt: number) {
    const p = this.pw;
    const l = this.local;
    p.cooldown = Math.max(0, p.cooldown - dt);
    p.flash = Math.max(0, p.flash - dt * 1.8);
    if (!l.invincible || l.status !== 0) {
      if (p.charging) {
        p.charging = false;
        this.audio.kiChargeStop();
      }
      p.fireT = 0;
      if (p.ssj) this.audio.aura(false);
      p.ssj = false;
      p.transformT = -1;
    }
    if (p.charging) {
      p.charge = Math.min(1, p.charge + dt / (p.ssj ? 1.3 : 2));
      this.audio.kiChargeSet(p.charge);
      this.shake = Math.max(this.shake, p.charge * 0.12);
      if (!this.keys.has('KeyQ')) this.releaseCharge();
    }
    let fire = 0;
    if (p.fireT > 0) {
      p.fireT -= dt;
      const el = p.fireDur - p.fireT;
      fire = Math.min(1, el / 0.12) * Math.min(1, Math.max(0, p.fireT) / 0.3) * (0.7 + p.firePower * 0.3);
      this.shake = Math.max(this.shake, 0.18 * p.firePower);
      if (p.fireT <= 0) {
        p.fireT = 0;
        p.charge = 0;
        p.cooldown = p.ssj ? KI_COOLDOWN_SSJ : KI_COOLDOWN;
      }
    }
    if (p.transformT >= 0) {
      p.transformT += dt;
      this.shake = Math.max(this.shake, 0.15 + (p.transformT / SSJ_TRANSFORM) * 0.5);
      if (p.transformT >= SSJ_TRANSFORM) {
        p.transformT = -1;
        p.ssj = true;
        p.flash = 1;
        this.shake = 1;
        this.audio.aura(true);
        this.showMessage('⚡ SUPER SAIYAJIN! Mais rápido, estamina infinita e Kamehameha mais forte! (T para voltar) ⚡', 4);
        this.saiyanShockwave(l);
      }
    }
    l.ssj = p.ssj;
    l.kiCharge = p.charging ? Math.max(0.05, p.charge) : p.fireT > 0 ? p.firePower : 0;
    l.kiFire = fire;
    p.ssjFade += ((p.ssj ? 1 : p.transformT >= 0 ? p.transformT / SSJ_TRANSFORM : 0) - p.ssjFade) * (1 - Math.exp(-dt * 4));
  }

  /** onda de choque da transformação: empurra o MatLouz se estiver perto */
  private saiyanShockwave(a: Actor) {
    if (!this.isAuthority()) return;
    const m = this.matS;
    const dx = m.x - a.x;
    const dz = m.z - a.z;
    const d = Math.hypot(dx, dz);
    if (d > 7 || d < 0.01) return;
    m.x += (dx / d) * (7 - d) * 0.6;
    m.z += (dz / d) * (7 - d) * 0.6;
    this.world.collide(m, 0.42);
    this.stunMat(2.5);
  }

  private stunMat(secs: number) {
    const m = this.matS;
    m.state = 'celebrate'; // reaproveita o estado parado; hitT > 0 indica atordoado, não comemorando
    m.timer = Math.max(m.timer, secs);
    m.hitT = Math.max(m.hitT, secs);
    m.path = [];
    m.chasing = false;
    m.celebrate = false;
  }

  /** direção do olhar de um ator */
  private lookDir(a: Actor, out = new THREE.Vector3()) {
    const cp = Math.cos(a.pitch);
    return out.set(-Math.sin(a.yaw) * cp, Math.sin(a.pitch), -Math.cos(a.yaw) * cp);
  }

  /** comprimento do feixe até a primeira parede, chão ou teto (máx. 40 m) */
  private beamReach(o: THREE.Vector3, d: THREE.Vector3) {
    const step = 0.15;
    for (let t = 0.3; t < 40; t += step) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (y < 0.02 || y > WALL_H - 0.02) return t;
      const [tx, tz] = this.world.tileOf(x, z);
      if (this.world.solidTile(tx, tz)) return t;
    }
    return 40;
  }

  /** distância ao longo do feixe em que ele atinge o MatLouz (ou null) */
  private beamHitsMat(o: THREE.Vector3, d: THREE.Vector3, reach: number, radius: number) {
    const m = this.matS;
    const cx = m.x - o.x;
    const cy = 1.0 - o.y;
    const cz = m.z - o.z;
    const t = cx * d.x + cy * d.y + cz * d.z;
    if (t < 0 || t > reach + 0.5) return null;
    // distância do eixo do feixe ao corpo (cápsula vertical de 0.2 a 1.9 m)
    const px = o.x + d.x * t;
    const py = o.y + d.y * t;
    const pz = o.z + d.z * t;
    const dyBody = py < 0.2 ? 0.2 - py : py > 1.9 ? py - 1.9 : 0;
    const dist = Math.hypot(px - m.x, pz - m.z, dyBody);
    return dist < radius ? Math.max(0.3, t - 0.4) : null;
  }

  /** autoridade: o feixe de cada jogador arremessa o MatLouz */
  private applyBeamHits(dt: number) {
    const m = this.matS;
    m.hitT = Math.max(0, m.hitT - dt);
    for (const a of this.actors.values()) {
      if (a.status !== 0 || a.kiFire < 0.05) continue;
      const o = this.tmpA.set(a.x, EYE - 0.3, a.z);
      const d = this.lookDir(a, this.tmpB);
      const scale = a.ssj ? 1.5 : 1;
      const reach = this.beamReach(o, d);
      if (this.beamHitsMat(o, d, reach, 0.75 + 0.35 * scale) === null) continue;
      const hd = Math.hypot(d.x, d.z) || 1;
      const push = (7 + a.kiCharge * 5) * scale * a.kiFire * dt;
      m.x += (d.x / hd) * push;
      m.z += (d.z / hd) * push;
      this.world.collide(m, 0.42);
      this.world.collideProps(m, 0.42);
      if (m.hitT <= 0 && !a.isLocal) this.audio.kiHit();
      this.stunMat(2.2 + a.kiCharge * 1.5);
    }
  }

  /** desenha os feixes e auras (local e dos outros jogadores) */
  private updatePowerVisuals(dt: number) {
    const p = this.pw;
    const l = this.local;
    const scale = p.ssj ? 1.5 : 1;
    const cam = this.camera;
    cam.updateMatrixWorld();
    const look = cam.getWorldDirection(new THREE.Vector3());
    const eye = cam.getWorldPosition(new THREE.Vector3());
    // a bola fica entre as mãos, embaixo da mira; o feixe sai dela e converge para o ponto mirado
    const origin = new THREE.Vector3(0, -0.42, -0.9).applyMatrix4(cam.matrixWorld);
    const showLocal = l.status === 0 && (l.kiCharge > 0 || l.kiFire > 0);
    let reach = 0;
    let impact: THREE.Vector3 | null = null;
    let fwd = look;
    if (showLocal) {
      let aim = this.beamReach(eye, look);
      if (l.kiFire > 0) {
        const hit = this.beamHitsMat(eye, look, aim, 0.75 + 0.35 * scale);
        if (hit !== null) {
          aim = hit;
          if (!p.hitMsg) {
            p.hitMsg = true;
            this.audio.kiHit();
            this.showMessage('💥 KAMEHAMEHA! O MatLouz foi arremessado! 💥', 2.5);
          }
        }
      }
      const target = eye.clone().addScaledVector(look, aim);
      fwd = target.clone().sub(origin);
      reach = fwd.length();
      fwd.normalize();
      if (l.kiFire > 0) impact = target;
    }
    this.localBeam.update(dt, origin, fwd, showLocal ? l.kiCharge : 0, showLocal ? l.kiFire : 0, reach, scale);
    // luzes azuis: bola e impacto
    const [ballLight, hitLight] = this.kiLights;
    ballLight.position.copy(origin);
    ballLight.intensity = showLocal ? (l.kiCharge * 5 + l.kiFire * 10) * scale : 0;
    if (impact) {
      hitLight.position.copy(impact).addScaledVector(fwd, -0.4);
      hitLight.intensity = 22 * l.kiFire * scale;
    } else hitLight.intensity = 0;
    p.kiGlow = showLocal ? Math.max(l.kiCharge * 0.5, l.kiFire) : 0;

    // aura em primeira pessoa e luz dourada em volta
    // em primeira pessoa a aura é o brilho dourado nas bordas da tela (postfx)
    const aura = l.status === 0 ? p.ssjFade : 0;
    this.auraLight.position.set(l.x, 1.2, l.z);
    this.auraLight.intensity = aura * (3.5 + Math.sin(this.time * 17) * 0.6);

    // zoom do disparo
    this.fovKick = Math.max(0, this.fovKick - dt * 1.2);
    const fov = 75 + l.kiFire * 7 + this.fovKick * 4 - (p.charging ? p.charge * 4 : 0);
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }

    // outros jogadores
    for (const a of this.actors.values()) {
      if (a.isLocal || a.isBot || !a.avatar) continue;
      const active = a.status === 0 && (a.ssj || a.kiCharge > 0 || a.kiFire > 0);
      if (!active && !a.kiFx) continue;
      if (!a.kiFx) {
        a.kiFx = { beam: new KiBeam(), aura: new SaiyanAura() };
        this.scene.add(a.kiFx.beam.root);
        a.avatar.root.add(a.kiFx.aura.root);
      }
      const s = a.ssj ? 1.5 : 1;
      const d = this.lookDir(a, new THREE.Vector3());
      const o = new THREE.Vector3(a.x, 1.3, a.z).addScaledVector(d, 0.55);
      const r = a.kiFire > 0 ? this.beamReach(o, d) : 0;
      const hit = a.kiFire > 0 ? this.beamHitsMat(o, d, r, 0.75 + 0.35 * s) : null;
      a.kiFx.beam.update(dt, o, d, a.status === 0 ? a.kiCharge : 0, a.status === 0 ? a.kiFire : 0, hit ?? r, s);
      a.kiFx.aura.update(dt, a.status === 0 && a.ssj, 1);
    }
  }

  private onResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.post?.setSize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private showMessage(text: string, secs = 3) {
    this.message = { text, t: secs };
  }

  private collectedCount() {
    return this.symbols.filter((s) => s.collected).length;
  }

  private isCoop() {
    return this.cfg.mode !== 'solo';
  }

  private isDuo(id: number) {
    return this.isCoop() && DUO_PIECES.includes(id);
  }

  /** jogadores de pé que ainda estão no labirinto */
  private standing() {
    return [...this.actors.values()].filter((a) => a.status === 0 && !a.absent);
  }

  private atDoor(a: Actor) {
    const c = this.world.center(this.world.data.door.inner);
    return Math.hypot(a.x - c.x, a.z - c.z) < DOOR_R;
  }

  /** peças em dupla: precisa de dois segurando E; se só um estiver de pé, ele consegue sozinho */
  private updateDuoPieces(dt: number) {
    const standing = this.standing();
    const need = Math.min(2, standing.length);
    for (const s of this.symbols) {
      if (s.collected || !this.isDuo(s.id)) continue;
      s.helpers = standing.filter((a) => a.interact && Math.hypot(a.x - s.x, a.z - s.z) < HOLD_R).length;
      if (need > 0 && s.helpers >= need) s.hold += dt / HOLD_SECS;
      else s.hold = Math.max(0, s.hold - dt * 0.5);
      if (s.hold >= 1) s.collected = true;
    }
  }

  private isAuthority() {
    return this.cfg.mode !== 'client';
  }

  private nearestSymbol(x: number, z: number, maxD: number) {
    let best: Symbol3D | null = null;
    let bd = maxD;
    for (const s of this.symbols) {
      if (s.collected) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  private nearestDowned(x: number, z: number, maxD: number, exclude?: string) {
    let best: Actor | null = null;
    let bd = maxD;
    for (const a of this.actors.values()) {
      if (a.status !== 1 || a.id === exclude) continue;
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  private tryInteract() {
    if (this.local.status !== 0 || this.ended) return;
    const s = this.nearestSymbol(this.local.x, this.local.z, 2.4);
    if (s) {
      if (this.isDuo(s.id)) return; // segurar E: resolvido em updateDuoPieces
      if (this.isAuthority()) this.collect(s.id, this.local.id);
      else this.cfg.net?.send({ t: 'collect', id: s.id });
      return;
    }
    if (this.nearestDowned(this.local.x, this.local.z, 2, this.local.id)) return;
    // bilhete ou foto: E abre e fecha
    if (this.reading) this.reading = null;
    else {
      this.reading = this.nearestClue();
      if (this.reading) this.audio.narrate(this.reading.text, { volume: 0.7, pitch: 0.8 });
    }
  }

  private nearestClue(): Clue | null {
    let best: Clue | null = null;
    let bd = 2;
    for (const c of this.clues) {
      const d = Math.hypot(c.x - this.local.x, c.z - this.local.z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- lembrança jogável
  private startFlashback() {
    this.flashSeen = true;
    // um amigo pode achar a primeira peça enquanto você ainda vê a abertura
    this.endIntro();
    if (this.cfg.mode === 'host') {
      // o MatLouz fica parado até todos voltarem (ou até o tempo máximo)
      this.memoryHold = true;
      this.grace = FLASH_MAX;
      Object.assign(this.matS, { chasing: false, celebrate: false, path: [], speed: 0 });
    }
    // quem está caído não joga: só espera
    if (this.local.status !== 0) {
      this.reportMemoryDone();
      return;
    }
    this.releaseCharge();
    this.keys.clear();
    this.interactHeld = this.local.interact = this.local.running = false;
    this.local.speed = 0;
    this.message = null;
    this.flash = new Flashback(this.assets, this.env, this.audio);
    this.renderer.domElement.style.filter = 'sepia(0.35) contrast(1.05)';
  }

  private updateFlashback(dt: number) {
    const k = this.keys;
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');
    this.flash!.update(dt, {
      forward: k.has('KeyW') || k.has('ArrowUp'),
      run: k.has('ShiftLeft') || k.has('ShiftRight'),
      steer: (right ? 1 : 0) - (left ? 1 : 0),
    });
    if (this.flash!.done) this.endFlashback();
  }

  private endFlashback() {
    this.flash?.dispose();
    this.flash = null;
    this.renderer.domElement.style.filter = '';
    this.keys.clear();
    this.pw.flash = 1;
    this.reportMemoryDone();
    // um respiro para se situar de novo no labirinto
    if (this.cfg.mode === 'solo') this.grace = Math.max(this.grace, 3);
    this.openDiary(this.collectedCount());
  }

  private reportMemoryDone() {
    if (this.cfg.mode === 'client') this.cfg.net?.send({ t: 'memoryDone' });
    else this.memoryDone.add(this.local.id);
  }

  /** host: solta o MatLouz quando todos terminaram */
  private updateMemoryHold() {
    if (!this.memoryHold) return;
    const all = [...this.actors.values()].every((a) => a.absent || this.memoryDone.has(a.id));
    if (!all && this.grace > 0) return;
    this.memoryHold = false;
    this.grace = 4;
  }

  /** mostra e narra a página do diário */
  private openDiary(page: number) {
    this.diaryT = DIARY_SECS;
    this.reading = null;
    const text = DIARY[page - 1];
    if (text) setTimeout(() => this.running && !this.ended && !this.flash && this.audio.narrate(text), 700);
  }

  // ---------------------------------------------------------------- cena de abertura
  private updateIntro(dt: number) {
    this.introT += dt;
    const line = INTRO_LINES.filter((l) => this.introT >= l.at).length - 1;
    if (line > this.introLine) {
      this.introLine = line;
      this.audio.narrate(INTRO_LINES[line].text, { rate: 1, pitch: 0.5 });
    }
    if (this.introT >= INTRO_SECS) this.endIntro();
  }

  private endIntro() {
    if (this.introT < 0) return;
    this.introT = -1;
    this.audio.hush();
    this.selfAvatar?.dispose();
    this.selfAvatar = null;
    this.mat.root.visible = true;
    for (const a of this.actors.values()) if (a.avatar) a.avatar.root.visible = a.avatar.label.visible = true;
    this.keys.clear();
    this.showMessage(OBJECTIVE, 6);
  }

  private collect(id: number, by: string) {
    const s = this.symbols[id];
    if (!s || s.collected || this.isDuo(id)) return;
    const a = this.actors.get(by);
    if (!a || a.status !== 0) return;
    if (Math.hypot(a.x - s.x, a.z - s.z) > 3.5) return;
    s.collected = true;
  }

  // ---------------------------------------------------------------- rede
  private onNet(from: string, msg: NetMsg) {
    if (this.cfg.mode === 'host') {
      if (msg.t === 'pose') {
        const a = this.actors.get(from);
        if (!a || a.status === 2) return;
        const p = msg.p;
        a.silence = 0;
        a.idle = !!p.idle;
        if (a.status === 0) {
          a.tx = p.x;
          a.tz = p.z;
          a.tyaw = p.yaw;
        }
        a.pitch = p.pitch;
        a.flash = p.flash;
        a.running = p.running;
        a.interact = p.interact;
        a.invincible = !!p.inv;
        a.ssj = !!p.ki?.[0];
        a.kiCharge = p.ki?.[1] ?? 0;
        a.kiFire = p.ki?.[2] ?? 0;
      } else if (msg.t === 'collect') {
        this.collect(msg.id, from);
      } else if (msg.t === 'memoryDone') {
        this.memoryDone.add(from);
      } else if (msg.t === 'lobbyReturn') {
        // jogador saiu
        const a = this.actors.get(from);
        if (a) {
          a.avatar?.dispose();
          this.actors.delete(from);
          this.showMessage(`${a.name} saiu da partida`, 3);
        }
      }
    } else if (this.cfg.mode === 'client') {
      if (msg.t === 'snap') this.applySnapshot(msg.s);
    }
  }

  private makeSnapshot(): Snapshot {
    const a: Snapshot['a'] = [];
    for (const ac of this.actors.values())
      a.push([ac.id, r2(ac.x), r2(ac.z), r2(ac.yaw), r2(ac.pitch), (ac.flash ? 1 : 0) | (ac.running ? 2 : 0) | (ac.ssj ? 4 : 0) | (ac.absent ? 8 : 0) | ((ac.isLocal ? this.isIdle() : ac.idle) ? 16 : 0), ac.status, r2(ac.revive), r2(ac.kiCharge), r2(ac.kiFire)]);
    const m = this.matS;
    return {
      e: r2(this.elapsed),
      a,
      m: [r2(m.x), r2(m.z), r2(m.yaw), r2(m.speed), m.chasing ? 1 : 0, m.form, m.celebrate ? 1 : 0, m.hitT > 0 ? 1 : 0],
      c: this.symbols.filter((s) => s.collected).map((s) => s.id),
      d: this.world.doorOpen ? 1 : 0,
      h: this.symbols.filter((s) => !s.collected && (s.hold > 0 || s.helpers > 0)).map((s) => [s.id, r2(s.hold), s.helpers]),
      end: this.endSent ?? undefined,
    };
  }

  private applySnapshot(s: Snapshot) {
    this.elapsed = s.e;
    for (const [id, x, z, yaw, pitch, flags, status, revive, kc, kf] of s.a) {
      const a = this.actors.get(id);
      if (!a) continue;
      if (a.isLocal) {
        a.status = status as Status;
        a.revive = revive;
        if (status === 0 && this.prevLocalStatus === 1) {
          // revivido: volta para onde caiu
          a.x = x;
          a.z = z;
        }
        continue;
      }
      a.tx = x;
      a.tz = z;
      a.tyaw = yaw;
      a.pitch = pitch;
      a.flash = (flags & 1) !== 0;
      a.running = (flags & 2) !== 0;
      a.ssj = (flags & 4) !== 0;
      a.absent = (flags & 8) !== 0;
      a.idle = (flags & 16) !== 0;
      a.kiCharge = kc ?? 0;
      a.kiFire = kf ?? 0;
      a.status = status as Status;
      a.revive = revive;
    }
    const m = this.matS;
    [m.tx, m.tz, m.tyaw, m.speed] = s.m;
    m.chasing = s.m[4] === 1;
    m.form = s.m[5];
    m.celebrate = s.m[6] === 1;
    m.hitT = s.m[7] === 1 ? 0.3 : 0;
    const set = new Set(s.c);
    for (const sym of this.symbols) {
      sym.collected = set.has(sym.id);
      const h = s.h?.find(([id]) => id === sym.id);
      sym.hold = h?.[1] ?? 0;
      sym.helpers = h?.[2] ?? 0;
    }
    this.world.doorOpen = s.d === 1;
    if (s.end && !this.ended) this.finish(s.end);
  }

  // ---------------------------------------------------------------- loop
  private loop = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.lastTick = now;
    if (this.paused) {
      this.renderFrame(dt);
      this.pushHud(dt, true);
      return;
    }
    this.time += dt;
    this.step(dt);
    this.renderFrame(dt);
  };

  private step(dt: number) {
    const auth = this.isAuthority();
    if (auth && !this.ended && this.introT < 0 && !this.flash) this.elapsed += dt;
    if (this.introT >= 0) {
      this.updateIntro(dt);
      // no solo o jogo só começa depois da abertura; no co-op a rede precisa continuar
      if (this.cfg.mode === 'solo') {
        this.applyEffects(dt);
        this.updateVisuals(dt);
        this.pushHud(dt, false);
        return;
      }
    } else if (this.flash) {
      this.updateFlashback(dt);
      if (this.cfg.mode === 'solo') {
        this.applyEffects(dt);
        this.pushHud(dt, false);
        return;
      }
    } else if (this.local.status === 0 && this.jumpT < 0) this.updateLocal(dt);
    this.updatePowers(dt);

    if (auth) {
      // atores remotos: interpola poses recebidas
      for (const a of this.actors.values()) {
        if (a.isLocal || a.isBot) continue;
        a.silence += dt;
        a.absent = a.silence > ABSENT_SECS;
        this.interpActor(a, dt);
      }
      if (!this.ended) {
        for (const a of this.actors.values()) if (a.bot && a.status === 0) this.updateBot(a, dt);
        this.updateMemoryHold();
        this.updateMatAI(dt);
        this.applyBeamHits(dt);
        this.updateRules(dt);
      }
    } else {
      for (const a of this.actors.values()) if (!a.isLocal) this.interpActor(a, dt);
      const m = this.matS;
      const k = 1 - Math.exp(-dt * 12);
      m.x += (m.tx - m.x) * k;
      m.z += (m.tz - m.z) * k;
      m.yaw = lerpAngle(m.yaw, m.tyaw, k);
    }

    this.applyEffects(dt);
    this.updateVisuals(dt);

    // rede
    this.netT -= dt;
    if (this.netT <= 0 && this.cfg.net) {
      this.netT = 1 / 15;
      if (this.cfg.mode === 'host') this.cfg.net.broadcast({ t: 'snap', s: this.makeSnapshot() });
      else if (this.cfg.mode === 'client') {
        const l = this.local;
        const p: PoseMsg = { x: r2(l.x), z: r2(l.z), yaw: r2(l.yaw), pitch: r2(l.pitch), flash: l.flash, running: l.running, interact: this.interactHeld, idle: this.isIdle(), inv: l.invincible };
        if (l.ssj || l.kiCharge > 0 || l.kiFire > 0) p.ki = [l.ssj ? 1 : 0, r2(l.kiCharge), r2(l.kiFire)];
        this.cfg.net.send({ t: 'pose', p });
      }
    }
    this.pushHud(dt, false);
  }

  /** renderiza com pós-processamento; atualiza velas e neblina volumétrica */
  private renderFrame(dt: number) {
    if (this.flash) {
      this.flash.render(this.renderer, this.camera.aspect);
      return;
    }
    this.built.update(dt, this.time, this.camera.position);
    // a cada 0,4s, as luzes de vela vão para as velas mais próximas
    this.candleT -= dt;
    if (this.candleT <= 0) {
      this.candleT = 0.4;
      const cam = this.camera.position;
      const near = [...this.built.candles].sort((p, q) => p.distanceToSquared(cam) - q.distanceToSquared(cam));
      this.candleLights.forEach((l, i) => {
        const c = near[i];
        if (c) l.position.copy(c);
        l.userData.on = !!c && c.distanceTo(cam) < 22;
      });
    }
    this.candleLights.forEach((l, i) => {
      const flick = 0.75 + Math.sin(this.time * 11 + i * 3) * 0.12 + Math.sin(this.time * 27 + i) * 0.08 + Math.random() * 0.05;
      l.intensity = l.userData.on ? 2.2 * flick : 0;
    });
    this.flashlight.getWorldPosition(this.tmpA);
    this.flashlight.target.getWorldPosition(this.tmpB);
    this.tmpB.sub(this.tmpA).normalize();
    const m = this.matS;
    const ref = this.viewActor();
    const dist = Math.hypot(m.x - ref.x, m.z - ref.z);
    this.post.render(dt, {
      time: this.time,
      flashOn: this.flashlight.intensity > 0,
      flashIntensity: Math.min(1.2, this.flashlight.intensity / 14),
      lightPos: this.tmpA,
      lightDir: this.tmpB,
      // durante o kamehameha o tom vermelho de perigo some para o azul aparecer
      danger: Math.max(m.chasing ? 0.6 : 0, Math.max(0, 1 - dist / 14)) * (this.local.status === 0 ? 1 : 0.4) * (1 - this.pw.kiGlow * 0.85) * (1 - this.pw.ssjFade * 0.5),
      fury: this.collectedCount(),
      ki: this.pw.kiGlow,
      ssj: this.local.status === 0 ? this.pw.ssjFade * 0.6 : 0,
      whiteFlash: this.pw.flash,
    });
  }

  private interpActor(a: Actor, dt: number) {
    const k = 1 - Math.exp(-dt * 12);
    const px = a.x;
    const pz = a.z;
    a.x += (a.tx - a.x) * k;
    a.z += (a.tz - a.z) * k;
    a.yaw = lerpAngle(a.yaw, a.tyaw, k);
    a.speed = Math.hypot(a.x - px, a.z - pz) / Math.max(dt, 1e-4);
  }

  private updateLocal(dt: number) {
    const l = this.local;
    const k = this.keys;
    let fx = 0;
    let fz = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fz -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fz += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) fx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) fx += 1;
    this.interactHeld = k.has('KeyE');
    l.interact = this.interactHeld;
    const moving = (fx !== 0 || fz !== 0) && (this.locked || this.cfg.mode !== 'solo');
    const wantRun = (k.has('ShiftLeft') || k.has('ShiftRight')) && moving;
    if (l.stamina <= 0.01) this.exhausted = true;
    if (this.exhausted && l.stamina > 0.35) this.exhausted = false;
    l.running = wantRun && !this.exhausted;
    const pw = this.pw;
    if (pw.ssj) {
      // super saiyajin: estamina infinita
      l.stamina = 1;
      this.exhausted = false;
    } else if (l.running) l.stamina = Math.max(0, l.stamina - dt * 0.2);
    else l.stamina = Math.min(1, l.stamina + dt * (moving ? 0.11 : 0.2));
    // carregar/soltar o kamehameha e se transformar deixam o jogador lento ou parado
    const powerSlow = pw.transformT >= 0 || pw.fireT > 0 ? 0 : pw.charging ? 0.35 : 1;
    const speed = moving ? (l.running ? RUN : WALK) * (this.exhausted ? 0.8 : 1) * (pw.ssj ? 1.4 : 1) * powerSlow : 0;
    if (moving) {
      const len = Math.hypot(fx, fz);
      fx /= len;
      fz /= len;
      const sin = Math.sin(l.yaw);
      const cos = Math.cos(l.yaw);
      const wx = fx * cos + fz * sin;
      const wz = -fx * sin + fz * cos;
      l.x += wx * speed * dt;
      l.z += wz * speed * dt;
    }
    this.world.collide(l, PLAYER_R);
    this.world.collideProps(l, PLAYER_R);
    l.speed = speed;
    l.tx = l.x;
    l.tz = l.z;
    // passos e balanço de cabeça
    if (moving) {
      this.bob += dt * (l.running ? 13 : 8.5);
      this.stepAcc += speed * dt;
      if (this.stepAcc > (l.running ? 2.1 : 1.7)) {
        this.stepAcc = 0;
        this.audio.footstep(l.running);
      }
    }
  }

  // ---------------------------------------------------------------- IA do MatLouz
  private furyLevel() {
    return this.collectedCount();
  }

  private matParams() {
    const f = this.furyLevel();
    const night = this.cfg.difficulty === 'pesadelo';
    const max = f >= 6 ? 0.35 : 0;
    return {
      patrol: (night ? 2.5 : 2.1) + f * 0.12,
      chase: Math.min(night ? 5.85 : 5.25, (night ? 4.25 : 3.75) + f * (night ? 0.25 : 0.2) + max),
      sight: (night ? 14 : 11) + f * (night ? 2 : 1.5),
      hearRun: (night ? 16 : 12) + f * 1.5,
      hearWalk: night ? 5 : 3.5,
      loseAfter: night ? 6 : 4,
      formThreshold: night ? 3 : 5,
    };
  }

  private canSee(a: Actor, sight: number) {
    const m = this.matS;
    const dx = a.x - m.x;
    const dz = a.z - m.z;
    const d = Math.hypot(dx, dz);
    const range = sight * (a.flash ? 1.2 : 0.75);
    if (d > range) return false;
    if (d > 2.6) {
      const fwdX = Math.sin(m.yaw);
      const fwdZ = Math.cos(m.yaw);
      const dot = (dx * fwdX + dz * fwdZ) / d;
      // cone de visão ~130° (360° quando já está perseguindo)
      if (m.state !== 'chase' && dot < Math.cos((65 * Math.PI) / 180)) return false;
    }
    return this.world.lineOfSight(m.x, m.z, a.x, a.z);
  }

  private updateMatAI(dt: number) {
    const m = this.matS;
    const P = this.matParams();
    const alive = this.standing();
    m.form = this.furyLevel() >= P.formThreshold ? 1 : 0;

    if (this.grace > 0) {
      this.grace -= dt;
      m.state = 'idle';
      m.speed = 0;
      return;
    }
    if (m.state === 'celebrate') {
      m.timer -= dt;
      m.speed = 0;
      m.chasing = false;
      m.celebrate = m.hitT <= 0;
      if (m.timer <= 0) {
        m.celebrate = false;
        m.state = 'patrol';
        m.path = [];
      }
      return;
    }
    if (m.state === 'idle') m.state = 'patrol';

    // visão
    let seen: Actor | null = null;
    let seenD = Infinity;
    for (const a of alive) {
      if (this.canSee(a, P.sight)) {
        const d = Math.hypot(a.x - m.x, a.z - m.z);
        if (d < seenD) {
          seenD = d;
          seen = a;
        }
      }
    }
    if (seen) {
      if (m.state !== 'chase') m.path = [];
      m.state = 'chase';
      m.targetId = seen.id;
      m.lastKnown = { x: seen.x, z: seen.z };
      m.lostT = 0;
    } else if (m.state !== 'chase') {
      // audição: quem corre faz barulho
      for (const a of alive) {
        const d = Math.hypot(a.x - m.x, a.z - m.z);
        const moving = a.speed > 0.5;
        if ((a.running && d < P.hearRun) || (moving && d < P.hearWalk)) {
          if (m.state !== 'investigate' || this.rnd() < 0.05) {
            m.state = 'investigate';
            m.lastKnown = { x: a.x, z: a.z };
            m.path = [];
            m.repath = 0;
            if (this.rnd() < 0.3) this.audio.speak(pick(['Tô ouvindo vocês...', 'Cadê vocês?', 'Vem tocar flauta comigo!'], this.rnd), { pitch: 0.4, rate: 1 });
          }
          break;
        }
      }
    }

    let goal: { x: number; z: number } | null = null;
    let direct = false;
    let speed = P.patrol;
    if (m.state === 'chase') {
      const target = this.actors.get(m.targetId);
      speed = P.chase;
      if (!target || target.status !== 0) {
        m.state = 'search';
        m.timer = 5;
      } else {
        if (!seen || seen.id !== target.id) {
          m.lostT += dt;
          // nos primeiros instantes ainda "sente" onde o alvo está
          if (m.lostT < 1.2) m.lastKnown = { x: target.x, z: target.z };
        }
        if (m.lostT > P.loseAfter) {
          m.state = 'search';
          m.timer = 6;
        }
        goal = m.lastKnown;
        direct = seen?.id === target.id;
      }
    }
    if (m.state === 'investigate') {
      goal = m.lastKnown;
      speed = (P.patrol + P.chase) / 2;
      if (Math.hypot(goal.x - m.x, goal.z - m.z) < 1.2) {
        m.state = 'search';
        m.timer = 4;
      }
    }
    if (m.state === 'search') {
      m.timer -= dt;
      speed = P.patrol;
      if (m.timer <= 0) m.state = 'patrol';
      if (!m.path.length) {
        const [lx, lz] = this.world.tileOf(m.lastKnown.x, m.lastKnown.z);
        let t: Tile = [lx, lz];
        for (let i = 0; i < 20; i++) {
          const c: Tile = [lx + Math.floor((this.rnd() - 0.5) * 8), lz + Math.floor((this.rnd() - 0.5) * 8)];
          if (!this.world.solidTile(c[0], c[1])) {
            t = c;
            break;
          }
        }
        m.path = this.world.path(this.world.tileOf(m.x, m.z), t) ?? [];
      }
    }
    if (m.state === 'patrol') {
      speed = P.patrol;
      if (!m.path.length) {
        let t: Tile;
        if (alive.length && this.rnd() < 0.45) {
          // patrulha "farejando" a região de algum jogador
          const a = alive[Math.floor(this.rnd() * alive.length)];
          const [ax, az] = this.world.tileOf(a.x, a.z);
          t = [ax, az];
          for (let i = 0; i < 20; i++) {
            const c: Tile = [ax + Math.floor((this.rnd() - 0.5) * 12), az + Math.floor((this.rnd() - 0.5) * 12)];
            if (!this.world.solidTile(c[0], c[1])) {
              t = c;
              break;
            }
          }
        } else t = this.world.randomFloor(this.rnd);
        m.path = this.world.path(this.world.tileOf(m.x, m.z), t) ?? [];
      }
    }

    // movimento
    m.repath -= dt;
    let mx = 0;
    let mz = 0;
    if (goal && direct) {
      mx = goal.x - m.x;
      mz = goal.z - m.z;
    } else {
      if (goal && (m.repath <= 0 || !m.path.length)) {
        m.repath = 0.35;
        m.path = this.world.path(this.world.tileOf(m.x, m.z), this.world.tileOf(goal.x, goal.z)) ?? [];
        if (!m.path.length) {
          mx = goal.x - m.x;
          mz = goal.z - m.z;
        }
      }
      // atalho: pula o próximo tile se já dá para ver o seguinte
      while (m.path.length > 1) {
        const c = this.world.center(m.path[1]);
        if (this.world.lineOfSight(m.x, m.z, c.x, c.z) && this.clearPath(m.x, m.z, c.x, c.z)) m.path.shift();
        else break;
      }
      if (m.path.length) {
        const c = this.world.center(m.path[0]);
        mx = c.x - m.x;
        mz = c.z - m.z;
        if (Math.hypot(mx, mz) < 0.35) m.path.shift();
      }
    }
    const len = Math.hypot(mx, mz);
    if (len > 0.01) {
      const step = Math.min(len, speed * dt);
      const px = m.x;
      const pz = m.z;
      m.x += (mx / len) * step;
      m.z += (mz / len) * step;
      this.world.collide(m, 0.42);
      m.speed = Math.hypot(m.x - px, m.z - pz) / dt;
      m.yaw = lerpAngle(m.yaw, Math.atan2(mx, mz), 1 - Math.exp(-dt * 8));
    } else m.speed = 0;
    m.chasing = m.state === 'chase';
  }

  /** verifica se o corpo do MatLouz (largo) passa sem raspar nas quinas */
  private clearPath(ax: number, az: number, bx: number, bz: number) {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * 0.45;
    const nz = (dx / len) * 0.45;
    return this.world.lineOfSight(ax + nx, az + nz, bx + nx, bz + nz) && this.world.lineOfSight(ax - nx, az - nz, bx - nx, bz - nz);
  }

  // ---------------------------------------------------------------- bots
  private updateBot(b: Actor, dt: number) {
    const brain = b.bot!;
    const m = this.matS;
    const dMat = Math.hypot(m.x - b.x, m.z - b.z);
    const threatened =
      (m.chasing && m.targetId === b.id) || (dMat < 9 && this.world.lineOfSight(b.x, b.z, m.x, m.z) && this.grace <= 0);
    brain.repath -= dt;

    let newMode: BotBrain['mode'] = 'explore';
    if (threatened) newMode = 'flee';
    else if (this.world.doorOpen) newMode = 'exit';
    else if (dMat > 14 && this.nearestDowned(b.x, b.z, 25, b.id)) newMode = 'revive';
    if (newMode !== brain.mode) {
      brain.mode = newMode;
      brain.path = [];
      brain.repath = 0;
    }
    const here = this.world.tileOf(b.x, b.z);
    if (brain.repath <= 0 || !brain.path.length) {
      brain.repath = brain.mode === 'flee' ? 0.5 : 1.5;
      let goal: Tile | null = null;
      if (brain.mode === 'flee') {
        let bestScore = -Infinity;
        for (let i = 0; i < 24; i++) {
          const c: Tile = [here[0] + Math.round((this.rnd() - 0.5) * 14), here[1] + Math.round((this.rnd() - 0.5) * 14)];
          if (this.world.solidTile(c[0], c[1])) continue;
          const cc = this.world.center(c);
          const away = Math.hypot(cc.x - m.x, cc.z - m.z);
          // evita destinos que passam pelo MatLouz
          const towards = ((cc.x - b.x) * (m.x - b.x) + (cc.z - b.z) * (m.z - b.z)) / (dMat || 1);
          const score = away - Math.max(0, towards) * 1.5;
          if (score > bestScore) {
            bestScore = score;
            goal = c;
          }
        }
      } else if (brain.mode === 'exit') {
        goal = this.world.data.door.tile;
      } else if (brain.mode === 'revive') {
        const d = this.nearestDowned(b.x, b.z, 25, b.id);
        if (d) goal = this.world.tileOf(d.x, d.z);
      } else {
        const s = this.symbols
          .filter((s) => !s.collected)
          .sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z));
        // cada bot prefere um símbolo diferente
        const idx = s.length ? parseInt(b.id.replace(/\D/g, '') || '0', 10) % Math.min(s.length, 2) : 0;
        goal = s[idx]?.tile ?? this.world.randomFloor(this.rnd);
      }
      brain.goal = goal;
      if (goal) brain.path = this.world.path(here, goal) ?? [];
    }
    // segue caminho
    while (brain.path.length > 1) {
      const c = this.world.center(brain.path[1]);
      if (this.world.lineOfSight(b.x, b.z, c.x, c.z)) brain.path.shift();
      else break;
    }
    let mx = 0;
    let mz = 0;
    if (brain.path.length) {
      const c = this.world.center(brain.path[0]);
      mx = c.x - b.x;
      mz = c.z - b.z;
      if (Math.hypot(mx, mz) < 0.3) brain.path.shift();
    }
    const wantRun = brain.mode === 'flee' || (brain.mode === 'exit' && this.collectedCount() >= 6);
    if (b.stamina < 0.02) b.running = false;
    else if (wantRun && b.stamina > 0.25) b.running = true;
    else if (!wantRun) b.running = false;
    b.stamina = b.running ? Math.max(0, b.stamina - dt * 0.18) : Math.min(1, b.stamina + dt * 0.13);
    const speed = b.running ? RUN * 0.93 : WALK * 0.9;
    const len = Math.hypot(mx, mz);
    const px = b.x;
    const pz = b.z;
    if (len > 0.01) {
      b.x += (mx / len) * Math.min(len, speed * dt);
      b.z += (mz / len) * Math.min(len, speed * dt);
      b.yaw = lerpAngle(b.yaw, Math.atan2(-mx, -mz), 1 - Math.exp(-dt * 8));
    }
    this.world.collide(b, PLAYER_R);
    this.world.collideProps(b, PLAYER_R);
    b.speed = Math.hypot(b.x - px, b.z - pz) / dt;
    b.tx = b.x;
    b.tz = b.z;
    b.tyaw = b.yaw;
    b.pitch = -0.1;
    b.interact = brain.mode === 'revive';
    // destrava se ficar preso
    brain.stuck = b.speed < 0.2 && len > 0.5 ? brain.stuck + dt : 0;
    if (brain.stuck > 1.5) {
      brain.path = [];
      brain.repath = 0;
      brain.stuck = 0;
    }
    // coleta automática
    const s = this.nearestSymbol(b.x, b.z, 1.8);
    if (s) this.collect(s.id, b.id);
  }

  // ---------------------------------------------------------------- regras (autoridade)
  private updateRules(dt: number) {
    const m = this.matS;
    const night = this.cfg.difficulty === 'pesadelo';
    for (const a of this.actors.values()) {
      if (a.status !== 0 || a.absent) continue;
      // pego!
      if (this.grace <= 0 && m.state !== 'celebrate' && Math.hypot(a.x - m.x, a.z - m.z) < 1.05) {
        if (a.invincible) {
          // invencível: o MatLouz bate e fica atordoado, empurrado para trás
          const dx = m.x - a.x;
          const dz = m.z - a.z;
          const d = Math.hypot(dx, dz) || 1;
          m.x += (dx / d) * 1.2;
          m.z += (dz / d) * 1.2;
          this.world.collide(m, 0.42);
          m.state = 'celebrate';
          m.timer = 2;
          m.path = [];
          m.chasing = false;
          if (a.isLocal) {
            this.shake = 0.5;
            this.audio.chaseSting();
            this.showMessage('🛡️ INVENCÍVEL! O MatLouz bateu em você e ficou tonto!', 2.5);
          }
          continue;
        }
        a.status = 1;
        a.revive = 0;
        m.state = 'celebrate';
        m.timer = night ? 2 : 3.5;
        m.path = [];
        m.chasing = false;
        continue;
      }
      // escapou pela porta
      if (this.world.doorOpen) {
        const [tx, tz] = this.world.tileOf(a.x, a.z);
        if (this.world.isDoorTile(tx, tz)) a.status = 2;
      }
    }
    // reviver: aliado vivo perto segurando E (bots revivem sozinhos)
    for (const d of this.actors.values()) {
      if (d.status !== 1) continue;
      if (this.cfg.mode === 'solo' && d.isLocal) continue;
      let helper: Actor | null = null;
      for (const a of this.actors.values())
        if (a.status === 0 && a.interact && Math.hypot(a.x - d.x, a.z - d.z) < 2) {
          helper = a;
          break;
        }
      if (helper) d.revive += dt / 2.5;
      else d.revive = Math.max(0, d.revive - dt * 0.5);
      if (d.revive >= 1) {
        d.status = 0;
        d.revive = 0;
        d.stamina = 0.5;
      }
    }
    // porta
    if (this.isCoop()) this.updateDuoPieces(dt);
    if (!this.world.doorOpen && this.collectedCount() >= 6) {
      // no co-op a porta só abre com todos os que estão de pé reunidos nela
      const standing = this.standing();
      if (!this.isCoop() || (standing.length > 0 && standing.every((a) => this.atDoor(a)))) this.world.doorOpen = true;
    }

    // fim de jogo: nenhum humano ainda vivo
    const humans = [...this.actors.values()].filter((a) => !a.isBot);
    const localDownSolo = this.cfg.mode === 'solo' && this.local.status === 1;
    if (localDownSolo || humans.every((a) => a.status !== 0 || a.absent)) {
      const all = [...this.actors.values()];
      const survivors = all.filter((a) => a.status === 2).map((a) => a.name);
      const caught = all.filter((a) => a.status !== 2).map((a) => a.name);
      const win = this.cfg.mode === 'solo' ? this.local.status === 2 : survivors.length > 0 && humans.some((h) => h.status === 2);
      const result: GameResultMsg = { win, time: this.elapsed, survivors, caught };
      this.endSent = result;
      this.ended = true;
      if (this.cfg.net) this.cfg.net.broadcast({ t: 'snap', s: this.makeSnapshot() });
      this.finish(result);
    }
  }

  private finish(r: GameResultMsg) {
    if (!this.running || this.finished) return;
    this.finished = true;
    this.ended = true;
    // dá tempo do jumpscare acontecer antes da tela final
    const delay = this.local.status === 1 ? 1700 : 500;
    setTimeout(() => {
      if (!this.running) return;
      if (r.win) this.audio.victory();
      if (document.pointerLockElement) document.exitPointerLock();
      this.cb.onEnd(r);
    }, delay);
  }

  // ---------------------------------------------------------------- efeitos (todos)
  private applyEffects(dt: number) {
    const m = this.matS;
    const collected = this.collectedCount();
    // alerta: começou perseguição
    if (m.chasing && !this.prevChasing) {
      this.alert = 1;
      this.audio.chaseSting();
      this.audio.speak('Ó o Matheus correndo!', { pitch: 0.9, rate: 1.35, force: true });
    }
    this.prevChasing = m.chasing;
    if (m.chasing) this.alert = Math.max(this.alert, 0.65);
    else this.alert = Math.max(0, this.alert - dt * 0.6);

    if (collected > this.prevCollected) {
      this.audio.collect();
      const names: string[] = [];
      for (const s of this.symbols)
        if (s.collected && !this.announced.has(s.id)) {
          this.announced.add(s.id);
          names.push(PIECES[s.id]);
        }
      // a primeira peça abre a lembrança jogável; a página do diário vem depois dela
      const memory = !!this.cfg.intro && !this.flashSeen;
      if (!memory && !this.flash) this.openDiary(collected);
      const threshold = this.matParams().formThreshold;
      if (collected >= DIARY.length) {
        this.showMessage(this.isCoop() ? RITUAL_DONE_COOP : RITUAL_DONE, 6);
      } else if (this.prevCollected < threshold && collected >= threshold) {
        this.showMessage(RAGE, 5);
      } else {
        this.showMessage(`Peça do ritual: ${names.join(' e ')} (${collected}/6). O MatLouz ficou mais rápido!`, 3.5);
      }
      if (memory) this.startFlashback();
    }
    this.prevCollected = collected;
    if (this.world.doorOpen && !this.prevDoor) {
      this.audio.doorOpen();
      if (this.isCoop()) this.showMessage(DOOR_OPENED_COOP, 5);
      // no solo a porta abre junto com a última página: deixa o diário terminar
      setTimeout(() => this.running && !this.ended && this.audio.speak('A porta abriu! Corre que o Matheus tá vindo!', { force: true, pitch: 1, rate: 1.3 }), this.isCoop() ? 900 : 9500);
    }
    this.prevDoor = this.world.doorOpen;

    // o jogador local foi pego -> jumpscare
    if (this.local.status === 1 && this.prevLocalStatus === 0) {
      this.jumpT = 0;
      this.shake = 1;
      this.audio.jumpscare();
      this.cb.onJumpscare();
    }
    if (this.local.status === 0 && this.prevLocalStatus === 1) {
      this.audio.revive();
      this.showMessage('Você foi revivido! Corre!', 3);
    }
    if (this.local.status === 2 && this.prevLocalStatus === 0) {
      this.showMessage('VOCÊ ESCAPOU! Esperando os outros...', 6);
      this.audio.victory();
    }
    // aliados caídos / revividos
    this.prevLocalStatus = this.local.status;

    // áudio posicional do MatLouz
    const ref = this.viewActor();
    const dx = m.x - ref.x;
    const dz = m.z - ref.z;
    const dist = Math.hypot(dx, dz);
    const yaw = ref.yaw;
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const pan = dist > 0.1 ? Math.max(-1, Math.min(1, (dx * rightX + dz * rightZ) / dist)) : 0;
    m.stepAcc += m.speed * dt;
    if (m.stepAcc > (m.chasing ? 1.9 : 1.5)) {
      m.stepAcc = 0;
      this.audio.matStep(dist, pan);
    }
    const danger = this.local.status === 0 ? Math.max(m.chasing ? 0.75 : 0, Math.max(0, 1 - dist / 18)) : 0.2;
    const intro = this.introT >= 0 || !!this.flash;
    this.audio.update({ danger, matDist: intro ? 14 : dist, matPan: intro ? 0 : pan, chasing: m.chasing, fury: collected });
    // sussurros de vez em quando, nunca durante perseguição, leitura ou narração
    if (!intro && !this.ended && this.local.status === 0) {
      this.whisperT -= dt;
      if (this.whisperT <= 0 && !m.chasing && !this.reading && this.diaryT <= 0) {
        this.whisperT = 16 + Math.random() * 18;
        this.audio.whisper(Math.random() < 0.5 ? -0.9 : 0.9);
        if (Math.random() < 0.5) this.audio.speak(WHISPERS[Math.floor(Math.random() * WHISPERS.length)], { volume: 0.3, pitch: 0.2, rate: 0.8 });
      }
    }
    if (this.reading && Math.hypot(this.reading.x - this.local.x, this.reading.z - this.local.z) > 2.6) this.reading = null;
    this.diaryT = Math.max(0, this.diaryT - dt);
    if (this.message) {
      this.message.t -= dt;
      if (this.message.t <= 0) this.message = null;
    }
  }

  private viewActor(): Actor {
    if (this.local.status === 0 || this.cfg.mode === 'solo') return this.local;
    const others = [...this.actors.values()].filter((a) => a.status === 0 && !a.isLocal);
    if (!others.length) return this.local;
    return others[this.spectateIdx % others.length];
  }

  private updateVisuals(dt: number) {
    const m = this.matS;
    const collected = this.collectedCount();
    const fury = collected;
    // MatLouz
    this.mat.root.position.set(m.x, 0, m.z);
    this.mat.root.rotation.y = m.yaw;
    this.mat.setForm(m.form === 1 ? 'duende' : 'peruano');
    for (const rig of Object.values(this.mat.rigs)) rig.celebrate = m.celebrate;
    this.mat.update(dt, m.speed, m.chasing, fury, this.time);
    if (m.celebrate) {
      // comemora com joinha
      for (const rig of Object.values(this.mat.rigs)) {
        rig.armR.rotation.set(-2.3, 0, 0.2);
        rig.armL.rotation.set(0, 0, -0.2);
      }
    }
    // arremessado pelo kamehameha: inclina para trás e balança
    if (m.hitT > 0) {
      this.mat.root.rotation.x = -0.45 + Math.sin(this.time * 18) * 0.12;
      this.mat.root.rotation.z = Math.sin(this.time * 11) * 0.15;
    } else {
      this.mat.root.rotation.x *= 0.85;
      this.mat.root.rotation.z *= 0.85;
    }
    this.matGlow.position.set(m.x, 1.9, m.z);
    this.matGlow.intensity = (m.chasing ? 1.5 : 0.3) + fury * 0.35;

    // atores
    for (const a of this.actors.values()) {
      if (!a.avatar) continue;
      a.avatar.root.position.set(a.x, 0, a.z);
      a.avatar.root.rotation.y = a.yaw + Math.PI;
      a.avatar.update(dt, a.speed, a.pitch, a.flash, a.status);
      // câmera dentro do facho: visto por dentro, o cone vira um círculo escuro na tela
      const beam = a.avatar.beam;
      if (beam.visible) {
        beam.updateWorldMatrix(true, false);
        const c = beam.worldToLocal(this.tmpA.copy(this.camera.position));
        if (c.z > -0.3 && c.z < 7.5 && Math.hypot(c.x, c.y) < 0.4 + (c.z / 7) * 1.6) beam.visible = false;
      }
    }

    // símbolos
    for (const s of this.symbols) {
      s.group.visible = !s.collected;
      if (!s.collected) {
        const item = s.group.getObjectByName('item')!;
        item.rotation.y += dt * 1.2;
        item.position.y = 1.1 + Math.sin(this.time * 2 + s.id) * 0.08;
      }
    }

    // porta
    this.doorLamps.forEach((lamp, i) => {
      const mat = lamp.material as THREE.MeshStandardMaterial;
      const on = i < collected;
      mat.emissive.setHex(on ? 0xffc94a : 0x330000);
      mat.emissiveIntensity = on ? 2 : 1;
    });
    const targetY = this.world.doorOpen ? WALL_H + 0.1 : (WALL_H - 0.3) / 2;
    this.doorPanel.position.y += (targetY - this.doorPanel.position.y) * (1 - Math.exp(-dt * 1.2));
    const em = this.exitGlow.material as THREE.MeshBasicMaterial;
    em.opacity += ((this.world.doorOpen ? 1 : 0) - em.opacity) * (1 - Math.exp(-dt * 2));
    // com o ritual completo a luz já chama os jogadores, mesmo antes de a porta abrir
    const lit = this.world.doorOpen || collected >= 6;
    this.doorLight.color.setHex(lit ? 0xfff2c0 : 0xff3020);
    this.doorLight.intensity = lit ? 14 + Math.sin(this.time * 6) * 3 : 2 + collected * 0.6;
    this.doorLight.distance = lit ? 22 : 10;

    // neblina mais vermelha a cada símbolo
    const t = collected / 6;
    const base = new THREE.Color(0x07080c).lerp(new THREE.Color(0x2c0505), t);
    if (collected >= 6) base.lerp(new THREE.Color(0x4a0808), 0.3 + 0.3 * Math.sin(this.time * 3));
    this.fog.color.copy(base);
    (this.scene.background as THREE.Color).copy(base);

    // câmera
    const view = this.viewActor();
    const local = this.local;
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const dist = Math.hypot(m.x - view.x, m.z - view.z);
    const nearShake = m.chasing ? Math.max(0, 1 - dist / 10) * 0.25 : 0;
    const sh = this.shake * 0.12 + nearShake * 0.02;
    if (this.jumpT >= 0) {
      this.jumpT += dt;
      // MatLouz duende pula na sua cara
      this.jumpRig.group.visible = this.jumpT < 1.4;
      const k = Math.min(1, this.jumpT / 0.12);
      // o rig olha para +z e a câmera para -z: fica de frente para você
      this.jumpRig.group.position.set(0, -1.95, -2.2 + k * 1.6);
      this.jumpRig.group.rotation.set(0, 0, 0);
      // o modelo animado fica de pé, encarando; o boneco simples corre
      if (this.jumpRig.isGlb) animateRig(this.jumpRig, dt, 0, false, 6, 0, this.time);
      else animateRig(this.jumpRig, dt, 6, true, 6, this.time * 3, this.time);
      this.jumpRig.armR.rotation.set(-2.3, 0, 0.2);
      // no modelo animado a cabeça sobe e desce: mantém o rosto no centro da tela
      const head = this.jumpHead;
      if (head) {
        this.camera.updateMatrixWorld(true);
        const p = this.camera.worldToLocal(head.getWorldPosition(this.tmpA));
        this.jumpRig.group.position.x -= p.x;
        this.jumpRig.group.position.y -= p.y + 0.13;
        this.jumpRig.group.position.z -= p.z + 1.9 - k * 1.2;
        this.jumpRig.group.position.x += Math.sin(this.time * 63) * 0.02;
      }
      if (this.jumpT > 1.4 && this.cfg.mode !== 'solo') this.jumpT = -1;
    } else this.jumpRig.group.visible = false;

    if (local.status === 0 || this.cfg.mode === 'solo' || view === local) {
      const bobY = local.speed > 0 ? Math.sin(this.bob) * (local.running ? 0.07 : 0.04) : 0;
      this.camera.position.set(local.x + (Math.random() - 0.5) * sh, EYE + bobY + (Math.random() - 0.5) * sh, local.z + (Math.random() - 0.5) * sh);
      this.camera.rotation.set(local.pitch, local.yaw, 0, 'YXZ');
      if (local.status === 1 && this.jumpT < 0) {
        this.camera.position.y = 0.4;
        this.camera.rotation.z = 0.6;
      }
    } else {
      // espectador: câmera atrás do aliado
      const back = 3.2;
      const cx = view.x + Math.sin(view.yaw) * back;
      const cz = view.z + Math.cos(view.yaw) * back;
      const p = { x: cx, z: cz };
      this.world.collide(p, 0.3);
      this.camera.position.set(p.x, 2.6, p.z);
      this.camera.lookAt(view.x, 1.4, view.z);
    }

    // lanterna local: oscila quando o MatLouz se aproxima e a cada símbolo
    const d = Math.hypot(m.x - local.x, m.z - local.z);
    let flick = 1;
    const prox = Math.max(0, 1 - d / 15);
    const chance = prox * 0.35 + collected * 0.025 + (m.chasing ? 0.1 : 0);
    if (Math.random() < chance) flick = Math.random() < 0.5 ? 0.05 : 0.5 + Math.random() * 0.5;
    const jumping = this.jumpT >= 0 && this.jumpT < 1.4;
    this.flashlight.intensity = jumping ? 2.5 * (0.6 + Math.random() * 0.4) : local.flash && local.status === 0 ? 14 * flick : 0;
    this.updatePowerVisuals(dt);
    if (this.introT >= 0) this.renderIntro(dt);
  }

  /** a abertura toma conta da câmera e do elenco por cima do estado normal do jogo */
  private renderIntro(dt: number) {
    const cast = [...this.actors.values()].map((a) => a.avatar ?? this.selfAvatar).filter((a): a is PlayerAvatar => !!a);
    const [sx, sz] = this.world.data.spawn;
    const c = this.world.center(this.world.data.spawn);
    const yaw = this.bestYaw(this.world.data.spawn);
    const dx = Math.round(-Math.sin(yaw));
    const dz = Math.round(-Math.cos(yaw));
    let len = 0;
    while (len < 20 && !this.world.solidTile(sx + dx * (len + 1), sz + dz * (len + 1))) len++;
    const { turned } = playIntro(
      { camera: this.camera, x: c.x, z: c.z, yaw, len, cast, mat: this.mat.root, matGlow: this.matGlow, flashlight: this.flashlight },
      this.introT,
      dt,
    );
    if (turned && !this.introTurned) {
      this.introTurned = true;
      this.audio.chaseSting();
    }
  }

  private pushHud(dt: number, paused: boolean) {
    this.hudT -= dt;
    if (this.hudT > 0) return;
    this.hudT = 0.08;
    const l = this.local;
    let prompt: string | null = null;
    let progress = 0;
    if (l.status === 0) {
      const s = this.nearestSymbol(l.x, l.z, 2.4);
      const d = this.nearestDowned(l.x, l.z, 2, l.id);
      const gather = this.isCoop() && this.collectedCount() >= 6 && !this.world.doorOpen && this.atDoor(l);
      if (s && this.isDuo(s.id)) {
        progress = s.hold;
        prompt =
          this.standing().length < 2
            ? `Segure [E] para puxar ${PIECES[s.id]}`
            : `Segurem [E] juntos para puxar ${PIECES[s.id]} (${Math.min(2, s.helpers)}/2)`;
      } else if (s) prompt = `[E] Pegar ${PIECES[s.id]}`;
      else if (gather) prompt = 'Esperem todos chegarem à porta';
      else if (d) {
        prompt = `Segure [E] para reviver ${d.name}`;
        progress = d.revive;
      } else if (!this.reading && this.nearestClue()) {
        prompt = this.nearestClue()!.kind === 'foto' ? '[E] Ver foto' : '[E] Ler bilhete';
      } else if (this.world.doorOpen) {
        const dc = this.world.center(this.world.data.door.tile);
        if (Math.hypot(dc.x - l.x, dc.z - l.z) < 6) prompt = 'Atravesse a PORTA DE SAÍDA!';
      }
    }
    const view = this.viewActor();
    const players: HudPlayer[] = [...this.actors.values()].map((a) => ({
      id: a.id,
      name: a.name,
      color: a.color,
      status: a.status,
      isBot: a.isBot,
      isLocal: a.isLocal,
      away: a.isLocal || a.isBot ? null : a.absent ? 'sem sinal' : a.idle ? 'entrando...' : null,
    }));
    const m = this.matS;
    const dist = Math.hypot(m.x - l.x, m.z - l.z);
    this.cb.onHud({
      symbols: this.collectedCount(),
      stamina: l.stamina,
      exhausted: this.exhausted,
      fury: this.collectedCount(),
      alert: this.alert,
      danger: Math.max(m.chasing ? 0.7 : 0, Math.max(0, 1 - dist / 16)),
      players,
      prompt,
      progress,
      spectating: l.status !== 0 && this.cfg.mode !== 'solo' && view !== l ? view.name : null,
      elapsed: this.elapsed,
      doorOpen: this.world.doorOpen,
      gather:
        this.isCoop() && this.collectedCount() >= 6 && !this.world.doorOpen
          ? { here: this.standing().filter((a) => this.atDoor(a)).length, total: this.standing().length }
          : null,
      flashlight: l.flash,
      message: this.message?.text ?? (this.memoryHold ? WAITING_MEMORY : this.grace > 0 && this.isAuthority() ? `O MatLouz acorda em ${Math.ceil(this.grace)}...` : null),
      diaryPage: this.diaryT > 0 ? this.collectedCount() : null,
      intro: this.introT >= 0 ? introCaption(this.introT) : null,
      flash: this.flash?.hud() ?? null,
      clue: this.reading,
      paused,
      invincible: l.invincible,
      power: l.invincible
        ? {
            ssj: this.pw.ssj,
            transforming: this.pw.transformT >= 0,
            charging: this.pw.charging,
            charge: this.pw.charge,
            firing: this.pw.fireT > 0,
            cooldown: this.pw.cooldown / (this.pw.ssj ? KI_COOLDOWN_SSJ : KI_COOLDOWN),
          }
        : null,
    });
  }

  get jumpscareImage() {
    return this.assets.jumpscareCanvas;
  }

  dispose() {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ticker?.terminate();
    this.unsub?.();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('mousemove', this.onMouse);
    document.removeEventListener('pointerlockchange', this.onLock);
    if (document.pointerLockElement) document.exitPointerLock();
    // o listener já saiu: avisa a tela, senão a próxima partida nasce pausada e sem o "clique para jogar"
    this.cb.onLockChange(false);
    this.audio.kiChargeStop();
    this.audio.dispose();
    this.post.dispose();
    this.localBeam.dispose();
    this.flash?.dispose();
    for (const a of this.actors.values()) a.kiFx?.beam.dispose();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose?.();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function r2(n: number) {
  return Math.round(n * 100) / 100;
}

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function pick<T>(arr: T[], rnd: () => number) {
  return arr[Math.floor(rnd() * arr.length)];
}
