import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Compass,
  Dices,
  Eye,
  EyeOff,
  Flame,
  Footprints,
  HeartPulse,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type {
  BoardV2CombatState,
  BoardV2RoomState,
  Character,
  ClueKind,
  CombatState,
  ParticipantMe,
  ParticipantPublic,
  RevealLayer,
  Room,
  RoomClue,
  RoomRulesConfig,
  SceneToken,
  WoundSeverity,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { rankToDice } from '../../lib/rules/dice';
import { formatMetersPt } from '../../lib/rules/zones';

interface MysteryPanelProps {
  creds: SessionCreds;
  me: ParticipantMe;
  isGm: boolean;
  room: Room;
  roomV2: BoardV2RoomState | null;
  activeSceneId: string | null;
  combatState: CombatState;
  combatV2: BoardV2CombatState | null;
  rulesConfig: RoomRulesConfig;
  allCharacters: Character[];
  participants: ParticipantPublic[];
  tokens: SceneToken[];
  onRoomV2Updated: (next: BoardV2RoomState) => void;
  onSelectTokenId: (id: string) => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const CLUE_META: Record<
  ClueKind,
  { label: string; short: string; badgeClass: string; borderClass: string }
> = {
  physical: {
    label: 'Pista Física / Ambiente',
    short: 'Física',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
    borderClass: 'border-emerald-500/35 bg-emerald-500/5',
  },
  test: {
    label: 'Pista de Teste / Investigação',
    short: 'Teste',
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-500/40',
    borderClass: 'border-sky-500/35 bg-sky-500/5',
  },
  human: {
    label: 'Pista Humana / Social',
    short: 'Humana',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
    borderClass: 'border-amber-500/35 bg-amber-500/5',
  },
};

const BUDGET_PRESETS = [
  { label: '10m', meters: 10 },
  { label: '15m', meters: 15 },
  { label: '25m', meters: 25 },
  { label: '50m', meters: 50 },
  { label: 'Livre', meters: 999 },
];

export function MysteryPanel({
  creds,
  me,
  isGm,
  room,
  roomV2,
  activeSceneId,
  combatState,
  combatV2,
  rulesConfig,
  allCharacters,
  participants,
  tokens,
  onRoomV2Updated,
  onSelectTokenId,
  onRefresh,
  onError,
}: MysteryPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Orçamento customizado
  const [customBudget, setCustomBudget] = useState('');

  // Quadro de 3 Pistas — criador
  const [clueFormOpen, setClueFormOpen] = useState(false);
  const [clueKind, setClueKind] = useState<ClueKind>('physical');
  const [clueTitle, setClueTitle] = useState('');
  const [clueBody, setClueBody] = useState('');
  const [cluePublic, setCluePublic] = useState(false);
  const [clueSharedIds, setClueSharedIds] = useState<string[]>([]);
  const [sharingClueId, setSharingClueId] = useState<string | null>(null);

  // Hotspot — disparar teste rápido (Mestre)
  const [hotspotTestTokenId, setHotspotTestTokenId] = useState<string | null>(null);
  const [hotspotTargetPid, setHotspotTargetPid] = useState<string>('');
  const [hotspotModOverride, setHotspotModOverride] = useState<number>(0);
  const [hotspotSecretTest, setHotspotSecretTest] = useState<boolean>(false);

  // Dano por descrição / Perigo ambiental (Mestre)
  const [hazardOpen, setHazardOpen] = useState(false);
  const [hazardTargetRef, setHazardTargetRef] = useState('');
  const [hazardSeverity, setHazardSeverity] = useState<'none' | WoundSeverity>('light');
  const [hazardTagLabel, setHazardTagLabel] = useState('');
  const [hazardTagMod, setHazardTagMod] = useState('');
  const [hazardAddTension, setHazardAddTension] = useState(false);

  const isMysteryMode = room.mode === 'modo_a';
  const budgetMeters = Number(roomV2?.mystery_move_budget_meters ?? 15);
  const secretCostsAction = room.settings.mystery_secret_costs_action !== false;
  const cluesBoard: RoomClue[] = roomV2?.clues_board ?? [];
  const mysteryActedIds = combatState.mystery_acted_ids ?? [];
  const secretActedIds = combatV2?.secret_mystery_acted_ids ?? [];
  const iActedSecretly = Boolean(combatV2?.i_acted_secretly_in_mystery);
  const moveUsedBy = combatV2?.mystery_move_used_by ?? {};

  const players = useMemo(() => {
    const withChar = new Set(allCharacters.map((c) => c.participant_id));
    return participants.filter((p) => p.role === 'player' || withChar.has(p.id));
  }, [participants, allCharacters]);

  const hotspotTokens = useMemo(
    () => tokens.filter((t) => Boolean(t.hotspot_config?.enabled)),
    [tokens],
  );

  const hazardTargets = useMemo(() => {
    const list: Array<{ value: string; label: string }> = [];
    for (const ch of allCharacters) {
      list.push({
        value: `character:${ch.id}`,
        label: `PC: ${ch.core_data.char_name || 'Personagem'}`,
      });
    }
    for (const tok of tokens) {
      if (tok.entity_type === 'npc' || tok.entity_type === 'enemy') {
        list.push({ value: `token:${tok.id}`, label: `Cena: ${tok.label}` });
      }
    }
    return list;
  }, [allCharacters, tokens]);

  const clueCounts = useMemo(() => {
    return {
      physical: cluesBoard.filter((c) => c.kind === 'physical').length,
      test: cluesBoard.filter((c) => c.kind === 'test').length,
      human: cluesBoard.filter((c) => c.kind === 'human').length,
    };
  }, [cluesBoard]);

  async function runBusy(key: string, fn: () => Promise<void>, fallbackErr: string) {
    setBusyKey(key);
    setFeedback(null);
    try {
      await fn();
    } catch (err) {
      onError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSetBudget(meters: number) {
    if (!isGm || meters < 1) return;
    await runBusy(
      'budget',
      async () => {
        const updated = await api.gmUpdateRoomV2(creds, {
          mystery_move_budget_meters: meters,
        });
        onRoomV2Updated(updated);
        setCustomBudget('');
      },
      'Erro ao ajustar orçamento de movimento.',
    );
  }

  async function handleToggleSecretCostsAction() {
    if (!isGm) return;
    await runBusy(
      'sec_cost',
      async () => {
        await api.gmUpdateRoomV2(creds, {
          settings: { mystery_secret_costs_action: !secretCostsAction },
        });
        await onRefresh();
      },
      'Erro ao alterar custo de ação secreta no Mistério.',
    );
  }

  async function handleResetBeat(clearActed: boolean) {
    if (!isGm) return;
    await runBusy(
      clearActed ? 'reset_all' : 'reset_m',
      async () => {
        await api.gmResetMysteryBeat(creds, clearActed);
        await onRefresh();
        setFeedback(clearActed ? 'Nova batida iniciada (giro e metros zerados).' : 'Metros zerados.');
      },
      'Erro ao resetar batida do Mistério.',
    );
  }

  async function handleTogglePlayerActed(participantId: string) {
    if (!isGm) return;
    const exists = mysteryActedIds.includes(participantId);
    const next = exists
      ? mysteryActedIds.filter((id) => id !== participantId)
      : [...mysteryActedIds, participantId];
    await runBusy(
      `act_${participantId}`,
      async () => {
        await api.gmOverrideCombat(creds, 'mark_mystery_acted', {
          mystery_acted_ids: next,
        });
        await onRefresh();
      },
      'Erro ao marcar giro de mesa.',
    );
  }

  async function handleResetSinglePlayerMove(participantId: string) {
    if (!isGm) return;
    await runBusy(
      `rst_${participantId}`,
      async () => {
        await api.gmEditPlayerQuick(creds, participantId, { reset_mystery_move: true });
        await onRefresh();
      },
      'Erro ao zerar deslocamento do jogador.',
    );
  }

  async function saveCluesBoard(nextClues: RoomClue[]) {
    const updated = await api.gmUpdateRoomV2(creds, { clues_board: nextClues });
    onRoomV2Updated(updated);
    await onRefresh();
  }

  async function handleAddClue() {
    if (!isGm || !clueTitle.trim() || !clueBody.trim()) return;
    const nextItem: RoomClue = {
      id: `clue_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: clueKind,
      title: clueTitle.trim(),
      body: clueBody.trim(),
      is_public: cluePublic,
      shared_with_ids: cluePublic ? [] : clueSharedIds,
    };
    await runBusy(
      'add_clue',
      async () => {
        await saveCluesBoard([...cluesBoard, nextItem]);
        setClueTitle('');
        setClueBody('');
        setCluePublic(false);
        setClueSharedIds([]);
        setClueFormOpen(false);
      },
      'Erro ao salvar pista no quadro.',
    );
  }

  async function handleToggleCluePublic(clue: RoomClue) {
    if (!isGm) return;
    const next = cluesBoard.map((c) =>
      c.id === clue.id ? { ...c, is_public: !c.is_public } : c,
    );
    await runBusy(`pub_${clue.id}`, () => saveCluesBoard(next), 'Erro ao alterar visibilidade da pista.');
  }

  async function handleToggleClueShareWith(clue: RoomClue, pid: string) {
    if (!isGm) return;
    const curr = clue.shared_with_ids ?? [];
    const nextShared = curr.includes(pid) ? curr.filter((x) => x !== pid) : [...curr, pid];
    const next = cluesBoard.map((c) =>
      c.id === clue.id ? { ...c, shared_with_ids: nextShared } : c,
    );
    await runBusy(`shr_${clue.id}`, () => saveCluesBoard(next), 'Erro ao compartilhar pista.');
  }

  async function handleDeleteClue(clueId: string) {
    if (!isGm) return;
    const next = cluesBoard.filter((c) => c.id !== clueId);
    await runBusy(`del_${clueId}`, () => saveCluesBoard(next), 'Erro ao remover pista.');
  }

  async function handleStepTokenLayer(tok: SceneToken) {
    if (!isGm) return;
    const nextLayer = (Math.min(3, tok.reveal_layer + 1)) as RevealLayer;
    await runBusy(
      `lay_${tok.id}`,
      async () => {
        await api.gmUpdateToken(creds, tok.id, { reveal_layer: nextLayer });
        await onRefresh();
      },
      'Erro ao avançar camada do hotspot.',
    );
  }

  async function handleSendHotspotTest(tok: SceneToken) {
    if (!isGm || !hotspotTargetPid) return;
    const ch = allCharacters.find((c) => c.participant_id === hotspotTargetPid);
    const statLabel = tok.hotspot_config.stat?.trim() || 'Mente';

    let baseDice = 2;
    if (ch) {
      const normalized = statLabel.toLowerCase();
      if (normalized.includes('fís') || normalized.includes('fis')) {
        baseDice = ch.core_data.human_stats.fisico;
      } else if (normalized.includes('men')) {
        baseDice = ch.core_data.human_stats.mente;
      } else if (normalized.includes('pre') && !normalized.includes('prec')) {
        baseDice = ch.core_data.human_stats.presenca;
      } else {
        const standStats = ch.core_data.stats as Record<string, string | undefined>;
        const matchKey = Object.keys(standStats).find((k) => normalized.includes(k));
        if (matchKey) {
          baseDice = rankToDice(standStats[matchKey]) ?? 2;
        }
      }
    }

    await runBusy(
      `hst_${tok.id}`,
      async () => {
        await api.gmCreatePrompt(creds, {
          targetParticipantId: hotspotTargetPid,
          kind: 'test_request',
          payload: {
            stat: statLabel,
            base_dice: baseDice,
            modifier: hotspotModOverride,
            reason:
              tok.hotspot_config.reason?.trim() ||
              `${tok.label} — ${tok.hotspot_config.label || 'Investigar'}`,
            is_secret: hotspotSecretTest,
          },
        });
        setHotspotTestTokenId(null);
        setFeedback(`Teste do hotspot "${tok.label}" enviado ao jogador!`);
        await onRefresh();
      },
      'Erro ao disparar teste do hotspot.',
    );
  }

  async function handlePlayerSignalHotspot(tok: SceneToken) {
    await runBusy(
      `sig_${tok.id}`,
      async () => {
        await api.playerRequestInteraction(
          creds,
          tok.id,
          tok.hotspot_config.label || 'Investigar hotspot',
        );
        setFeedback(`Sinal de investigação enviado ao Mestre (${tok.label}).`);
        await onRefresh();
      },
      'Erro ao sinalizar investigação.',
    );
  }

  async function handleApplyHazard() {
    if (!isGm) return;
    if (!hazardTargetRef && !hazardTagLabel.trim() && !hazardAddTension) return;

    await runBusy(
      'hazard',
      async () => {
        const [targetType, targetId] = hazardTargetRef
          ? (hazardTargetRef.split(':') as ['character' | 'token', string])
          : [null, null];

        if (hazardSeverity !== 'none' && targetType && targetId) {
          await api.gmApplyWound(creds, {
            targetType,
            targetId,
            severity: hazardSeverity,
            strictOut: rulesConfig.strict_out,
          });
        }

        if (hazardTagLabel.trim()) {
          const parsedMod =
            hazardTagMod.trim() === '' ? null : Math.max(-4, Math.min(4, Number(hazardTagMod)));
          await api.gmUpsertNarrativeTag(creds, {
            scene_id: activeSceneId,
            target_kind: targetType ?? 'scene',
            target_id: targetId ?? activeSceneId,
            label: hazardTagLabel.trim(),
            dice_mod: Number.isNaN(parsedMod) ? null : parsedMod,
            duration_label: 'Cena',
            visibility_scope: 'public',
          });
        }

        if (hazardAddTension && room.tension_current < room.tension_max) {
          await api.gmUpdateRoomState(creds, {
            tension_current: Math.min(room.tension_max, room.tension_current + 1),
          });
        }

        setHazardTagLabel('');
        setHazardTagMod('');
        setHazardAddTension(false);
        setFeedback('Efeito ambiental / dano aplicado.');
        await onRefresh();
      },
      'Erro ao aplicar efeito ambiental.',
    );
  }

  return (
    <div className="space-y-3">
      {feedback && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-200">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* === 1. GIRO DE MESA & ORÇAMENTO DE MOVIMENTO (destaque no Modo A) === */}
      {isMysteryMode && (
        <section className="space-y-3 rounded-2xl border border-purple-500/40 bg-zinc-900/85 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-purple-300">
              <Footprints className="h-4 w-4" />
              Mistério — Giro & Movimento
            </h3>
            {busyKey && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />}
          </div>

          {/* Controles livres do Mestre para a batida */}
          {isGm && (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-zinc-400">Orçamento:</span>
                {BUDGET_PRESETS.map((p) => {
                  const active =
                    p.meters >= 500 ? budgetMeters >= 500 : Math.abs(budgetMeters - p.meters) < 0.1;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleSetBudget(p.meters)}
                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                        active
                          ? 'bg-purple-500 text-white'
                          : 'border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-purple-400'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
                <div className="ml-auto flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={customBudget}
                    onChange={(e) => setCustomBudget(e.target.value)}
                    placeholder="m"
                    className="w-12 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-100 outline-none focus:border-purple-400"
                  />
                  <button
                    type="button"
                    disabled={!customBudget || Number(customBudget) < 1 || busyKey !== null}
                    onClick={() => void handleSetBudget(Number(customBudget))}
                    className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200 hover:bg-purple-500 hover:text-white disabled:opacity-35"
                  >
                    OK
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleToggleSecretCostsAction()}
                  className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                    secretCostsAction
                      ? 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                  }`}
                  title="Define se ações secretas marcam a ação do jogador nesta batida do Mistério"
                >
                  Ação secreta conta no giro: <strong>{secretCostsAction ? 'SIM' : 'NÃO'}</strong>
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleResetBeat(false)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-300 hover:border-purple-400"
                  >
                    Zerar Metros
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleResetBeat(true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-purple-500 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-purple-400 disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Nova Batida
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Lista de Giro de Mesa */}
          {players.length === 0 ? (
            <p className="text-xs text-zinc-500">Nenhum jogador na sala ainda.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {players.map((p) => {
                const publicActed = mysteryActedIds.includes(p.id);
                const secretActed =
                  (isGm && secretActedIds.includes(p.id)) || (p.id === me.id && iActedSecretly);
                const usedM = Number(moveUsedBy[p.id] ?? 0);
                const pct =
                  budgetMeters >= 500 ? 0 : Math.min(100, Math.round((usedM / budgetMeters) * 100));

                return (
                  <li
                    key={p.id}
                    className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/75 px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="truncate font-semibold text-zinc-100">{p.nick}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {secretActed && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-500/20 px-2 py-0.5 text-[9px] font-bold text-sky-200">
                            <EyeOff className="h-2.5 w-2.5" />
                            Segredo
                          </span>
                        )}

                        {isGm ? (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleTogglePlayerActed(p.id)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition ${
                              publicActed
                                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                                : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-amber-400 hover:text-amber-300'
                            }`}
                            title="Marcar ou desmarcar manualmente no giro da batida"
                          >
                            {publicActed ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Circle className="h-3 w-3" />
                            )}
                            {publicActed ? 'Agiu' : 'Livre'}
                          </button>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                              publicActed
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                                : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                            }`}
                          >
                            {publicActed ? 'Agiu' : 'Aguardando'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Deslocamento (para GM vê todos; para jogador vê apenas o próprio!) */}
                    {(isGm || p.id === me.id) && (
                      <div className="flex items-center gap-2 text-[10px] text-zinc-400">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className={`h-full transition-all ${
                              pct >= 90 ? 'bg-amber-400' : 'bg-purple-400'
                            }`}
                            style={{ width: `${budgetMeters >= 500 ? 0 : pct}%` }}
                          />
                        </div>
                        <span className="font-mono">
                          {budgetMeters >= 500
                            ? 'Livre'
                            : `${formatMetersPt(usedM)} / ${budgetMeters}m`}
                        </span>
                        {isGm && usedM > 0 && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleResetSinglePlayerMove(p.id)}
                            className="text-sky-300 hover:underline"
                            title="Zerar metros só deste jogador"
                          >
                            zerar
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* === 2. QUADRO DE 3 PISTAS (Física · Teste · Humana) === */}
      <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-300">
              <Search className="h-4 w-4" />
              Quadro de 3 Pistas ({cluesBoard.length})
            </h3>
            <div className="mt-1 flex flex-wrap gap-1 text-[9px] font-bold">
              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-200">
                Físicas: {clueCounts.physical}
              </span>
              <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-sky-200">
                Testes: {clueCounts.test}
              </span>
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                Humanas: {clueCounts.human}
              </span>
            </div>
          </div>

          {isGm && (
            <button
              type="button"
              onClick={() => setClueFormOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-zinc-950 hover:bg-amber-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Pista
            </button>
          )}
        </div>

        {/* Criador de Pista (Mestre) */}
        {isGm && clueFormOpen && (
          <div className="space-y-2 rounded-xl border border-amber-500/35 bg-zinc-950/90 p-2.5 text-xs">
            <div className="grid grid-cols-3 gap-1">
              {(['physical', 'test', 'human'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setClueKind(k)}
                  className={`rounded-lg border py-1 text-[10px] font-bold ${
                    clueKind === k
                      ? CLUE_META[k].badgeClass
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                  }`}
                >
                  {CLUE_META[k].short}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={clueTitle}
              onChange={(e) => setClueTitle(e.target.value)}
              placeholder="Título da pista (ex.: Metal fervendo perto do rádio)"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400"
            />
            <textarea
              rows={2}
              value={clueBody}
              onChange={(e) => setClueBody(e.target.value)}
              placeholder="Descrição do que os jogadores descobrem..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-300">
                <input
                  type="checkbox"
                  checked={cluePublic}
                  onChange={(e) => setCluePublic(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                Já começar pública para toda a mesa
              </label>

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setClueFormOpen(false)}
                  className="rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-400"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!clueTitle.trim() || !clueBody.trim() || busyKey !== null}
                  onClick={() => void handleAddClue()}
                  className="rounded-lg bg-amber-400 px-3 py-1 font-bold text-zinc-950 disabled:opacity-40"
                >
                  Salvar Pista
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lista de Pistas */}
        {cluesBoard.length === 0 ? (
          <p className="py-3 text-center text-xs text-zinc-500">
            {isGm
              ? 'Nenhuma pista no quadro. Cadastre as 3 pistas da cena (Física, Teste, Humana) e revele quando quiser.'
              : 'Nenhuma pista revelada ainda.'}
          </p>
        ) : (
          <ul className="space-y-2">
            {cluesBoard.map((clue) => {
              const meta = CLUE_META[clue.kind] ?? CLUE_META.physical;
              const sharedIds = clue.shared_with_ids ?? [];
              const isShareOpen = sharingClueId === clue.id;

              return (
                <li
                  key={clue.id}
                  className={`space-y-1.5 rounded-xl border p-2.5 text-xs ${meta.borderClass}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${meta.badgeClass}`}
                        >
                          {meta.short}
                        </span>
                        <span className="font-bold text-zinc-100">{clue.title}</span>
                        {isGm && !clue.is_public && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-zinc-950 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-400">
                            <EyeOff className="h-2.5 w-2.5" />
                            {sharedIds.length > 0 ? `Só ${sharedIds.length} PC(s)` : 'Só GM'}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-[11px] text-zinc-200">
                        {clue.body}
                      </p>
                    </div>

                    {isGm && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleToggleCluePublic(clue)}
                          className={`rounded-lg border p-1 transition ${
                            clue.is_public
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-amber-400 hover:text-amber-300'
                          }`}
                          title={clue.is_public ? 'Ocultar da mesa' : 'Revelar para toda a mesa'}
                        >
                          {clue.is_public ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {!clue.is_public && (
                          <button
                            type="button"
                            onClick={() => setSharingClueId(isShareOpen ? null : clue.id)}
                            className={`rounded-lg border p-1 transition ${
                              isShareOpen || sharedIds.length > 0
                                ? 'border-sky-400/50 bg-sky-500/15 text-sky-200'
                                : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-sky-200'
                            }`}
                            title="Compartilhar apenas com jogadores específicos"
                          >
                            <Users className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleDeleteClue(clue.id)}
                          className="rounded-lg border border-zinc-800 bg-zinc-950 p-1 text-zinc-500 hover:border-red-500/50 hover:text-red-300"
                          title="Excluir pista"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Seletor de jogadores individuais que enxergam esta pista */}
                  {isGm && !clue.is_public && isShareOpen && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/80 pt-1.5 text-[10px]">
                      <span className="text-zinc-400">Visível para:</span>
                      {players.map((p) => {
                        const shared = sharedIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleToggleClueShareWith(clue, p.id)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-bold ${
                              shared
                                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500'
                            }`}
                          >
                            <UserCheck className="h-2.5 w-2.5" />
                            {p.nick}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* === 3. HOTSPOTS INVESTIGÁVEIS DA CENA === */}
      <section className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
        <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-sky-300">
          <Compass className="h-4 w-4" />
          Hotspots na Cena ({hotspotTokens.length})
        </h3>

        {hotspotTokens.length === 0 ? (
          <p className="text-[11px] text-zinc-500">
            {isGm
              ? 'Nenhum token com Hotspot ativo nesta cena. Clique em um token no mapa (aba Seleção) para ativar um Hotspot investigável.'
              : 'Nenhum ponto de investigação destacado nesta cena.'}
          </p>
        ) : (
          <ul className="space-y-2 text-xs">
            {hotspotTokens.map((tok) => {
              const hs = tok.hotspot_config;
              const isTestOpen = hotspotTestTokenId === tok.id;
              return (
                <li
                  key={tok.id}
                  className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/75 p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTokenId(tok.id)}
                      className="min-w-0 text-left hover:text-amber-300"
                    >
                      <p className="truncate font-bold text-zinc-100">{tok.label}</p>
                      <p className="text-[10px] text-sky-300">
                        {hs.label || 'Investigar a fundo'}
                        {isGm && hs.stat && ` • ${hs.stat}`}
                        {isGm && typeof hs.modifier === 'number' && hs.modifier !== 0
                          ? ` (${hs.modifier > 0 ? `+${hs.modifier}d` : `${hs.modifier}d`})`
                          : ''}
                        {isGm && ` • C${tok.reveal_layer}`}
                      </p>
                    </button>

                    <div className="flex items-center gap-1">
                      {isGm ? (
                        <>
                          {tok.reveal_layer < 3 && (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleStepTokenLayer(tok)}
                              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-bold text-amber-300 hover:border-amber-400"
                              title="Revelar próxima camada de pista deste token"
                            >
                              → C{tok.reveal_layer + 1}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (isTestOpen) {
                                setHotspotTestTokenId(null);
                              } else {
                                setHotspotTestTokenId(tok.id);
                                setHotspotTargetPid(players[0]?.id ?? '');
                                setHotspotModOverride(Number(hs.modifier ?? 0));
                                setHotspotSecretTest(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-sky-400 px-2 py-1 text-[10px] font-bold text-zinc-950 hover:bg-sky-300"
                          >
                            <Dices className="h-3 w-3" />
                            Pedir Teste
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handlePlayerSignalHotspot(tok)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500/25"
                        >
                          <MessageSquare className="h-3 w-3" />
                          Investigar
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Disparo rápido de teste do Hotspot (Mestre ajusta livremente na hora!) */}
                  {isGm && isTestOpen && (
                    <div className="space-y-2 rounded-lg border border-sky-500/35 bg-zinc-900/90 p-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={hotspotTargetPid}
                          onChange={(e) => setHotspotTargetPid(e.target.value)}
                          className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100"
                        >
                          {players.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nick}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-0.5">
                          {[-2, -1, 0, 1, 2].map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setHotspotModOverride(m)}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                hotspotModOverride === m
                                  ? 'bg-amber-400 text-zinc-950'
                                  : 'border border-zinc-700 bg-zinc-950 text-zinc-400'
                              }`}
                            >
                              {m > 0 ? `+${m}` : m}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <label className="inline-flex items-center gap-1 text-[10px] text-sky-200">
                          <input
                            type="checkbox"
                            checked={hotspotSecretTest}
                            onChange={(e) => setHotspotSecretTest(e.target.checked)}
                            className="h-3 w-3 accent-sky-400"
                          />
                          Teste Cego (Só GM)
                        </label>
                        <button
                          type="button"
                          disabled={!hotspotTargetPid || busyKey !== null}
                          onClick={() => void handleSendHotspotTest(tok)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[10px] font-bold text-zinc-950 disabled:opacity-40"
                        >
                          <Send className="h-3 w-3" />
                          Enviar Teste
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* === 4. DANO POR DESCRIÇÃO / PERIGO AMBIENTAL (Só Mestre) === */}
      {isGm && (
        <section className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
          <button
            type="button"
            onClick={() => setHazardOpen((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-black uppercase tracking-wide text-orange-300"
          >
            <span className="flex items-center gap-1.5">
              <Zap className="h-4 w-4" />
              Perigo / Efeito de Stand Oculto (Direto)
            </span>
            <span className="text-[10px] font-semibold text-zinc-400">
              {hazardOpen ? 'Fechar' : 'Abrir'}
            </span>
          </button>

          {hazardOpen && (
            <div className="space-y-2 pt-1 text-[11px]">
              <p className="text-[10px] text-zinc-400">
                Aplique dano por descrição, tag narrativa e/ou +1 Tensão em 1 clique — tudo opcional.
              </p>

              <select
                value={hazardTargetRef}
                onChange={(e) => setHazardTargetRef(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
              >
                <option value="">Alvo (opcional — vazio = aplica tag na cena)...</option>
                {hazardTargets.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    ['none', 'Sem dano'],
                    ['light', '+ Leve'],
                    ['moderate', '+ Mod.'],
                    ['severe', '+ Grave'],
                  ] as const
                ).map(([sev, lbl]) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setHazardSeverity(sev)}
                    className={`rounded-lg border py-1 text-[10px] font-bold ${
                      hazardSeverity === sev
                        ? sev === 'severe'
                          ? 'border-red-400 bg-red-500 text-white'
                          : sev === 'moderate'
                            ? 'border-orange-400 bg-orange-400 text-zinc-950'
                            : sev === 'light'
                              ? 'border-amber-400 bg-amber-400 text-zinc-950'
                              : 'border-zinc-500 bg-zinc-700 text-white'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={hazardTagLabel}
                  onChange={(e) => setHazardTagLabel(e.target.value)}
                  placeholder="Tag opcional (ex.: Ardência nos olhos)"
                  className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                />
                <input
                  type="number"
                  min={-4}
                  max={4}
                  value={hazardTagMod}
                  onChange={(e) => setHazardTagMod(e.target.value)}
                  placeholder="±d6"
                  className="w-14 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-amber-200">
                  <input
                    type="checkbox"
                    checked={hazardAddTension}
                    onChange={(e) => setHazardAddTension(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  <Flame className="h-3.5 w-3.5" />
                  +1 Tensão
                </label>

                <button
                  type="button"
                  disabled={
                    busyKey !== null ||
                    (!hazardTagLabel.trim() &&
                      !hazardAddTension &&
                      (hazardSeverity === 'none' || !hazardTargetRef))
                  }
                  onClick={() => void handleApplyHazard()}
                  className="inline-flex items-center gap-1 rounded-xl bg-orange-400 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-orange-300 disabled:opacity-40"
                >
                  {hazardSeverity !== 'none' ? (
                    <HeartPulse className="h-3.5 w-3.5" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Aplicar
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
