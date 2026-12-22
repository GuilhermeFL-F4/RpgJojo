import { useState } from 'react';
import { AlertTriangle, HeartPulse, RotateCcw, ShieldAlert, Skull } from 'lucide-react';
import type { RankValue, RoomRulesConfig, WoundSeverity, WoundsState } from '../../types';
import { resolveRulesConfig } from '../../lib/rulesConfig';
import {
  applyWound,
  getBaseDamage,
  getHealthLabel,
  getHealthLabelPt,
  getWoundPenalty,
} from '../../lib/rules/wounds';

interface WoundTrackProps {
  wounds: WoundsState;
  onChange: (next: WoundsState) => void;
  availableKakugo?: number;
  powerRank?: RankValue;
  rulesConfig?: Partial<RoomRulesConfig> | null;
  readOnly?: boolean;
}

const SEVERITY_META: Array<{
  key: WoundSeverity;
  label: string;
  penalty: string;
  activeClass: string;
  buttonClass: string;
}> = [
  {
    key: 'light',
    label: 'Leve',
    penalty: '0d',
    activeClass: 'border-amber-400 bg-amber-400/25 text-amber-200',
    buttonClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20',
  },
  {
    key: 'moderate',
    label: 'Moderado',
    penalty: '-1d',
    activeClass: 'border-orange-400 bg-orange-500/25 text-orange-200',
    buttonClass: 'border-orange-500/30 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20',
  },
  {
    key: 'severe',
    label: 'Grave',
    penalty: '-2d',
    activeClass: 'border-red-400 bg-red-500/30 text-red-100',
    buttonClass: 'border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20',
  },
];

