import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { MazeWorld, TILE, WALL_H, type Tile } from './maze';
import { andeanDecals, glowSprite, weaveTexture } from './textures';

export type Quality = 'alto' | 'baixo';

/** materiais PBR fotográficos e modelos (Poly Haven, CC0) */
export interface EnvAssets {
  tex: Record<string, { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture }>;
  models: Record<string, THREE.Group>;
}

const TEX_NAMES = ['wall_stone', 'wall_broken', 'wall_plaster', 'floor', 'ceiling', 'wood'] as const;
const MODEL_NAMES = ['crate', 'barrel', 'vase', 'vase2', 'bucket', 'chair', 'candlestick', 'boulder'] as const;

export async function loadEnvAssets(onProgress?: (p: number) => void): Promise<EnvAssets> {
  const loader = new THREE.TextureLoader();
  const gltf = new GLTFLoader();
  gltf.setMeshoptDecoder(MeshoptDecoder);
  const total = TEX_NAMES.length * 3 + MODEL_NAMES.length;
  let done = 0;
  const tick = () => onProgress?.(++done / total);
  const loadTex = (url: string, srgb: boolean) =>
    loader.loadAsync(url).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tick();
      return t;
    });
  const tex = {} as EnvAssets['tex'];
  const models = {} as EnvAssets['models'];
  await Promise.all([
    ...TEX_NAMES.map(async (n) => {
      const [diff, nor, arm] = await Promise.all([
        loadTex(`assets/textures/${n}_diff.webp`, true),
        loadTex(`assets/textures/${n}_nor.webp`, false),
        loadTex(`assets/textures/${n}_arm.webp`, false),
      ]);
      tex[n] = { diff, nor, arm };
    }),
    ...MODEL_NAMES.map(async (n) => {
      try {
        const g = await gltf.loadAsync(`assets/models/${n}.glb`);
        models[n] = g.scene;
      } catch (err) {
        console.warn('[cenário] modelo não carregou', n, err);
      }
      tick();
    }),
  ]);
  return { tex, models };
}

/** material PBR com mapas de cor, relevo e ARM (oclusão/rugosidade/metal) */
function pbr(set: EnvAssets['tex'][string], repeatX: number, repeatY: number, opts: THREE.MeshStandardMaterialParameters = {}) {
  const clone = (t: THREE.Texture) => {
    const c = t.clone();
    c.repeat.set(repeatX, repeatY);
    c.needsUpdate = true;
    return c;
  };
  const arm = clone(set.arm);
  return new THREE.MeshStandardMaterial({
    map: clone(set.diff),
    normalMap: clone(set.nor),
    normalScale: new THREE.Vector2(1.2, 1.2),
    aoMap: arm,
    aoMapIntensity: 1,
    roughnessMap: arm,
    metalnessMap: arm,
    roughness: 1,
    metalness: 1,
    ...opts,
  });
}

