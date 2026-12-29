import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Dices,
  EyeOff,
  Link2,
  Loader2,
  MessageSquare,
  Share2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  Character,
  ComboState,
  Condition,
  ParticipantMe,
  Prompt,
  ReactionPromptPayload,
  ReactionType,
  RoomRulesConfig,
  TestRequestPayload,
  WhisperCluePayload,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { resolvePoolSize } from '../../lib/rules/dice';
import { canReactToPrompt } from '../../lib/rules/permissions';
import { getSeverityLabelPt } from '../../lib/rules/wounds';

interface PriorityModalsProps {
  creds: SessionCreds;
  me: ParticipantMe;
  myCharacter: Character | null;
  myTokenId: string | null;
  conditions: Condition[];
  rulesConfig: RoomRulesConfig;
  comboState: ComboState;
  prompts: Prompt[];
  secretPrompts: Prompt[];
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const REACTION_LABEL: Record<ReactionType | 'narrative', string> = {
  narrative: 'Reação / Defesa Narrativa',
  esquivar: 'Esquivar',
  bloquear: 'Bloquear',
  contra_atacar: 'Contra-atacar',
};

export function PriorityModals({
  creds,
  me,
  myCharacter,
  myTokenId,
  conditions,
  rulesConfig,
  comboState,
  prompts,
  secretPrompts,
  onRefresh,
  onError,
}: PriorityModalsProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [minimizedIds, setMinimizedIds] = useState<Record<string, boolean>>({});
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});
  const [useComboForTest, setUseComboForTest] = useState(false);

  const allPrompts = useMemo(() => {
    const map = new Map<string, Prompt>();
    for (const p of prompts) map.set(p.id, p);
    for (const p of secretPrompts) map.set(p.id, p);
    return Array.from(map.values()).sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
  }, [prompts, secretPrompts]);

  const actionablePrompts = useMemo(() => {
    return allPrompts.filter((p) => {
      if (dismissedIds[p.id]) return false;
      if (
        (p.kind === 'test_request' || p.kind === 'reaction_prompt') &&
        p.status === 'pending' &&
        p.target_participant_id === me.id
      ) {
        return true;
      }
      if (
        (p.kind === 'secret_action_request' || p.kind === 'secret_use_proposal') &&
        p.status === 'awaiting_roll' &&
        p.from_participant_id === me.id
      ) {
        return true;
      }
      if (
        p.kind === 'whisper_clue' &&
        p.target_participant_id === me.id &&
        !p.is_shared
      ) {
        return true;
      }
      return false;
    });
  }, [allPrompts, me.id, dismissedIds]);

  const activeModal = actionablePrompts.find((p) => !minimizedIds[p.id]) ?? null;
  const minimizedList = actionablePrompts.filter((p) => minimizedIds[p.id]);

  async function handleRollTestRequest(pr: Prompt) {
    const pl = pr.payload as TestRequestPayload;
    const baseDice = typeof pl.base_dice === 'number' ? pl.base_dice : 2;
    const mod = typeof pl.modifier === 'number' ? pl.modifier : 0;
    setBusyId(pr.id);
    try {
      await api.submitRoll(creds, {
        label: pl.reason || `Teste de ${pl.stat || 'Atributo'}`,
        statUsed: pl.stat || null,
        baseDice,
        modifier: mod,
        promptId: pr.id,
        useCombo: useComboForTest && comboState.active,
        isSecret: Boolean(pl.is_secret),
      });
      setUseComboForTest(false);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao rolar teste solicitado.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRollReaction(pr: Prompt) {
    const pl = pr.payload as ReactionPromptPayload;
    const baseDice = pl.is_lowest_mode ? 0 : typeof pl.base_dice === 'number' ? pl.base_dice : 2;
    const gmReactionMod = pl.is_lowest_mode
      ? 0
      : typeof pl.reaction_modifier === 'number'
        ? pl.reaction_modifier
        : 0;
    const gmType = pl.gm_reaction_type ?? 'narrative';
    const statLabel = pl.stat_label || `${baseDice}d6 (Mestre)`;

    setBusyId(pr.id);
    try {
      await api.submitRoll(creds, {
        label: `${REACTION_LABEL[gmType]} vs ${pl.attacker_name} — ${pl.move_name}`,
        statUsed: statLabel,
        baseDice,
        modifier: gmReactionMod,
        promptId: pr.id,
        useCombo: false,
        isSecret: Boolean(pl.is_secret),
        context: {
          is_reaction: true,
          gm_reaction_type: gmType,
          attacker_name: pl.attacker_name,
          move_name: pl.move_name,
          incoming_damage: pl.incoming_damage,
        },
      });

      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao rolar defesa/reação.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRollSecretAction(pr: Prompt) {
    setBusyId(pr.id);
    try {
      await api.playerRollSecretAction(creds, pr.id);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao executar rolagem secreta.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRollAdjudgedSecretUse(pr: Prompt) {
    setBusyId(pr.id);
    try {
      await api.playerRollAdjudgedSecretUse(creds, pr.id);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao rolar ação julgada.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleShareWhisper(pr: Prompt) {
    setBusyId(pr.id);
    try {
      await api.shareWhisperClue(creds, pr.id);
      setDismissedIds((prev) => ({ ...prev, [pr.id]: true }));
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao compartilhar pista com a mesa.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      {/* Pílulas de alertas minimizados */}
      {minimizedList.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {minimizedList.map((pr) => (
            <button
              key={pr.id}
              type="button"
              onClick={() =>
                setMinimizedIds((prev) => {
                  const next = { ...prev };
                  delete next[pr.id];
                  return next;
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold shadow ${
                pr.kind === 'reaction_prompt'
                  ? 'border-red-400/70 bg-red-500/20 text-red-100 hover:bg-red-500/30'
                  : 'border-amber-400/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              }`}
            >
              <Bell className="h-3.5 w-3.5 animate-pulse" />
              {pr.kind === 'reaction_prompt'
                ? 'Ataque recebido — Responder!'
                : pr.kind === 'test_request'
                  ? 'Pedido de Teste pendente — Abrir'
                  : pr.kind === 'secret_action_request'
                    ? 'Rolagem Secreta liberada — Abrir'
                    : pr.kind === 'secret_use_proposal'
                      ? 'Preparação julgada pelo Mestre — Rolar'
                      : 'Pista Sussurrada — Abrir'}
            </button>
          ))}
        </div>
      )}

      {/* Modal Prioritário Ativo */}
      {activeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
          <div
            className={`w-full max-w-md space-y-4 rounded-2xl border bg-zinc-950 p-5 shadow-2xl ${
              activeModal.kind === 'reaction_prompt'
                ? 'border-red-500/60'
                : 'border-amber-500/45'
            }`}
          >
            {/* 0. AÇÃO / ATAQUE DE INIMIGO / NPC (100% definido pelo Mestre — 1 clique p/ jogador!) */}
            {activeModal.kind === 'reaction_prompt' && (() => {
              const pl = activeModal.payload as ReactionPromptPayload;
              const allowed: ReactionType[] = Array.isArray(pl.allowed_reactions)
                ? pl.allowed_reactions
                : [];
              const condCheck = canReactToPrompt(activeModal, conditions, {
                charId: myCharacter?.id,
                tokenId: myTokenId,
              });
              const canReact = condCheck.allowed && allowed.length > 0;
              const gmType = pl.gm_reaction_type ?? 'narrative';
              const baseDice = pl.is_lowest_mode
                ? 0
                : typeof pl.base_dice === 'number'
                  ? pl.base_dice
                  : 2;
              const gmReactionMod = pl.is_lowest_mode
                ? 0
                : typeof pl.reaction_modifier === 'number'
                  ? pl.reaction_modifier
                  : 0;
              const pool = resolvePoolSize(baseDice, [gmReactionMod], rulesConfig);

              const dmgLabel =
                pl.incoming_damage === 'tactical'
                  ? 'Narrativo / Tático'
                  : getSeverityLabelPt(pl.incoming_damage);

              return (
                <>
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                    <h3 className="flex items-center gap-2 text-sm font-black text-red-300">
                      <AlertTriangle className="h-4 w-4 text-red-400" />
                      Ação de Inimigo / NPC! {pl.is_aoe ? '(Área / AoE)' : ''}
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setMinimizedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-400 hover:text-white"
                    >
                      Minimizar
                    </button>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="space-y-1 rounded-xl border border-red-500/35 bg-red-500/10 p-3">
                      <p className="font-black text-zinc-50">
                        {pl.attacker_name} — {pl.move_name}
                      </p>
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        <span className="rounded bg-zinc-950/80 px-2 py-0.5 font-mono text-amber-300">
                          Rank {pl.attack_rank}
                        </span>
                        <span className="rounded bg-zinc-950/80 px-2 py-0.5 font-bold text-red-200">
                          {dmgLabel}
                        </span>
                        {gmType !== 'narrative' && (
                          <span className="rounded bg-zinc-950/80 px-2 py-0.5 font-semibold text-zinc-200">
                            {REACTION_LABEL[gmType]}
                          </span>
                        )}
                      </div>
                      {pl.effect && (
                        <p className="pt-1 text-[11px] text-amber-200">
                          <strong>Efeito:</strong> {pl.effect}
                        </p>
                      )}
                    </div>

                    {!canReact ? (
                      <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 text-center">
                        <ShieldAlert className="mx-auto h-6 w-6 text-red-400" />
                        <p className="font-semibold text-zinc-200">
                          {!condCheck.allowed
                            ? condCheck.reason
                            : 'Sem reação possível para esta ação (inevitável / Tempo Parado).'}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setDismissedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                          }
                          className="rounded-xl bg-zinc-800 px-4 py-2 text-xs font-bold text-zinc-100 hover:bg-zinc-700"
                        >
                          Entendido
                        </button>
                      </div>
                    ) : (
                      <>
                        {/* Parâmetros fechados definidos 100% pelo Mestre */}
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-2.5 text-[11px]">
                          <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 font-semibold text-zinc-200">
                            Definido pelo Mestre:{' '}
                            <strong className="text-amber-300">
                              {pl.stat_label || `${baseDice}d6`}
                            </strong>
                          </span>
                          {!pl.is_lowest_mode && gmReactionMod !== 0 && (
                            <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-zinc-200">
                              {gmReactionMod > 0
                                ? `+${gmReactionMod}d vantagem`
                                : `−${Math.abs(gmReactionMod)}d desvantagem`}
                            </span>
                          )}
                          {pl.is_secret && (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-1 font-bold text-sky-200">
                              <EyeOff className="h-3 w-3" />
                              Teste Cego (Só GM vê)
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          <span className="font-mono text-xs font-bold text-amber-300">
                            Pool final:{' '}
                            {pool.isLowestMode ? `${pool.diceToRoll}d6 menor` : `${pool.diceToRoll}d6`}
                          </span>
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleRollReaction(activeModal)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-red-500 px-4 py-2 text-xs font-black text-white hover:bg-red-400 disabled:opacity-40"
                          >
                            {busyId === activeModal.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Dices className="h-3.5 w-3.5" />
                            )}
                            Rolar Dados
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </>
              );
            })()}

            {/* 1. PEDIDO DE TESTE DO MESTRE */}
            {activeModal.kind === 'test_request' && (() => {
              const pl = activeModal.payload as TestRequestPayload;
              const baseDice = typeof pl.base_dice === 'number' ? pl.base_dice : 2;
              const gmMod = typeof pl.modifier === 'number' ? pl.modifier : 0;
              const comboDice = useComboForTest && comboState.active ? comboState.bonus_dice : 0;
              const pool = resolvePoolSize(baseDice, [gmMod, comboDice], rulesConfig);

              return (
                <>
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                    <h3 className="flex items-center gap-2 text-sm font-black text-amber-300">
                      <Dices className="h-4 w-4" />
                      Sua Vez de Rolar!
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setMinimizedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-400 hover:text-white"
                    >
                      Minimizar
                    </button>
                  </div>

                  <div className="space-y-2 text-xs">
                    {pl.reason && (
                      <p className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-zinc-100">
                        {pl.reason}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 font-semibold text-zinc-200">
                        Status: <strong className="text-amber-300">{pl.stat}</strong>
                      </span>
                      <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-zinc-200">
                        Base {baseDice}d{' '}
                        {gmMod !== 0
                          ? gmMod > 0
                            ? `+ ${gmMod}d vantagem`
                            : `− ${Math.abs(gmMod)}d desvantagem`
                          : '(normal)'}
                      </span>
                      {pl.is_secret && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-1 font-bold text-sky-200">
                          <EyeOff className="h-3 w-3" />
                          Teste Cego (só GM vê)
                        </span>
                      )}
                    </div>

                    {comboState.active && (
                      <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-purple-500/40 bg-purple-500/10 px-3 py-2 text-[11px] font-bold text-purple-200">
                        <input
                          type="checkbox"
                          checked={useComboForTest}
                          onChange={(e) => setUseComboForTest(e.target.checked)}
                          className="h-3.5 w-3.5 accent-purple-400"
                        />
                        <Sparkles className="h-3.5 w-3.5" />
                        Usar Combo de {comboState.from_name} (+{comboState.bonus_dice}d)
                      </label>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-xs font-bold text-amber-300">
                      Pool final: {pool.isLowestMode ? `${pool.diceToRoll}d6 menor` : `${pool.diceToRoll}d6`}
                    </span>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleRollTestRequest(activeModal)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                    >
                      {busyId === activeModal.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Dices className="h-3.5 w-3.5" />
                      )}
                      Rolar Teste
                    </button>
                  </div>
                </>
              );
            })()}

            {/* 2. AÇÃO SECRETA AGUARDANDO ROLAGEM */}
            {activeModal.kind === 'secret_action_request' && (() => {
              const pl = activeModal.payload as Record<string, unknown>;
              const baseDice = Number(pl.base_dice ?? 2);
              const mod = Number(pl.modifier ?? 0);
              const isBlind = Boolean(pl.blind_roll);
              const pool = resolvePoolSize(baseDice, [mod], rulesConfig);

              return (
                <>
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                    <h3 className="flex items-center gap-2 text-sm font-black text-sky-300">
                      <EyeOff className="h-4 w-4" />
                      Mestre Pediu Rolagem Secreta
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setMinimizedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-400 hover:text-white"
                    >
                      Minimizar
                    </button>
                  </div>

                  <div className="space-y-2 text-xs">
                    <p className="font-bold text-zinc-100">{String(pl.title ?? 'Ação Secreta')}</p>
                    {typeof pl.justification === 'string' && pl.justification && (
                      <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5 text-sky-100">
                        Mestre: {pl.justification}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {typeof pl.stat_used === 'string' && pl.stat_used && (
                        <span className="rounded bg-zinc-900 px-2 py-1 text-zinc-200">
                          Atributo: <strong>{pl.stat_used}</strong>
                        </span>
                      )}
                      <span className="rounded bg-zinc-900 px-2 py-1 font-mono text-amber-300">
                        {pool.isLowestMode ? `${pool.diceToRoll}d6 menor` : `${pool.diceToRoll}d6`}
                      </span>
                      {isBlind && (
                        <span className="rounded bg-sky-500/20 px-2 py-1 font-bold text-sky-200">
                          Rolagem Cega (só o Mestre verá os dados)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleRollSecretAction(activeModal)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-400 px-4 py-2 text-xs font-black text-zinc-950 hover:bg-sky-300 disabled:opacity-40"
                    >
                      {busyId === activeModal.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Dices className="h-3.5 w-3.5" />
                      )}
                      Rolar em Segredo
                    </button>
                  </div>
                </>
              );
            })()}

            {/* 3. USO DE PREPARAÇÃO SECRETA JULGADO PELO MESTRE */}
            {activeModal.kind === 'secret_use_proposal' && (() => {
              const pl = activeModal.payload as Record<string, unknown>;
              const verdict = String(pl.verdict ?? 'narrative_only');
              const granted = Number(pl.dice_bonus_granted ?? 0);
              const baseDice = Number(pl.base_dice ?? 2);
              const mod = Number(pl.modifier ?? 0);
              const pool = resolvePoolSize(baseDice, [mod, granted], rulesConfig);

              return (
                <>
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                    <h3 className="flex items-center gap-2 text-sm font-black text-purple-300">
                      <Link2 className="h-4 w-4" />
                      Preparação Secreta Julgada
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setMinimizedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-400 hover:text-white"
                    >
                      Minimizar
                    </button>
                  </div>

                  <div className="space-y-2 text-xs">
                    <p className="font-bold text-zinc-100">
                      {String(pl.action_description ?? 'Ação')}
                    </p>
                    <div
                      className={`rounded-xl border p-2.5 font-semibold ${
                        verdict === 'makes_sense'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      }`}
                    >
                      Veredito do Mestre:{' '}
                      {verdict === 'makes_sense'
                        ? `Faz sentido! (+${granted}d concedido)`
                        : verdict === 'narrative_only'
                          ? 'Apenas efeito narrativo (0d extra)'
                          : 'Não faz sentido na cena (0d extra)'}
                    </div>
                    <p className="font-mono text-[11px] text-amber-300">
                      Pool final: {pool.isLowestMode ? `${pool.diceToRoll}d6 menor` : `${pool.diceToRoll}d6`}
                    </p>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleRollAdjudgedSecretUse(activeModal)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-purple-500 px-4 py-2 text-xs font-black text-white hover:bg-purple-400 disabled:opacity-40"
                    >
                      {busyId === activeModal.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Dices className="h-3.5 w-3.5" />
                      )}
                      Rolar Ação Julgada
                    </button>
                  </div>
                </>
              );
            })()}

            {/* 4. PISTA SUSSURRADA */}
            {activeModal.kind === 'whisper_clue' && (() => {
              const pl = activeModal.payload as WhisperCluePayload;
              return (
                <>
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                    <h3 className="flex items-center gap-2 text-sm font-black text-amber-300">
                      <MessageSquare className="h-4 w-4" />
                      {pl.title || 'Sussurro do Mestre'}
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setDismissedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                      }
                      className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <p className="whitespace-pre-wrap rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-zinc-100">
                    {pl.text}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setDismissedIds((prev) => ({ ...prev, [activeModal.id]: true }))
                      }
                      className="rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-300 hover:border-zinc-500"
                    >
                      Manter em Segredo
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleShareWhisper(activeModal)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                    >
                      {busyId === activeModal.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Share2 className="h-3.5 w-3.5" />
                      )}
                      Revelar à Mesa
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </>
  );
}
