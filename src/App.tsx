import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadCharacterAssets, type CharacterAssets } from './game/character';
import { Game, type GameConfig, type HudState } from './game/Game';
import { loadEnvAssets, type EnvAssets, type Quality } from './game/environment';
import { COLORS, Net, type Difficulty, type GameResultMsg, type LobbyPlayer, type NetMsg, type StartInfo } from './game/net';
import { DIARY, ending, MIN_COOP_PLAYERS, OBJECTIVE, PROLOGUE } from './game/story';
import { IS_TOUCH, TouchControls, touchText } from './TouchControls';
import { PHOTO_DUENDE, PHOTO_PERUANO } from './game/textures';

type Screen = 'loading' | 'menu' | 'lobby' | 'playing' | 'result';

const params = new URLSearchParams(location.search);
const ROOM_FROM_URL = (params.get('sala') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

function defaultName() {
  const saved = localStorage.getItem('matlouz-nome');
  if (saved) return saved;
  const names = ['Fujão', 'Corredor', 'Lhama', 'Andino', 'Pancho', 'Valente'];
  return `${names[Math.floor(Math.random() * names.length)]}${Math.floor(Math.random() * 90 + 10)}`;
}

function fmtTime(s: number) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  return `${m}:${ss.toString().padStart(2, '0')}`;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [assets, setAssets] = useState<CharacterAssets | null>(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState(defaultName);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [bots, setBots] = useState(0);
  const [roomInput, setRoomInput] = useState(ROOM_FROM_URL);
  const [netBusy, setNetBusy] = useState(false);
  const [netError, setNetError] = useState('');
  const [lobby, setLobby] = useState<LobbyPlayer[]>([]);
  const [roomCode, setRoomCode] = useState('');
  const [isHost, setIsHost] = useState(false);
  const [copied, setCopied] = useState(false);
  const [hud, setHud] = useState<HudState | null>(null);
  const [locked, setLocked] = useState(false);
  const [jumpscare, setJumpscare] = useState(0);
  const [result, setResult] = useState<GameResultMsg | null>(null);
  const [lastConfig, setLastConfig] = useState<Omit<GameConfig, 'seed'> | null>(null);
  const [gameKey, setGameKey] = useState(0);
  const [pendingCfg, setPendingCfg] = useState<GameConfig | null>(null);
  const [envAssets, setEnvAssets] = useState<EnvAssets | null>(null);
  const [loadProgress, setLoadProgress] = useState(0);
  const [quality, setQuality] = useState<Quality>(() => {
    const saved = localStorage.getItem('matlouz-graficos');
    if (saved === 'alto' || saved === 'baixo') return saved;
    return IS_TOUCH ? 'baixo' : 'alto';
  });
  const qualityRef = useRef(quality);
  useEffect(() => {
    qualityRef.current = quality;
    localStorage.setItem('matlouz-graficos', quality);
  }, [quality]);
  const [invincible, setInvincible] = useState(() => localStorage.getItem('matlouz-invencivel') === '1');
  // ref: o handler da rede é criado uma vez e precisa do valor atual
  const invRef = useRef(invincible);
  useEffect(() => {
    invRef.current = invincible;
    localStorage.setItem('matlouz-invencivel', invincible ? '1' : '0');
  }, [invincible]);

  const netRef = useRef<Net | null>(null);
  const gameRef = useRef<Game | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    Promise.all([loadCharacterAssets(), loadEnvAssets((p) => setLoadProgress(p))])
      .then(([a, env]) => {
        setAssets(a);
        setEnvAssets(env);
        setScreen('menu');
      })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  useEffect(() => {
    localStorage.setItem('matlouz-nome', name);
  }, [name]);

  // ------------------------------------------------------------ iniciar partida
  const startGame = useCallback((cfg: GameConfig) => {
    setResult(null);
    setHud(null);
    setPendingCfg(cfg);
    setLastConfig({ ...cfg });
    setScreen('playing');
    setGameKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (screen !== 'playing' || !pendingCfg || !assets || !envAssets || !mountRef.current) return;
    const game = new Game(mountRef.current, assets, envAssets, pendingCfg, {
      onHud: setHud,
      onJumpscare: () => setJumpscare((j) => j + 1),
      onEnd: (r) => {
        setResult(r);
        setScreen('result');
        if (netRef.current?.isHost) netRef.current.inGame = false;
      },
      onLockChange: setLocked,
    });
    gameRef.current = game;
    return () => {
      game.dispose();
      gameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameKey]);

  useEffect(() => {
    if (screen !== 'playing' && screen !== 'result') {
      gameRef.current?.dispose();
      gameRef.current = null;
    }
  }, [screen]);

  const startSolo = () => {
    startGame({
      mode: 'solo',
      seed: (Math.random() * 2 ** 31) | 0,
      difficulty,
      bots,
      intro: true,
      localId: 'local',
      localName: name,
      invincible,
      touch: IS_TOUCH,
      quality,
      players: [{ id: 'local', name, color: COLORS[0] }],
    });
  };

  // ------------------------------------------------------------ rede
  const attachNet = (net: Net) => {
    net.onLobby = (players) => setLobby([...players]);
    net.onClose = (reason) => {
      setNetError(reason);
      leaveNet();
    };
    net.on((_from, msg: NetMsg) => {
      if (net.isHost) return;
      if (msg.t === 'lobby') setDifficulty(msg.difficulty);
      if (msg.t === 'start') beginMp(net, msg.info);
      if (msg.t === 'lobbyReturn') setScreen('lobby');
    });
  };

  const beginMp = (net: Net, info: StartInfo) => {
    startGame({
      mode: net.isHost ? 'host' : 'client',
      seed: info.seed,
      difficulty: info.difficulty,
      bots: 0,
      intro: info.intro,
      localId: net.myId,
      localName: name,
      invincible: invRef.current,
      touch: IS_TOUCH,
      quality: qualityRef.current,
      players: info.players,
      net,
    });
  };

  const leaveNet = () => {
    netRef.current?.destroy();
    netRef.current = null;
    setLobby([]);
    setRoomCode('');
    setIsHost(false);
    setScreen('menu');
    history.replaceState(null, '', location.pathname);
  };

  const createRoom = async () => {
    setNetBusy(true);
    setNetError('');
    const net = new Net();
    attachNet(net);
    try {
      const code = await net.host(name);
      net.setDifficulty(difficulty);
      netRef.current = net;
      setRoomCode(code);
      setIsHost(true);
      setScreen('lobby');
      history.replaceState(null, '', `?sala=${code}`);
    } catch (e) {
      net.destroy();
      setNetError((e as Error).message);
    } finally {
      setNetBusy(false);
    }
  };

  const joinRoom = async (code = roomInput) => {
    if (!code) return;
    setNetBusy(true);
    setNetError('');
    const net = new Net();
    attachNet(net);
    try {
      await net.join(code, name);
      netRef.current = net;
      setRoomCode(net.code);
      setIsHost(false);
      setScreen('lobby');
      history.replaceState(null, '', `?sala=${net.code}`);
    } catch (e) {
      net.destroy();
      setNetError((e as Error).message);
    } finally {
      setNetBusy(false);
    }
  };

  const hostStart = (intro = true) => {
    const net = netRef.current;
    if (!net) return;
    if (net.players.length < MIN_COOP_PLAYERS) {
      // alguém saiu entre uma partida e outra: volta para esperar no lobby
      hostBackToLobby();
      return;
    }
    const info: StartInfo = { seed: (Math.random() * 2 ** 31) | 0, difficulty, players: net.players, intro };
    net.startGame(info);
    beginMp(net, info);
  };

  const hostBackToLobby = () => {
    const net = netRef.current;
    if (!net) return;
    net.inGame = false;
    net.broadcast({ t: 'lobbyReturn' });
    setScreen('lobby');
  };

  const playAgain = () => {
    if (!lastConfig) return;
    if (lastConfig.mode === 'solo') startGame({ ...lastConfig, intro: false, seed: (Math.random() * 2 ** 31) | 0 });
    else if (isHost) hostStart(false);
  };

  const roomLink = useMemo(() => `${location.origin}${location.pathname}?sala=${roomCode}`, [roomCode]);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(roomLink);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = roomLink;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const end = ending(result?.win ?? false, result?.caught.length ?? 0);

  // ------------------------------------------------------------ render
  if (screen === 'loading')
    return (
      <div className="screen center">
        <h1 className="title glitch">Ó O MATHEUS CORRENDO</h1>
        <p>{loadError ? `Erro: ${loadError}` : `Carregando o MatLouz e o labirinto... ${Math.round(loadProgress * 100)}%`}</p>
      </div>
    );

  return (
    <>
      {(screen === 'playing' || screen === 'result') && <div ref={mountRef} className="game-mount" key={`game-${gameKey}`} />}

      {screen === 'menu' && (
        <div className="screen menu">
          <div className="menu-bg" style={{ backgroundImage: `url(${PHOTO_PERUANO})` }} />
          <div className="menu-panel">
            <h1 className="title glitch" data-text="Ó O MATHEUS CORRENDO">
              Ó O MATHEUS CORRENDO
            </h1>
            <h2 className="subtitle">FOGE DO MATLOUZ</h2>
            <p className="lore">
              O MatLouz sumiu no Peru. Você e seus amigos foram atrás dele e acharam a coisa que ele virou. Junte as <b>6 peças do
              ritual</b> para prendê-lo de volta e abrir a <b>Porta de Saída</b>, antes que a flauta de pã chegue perto.
            </p>

            <label className="field">
              Apelido
              <input value={name} maxLength={16} onChange={(e) => setName(e.target.value)} />
            </label>

            <div className="field">
              Dificuldade
              <div className="seg">
                {(['normal', 'pesadelo'] as Difficulty[]).map((d) => (
                  <button key={d} className={difficulty === d ? 'on' : ''} onClick={() => setDifficulty(d)}>
                    {d === 'normal' ? 'Normal' : '💀 Pesadelo'}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              Gráficos
              <div className="seg">
                {(['alto', 'baixo'] as Quality[]).map((q) => (
                  <button key={q} className={quality === q ? 'on' : ''} onClick={() => setQuality(q)}>
                    {q === 'alto' ? '✨ Alto (sombras, oclusão, SMAA)' : '⚡ Baixo (PC mais fraco)'}
                  </button>
                ))}
              </div>
            </div>
            <button className={`toggle ${invincible ? 'on' : ''}`} onClick={() => setInvincible((v) => !v)}>
              🛡️ Modo Invencível: <b>{invincible ? 'LIGADO' : 'desligado'}</b>
              <span className="tiny"> {invincible ? '(o MatLouz não te pega · Q Kamehameha · T Super Saiyajin)' : ''}</span>
            </button>
            {ROOM_FROM_URL && (
              <button className="big danger" disabled={netBusy} onClick={() => joinRoom(ROOM_FROM_URL)}>
                Entrar na sala {ROOM_FROM_URL}
              </button>
            )}

            <div className="card">
              <h3>Modo Solo</h3>
              <div className="field">
                Bots aliados
                <div className="seg">
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <button key={n} className={bots === n ? 'on' : ''} onClick={() => setBots(n)}>
                      {n === 0 ? 'Sozinho' : n}
                    </button>
                  ))}
                </div>
              </div>
              <button className="big" onClick={startSolo}>
                Jogar Solo
              </button>
            </div>

            <div className="card">
              <h3>Multiplayer Cooperativo (2 a 6, P2P grátis)</h3>
              <button className="big" disabled={netBusy} onClick={createRoom}>
                {netBusy ? 'Conectando…' : 'Criar sala'}
              </button>
              <div className="row">
                <input
                  placeholder="Código (ex: K7QP)"
                  value={roomInput}
                  maxLength={6}
                  onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => e.key === 'Enter' && joinRoom()}
                />
                <button disabled={netBusy || !roomInput} onClick={() => joinRoom()}>
                  Entrar
                </button>
              </div>
              {netError && <p className="error">{netError}</p>}
            </div>

            <p className="controls">
              <b>WASD</b> andar · <b>Mouse</b> olhar · <b>Shift</b> correr · <b>F</b> lanterna · <b>E</b> coletar/reviver · <b>M</b> mudo · no modo invencível: <b>Q</b> Kamehameha · <b>T</b> Super Saiyajin
            </p>
            <p className="tiny">
              Modelos 3D: {assets && Object.keys(assets.glb).length ? `.glb gerado (${Object.keys(assets.glb).join(', ')})` : 'fallback com as fotos IMG_2053 e IMG_1970'}
            </p>
          </div>
        </div>
      )}

      {screen === 'lobby' && (
        <div className="screen menu">
          <div className="menu-bg" style={{ backgroundImage: `url(${PHOTO_DUENDE})` }} />
          <div className="menu-panel">
            <h2 className="subtitle">SALA</h2>
            <div className="room-code">{roomCode}</div>
            <div className="row">
              <input readOnly value={roomLink} onFocus={(e) => e.target.select()} />
              <button onClick={copyLink}>{copied ? 'Copiado!' : 'Copiar link'}</button>
            </div>
            <Prologue />
            <div className="card">
              <h3>Jogadores ({lobby.length}/6)</h3>
              <ul className="players">
                {lobby.map((p) => (
                  <li key={p.id}>
                    <span className="dot" style={{ background: p.color }} /> {p.name}
                    {p.id === 'host' && <em> (host)</em>}
                    {netRef.current?.myId === p.id && <em> (você)</em>}
                  </li>
                ))}
              </ul>
            </div>
            <div className="field">
              Dificuldade
              <div className="seg">
                {(['normal', 'pesadelo'] as Difficulty[]).map((d) => (
                  <button
                    key={d}
                    disabled={!isHost}
                    className={difficulty === d ? 'on' : ''}
                    onClick={() => {
                      setDifficulty(d);
                      netRef.current?.setDifficulty(d);
                    }}
                  >
                    {d === 'normal' ? 'Normal' : '💀 Pesadelo'}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              Gráficos
              <div className="seg">
                {(['alto', 'baixo'] as Quality[]).map((q) => (
                  <button key={q} className={quality === q ? 'on' : ''} onClick={() => setQuality(q)}>
                    {q === 'alto' ? '✨ Alto (sombras, oclusão, SMAA)' : '⚡ Baixo (PC mais fraco)'}
                  </button>
                ))}
              </div>
            </div>
            <button className={`toggle ${invincible ? 'on' : ''}`} onClick={() => setInvincible((v) => !v)}>
              🛡️ Modo Invencível: <b>{invincible ? 'LIGADO' : 'desligado'}</b>
              <span className="tiny"> {invincible ? '(o MatLouz não te pega · Q Kamehameha · T Super Saiyajin)' : ''}</span>
            </button>
            <p className="tiny">
              Aqui ninguém escapa sozinho: os totens só saem com duas pessoas segurando E juntas, e a porta só abre com todos os vivos reunidos nela.
            </p>
            {isHost ? (
              <button className="big danger" disabled={lobby.length < MIN_COOP_PLAYERS} onClick={() => hostStart()}>
                {lobby.length < MIN_COOP_PLAYERS ? 'Esperando mais um jogador…' : 'Começar partida'}
              </button>
            ) : (
              <p className="waiting">Aguardando o host começar…</p>
            )}
            <button onClick={leaveNet}>Sair da sala</button>
          </div>
        </div>
      )}

      {screen === 'playing' && hud && (hud.flash ? <FlashbackHud f={hud.flash} /> : hud.intro === null ? <Hud hud={hud} /> : <IntroBars caption={hud.intro} />)}

      {screen === 'playing' && hud && !locked && (hud.paused || (hud.intro === null && !hud.flash)) && !hud.spectating && hud.players.find((p) => p.isLocal)?.status === 0 && (
        <div className="click-overlay" onClick={() => gameRef.current?.lock()}>
          <div>
            <h2>{hud.paused && hud.elapsed > 0 ? 'PAUSADO' : IS_TOUCH ? 'TOQUE PARA JOGAR' : 'CLIQUE PARA JOGAR'}</h2>
            {hud.symbols > 0 && <Diary pages={hud.symbols} />}
            {IS_TOUCH ? (
              <p>Controle à esquerda para andar (até o fim corre) · arraste à direita para olhar · vire o celular de lado</p>
            ) : (
              <>
                <p>Clique para controlar a câmera com o mouse</p>
                <p className="controls">
                  <b>WASD</b> andar · <b>Shift</b> correr · <b>F</b> lanterna · <b>E</b> coletar/reviver
                </p>
              </>
            )}
            <p className="tiny">Desligar a lanterna te deixa menos visível, mas você também enxerga menos…</p>
          </div>
        </div>
      )}

      {IS_TOUCH && screen === 'playing' && hud && (locked || hud.intro !== null || hud.flash || hud.spectating) && !hud.paused && (
        <TouchControls game={() => gameRef.current} hud={hud} />
      )}

      {jumpscare > 0 && screen !== 'menu' && screen !== 'lobby' && <Jumpscare key={`js-${jumpscare}`} canvas={assets!.jumpscareCanvas} />}

      {screen === 'result' && result && (
        <div className={`screen center result ${result.win ? 'win' : 'lose'}`}>
          <h1 className="title">{end.title}</h1>
          <p className="ending">{end.text}</p>
          {!result.win && assets && <ResultImage canvas={assets.resultCanvas} />}
          <p className="big-stat">Tempo: {fmtTime(result.time)}</p>
          <p>
            <b>Sobreviventes:</b> {result.survivors.length ? result.survivors.join(', ') : 'ninguém'}
          </p>
          {result.caught.length > 0 && (
            <p>
              <b>{result.win ? 'Ficaram para trás' : 'Pegos pelo MatLouz'}:</b> {result.caught.join(', ')}
            </p>
          )}
          <div className="row">
            {(lastConfig?.mode === 'solo' || isHost) && (
              <button className="big danger" onClick={playAgain}>
                Jogar novamente
              </button>
            )}
            {lastConfig?.mode === 'client' && <p className="waiting">Aguardando o host reiniciar…</p>}
            {isHost && <button onClick={hostBackToLobby}>Voltar ao lobby</button>}
            <button onClick={() => (netRef.current ? leaveNet() : setScreen('menu'))}>Menu</button>
          </div>
        </div>
      )}
    </>
  );
}

function Hud({ hud }: { hud: HudState }) {
  const alertOn = hud.alert > 0.25;
  const vignette = Math.max(hud.danger * 0.8, hud.alert);
  return (
    <div className="hud">
      <div
        className={`vignette ${alertOn ? 'pulse' : ''}`}
        style={{ boxShadow: `inset 0 0 ${80 + vignette * 160}px ${20 + vignette * 60}px rgba(200,0,0,${(hud.power?.ssj ? 0 : 0.15) + vignette * 0.6})` }}
      />
      {alertOn && <div className="alert-text">Ó O MATHEUS CORRENDO!</div>}

      <div className="hud-tl">
        <div className="symbols">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={i < hud.symbols ? 'sym on' : 'sym'}>
              {['🦙', '🎶', '🗿'][i % 3]}
            </span>
          ))}
          <b>
            {hud.symbols}/6
          </b>
        </div>
        <div className="timer">⏱ {fmtTime(hud.elapsed)}</div>
        {hud.gather && (
          <div className="door-open">
            🚪 REÚNAM TODOS NA PORTA ({hud.gather.here}/{hud.gather.total})
          </div>
        )}
        {hud.doorOpen && <div className="door-open">🚪 PORTA DE SAÍDA ABERTA!</div>}
        {hud.invincible && <div className="invincible">🛡️ INVENCÍVEL</div>}
      </div>

      <div className="hud-tr">
        {hud.players.map((p) => (
          <div key={p.id} className={`pl s${p.status} ${p.away ? 'away' : ''}`}>
            <span className="dot" style={{ background: p.color }} />
            {p.isBot ? '🤖 ' : ''}
            {p.name}
            {p.isLocal ? ' (você)' : ''}
            <span className="st">{p.away ? p.away : p.status === 0 ? 'vivo' : p.status === 1 ? 'caído' : 'escapou'}</span>
          </div>
        ))}
      </div>

      <div className="hud-bl">
        <div className="bar-label">Estamina {hud.exhausted && <em>— exausto!</em>}</div>
        <div className="bar">
          <div className={`fill stamina ${hud.exhausted ? 'ex' : ''}`} style={{ width: `${hud.stamina * 100}%` }} />
        </div>
        <div className="bar-label">Fúria do MatLouz</div>
        <div className="fury">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={i < hud.fury ? 'on' : ''} />
          ))}
        </div>
        <div className="flash">🔦 {hud.flashlight ? 'ligada' : 'desligada'} (F)</div>
      </div>

      {hud.power && <PowerHud p={hud.power} />}

      <div className="crosshair" />
      {hud.prompt && (
        <div className="prompt">
          {hud.prompt}
          {hud.progress > 0 && (
            <div className="bar small">
              <div className="fill revive" style={{ width: `${hud.progress * 100}%` }} />
            </div>
          )}
        </div>
      )}
      {hud.message && <div className="message">{hud.message}</div>}
      {hud.clue && (
        <div className={`clue ${hud.clue.kind}`}>
          {hud.clue.image ? <img src={hud.clue.image} alt={hud.clue.text} /> : <p>{hud.clue.text}</p>}
          <span>[E] fechar</span>
        </div>
      )}
      {hud.diaryPage && (
        <div className="diary-page" key={hud.diaryPage}>
          <b>Diário do MatLouz ({hud.diaryPage}/6)</b>
          {DIARY[hud.diaryPage - 1]}
        </div>
      )}
      {hud.spectating && (
        <div className="spectate">
          Você foi pego! Assistindo <b>{hud.spectating}</b> · clique/Espaço troca · um aliado pode te reviver segurando E
        </div>
      )}
    </div>
  );
}

