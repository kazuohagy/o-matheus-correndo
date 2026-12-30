import * as THREE from 'three';
import { TILE } from './maze';
import { INTRO_LINES, INTRO_SECS } from './story';
import type { PlayerAvatar } from './avatars';

// Cena de abertura, feita com o próprio cenário do jogo:
// os amigos entram, seguem pelo corredor e encontram o MatLouz de costas.

const T_BEHIND = 5.4;
const T_MAT = 10.8;
const T_FACE = 13.9;
const T_TURN = 14.7;

export interface IntroStage {
  camera: THREE.PerspectiveCamera;
  /** centro da sala inicial */
  x: number;
  z: number;
  /** ângulo de visão do jogador (o corredor mais aberto) */
  yaw: number;
  /** tiles livres em linha reta nesse corredor */
  len: number;
  cast: PlayerAvatar[];
  mat: THREE.Object3D;
  matGlow: THREE.PointLight;
  flashlight: THREE.SpotLight;
}

export function introCaption(t: number) {
  let text = '';
  for (const l of INTRO_LINES) if (t >= l.at) text = l.text;
  return text;
}

/** posiciona câmera e elenco no instante t; diz se o MatLouz já se virou */
export function playIntro(s: IntroStage, t: number, dt: number): { turned: boolean } {
  const fx = -Math.sin(s.yaw);
  const fz = -Math.cos(s.yaw);
  const rx = -fz;
  const rz = fx;
  const at = (f: number, r: number, y: number) => new THREE.Vector3(s.x + fx * f + rx * r, y, s.z + fz * f + rz * r);

  // amigos em duas fileiras, andando para a frente
  const walk = -5.4 + Math.min(t, T_MAT) * 0.62;
  s.cast.forEach((a, i) => {
    const p = at(walk - Math.floor(i / 2) * 1.3, s.cast.length === 1 ? 0 : i % 2 ? 0.65 : -0.65, 0);
    a.root.position.copy(p);
    a.root.rotation.y = Math.atan2(fx, fz) + Math.sin(t * 0.9 + i * 2) * 0.25;
    a.update(dt, t < T_MAT ? 2.2 : 0, 0, true, 0);
    a.root.visible = t < T_MAT;
    a.label.visible = false;
    // de frente, o cone de luz cobriria a câmera inteira
    if (t < T_BEHIND) a.beam.visible = false;
  });

  const matF = Math.max(4.5, Math.min(s.len * TILE - 0.8, 12));
  const mp = at(matF, 0, 0);
  s.mat.position.copy(mp);
  const turned = t >= T_TURN;
  // de costas; depois se vira de uma vez para a câmera
  const k = THREE.MathUtils.smoothstep(t, T_TURN, T_TURN + 0.35);
  s.mat.rotation.set(0, Math.atan2(fx, fz) + Math.PI * k, 0);
  s.mat.visible = t >= T_MAT;
  s.matGlow.position.set(mp.x - fx * 0.8, 2.2, mp.z - fz * 0.8);
  s.matGlow.intensity = t < T_MAT ? 0 : turned ? 5 : 1.6;

  let torch = 0;
  if (t < T_BEHIND) {
    // de frente, câmera baixa: as lanternas vêm chegando
    s.camera.position.copy(at(0.6 - t * 0.1, 2.6, 0.8));
    s.camera.lookAt(at(walk - 0.4, 0, 1.2));
    torch = 3; // luz de apoio, só para os amigos aparecerem
  } else if (t < T_MAT) {
    // por trás deles, olhando o corredor escuro
    s.camera.position.copy(at(walk - 4.2, 0.2, 2.15));
    s.camera.lookAt(at(walk + 5, 0, 1.1));
    torch = 2.5;
  } else if (t < T_FACE) {
    // o MatLouz de costas, a lanterna falhando
    const q = (t - T_MAT) / (T_FACE - T_MAT);
    s.camera.position.copy(at(matF - 5.2 + q * 1.5, 0.15, 1.55));
    s.camera.lookAt(at(matF, 0, 1.3));
    torch = Math.random() < 0.15 ? 1 : 8;
  } else {
    const q = (t - T_FACE) / (INTRO_SECS - T_FACE);
    s.camera.position.copy(at(matF - 2.1 + q * 0.7, 0, 1.6));
    s.camera.lookAt(at(matF, 0, 1.55));
    torch = Math.random() < 0.2 ? 0.5 : 5;
  }
  s.flashlight.intensity = torch;
  return { turned };
}
