#!/usr/bin/env node
/**
 * Baixa texturas PBR e modelos 3D do Poly Haven (todos CC0 / domínio público) e converte
 * para formatos leves para o navegador:
 *   - texturas -> public/assets/textures/<nome>_{diff,nor,arm}.webp
 *   - modelos  -> public/assets/models/<nome>.glb (meshopt + WebP, via glTF-Transform)
 *
 * Uso: node scripts/download-assets.mjs   (os arquivos já vêm no repositório; só precisa rodar para refazer)
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const texDir = path.join(root, 'public/assets/textures');
const modelDir = path.join(root, 'public/assets/models');
const UA = { 'User-Agent': 'o-matheus-correndo-asset-script' };

// [id do Poly Haven, nome local, resolução de origem, tamanho final]
const TEXTURES = [
  ['japanese_stone_wall', 'wall_stone', '2k', 2048],
  ['broken_wall', 'wall_broken', '2k', 2048],
  ['clay_plaster', 'wall_plaster', '2k', 1024],
  ['cobblestone_floor_001', 'floor', '2k', 2048],
  ['dark_wooden_planks', 'ceiling', '1k', 1024],
  ['brown_planks_04', 'wood', '1k', 1024],
];

const MODELS = [
  ['wooden_crate_01', 'crate'],
  ['wine_barrel_01', 'barrel'],
  ['antique_ceramic_vase_01', 'vase'],
  ['ceramic_vase_02', 'vase2'],
  ['wooden_bucket_01', 'bucket'],
  ['WoodenChair_01', 'chair'],
  ['wooden_candlestick', 'candlestick'],
  ['boulder_01', 'boulder'],
];

async function json(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function bytes(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function textures() {
  fs.mkdirSync(texDir, { recursive: true });
  for (const [id, name, res, size] of TEXTURES) {
    const files = await json(`https://api.polyhaven.com/files/${id}`);
    const maps = { diff: files.Diffuse, nor: files.nor_gl, arm: files.arm };
    for (const [kind, entry] of Object.entries(maps)) {
      const out = path.join(texDir, `${name}_${kind}.webp`);
      if (fs.existsSync(out)) continue;
      const url = entry[res].jpg.url;
      const buf = await bytes(url);
      await sharp(buf)
        .resize(size, size)
        .webp({ quality: kind === 'nor' ? 90 : 80 })
        .toFile(out);
      console.log('textura', path.basename(out), Math.round(fs.statSync(out).size / 1024), 'KB');
    }
  }
}

async function models() {
  fs.mkdirSync(modelDir, { recursive: true });
  const cli = path.join(root, 'node_modules/.bin/gltf-transform');
  for (const [id, name] of MODELS) {
    const out = path.join(modelDir, `${name}.glb`);
    if (fs.existsSync(out)) continue;
    const files = await json(`https://api.polyhaven.com/files/${id}`);
    const g = files.gltf['1k'].gltf;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-'));
    const gltfPath = path.join(tmp, `${id}.gltf`);
    fs.writeFileSync(gltfPath, await bytes(g.url));
    for (const [rel, inc] of Object.entries(g.include ?? {})) {
      const p = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, await bytes(inc.url));
    }
    execFileSync(cli, [
      'optimize', gltfPath, out,
      '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '1024',
      '--simplify', 'true', '--simplify-ratio', '0.5', '--simplify-error', '0.001',
    ], { stdio: 'ignore' });
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('modelo', `${name}.glb`, Math.round(fs.statSync(out).size / 1024), 'KB');
  }
}

await textures();
await models();
fs.writeFileSync(
  path.join(root, 'public/assets/CREDITS.md'),
  `# Créditos dos assets\n\nTexturas e modelos do [Poly Haven](https://polyhaven.com), licença CC0 (domínio público).\n\n` +
    TEXTURES.map(([id, n]) => `- Textura \`${n}\`: https://polyhaven.com/a/${id}`).join('\n') +
    '\n' +
    MODELS.map(([id, n]) => `- Modelo \`${n}\`: https://polyhaven.com/a/${id}`).join('\n') +
    '\n',
);
console.log('pronto');
