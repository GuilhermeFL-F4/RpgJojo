import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Dices,
  EyeOff,
  HeartPulse,
  Loader2,
  Send,
  Sparkles,
  Swords,
} from 'lucide-react';
import type {
  Character,
  ComboState,
  Prompt,
  RoomRulesConfig,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { rankToDice, resolvePoolSize } from '../../lib/rules/dice';
import { getWoundPenalty } from '../../lib/rules/wounds';

type RollMode = 'normal' | 'advantage' | 'disadvantage' | 'force_lowest';

interface StatOption {
  key: string;
  label: string;
  dice: number;
}

interface GmRollRequestCardProps {
  creds: SessionCreds;
  prompt: Prompt;
  linkedChar: Character | null;
  rulesConfig: RoomRulesConfig;
  comboState: ComboState;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const STAND_STATS: ReadonlyArray<readonly [string, string]> = [
  ['poder', 'Poder'],
  ['velocidade', 'Velocidade'],
  ['alcance', 'Alcance'],
  ['durabilidade', 'Durabilidade'],
  ['precisao', 'Precisão'],
  ['potencial', 'Potencial'],
];

function buildCharStatOptions(ch: Character | null, manualBase: number): StatOption[] {
  const list: StatOption[] = [{ key: 'manual', label: `Manual (${manualBase}d)`, dice: manualBase }];
  if (!ch) return list;
  const h = ch.core_data.human_stats;
  list.push(
    { key: 'Físico', label: `Físico (${h.fisico}d)`, dice: h.fisico },
    { key: 'Mente', label: `Mente (${h.mente}d)`, dice: h.mente },
    { key: 'Presença', label: `Presença (${h.presenca}d)`, dice: h.presenca },
  );
  const s = ch.core_data.stats as Record<string, string | undefined>;
  for (const [k, lbl] of STAND_STATS) {
    const rk = s[k];
    const d = rankToDice(rk);
    if (d !== null) {
      list.push({ key: lbl, label: `${lbl} ${rk} (${d}d)`, dice: d });
    }
  }
  return list;
}

export function GmRollRequestCard({
  creds,
  prompt,
  linkedChar,
  rulesConfig,
  comboState,
  onRefresh,
  onError,
}: GmRollRequestCardProps) {
  const pl = prompt.payload as Record<string, unknown>;
  const actorNick = String(pl.actor_nick ?? 'Jogador');
  const actorLabel = linkedChar?.core_data.char_name || actorNick;
  const tokenLabel = String(pl.token_label ?? '');
  const rawMessage = String(pl.message ?? '');

  const isCombatRollRequest =
    rawMessage.startsWith('[Combate') || rawMessage.startsWith('[Rolagem');
  const wantsComboHint = rawMessage.includes('+ Combo');

  const [expanded, setExpanded] = useState(isCombatRollRequest);
  const [statKey, setStatKey] = useState<string>('manual');
  const [manualBase, setManualBase] = useState<number>(2);
  const [rollMode, setRollMode] = useState<RollMode>('normal');
  const [modeAmount, setModeAmount] = useState<number>(1);
  const [extraMod, setExtraMod] = useState<number>(0);
  const [includeWound, setIncludeWound] = useState<boolean>(false);
  const [useCombo, setUseCombo] = useState<boolean>(wantsComboHint && comboState.active);
  const [isSecret, setIsSecret] = useState<boolean>(false);
  const [customNote, setCustomNote] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const statChoices = useMemo(
    () => buildCharStatOptions(linkedChar, manualBase),
    [linkedChar, manualBase],
  );
  const selectedStat = statChoices.find((s) => s.key === statKey) ?? statChoices[0];
  const woundPenalty = linkedChar ? getWoundPenalty(linkedChar.wounds) : 0;

  const baseDice = selectedStat.key === 'manual' ? manualBase : selectedStat.dice;
  const modeMod =
    rollMode === 'advantage'
      ? Math.max(1, modeAmount)
      : rollMode === 'disadvantage'
        ? -Math.max(1, modeAmount)
        : 0;
  const woundMod = includeWound ? woundPenalty : 0;
  const comboDice = useCombo && comboState.active && rollMode !== 'force_lowest'
    ? comboState.bonus_dice
    : 0;

  const effectiveBase = rollMode === 'force_lowest' ? 0 : baseDice;
  const effectiveMod = rollMode === 'force_lowest' ? 0 : modeMod + extraMod + woundMod;
  const pool = resolvePoolSize(effectiveBase, [effectiveMod, comboDice], rulesConfig);

  const modeTag =
    rollMode === 'advantage'
      ? `Vantagem +${modeAmount}d`
      : rollMode === 'disadvantage'
        ? `Desvantagem −${modeAmount}d`
        : rollMode === 'force_lowest'
          ? `${rulesConfig.min_lowest_dice}d6 menor`
          : 'Normal';

  async function handleGmRollNow() {
    if (busyAction) return;
    setBusyAction('roll_now');
    try {
      const cleanReq = rawMessage.replace(/^\[(Combate|Rolagem)[^\]]*\]\s*/i, '').trim();
      const desc = customNote.trim() || cleanReq || (tokenLabel ? `Alvo: ${tokenLabel}` : 'Ação');
      const statDisplay = selectedStat.key === 'manual' ? null : selectedStat.key;

      await api.submitRoll(creds, {
        label: `${actorLabel} — ${desc}`,
        statUsed: statDisplay,
        baseDice: effectiveBase,
        modifier: effectiveMod,
        useCombo: rollMode === 'force_lowest' ? false : useCombo && comboState.active,
        isSecret,
        context: {
          on_behalf_of_participant_id: prompt.from_participant_id,
          on_behalf_of_name: actorLabel,
          request_prompt_id: prompt.id,
          roll_mode: rollMode,
          mode_amount: rollMode === 'normal' ? 0 : modeAmount,
          target_label: tokenLabel || undefined,
        },
      });
      await api.gmResolvePrompt(creds, prompt.id, 'resolved');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao rolar requisição.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendToPlayerToRoll() {
    if (busyAction || !prompt.from_participant_id) return;
    setBusyAction('send_player');
    try {
      const cleanReq = rawMessage.replace(/^\[(Combate|Rolagem)[^\]]*\]\s*/i, '').trim();
      const statDisplay =
        selectedStat.key === 'manual' ? `${effectiveBase}d6 (Manual)` : selectedStat.key;
      const reason =
        customNote.trim() ||
        (cleanReq ? `${cleanReq} • ${modeTag}` : `${statDisplay} • ${modeTag}`);

      await api.gmCreatePrompt(creds, {
        targetParticipantId: prompt.from_participant_id,
        kind: 'test_request',
        payload: {
          stat: statDisplay,
          base_dice: effectiveBase,
          modifier: effectiveMod,
          reason,
          is_secret: isSecret,
        },
      });
      await api.gmResolvePrompt(creds, prompt.id, 'resolved');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao enviar teste ao jogador.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResolve(status: 'resolved' | 'dismissed') {
    if (busyAction) return;
    setBusyAction(status);
    try {
      await api.gmResolvePrompt(creds, prompt.id, status);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao atualizar pedido.');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <article
      className={`space-y-2 rounded-xl border p-3 text-xs ${
        isCombatRollRequest
          ? 'border-amber-400/55 bg-amber-500/10'
          : 'border-zinc-700 bg-zinc-950/80'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                isCombatRollRequest
                  ? 'bg-red-500/25 text-red-200'
                  : 'bg-zinc-800 text-amber-300'
              }`}
            >
              {isCombatRollRequest && <Swords className="h-2.5 w-2.5" />}
              {isCombatRollRequest ? 'Requisição de Rolagem' : 'Interação Pública'}
            </span>
            {wantsComboHint && comboState.active && (
              <span className="inline-flex items-center gap-0.5 rounded bg-purple-500/25 px-1.5 py-0.5 text-[9px] font-bold text-purple-200">
                <Sparkles className="h-2.5 w-2.5" />
                Pediu Combo
              </span>
            )}
          </div>
          <p className="mt-1 font-bold text-zinc-100">
            {actorLabel}
            {tokenLabel && tokenLabel !== actorLabel ? ` → ${tokenLabel}` : ''}
          </p>
          {rawMessage && <p className="mt-0.5 text-[11px] text-zinc-300">{rawMessage}</p>}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-zinc-950 px-2 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-400 hover:text-zinc-950"
        >
          <Dices className="h-3 w-3" />
          {expanded ? 'Ocultar' : 'Rolar / Custom'}
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {/* Controles inline de rolagem do Mestre (Manual livre ou Template da ficha) */}
      {expanded && (
        <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={selectedStat.key}
              onChange={(e) => setStatKey(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-semibold text-zinc-100 outline-none focus:border-amber-400"
            >
              {statChoices.map((sc) => (
                <option key={sc.key} value={sc.key}>
                  {sc.label}
                </option>
              ))}
            </select>

            {selectedStat.key === 'manual' && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5">
                <span className="text-[10px] text-zinc-400">Dados:</span>
                <button
                  type="button"
                  onClick={() => setManualBase((n) => Math.max(0, n - 1))}
                  className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                >
                  −
                </button>
                <span className="font-mono font-bold text-amber-300">{manualBase}d</span>
                <button
                  type="button"
                  onClick={() => setManualBase((n) => Math.min(rulesConfig.max_dice, n + 1))}
                  className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                >
                  +
                </button>
              </div>
            )}
          </div>

          {/* Modo: Normal / Vantagem / Desvantagem / 2d6 menor */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex flex-wrap rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
              {(
                [
                  ['normal', 'Normal'],
                  ['advantage', 'Vant.'],
                  ['disadvantage', 'Desv.'],
                  ['force_lowest', `${rulesConfig.min_lowest_dice}d6 menor`],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setRollMode(m)}
                  className={`rounded px-2 py-0.5 text-[10px] font-bold transition ${
                    rollMode === m
                      ? m === 'advantage'
                        ? 'bg-emerald-400 text-zinc-950'
                        : m === 'disadvantage' || m === 'force_lowest'
                          ? 'bg-red-400 text-zinc-950'
                          : 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {(rollMode === 'advantage' || rollMode === 'disadvantage') && (
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setModeAmount(n)}
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      modeAmount === n
                        ? rollMode === 'advantage'
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'bg-red-500 text-zinc-950'
                        : 'border border-zinc-700 bg-zinc-900 text-zinc-300'
                    }`}
                  >
                    {rollMode === 'advantage' ? `+${n}d` : `−${n}d`}
                  </button>
                ))}
              </div>
            )}

            {rollMode !== 'force_lowest' && (
              <div className="ml-auto inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5">
                <span className="text-[9px] text-zinc-400">Extra:</span>
                <button
                  type="button"
                  onClick={() => setExtraMod((v) => Math.max(-6, v - 1))}
                  className="px-0.5 font-bold text-zinc-300 hover:text-amber-300"
                >
                  −
                </button>
                <span className="font-mono text-[10px] font-bold text-zinc-100">
                  {extraMod > 0 ? `+${extraMod}d` : `${extraMod}d`}
                </span>
                <button
                  type="button"
                  onClick={() => setExtraMod((v) => Math.min(6, v + 1))}
                  className="px-0.5 font-bold text-zinc-300 hover:text-amber-300"
                >
                  +
                </button>
              </div>
            )}
          </div>

          {/* Toggles opcionais + nota */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            {woundPenalty < 0 && (
              <button
                type="button"
                onClick={() => setIncludeWound((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${
                  includeWound
                    ? 'border-red-400 bg-red-500/20 text-red-200'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                }`}
              >
                <HeartPulse className="h-2.5 w-2.5" />
                Ferimento ({woundPenalty}d)
              </button>
            )}
            {comboState.active && rollMode !== 'force_lowest' && (
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 font-semibold text-purple-200">
                <input
                  type="checkbox"
                  checked={useCombo}
                  onChange={(e) => setUseCombo(e.target.checked)}
                  className="h-2.5 w-2.5 accent-purple-400"
                />
                Combo (+{comboState.bonus_dice}d)
              </label>
            )}
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-200">
              <input
                type="checkbox"
                checked={isSecret}
                onChange={(e) => setIsSecret(e.target.checked)}
                className="h-2.5 w-2.5 accent-sky-400"
              />
              <EyeOff className="h-2.5 w-2.5" />
              Só GM / Cego
            </label>
          </div>

          <input
            type="text"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="Nota curta opcional para o feed..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
          />

          {/* Ações de rolagem */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] font-black text-amber-300">
              {pool.isLowestMode ? `${pool.diceToRoll}d6 menor` : `${pool.diceToRoll}d6`}
            </span>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleGmRollNow()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-[11px] font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
              title="Você (Mestre) roda a rolagem agora com esses dados customizados"
            >
              {busyAction === 'roll_now' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Dices className="h-3 w-3" />
              )}
              Rolar Agora
            </button>

            {prompt.from_participant_id && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSendToPlayerToRoll()}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1.5 text-[10px] font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                title="Envia estes dados fechados para o jogador apenas clicar em Rolar (sem poder editar)"
              >
                {busyAction === 'send_player' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                Mandar PC Rolar
              </button>
            )}
          </div>
        </div>
      )}

      {/* Ações rápidas sem rolagem */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleResolve('resolved')}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40"
        >
          <Check className="h-3 w-3" />
          Acontece Direto
        </button>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleResolve('dismissed')}
          className="ml-auto rounded-lg border border-zinc-700 px-2.5 py-1 text-[10px] text-zinc-400 hover:text-red-300 disabled:opacity-40"
        >
          Dispensar
        </button>
      </div>
    </article>
  );
}
