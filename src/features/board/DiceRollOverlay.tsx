import { useCallback, useEffect, useRef, useState } from 'react';
import { Dices, Sparkles, X } from 'lucide-react';
import type { RollLog, RoomRulesConfig } from '../../types';
import { getTierMeta } from '../../lib/rules/dice';

interface DiceRollOverlayProps {
  roomId: string;
  rollLogs: RollLog[];
  rulesConfig: RoomRulesConfig;
}

const MUTE_STORAGE_KEY = 'stand_vtt_board_muted';
const ROLL_DURATION_MS = 950;
const REVEAL_HOLD_MS = 3500;
const REVEAL_HOLD_QUEUED_MS = 2300;

// Posições dos pontinhos (pips) em uma grade 3×3 (índices 0..8) para cada face 1..6
const PIP_MAP: Record<number, readonly number[]> = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function isMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function playDiceSound(kind: 'roll' | 'land' | 'crit') {
  if (isMuted()) return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    if (kind === 'roll') {
      // Pequenos cliques sutis simulando dados rolando na mesa
      [0, 0.11, 0.24, 0.38, 0.54, 0.72].forEach((offset, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(240 + ((idx * 73) % 190), now + offset);
        gain.gain.setValueAtTime(0.035, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.045);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.05);
      });
    } else if (kind === 'crit') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.06);
        gain.gain.setValueAtTime(0.05, now + idx * 0.06);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.06);
        osc.stop(now + idx * 0.06 + 0.3);
      });
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.12);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1400);
  } catch {
    // Silenciosamente ignora bloqueio de autoplay ou indisponibilidade de Web Audio
  }
}

function isPublicAnimatableRoll(roll: RollLog): boolean {
  if (roll.is_secret) return false;
  if (roll.visibility_scope && roll.visibility_scope !== 'public') return false;
  if (roll.tier === 'secret') return false;
  if (!Array.isArray(roll.dice_values) || roll.dice_values.length === 0) return false;
  return true;
}

function DieTile({
  value,
  rolling,
  highlighted,
  tone,
  delayMs,
}: {
  value: number;
  rolling: boolean;
  highlighted: boolean;
  tone: 'crit' | 'success' | 'warning' | 'danger' | 'muted';
  delayMs: number;
}) {
  const clamped = Math.max(1, Math.min(6, Math.round(value)));
  const pips = PIP_MAP[clamped] ?? PIP_MAP[1];

  const surfaceClass = rolling
    ? 'border-amber-400/60 bg-gradient-to-br from-zinc-800 via-zinc-900 to-zinc-950 text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.22)]'
    : highlighted
      ? tone === 'crit'
        ? 'border-amber-300 bg-gradient-to-br from-amber-300 via-amber-400 to-orange-400 text-zinc-950 shadow-[0_0_32px_rgba(251,191,36,0.65)]'
        : tone === 'success'
          ? 'border-emerald-300 bg-gradient-to-br from-emerald-400 to-emerald-500 text-zinc-950 shadow-[0_0_28px_rgba(52,211,153,0.5)]'
          : tone === 'warning'
            ? 'border-amber-400 bg-gradient-to-br from-amber-400/95 to-amber-500 text-zinc-950 shadow-[0_0_26px_rgba(245,158,11,0.45)]'
            : 'border-red-400 bg-gradient-to-br from-red-500 to-rose-600 text-white shadow-[0_0_26px_rgba(239,68,68,0.45)]'
      : 'border-zinc-700 bg-gradient-to-br from-zinc-800 to-zinc-950 text-zinc-400 opacity-70';

  const pipColor = rolling
    ? 'bg-amber-300/20'
    : highlighted
      ? tone === 'danger'
        ? 'bg-white/25'
        : 'bg-zinc-950/20'
      : 'bg-zinc-500/20';

  return (
    <div
      style={{ animationDelay: `${delayMs}ms` }}
      className={`relative flex h-16 w-16 select-none items-center justify-center rounded-2xl border-2 transition-colors duration-200 sm:h-20 sm:w-20 ${surfaceClass} ${
        rolling ? 'animate-dice-tumble' : 'animate-dice-land'
      }`}
    >
      {/* Pontinhos sutis de d6 no fundo */}
      <div className="pointer-events-none absolute inset-2 grid grid-cols-3 grid-rows-3 place-items-center">
        {Array.from({ length: 9 }).map((_, idx) => (
          <span
            key={idx}
            className={`h-2 w-2 rounded-full ${pips.includes(idx) ? pipColor : 'opacity-0'}`}
          />
        ))}
      </div>

      {/* Número principal bem legível para toda a mesa */}
      <span className="relative z-10 font-mono text-3xl font-black leading-none tracking-tight sm:text-4xl">
        {clamped}
      </span>
    </div>
  );
}