function hash(x: number, z: number, s = 0) {
  const h = Math.sin(x * 127.1 + z * 311.7 + s * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

interface WallFace {
  tile: Tile; // tile de parede
  dir: Tile; // direção para o chão
  cx: number; // centro da face
  cz: number;
  rotY: number; // rotação para a face olhar para o chão
}

export interface Prop {
  x: number;
  z: number;
  r: number;
}

export interface BuiltEnvironment {
  candles: THREE.Vector3[];
  flames: THREE.Object3D[];
  props: Prop[];
  update(dt: number, time: number, camPos: THREE.Vector3): void;
}

const DIRS: [Tile, number][] = [
  [[1, 0], Math.PI / 2],
  [[-1, 0], -Math.PI / 2],
  [[0, 1], 0],
  [[0, -1], Math.PI],
];

/** monta o labirinto com materiais realistas e detalhes */
export function buildEnvironment(
  scene: THREE.Scene,
  world: MazeWorld,
  env: EnvAssets,
  rnd: () => number,
  quality: Quality,
  avoid: Tile[],
): BuiltEnvironment {
  const { size, grid } = world.data;
  const shadows = quality === 'alto';
  const isFloor = (x: number, z: number) => x >= 0 && z >= 0 && x < size && z < size && grid[z * size + x] === 0;
  const avoidSet = new Set(avoid.map(([x, z]) => z * size + x));

  // ---------------------------------------------------------------- paredes (3 materiais por região)
  const wallMats = [
    pbr(env.tex.wall_stone, 2, 2.13),
    pbr(env.tex.wall_broken, 2, 2.13),
    pbr(env.tex.wall_plaster, 1.5, 1.6, { color: 0xc8b8a0 }),
  ];
  const regionOf = (x: number, z: number) => {
    const v = hash(Math.floor(x / 4), Math.floor(z / 4), 3);
    return v < 0.55 ? 0 : v < 0.85 ? 1 : 2;
  };
  const wallTiles: Tile[][] = [[], [], []];
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) if (grid[z * size + x] === 1) wallTiles[regionOf(x, z)].push([x, z]);
  const box = new THREE.BoxGeometry(TILE, WALL_H, TILE);
  const m4 = new THREE.Matrix4();
  wallTiles.forEach((tiles, i) => {
    if (!tiles.length) return;
    const inst = new THREE.InstancedMesh(box, wallMats[i], tiles.length);
    tiles.forEach(([x, z], k) => inst.setMatrixAt(k, m4.makeTranslation((x + 0.5) * TILE, WALL_H / 2, (z + 0.5) * TILE)));
    inst.castShadow = shadows;
    inst.receiveShadow = shadows;
    scene.add(inst);
  });

  // ---------------------------------------------------------------- chão e teto
  const span = size * TILE;
  const floorMat = pbr(env.tex.floor, (span + 40) / 2.2, (span + 40) / 2.2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(span + 40, span + 40), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(span / 2, 0, span / 2);
  floor.receiveShadow = shadows;
  scene.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(span, span), pbr(env.tex.ceiling, span / 2.5, span / 2.5));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(span / 2, WALL_H, span / 2);
  ceil.receiveShadow = shadows;
  scene.add(ceil);

  // ---------------------------------------------------------------- faces de parede voltadas para o chão
  const faces: WallFace[] = [];
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      if (grid[z * size + x] !== 1) continue;
      for (const [[dx, dz], rotY] of DIRS) {
        if (!isFloor(x + dx, z + dz)) continue;
        faces.push({ tile: [x, z], dir: [dx, dz], cx: (x + 0.5 + dx * 0.5) * TILE, cz: (z + 0.5 + dz * 0.5) * TILE, rotY });
      }
    }

  const woodMat = pbr(env.tex.wood, 1, 1, { color: 0x9a8070 });
  const plinthMat = pbr(env.tex.wall_broken, 2, 0.3, { color: 0x8a8078 });
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const place = (inst: THREE.InstancedMesh, k: number, x: number, y: number, z: number, rotY: number, sx = 1, sy = 1, sz = 1) => {
    q.setFromAxisAngle(up, rotY);
    m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
    inst.setMatrixAt(k, m4);
  };

  // rodapé de pedra e cornija de madeira em todas as faces
  const plinth = new THREE.InstancedMesh(new THREE.BoxGeometry(TILE, 0.32, 0.14), plinthMat, faces.length);
  const cornice = new THREE.InstancedMesh(new THREE.BoxGeometry(TILE, 0.18, 0.2), woodMat, faces.length);
  faces.forEach((f, k) => {
    place(plinth, k, f.cx + f.dir[0] * 0.07, 0.16, f.cz + f.dir[1] * 0.07, f.rotY);
    place(cornice, k, f.cx + f.dir[0] * 0.1, WALL_H - 0.09, f.cz + f.dir[1] * 0.1, f.rotY);
  });
  for (const inst of [plinth, cornice]) {
    inst.castShadow = shadows;
    inst.receiveShadow = shadows;
    scene.add(inst);
  }

  // vigas de madeira no teto, atravessando o corredor
  const floorTiles: Tile[] = [];
  for (let z = 1; z < size - 1; z++) for (let x = 1; x < size - 1; x++) if (isFloor(x, z)) floorTiles.push([x, z]);
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.3, TILE), woodMat, floorTiles.length);
  floorTiles.forEach(([x, z], k) => {
    const alongX = isFloor(x - 1, z) || isFloor(x + 1, z);
    const alongZ = isFloor(x, z - 1) || isFloor(x, z + 1);
    // corredor em X -> viga atravessa em Z
    const rot = alongX && !alongZ ? 0 : !alongX && alongZ ? Math.PI / 2 : (x + z) % 2 ? 0 : Math.PI / 2;
    place(beams, k, (x + 0.5) * TILE, WALL_H - 0.15, (z + 0.5) * TILE, rot, 1, 1 + hash(x, z, 9) * 0.15, 1.0);
  });
  beams.castShadow = shadows;
  beams.receiveShadow = shadows;
  scene.add(beams);

  // batentes de madeira nos corredores (postes + verga)
  const corridor = floorTiles.filter(([x, z]) => {
    const h = isFloor(x - 1, z) && isFloor(x + 1, z) && !isFloor(x, z - 1) && !isFloor(x, z + 1);
    const v = isFloor(x, z - 1) && isFloor(x, z + 1) && !isFloor(x - 1, z) && !isFloor(x + 1, z);
    return (h || v) && hash(x, z, 5) < 0.22;
  });
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, WALL_H, 0.32), woodMat, corridor.length * 2);
  const lintels = new THREE.InstancedMesh(new THREE.BoxGeometry(TILE, 0.32, 0.34), woodMat, corridor.length);
  corridor.forEach(([x, z], k) => {
    const horiz = isFloor(x - 1, z);
    const cx = (x + 0.5) * TILE;
    const cz = (z + 0.5) * TILE;
    const off = TILE / 2 - 0.14;
    if (horiz) {
      place(posts, k * 2, cx, WALL_H / 2, cz - off, 0);
      place(posts, k * 2 + 1, cx, WALL_H / 2, cz + off, 0);
      place(lintels, k, cx, WALL_H - 0.55, cz, Math.PI / 2);
    } else {
      place(posts, k * 2, cx - off, WALL_H / 2, cz, Math.PI / 2);
      place(posts, k * 2 + 1, cx + off, WALL_H / 2, cz, Math.PI / 2);
      place(lintels, k, cx, WALL_H - 0.55, cz, 0);
    }
  });
  for (const inst of [posts, lintels]) {
    inst.castShadow = shadows;
    inst.receiveShadow = shadows;
    scene.add(inst);
  }

  // ---------------------------------------------------------------- desenhos andinos pintados
  const decalMats = andeanDecals().map(
    (t) =>
      new THREE.MeshStandardMaterial({
        map: t,
        transparent: true,
        roughness: 0.95,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        depthWrite: false,
      }),
  );
  const decalGeo = new THREE.PlaneGeometry(1.3, 1.3);
  for (const f of faces) {
    if (rnd() > 0.09) continue;
    const d = new THREE.Mesh(decalGeo, decalMats[Math.floor(rnd() * decalMats.length)]);
    const along = (rnd() - 0.5) * 1.2;
    d.position.set(f.cx + f.dir[0] * 0.01 + (f.dir[1] !== 0 ? along : 0), 1.3 + rnd() * 0.9, f.cz + f.dir[1] * 0.01 + (f.dir[0] !== 0 ? along : 0));
    d.rotation.y = f.rotY;
    d.rotation.z = (rnd() - 0.5) * 0.3;
    d.scale.setScalar(0.7 + rnd() * 0.6);
    d.receiveShadow = shadows;
    scene.add(d);
  }

  // ---------------------------------------------------------------- mantas andinas penduradas
  const blanketMats = [weaveTexture(5), weaveTexture(17), weaveTexture(29)].map(
    (t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.95, side: THREE.DoubleSide }),
  );
  const blanketGeo = new THREE.PlaneGeometry(1.1, 1.7, 8, 12);
  {
    const pos = blanketGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      pos.setZ(i, Math.sin(x * 5) * 0.04 + Math.sin(y * 3 + x) * 0.03 + (0.85 - y) * 0.03);
    }
    blanketGeo.computeVertexNormals();
  }
  let blankets = 0;
  for (const f of faces) {
    if (blankets >= 16 || rnd() > 0.04) continue;
    const b = new THREE.Mesh(blanketGeo, blanketMats[blankets % 3]);
    b.position.set(f.cx + f.dir[0] * 0.07, 1.75, f.cz + f.dir[1] * 0.07);
    b.rotation.y = f.rotY;
    b.castShadow = shadows;
    b.receiveShadow = shadows;
    scene.add(b);
    blankets++;
  }

  // ---------------------------------------------------------------- teias nos cantos parede/teto
  const webTex = cobwebTexture();
  const webMat = new THREE.MeshStandardMaterial({
    map: webTex,
    transparent: true,
    alphaTest: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
    roughness: 1,
  });
  const webGeo = new THREE.PlaneGeometry(1.3, 1.3);
  for (const f of faces) {
    if (rnd() > 0.12) continue;
    const w = new THREE.Mesh(webGeo, webMat);
    const along = (rnd() - 0.5) * 2;
    w.position.set(f.cx + f.dir[0] * 0.45 + (f.dir[1] !== 0 ? along : 0), WALL_H - 0.45, f.cz + f.dir[1] * 0.45 + (f.dir[0] !== 0 ? along : 0));
    w.rotation.set(0, f.rotY, 0);
    w.rotateX(-Math.PI / 4);
    w.scale.setScalar(0.6 + rnd() * 0.7);
    scene.add(w);
  }

  // ---------------------------------------------------------------- poças d'água (brilham com a lanterna)
  const puddleMat = new THREE.MeshStandardMaterial({
    color: 0x0c0a08,
    roughness: 0.04,
    metalness: 0.0,
    transparent: true,
    opacity: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  for (let i = 0; i < 22; i++) {
    const t = floorTiles[Math.floor(rnd() * floorTiles.length)];
    const geo = new THREE.CircleGeometry(1, 24);
    const pos = geo.attributes.position;
    for (let k = 1; k < pos.count; k++) {
      const a = Math.atan2(pos.getY(k), pos.getX(k));
      const r = 0.7 + Math.sin(a * 3 + i) * 0.15 + Math.sin(a * 7 + i * 2) * 0.1;
      pos.setXY(k, Math.cos(a) * r, Math.sin(a) * r);
    }
    const p = new THREE.Mesh(geo, puddleMat);
    p.rotation.x = -Math.PI / 2;
    p.position.set((t[0] + 0.2 + rnd() * 0.6) * TILE, 0.006, (t[1] + 0.2 + rnd() * 0.6) * TILE);
    p.scale.set(0.5 + rnd() * 0.8, 0.4 + rnd() * 0.7, 1);
    p.rotation.z = rnd() * Math.PI;
    p.receiveShadow = shadows;
    scene.add(p);
  }

  // ---------------------------------------------------------------- objetos (modelos CC0) encostados nas paredes
  const props: Prop[] = [];
  const kinds: { name: string; r: number; maxH: number }[] = [
    { name: 'crate', r: 0.45, maxH: 0.9 },
    { name: 'barrel', r: 0.45, maxH: 1.1 },
    { name: 'vase', r: 0.25, maxH: 0.6 },
    { name: 'vase2', r: 0.25, maxH: 0.55 },
    { name: 'bucket', r: 0.25, maxH: 0.4 },
    { name: 'chair', r: 0.4, maxH: 0.95 },
    { name: 'boulder', r: 0.5, maxH: 0.7 },
  ].filter((k) => env.models[k.name]);
  const prepared = new Map<string, THREE.Group>();
  for (const k of kinds) prepared.set(k.name, normalizeModel(env.models[k.name], k.maxH, shadows));
  const candles: THREE.Vector3[] = [];
  const flames: THREE.Object3D[] = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.6, 0.9) });
  const candleModel = env.models.candlestick ? normalizeModel(env.models.candlestick, 0.32, shadows) : null;
  const addCandle = (x: number, y: number, z: number) => {
    const g = new THREE.Group();
    let top = 0.3;
    if (candleModel) {
      const c = candleModel.clone();
      g.add(c);
      top = new THREE.Box3().setFromObject(c).max.y + 0.03;
    } else {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.25, 8), new THREE.MeshStandardMaterial({ color: 0xe8e0c8 }));
      body.position.y = 0.125;
      g.add(body);
    }
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), flameMat);
    flame.scale.set(1, 1.8, 1);
    flame.position.y = top;
    const glow = glowSprite('rgba(255,170,60,1)');
    glow.scale.setScalar(0.5);
    glow.position.y = top;
    g.add(flame, glow);
    g.position.set(x, y, z);
    scene.add(g);
    candles.push(new THREE.Vector3(x, y + top + 0.05, z));
    flames.push(flame);
  };

  for (const f of faces) {
    const [fx, fz] = [f.tile[0] + f.dir[0], f.tile[1] + f.dir[1]];
    if (avoidSet.has(fz * size + fx)) continue;
    if (rnd() > 0.2 || !kinds.length) continue;
    const kind = kinds[Math.floor(rnd() * kinds.length)];
    const along = (rnd() - 0.5) * 1.8;
    const off = kind.r + 0.12;
    const x = f.cx + f.dir[0] * off + (f.dir[1] !== 0 ? along : 0);
    const z = f.cz + f.dir[1] * off + (f.dir[0] !== 0 ? along : 0);
    const obj = prepared.get(kind.name)!.clone();
    obj.position.set(x, 0, z);
    obj.rotation.y = f.rotY + (rnd() - 0.5) * 0.8;
    // cadeiras às vezes caídas
    if (kind.name === 'chair' && rnd() < 0.4) {
      obj.rotation.z = Math.PI / 2;
      obj.position.y = 0.2;
    }
    scene.add(obj);
    props.push({ x, z, r: kind.r });
    // vela em cima de caixotes e barris
    if ((kind.name === 'crate' || kind.name === 'barrel') && rnd() < 0.45) {
      const topY = new THREE.Box3().setFromObject(obj).max.y;
      addCandle(x, topY, z);
    }
  }
  // velas soltas no chão
  for (let i = 0; i < 14; i++) {
    const f = faces[Math.floor(rnd() * faces.length)];
    addCandle(f.cx + f.dir[0] * 0.3, 0, f.cz + f.dir[1] * 0.3);
  }

  return {
    candles,
    flames,
    props,
    update(_dt, time) {
      flames.forEach((fl, i) => {
        const s = 1 + Math.sin(time * 13 + i * 7) * 0.12 + Math.sin(time * 23 + i) * 0.08;
        fl.scale.set(s, 1.8 * s, s);
      });
    },
  };
}