function FlashbackHud({ f }: { f: NonNullable<HudState['flash']> }) {
  if (f.card)
    return (
      <div className="flash-card">
        <h2 key={f.card}>{f.card}</h2>
      </div>
    );
  return (
    <>
      <div className="flash-vignette" />
      {f.rec !== null && (
        <div className="rec">
          <b>●</b> REC {String(Math.floor(f.rec / 60)).padStart(2, '0')}:{String(Math.floor(f.rec % 60)).padStart(2, '0')}
        </div>
      )}
      <div className="flash-hint">
        {IS_TOUCH ? touchText(f.hint) : f.hint}
        {f.progress !== null && (
          <div className="bar small">
            <div className="fill stamina" style={{ width: `${f.progress * 100}%` }} />
          </div>
        )}
      </div>
      <IntroBars caption={f.caption} />
    </>
  );
}

function IntroBars({ caption }: { caption: string }) {
  return (
    <div className="intro-bars">
      <div />
      <div>
        <p key={caption}>{caption}</p>
        <span>Espaço para pular</span>
      </div>
    </div>
  );
}

function Prologue() {
  return (
    <div className="prologue">
      {PROLOGUE.map((p) => (
        <p key={p}>{p}</p>
      ))}
      <p className="objective">{OBJECTIVE}</p>
    </div>
  );
}

