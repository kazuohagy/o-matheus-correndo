#!/usr/bin/env node
/**
 * Geração automática dos modelos 3D do MatLouz a partir das DUAS fotos de referência.
 *
 *   referencias/IMG_2053.PNG  -> public/models/matlouz-peruano.glb  (poncho, chullo, flauta de pã)
 *   referencias/IMG_1970.JPG  -> public/models/matlouz-duende.glb   (fantasia verde de duende)
 *
 * Roda sozinho antes de `npm run dev` e `npm run build` (predev/prebuild).
 * - Com MESHY_API_KEY ou TRIPO_API_KEY (no ambiente ou num arquivo .env), envia as fotos
 *   para a API de imagem-para-3D, espera o resultado e salva o .glb.
 * - Sem chave (ou se a API falhar), NÃO trava nada: o jogo usa o fallback em Three.js
 *   com as duas fotos reais como textura no personagem articulado e no jumpscare.
 * Sempre termina com código 0, para nunca impedir o jogo de abrir.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modelsDir = path.join(root, 'public', 'models');
const manifestPath = path.join(modelsDir, 'manifest.json');
const force = process.argv.includes('--force');

const JOBS = [
  { key: 'peruano', photo: 'IMG_2053.PNG', mime: 'image/png', out: 'matlouz-peruano.glb' },
  { key: 'duende', photo: 'IMG_1970.JPG', mime: 'image/jpeg', out: 'matlouz-duende.glb' },
];

function loadDotEnv() {
  const envFile = path.join(root, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

function findPhoto(name) {
  for (const dir of ['referencias', 'public/refs', '.']) {
    const p = path.join(root, dir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function writeManifest() {
  fs.mkdirSync(modelsDir, { recursive: true });
  const models = {};
  for (const job of JOBS) {
    const file = path.join(modelsDir, job.out);
    // um .glb válido começa com "glTF"
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) {
      const head = Buffer.alloc(4);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, head, 0, 4, 0);
      fs.closeSync(fd);
      if (head.toString('ascii') === 'glTF') models[job.key] = `models/${job.out}`;
    }
  }
  fs.writeFileSync(manifestPath, JSON.stringify({ models }, null, 2) + '\n');
  return models;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function viaMeshy(job, photoPath, apiKey) {
  const b64 = fs.readFileSync(photoPath).toString('base64');
  const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  const create = await fetch('https://api.meshy.ai/openapi/v1/image-to-3d', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      image_url: `data:${job.mime};base64,${b64}`,
      should_texture: true,
      enable_pbr: false,
      should_remesh: true,
      target_polycount: 30000,
    }),
  });
  if (!create.ok) throw new Error(`Meshy create ${create.status}: ${await create.text()}`);
  const { result: taskId } = await create.json();
  console.log(`  [meshy] tarefa ${taskId} criada, aguardando...`);
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    await sleep(8000);
    const poll = await fetch(`https://api.meshy.ai/openapi/v1/image-to-3d/${taskId}`, { headers });
    if (!poll.ok) continue;
    const data = await poll.json();
    process.stdout.write(`  [meshy] ${data.status} ${data.progress ?? ''}%\r`);
    if (data.status === 'SUCCEEDED' && data.model_urls?.glb) {
      await download(data.model_urls.glb, path.join(modelsDir, job.out));
      console.log(`\n  [meshy] salvo ${job.out}`);
      return;
    }
    if (data.status === 'FAILED' || data.status === 'CANCELED') throw new Error(`Meshy ${data.status}`);
  }
  throw new Error('Meshy: tempo esgotado');
}

async function viaTripo(job, photoPath, apiKey) {
  const auth = { Authorization: `Bearer ${apiKey}` };
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(photoPath)], { type: job.mime }), job.photo);
  const up = await fetch('https://api.tripo3d.ai/v2/openapi/upload', { method: 'POST', headers: auth, body: form });
  if (!up.ok) throw new Error(`Tripo upload ${up.status}: ${await up.text()}`);
  const token = (await up.json()).data.image_token;
  const task = await fetch('https://api.tripo3d.ai/v2/openapi/task', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'image_to_model',
      file: { type: job.mime === 'image/png' ? 'png' : 'jpg', file_token: token },
    }),
  });
  if (!task.ok) throw new Error(`Tripo task ${task.status}: ${await task.text()}`);
  const taskId = (await task.json()).data.task_id;
  console.log(`  [tripo] tarefa ${taskId} criada, aguardando...`);
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    await sleep(8000);
    const poll = await fetch(`https://api.tripo3d.ai/v2/openapi/task/${taskId}`, { headers: auth });
    if (!poll.ok) continue;
    const { data } = await poll.json();
    process.stdout.write(`  [tripo] ${data.status} ${data.progress ?? ''}%\r`);
    if (data.status === 'success') {
      const url = data.output?.pbr_model || data.output?.model || data.output?.base_model;
      if (!url) throw new Error('Tripo: sem URL de modelo');
      await download(url, path.join(modelsDir, job.out));
      console.log(`\n  [tripo] salvo ${job.out}`);
      return;
    }
    if (['failed', 'cancelled', 'banned', 'expired'].includes(data.status)) throw new Error(`Tripo ${data.status}`);
  }
  throw new Error('Tripo: tempo esgotado');
}

async function main() {
  loadDotEnv();
  fs.mkdirSync(modelsDir, { recursive: true });
  const existing = writeManifest();
  const meshy = process.env.MESHY_API_KEY;
  const tripo = process.env.TRIPO_API_KEY;

  const pending = JOBS.filter((j) => force || !existing[j.key]);
  if (pending.length === 0) {
    console.log('[modelos] matlouz-peruano.glb e matlouz-duende.glb já existem.');
    return;
  }
  if (!meshy && !tripo) {
    for (const j of JOBS)
      console.log(
        existing[j.key]
          ? `[modelos] ${j.key}: usando ${j.out}`
          : `[modelos] ${j.key}: sem .glb e sem MESHY_API_KEY/TRIPO_API_KEY -> fallback em Three.js com a foto ${j.photo}`,
      );
    return;
  }
  for (const job of pending) {
    const photo = findPhoto(job.photo);
    if (!photo) {
      console.log(`[modelos] foto ${job.photo} não encontrada, pulando.`);
      continue;
    }
    console.log(`[modelos] gerando ${job.out} a partir de ${job.photo}...`);
    try {
      if (meshy) await viaMeshy(job, photo, meshy);
      else await viaTripo(job, photo, tripo);
    } catch (err) {
      console.log(`\n[modelos] falhou (${err.message}). O jogo usa o fallback com as fotos para "${job.key}".`);
    }
  }
  const final = writeManifest();
  console.log('[modelos] manifest:', JSON.stringify(final));
}

main().catch((err) => {
  console.log('[modelos] erro inesperado, seguindo com fallback:', err?.message ?? err);
  try {
    writeManifest();
  } catch {
    /* ignora */
  }
});
