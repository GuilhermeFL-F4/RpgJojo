import { useEffect, useState } from 'react';
import { Flame, Sparkles, Swords, Compass, MessageSquare } from 'lucide-react';
import type { RoomFxPayload } from '../../types';

interface JoJoFxOverlayProps {
  enabled: boolean;
  lastFx: RoomFxPayload | null;
  onClearFx: () => void;
}

const MODE_LABELS: Record<string, { title: string; subtitle: string; accent: string }> = {
  roleplay: {
    title: 'ROLEPLAY',
    subtitle: 'Exploração livre e narrativa',
    accent: 'border-amber-400 text-amber-300',
  },
  modo_a: {
    title: 'MODO A — MISTÉRIO',
    subtitle: 'Sobreviva, investigue e descubra a regra',
    accent: 'border-purple-400 text-purple-200',
  },
  modo_b: {
    title: 'MODO B — COMBATE!',
    subtitle: 'Stand Proud — a batalha começou!',
    accent: 'border-red-500 text-red-200',
  },
};

export function JoJoFxOverlay({ enabled, lastFx, onClearFx }: JoJoFxOverlayProps) {
  const [menacingActive, setMenacingActive] = useState(false);
  const [activeTransient, setActiveTransient] = useState<RoomFxPayload | null>(null);

  useEffect(() => {
    if (!enabled) {
      setMenacingActive(false);
      setActiveTransient(null);
      return;
    }
    if (!lastFx) return;

    if (lastFx.fx === 'menacing_on') {
      setMenacingActive(true);
      onClearFx();
      return;
    }
    if (lastFx.fx === 'menacing_off') {
      setMenacingActive(false);
      onClearFx();
      return;
    }

    setActiveTransient(lastFx);
    const ttl =
      lastFx.fx === 'to_be_continued'
        ? 5500
        : lastFx.fx === 'cut_in'
          ? 3400
          : lastFx.fx === 'tension_pulse'
            ? 2000
            : 2600;

    const timer = window.setTimeout(() => {
      setActiveTransient(null);
      onClearFx();
    }, ttl);

    return () => window.clearTimeout(timer);
  }, [enabled, lastFx, onClearFx]);

  if (!enabled) return null;

  return (
    <>
      {/* Aura Menacing persistente (ゴゴゴゴ nas bordas — pointer-events-none) */}
      {menacingActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-30 overflow-hidden select-none"
        >
          <span className="absolute left-3 top-24 animate-bounce font-black text-4xl text-purple-500/50 drop-shadow-[0_0_12px_rgba(168,85,247,0.75)]">
            ゴ
          </span>
          <span className="absolute right-4 top-36 animate-pulse font-black text-5xl text-purple-400/45 drop-shadow-[0_0_12px_rgba(168,85,247,0.75)]">
            ゴ
          </span>
          <span className="absolute bottom-24 left-6 animate-pulse font-black text-5xl text-fuchsia-500/40 drop-shadow-[0_0_12px_rgba(192,132,252,0.7)]">
            ゴ
          </span>
          <span className="absolute bottom-16 right-8 animate-bounce font-black text-4xl text-purple-500/50 drop-shadow-[0_0_12px_rgba(168,85,247,0.75)]">
            ゴ
          </span>
        </div>
      )}

      {/* Cut-In de Stand */}
      {activeTransient?.fx === 'cut_in' && (
        <div
          onClick={() => {
            setActiveTransient(null);
            onClearFx();
          }}
          className="fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-black/55 backdrop-blur-[2px]"
        >
          <div className="relative w-full max-w-2xl -skew-y-2 overflow-hidden border-y-4 border-amber-400 bg-gradient-to-r from-purple-950 via-zinc-950 to-amber-950 px-8 py-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4 skew-y-2">
              <div className="space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.25em] text-amber-300">
                  <Sparkles className="h-4 w-4" />
                  STAND CUT-IN
                </p>
                <h2 className="text-3xl font-black uppercase tracking-tight text-white sm:text-4xl">
                  {activeTransient.stand_name || 'STAND POWER!'}
                </h2>
                {activeTransient.stand_cry && (
                  <p className="text-lg font-black italic tracking-widest text-purple-300">
                    「{activeTransient.stand_cry}」
                  </p>
                )}
              </div>
              {activeTransient.image_url && (
                <img
                  src={activeTransient.image_url}
                  alt={activeTransient.stand_name || 'Stand'}
                  className="h-28 w-28 rounded-xl border-2 border-amber-400 object-cover shadow-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* To Be Continued */}
      {activeTransient?.fx === 'to_be_continued' && (
        <div
          onClick={() => {
            setActiveTransient(null);
            onClearFx();
          }}
          className="fixed inset-0 z-50 flex cursor-pointer items-end justify-end bg-amber-950/45 p-6 backdrop-sepia"
        >
          <div className="flex items-center gap-3 rounded-xl border-2 border-amber-300 bg-zinc-950/95 px-6 py-3 shadow-2xl">
            <span className="font-serif text-2xl font-black italic tracking-wider text-amber-300 sm:text-3xl">
              ⇐ To Be Continued
            </span>
          </div>
        </div>
      )}

      {/* Banner de Troca de Modo */}
      {activeTransient?.fx === 'mode_banner' && activeTransient.mode && (() => {
        const info = MODE_LABELS[activeTransient.mode] ?? MODE_LABELS.roleplay;
        return (
          <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
            <div
              className={`flex items-center gap-3 rounded-2xl border-2 bg-zinc-950/95 px-6 py-3 shadow-2xl ${info.accent}`}
            >
              {activeTransient.mode === 'modo_b' ? (
                <Swords className="h-5 w-5" />
              ) : activeTransient.mode === 'modo_a' ? (
                <Compass className="h-5 w-5" />
              ) : (
                <MessageSquare className="h-5 w-5" />
              )}
              <div>
                <p className="text-sm font-black tracking-widest">{info.title}</p>
                <p className="text-[11px] text-zinc-400">{info.subtitle}</p>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pulso de Tensão */}
      {activeTransient?.fx === 'tension_pulse' && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
          <div className="flex items-center gap-2 rounded-full border border-amber-400/70 bg-zinc-950/95 px-5 py-2 text-xs font-black text-amber-300 shadow-xl">
            <Flame className="h-4 w-4 animate-pulse text-amber-400" />
            TENSÃO SUBIU! ({activeTransient.current ?? '?'}/{activeTransient.max ?? '?'})
          </div>
        </div>
      )}
    </>
  );
}