/** escala o modelo para a altura desejada, pés no chão, com sombras */
function normalizeModel(src: THREE.Group, maxH: number, shadows: boolean) {
  const model = src.clone(true);
  model.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(model);
  const size = b.getSize(new THREE.Vector3());
  const s = Math.min(1, maxH / Math.max(size.y, 0.001));
  model.scale.multiplyScalar(s);
  model.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(model);
  const c = b2.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(c.x, b2.min.y, c.z));
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = shadows;
      m.receiveShadow = shadows;
    }
  });
  const g = new THREE.Group();
  g.add(model);
  return g;
}

function cobwebTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(230,230,220,0.55)';
  ctx.lineWidth = 1.2;
  // a teia sai do canto superior esquerdo
  const spokes = 9;
  for (let i = 0; i <= spokes; i++) {
    const a = (i / spokes) * (Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * 260, Math.sin(a) * 260);
    ctx.stroke();
  }
  for (let r = 20; r < 250; r += 18 + Math.random() * 10) {
    ctx.beginPath();
    for (let i = 0; i <= spokes; i++) {
      const a = (i / spokes) * (Math.PI / 2);
      const rr = r + Math.sin(i * 3 + r) * 4;
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.quadraticCurveTo(Math.cos(a - 0.08) * (rr - 6), Math.sin(a - 0.08) * (rr - 6), x, y);
    }
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
