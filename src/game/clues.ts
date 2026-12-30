import * as THREE from 'three';
import { bfsDistances, mulberry32, TILE, type MazeWorld } from './maze';
import { NOTE_COOP, NOTES, PHOTO_CAPTIONS } from './story';

// Bilhetes e fotos presos nas paredes: contam a história pelo cenário.

export interface Clue {
  id: number;
  kind: 'bilhete' | 'foto';
  text: string;
  /** imagem da foto, para mostrar de perto */
  image?: string;
  x: number;
  z: number;
}

const HAND = '"Bradley Hand", "Segoe Print", "Comic Sans MS", cursive';

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext('2d')! };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxW) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function noteCanvas(text: string, rnd: () => number) {
  const { c, ctx } = makeCanvas(384, 480);
  ctx.fillStyle = '#d8c79c';
  ctx.fillRect(0, 0, 384, 480);
  for (let i = 0; i < 9; i++) {
    const x = rnd() * 384;
    const y = rnd() * 480;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 40 + rnd() * 110);
    g.addColorStop(0, 'rgba(95,55,20,0.28)');
    g.addColorStop(1, 'rgba(95,55,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 384, 480);
  }
  ctx.fillStyle = '#2a1a12';
  ctx.font = `32px ${HAND}`;
  ctx.textBaseline = 'top';
  wrap(ctx, text, 320).forEach((l, i) => ctx.fillText(l, 32 + rnd() * 5, 40 + i * 43 + rnd() * 5));
  return c;
}