export function WoundTrack({
  wounds,
  onChange,
  availableKakugo = 0,
  powerRank,
  rulesConfig,
  readOnly = false,
}: WoundTrackProps) {
  const [feedback, setFeedback] = useState<{ text: string; lastBreath: boolean } | null>(null);

  const cfg = resolveRulesConfig(rulesConfig);
  const partialStart = cfg.fail_max + 1;
  const partialBand =
    partialStart === cfg.partial_max ? `${partialStart}` : `${partialStart}–${cfg.partial_max}`;
  const critBand =
    cfg.crit_sixes_required === 2 ? '6+6' : `${cfg.crit_sixes_required}×6+`;

  const label = getHealthLabel(wounds);
  const labelPt = getHealthLabelPt(label);
  const penalty = getWoundPenalty(wounds);
  const baseDamage = powerRank ? getBaseDamage(powerRank) : null;

  function toggleBox(severity: WoundSeverity, index: number) {
    if (readOnly) return;
    const boxes = [...wounds[severity]];
    boxes[index] = !boxes[index];
    setFeedback(null);
    onChange({
      ...wounds,
      [severity]: boxes,
    });
  }

  function handleQuickDamage(severity: WoundSeverity) {
    if (readOnly) return;
    const res = applyWound(wounds, severity, cfg.strict_out, availableKakugo);
    onChange(res.wounds);

    if (res.triggeredLastBreathHint && cfg.kakugo_last_breath_enabled) {
      setFeedback({
        text: 'Fora de Combate! Você tem Kakugo disponível para acionar Último Fôlego.',
        lastBreath: true,
      });
    } else if (res.wentOut) {
      setFeedback({
        text: 'Personagem caiu Fora de Combate.',
        lastBreath: false,
      });
    } else if (res.escalated) {
      setFeedback({
        text: 'Overflow de ferimento: caixas cheias foram limpas e o dano escalou.',
        lastBreath: false,
      });
    } else {
      setFeedback(null);
    }
  }

  function handleToggleOut() {
    if (readOnly) return;
    setFeedback(null);
    onChange({ ...wounds, out: !wounds.out });
  }

  function handleHealAll() {
    if (readOnly) return;
    setFeedback(null);
    onChange({
      ...wounds,
      light: wounds.light.map(() => false),
      moderate: wounds.moderate.map(() => false),
      severe: wounds.severe.map(() => false),
      out: false,
    });
  }

  const badgeStyle =
    label === 'out'
      ? 'border-red-500/60 bg-red-500/20 text-red-200'
      : label === 'severe'
        ? 'border-red-500/40 bg-red-500/10 text-red-300'
        : label === 'moderate'
          ? 'border-orange-500/40 bg-orange-500/10 text-orange-300'
          : label === 'light'
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';

  return (
    <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HeartPulse className="h-4 w-4 text-red-400" />
          <h3 className="text-sm font-bold text-zinc-100">Ferimentos</h3>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}>
            {labelPt}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-lg px-2 py-0.5 text-xs font-mono font-semibold ${
              penalty < 0 ? 'bg-red-500/15 text-red-300' : 'bg-zinc-800 text-zinc-400'
            }`}
          >
            Penalidade: {penalty === 0 ? '0d' : `${penalty}d`}
          </span>

          {!readOnly && (
            <button
              type="button"
              onClick={handleHealAll}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-400 transition hover:border-emerald-500/50 hover:text-emerald-300"
              title="Limpar todos os ferimentos"
            >
              <RotateCcw className="h-3 w-3" />
              Curar tudo
            </button>
          )}
        </div>
      </div>

      {/* Caixas de ferimento */}
      <div className="grid gap-3 sm:grid-cols-3">
        {SEVERITY_META.map((meta) => {
          const boxes = wounds[meta.key];
          return (
            <div
              key={meta.key}
              className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-200">{meta.label}</span>
                <span className="font-mono text-[11px] text-zinc-500">{meta.penalty}</span>
              </div>

              {boxes.length === 0 ? (
                <p className="text-[11px] text-zinc-600">Sem caixas</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {boxes.map((filled, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={readOnly}
                      onClick={() => toggleBox(meta.key, idx)}
                      aria-label={`${meta.label} ${idx + 1}: ${filled ? 'marcado' : 'livre'}`}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg border-2 text-xs font-black transition ${
                        filled
                          ? meta.activeClass
                          : 'border-zinc-700 bg-zinc-900 text-zinc-600 hover:border-zinc-500'
                      } ${readOnly ? 'cursor-default' : 'cursor-pointer'}`}
                    >
                      {filled ? '✕' : ''}
                    </button>
                  ))}
                </div>
              )}

              {!readOnly && (
                <button
                  type="button"
                  onClick={() => handleQuickDamage(meta.key)}
                  className={`w-full rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${meta.buttonClass}`}
                >
                  +1 Dano {meta.label}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Controle rápido de Fora de Combate */}
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleToggleOut}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              wounds.out
                ? 'border-red-500/60 bg-red-500/20 text-red-200 hover:bg-red-500/30'
                : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-red-500/40 hover:text-red-300'
            }`}
          >
            <Skull className="h-3.5 w-3.5" />
            {wounds.out ? 'Remover "Fora de Combate"' : 'Marcar Fora de Combate'}
          </button>
        </div>
      )}

      {/* Feedback de escalonamento / Último Fôlego */}
      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
            feedback.lastBreath
              ? 'border-purple-500/50 bg-purple-500/10 text-purple-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          {feedback.lastBreath ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-purple-300" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Observações de ferimento */}
      <div className="space-y-1">
        <label htmlFor="wound-notes" className="block text-[11px] font-medium text-zinc-400">
          Notas de ferimentos / sequelas
        </label>
        <textarea
          id="wound-notes"
          rows={2}
          readOnly={readOnly}
          placeholder="Ex.: Braço esquerdo imobilizado, sangramento leve..."
          value={wounds.notes ?? ''}
          onChange={(e) => onChange({ ...wounds, notes: e.target.value })}
          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none read-only:opacity-75"
        />
      </div>

      {/* Referência de Dano Base do Stand */}
      {baseDamage && powerRank && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            Dano Base do Stand (Poder {powerRank})
          </p>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-zinc-900 p-2">
              <p className="text-[10px] text-zinc-500">Parcial ({partialBand})</p>
              <p className="mt-0.5 font-semibold text-amber-300">{baseDamage.partial}</p>
            </div>
            <div className="rounded-lg bg-zinc-900 p-2">
              <p className="text-[10px] text-zinc-500">Limpo (6)</p>
              <p className="mt-0.5 font-semibold text-zinc-100">{baseDamage.clean}</p>
            </div>
            <div className="rounded-lg bg-zinc-900 p-2">
              <p className="text-[10px] text-zinc-500">Crítico ({critBand})</p>
              <p className="mt-0.5 font-semibold text-red-300">{baseDamage.crit}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}