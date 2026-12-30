import { useRef, useState } from 'react';
import type { Game, HudState } from './game/Game';

/** celular ou tablet: sem teclado nem trava de mouse */
export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

const RADIUS = 56;

/** troca as dicas de teclado pelas de toque */
export function touchText(text: string) {
  return text
    .replace('Segure W + Shift', 'Empurre o controle até o fim')
    .replace('Segure W para', 'Empurre o controle para')
    .replace('A e D', 'Esquerda e direita')
    .replace('[E] ou [Espaço] PULA', 'Toque em E: PULA');
}

/** controle à esquerda para andar (até o fim corre), arrastar à direita para olhar e botões de ação */
export function TouchControls({ game, hud }: { game: () => Game | null; hud: HudState }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const stick = useRef<{ id: number; x: number; y: number } | null>(null);
  const look = useRef<{ id: number; x: number; y: number } | null>(null);
  const scene = hud.intro !== null || !!hud.flash;

  const move = (dx: number, dy: number) => {
    const len = Math.hypot(dx, dy);
    const k = len > RADIUS ? RADIUS / len : 1;
    setKnob({ x: dx * k, y: dy * k });
    game()?.touchMove((dx * k) / RADIUS, (dy * k) / RADIUS);
  };
  const stopStick = () => {
    stick.current = null;
    setKnob({ x: 0, y: 0 });
    game()?.touchMove(0, 0);
  };

  const hold = (code: string, label: string, cls = '') => (
    <button
      className={`tbtn ${cls}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        game()?.touchKey(code, true);
      }}
      onPointerUp={() => game()?.touchKey(code, false)}
      onPointerCancel={() => game()?.touchKey(code, false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {label}
    </button>
  );

  return (
    <div className="touch">
      <div
        className="touch-look"
        onPointerDown={(e) => {
          if (look.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          look.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          const l = look.current;
          if (!l || l.id !== e.pointerId) return;
          game()?.touchLook(e.clientX - l.x, e.clientY - l.y);
          l.x = e.clientX;
          l.y = e.clientY;
        }}
        onPointerUp={() => (look.current = null)}
        onPointerCancel={() => (look.current = null)}
      />
      {hud.intro === null && !hud.spectating && (
        <div
          className="stick"
          onPointerDown={(e) => {
            if (stick.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect();
            stick.current = { id: e.pointerId, x: r.left + r.width / 2, y: r.top + r.height / 2 };
            move(e.clientX - stick.current.x, e.clientY - stick.current.y);
          }}
          onPointerMove={(e) => {
            const s = stick.current;
            if (s && s.id === e.pointerId) move(e.clientX - s.x, e.clientY - s.y);
          }}
          onPointerUp={stopStick}
          onPointerCancel={stopStick}
        >
          <div style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
        </div>
      )}
      <div className="tbtns">
        {(scene || hud.spectating) && hold('Space', hud.spectating ? 'Trocar' : '⏭ Pular')}
        {!scene && hud.power && hold('KeyT', '⚡')}
        {!scene && hud.power && hold('KeyQ', '🌀')}
        {!scene && !hud.spectating && hold('KeyF', '🔦')}
        {hud.intro === null && !hud.spectating && hold('KeyE', 'E', 'main')}
      </div>
    </div>
  );
}
