// Áudio 100% procedural via Web Audio API (nenhum arquivo de som)

const A4 = 440;
const note = (semi: number) => A4 * Math.pow(2, semi / 12);
// pentatônica menor de Lá (andina): A C D E G
const SCALE = [-12, -9, -7, -5, -2, 0, 3, 5, 7, 10, 12, 15];
// frase original da "flauta do MatLouz" (índices na escala, duração em batidas)
const PHRASE: [number, number][] = [
  [7, 1], [6, 0.5], [5, 0.5], [3, 1], [5, 1.5], [6, 0.5], [7, 1], [9, 1], [7, 2],
  [6, 0.5], [5, 0.5], [3, 1], [2, 1], [3, 1.5], [5, 0.5], [3, 3],
];

function makeDistortion(amount: number) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * 2 - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private noiseBuf!: AudioBuffer;
  private droneGain!: GainNode;
  private droneFilter!: BiquadFilterNode;
  private windFilter!: BiquadFilterNode;
  private nextBeat = 0;
  private danger = 0;
  private fluteNext = 0;
  private fluteIdx = 0;
  private matDist = 99;
  private matPan = 0;
  private matChasing = false;
  private fury = 0;
  private lastSpeech = 0;
  private distCurve = makeDistortion(60);
  muted = false;

  init() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);

    // ruído branco reutilizável
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // drone grave
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.07;
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 180;
    this.droneFilter.connect(this.droneGain).connect(this.master);
    for (const f of [55, 55.7, 82.4]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(this.droneFilter);
      o.start();
    }
    // vento nos corredores
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuf;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 400;
    this.windFilter.Q.value = 1.2;
    const wg = ctx.createGain();
    wg.gain.value = 0.05;
    wind.connect(this.windFilter).connect(wg).connect(this.master);
    wind.start();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.08;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 250;
    lfo.connect(lfoG).connect(this.windFilter.frequency);
    lfo.start();
    this.nextBeat = ctx.currentTime + 0.5;
    this.fluteNext = ctx.currentTime + 2;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  private noise(t: number, dur: number, freq: number, q: number, gain: number, pan = 0, type: BiquadFilterType = 'bandpass') {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(f).connect(g).connect(p).connect(this.sfx);
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  private thump(t: number, f0: number, f1: number, dur: number, gain: number, pan = 0) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    o.connect(g).connect(p).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** nota de flauta de pã: seno + sopro, com vibrato e distorção opcional */
  private flute(t: number, freq: number, dur: number, gain: number, pan: number, distort: number) {
    const ctx = this.ctx!;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(gain, t + 0.06);
    out.gain.setValueAtTime(gain * 0.8, t + dur * 0.7);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.15);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    let chainEnd: AudioNode = out;
    if (distort > 0) {
      const ws = ctx.createWaveShaper();
      ws.curve = this.distCurve;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2500;
      out.connect(ws).connect(lp);
      chainEnd = lp;
    }
    chainEnd.connect(p).connect(this.sfx);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq * (1 + distort * 0.03);
    const g2 = ctx.createGain();
    g2.gain.value = 0.25 + distort * 0.3;
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.5 + distort * 4;
    const vg = ctx.createGain();
    vg.gain.value = freq * (0.008 + distort * 0.03);
    vib.connect(vg);
    vg.connect(o.frequency);
    vg.connect(o2.frequency);
    // queda de afinação sinistra na fúria
    if (distort > 0.5) o.frequency.linearRampToValueAtTime(freq * 0.94, t + dur);
    o.connect(out);
    o2.connect(g2).connect(out);
    for (const n of [o, o2, vib]) {
      n.start(t);
      n.stop(t + dur + 0.2);
    }
    // sopro
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq * 2;
    bp.Q.value = 3;
    const bg = ctx.createGain();
    bg.gain.value = 0.35;
    src.connect(bp).connect(bg).connect(out);
    src.start(t, Math.random(), dur + 0.2);
  }

  /** chamado todo frame */
  update(opts: { danger: number; matDist: number; matPan: number; chasing: boolean; fury: number }) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.danger = opts.danger;
    this.matDist = opts.matDist;
    this.matPan = opts.matPan;
    this.matChasing = opts.chasing;
    this.fury = opts.fury;
    const now = ctx.currentTime;
    // drone fica mais agudo e alto com a fúria
    this.droneFilter.frequency.setTargetAtTime(180 + this.fury * 60 + this.danger * 300, now, 0.3);
    this.droneGain.gain.setTargetAtTime(0.06 + this.danger * 0.08, now, 0.3);

    // batimento cardíaco
    if (now >= this.nextBeat - 0.05) {
      const bpm = 60 + this.danger * 100 + this.fury * 4;
      const interval = 60 / bpm;
      const vol = 0.12 + this.danger * 0.5;
      const t = Math.max(now, this.nextBeat);
      this.thump(t, 70, 38, 0.18, vol);
      this.thump(t + interval * 0.32, 60, 34, 0.16, vol * 0.7);
      this.nextBeat = t + interval;
    }

    // melodia da flauta de pã vindo do MatLouz
    if (now >= this.fluteNext - 0.05) {
      const [idx, beats] = PHRASE[this.fluteIdx % PHRASE.length];
      this.fluteIdx++;
      const tempo = this.matChasing ? 0.17 : 0.34 - this.fury * 0.015;
      const dur = beats * tempo;
      // de longe ainda se ouve um fio da flauta, sempre do lado certo
      const audible = Math.max(0.3, 1 - this.matDist / 32);
      if (audible > 0.01) {
        const semi = SCALE[Math.min(SCALE.length - 1, idx + (this.matChasing ? 2 : 0))];
        const detune = this.matChasing ? (Math.random() - 0.5) * 1.2 : 0;
        const distort = this.matChasing ? 0.7 + this.fury * 0.05 : this.fury * 0.08;
        this.flute(
          Math.max(now, this.fluteNext),
          note(semi + detune),
          dur * 0.95,
          0.16 * audible * audible * (this.matChasing ? 1.4 : 1),
          this.matPan,
          distort,
        );
      }
      if (this.fluteIdx % PHRASE.length === 0 && !this.matChasing) this.fluteNext = Math.max(now, this.fluteNext) + 2.5;
      else this.fluteNext = Math.max(now, this.fluteNext) + dur;
    }
  }

  footstep(running: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.noise(t, running ? 0.12 : 0.09, running ? 900 : 600, 1.5, running ? 0.22 : 0.12);
    this.thump(t, 120, 60, 0.07, running ? 0.12 : 0.06);
  }

  /** passos pesados do MatLouz */
  matStep(dist: number, pan: number) {
    if (!this.ctx) return;
    const v = Math.max(0, 1 - dist / 26);
    if (v < 0.02) return;
    const t = this.ctx.currentTime;
    this.thump(t, 90, 32, 0.32, 0.55 * v * v, pan);
    this.noise(t, 0.15, 250, 1, 0.2 * v * v, pan, 'lowpass');
  }

  chaseSting() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // acorde dissonante + grito da flauta
    for (const s of [0, 1, 6, 13]) this.flute(t, note(s + 3), 0.9, 0.12, 0, 1);
    this.noise(t, 0.6, 3000, 0.7, 0.25);
    this.thump(t, 200, 30, 0.6, 0.6);
  }

  collect() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [0, 3, 7, 12].forEach((s, i) => this.flute(t + i * 0.09, note(s + 12), 0.4, 0.12, 0, 0));
    this.noise(t, 1.2, 5000, 4, 0.05);
  }

  doorOpen() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.thump(t, 60, 25, 2.5, 0.6);
    this.noise(t, 2.5, 120, 0.8, 0.4, 0, 'lowpass');
    [0, 5, 7, 12, 15].forEach((s, i) => this.flute(t + 0.3 + i * 0.18, note(s), 0.8, 0.1, 0, 0.3));
  }

  jumpscare() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // guincho agudo de flauta de pã + ruído
    for (const s of [24, 25, 30, 31]) this.flute(t, note(s), 1.3, 0.35, 0, 1);
    this.noise(t, 1.2, 2500, 0.5, 0.9);
    this.thump(t, 300, 30, 0.8, 1);
  }

  revive() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [0, 7, 12].forEach((s, i) => this.flute(t + i * 0.12, note(s + 7), 0.5, 0.1, 0, 0));
  }

  victory() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    PHRASE.slice(0, 9).forEach(([i, b], k) => this.flute(t + k * 0.22, note(SCALE[i] + 12), b * 0.2, 0.13, 0, 0));
  }

  // ------------------------------------------------------------ poderes (modo invencível)
  private custom = new Map<string, AudioBuffer>();
  private customLoading = false;
  private kiNodes: { stop: (t: number) => void; set: (v: number) => void } | null = null;
  private auraNodes: { gain: GainNode; stop: () => void } | null = null;

  /**
   * Áudios opcionais do próprio jogador em public/audio/ (fora do git):
   * kamehameha.mp3 (ao soltar), kamehameha-carga.mp3 (ao carregar) e super-saiyajin.mp3.
   */
  loadCustom() {
    if (!this.ctx || this.customLoading) return;
    this.customLoading = true;
    const base = import.meta.env.BASE_URL || '/';
    for (const name of ['kamehameha', 'kamehameha-carga', 'super-saiyajin']) {
      fetch(`${base}audio/${name}.mp3`)
        .then((r) => {
          const type = r.headers.get('content-type') || '';
          if (!r.ok || type.includes('text/html')) throw new Error('sem arquivo');
          return r.arrayBuffer();
        })
        .then((buf) => this.ctx!.decodeAudioData(buf))
        .then((ab) => this.custom.set(name, ab))
        .catch(() => {
          /* sem áudio próprio: usa o procedural */
        });
    }
  }

  hasCustom(name: string) {
    return this.custom.has(name);
  }

  /** toca um áudio próprio; retorna false se ele não existir */
  playCustom(name: string, gain = 1) {
    const buf = this.custom.get(name);
    if (!this.ctx || !buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.sfx);
    src.start();
    return true;
  }

  /** som de carga: chiado elétrico subindo + zumbido grave pulsando */
  kiChargeStart() {
    if (!this.ctx) return;
    this.kiChargeStop();
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.5, t + 0.3);
    out.connect(this.sfx);
    // sopro de energia
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    n.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.Q.value = 2.5;
    nf.frequency.value = 400;
    const ng = ctx.createGain();
    ng.gain.value = 0.5;
    n.connect(nf).connect(ng).connect(out);
    // zumbido com tremolo
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = 70;
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = 140.7;
    const of = ctx.createBiquadFilter();
    of.type = 'lowpass';
    of.frequency.value = 500;
    const og = ctx.createGain();
    og.gain.value = 0.18;
    const trem = ctx.createOscillator();
    trem.frequency.value = 9;
    const tg = ctx.createGain();
    tg.gain.value = 0.1;
    trem.connect(tg).connect(og.gain);
    o.connect(of);
    o2.connect(of);
    of.connect(og).connect(out);
    // estalos elétricos
    const crackle = setInterval(() => {
      if (!this.ctx) return;
      const tt = this.ctx.currentTime;
      if (Math.random() < 0.7) this.noise(tt, 0.03 + Math.random() * 0.04, 3000 + Math.random() * 5000, 3, 0.12 + Math.random() * 0.12, (Math.random() - 0.5) * 0.8, 'highpass');
    }, 45);
    for (const x of [n, o, o2, trem]) x.start(t);
    this.kiNodes = {
      set: (v: number) => {
        const tt = ctx.currentTime;
        nf.frequency.setTargetAtTime(400 + v * 2600, tt, 0.05);
        o.frequency.setTargetAtTime(70 + v * 110, tt, 0.05);
        o2.frequency.setTargetAtTime(140.7 + v * 230, tt, 0.05);
        of.frequency.setTargetAtTime(500 + v * 1800, tt, 0.05);
        trem.frequency.setTargetAtTime(9 + v * 22, tt, 0.05);
        out.gain.setTargetAtTime(0.4 + v * 0.45, tt, 0.05);
      },
      stop: (tt: number) => {
        clearInterval(crackle);
        out.gain.cancelScheduledValues(tt);
        out.gain.setTargetAtTime(0, tt, 0.04);
        for (const x of [n, o, o2, trem]) x.stop(tt + 0.3);
      },
    };
  }

  kiChargeSet(v: number) {
    this.kiNodes?.set(v);
  }

  kiChargeStop() {
    if (!this.ctx || !this.kiNodes) return;
    this.kiNodes.stop(this.ctx.currentTime);
    this.kiNodes = null;
  }

  /** disparo: explosão + rugido contínuo do feixe */
  kiFire(dur: number, power: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.thump(t, 160, 28, 1.2, 1.0 * power);
    this.noise(t, 0.5, 1800, 0.6, 0.6 * power);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.75 * power, t + 0.08);
    out.gain.setValueAtTime(0.75 * power, t + Math.max(0.1, dur - 0.3));
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.4);
    const ws = ctx.createWaveShaper();
    ws.curve = this.distCurve;
    out.connect(this.sfx);
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    n.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'lowpass';
    nf.frequency.setValueAtTime(3500, t);
    nf.frequency.exponentialRampToValueAtTime(900, t + dur);
    n.connect(nf).connect(out);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(95, t);
    o.frequency.linearRampToValueAtTime(70, t + dur);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 31;
    const lg = ctx.createGain();
    lg.gain.value = 12;
    lfo.connect(lg).connect(o.frequency);
    const og = ctx.createGain();
    og.gain.value = 0.35;
    o.connect(ws).connect(og).connect(out);
    const sub = ctx.createOscillator();
    sub.frequency.value = 42;
    const sg = ctx.createGain();
    sg.gain.value = 0.7;
    sub.connect(sg).connect(out);
    for (const x of [n, o, lfo, sub]) {
      x.start(t);
      x.stop(t + dur + 0.5);
    }
  }

  /** impacto do feixe no MatLouz */
  kiHit() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.thump(t, 120, 30, 0.7, 0.9);
    this.noise(t, 0.6, 900, 0.5, 0.5, 0, 'lowpass');
  }

  /** transformação em Super Saiyajin: trovão, rugido subindo e explosão final */
  ssjTransform(dur: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.7, t + dur * 0.8);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.6);
    out.connect(this.sfx);
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    n.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.Q.value = 1.2;
    nf.frequency.setValueAtTime(200, t);
    nf.frequency.exponentialRampToValueAtTime(4000, t + dur);
    n.connect(nf).connect(out);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(60, t);
    o.frequency.exponentialRampToValueAtTime(420, t + dur);
    const ws = ctx.createWaveShaper();
    ws.curve = this.distCurve;
    const og = ctx.createGain();
    og.gain.value = 0.25;
    o.connect(ws).connect(og).connect(out);
    for (const x of [n, o]) {
      x.start(t);
      x.stop(t + dur + 0.7);
    }
    // trovões durante a transformação
    for (let i = 0; i < 4; i++) {
      const tt = t + Math.random() * dur * 0.8;
      this.thump(tt, 90, 25, 0.9, 0.6);
      this.noise(tt, 0.8, 400, 0.5, 0.35, (Math.random() - 0.5) * 1.4, 'lowpass');
    }
    // explosão final
    this.thump(t + dur, 220, 25, 1.4, 1.1);
    this.noise(t + dur, 1.2, 2500, 0.5, 0.7);
    [0, 4, 7, 12].forEach((s, i) => this.flute(t + dur + i * 0.06, note(s + 12), 0.9, 0.08, 0, 0.2));
  }

  /** zumbido contínuo da aura dourada */
  aura(on: boolean) {
    if (!this.ctx) return;
    if (on && !this.auraNodes) {
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.8);
      gain.connect(this.sfx);
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      n.loop = true;
      const nf = ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.frequency.value = 700;
      nf.Q.value = 0.8;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5;
      const lg = ctx.createGain();
      lg.gain.value = 300;
      lfo.connect(lg).connect(nf.frequency);
      n.connect(nf).connect(gain);
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = 110;
      const og = ctx.createGain();
      og.gain.value = 0.3;
      o.connect(og).connect(gain);
      for (const x of [n, lfo, o]) x.start(t);
      this.auraNodes = {
        gain,
        stop: () => {
          const tt = ctx.currentTime;
          gain.gain.setTargetAtTime(0, tt, 0.2);
          for (const x of [n, lfo, o]) x.stop(tt + 1);
        },
      };
    } else if (!on && this.auraNodes) {
      this.auraNodes.stop();
      this.auraNodes = null;
    }
  }

  /** sussurro sem palavras: sílabas de sopro passando de um ouvido para o outro */
  whisper(pan: number, gain = 0.09) {
    if (!this.ctx) return;
    let t = this.ctx.currentTime + 0.05;
    const n = 5 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const dur = 0.09 + Math.random() * 0.16;
      const p = pan * (1 - (2 * i) / n);
      this.noise(t, dur, 1400 + Math.random() * 900, 5, gain, p);
      this.noise(t + 0.02, dur * 0.7, 3800 + Math.random() * 1800, 3, gain * 0.5, p);
      t += dur + 0.02 + Math.random() * 0.07;
    }
  }

  /** narração longa: falas soltas (não forçadas) esperam ela terminar */
  narrate(text: string, opts: { rate?: number; pitch?: number; volume?: number } = {}) {
    this.speak(text, { rate: 0.95, pitch: 0.55, ...opts, force: true });
    this.lastSpeech = performance.now() + text.length * 75;
  }

  hush() {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }

  speak(text: string, opts: { rate?: number; pitch?: number; volume?: number; force?: boolean } = {}) {
    if (typeof speechSynthesis === 'undefined' || this.muted) return;
    const now = performance.now();
    if (!opts.force && now - this.lastSpeech < 3500) return;
    this.lastSpeech = now;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'pt-BR';
      const voice = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('pt'));
      if (voice) u.voice = voice;
      u.rate = opts.rate ?? 1.25;
      u.pitch = opts.pitch ?? 0.6;
      u.volume = opts.volume ?? 1;
      speechSynthesis.speak(u);
    } catch {
      /* sem voz disponível */
    }
  }

  dispose() {
    try {
      speechSynthesis?.cancel();
    } catch {
      /* ignora */
    }
    void this.ctx?.close();
    this.ctx = null;
  }
}
