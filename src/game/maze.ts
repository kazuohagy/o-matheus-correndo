// Labirinto em grade: 1 = parede, 0 = chão, 2 = porta de saída (na borda)
export const TILE = 3;
export const WALL_H = 3.2;

export type Tile = [number, number];

export interface MazeData {
  size: number;
  grid: Uint8Array;
  spawn: Tile;
  door: { tile: Tile; inner: Tile; dir: Tile };
  symbols: Tile[];
  matSpawn: Tile;
  deadEnds: Tile[];
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateMaze(seed: number, cells = 12): MazeData {
  const rnd = mulberry32(seed);
  const size = cells * 2 + 1;
  const grid = new Uint8Array(size * size).fill(1);
  const idx = (x: number, z: number) => z * size + x;

  // backtracker recursivo (iterativo)
  const visited = new Uint8Array(cells * cells);
  const stack: Tile[] = [[0, 0]];
  visited[0] = 1;
  grid[idx(1, 1)] = 0;
  const dirs: Tile[] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (stack.length) {
    const [cx, cz] = stack[stack.length - 1];
    const options = dirs
      .map(([dx, dz]) => [cx + dx, cz + dz, dx, dz] as const)
      .filter(([nx, nz]) => nx >= 0 && nz >= 0 && nx < cells && nz < cells && !visited[nz * cells + nx]);
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [nx, nz, dx, dz] = options[Math.floor(rnd() * options.length)];
    visited[nz * cells + nx] = 1;
    grid[idx(cx * 2 + 1 + dx, cz * 2 + 1 + dz)] = 0;
    grid[idx(nx * 2 + 1, nz * 2 + 1)] = 0;
    stack.push([nx, nz]);
  }

  // abre alguns atalhos (loops) para dar como despistar o MatLouz
  for (let z = 1; z < size - 1; z++) {
    for (let x = 1; x < size - 1; x++) {
      if (grid[idx(x, z)] !== 1) continue;
      const horiz = x % 2 === 0 && z % 2 === 1;
      const vert = x % 2 === 1 && z % 2 === 0;
      if ((horiz || vert) && rnd() < 0.12) grid[idx(x, z)] = 0;
    }
  }

  // salas abandonadas
  const carveRoom = (x0: number, z0: number, w: number, h: number) => {
    for (let z = z0; z < z0 + h; z++)
      for (let x = x0; x < x0 + w; x++)
        if (x > 0 && z > 0 && x < size - 1 && z < size - 1) grid[idx(x, z)] = 0;
  };
  const c = Math.floor(size / 2);
  carveRoom(c - 2, c - 2, 5, 5); // sala de início
  for (let i = 0; i < 6; i++) {
    const w = 3 + Math.floor(rnd() * 2) * 2;
    const h = 3 + Math.floor(rnd() * 2) * 2;
    const x0 = 1 + Math.floor(rnd() * ((size - w - 2) / 2)) * 2;
    const z0 = 1 + Math.floor(rnd() * ((size - h - 2) / 2)) * 2;
    carveRoom(x0, z0, w, h);
  }
  // pilares soltos dentro das salas grandes (passagens estreitas)
  for (let i = 0; i < 10; i++) {
    const x = 2 + Math.floor(rnd() * (size - 4));
    const z = 2 + Math.floor(rnd() * (size - 4));
    if (Math.abs(x - c) <= 2 && Math.abs(z - c) <= 2) continue;
    let open = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (grid[idx(x + dx, z + dz)] === 0) open++;
    if (open === 9) grid[idx(x, z)] = 1;
  }

  const spawn: Tile = [c, c];
  const dist = bfsDistances(grid, size, spawn);

  // porta: tile da borda cujo vizinho interno é chão, o mais longe do spawn
  let best: { tile: Tile; inner: Tile; dir: Tile; d: number } | null = null;
  for (let i = 1; i < size - 1; i++) {
    const cands: { tile: Tile; inner: Tile; dir: Tile }[] = [
      { tile: [i, 0], inner: [i, 1], dir: [0, -1] },
      { tile: [i, size - 1], inner: [i, size - 2], dir: [0, 1] },
      { tile: [0, i], inner: [1, i], dir: [-1, 0] },
      { tile: [size - 1, i], inner: [size - 2, i], dir: [1, 0] },
    ];
    for (const cd of cands) {
      const d = dist[idx(cd.inner[0], cd.inner[1])];
      if (d < 0) continue;
      const score = d + rnd() * 6;
      if (!best || score > best.d) best = { ...cd, d: score };
    }
  }
  const door = best!;
  grid[idx(door.tile[0], door.tile[1])] = 2;

  // becos sem saída
  const deadEnds: Tile[] = [];
  for (let z = 1; z < size - 1; z++)
    for (let x = 1; x < size - 1; x++) {
      if (grid[idx(x, z)] !== 0) continue;
      let walls = 0;
      for (const [dx, dz] of dirs) if (grid[idx(x + dx, z + dz)] !== 0) walls++;
      if (walls >= 3) deadEnds.push([x, z]);
    }

  // 6 símbolos peruanos: espalhados, longe do spawn, preferindo becos
  const floor: Tile[] = [];
  for (let z = 1; z < size - 1; z++)
    for (let x = 1; x < size - 1; x++) {
      const d = dist[idx(x, z)];
      if (grid[idx(x, z)] === 0 && d >= 7 && !(x === door.inner[0] && z === door.inner[1])) floor.push([x, z]);
    }
  const deadSet = new Set(deadEnds.map(([x, z]) => idx(x, z)));
  const symbols: Tile[] = [];
  for (let s = 0; s < 6; s++) {
    let bestT: Tile | null = null;
    let bestScore = -Infinity;
    for (const t of floor) {
      let minD = Infinity;
      for (const o of symbols) minD = Math.min(minD, Math.hypot(o[0] - t[0], o[1] - t[1]));
      if (symbols.length === 0) minD = 10;
      const score = Math.min(minD, 12) * 2 + (deadSet.has(idx(t[0], t[1])) ? 6 : 0) + rnd() * 5;
      if (score > bestScore) {
        bestScore = score;
        bestT = t;
      }
    }
    if (bestT) symbols.push(bestT);
  }

  // MatLouz começa no ponto mais distante
  let matSpawn: Tile = [1, 1];
  let far = -1;
  for (let z = 1; z < size - 1; z++)
    for (let x = 1; x < size - 1; x++) {
      const d = dist[idx(x, z)];
      if (d > far) {
        far = d;
        matSpawn = [x, z];
      }
    }

  return { size, grid, spawn, door: { tile: door.tile, inner: door.inner, dir: door.dir }, symbols, matSpawn, deadEnds };
}

export function bfsDistances(grid: Uint8Array, size: number, from: Tile): Int16Array {
  const dist = new Int16Array(size * size).fill(-1);
  const q = new Int32Array(size * size);
  let head = 0;
  let tail = 0;
  const s = from[1] * size + from[0];
  dist[s] = 0;
  q[tail++] = s;
  while (head < tail) {
    const cur = q[head++];
    const x = cur % size;
    const z = (cur / size) | 0;
    const nb = [cur + 1, cur - 1, cur + size, cur - size];
    const ok = [x < size - 1, x > 0, z < size - 1, z > 0];
    for (let i = 0; i < 4; i++) {
      if (!ok[i]) continue;
      const n = nb[i];
      if (grid[n] === 0 && dist[n] < 0) {
        dist[n] = dist[cur] + 1;
        q[tail++] = n;
      }
    }
  }
  return dist;
}

export class MazeWorld {
  readonly data: MazeData;
  readonly size: number;
  doorOpen = false;
  /** objetos do cenário (caixotes, barris...) que bloqueiam jogadores e bots */
  props: { x: number; z: number; r: number }[] = [];

