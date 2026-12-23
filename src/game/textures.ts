import * as THREE from 'three';
import { mulberry32 } from './maze';

export const PHOTO_PERUANO = 'refs/IMG_2053.PNG';
export const PHOTO_DUENDE = 'refs/IMG_1970.JPG';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return { c, ctx };
}

function toTex(c: HTMLCanvasElement, repeat = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** parede de adobe/pedra suja */
export function wallTexture() {
  const { c, ctx } = canvas(512, 512);
  const rnd = mulberry32(7);
  ctx.fillStyle = '#7a6250';
  ctx.fillRect(0, 0, 512, 512);
  // blocos de pedra
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    const h = 512 / rows;
    let x = r % 2 ? -40 : 0;
    while (x < 512) {
      const w = 70 + rnd() * 70;
      const l = 42 + rnd() * 20;
      ctx.fillStyle = `hsl(${20 + rnd() * 15}, ${18 + rnd() * 14}%, ${l}%)`;
      ctx.fillRect(x + 3, r * h + 3, w - 6, h - 6);
      x += w;
    }
  }
  // sujeira, manchas e rachaduras
  for (let i = 0; i < 2500; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.25})`;
    ctx.fillRect(rnd() * 512, rnd() * 512, 2 + rnd() * 4, 2 + rnd() * 4);
  }
  for (let i = 0; i < 14; i++) {
    const g = ctx.createRadialGradient(rnd() * 512, rnd() * 512, 0, rnd() * 512, rnd() * 512, 60 + rnd() * 120);
    g.addColorStop(0, 'rgba(20,8,4,0.45)');
    g.addColorStop(1, 'rgba(20,8,4,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  }
  ctx.strokeStyle = 'rgba(10,5,3,0.6)';
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    let x = rnd() * 512;
    let y = rnd() * 512;
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rnd() - 0.5) * 40;
      y += rnd() * 30;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // faixa tecida andina na parte de baixo
  const bandY = 440;
  const cols = ['#7a1010', '#b8860b', '#1f4f7a', '#2f6b2f', '#7a2a6b'];
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = cols[i];
    ctx.globalAlpha = 0.55;
    ctx.fillRect(0, bandY + i * 7, 512, 6);
  }
  ctx.globalAlpha = 0.6;
  ctx.fillStyle = '#d9c9a0';
  for (let x = 0; x < 512; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, bandY + 18);
    ctx.lineTo(x + 16, bandY + 4);
    ctx.lineTo(x + 32, bandY + 18);
    ctx.lineTo(x + 16, bandY + 32);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return toTex(c);
}

export function floorTexture() {
  const { c, ctx } = canvas(512, 512);
  const rnd = mulberry32(11);
  ctx.fillStyle = '#4a4038';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      ctx.fillStyle = `hsl(25, 14%, ${24 + rnd() * 12}%)`;
      ctx.fillRect(x * 128 + 2, y * 128 + 2, 124, 124);
    }
  for (let i = 0; i < 4000; i++) {
    ctx.fillStyle = `rgba(${rnd() > 0.5 ? '0,0,0' : '90,70,50'},${rnd() * 0.25})`;
    ctx.fillRect(rnd() * 512, rnd() * 512, 2, 2);
  }
  // manchas escuras
  for (let i = 0; i < 6; i++) {
    const x = rnd() * 512;
    const y = rnd() * 512;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 40 + rnd() * 60);
    g.addColorStop(0, 'rgba(40,0,0,0.5)');
    g.addColorStop(1, 'rgba(40,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  }
  return toTex(c);
}

export function ceilingTexture() {
  const { c, ctx } = canvas(256, 256);
  const rnd = mulberry32(3);
  ctx.fillStyle = '#3a322a';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2000; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.4})`;
    ctx.fillRect(rnd() * 256, rnd() * 256, 3, 3);
  }
  ctx.strokeStyle = '#0d0a08';
  ctx.lineWidth = 8;
  for (let x = 0; x <= 256; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  return toTex(c);
}