export function DiceRollOverlay({ roomId, rollLogs, rulesConfig }: DiceRollOverlayProps) {
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRoomRef = useRef<string | null>(null);

  const [queue, setQueue] = useState<RollLog[]>([]);
  const [activeRoll, setActiveRoll] = useState<RollLog | null>(null);
  const [phase, setPhase] = useState<'rolling' | 'revealed'>('rolling');
  const [displayValues, setDisplayValues] = useState<number[]>([]);

  // 1) Detecta apenas novas rolagens PÚBLICAS em tempo real (sem jamais reanimar histórico antigo)
  useEffect(() => {
    if (initializedRoomRef.current !== roomId) {
      initializedRoomRef.current = roomId;
      seenIdsRef.current = new Set(rollLogs.map((r) => r.id));
      setQueue([]);
      setActiveRoll(null);
      return;
    }

    const fresh: RollLog[] = [];
    for (const r of rollLogs) {
      if (!seenIdsRef.current.has(r.id)) {
        seenIdsRef.current.add(r.id);
        if (isPublicAnimatableRoll(r)) {
          fresh.push(r);
        }
      }
    }

    if (fresh.length > 0) {
      fresh.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      setQueue((prev) => [...prev, ...fresh]);
    }
  }, [roomId, rollLogs]);

  // 2) Puxa próxima rolagem da fila quando ocioso
  useEffect(() => {
    if (activeRoll || queue.length === 0) return;
    const [next, ...rest] = queue;
    setActiveRoll(next);
    setQueue(rest);
  }, [activeRoll, queue]);

  const dismissCurrent = useCallback(() => {
    setActiveRoll(null);
  }, []);

  // 3) Orquestra a animação: girar números aleatórios -> pousar nos reais -> fechar automático
  useEffect(() => {
    if (!activeRoll) return;

    const count = activeRoll.dice_values.length;
    setPhase('rolling');
    setDisplayValues(Array.from({ length: count }, () => Math.floor(Math.random() * 6) + 1));
    playDiceSound('roll');

    const spinInterval = window.setInterval(() => {
      setDisplayValues(Array.from({ length: count }, () => Math.floor(Math.random() * 6) + 1));
    }, 65);

    const landTimer = window.setTimeout(() => {
      window.clearInterval(spinInterval);
      setDisplayValues(activeRoll.dice_values);
      setPhase('revealed');
      playDiceSound(activeRoll.tier === 'crit' ? 'crit' : 'land');
    }, ROLL_DURATION_MS);

    const holdMs = queue.length > 0 ? REVEAL_HOLD_QUEUED_MS : REVEAL_HOLD_MS;
    const closeTimer = window.setTimeout(() => {
      setActiveRoll(null);
    }, ROLL_DURATION_MS + holdMs);

    return () => {
      window.clearInterval(spinInterval);
      window.clearTimeout(landTimer);
      window.clearTimeout(closeTimer);
    };
  }, [activeRoll]);

  if (!activeRoll) return null;

  const meta = getTierMeta(activeRoll.tier, rulesConfig);
  const onBehalf =
    typeof activeRoll.context?.on_behalf_of_name === 'string' &&
    activeRoll.context.on_behalf_of_name
      ? activeRoll.context.on_behalf_of_name
      : null;
  const actorTitle = onBehalf ?? activeRoll.actor_name;
  const subtitle = activeRoll.action_description || activeRoll.label;

  const borderToneClass =
    phase === 'rolling'
      ? 'border-amber-400/60'
      : meta.tone === 'crit'
        ? 'border-amber-300 shadow-[0_0_50px_rgba(251,191,36,0.35)]'
        : meta.tone === 'success'
          ? 'border-emerald-400/80 shadow-[0_0_40px_rgba(52,211,153,0.25)]'
          : meta.tone === 'warning'
            ? 'border-amber-400/80 shadow-[0_0_36px_rgba(245,158,11,0.22)]'
            : 'border-red-500/80 shadow-[0_0_40px_rgba(239,68,68,0.25)]';

  const tierPillClass =
    meta.tone === 'crit'
      ? 'bg-amber-300 text-zinc-950'
      : meta.tone === 'success'
        ? 'bg-emerald-400 text-zinc-950'
        : meta.tone === 'warning'
          ? 'bg-amber-400 text-zinc-950'
          : 'bg-red-500 text-white';

  const valuesToRender =
    phase === 'rolling' && displayValues.length === activeRoll.dice_values.length
      ? displayValues
      : activeRoll.dice_values;

  return (
    <div
      onClick={dismissCurrent}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      role="status"
      aria-live="polite"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`animate-dice-card-in relative w-full max-w-lg space-y-4 rounded-3xl border-2 bg-zinc-950/95 p-5 shadow-2xl ${borderToneClass}`}
      >
        {/* Cabeçalho: quem rolou + rótulo + botão fechar */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-sm font-black text-zinc-50">
                <Dices className="h-4 w-4 text-amber-400" />
                {actorTitle}
              </span>
              {onBehalf && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                  via Mestre
                </span>
              )}
              {activeRoll.stat_used && (
                <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                  {activeRoll.stat_used}
                </span>
              )}
              {activeRoll.is_lowest_mode && (
                <span className="rounded bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-200">
                  {activeRoll.dice_values.length}d6 menor
                </span>
              )}
              {activeRoll.combo_used && (
                <span className="inline-flex items-center gap-0.5 rounded bg-purple-500/20 px-2 py-0.5 text-[10px] font-bold text-purple-200">
                  <Sparkles className="h-3 w-3" />
                  Combo
                </span>
              )}
            </div>
            {subtitle && (
              <p className="truncate text-xs text-zinc-400">{subtitle}</p>
            )}
          </div>

          <button
            type="button"
            onClick={dismissCurrent}
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:border-zinc-600 hover:text-white"
            aria-label="Fechar animação de dados"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Bandeja animada com os dados d6 */}
        <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-zinc-800/90 bg-zinc-900/75 px-4 py-6">
          {valuesToRender.map((val, idx) => {
            const isDeciding =
              phase === 'revealed' &&
              activeRoll.result_value !== null &&
              val === activeRoll.result_value;
            return (
              <DieTile
                key={`${activeRoll.id}-${idx}`}
                value={val}
                rolling={phase === 'rolling'}
                highlighted={isDeciding}
                tone={meta.tone}
                delayMs={phase === 'rolling' ? idx * 65 : idx * 40}
              />
            );
          })}
        </div>

        {/* Rodapé: girando vs resultado revelado */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {phase === 'rolling' ? (
            <span className="text-xs font-bold uppercase tracking-wider text-amber-300 animate-pulse">
              Rolando {activeRoll.dice_values.length}d6...
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-3 py-1 text-xs font-black uppercase tracking-wide ${tierPillClass}`}
              >
                {meta.label}
              </span>
              {activeRoll.result_value !== null && (
                <span className="font-mono text-sm font-black text-zinc-100">
                  Resultado: <strong className="text-amber-300">{activeRoll.result_value}</strong>
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={dismissCurrent}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-400 transition hover:border-amber-400 hover:text-amber-300"
          >
            {queue.length > 0 ? `Próxima (+${queue.length})` : 'Fechar'}
          </button>
        </div>
      </div>
    </div>
  );
}
