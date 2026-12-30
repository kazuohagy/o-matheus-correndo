import Peer, { type DataConnection } from 'peerjs';

// Multiplayer cooperativo P2P via WebRTC (PeerJS + servidor de sinalização público e gratuito)

export interface LobbyPlayer {
  id: string;
  name: string;
  color: string;
}

export type Difficulty = 'normal' | 'pesadelo';

export interface StartInfo {
  seed: number;
  difficulty: Difficulty;
  players: LobbyPlayer[];
  /** mostra a cena de abertura */
  intro?: boolean;
}

export type NetMsg =
  | { t: 'hello'; name: string }
  | { t: 'lobby'; players: LobbyPlayer[]; you: string; difficulty: Difficulty }
  | { t: 'start'; info: StartInfo }
  | { t: 'busy'; reason: string }
  | { t: 'pose'; p: PoseMsg }
  | { t: 'snap'; s: Snapshot }
  | { t: 'collect'; id: number }
  /** o jogador terminou (ou pulou) a lembrança */
  | { t: 'memoryDone' }
  | { t: 'lobbyReturn' };

export interface PoseMsg {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  flash: boolean;
  running: boolean;
  interact: boolean;
  /** ainda não está jogando: abertura, lembrança ou tela "clique para jogar" */
  idle?: boolean;
  /** jogador está no modo invencível */
  inv?: boolean;
  /** poderes: [super saiyajin 0/1, carga do kamehameha 0..1, força do disparo 0..1] */
  ki?: [number, number, number];
}

/** estado autoritativo enviado pelo host ~15x/s */
export interface Snapshot {
  e: number; // tempo decorrido
  /** [id, x, z, yaw, pitch, flags(1 lanterna | 2 correndo | 4 saiyajin | 8 sem sinal | 16 ainda não está jogando), status(0 vivo, 1 caído, 2 escapou), progresso de reviver] */
  a: [string, number, number, number, number, number, number, number, number?, number?][];
  /** MatLouz: [x, z, yaw, velocidade, perseguindo 0/1, forma 0 peruano/1 duende, comemorando 0/1, atingido 0/1] */
  m: [number, number, number, number, number, number, number, number?];
  c: number[]; // ids dos símbolos coletados
  d: number; // porta aberta 0/1
  /** peças em dupla sendo puxadas: [id, progresso 0..1, quantos estão segurando] */
  h?: [number, number, number][];
  end?: GameResultMsg;
}

export interface GameResultMsg {
  win: boolean;
  time: number;
  survivors: string[];
  caught: string[];
}

export const COLORS = ['#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#b5179e', '#f8961e'];

type Handler = (from: string, msg: NetMsg) => void;

const PREFIX = 'omatheuscorrendo-sala-';