/** grupo de amigos e entrada do labirinto: silhuetas desenhadas */
function drawGroup(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#d9b98a');
  sky.addColorStop(1, '#8c6a48');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#6b4f38';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.62);
  ctx.lineTo(w * 0.25, h * 0.2);
  ctx.lineTo(w * 0.45, h * 0.52);
  ctx.lineTo(w * 0.72, h * 0.12);
  ctx.lineTo(w, h * 0.58);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    const x = w * (0.14 + i * 0.145);
    const top = h * (0.46 + (i % 3) * 0.035);
    ctx.fillStyle = '#23170f';
    ctx.beginPath();
    ctx.arc(x, top, w * 0.042, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, top + h * 0.27, w * 0.062, h * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawEntrance(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#93734f';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#4b3524';
  ctx.lineWidth = 4;
  const rows = 8;
  for (let r = 0; r < rows; r++)
    for (let x = r % 2 ? -30 : 0; x < w; x += 74) ctx.strokeRect(x, (r * h) / rows, 74, h / rows);
  ctx.fillStyle = '#0a0605';
  ctx.beginPath();
  ctx.moveTo(w * 0.27, h);
  ctx.lineTo(w * 0.34, h * 0.24);
  ctx.lineTo(w * 0.66, h * 0.24);
  ctx.lineTo(w * 0.73, h);
  ctx.fill();
  // dois olhos lá no fundo
  ctx.fillStyle = '#c23a20';
  for (const x of [0.475, 0.525]) {
    ctx.beginPath();
    ctx.arc(w * x, h * 0.55, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function photoCanvas(caption: string, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
  const { c, ctx } = makeCanvas(400, 460);
  ctx.fillStyle = '#e4dbc6';
  ctx.fillRect(0, 0, 400, 460);
  const inner = makeCanvas(360, 350);
  draw(inner.ctx, 360, 350);
  // foto antiga: tom sépia e bordas escuras
  inner.ctx.globalCompositeOperation = 'multiply';
  inner.ctx.fillStyle = '#d8b88c';
  inner.ctx.fillRect(0, 0, 360, 350);
  const v = inner.ctx.createRadialGradient(180, 175, 90, 180, 175, 260);
  v.addColorStop(0, 'rgba(255,255,255,1)');
  v.addColorStop(1, 'rgba(60,35,20,1)');
  inner.ctx.fillStyle = v;
  inner.ctx.fillRect(0, 0, 360, 350);
  ctx.drawImage(inner.c, 20, 20);
  ctx.fillStyle = '#2a1a12';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `23px ${HAND}`;
  const lines = wrap(ctx, caption, 360);
  lines.forEach((l, i) => ctx.fillText(l, 200, 415 + (i - (lines.length - 1) / 2) * 27));
  return c;
}

/** espalha as pistas; usa a seed da partida para todos verem as mesmas nos mesmos lugares */
export function placeClues(
  scene: THREE.Scene,
  world: MazeWorld,
  photos: { peruano: HTMLImageElement; duende: HTMLCanvasElement },
  seed: number,
  coop: boolean,
): Clue[] {
  const rnd = mulberry32(seed ^ 0x51f15e);
  const { grid, size, spawn, symbols, door } = world.data;

  const items: { kind: Clue['kind']; text: string; canvas: HTMLCanvasElement }[] = [];
  const photo = (text: string, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) =>
    items.push({ kind: 'foto', text, canvas: photoCanvas(text, draw) });
  const note = (text: string) => items.push({ kind: 'bilhete', text, canvas: noteCanvas(text, rnd) });
  // da mais perto do início para a mais longe: a ordem conta a história
  photo(PHOTO_CAPTIONS.grupo, drawGroup);
  note(NOTES[0]);
  if (coop) note(NOTE_COOP);
  photo(PHOTO_CAPTIONS.entrada, drawEntrance);
  note(NOTES[1]);
  note(NOTES[2]);
  photo(PHOTO_CAPTIONS.poncho, (ctx, w, h) => {
    const im = photos.peruano;
    const side = im.width * 0.9;
    ctx.drawImage(im, im.width - side, 0, side, (side * h) / w, 0, 0, w, h);
  });
  note(NOTES[4]);
  note(NOTES[3]);
  note(NOTES[5]);
  photo(PHOTO_CAPTIONS.duende, (ctx, w, h) => {
    const im = photos.duende;
    ctx.drawImage(im, 0, 0, im.width, (im.width * h) / w, 0, 0, w, h);
  });

  // faces de parede disponíveis, da mais perto à mais longe do início
  const dist = bfsDistances(grid, size, spawn);
  const busy = new Set([...symbols, door.inner].map(([x, z]) => z * size + x));
  const faces: { x: number; z: number; dx: number; dz: number; d: number }[] = [];
  for (let z = 1; z < size - 1; z++)
    for (let x = 1; x < size - 1; x++) {
      const d = dist[z * size + x];
      if (d < 0 || busy.has(z * size + x)) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
        if (grid[(z + dz) * size + x + dx] === 1) faces.push({ x, z, dx, dz, d });
    }
  const maxD = Math.max(...faces.map((f) => f.d));

  const clues: Clue[] = [];
  const geo = new THREE.PlaneGeometry(1, 1);
  items.forEach((it, i) => {
    const want = 2 + (i / items.length) * maxD * 0.85;
    let best = faces[0];
    let bestScore = Infinity;
    for (const f of faces) {
      const c = world.center([f.x, f.z]);
      let near = Infinity;
      for (const o of clues) near = Math.min(near, Math.hypot(o.x - c.x, o.z - c.z));
      const score = Math.abs(f.d - want) + (near < TILE * 3 ? 30 : 0) + rnd() * 3;
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
    }
    const c = world.center([best.x, best.z]);
    // deslocado do meio da parede: ali ficam as mantas e os postes de madeira
    const along = (rnd() < 0.5 ? -1 : 1) * 0.92;
    const x = c.x + best.dx * (TILE / 2 - 0.03) + (best.dz !== 0 ? along : 0);
    const z = c.z + best.dz * (TILE / 2 - 0.03) + (best.dx !== 0 ? along : 0);
    const tex = new THREE.CanvasTexture(it.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mesh = new THREE.Mesh(
      geo,
      // escurecido para a lanterna não estourar o papel; um pouco de brilho próprio para notar de longe
      new THREE.MeshStandardMaterial({ map: tex, color: 0x6e6860, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.95 }),
    );
    const h = 0.56;
    mesh.scale.set((h * it.canvas.width) / it.canvas.height, h, 1);
    mesh.position.set(x, 1.55, z);
    mesh.rotation.y = Math.atan2(-best.dx, -best.dz);
    mesh.rotation.z = (rnd() - 0.5) * 0.16;
    scene.add(mesh);
    clues.push({ id: i, kind: it.kind, text: it.text, image: it.kind === 'foto' ? it.canvas.toDataURL('image/jpeg', 0.85) : undefined, x, z });
  });
  return clues;
}