/** desenhos andinos estranhos pintados nas paredes */
export function andeanDecals(): THREE.CanvasTexture[] {
  const out: THREE.CanvasTexture[] = [];
  const paint = (draw: (ctx: CanvasRenderingContext2D) => void) => {
    const { c, ctx } = canvas(256, 256);
    ctx.clearRect(0, 0, 256, 256);
    ctx.strokeStyle = ctx.fillStyle = 'rgba(150,20,15,0.85)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    draw(ctx);
    const t = toTex(c);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    out.push(t);
  };
  // lhama
  paint((ctx) => {
    ctx.fillStyle = 'rgba(220,210,180,0.8)';
    ctx.fillRect(70, 110, 110, 50);
    ctx.fillRect(160, 50, 22, 70);
    ctx.fillRect(160, 40, 40, 20);
    ctx.fillRect(165, 25, 7, 18);
    ctx.fillRect(180, 25, 7, 18);
    for (const x of [75, 100, 145, 168]) ctx.fillRect(x, 155, 10, 50);
    ctx.fillStyle = 'rgba(150,0,0,0.9)';
    ctx.fillRect(185, 47, 5, 5);
  });
  // chakana (cruz andina)
  paint((ctx) => {
    ctx.beginPath();
    const s = 26;
    const cx = 128;
    const cy = 128;
    const pts = [
      [-1, -3], [1, -3], [1, -2], [2, -2], [2, -1], [3, -1], [3, 1], [2, 1], [2, 2], [1, 2], [1, 3],
      [-1, 3], [-1, 2], [-2, 2], [-2, 1], [-3, 1], [-3, -1], [-2, -1], [-2, -2], [-1, -2],
    ];
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(cx + x * s, cy + y * s) : ctx.moveTo(cx + x * s, cy + y * s)));
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.stroke();
  });
  // sol inca com olhos
  paint((ctx) => {
    ctx.beginPath();
    ctx.arc(128, 128, 45, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(a) * 55, 128 + Math.sin(a) * 55);
      ctx.lineTo(128 + Math.cos(a) * (i % 2 ? 80 : 100), 128 + Math.sin(a) * (i % 2 ? 80 : 100));
      ctx.stroke();
    }
    ctx.fillRect(108, 115, 10, 10);
    ctx.fillRect(138, 115, 10, 10);
    ctx.beginPath();
    ctx.arc(128, 140, 15, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
  });
  // flauta de pã
  paint((ctx) => {
    ctx.fillStyle = 'rgba(200,160,90,0.8)';
    for (let i = 0; i < 8; i++) ctx.fillRect(50 + i * 20, 40, 14, 170 - i * 14);
    ctx.fillStyle = 'rgba(150,20,15,0.85)';
    ctx.fillRect(45, 70, 165, 16);
  });
  // escrita
  paint((ctx) => {
    ctx.font = 'bold 34px serif';
    ctx.textAlign = 'center';
    ctx.fillText('Ó O', 128, 90);
    ctx.fillText('MATHEUS', 128, 135);
    ctx.fillText('CORRENDO', 128, 180);
    for (let i = 0; i < 6; i++) ctx.fillRect(60 + i * 25, 185, 4, 20 + i * 7);
  });
  // espiral e mãos
  paint((ctx) => {
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 8; a += 0.1) {
      const r = a * 4;
      ctx.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r);
    }
    ctx.stroke();
  });
  paint((ctx) => {
    ctx.font = 'bold 30px serif';
    ctx.textAlign = 'center';
    ctx.fillText('FOGE', 128, 110);
    ctx.fillText('DO MATLOUZ', 128, 150);
  });
  return out;
}

/** carrega as fotos de referência */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('falha ao carregar ' + src));
    img.src = src;
  });
}

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** recorta uma região da foto; com `oval`, aplica máscara elíptica suave */
export function cropTexture(img: HTMLImageElement, crop: Crop, opts: { oval?: boolean; size?: number; tint?: string } = {}) {
  const size = opts.size ?? 512;
  const aspect = crop.w / crop.h;
  const w = aspect >= 1 ? size : Math.round(size * aspect);
  const h = aspect >= 1 ? Math.round(size / aspect) : size;
  const { c, ctx } = canvas(w, h);
  ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
  if (opts.tint) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = opts.tint;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (opts.oval) {
    ctx.globalCompositeOperation = 'destination-in';
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(w / 2, h / 2);
    const g = ctx.createRadialGradient(0, 0, 0.72, 0, 0, 1);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1.5, -1.5, 3, 3);
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return { texture: t, canvas: c };
}

/** placa com nome flutuante */
export function nameSprite(text: string, color: string) {
  const { c, ctx } = canvas(256, 64);
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  const w = Math.min(250, ctx.measureText(text).width + 24);
  ctx.fillRect(128 - w / 2, 10, w, 44);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false }));
  sprite.scale.set(1.6, 0.4, 1);
  return sprite;
}

export function glowSprite(color: string) {
  const { c, ctx } = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, color);
  g.addColorStop(0.3, color.replace('1)', '0.45)'));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
  );
  return s;
}

/** tecido andino listrado procedural (lateral/costas do poncho) */
export function weaveTexture(seed = 5) {
  const { c, ctx } = canvas(256, 256);
  const rnd = mulberry32(seed);
  const palette = ['#8b1a1a', '#c0392b', '#e67e22', '#f1c40f', '#27ae60', '#2471a3', '#7d3c98', '#5b2c1d', '#e8dcc0'];
  let y = 0;
  while (y < 256) {
    const h = 4 + Math.floor(rnd() * 14);
    ctx.fillStyle = palette[Math.floor(rnd() * palette.length)];
    ctx.fillRect(0, y, 256, h);
    if (h > 10) {
      ctx.fillStyle = palette[Math.floor(rnd() * palette.length)];
      for (let x = 0; x < 256; x += 12) {
        ctx.beginPath();
        ctx.moveTo(x, y + h / 2);
        ctx.lineTo(x + 6, y + 2);
        ctx.lineTo(x + 12, y + h / 2);
        ctx.lineTo(x + 6, y + h - 2);
        ctx.fill();
      }
    }
    y += h;
  }
  for (let i = 0; i < 3000; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.18})`;
    ctx.fillRect(rnd() * 256, rnd() * 256, 1, 2);
  }
  return toTex(c);
}

export function hairTexture() {
  const { c, ctx } = canvas(128, 128);
  const rnd = mulberry32(9);
  ctx.fillStyle = '#1c120c';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#3a2618';
  ctx.lineWidth = 2;
  for (let i = 0; i < 180; i++) {
    ctx.beginPath();
    ctx.arc(rnd() * 128, rnd() * 128, 2 + rnd() * 4, rnd() * 6, rnd() * 6 + 3);
    ctx.stroke();
  }
  return toTex(c);
}