function Diary({ pages }: { pages: number }) {
  return (
    <div className="prologue">
      <p className="objective">Diário do MatLouz ({pages}/6)</p>
      {DIARY.slice(0, pages).map((p) => (
        <p key={p}>{p}</p>
      ))}
    </div>
  );
}

function PowerHud({ p }: { p: NonNullable<HudState['power']> }) {
  const ready = !p.charging && !p.firing && p.cooldown <= 0;
  const kiWidth = p.charging ? p.charge : p.firing ? 1 : 1 - p.cooldown;
  const kiLabel = p.charging
    ? p.charge >= 1
      ? 'CARGA MÁXIMA! Solte Q!'
      : 'Carregando... (segure Q)'
    : p.firing
      ? 'HAAAAAA!'
      : ready
        ? 'Pronto (segure Q e solte)'
        : 'Recarregando...';
  return (
    <div className={`hud-br ${p.ssj ? 'ssj' : ''}`}>
      <div className="bar-label">
        🌀 Kamehameha <span className="key">Q</span> — {kiLabel}
      </div>
      <div className="bar">
        <div className={`fill ki ${p.charging && p.charge >= 1 ? 'max' : ''} ${ready || p.charging || p.firing ? '' : 'cd'}`} style={{ width: `${kiWidth * 100}%` }} />
      </div>
      <div className={`ssj-state ${p.ssj ? 'on' : ''}`}>
        ⚡ Super Saiyajin <span className="key">T</span> — {p.transforming ? 'TRANSFORMANDO...' : p.ssj ? 'ATIVO' : 'desligado'}
      </div>
    </div>
  );
}

function ResultImage({ canvas }: { canvas: HTMLCanvasElement }) {
  const src = useMemo(() => canvas.toDataURL('image/jpeg', 0.88), [canvas]);
  return <img className="result-img" src={src} alt="MatLouz duende fazendo joinha" />;
}

function Jumpscare({ canvas }: { canvas: HTMLCanvasElement }) {
  const [visible, setVisible] = useState(true);
  const src = useMemo(() => canvas.toDataURL('image/jpeg', 0.9), [canvas]);
  useEffect(() => {
    const t = setTimeout(() => setVisible(false), 1500);
    return () => clearTimeout(t);
  }, []);
  if (!visible) return null;
  return (
    <div className="jumpscare">
      <div className="js-flash" />
      <img src={src} alt="" />
      <div className="js-text">Ó O MATHEUS!</div>
    </div>
  );
}
