import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Backpack,
  Crown,
  Dices,
  Eye,
  EyeOff,
  Flame,
  Gift,
  HeartPulse,
  Inbox,
  Link2,
  Loader2,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  Character,
  CombatTurnLockMode,
  ComboState,
  ParticipantPublic,
  PlayerCombatOverride,
  Prompt,
  Room,
  RoomMode,
  RoomRulesConfig,
  SceneToken,
  SceneTokenV2,
  SecretPreparation,
  WoundSeverity,
  WoundsState,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { rankToDice } from '../../lib/rules/dice';
import { getHealthLabel, getHealthLabelPt } from '../../lib/rules/wounds';
import { GmRollRequestCard } from './GmRollRequestCard';

interface GmPlayersDrawerProps {
  creds: SessionCreds;
  room: Room;
  roomMode: RoomMode;
  rulesConfig: RoomRulesConfig;
  comboState: ComboState;
  allCharacters: Character[];
  participants: ParticipantPublic[];
  tokens: SceneToken[];
  tokenV2Map: Map<string, SceneTokenV2>;
  prompts: Prompt[];
  secretPrompts: Prompt[];
  secretPreparations: SecretPreparation[];
  mysteryMoveUsedBy: Record<string, number>;
  onRoomUpdated: (room: Room) => void;
  onInspectCharacter: (ch: Character) => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

type PlayerActionDrawerKind = 'test' | 'item' | 'whisper' | 'pocket' | null;

export function GmPlayersDrawer({
  creds,
  room,
  roomMode,
  rulesConfig,
  comboState,
  allCharacters,
  participants,
  tokens,
  tokenV2Map,
  prompts,
  secretPrompts,
  secretPreparations,
  mysteryMoveUsedBy,
  onRoomUpdated,
  onInspectCharacter,
  onRefresh,
  onError,
}: GmPlayersDrawerProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'queue' | 'players'>('queue');

  // Drawer de ação rápida aberto por personagem
  const [openDrawer, setOpenDrawer] = useState<{
    charId: string;
    kind: PlayerActionDrawerKind;
  } | null>(null);

  // Formulário: Pedir Teste
  const [testStat, setTestStat] = useState('manual');
  const [testBaseDice, setTestBaseDice] = useState(2);
  const [testMod, setTestMod] = useState(0);
  const [testReason, setTestReason] = useState('');
  const [testSecret, setTestSecret] = useState(false);

  // Formulário: Entregar Item
  const [itemName, setItemName] = useState('');
  const [itemNote, setItemNote] = useState('');
  const [itemSilent, setItemSilent] = useState(false);

  // Formulário: Sussurrar Pista
  const [clueTitle, setClueTitle] = useState('');
  const [clueText, setClueText] = useState('');

  // Resolução de Ação Secreta (por promptId)
  const [secretPromptOpenId, setSecretPromptOpenId] = useState<string | null>(null);
  const [secDecision, setSecDecision] = useState<'accept_direct' | 'require_roll' | 'deny'>(
    'accept_direct',
  );
  const [secJustification, setSecJustification] = useState('');
  const [secConsumeAction, setSecConsumeAction] = useState(roomMode !== 'roleplay');
  const [secCreateMarker, setSecCreateMarker] = useState(false);
  const [secSavePrep, setSecSavePrep] = useState(true);
  const [secStatUsed, setSecStatUsed] = useState('');
  const [secBaseDice, setSecBaseDice] = useState(2);
  const [secModifier, setSecModifier] = useState(0);
  const [secBlindRoll, setSecBlindRoll] = useState(false);
  const [secGrantItemName, setSecGrantItemName] = useState('');
  const [secGrantItemNote, setSecGrantItemNote] = useState('');

  // Julgamento de Uso de Preparação Secreta
  const [judgePromptId, setJudgePromptId] = useState<string | null>(null);
  const [judgeVerdict, setJudgeVerdict] = useState<'makes_sense' | 'narrative_only' | 'no_sense'>(
    'makes_sense',
  );
  const [judgeBonusDice, setJudgeBonusDice] = useState(1);
  const [judgeConsumePrep, setJudgeConsumePrep] = useState(true);
  const [judgeRevealPublic, setJudgeRevealPublic] = useState(false);
  const [judgeNote, setJudgeNote] = useState('');

  const participantsById = useMemo(() => {
    const map = new Map<string, ParticipantPublic>();
    for (const p of participants) map.set(p.id, p);
    return map;
  }, [participants]);

  // Fila unificada de pedidos pendentes (deduplicados por ID)
  const pendingQueue = useMemo(() => {
    const map = new Map<string, Prompt>();
    for (const pr of [...prompts, ...secretPrompts]) {
      if (
        pr.status === 'pending' &&
        (pr.kind === 'interaction_request' ||
          pr.kind === 'secret_action_request' ||
          pr.kind === 'secret_use_proposal')
      ) {
        map.set(pr.id, pr);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
  }, [prompts, secretPrompts]);

  function findCharToken(charId: string): SceneToken | null {
    return tokens.find((t) => t.entity_type === 'character' && t.ref_id === charId) ?? null;
  }

  function openPlayerDrawer(charId: string, kind: PlayerActionDrawerKind, prefillReason = '') {
    setOpenDrawer((curr) =>
      curr && curr.charId === charId && curr.kind === kind ? null : { charId, kind },
    );
    if (kind === 'test') {
      setTestStat('manual');
      setTestBaseDice(2);
      setTestMod(0);
      setTestReason(prefillReason);
      setTestSecret(false);
    } else if (kind === 'item') {
      setItemName('');
      setItemNote('');
      setItemSilent(false);
    } else if (kind === 'whisper') {
      setClueTitle('');
      setClueText('');
    }
  }

  async function runBusy(key: string, fn: () => Promise<void>, fallbackErr: string) {
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      onError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleWoundBox(
    ch: Character,
    sev: WoundSeverity,
    index: number,
  ) {
    const nextWounds: WoundsState = {
      ...ch.wounds,
      light: [...ch.wounds.light],
      moderate: [...ch.wounds.moderate],
      severe: [...ch.wounds.severe],
    };
    nextWounds[sev][index] = !nextWounds[sev][index];
    await runBusy(
      `w_${ch.id}`,
      async () => {
        await api.gmEditPlayerQuick(creds, ch.participant_id, { wounds: nextWounds });
        await onRefresh();
      },
      'Erro ao editar ferimento do jogador.',
    );
  }

  async function handleToggleOut(ch: Character) {
    const nextWounds: WoundsState = { ...ch.wounds, out: !ch.wounds.out };
    await runBusy(
      `out_${ch.id}`,
      async () => {
        await api.gmEditPlayerQuick(creds, ch.participant_id, { wounds: nextWounds });
        await onRefresh();
      },
      'Erro ao alterar estado Fora de Combate.',
    );
  }

  async function handleApplyWoundUndo(ch: Character, sev: WoundSeverity) {
    await runBusy(
      `aw_${ch.id}_${sev}`,
      async () => {
        await api.gmApplyWound(creds, {
          targetType: 'character',
          targetId: ch.id,
          severity: sev,
          strictOut: rulesConfig.strict_out,
        });
        await onRefresh();
      },
      'Erro ao aplicar ferimento.',
    );
  }

  async function handleAdjustKakugo(ch: Character, delta: number) {
    await runBusy(
      `kak_${ch.id}`,
      async () => {
        await api.gmAdjustKakugo(creds, ch.id, delta, 'Ajuste rápido no tabuleiro');
        await onRefresh();
      },
      'Erro ao ajustar Kakugo.',
    );
  }

  const combatLockMode: CombatTurnLockMode = room.settings.combat_turn_lock ?? 'enforce';
  const combatOverrides: Record<string, PlayerCombatOverride> =
    room.settings.combat_override_by_pid ?? {};

  async function handleSetCombatLockMode(nextMode: CombatTurnLockMode) {
    await runBusy(
      'gm_combat_lock',
      async () => {
        const updated = await api.gmUpdateRoomState(creds, {
          settings: {
            ...room.settings,
            combat_turn_lock: nextMode,
          },
        });
        onRoomUpdated(updated);
      },
      'Erro ao alterar trava de ações no combate.',
    );
  }

  async function handleSetPlayerCombatOverride(
    pid: string,
    next: PlayerCombatOverride | null,
  ) {
    const nextMap: Record<string, PlayerCombatOverride> = { ...combatOverrides };
    if (next === null) delete nextMap[pid];
    else nextMap[pid] = next;
    await runBusy(
      `gm_ov_${pid}`,
      async () => {
        const updated = await api.gmUpdateRoomState(creds, {
          settings: {
            ...room.settings,
            combat_override_by_pid: nextMap,
          },
        });
        onRoomUpdated(updated);
      },
      'Erro ao alterar permissão manual do jogador.',
    );
  }

  async function handleQuickPatch(ch: Character, patch: Record<string, unknown>) {
    await runBusy(
      `qp_${ch.id}`,
      async () => {
        await api.gmEditPlayerQuick(creds, ch.participant_id, patch);
        await onRefresh();
      },
      'Erro ao atualizar jogador.',
    );
  }

  async function handleSendTestRequest(ch: Character) {
    const resolvedDice = (() => {
      if (testStat === 'manual') return testBaseDice;
      if (testStat === 'Físico') return ch.core_data.human_stats.fisico;
      if (testStat === 'Mente') return ch.core_data.human_stats.mente;
      if (testStat === 'Presença') return ch.core_data.human_stats.presenca;
      const rankMap: Record<string, string | undefined> = {
        Poder: ch.core_data.stats.poder,
        Velocidade: ch.core_data.stats.velocidade,
        Alcance: ch.core_data.stats.alcance,
        Durabilidade: ch.core_data.stats.durabilidade,
        Precisão: ch.core_data.stats.precisao,
        Potencial: ch.core_data.stats.potencial,
      };
      return rankToDice(rankMap[testStat]) ?? testBaseDice;
    })();

    await runBusy(
      `test_${ch.id}`,
      async () => {
        await api.gmCreatePrompt(creds, {
          targetParticipantId: ch.participant_id,
          kind: 'test_request',
          payload: {
            stat: testStat === 'manual' ? `${resolvedDice}d6 (Livre)` : testStat,
            base_dice: resolvedDice,
            modifier: testMod,
            reason: testReason.trim() || 'Teste solicitado pelo Mestre',
            is_secret: testSecret,
          },
        });
        setOpenDrawer(null);
        await onRefresh();
      },
      'Erro ao enviar Pedido de Teste.',
    );
  }

  async function handleGrantItem(ch: Character) {
    if (!itemName.trim()) return;
    await runBusy(
      `item_${ch.id}`,
      async () => {
        await api.gmGrantItemToPlayer(
          creds,
          ch.participant_id,
          { name: itemName.trim(), note: itemNote.trim(), icon_key: 'item' },
          itemSilent,
        );
        setOpenDrawer(null);
        await onRefresh();
      },
      'Erro ao entregar item ao jogador.',
    );
  }

  async function handleRemovePocketItem(ch: Character, idx: number) {
    const nextItems = ch.pocket_items.filter((_, i) => i !== idx);
    await handleQuickPatch(ch, { pocket_items: nextItems });
  }

  async function handleSendWhisper(ch: Character) {
    if (!clueText.trim()) return;
    await runBusy(
      `whisper_${ch.id}`,
      async () => {
        await api.gmCreatePrompt(creds, {
          targetParticipantId: ch.participant_id,
          kind: 'whisper_clue',
          payload: {
            title: clueTitle.trim() || 'Pista Sussurrada',
            text: clueText.trim(),
          },
        });
        setOpenDrawer(null);
        await onRefresh();
      },
      'Erro ao sussurrar pista.',
    );
  }

  function openSecretResolution(pr: Prompt) {
    const pl = pr.payload as Record<string, unknown>;
    setSecretPromptOpenId(pr.id);
    setSecDecision('accept_direct');
    setSecJustification('');
    setSecConsumeAction(roomMode !== 'roleplay');
    setSecCreateMarker(Boolean(pl.create_marker));
    setSecSavePrep(true);
    setSecStatUsed(typeof pl.stat_hint === 'string' ? pl.stat_hint : '');
    setSecBaseDice(2);
    setSecModifier(0);
    setSecBlindRoll(false);
    setSecGrantItemName('');
    setSecGrantItemNote('');
  }

  async function handleConfirmSecretResolution(pr: Prompt) {
    const options: Record<string, unknown> = {
      justification: secJustification.trim(),
      consume_main_action: secConsumeAction,
    };

    if (secDecision === 'accept_direct') {
      options.create_marker = secCreateMarker;
      options.save_preparation = secSavePrep;
      if (secGrantItemName.trim()) {
        options.grant_item = {
          name: secGrantItemName.trim(),
          note: secGrantItemNote.trim(),
          icon_key: 'item',
        };
      }
    } else if (secDecision === 'require_roll') {
      options.stat_used = secStatUsed.trim() || null;
      options.base_dice = secBaseDice;
      options.modifier = secModifier;
      options.blind_roll = secBlindRoll;
      options.create_marker = secCreateMarker;
    }

    await runBusy(
      `sec_${pr.id}`,
      async () => {
        await api.gmResolveSecretAction(creds, {
          promptId: pr.id,
          decision: secDecision,
          options,
        });
        setSecretPromptOpenId(null);
        await onRefresh();
      },
      'Erro ao responder Ação Secreta.',
    );
  }

  function openJudgeSecretUse(pr: Prompt) {
    setJudgePromptId(pr.id);
    setJudgeVerdict('makes_sense');
    setJudgeBonusDice(1);
    setJudgeConsumePrep(true);
    setJudgeRevealPublic(false);
    setJudgeNote('');
  }

  async function handleConfirmJudgeSecretUse(pr: Prompt) {
    await runBusy(
      `judge_${pr.id}`,
      async () => {
        await api.gmAdjudgeSecretUse(creds, {
          promptId: pr.id,
          verdict: judgeVerdict,
          bonusDice: judgeVerdict === 'makes_sense' ? judgeBonusDice : 0,
          consumePrep: judgeConsumePrep,
          revealPublicly: judgeRevealPublic,
          gmNote: judgeNote.trim(),
        });
        setJudgePromptId(null);
        await onRefresh();
      },
      'Erro ao julgar uso da preparação secreta.',
    );
  }

  return (
    <section className="space-y-3 rounded-2xl border border-amber-500/30 bg-zinc-900/85 p-3.5">
      {/* Cabeçalho da Gaveta do Mestre */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2.5">
        <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-300">
          <Crown className="h-4 w-4" />
          Painel Rápido do Mestre
        </h3>

        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setActiveSubTab('queue')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-bold transition ${
              activeSubTab === 'queue'
                ? 'bg-amber-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Inbox className="h-3.5 w-3.5" />
            Pedidos
            {pendingQueue.length > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                  activeSubTab === 'queue'
                    ? 'bg-zinc-950 text-amber-300'
                    : 'bg-red-500 text-white'
                }`}
              >
                {pendingQueue.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('players')}
            className={`rounded-lg px-2.5 py-1 font-bold transition ${
              activeSubTab === 'players'
                ? 'bg-amber-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Espelho PCs ({allCharacters.length})
          </button>
        </div>
      </div>

      {/* === ABA 1: FILA DE PEDIDOS (Públicos, Secretos e Propostas de Preparação) === */}
      {activeSubTab === 'queue' && (
        <div className="space-y-2.5">
          {pendingQueue.length === 0 ? (
            <p className="rounded-xl border border-zinc-800 bg-zinc-950/60 py-5 text-center text-xs text-zinc-500">
              Nenhum pedido pendente dos jogadores no momento.
            </p>
          ) : (
            pendingQueue.map((pr) => {
              const pl = pr.payload as Record<string, unknown>;
              const actorNick = String(pl.actor_nick ?? 'Jogador');

              // 1) Pedido público de interação / Requisição de rolagem de combate
              if (pr.kind === 'interaction_request') {
                const linkedChar =
                  allCharacters.find((c) => c.participant_id === pr.from_participant_id) ?? null;
                return (
                  <GmRollRequestCard
                    key={pr.id}
                    creds={creds}
                    prompt={pr}
                    linkedChar={linkedChar}
                    rulesConfig={rulesConfig}
                    comboState={comboState}
                    onRefresh={onRefresh}
                    onError={onError}
                  />
                );
              }

              // 2) Pedido privado de Ação Secreta
              if (pr.kind === 'secret_action_request') {
                const nearby = Array.isArray(pl.nearby_participants)
                  ? (pl.nearby_participants as Array<{
                      participant_id: string;
                      nick: string;
                      distance_meters: number;
                    }>)
                  : [];
                const isOpen = secretPromptOpenId === pr.id;

                return (
                  <article
                    key={pr.id}
                    className="space-y-2 rounded-xl border border-sky-500/40 bg-sky-500/5 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-200">
                          <EyeOff className="h-2.5 w-2.5" />
                          Ação Secreta • {actorNick}
                        </span>
                        <p className="mt-1 font-bold text-zinc-100">{String(pl.title ?? '')}</p>
                        {typeof pl.description === 'string' && pl.description && (
                          <p className="mt-0.5 text-zinc-300">{pl.description}</p>
                        )}
                        {typeof pl.stat_hint === 'string' && pl.stat_hint && (
                          <p className="mt-0.5 text-[10px] text-zinc-400">
                            Atributo sugerido: {pl.stat_hint}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          isOpen ? setSecretPromptOpenId(null) : openSecretResolution(pr)
                        }
                        className="rounded-lg bg-sky-400 px-2.5 py-1 text-[11px] font-bold text-zinc-950 hover:bg-sky-300"
                      >
                        {isOpen ? 'Fechar' : 'Responder'}
                      </button>
                    </div>

                    {/* Alerta de Proximidade (apenas informativo — quem decide é o Mestre!) */}
                    {nearby.length > 0 && (
                      <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>
                          <strong>Proximidade detectada:</strong>{' '}
                          {nearby.map((n) => `${n.nick} (${n.distance_meters}m)`).join(', ')}. Você
                          decide se mantém em sigilo ou se avisa alguém.
                        </span>
                      </div>
                    )}

                    {isOpen && (
                      <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 text-[11px]">
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              ['accept_direct', 'Aceitar Direto'],
                              ['require_roll', 'Pedir Rolagem'],
                              ['deny', 'Negar (0 custo)'],
                            ] as const
                          ).map(([d, lbl]) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setSecDecision(d)}
                              className={`rounded-lg border py-1 text-[10px] font-bold transition ${
                                secDecision === d
                                  ? d === 'deny'
                                    ? 'border-red-400 bg-red-500 text-white'
                                    : 'border-amber-400 bg-amber-400 text-zinc-950'
                                  : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>

                        <input
                          type="text"
                          value={secJustification}
                          onChange={(e) => setSecJustification(e.target.value)}
                          placeholder="Mensagem / justificativa privada ao jogador (opcional)"
                          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400"
                        />

                        {secDecision !== 'deny' && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap gap-3 text-[11px] text-zinc-300">
                              <label className="inline-flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  checked={secConsumeAction}
                                  onChange={(e) => setSecConsumeAction(e.target.checked)}
                                  className="h-3 w-3 accent-amber-400"
                                />
                                Consumir Ação Principal
                              </label>
                              <label className="inline-flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  checked={secCreateMarker}
                                  onChange={(e) => setSecCreateMarker(e.target.checked)}
                                  className="h-3 w-3 accent-sky-400"
                                />
                                Criar marca no mapa (Dono+GM)
                              </label>
                              {secDecision === 'accept_direct' && (
                                <label className="inline-flex items-center gap-1">
                                  <input
                                    type="checkbox"
                                    checked={secSavePrep}
                                    onChange={(e) => setSecSavePrep(e.target.checked)}
                                    className="h-3 w-3 accent-emerald-400"
                                  />
                                  Salvar na Carteira Secreta
                                </label>
                              )}
                            </div>

                            {secDecision === 'accept_direct' && (
                              <div className="grid gap-1.5 sm:grid-cols-2">
                                <input
                                  type="text"
                                  value={secGrantItemName}
                                  onChange={(e) => setSecGrantItemName(e.target.value)}
                                  placeholder="Entregar item silencioso (opcional)"
                                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
                                />
                                <input
                                  type="text"
                                  value={secGrantItemNote}
                                  onChange={(e) => setSecGrantItemNote(e.target.value)}
                                  placeholder="Nota do item (opcional)"
                                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
                                />
                              </div>
                            )}

                            {secDecision === 'require_roll' && (
                              <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2">
                                <div className="grid grid-cols-3 gap-1.5">
                                  <input
                                    type="text"
                                    value={secStatUsed}
                                    onChange={(e) => setSecStatUsed(e.target.value)}
                                    placeholder="Atributo"
                                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100"
                                  />
                                  <label className="flex items-center gap-1 text-[10px] text-zinc-300">
                                    Base:
                                    <input
                                      type="number"
                                      min={0}
                                      max={6}
                                      value={secBaseDice}
                                      onChange={(e) => setSecBaseDice(Number(e.target.value))}
                                      className="w-12 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-zinc-100"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1 text-[10px] text-zinc-300">
                                    Vant/Desv:
                                    <input
                                      type="number"
                                      min={-4}
                                      max={4}
                                      value={secModifier}
                                      onChange={(e) => setSecModifier(Number(e.target.value))}
                                      className="w-12 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-zinc-100"
                                    />
                                  </label>
                                </div>
                                <label className="inline-flex items-center gap-1.5 text-[10px] text-sky-200">
                                  <input
                                    type="checkbox"
                                    checked={secBlindRoll}
                                    onChange={(e) => setSecBlindRoll(e.target.checked)}
                                    className="h-3 w-3 accent-sky-400"
                                  />
                                  Rolagem Cega (jogador rola mas só o Mestre vê os dados)
                                </label>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSecretPromptOpenId(null)}
                            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-400"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleConfirmSecretResolution(pr)}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1 font-bold text-zinc-950 disabled:opacity-40"
                          >
                            {busyKey === `sec_${pr.id}` && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            Confirmar Decisão
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              }

              // 3) Proposta de Uso de Preparação Secreta (Mestre julga +1d vs 0d!)
              if (pr.kind === 'secret_use_proposal') {
                const isOpen = judgePromptId === pr.id;
                return (
                  <article
                    key={pr.id}
                    className="space-y-2 rounded-xl border border-purple-500/45 bg-purple-500/10 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded bg-purple-500/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-purple-200">
                          <Link2 className="h-2.5 w-2.5" />
                          Julgar Preparação Secreta • {actorNick}
                        </span>
                        <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                          <div className="rounded-lg border border-zinc-800 bg-zinc-950/80 p-2">
                            <p className="text-[10px] font-bold uppercase text-sky-300">
                              Preparação Original
                            </p>
                            <p className="font-semibold text-zinc-100">
                              {String(pl.prep_title ?? '')}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {String(pl.prep_description ?? '')}
                            </p>
                          </div>
                          <div className="rounded-lg border border-zinc-800 bg-zinc-950/80 p-2">
                            <p className="text-[10px] font-bold uppercase text-amber-300">
                              Ação + Conexão Proposta
                            </p>
                            <p className="font-semibold text-zinc-100">
                              {String(pl.action_description ?? '')}
                            </p>
                            <p className="text-[11px] text-zinc-300">
                              “{String(pl.connection_explanation ?? '')}”
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {!isOpen ? (
                      <button
                        type="button"
                        onClick={() => openJudgeSecretUse(pr)}
                        className="w-full rounded-lg bg-purple-500 py-1.5 text-xs font-bold text-white hover:bg-purple-400"
                      >
                        Julgar Vantagem (+1d / 0d)
                      </button>
                    ) : (
                      <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 text-[11px]">
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              ['makes_sense', 'Faz Sentido (+d)'],
                              ['narrative_only', 'Narrativo (0d)'],
                              ['no_sense', 'Sem Sentido (0d)'],
                            ] as const
                          ).map(([v, lbl]) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => setJudgeVerdict(v)}
                              className={`rounded-lg border py-1 text-[10px] font-bold ${
                                judgeVerdict === v
                                  ? v === 'makes_sense'
                                    ? 'border-emerald-400 bg-emerald-400 text-zinc-950'
                                    : 'border-amber-400 bg-amber-400 text-zinc-950'
                                  : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>

                        {judgeVerdict === 'makes_sense' && (
                          <div className="flex items-center gap-2">
                            <span className="text-zinc-300">Bônus de dados concedido:</span>
                            {[0, 1, 2, 3].map((b) => (
                              <button
                                key={b}
                                type="button"
                                onClick={() => setJudgeBonusDice(b)}
                                className={`rounded px-2 py-0.5 font-mono font-bold ${
                                  judgeBonusDice === b
                                    ? 'bg-emerald-400 text-zinc-950'
                                    : 'border border-zinc-700 bg-zinc-900 text-zinc-300'
                                }`}
                              >
                                +{b}d
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-3 text-zinc-300">
                          <label className="inline-flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={judgeConsumePrep}
                              onChange={(e) => setJudgeConsumePrep(e.target.checked)}
                              className="h-3 w-3 accent-amber-400"
                            />
                            Consumir preparação
                          </label>
                          <label className="inline-flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={judgeRevealPublic}
                              onChange={(e) => setJudgeRevealPublic(e.target.checked)}
                              className="h-3 w-3 accent-sky-400"
                            />
                            Revelar preparação/marca à mesa toda
                          </label>
                        </div>

                        <input
                          type="text"
                          value={judgeNote}
                          onChange={(e) => setJudgeNote(e.target.value)}
                          placeholder="Nota do Mestre para o jogador (opcional)"
                          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100"
                        />

                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setJudgePromptId(null)}
                            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-400"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleConfirmJudgeSecretUse(pr)}
                            className="rounded-lg bg-amber-400 px-3 py-1 font-bold text-zinc-950 disabled:opacity-40"
                          >
                            Liberar Rolagem
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              }

              return null;
            })
          )}
        </div>
      )}

      {/* === ABA 2: ESPELHO RÁPIDO DE TODOS OS PERSONAGENS === */}
      {activeSubTab === 'players' && (
        <div className="space-y-2.5">
          {/* Controle manual global de ações no combate (só aparece em Modo B) */}
          {roomMode === 'modo_b' && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-red-500/35 bg-red-500/5 px-2.5 py-2 text-[10px]">
              <span className="font-bold uppercase text-red-200">Ações no Combate:</span>
              <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
                {(
                  [
                    ['enforce', 'Por Turno'],
                    ['unlocked', 'Liberar Todos'],
                    ['locked_all', 'Bloquear Todos'],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleSetCombatLockMode(m)}
                    className={`rounded-md px-2 py-0.5 font-bold transition ${
                      combatLockMode === m
                        ? m === 'unlocked'
                          ? 'bg-emerald-400 text-zinc-950'
                          : m === 'locked_all'
                            ? 'bg-red-500 text-white'
                            : 'bg-amber-400 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}

          {allCharacters.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              Nenhum personagem cadastrado nesta sala ainda.
            </p>
          ) : (
            allCharacters.map((ch) => {
              const owner = participantsById.get(ch.participant_id);
              const tok = findCharToken(ch.id);
              const v2 = tok ? tokenV2Map.get(tok.id) ?? null : null;
              const health = getHealthLabel(ch.wounds);
              const activeDrawer = openDrawer?.charId === ch.id ? openDrawer.kind : null;
              const preps = secretPreparations.filter(
                (p) => p.owner_participant_id === ch.participant_id && p.status === 'active',
              );
              const usedM = Number(mysteryMoveUsedBy[ch.participant_id] ?? 0);

              return (
                <article
                  key={ch.id}
                  className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/75 p-3 text-xs"
                >
                  {/* Cabeçalho do PC */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: owner?.color || '#7c3aed' }}
                        />
                        <span className="font-bold text-zinc-100">
                          {ch.core_data.char_name || owner?.nick || 'Personagem'}
                        </span>
                        <span className="text-[10px] text-zinc-500">({owner?.nick})</span>
                      </div>
                      <p className="text-[10px] text-purple-300">
                        {ch.core_data.stand_name || 'Sem Stand'}
                        {preps.length > 0 && ` • ${preps.length} segredo(s) ativo(s)`}
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onInspectCharacter(ch)}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-zinc-300 hover:border-amber-400 hover:text-amber-300"
                        title="Abrir Dossiê / Visibilidade"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void handleQuickPatch(ch, {
                            lock_status: ch.lock_status === 'locked' ? 'unlocked' : 'locked',
                          })
                        }
                        className="rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-zinc-300 hover:border-amber-400"
                        title={ch.lock_status === 'locked' ? 'Liberar ficha' : 'Travar ficha'}
                      >
                        {ch.lock_status === 'locked' ? (
                          <Lock className="h-3.5 w-3.5 text-amber-300" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Saúde + Caixas clicáveis + Escalada */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200">
                      <HeartPulse className="h-3 w-3 text-red-400" />
                      {getHealthLabelPt(health)}
                    </span>

                    <div className="flex items-center gap-1">
                      {ch.wounds.light.map((f, idx) => (
                        <button
                          key={`l_${idx}`}
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleToggleWoundBox(ch, 'light', idx)}
                          title="Alternar Leve"
                          className={`h-4 w-4 rounded border text-[9px] font-bold ${
                            f
                              ? 'border-amber-300 bg-amber-400 text-zinc-950'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-500'
                          }`}
                        >
                          L
                        </button>
                      ))}
                      {ch.wounds.moderate.map((f, idx) => (
                        <button
                          key={`m_${idx}`}
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleToggleWoundBox(ch, 'moderate', idx)}
                          title="Alternar Moderado"
                          className={`h-4 w-4 rounded border text-[9px] font-bold ${
                            f
                              ? 'border-orange-300 bg-orange-400 text-zinc-950'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-500'
                          }`}
                        >
                          M
                        </button>
                      ))}
                      {ch.wounds.severe.map((f, idx) => (
                        <button
                          key={`s_${idx}`}
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleToggleWoundBox(ch, 'severe', idx)}
                          title="Alternar Grave"
                          className={`h-4 w-4 rounded border text-[9px] font-bold ${
                            f
                              ? 'border-red-300 bg-red-500 text-white'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-500'
                          }`}
                        >
                          G
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleToggleOut(ch)}
                        className={`rounded border px-1 py-0.5 text-[9px] font-bold ${
                          ch.wounds.out
                            ? 'border-red-400 bg-red-500 text-white'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-500 hover:text-red-300'
                        }`}
                        title="Alternar Fora de Combate"
                      >
                        OUT
                      </button>
                    </div>

                    <div className="ml-auto flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleApplyWoundUndo(ch, 'light')}
                        className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-300"
                        title="Aplicar Leve com escalada e Undo"
                      >
                        +L
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleApplyWoundUndo(ch, 'moderate')}
                        className="rounded border border-orange-500/35 bg-orange-500/10 px-1.5 py-0.5 text-[9px] font-bold text-orange-300"
                        title="Aplicar Moderado com escalada e Undo"
                      >
                        +M
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleApplyWoundUndo(ch, 'severe')}
                        className="rounded border border-red-500/35 bg-red-500/10 px-1.5 py-0.5 text-[9px] font-bold text-red-300"
                        title="Aplicar Grave com escalada e Undo"
                      >
                        +G
                      </button>
                    </div>
                  </div>

                  {/* Kakugo + Stand + Posição + Mistério */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <div className="inline-flex items-center gap-1 rounded-lg border border-purple-500/35 bg-purple-500/10 px-1.5 py-0.5 text-purple-200">
                      <Flame className="h-3 w-3" />
                      <span className="font-mono font-bold">
                        {ch.kakugo}/{rulesConfig.kakugo_max}
                      </span>
                      <button
                        type="button"
                        disabled={busyKey !== null || ch.kakugo <= 0}
                        onClick={() => void handleAdjustKakugo(ch, -1)}
                        className="rounded bg-zinc-950 px-1 font-bold hover:text-amber-300 disabled:opacity-30"
                      >
                        −
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null || ch.kakugo >= rulesConfig.kakugo_max}
                        onClick={() => void handleAdjustKakugo(ch, 1)}
                        className="rounded bg-zinc-950 px-1 font-bold hover:text-amber-300 disabled:opacity-30"
                      >
                        +
                      </button>
                    </div>

                    {v2 && (
                      <>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleQuickPatch(ch, {
                              stand_summoned: !v2.stand_summoned,
                              ...(v2.stand_summoned ? { stand_projected: false } : {}),
                            })
                          }
                          className={`inline-flex items-center gap-0.5 rounded-lg border px-1.5 py-0.5 font-semibold ${
                            v2.stand_summoned
                              ? 'border-purple-400/50 bg-purple-500/20 text-purple-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                          }`}
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          {v2.stand_projected ? 'Proj.' : v2.stand_summoned ? 'Stand' : 'Off'}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleQuickPatch(ch, { is_pos_locked: !v2.is_pos_locked })
                          }
                          className={`rounded-lg border px-1.5 py-0.5 font-semibold ${
                            v2.is_pos_locked
                              ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                          }`}
                        >
                          {v2.is_pos_locked ? 'Pos. Travada' : 'Pos. Livre'}
                        </button>
                      </>
                    )}

                    {roomMode === 'modo_b' && (() => {
                      const ov = combatOverrides[ch.participant_id] ?? null;
                      return (
                        <div className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
                          {(
                            [
                              [null, 'Turno'],
                              ['allow', 'Liberar'],
                              ['block', 'Bloquear'],
                            ] as const
                          ).map(([val, lbl]) => (
                            <button
                              key={lbl}
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void handleSetPlayerCombatOverride(ch.participant_id, val)
                              }
                              className={`rounded px-1.5 py-0.5 text-[9px] font-bold transition ${
                                ov === val
                                  ? val === 'allow'
                                    ? 'bg-emerald-400 text-zinc-950'
                                    : val === 'block'
                                      ? 'bg-red-500 text-white'
                                      : 'bg-amber-400 text-zinc-950'
                                  : 'text-zinc-400 hover:text-zinc-100'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      );
                    })()}

                    {roomMode === 'modo_a' && usedM > 0 && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleQuickPatch(ch, { reset_mystery_move: true })}
                        className="inline-flex items-center gap-0.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 font-semibold text-sky-200"
                        title="Zerar metros usados nesta batida"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        {usedM.toFixed(1)}m
                      </button>
                    )}
                  </div>

                  {/* Botões de ação rápida no jogador */}
                  <div className="grid grid-cols-4 gap-1 border-t border-zinc-800/80 pt-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => openPlayerDrawer(ch.id, 'test')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1 font-bold ${
                        activeDrawer === 'test'
                          ? 'border-amber-400 bg-amber-400 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-amber-400'
                      }`}
                    >
                      <Dices className="h-3 w-3" />
                      Teste
                    </button>
                    <button
                      type="button"
                      onClick={() => openPlayerDrawer(ch.id, 'item')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1 font-bold ${
                        activeDrawer === 'item'
                          ? 'border-emerald-400 bg-emerald-400 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-emerald-400'
                      }`}
                    >
                      <Gift className="h-3 w-3" />
                      Item
                    </button>
                    <button
                      type="button"
                      onClick={() => openPlayerDrawer(ch.id, 'whisper')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1 font-bold ${
                        activeDrawer === 'whisper'
                          ? 'border-sky-400 bg-sky-400 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-sky-400'
                      }`}
                    >
                      <MessageSquare className="h-3 w-3" />
                      Pista
                    </button>
                    <button
                      type="button"
                      onClick={() => openPlayerDrawer(ch.id, 'pocket')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1 font-bold ${
                        activeDrawer === 'pocket'
                          ? 'border-purple-400 bg-purple-400 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-purple-400'
                      }`}
                    >
                      <Backpack className="h-3 w-3" />
                      ({ch.pocket_items.length})
                    </button>
                  </div>

                  {/* Sub-formulário: Pedir Teste (com vantagem/desvantagem livre!) */}
                  {activeDrawer === 'test' && (
                    <div className="space-y-2 rounded-xl border border-amber-500/35 bg-zinc-900/90 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-amber-300">Pedir Teste ao Jogador</span>
                        <button type="button" onClick={() => setOpenDrawer(null)}>
                          <X className="h-3.5 w-3.5 text-zinc-400" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={testStat}
                          onChange={(e) => setTestStat(e.target.value)}
                          className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100"
                        >
                          <option value="manual">Livre (manual)</option>
                          <option value="Físico">Físico ({ch.core_data.human_stats.fisico}d)</option>
                          <option value="Mente">Mente ({ch.core_data.human_stats.mente}d)</option>
                          <option value="Presença">
                            Presença ({ch.core_data.human_stats.presenca}d)
                          </option>
                          <option value="Poder">Poder ({ch.core_data.stats.poder})</option>
                          <option value="Velocidade">
                            Velocidade ({ch.core_data.stats.velocidade})
                          </option>
                          <option value="Precisão">Precisão ({ch.core_data.stats.precisao})</option>
                          <option value="Durabilidade">
                            Durabilidade ({ch.core_data.stats.durabilidade})
                          </option>
                        </select>

                        {testStat === 'manual' ? (
                          <label className="flex items-center justify-between rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1">
                            <span className="text-zinc-400">Base:</span>
                            <input
                              type="number"
                              min={0}
                              max={rulesConfig.max_dice}
                              value={testBaseDice}
                              onChange={(e) => setTestBaseDice(Number(e.target.value))}
                              className="w-12 bg-transparent text-right font-mono font-bold text-amber-300 outline-none"
                            />
                          </label>
                        ) : (
                          <span className="flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-[10px] text-zinc-400">
                            Usa valor da ficha
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] text-zinc-400">Vant/Desv:</span>
                        {[-3, -2, -1, 0, 1, 2, 3].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setTestMod(m)}
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              testMod === m
                                ? m > 0
                                  ? 'bg-emerald-400 text-zinc-950'
                                  : m < 0
                                    ? 'bg-red-400 text-zinc-950'
                                    : 'bg-amber-400 text-zinc-950'
                                : 'border border-zinc-700 bg-zinc-950 text-zinc-400'
                            }`}
                          >
                            {m > 0 ? `+${m}` : m}
                          </button>
                        ))}
                      </div>

                      <input
                        type="text"
                        value={testReason}
                        onChange={(e) => setTestReason(e.target.value)}
                        placeholder="Motivo / cena do teste..."
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
                      />

                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1 text-[10px] text-sky-200">
                          <input
                            type="checkbox"
                            checked={testSecret}
                            onChange={(e) => setTestSecret(e.target.checked)}
                            className="h-3 w-3 accent-sky-400"
                          />
                          Teste Secreto (só GM vê resultado)
                        </label>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleSendTestRequest(ch)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1 font-bold text-zinc-950 disabled:opacity-40"
                        >
                          <Send className="h-3 w-3" />
                          Enviar Pedido
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Sub-formulário: Entregar Item */}
                  {activeDrawer === 'item' && (
                    <div className="space-y-2 rounded-xl border border-emerald-500/35 bg-zinc-900/90 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-emerald-300">Entregar Item no Bolso</span>
                        <button type="button" onClick={() => setOpenDrawer(null)}>
                          <X className="h-3.5 w-3.5 text-zinc-400" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={itemName}
                        onChange={(e) => setItemName(e.target.value)}
                        placeholder="Nome do item (ex.: Chave do porão)"
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                      />
                      <input
                        type="text"
                        value={itemNote}
                        onChange={(e) => setItemNote(e.target.value)}
                        placeholder="Descrição / nota opcional"
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                      />
                      <div className="flex items-center justify-between">
                        <label className="inline-flex items-center gap-1 text-[10px] text-sky-200">
                          <input
                            type="checkbox"
                            checked={itemSilent}
                            onChange={(e) => setItemSilent(e.target.checked)}
                            className="h-3 w-3 accent-sky-400"
                          />
                          Silencioso (só o dono vê)
                        </label>
                        <button
                          type="button"
                          disabled={!itemName.trim() || busyKey !== null}
                          onClick={() => void handleGrantItem(ch)}
                          className="rounded-lg bg-emerald-400 px-3 py-1 font-bold text-zinc-950 disabled:opacity-40"
                        >
                          Entregar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Sub-formulário: Sussurrar Pista */}
                  {activeDrawer === 'whisper' && (
                    <div className="space-y-2 rounded-xl border border-sky-500/35 bg-zinc-900/90 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sky-300">Sussurrar Pista Privada</span>
                        <button type="button" onClick={() => setOpenDrawer(null)}>
                          <X className="h-3.5 w-3.5 text-zinc-400" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={clueTitle}
                        onChange={(e) => setClueTitle(e.target.value)}
                        placeholder="Título (opcional)"
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                      />
                      <textarea
                        rows={2}
                        value={clueText}
                        onChange={(e) => setClueText(e.target.value)}
                        placeholder="O que apenas este jogador percebeu..."
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!clueText.trim() || busyKey !== null}
                          onClick={() => void handleSendWhisper(ch)}
                          className="rounded-lg bg-sky-400 px-3 py-1 font-bold text-zinc-950 disabled:opacity-40"
                        >
                          Sussurrar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Sub-formulário: Espelho do Bolso & Segredos */}
                  {activeDrawer === 'pocket' && (
                    <div className="space-y-2 rounded-xl border border-purple-500/30 bg-zinc-900/90 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-purple-200">Bolso & Segredos Ativos</span>
                        <button type="button" onClick={() => setOpenDrawer(null)}>
                          <X className="h-3.5 w-3.5 text-zinc-400" />
                        </button>
                      </div>
                      {ch.pocket_items.length === 0 ? (
                        <p className="text-[10px] text-zinc-500">Bolso vazio.</p>
                      ) : (
                        <ul className="space-y-1">
                          {ch.pocket_items.map((it, idx) => (
                            <li
                              key={`${it.name}_${idx}`}
                              className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-2 py-1"
                            >
                              <span className="truncate text-zinc-200">
                                <strong>{it.name}</strong>
                                {it.note ? ` — ${it.note}` : ''}
                              </span>
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() => void handleRemovePocketItem(ch, idx)}
                                className="text-zinc-500 hover:text-red-300"
                                title="Remover item"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {preps.length > 0 && (
                        <div className="space-y-1 border-t border-zinc-800 pt-1.5">
                          <span className="text-[10px] font-bold uppercase text-sky-300">
                            Preparações Secretas Ativas
                          </span>
                          {preps.map((p) => (
                            <div
                              key={p.id}
                              className="rounded bg-zinc-950 px-2 py-1 text-[10px] text-zinc-300"
                            >
                              <strong className="text-sky-200">{p.title}:</strong> {p.description}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