  constructor(data: MazeData) {
    this.data = data;
    this.size = data.size;
  }

  tileOf(x: number, z: number): Tile {
    return [Math.floor(x / TILE), Math.floor(z / TILE)];
  }

  center(t: Tile): { x: number; z: number } {
    return { x: (t[0] + 0.5) * TILE, z: (t[1] + 0.5) * TILE };
  }

  solidTile(tx: number, tz: number): boolean {
    if (tx < 0 || tz < 0 || tx >= this.size || tz >= this.size) return true;
    const v = this.data.grid[tz * this.size + tx];
    if (v === 2) return !this.doorOpen;
    return v === 1;
  }

  isDoorTile(tx: number, tz: number): boolean {
    const [dx, dz] = this.data.door.tile;
    return tx === dx && tz === dz;
  }

  /** empurra um círculo para fora das paredes */
  collide(pos: { x: number; z: number }, r: number) {
    for (let pass = 0; pass < 2; pass++) {
      const [tx, tz] = this.tileOf(pos.x, pos.z);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = tx + dx;
          const nz = tz + dz;
          if (!this.solidTile(nx, nz)) continue;
          const minX = nx * TILE;
          const minZ = nz * TILE;
          const cx = Math.max(minX, Math.min(pos.x, minX + TILE));
          const cz = Math.max(minZ, Math.min(pos.z, minZ + TILE));
          const ddx = pos.x - cx;
          const ddz = pos.z - cz;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 < r * r) {
            if (d2 > 1e-8) {
              const d = Math.sqrt(d2);
              pos.x += (ddx / d) * (r - d);
              pos.z += (ddz / d) * (r - d);
            } else {
              // centro dentro da parede: empurra para o centro do tile atual
              const c = this.center([tx, tz]);
              pos.x += (c.x - pos.x) * 0.5;
              pos.z += (c.z - pos.z) * 0.5;
            }
          }
        }
    }
  }

  collideProps(pos: { x: number; z: number }, r: number) {
    for (const p of this.props) {
      const dx = pos.x - p.x;
      const dz = pos.z - p.z;
      const min = r + p.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        pos.x = p.x + (dx / d) * min;
        pos.z = p.z + (dz / d) * min;
      }
    }
  }

  lineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.ceil(len / 0.3);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const [tx, tz] = this.tileOf(ax + dx * t, az + dz * t);
      if (this.solidTile(tx, tz)) return false;
    }
    return true;
  }

  /** caminho em tiles (BFS), sem o tile de origem */
  path(from: Tile, to: Tile): Tile[] | null {
    const size = this.size;
    const start = from[1] * size + from[0];
    const goal = to[1] * size + to[0];
    if (start === goal) return [];
    const prev = new Int32Array(size * size).fill(-1);
    const q = new Int32Array(size * size);
    let head = 0;
    let tail = 0;
    q[tail++] = start;
    prev[start] = start;
    const walkable = (n: number) => {
      const v = this.data.grid[n];
      return v === 0 || (v === 2 && this.doorOpen);
    };
    while (head < tail) {
      const cur = q[head++];
      if (cur === goal) break;
      const x = cur % size;
      const z = (cur / size) | 0;
      if (x < size - 1 && prev[cur + 1] < 0 && walkable(cur + 1)) (prev[cur + 1] = cur), (q[tail++] = cur + 1);
      if (x > 0 && prev[cur - 1] < 0 && walkable(cur - 1)) (prev[cur - 1] = cur), (q[tail++] = cur - 1);
      if (z < size - 1 && prev[cur + size] < 0 && walkable(cur + size)) (prev[cur + size] = cur), (q[tail++] = cur + size);
      if (z > 0 && prev[cur - size] < 0 && walkable(cur - size)) (prev[cur - size] = cur), (q[tail++] = cur - size);
    }
    if (prev[goal] < 0) return null;
    const out: Tile[] = [];
    let cur = goal;
    while (cur !== start) {
      out.push([cur % size, (cur / size) | 0]);
      cur = prev[cur];
    }
    return out.reverse();
  }

  randomFloor(rnd: () => number = Math.random): Tile {
    for (let i = 0; i < 500; i++) {
      const x = 1 + Math.floor(rnd() * (this.size - 2));
      const z = 1 + Math.floor(rnd() * (this.size - 2));
      if (this.data.grid[z * this.size + x] === 0) return [x, z];
    }
    return this.data.spawn;
  }
}