export function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export class Net {
  peer: Peer | null = null;
  isHost = false;
  code = '';
  myId = '';
  private conns = new Map<string, DataConnection>();
  private hostConn: DataConnection | null = null;
  private handlers = new Set<Handler>();
  players: LobbyPlayer[] = [];
  difficulty: Difficulty = 'normal';
  inGame = false;
  onLobby: (players: LobbyPlayer[]) => void = () => {};
  onClose: (reason: string) => void = () => {};

  on(h: Handler) {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }

  private emit(from: string, msg: NetMsg) {
    for (const h of this.handlers) h(from, msg);
  }

  /** cria a sala; tenta outro código se já estiver em uso */
  host(name: string, attempt = 0): Promise<string> {
    this.isHost = true;
    this.myId = 'host';
    const code = makeRoomCode();
    return new Promise((resolve, reject) => {
      const peer = new Peer(PREFIX + code, { debug: 0 });
      let opened = false;
      peer.on('open', () => {
        opened = true;
        this.peer = peer;
        this.code = code;
        this.players = [{ id: 'host', name, color: COLORS[0] }];
        this.onLobby(this.players);
        resolve(code);
      });
      peer.on('error', (err: { type?: string; message?: string }) => {
        if (!opened) {
          peer.destroy();
          if (err.type === 'unavailable-id' && attempt < 5) this.host(name, attempt + 1).then(resolve, reject);
          else reject(new Error(describeError(err)));
        } else if (err.type !== 'peer-unavailable') {
          console.warn('[net]', err);
        }
      });
      peer.on('disconnected', () => {
        if (opened && !peer.destroyed) peer.reconnect();
      });
      peer.on('connection', (conn) => this.acceptConn(conn));
    });
  }

  private acceptConn(conn: DataConnection) {
    conn.on('open', () => {
      if (this.inGame) {
        conn.send({ t: 'busy', reason: 'A partida já começou. Espere a próxima rodada.' } satisfies NetMsg);
        setTimeout(() => conn.close(), 500);
        return;
      }
      if (this.players.length >= 6) {
        conn.send({ t: 'busy', reason: 'Sala cheia (máximo 6 jogadores).' } satisfies NetMsg);
        setTimeout(() => conn.close(), 500);
        return;
      }
      this.conns.set(conn.peer, conn);
    });
    conn.on('data', (raw) => {
      const msg = raw as NetMsg;
      if (msg.t === 'hello') {
        if (!this.conns.has(conn.peer)) return;
        const used = new Set(this.players.map((p) => p.color));
        const color = COLORS.find((c) => !used.has(c)) ?? COLORS[this.players.length % COLORS.length];
        const name = (msg.name || 'Jogador').slice(0, 16);
        this.players = [...this.players.filter((p) => p.id !== conn.peer), { id: conn.peer, name, color }];
        this.broadcastLobby();
        return;
      }
      this.emit(conn.peer, msg);
    });
    const drop = () => {
      if (!this.conns.has(conn.peer)) return;
      this.conns.delete(conn.peer);
      this.players = this.players.filter((p) => p.id !== conn.peer);
      this.broadcastLobby();
      this.emit(conn.peer, { t: 'lobbyReturn' });
    };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  setDifficulty(d: Difficulty) {
    this.difficulty = d;
    this.broadcastLobby();
  }

  private broadcastLobby() {
    this.onLobby(this.players);
    for (const [id, c] of this.conns)
      if (c.open) c.send({ t: 'lobby', players: this.players, you: id, difficulty: this.difficulty } satisfies NetMsg);
  }

  join(code: string, name: string): Promise<void> {
    this.isHost = false;
    this.code = code.toUpperCase();
    return new Promise((resolve, reject) => {
      const peer = new Peer({ debug: 0 });
      this.peer = peer;
      let joined = false;
      const timer = setTimeout(() => {
        if (!joined) reject(new Error('Tempo esgotado ao conectar na sala. Confira o código.'));
      }, 15000);
      peer.on('open', (id) => {
        this.myId = id;
        const conn = peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
        this.hostConn = conn;
        conn.on('open', () => conn.send({ t: 'hello', name } satisfies NetMsg));
        conn.on('data', (raw) => {
          const msg = raw as NetMsg;
          if (msg.t === 'lobby') {
            this.players = msg.players;
            this.difficulty = msg.difficulty;
            this.myId = msg.you;
            if (!joined) {
              joined = true;
              clearTimeout(timer);
              resolve();
            }
            this.onLobby(this.players);
          } else if (msg.t === 'busy') {
            clearTimeout(timer);
            reject(new Error(msg.reason));
          }
          this.emit('host', msg);
        });
        conn.on('close', () => this.onClose('A conexão com o host foi encerrada.'));
      });
      peer.on('error', (err: { type?: string; message?: string }) => {
        if (!joined) {
          clearTimeout(timer);
          reject(new Error(err.type === 'peer-unavailable' ? `Sala ${this.code} não encontrada.` : describeError(err)));
        } else console.warn('[net]', err);
      });
    });
  }

  /** cliente -> host */
  send(msg: NetMsg) {
    if (this.hostConn?.open) this.hostConn.send(msg);
  }

  /** host -> todos */
  broadcast(msg: NetMsg) {
    for (const c of this.conns.values()) if (c.open) c.send(msg);
  }

  startGame(info: StartInfo) {
    this.inGame = true;
    this.broadcast({ t: 'start', info });
  }

  destroy() {
    for (const c of this.conns.values()) c.close();
    this.hostConn?.close();
    this.peer?.destroy();
    this.peer = null;
    this.handlers.clear();
  }
}

function describeError(err: { type?: string; message?: string }) {
  switch (err.type) {
    case 'browser-incompatible':
      return 'Seu navegador não suporta WebRTC.';
    case 'network':
    case 'server-error':
    case 'socket-error':
      return 'Não foi possível falar com o servidor de sinalização gratuito (PeerJS). Verifique a internet.';
    default:
      return err.message || String(err.type || 'erro de conexão');
  }
}
