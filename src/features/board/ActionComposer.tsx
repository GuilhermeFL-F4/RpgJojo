import { useEffect, useMemo, useState } from 'react';
import {
  Dices,
  EyeOff,
  Link2,
  Loader2,
  Lock,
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
  tokens: SceneToken[];
  selectedTokenId?: string | null;
  activeSecretPreps: SecretPreparation[];
  actionBlocked?: boolean;
  actionBlockedReason?: string;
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
  tokens,
  selectedTokenId = null,
  activeSecretPreps,
  actionBlocked = false,
  actionBlockedReason,
  initialTab,
  preselectedPrepId = null,
  onClearPreselectedPrep,
  onRefresh,
  onError,
}: ActionComposerProps) {
  const defaultTab: 'action' | 'secret' =
    initialTab ?? (isGm || roomMode === 'modo_b' ? 'action' : 'secret');
  const [tab, setTab] = useState<'action' | 'secret'>(defaultTab);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Aba 1: Requisição de Rolagem (Jogador) / Ação Rápida (Mestre)
  const [intent, setIntent] = useState<PublicIntent>('attack');
  const [description, setDescription] = useState('');
  const [targetTokenId, setTargetTokenId] = useState<string>('');
  const [statKey, setStatKey] = useState<string>('manual');
  const [manualBaseDice, setManualBaseDice] = useState(2);
  const [modifier, setModifier] = useState(0);
  const [useCombo, setUseCombo] = useState(false);
  const [linkedPrepId, setLinkedPrepId] = useState<string>('');
  const [connectionText, setConnectionText] = useState('');

  // Aba 2: Ação Secreta (única que precisa escrever — privada entre jogador e Mestre!)
  const [secretTitle, setSecretTitle] = useState('');
  const [secretDesc, setSecretDesc] = useState('');
  const [secretCreateMarker, setSecretCreateMarker] = useState(false);
  const [secretStatHint, setSecretStatHint] = useState('');

  useEffect(() => {
    if (initialTab) setTab(initialTab);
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
      { key: 'manual', label: 'Manual', dice: manualBaseDice },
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

  const canRollPublicAction = isGm;
  const intentLabel = INTENT_OPTIONS.find((i) => i.value === intent)?.label ?? 'Ação';

  // Para jogador requisitar rolagem: escolhe alvo selecionado (ou escolhido no dropdown), ou próprio token, ou 1º token da cena
  const resolvedRequestTokenId = useMemo(() => {
    if (targetTokenId && tokens.some((t) => t.id === targetTokenId)) return targetTokenId;
    if (selectedTokenId && tokens.some((t) => t.id === selectedTokenId)) return selectedTokenId;
    if (myToken && tokens.some((t) => t.id === myToken.id)) return myToken.id;
    return tokens[0]?.id ?? null;
  }, [targetTokenId, selectedTokenId, myToken, tokens]);

  // Nota: freeRollEnabled segue disponível na aba Dados se o Mestre ligar explicitamente
  void freeRollEnabled;

  async function handleSubmitPublicAction() {
    if (busy || (!isGm && actionBlocked)) return;
    setBusy(true);
    setFeedback(null);
    const autoDesc = description.trim() || intentLabel;

    try {
      if (linkedPrepId) {
        if (!connectionText.trim()) {
          onError('Escreva em segredo ao Mestre como a preparação secreta ajuda agora.');
          setBusy(false);
          return;
        }
        await api.playerProposeSecretUse(creds, {
          secretPrepId: linkedPrepId,
          actionIntent: intent,
          actionDescription: autoDesc,
          connectionExplanation: connectionText.trim(),
          statUsed: isGm && statKey !== 'manual' ? statKey : null,
          baseDice: isGm ? baseDice : 2,
          modifier: isGm ? modifier : 0,
          useCombo: useCombo && comboState.active,
        });
        setFeedback('Proposta secreta enviada ao Mestre para julgamento (+1d / 0d).');
        setDescription('');
        setConnectionText('');
        setLinkedPrepId('');
      } else if (!isGm) {
        // Jogador NÃO customiza dados: envia Requisição de Rolagem ao Mestre (narra na call!)
        if (!resolvedRequestTokenId) {
          onError('Aguarde o Mestre colocar um token na cena ou disparar a rolagem pelo painel Dados.');
          setBusy(false);
          return;
        }
        const prefix = roomMode === 'modo_b' ? `[Combate • ${intentLabel}]` : `[Rolagem • ${intentLabel}]`;
        const comboPart = useCombo && comboState.active ? ' + Combo' : '';
        const notePart = description.trim() ? ` ${description.trim()}` : ' Narrado em call';
        await api.playerRequestInteraction(
          creds,
          resolvedRequestTokenId,
          `${prefix}${comboPart}${notePart}`,
        );
        setFeedback('Requisição de rolagem enviada! O Mestre vai definir/rodar os dados.');
        setDescription('');
        setUseCombo(false);
      } else if (canRollPublicAction) {
        await api.playerExecuteTurnAction(creds, {
          actionIntent: intent,
          actionDescription:
            description.trim() ||
            (statKey === 'manual' ? intentLabel : `${intentLabel} (${statKey})`),
          statUsed: statKey === 'manual' ? null : statKey,
          baseDice,
          modifier,
          useCombo: useCombo && comboState.active,
        });
        setFeedback('Rolagem registrada no feed.');
        setDescription('');
        setUseCombo(false);
      }
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao enviar ação.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitSecretAction() {
    if (!secretTitle.trim() || busy || (!isGm && actionBlocked)) return;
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
      setFeedback('Ação Secreta enviada só ao Mestre (zero aviso para os outros jogadores).');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao enviar Ação Secreta.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
      {/* Abas: Ação Secreta (escrita privada p/ Mestre) & Ação Rápida / Combate (sem precisar digitar) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-0.5">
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
            Ação Secreta (Privada p/ Mestre)
          </button>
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
            {isGm ? 'Ação Rápida / Combate' : 'Pedir Rolagem / Ação'}
          </button>
        </div>

        {feedback && (
          <span className="text-[11px] font-semibold text-emerald-300">{feedback}</span>
        )}
      </div>

      {!isGm && actionBlocked && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] font-semibold text-red-200">
          <Lock className="h-3.5 w-3.5 shrink-0 text-red-400" />
          <span>{actionBlockedReason || 'Aguarde seu turno para agir no combate.'}</span>
        </div>
      )}

      {tab === 'secret' ? (
        <div className="space-y-2.5 text-xs">
          <p className="text-[11px] text-zinc-400">
            Use para o que não pode falar na call: apenas o{' '}
            <strong className="text-sky-300">Mestre</strong> vê este pedido.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={secretTitle}
              onChange={(e) => setSecretTitle(e.target.value)}
              placeholder="O que faz em segredo (ex.: Marco a porta com tinta)"
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-sky-400"
            />
            <input
              type="text"
              value={secretStatHint}
              onChange={(e) => setSecretStatHint(e.target.value)}
              placeholder="Atributo sugerido (opcional)"
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-sky-400"
            />
          </div>
          <textarea
            rows={2}
            value={secretDesc}
            onChange={(e) => setSecretDesc(e.target.value)}
            placeholder="Detalhes privados para o Mestre (opcional)..."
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
              Pedir marca privada (Dono + GM) na minha posição
            </label>

            <button
              type="button"
              disabled={!secretTitle.trim() || busy || (!isGm && actionBlocked)}
              onClick={() => void handleSubmitSecretAction()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-400 px-4 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-sky-300 disabled:opacity-40"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Enviar ao Mestre
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {/* Intenção rápida (1 clique, sem precisar digitar) */}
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

          {/* Vínculo opcional com Preparação Secreta */}
          {activeSecretPreps.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300">
                  <Link2 className="h-3.5 w-3.5" />
                  Usar Preparação Secreta:
                </span>
                <select
                  value={linkedPrepId}
                  onChange={(e) => setLinkedPrepId(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-sky-400"
                >
                  <option value="">Nenhuma</option>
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
                  placeholder="Explique em segredo ao Mestre como ela ajuda agora (ele decide +1d ou 0d)..."
                  className="w-full rounded-lg border border-sky-500/40 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400"
                />
              )}
            </div>
          )}

          {/* Controle do Jogador (SOMENTE requisição ao Mestre — zero customização de dados) vs Mestre */}
          {!isGm ? (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
              <p className="text-[11px] text-zinc-400">
                Fale na call o que vai fazer e clique para{' '}
                <strong className="text-amber-300">requisitar a rolagem</strong> — o Mestre escolhe
                os dados e roda ou libera para você.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {tokens.length > 0 && !linkedPrepId && (
                  <select
                    aria-label="Alvo na cena"
                    value={targetTokenId}
                    onChange={(e) => setTargetTokenId(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-semibold text-zinc-100 outline-none focus:border-amber-400"
                  >
                    <option value="">
                      Alvo: {selectedTokenId ? 'Token selecionado' : 'Meu personagem / Cena'}
                    </option>
                    {tokens.map((tok) => (
                      <option key={tok.id} value={tok.id}>
                        {tok.label}
                      </option>
                    ))}
                  </select>
                )}

                {comboState.active && (
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-purple-500/40 bg-purple-500/15 px-2 py-1 text-[10px] font-bold text-purple-200">
                    <input
                      type="checkbox"
                      checked={useCombo}
                      onChange={(e) => setUseCombo(e.target.checked)}
                      className="h-3 w-3 accent-purple-400"
                    />
                    <Sparkles className="h-3 w-3" />
                    Quero usar Combo (+{comboState.bonus_dice}d)
                  </label>
                )}

                <button
                  type="button"
                  disabled={
                    busy ||
                    actionBlocked ||
                    (Boolean(linkedPrepId) && !connectionText.trim()) ||
                    (!linkedPrepId && !resolvedRequestTokenId)
                  }
                  onClick={() => void handleSubmitPublicAction()}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-1.5 text-xs font-black text-zinc-950 transition hover:bg-amber-300 disabled:opacity-40"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  {linkedPrepId ? 'Enviar p/ Julgamento' : `Pedir Rolagem (${intentLabel})`}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
              <select
                aria-label="Atributo ou base manual"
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
                  Combo (+{comboState.bonus_dice}d)
                </label>
              )}

              <div className="ml-auto flex items-center gap-2">
                <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] font-bold text-amber-300">
                  {pool.isLowestMode ? `${pool.diceToRoll}d6 menor` : `${pool.diceToRoll}d6`}
                </span>

                <button
                  type="button"
                  disabled={busy || (Boolean(linkedPrepId) && !connectionText.trim())}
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
                  {linkedPrepId ? 'Enviar p/ Julgamento' : 'Rolar'}
                </button>
              </div>
            </div>
          )}

          {/* Nota curta opcional */}
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Nota curta opcional (pode deixar vazio e narrar na call)..."
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-1.5 text-[11px] text-zinc-200 outline-none focus:border-amber-400"
          />

          {!isGm && !linkedPrepId && !resolvedRequestTokenId && (
            <p className="text-[11px] text-zinc-500">
              Aguarde o Mestre adicionar um token na cena (ou disparar sua rolagem pelo painel de
              Dados).
            </p>
          )}
        </div>
      )}
    </section>
  );
}
