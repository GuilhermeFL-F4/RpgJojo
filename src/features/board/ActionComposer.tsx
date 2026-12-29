import { useEffect, useMemo, useState } from 'react';
import {
  Dices,
  EyeOff,
  Link2,
  Loader2,
  MapPin,
  Send,
  Sparkles,
  Swords,
} from 'lucide-react';
import type {
  ActionIntent,
  Character,
  ComboState,
  RoomMode,
  RoomRulesConfig,
  SceneToken,
  SecretPreparation,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { rankToDice, resolvePoolSize } from '../../lib/rules/dice';

type PublicIntent = Exclude<ActionIntent, 'secret' | 'reaction'>;

interface ActionComposerProps {
  creds: SessionCreds;
  isGm: boolean;
  roomMode: RoomMode;
  freeRollEnabled: boolean;
  comboState: ComboState;
  rulesConfig: RoomRulesConfig;
  character: Character | null;
  myToken: SceneToken | null;
  activeSecretPreps: SecretPreparation[];
  initialTab?: 'action' | 'secret';
  preselectedPrepId?: string | null;
  onClearPreselectedPrep?: () => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const INTENT_OPTIONS: ReadonlyArray<{ value: PublicIntent; label: string }> = [
  { value: 'free', label: 'Ação Livre' },
  { value: 'attack', label: 'Atacar' },
  { value: 'advantage', label: 'Vantagem / Defesa' },
  { value: 'narrative_effect', label: 'Efeito Narrativo' },
  { value: 'combo', label: 'Preparar Combo' },
  { value: 'study', label: 'Estudar Inimigo' },
];

const QUICK_MODS = [-3, -2, -1, 0, 1, 2, 3];

export function ActionComposer({
  creds,
  isGm,
  roomMode,
  freeRollEnabled,
  comboState,
  rulesConfig,
  character,
  myToken,
  activeSecretPreps,
  initialTab = 'action',
  preselectedPrepId = null,
  onClearPreselectedPrep,
  onRefresh,
  onError,
}: ActionComposerProps) {
  const [tab, setTab] = useState<'action' | 'secret'>(initialTab);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Aba 1: Ação Pública / Proposta de Uso de Segredo
  const [intent, setIntent] = useState<PublicIntent>('free');
  const [description, setDescription] = useState('');
  const [statKey, setStatKey] = useState<string>('manual');
  const [manualBaseDice, setManualBaseDice] = useState(2);
  const [modifier, setModifier] = useState(0);
  const [useCombo, setUseCombo] = useState(false);
  const [linkedPrepId, setLinkedPrepId] = useState<string>('');
  const [connectionText, setConnectionText] = useState('');

  // Aba 2: Ação Secreta (Privada p/ Mestre)
  const [secretTitle, setSecretTitle] = useState('');
  const [secretDesc, setSecretDesc] = useState('');
  const [secretCreateMarker, setSecretCreateMarker] = useState(false);
  const [secretStatHint, setSecretStatHint] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (preselectedPrepId) {
      setTab('action');
      setLinkedPrepId(preselectedPrepId);
      onClearPreselectedPrep?.();
    }
  }, [preselectedPrepId, onClearPreselectedPrep]);

  const statChoices = useMemo(() => {
    const list: Array<{ key: string; label: string; dice: number }> = [
      { key: 'manual', label: 'Livre (manual)', dice: manualBaseDice },
    ];
    if (character) {
      const h = character.core_data.human_stats;
      list.push(
        { key: 'Físico', label: `Físico (${h.fisico}d)`, dice: h.fisico },
        { key: 'Mente', label: `Mente (${h.mente}d)`, dice: h.mente },
        { key: 'Presença', label: `Presença (${h.presenca}d)`, dice: h.presenca },
      );
      const s = character.core_data.stats;
      const standEntries: Array<[string, string | undefined]> = [
        ['Poder', s.poder],
        ['Velocidade', s.velocidade],
        ['Alcance', s.alcance],
        ['Durabilidade', s.durabilidade],
        ['Precisão', s.precisao],
        ['Potencial', s.potencial],
      ];
      for (const [label, rank] of standEntries) {
        const d = rankToDice(rank);
        if (d !== null) {
          list.push({ key: label, label: `${label} ${rank} (${d}d)`, dice: d });
        }
      }
    }
    return list;
  }, [character, manualBaseDice]);

  const selectedStat = statChoices.find((s) => s.key === statKey) ?? statChoices[0];
  const baseDice = statKey === 'manual' ? manualBaseDice : selectedStat.dice;
  const comboDice = useCombo && comboState.active ? comboState.bonus_dice : 0;
  const pool = resolvePoolSize(baseDice, [modifier, comboDice], rulesConfig);

  const canRollPublicAction =
    isGm || roomMode === 'modo_b' || freeRollEnabled || Boolean(linkedPrepId);

  async function handleSubmitPublicAction() {
    if (!description.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (linkedPrepId) {
        if (!connectionText.trim()) {
          onError('Explique ao Mestre como a preparação secreta ajuda nesta ação.');
          setBusy(false);
          return;
        }
        await api.playerProposeSecretUse(creds, {
          secretPrepId: linkedPrepId,
          actionIntent: intent,
          actionDescription: description.trim(),
          connectionExplanation: connectionText.trim(),
          statUsed: statKey === 'manual' ? null : statKey,
          baseDice,
          modifier,
          useCombo: useCombo && comboState.active,
        });
        setFeedback('Proposta enviada em sigilo ao Mestre para julgamento (+1d / 0d).');
        setDescription('');
        setConnectionText('');
        setLinkedPrepId('');
      } else {
        await api.playerExecuteTurnAction(creds, {
          actionIntent: intent,
          actionDescription: description.trim(),
          statUsed: statKey === 'manual' ? null : statKey,
          baseDice,
          modifier,
          useCombo: useCombo && comboState.active,
        });
        setFeedback('Ação rolada e registrada no feed.');
        setDescription('');
        setUseCombo(false);
      }
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao executar ação.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitSecretAction() {
    if (!secretTitle.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await api.playerSubmitSecretAction(creds, {
        title: secretTitle.trim(),
        description: secretDesc.trim(),
        createMarker: secretCreateMarker,
        xPct: myToken ? Number(myToken.x_pct) : null,
        yPct: myToken ? Number(myToken.y_pct) : null,
        statHint: secretStatHint.trim() || null,
      });
      setSecretTitle('');
      setSecretDesc('');
      setSecretStatHint('');
      setSecretCreateMarker(false);
      setFeedback('Ação Secreta enviada apenas ao Mestre (zero aviso para os outros jogadores).');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao enviar Ação Secreta.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
      {/* Abas */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-0.5">
          <button
            type="button"
            onClick={() => {
              setTab('action');
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-bold transition ${
              tab === 'action'
                ? 'bg-amber-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Swords className="h-3.5 w-3.5" />
            Declarar Ação
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('secret');
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-bold transition ${
              tab === 'secret'
                ? 'bg-sky-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            Ação Secreta (Só GM)
          </button>
        </div>

        {feedback && (
          <span className="text-[11px] font-semibold text-emerald-300">{feedback}</span>
        )}
      </div>

      {tab === 'action' ? (
        <div className="space-y-2.5 text-xs">
          {/* Intenção */}
          <div className="flex flex-wrap gap-1.5">
            {INTENT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setIntent(opt.value)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                  intent === opt.value
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Descrição narrativa */}
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Descreva o que faz e como faz (ex.: Ergo uma parede de pedra para bloquear a linha de visão...)"
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-amber-400"
          />

          {/* Vínculo opcional com Preparação Secreta */}
          {activeSecretPreps.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300">
                  <Link2 className="h-3.5 w-3.5" />
                  Vincular Preparação Secreta (opcional):
                </span>
                <select
                  value={linkedPrepId}
                  onChange={(e) => setLinkedPrepId(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-sky-400"
                >
                  <option value="">Nenhuma (ação normal)</option>
                  {activeSecretPreps.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
              {linkedPrepId && (
                <input
                  type="text"
                  value={connectionText}
                  onChange={(e) => setConnectionText(e.target.value)}
                  placeholder="Explique ao Mestre como essa preparação ajuda agora (ele decide se dá +1d ou 0d)..."
                  className="w-full rounded-lg border border-sky-500/40 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400"
                />
              )}
            </div>
          )}

          {/* Status / Base + Vantagem/Desvantagem livre */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
            <select
              aria-label="Atributo ou base de dados"
              value={statKey}
              onChange={(e) => setStatKey(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-semibold text-zinc-100 outline-none focus:border-amber-400"
            >
              {statChoices.map((sc) => (
                <option key={sc.key} value={sc.key}>
                  {sc.label}
                </option>
              ))}
            </select>

            {statKey === 'manual' && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px]">
                <span className="text-zinc-400">Base:</span>
                <button
                  type="button"
                  onClick={() => setManualBaseDice((d) => Math.max(0, d - 1))}
                  className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                >
                  −
                </button>
                <span className="font-mono font-bold text-amber-300">{manualBaseDice}d</span>
                <button
                  type="button"
                  onClick={() => setManualBaseDice((d) => Math.min(rulesConfig.max_dice, d + 1))}
                  className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                >
                  +
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] font-semibold uppercase text-zinc-400">Vant/Desv:</span>
              {QUICK_MODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModifier(m)}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition ${
                    modifier === m
                      ? m > 0
                        ? 'bg-emerald-400 text-zinc-950'
                        : m < 0
                          ? 'bg-red-400 text-zinc-950'
                          : 'bg-amber-400 text-zinc-950'
                      : 'border border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600'
                  }`}
                >
                  {m > 0 ? `+${m}` : m}
                </button>
              ))}
            </div>

            {comboState.active && (
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-purple-500/40 bg-purple-500/15 px-2 py-1 text-[10px] font-bold text-purple-200">
                <input
                  type="checkbox"
                  checked={useCombo}
                  onChange={(e) => setUseCombo(e.target.checked)}
                  className="h-3 w-3 accent-purple-400"
                />
                <Sparkles className="h-3 w-3" />
                Usar Combo de {comboState.from_name} (+{comboState.bonus_dice}d)
              </label>
            )}

            <div className="ml-auto flex items-center gap-2">
              <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] font-bold text-amber-300">
                {pool.isLowestMode
                  ? `${pool.diceToRoll}d6 (menor)`
                  : `${pool.diceToRoll}d6${pool.cappedAtSix ? ` (teto ${rulesConfig.max_dice}d)` : ''}`}
              </span>

              <button
                type="button"
                disabled={
                  busy ||
                  !description.trim() ||
                  (Boolean(linkedPrepId) && !connectionText.trim()) ||
                  !canRollPublicAction
                }
                onClick={() => void handleSubmitPublicAction()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-40"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : linkedPrepId ? (
                  <Send className="h-3.5 w-3.5" />
                ) : (
                  <Dices className="h-3.5 w-3.5" />
                )}
                {linkedPrepId ? 'Enviar p/ Julgamento' : 'Agir & Rolar'}
              </button>
            </div>
          </div>

          {!canRollPublicAction && (
            <p className="text-[11px] text-zinc-500">
              Rolagem livre fora do Combate está desativada — aguarde um Pedido de Teste do Mestre,
              envie uma Ação Secreta ou peça para o Mestre ativar Rolagem Livre.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          <p className="text-[11px] text-zinc-400">
            Apenas o <strong className="text-sky-300">Mestre</strong> recebe este pedido. Ele
            decide se aceita direto, pede rolagem secreta ou nega (com custo zero).
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={secretTitle}
              onChange={(e) => setSecretTitle(e.target.value)}
              placeholder="Título curto (ex.: Marcar a porta com tinta)"
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-sky-400"
            />
            <input
              type="text"
              value={secretStatHint}
              onChange={(e) => setSecretStatHint(e.target.value)}
              placeholder="Atributo sugerido (opcional, ex.: Precisão / Mente)"
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-sky-400"
            />
          </div>
          <textarea
            rows={2}
            value={secretDesc}
            onChange={(e) => setSecretDesc(e.target.value)}
            placeholder="Descreva o que faz escondido e onde..."
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-sky-400"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
              <input
                type="checkbox"
                checked={secretCreateMarker}
                onChange={(e) => setSecretCreateMarker(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-400"
              />
              <MapPin className="h-3.5 w-3.5 text-sky-400" />
              Pedir marca privada (Dono + GM) na minha posição atual
            </label>

            <button
              type="button"
              disabled={!secretTitle.trim() || busy}
              onClick={() => void handleSubmitSecretAction()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-400 px-4 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-sky-300 disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Enviar em Segredo
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
