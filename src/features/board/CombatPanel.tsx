import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Clock,
  Crown,
  Dices,
  Download,
  EyeOff,
  Flame,
  Hourglass,
  Loader2,
  Lock,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldOff,
  Sparkles,
  Square,
  Swords,
  Trash2,
  Tv,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import type {
  BoardV2CombatState,
  BoardV2RoomState,
  Character,
  CombatState,
  CombatTurnLockMode,
  Condition,
  CustomClock,
  EntityMove,
  EntityTemplate,
  InitiativeStat,
  ParticipantMe,
  ParticipantPublic,
  PlayerCombatOverride,
  Prompt,
  RankValue,
  ReactionType,
  Room,
  RoomRulesConfig,
  Scene,
  SceneToken,
  TurnOrderEntry,
  WoundSeverity,
} from '../../types';
import { api, type RoomModeCleanupOptions, type SessionCreds } from '../../lib/supabase';
import { ALL_RANKS, rankToDice, resolvePoolSize } from '../../lib/rules/dice';
import {
  hasOpenSlotsForPlayer,
  insertExtraTurnSlot,
  reorderTurnOrder,
} from '../../lib/rules/initiative';
import { ClocksConditionsTab } from '../studio/ClocksConditionsTab';
import { GmRollRequestCard } from './GmRollRequestCard';

interface CombatPanelProps {
  creds: SessionCreds;
  me: ParticipantMe;
  isGm: boolean;
  room: Room;
  roomV2: BoardV2RoomState | null;
  scenes: Scene[];
  activeSceneId: string | null;
  combatState: CombatState;
  combatV2: BoardV2CombatState | null;
  rulesConfig: RoomRulesConfig;
  conditions: Condition[];
  customClocks: CustomClock[];
  allCharacters: Character[];
  participants: ParticipantPublic[];
  prompts: Prompt[];
  tokens: SceneToken[];
  templates: EntityTemplate[];
  onRoomUpdated: (room: Room) => void;
  onRoomV2Updated: (next: BoardV2RoomState) => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const DEF_STAT_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'manual', label: 'Manual (escolher dados)' },
  { key: 'Velocidade', label: 'Stand: Velocidade' },
  { key: 'Durabilidade', label: 'Stand: Durabilidade' },
  { key: 'Poder', label: 'Stand: Poder' },
  { key: 'Precisão', label: 'Stand: Precisão' },
  { key: 'Alcance', label: 'Stand: Alcance' },
  { key: 'Potencial', label: 'Stand: Potencial' },
  { key: 'Físico', label: 'Humano: Físico' },
  { key: 'Mente', label: 'Humano: Mente' },
  { key: 'Presença', label: 'Humano: Presença' },
];

type AttackRollMode = 'normal' | 'advantage' | 'disadvantage' | 'force_lowest';
type GmReactionChoice = ReactionType | 'narrative' | 'blocked';

function resolveCharStatDice(ch: Character | undefined, statKey: string, fallback: number): {
  dice: number;
  label: string;
} {
  if (!ch || statKey === 'manual') {
    return { dice: fallback, label: `Manual (${fallback}d)` };
  }
  const h = ch.core_data.human_stats;
  if (statKey === 'Físico') return { dice: h.fisico, label: `Físico (${h.fisico}d)` };
  if (statKey === 'Mente') return { dice: h.mente, label: `Mente (${h.mente}d)` };
  if (statKey === 'Presença') return { dice: h.presenca, label: `Presença (${h.presenca}d)` };

  const standMap: Record<string, string | undefined> = {
    Poder: ch.core_data.stats.poder,
    Velocidade: ch.core_data.stats.velocidade,
    Alcance: ch.core_data.stats.alcance,
    Durabilidade: ch.core_data.stats.durabilidade,
    Precisão: ch.core_data.stats.precisao,
    Potencial: ch.core_data.stats.potencial,
  };
  const rk = standMap[statKey];
  const d = rankToDice(rk);
  if (d !== null) {
    return { dice: d, label: `${statKey} ${rk} (${d}d)` };
  }
  return { dice: fallback, label: `${statKey} (${fallback}d)` };
}

export function CombatPanel({
  creds,
  me,
  isGm,
  room,
  roomV2,
  scenes,
  activeSceneId,
  combatState,
  combatV2,
  rulesConfig,
  conditions,
  customClocks,
  allCharacters,
  participants,
  prompts,
  tokens,
  templates,
  onRoomUpdated,
  onRoomV2Updated,
  onRefresh,
  onError,
}: CombatPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Iniciativa
  const [selectedRollerPid, setSelectedRollerPid] = useState<string>('');
  const [initStat, setInitStat] = useState<InitiativeStat>('velocidade');
  const [initEnemyVel, setInitEnemyVel] = useState<string>('');
  const [initBonusMod, setInitBonusMod] = useState<number>(0);
  const [initEnemyIds, setInitEnemyIds] = useState<string[]>([]);

  // Turno extra (Modo Deus)
  const [extraSlotRef, setExtraSlotRef] = useState<string>('');

  // Encerrar Combate (modal/box de confirmação rápida do Mestre)
  const [endCombatOpen, setEndCombatOpen] = useState(false);
  const [endCleanup, setEndCleanup] = useState<RoomModeCleanupOptions>({
    clear_turn_order: true,
    clear_light_wounds: true,
    clear_scene_conditions: true,
    clear_non_persistent_tags: false,
  });

  // Painel de Ação / Ataque de Inimigo / NPC (100% controlado pelo Mestre)
  const [attackOpen, setAttackOpen] = useState(true);
  const [attackerTokenId, setAttackerTokenId] = useState<string>('');
  const [customAttackerName, setCustomAttackerName] = useState('');
  const [moveName, setMoveName] = useState('');
  const [attackRank, setAttackRank] = useState<RankValue>('C');
  const [attackDamage, setAttackDamage] = useState<WoundSeverity | 'tactical'>('moderate');
  const [attackEffect, setAttackEffect] = useState('');
  const [applyEffectAsTag, setApplyEffectAsTag] = useState(false);
  const [gmReactionChoice, setGmReactionChoice] = useState<GmReactionChoice>('narrative');
  const [defStatKey, setDefStatKey] = useState<string>('manual');
  const [defManualBase, setDefManualBase] = useState<number>(2);
  const [defRollMode, setDefRollMode] = useState<AttackRollMode>('normal');
  const [defModeAmount, setDefModeAmount] = useState<number>(1);
  const [defExtraMod, setDefExtraMod] = useState<number>(0);
  const [defIsSecret, setDefIsSecret] = useState<boolean>(false);
  const [targetPids, setTargetPids] = useState<string[]>([]);

  // Tempo Parado (ZA WARUDO)
  const [tsTargetRef, setTsTargetRef] = useState<string>('');
  const [tsActions, setTsActions] = useState<number>(2);

  // JoJo FX Cut-In
  const [fxOpen, setFxOpen] = useState(false);
  const [cutInStand, setCutInStand] = useState('');
  const [cutInCry, setCutInCry] = useState('ORA ORA ORA!');

  // Modal reutilizando ClocksConditionsTab
  const [clocksModalOpen, setClocksModalOpen] = useState(false);

  const players = useMemo(() => {
    const withChar = new Set(allCharacters.map((c) => c.participant_id));
    return participants.filter((p) => p.role === 'player' || withChar.has(p.id));
  }, [participants, allCharacters]);

  const enemyTokens = useMemo(
    () => tokens.filter((t) => t.entity_type === 'enemy' || t.entity_type === 'npc'),
    [tokens],
  );

  const templatesById = useMemo(() => {
    const map = new Map<string, EntityTemplate>();
    for (const tpl of templates) map.set(tpl.id, tpl);
    return map;
  }, [templates]);

  const selectedAttackerToken = useMemo(
    () => enemyTokens.find((t) => t.id === attackerTokenId) ?? null,
    [enemyTokens, attackerTokenId],
  );

  const attackerMoves: EntityMove[] = useMemo(() => {
    if (!selectedAttackerToken?.template_id) return [];
    return templatesById.get(selectedAttackerToken.template_id)?.moves ?? [];
  }, [selectedAttackerToken, templatesById]);

  const hasActiveQueue =
    combatState.phase === 'active' ||
    (combatState.phase === 'idle' && combatState.turn_order.length > 0);
  const activeEntry = hasActiveQueue
    ? (combatState.turn_order[combatState.active_turn_index] ?? null)
    : null;
  const isMyTurn =
    activeEntry !== null && activeEntry.kind === 'player' && activeEntry.ref_id === me.id;
  const canClaimOpen = hasOpenSlotsForPlayer(combatState, me.id);
  const canRollInitiativeNow =
    combatState.phase === 'initiative' &&
    (isGm ||
      !combatState.roller_participant_id ||
      combatState.roller_participant_id === me.id);

  const pendingRollRequests = useMemo(
    () =>
      prompts
        .filter((p) => p.status === 'pending' && p.kind === 'interaction_request')
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [prompts],
  );

  const canEndCombat =
    isGm &&
    (room.mode === 'modo_b' || combatState.phase !== 'idle' || combatState.turn_order.length > 0);

  const combatLockMode: CombatTurnLockMode = room.settings.combat_turn_lock ?? 'enforce';
  const combatOverrides: Record<string, PlayerCombatOverride> =
    room.settings.combat_override_by_pid ?? {};

  const zoneLimit = Number(roomV2?.combat_move_zone_limit ?? 1);
  const stoppedTime = roomV2?.stopped_time_target ?? null;

  async function handleSetCombatLockMode(nextMode: CombatTurnLockMode) {
    if (!isGm) return;
    await runBusy(
      'combat_lock_mode',
      async () => {
        const updated = await api.gmUpdateRoomState(creds, {
          settings: {
            ...room.settings,
            combat_turn_lock: nextMode,
          },
        });
        onRoomUpdated(updated);
      },
      'Erro ao alterar bloqueio de ações no combate.',
    );
  }

  async function handleSetPlayerCombatOverride(
    pid: string,
    next: PlayerCombatOverride | null,
  ) {
    if (!isGm) return;
    const nextMap: Record<string, PlayerCombatOverride> = { ...combatOverrides };
    if (next === null) {
      delete nextMap[pid];
    } else {
      nextMap[pid] = next;
    }
    await runBusy(
      `combat_ov_${pid}`,
      async () => {
        const updated = await api.gmUpdateRoomState(creds, {
          settings: {
            ...room.settings,
            combat_override_by_pid: nextMap,
          },
        });
        onRoomUpdated(updated);
      },
      'Erro ao ajustar permissão manual do jogador.',
    );
  }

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

  async function handleStartInitiative() {
    if (!isGm) return;
    const roller = selectedRollerPid || players[0]?.id || null;
    await runBusy(
      'start_init',
      async () => {
        await api.combatStartInitiative(creds, roller);
        const visibleEnemies = enemyTokens
          .filter((t) => t.entity_type === 'enemy' && t.reveal_layer >= 1)
          .map((t) => t.id);
        setInitEnemyIds(visibleEnemies);
        await onRefresh();
      },
      'Erro ao iniciar fase de iniciativa.',
    );
  }

  async function handleRollInitiative() {
    await runBusy(
      'roll_init',
      async () => {
        await api.combatRollInitiative(creds, {
          stat: initStat,
          enemyTokenIds: initEnemyIds.length > 0 ? initEnemyIds : null,
          enemyVelRank: initEnemyVel || null,
          bonusMod: initBonusMod,
        });
        await onRefresh();
      },
      'Erro ao rolar iniciativa.',
    );
  }

  async function handleBuildManualOrder() {
    if (!isGm) return;
    const manualOrder: TurnOrderEntry[] = [
      ...players.map((p) => {
        const ch = allCharacters.find((c) => c.participant_id === p.id);
        return {
          slot_id: `p_${p.id}`,
          kind: 'player' as const,
          ref_id: p.id,
          label: ch?.core_data.char_name || p.nick,
        };
      }),
      ...enemyTokens
        .filter((t) => t.entity_type === 'enemy' && t.reveal_layer >= 1)
        .map((t) => ({
          slot_id: `e_${t.id}`,
          kind: 'enemy' as const,
          ref_id: t.id,
          label: t.label,
        })),
    ];
    if (manualOrder.length === 0) {
      onError('Adicione pelo menos um jogador ou inimigo antes de montar a fila manual.');
      return;
    }
    await runBusy(
      'manual_order',
      async () => {
        await api.gmSetRoomModeV2(creds, 'modo_b', { clear_turn_order: false });
        await api.gmOverrideCombat(creds, 'set_turn_order', { turn_order: manualOrder });
        await api.gmOverrideCombat(creds, 'set_active_index', { index: 0 });
        await onRefresh();
      },
      'Erro ao montar fila manual.',
    );
  }

  async function handleClaimSlot(slotId: string) {
    await runBusy(
      `claim_${slotId}`,
      async () => {
        await api.combatClaimOpenSlot(creds, slotId);
        await onRefresh();
      },
      'Não foi possível assumir esta vaga.',
    );
  }

  async function handleAdvanceTurn() {
    await runBusy(
      'advance',
      async () => {
        if (combatState.phase === 'active') {
          await api.combatAdvanceTurn(creds);
        } else if (isGm && combatState.turn_order.length > 0) {
          const nextIdx = (combatState.active_turn_index + 1) % combatState.turn_order.length;
          await api.gmOverrideCombat(creds, 'set_active_index', { index: nextIdx });
        }
        await onRefresh();
      },
      'Erro ao encerrar turno.',
    );
  }

  async function handleResetQueue() {
    if (!isGm) return;
    await runBusy(
      'reset_queue',
      async () => {
        await api.gmSetRoomModeV2(creds, room.mode, { clear_turn_order: true });
        await onRefresh();
      },
      'Erro ao limpar fila de turnos.',
    );
  }

  async function handleConfirmEndCombat() {
    if (!isGm) return;
    await runBusy(
      'end_combat',
      async () => {
        if (stoppedTime) {
          const cleared = await api.gmUpdateRoomV2(creds, { stopped_time_target: null });
          onRoomV2Updated(cleared);
          await api.gmTriggerFx(creds, 'menacing_off', {});
        }
        await api.gmSetRoomModeV2(creds, 'roleplay', endCleanup);
        if (
          room.settings.combat_turn_lock !== 'enforce' ||
          Object.keys(combatOverrides).length > 0
        ) {
          const resetRoom = await api.gmUpdateRoomState(creds, {
            settings: {
              ...room.settings,
              combat_turn_lock: 'enforce',
              combat_override_by_pid: {},
            },
          });
          onRoomUpdated(resetRoom);
        }
        setEndCombatOpen(false);
        setFeedback('Combate encerrado — sala de volta ao Roleplay.');
        await onRefresh();
      },
      'Erro ao encerrar combate.',
    );
  }

  async function handleReorder(from: number, to: number) {
    if (!isGm) return;
    const nextOrder = reorderTurnOrder(combatState.turn_order, from, to);
    await runBusy(
      'reorder',
      async () => {
        await api.gmOverrideCombat(creds, 'set_turn_order', { turn_order: nextOrder });
        await onRefresh();
      },
      'Erro ao reordenar turnos.',
    );
  }

  async function handleRemoveSlot(idx: number) {
    if (!isGm) return;
    const nextOrder = combatState.turn_order.filter((_, i) => i !== idx);
    await runBusy(
      'rm_slot',
      async () => {
        await api.gmOverrideCombat(creds, 'set_turn_order', { turn_order: nextOrder });
        await onRefresh();
      },
      'Erro ao remover turno.',
    );
  }

  async function handleInsertExtraTurn() {
    if (!isGm || !extraSlotRef) return;
    let entry: Omit<TurnOrderEntry, 'slot_id' | 'is_extra'> | null = null;
    if (extraSlotRef.startsWith('player:')) {
      const pid = extraSlotRef.slice('player:'.length);
      const p = participants.find((x) => x.id === pid);
      const ch = allCharacters.find((c) => c.participant_id === pid);
      entry = { kind: 'player', ref_id: pid, label: `${ch?.core_data.char_name || p?.nick || 'PC'} (Extra)` };
    } else if (extraSlotRef.startsWith('enemy:')) {
      const tid = extraSlotRef.slice('enemy:'.length);
      const tok = enemyTokens.find((t) => t.id === tid);
      entry = { kind: 'enemy', ref_id: tid, label: `${tok?.label || 'Inimigo'} (Extra)` };
    }
    if (!entry) return;

    const nextOrder = insertExtraTurnSlot(
      combatState.turn_order,
      combatState.active_turn_index,
      entry,
    );
    await runBusy(
      'extra_turn',
      async () => {
        await api.gmOverrideCombat(creds, 'set_turn_order', { turn_order: nextOrder });
        setExtraSlotRef('');
        await onRefresh();
      },
      'Erro ao inserir turno extra.',
    );
  }

  async function handleSetZoneLimit(limit: number) {
    if (!isGm) return;
    await runBusy(
      'zlimit',
      async () => {
        const updated = await api.gmUpdateRoomV2(creds, { combat_move_zone_limit: limit });
        onRoomV2Updated(updated);
      },
      'Erro ao ajustar limite de zonas.',
    );
  }

  function applyTemplateMove(mv: EntityMove) {
    setMoveName(mv.name);
    setAttackRank(mv.rank);
    setAttackDamage(mv.damage);
    setAttackEffect(mv.effect ?? '');
    if (mv.allowed_reactions && mv.allowed_reactions.length === 0) {
      setGmReactionChoice('blocked');
    } else {
      setGmReactionChoice('narrative');
    }
  }

  const defModeMod =
    defRollMode === 'advantage'
      ? Math.max(1, defModeAmount)
      : defRollMode === 'disadvantage'
        ? -Math.max(1, defModeAmount)
        : 0;
  const defTotalMod = defRollMode === 'force_lowest' ? 0 : defModeMod + defExtraMod;

  const singleTargetChar = useMemo(() => {
    if (targetPids.length !== 1) return undefined;
    return allCharacters.find((c) => c.participant_id === targetPids[0]);
  }, [targetPids, allCharacters]);

  const defPreviewInfo = useMemo(() => {
    const resolved = resolveCharStatDice(singleTargetChar, defStatKey, defManualBase);
    const effBase = defRollMode === 'force_lowest' ? 0 : resolved.dice;
    const pool = resolvePoolSize(effBase, [defTotalMod], rulesConfig);
    return { label: resolved.label, pool };
  }, [singleTargetChar, defStatKey, defManualBase, defRollMode, defTotalMod, rulesConfig]);

  async function handleDispatchAttack(mode: 'gm_roll_now' | 'send_to_player' | 'direct_physics') {
    if (!isGm || targetPids.length === 0) return;
    const attackerName =
      selectedAttackerToken?.label || customAttackerName.trim() || 'Inimigo / Cena';
    const resolvedMove = moveName.trim() || 'Ação / Ataque';
    const allowedList: ReactionType[] =
      gmReactionChoice === 'blocked'
        ? []
        : gmReactionChoice === 'narrative'
          ? ['esquivar', 'bloquear', 'contra_atacar']
          : [gmReactionChoice];
    const gmType: ReactionType | 'narrative' =
      gmReactionChoice === 'blocked' ? 'narrative' : gmReactionChoice;

    await runBusy(
      `atk_${mode}`,
      async () => {
        if (mode === 'gm_roll_now') {
          // Mestre roda agora pelo(s) jogador(es) com exatamente os dados definidos pelo Mestre!
          for (const pid of targetPids) {
            const ch = allCharacters.find((c) => c.participant_id === pid);
            const p = participants.find((x) => x.id === pid);
            const playerName = ch?.core_data.char_name || p?.nick || 'Jogador';
            const resolved = resolveCharStatDice(ch, defStatKey, defManualBase);
            const effBase = defRollMode === 'force_lowest' ? 0 : resolved.dice;
            const effMod = defRollMode === 'force_lowest' ? 0 : defTotalMod;

            await api.submitRoll(creds, {
              label: `${playerName} vs ${attackerName} — ${resolvedMove}`,
              statUsed: defStatKey === 'manual' ? null : resolved.label,
              baseDice: effBase,
              modifier: effMod,
              isSecret: defIsSecret,
              context: {
                on_behalf_of_participant_id: pid,
                on_behalf_of_name: playerName,
                is_npc_action: true,
                attacker_name: attackerName,
                move_name: resolvedMove,
                incoming_damage: attackDamage,
                gm_reaction_type: gmType,
                roll_mode: defRollMode,
                mode_amount: defRollMode === 'normal' ? 0 : defModeAmount,
              },
            });
          }
        } else if (mode === 'send_to_player') {
          // Envia modal fechado ao(s) jogador(es): 1 clique para rolar, ZERO controle do jogador!
          const usePerPlayerStat = defStatKey !== 'manual' && targetPids.length > 1;
          if (targetPids.length === 1 || usePerPlayerStat) {
            for (const pid of targetPids) {
              const ch = allCharacters.find((c) => c.participant_id === pid);
              const resolved = resolveCharStatDice(ch, defStatKey, defManualBase);
              const effBase = defRollMode === 'force_lowest' ? 0 : resolved.dice;
              await api.gmCreatePrompt(creds, {
                targetParticipantId: pid,
                kind: 'reaction_prompt',
                payload: {
                  attacker_name: attackerName,
                  move_name: resolvedMove,
                  attack_rank: attackRank,
                  incoming_damage: attackDamage,
                  effect: attackEffect.trim() || undefined,
                  allowed_reactions: allowedList,
                  is_aoe: targetPids.length > 1,
                  base_dice: effBase,
                  reaction_modifier: defTotalMod,
                  stat_label: defRollMode === 'force_lowest'
                    ? `${rulesConfig.min_lowest_dice}d6 menor`
                    : resolved.label,
                  is_lowest_mode: defRollMode === 'force_lowest',
                  is_secret: defIsSecret,
                  gm_reaction_type: gmType,
                },
              });
            }
          } else {
            const effBase = defRollMode === 'force_lowest' ? 0 : defManualBase;
            await api.gmCreateAoeReaction(creds, targetPids, {
              attacker_name: attackerName,
              move_name: resolvedMove,
              attack_rank: attackRank,
              incoming_damage: attackDamage,
              effect: attackEffect.trim() || undefined,
              allowed_reactions: allowedList,
              is_aoe: true,
              base_dice: effBase,
              reaction_modifier: defTotalMod,
              stat_label: defRollMode === 'force_lowest'
                ? `${rulesConfig.min_lowest_dice}d6 menor`
                : `Manual (${defManualBase}d)`,
              is_lowest_mode: defRollMode === 'force_lowest',
              is_secret: defIsSecret,
              gm_reaction_type: gmType,
            });
          }
        } else {
          // Física Real — dano direto sem rolagem (com Undo!)
          if (attackDamage !== 'tactical') {
            for (const pid of targetPids) {
              const ch = allCharacters.find((c) => c.participant_id === pid);
              if (ch) {
                await api.gmApplyWound(creds, {
                  targetType: 'character',
                  targetId: ch.id,
                  severity: attackDamage,
                  strictOut: rulesConfig.strict_out,
                });
              }
            }
          }
        }

        // Efeito Narrativo do golpe → cria Tag Narrativa nos alvos se marcado!
        if (applyEffectAsTag && attackEffect.trim()) {
          for (const pid of targetPids) {
            const ch = allCharacters.find((c) => c.participant_id === pid);
            if (ch) {
              await api.gmUpsertNarrativeTag(creds, {
                scene_id: activeSceneId,
                target_kind: 'character',
                target_id: ch.id,
                label: attackEffect.trim(),
                detail: `${attackerName}: ${resolvedMove}`,
                color: '#ef4444',
                dice_mod: null,
                duration_label: 'Combate',
                visibility_scope: 'public',
              });
            }
          }
        }

        setFeedback(
          mode === 'gm_roll_now'
            ? `Rolagem registrada no feed para ${targetPids.length} alvo(s) — narre o resultado!`
            : mode === 'send_to_player'
              ? `Rolagem fechada enviada para ${targetPids.length} alvo(s)!`
              : `Física Real aplicada diretamente em ${targetPids.length} alvo(s)!`,
        );
        await onRefresh();
      },
      'Erro ao executar ação de inimigo/NPC.',
    );
  }

  async function handleStartStoppedTime() {
    if (!isGm || !tsTargetRef) return;
    const [kind, id] = tsTargetRef.split(':') as ['player' | 'token', string];
    const label =
      kind === 'player'
        ? (allCharacters.find((c) => c.id === id)?.core_data.char_name || 'Personagem')
        : (enemyTokens.find((t) => t.id === id)?.label || 'Inimigo');
    await runBusy(
      'ts_start',
      async () => {
        const updated = await api.gmUpdateRoomV2(creds, {
          stopped_time_target: { kind, id, label, actions_left: Math.max(1, tsActions) },
        });
        onRoomV2Updated(updated);
        await api.gmTriggerFx(creds, 'menacing_on', {});
      },
      'Erro ao ativar Tempo Parado.',
    );
  }

  async function handleStepStoppedTime(delta: number) {
    if (!isGm || !stoppedTime) return;
    const nextActions = stoppedTime.actions_left + delta;
    await runBusy(
      'ts_step',
      async () => {
        const updated = await api.gmUpdateRoomV2(creds, {
          stopped_time_target:
            nextActions <= 0 ? null : { ...stoppedTime, actions_left: nextActions },
        });
        onRoomV2Updated(updated);
        if (nextActions <= 0) {
          await api.gmTriggerFx(creds, 'menacing_off', {});
        }
      },
      'Erro ao atualizar Tempo Parado.',
    );
  }

  async function handleTriggerFx(
    fxType: 'menacing_on' | 'menacing_off' | 'cut_in' | 'to_be_continued',
  ) {
    if (!isGm) return;
    await runBusy(
      `fx_${fxType}`,
      async () => {
        await api.gmTriggerFx(
          creds,
          fxType,
          fxType === 'cut_in'
            ? {
                stand_name: cutInStand.trim() || 'STAND POWER!',
                stand_cry: cutInCry.trim() || '',
              }
            : {},
        );
      },
      'Erro ao disparar JoJo FX.',
    );
  }

  async function handleExportBackup() {
    if (!isGm) return;
    await runBusy(
      'backup',
      async () => {
        const data = await api.exportRoomBackup(creds);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `stand-bizarre-${room.code.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setFeedback('Backup JSON exportado!');
      },
      'Erro ao exportar backup da campanha.',
    );
  }

  const stoppedTimeOwnerLabel = useMemo(() => {
    if (!stoppedTime) return '';
    if (stoppedTime.label) return stoppedTime.label;
    if (stoppedTime.kind === 'player') {
      const ch = allCharacters.find(
        (c) => c.id === stoppedTime.id || c.participant_id === stoppedTime.id,
      );
      if (ch) return ch.core_data.char_name || 'Personagem';
      const p = participants.find((x) => x.id === stoppedTime.id);
      return p?.nick || 'Personagem';
    }
    const tok = tokens.find((t) => t.id === stoppedTime.id);
    return tok?.label || 'Inimigo';
  }, [stoppedTime, allCharacters, participants, tokens]);

  return (
    <>
      <div className="space-y-3">
        {feedback && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-200">
            <span>{feedback}</span>
            <button type="button" onClick={() => setFeedback(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Banner de Tempo Parado (ZA WARUDO!) */}
        {stoppedTime && (
          <section className="space-y-2 rounded-2xl border-2 border-purple-400 bg-gradient-to-r from-purple-950/90 via-zinc-950 to-amber-950/80 p-3 shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Hourglass className="h-4 w-4 animate-spin text-amber-300" />
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-amber-300">
                    TEMPO PARADO! — {stoppedTimeOwnerLabel}
                  </p>
                  <p className="text-[11px] text-purple-200">
                    Ações restantes no tempo congelado:{' '}
                    <strong className="font-mono text-white">{stoppedTime.actions_left}</strong>
                  </p>
                </div>
              </div>
              {isGm && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleStepStoppedTime(-1)}
                    className="rounded-lg bg-amber-400 px-2 py-1 text-[10px] font-black text-zinc-950"
                  >
                    −1 Ação
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleStepStoppedTime(-stoppedTime.actions_left)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-bold text-zinc-300"
                  >
                    Encerrar
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {/* === 0. REQUISIÇÕES DE ROLAGEM DOS JOGADORES (Mestre customiza e roda na hora!) === */}
        {isGm && pendingRollRequests.length > 0 && (
          <section className="space-y-2 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-300">
                <Dices className="h-4 w-4 animate-pulse" />
                Requisições de Rolagem ({pendingRollRequests.length})
              </h3>
            </div>
            <div className="space-y-2">
              {pendingRollRequests.map((pr) => {
                const linkedChar =
                  allCharacters.find((c) => c.participant_id === pr.from_participant_id) ?? null;
                return (
                  <GmRollRequestCard
                    key={pr.id}
                    creds={creds}
                    prompt={pr}
                    linkedChar={linkedChar}
                    rulesConfig={rulesConfig}
                    comboState={room.combo_state}
                    onRefresh={onRefresh}
                    onError={onError}
                  />
                );
              })}
            </div>
          </section>
        )}

        {/* === 1. INICIATIVA & ORDEM DE TURNOS === */}
        <section className="space-y-3 rounded-2xl border border-red-500/35 bg-zinc-900/85 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-red-300">
              <Swords className="h-4 w-4" />
              Combate {hasActiveQueue ? `• Rodada ${combatState.round_number}` : ''}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {hasActiveQueue && isGm && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleResetQueue()}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-zinc-300 hover:border-amber-400 hover:text-amber-200 disabled:opacity-40"
                >
                  Limpar Fila
                </button>
              )}
              {canEndCombat && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => setEndCombatOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-400/60 bg-red-500/20 px-2.5 py-0.5 text-[10px] font-black text-red-200 hover:bg-red-500 hover:text-white disabled:opacity-40"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  Encerrar Combate
                </button>
              )}
              {busyKey && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />}
            </div>
          </div>

          {/* Controle de Ações dos Jogadores no Combate (Por Turno / Liberar Todos / Bloquear Todos) */}
          {isGm && (
            <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/75 p-2.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-zinc-400">
                  {combatLockMode === 'unlocked' ? (
                    <Unlock className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Lock className="h-3 w-3 text-amber-400" />
                  )}
                  Ações dos Jogadores:
                </span>
                <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-[10px]">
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
              {Object.keys(combatOverrides).length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-1 border-t border-zinc-800/80 pt-1.5 text-[10px] text-zinc-400">
                  <span>
                    Exceções manuais ativas: {Object.keys(combatOverrides).length} jogador(es)
                  </span>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runBusy(
                        'clr_ov',
                        async () => {
                          const updated = await api.gmUpdateRoomState(creds, {
                            settings: { ...room.settings, combat_override_by_pid: {} },
                          });
                          onRoomUpdated(updated);
                        },
                        'Erro ao limpar exceções.',
                      )
                    }
                    className="font-semibold text-amber-300 hover:underline"
                  >
                    Limpar exceções
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Confirmação rápida para Encerrar Combate na hora que o Mestre quiser */}
          {endCombatOpen && isGm && (
            <div className="space-y-2.5 rounded-xl border border-red-400/50 bg-zinc-950/95 p-3 text-xs">
              <p className="font-bold text-red-200">
                Encerrar combate agora e voltar ao Roleplay?
              </p>
              <div className="space-y-1.5 text-[11px] text-zinc-200">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(endCleanup.clear_turn_order)}
                    onChange={(e) =>
                      setEndCleanup((c) => ({ ...c, clear_turn_order: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Limpar fila de turnos e iniciativa
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(endCleanup.clear_light_wounds)}
                    onChange={(e) =>
                      setEndCleanup((c) => ({ ...c, clear_light_wounds: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Limpar ferimentos leves
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(endCleanup.clear_scene_conditions)}
                    onChange={(e) =>
                      setEndCleanup((c) => ({ ...c, clear_scene_conditions: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Remover condições da cena
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(endCleanup.clear_non_persistent_tags)}
                    onChange={(e) =>
                      setEndCleanup((c) => ({
                        ...c,
                        clear_non_persistent_tags: e.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Limpar tags narrativas não persistentes
                </label>
              </div>
              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setEndCombatOpen(false)}
                  className="rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleConfirmEndCombat()}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-500 px-3 py-1 text-[11px] font-black text-white hover:bg-red-400 disabled:opacity-40"
                >
                  Encerrar Agora
                </button>
              </div>
            </div>
          )}

          {/* FASE IDLE: Iniciar Iniciativa ou Fila Manual */}
          {combatState.phase === 'idle' && !hasActiveQueue && (
            <div className="space-y-2.5 text-xs">
              {isGm ? (
                <>
                  <p className="text-[11px] text-zinc-400">
                    Escolha quem rola a Iniciativa (6: PCs · 4–5: intercalado · 1–3: inimigos) ou
                    monte a fila manualmente sem rolar.
                  </p>
                  <select
                    value={selectedRollerPid}
                    onChange={(e) => setSelectedRollerPid(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                  >
                    <option value="">Representante dos jogadores (padrão: primeiro PC)</option>
                    {players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nick}
                      </option>
                    ))}
                  </select>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleStartInitiative()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-500 px-3 py-2 text-xs font-black text-white hover:bg-red-400 disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Iniciar Iniciativa
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleBuildManualOrder()}
                      className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200 hover:border-amber-400"
                    >
                      Fila Manual
                    </button>
                  </div>
                </>
              ) : (
                <p className="rounded-xl border border-zinc-800 bg-zinc-950/70 py-4 text-center text-xs text-zinc-400">
                  Aguardando o Mestre iniciar a Iniciativa do combate.
                </p>
              )}
            </div>
          )}

          {/* FASE INITIATIVE: Rolar Iniciativa */}
          {combatState.phase === 'initiative' && (
            <div className="space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/5 p-3 text-xs">
              <p className="font-bold text-amber-200">Fase de Iniciativa aberta!</p>
              {canRollInitiativeNow ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setInitStat('velocidade')}
                      className={`rounded-lg border py-1.5 text-[11px] font-bold ${
                        initStat === 'velocidade'
                          ? 'border-purple-400 bg-purple-500/20 text-purple-200'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      Velocidade (Stand)
                    </button>
                    <button
                      type="button"
                      onClick={() => setInitStat('mente')}
                      className={`rounded-lg border py-1.5 text-[11px] font-bold ${
                        initStat === 'mente'
                          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      Mente (Humano)
                    </button>
                  </div>

                  {isGm && (
                    <>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <select
                          value={initEnemyVel}
                          onChange={(e) => setInitEnemyVel(e.target.value)}
                          className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-100"
                        >
                          <option value="">Rank Vel. Inimigo (nenhum)</option>
                          {(['E', 'D', 'C', 'B', 'A'] as const).map((r) => (
                            <option key={r} value={r}>
                              Velocidade Inimigo: {r}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center justify-between rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1">
                          <span className="text-[10px] text-zinc-400">Mod:</span>
                          <div className="flex gap-1">
                            {[-2, -1, 0, 1, 2].map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setInitBonusMod(m)}
                                className={`rounded px-1 font-mono text-[10px] font-bold ${
                                  initBonusMod === m
                                    ? 'bg-amber-400 text-zinc-950'
                                    : 'text-zinc-400'
                                }`}
                              >
                                {m > 0 ? `+${m}` : m}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {enemyTokens.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          <span className="text-zinc-400">Inimigos na fila:</span>
                          {enemyTokens.map((tok) => {
                            const checked = initEnemyIds.includes(tok.id);
                            return (
                              <button
                                key={tok.id}
                                type="button"
                                onClick={() =>
                                  setInitEnemyIds((prev) =>
                                    prev.includes(tok.id)
                                      ? prev.filter((id) => id !== tok.id)
                                      : [...prev, tok.id],
                                  )
                                }
                                className={`rounded-full border px-2 py-0.5 font-semibold ${
                                  checked
                                    ? 'border-red-400 bg-red-500/20 text-red-200'
                                    : 'border-zinc-700 bg-zinc-950 text-zinc-400'
                                }`}
                              >
                                {tok.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleRollInitiative()}
                    className="w-full rounded-xl bg-amber-400 py-2 text-xs font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                  >
                    Rolar Iniciativa!
                  </button>
                </>
              ) : (
                <p className="text-[11px] text-zinc-300">
                  Aguardando o representante designado (ou o Mestre) rolar a Iniciativa...
                </p>
              )}
            </div>
          )}

          {/* FASE ACTIVE (ou Fila Manual): Ordem de Turnos + Economia + Controles Modo Deus */}
          {hasActiveQueue && (
            <div className="space-y-2.5 text-xs">
              {/* Vez atual + Economia */}
              {activeEntry && (
                <div className="space-y-2 rounded-xl border border-amber-400/50 bg-amber-500/10 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-amber-300">
                        {combatState.phase === 'active' ? 'Vez Atual' : 'Vez Atual (Fila Manual)'}
                      </span>
                      <p className="text-sm font-black text-white">{activeEntry.label}</p>
                    </div>
                    {(isGm || (isMyTurn && combatState.phase === 'active')) && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleAdvanceTurn()}
                        className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                      >
                        Encerrar Turno
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="rounded bg-zinc-950/80 px-2 py-0.5 font-mono text-zinc-200">
                      Movimento: {combatState.turn_actions.moved_zones}/{zoneLimit} Zona(s)
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-bold ${
                        combatState.turn_actions.main_action_used
                          ? 'bg-zinc-800 text-zinc-400'
                          : 'bg-emerald-500/20 text-emerald-200'
                      }`}
                    >
                      Ação Principal:{' '}
                      {combatState.turn_actions.main_action_used ? 'Usada' : 'Disponível'}
                    </span>
                    {combatV2?.secret_main_action_used && (isGm || isMyTurn) && (
                      <span className="rounded bg-sky-500/20 px-2 py-0.5 font-bold text-sky-200">
                        Ação Secreta usada
                      </span>
                    )}
                  </div>

                  {/* Controles rápidos de economia do Mestre */}
                  {isGm && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/20 pt-2 text-[10px]">
                      <div className="flex items-center gap-1">
                        <span className="text-zinc-400">Zonas grátis:</span>
                        {[1, 2, 3, 4].map((z) => (
                          <button
                            key={z}
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleSetZoneLimit(z)}
                            className={`rounded px-1.5 py-0.5 font-mono font-bold ${
                              zoneLimit === z
                                ? 'bg-amber-400 text-zinc-950'
                                : 'border border-zinc-700 bg-zinc-950 text-zinc-300'
                            }`}
                          >
                            {z}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runBusy(
                            'reset_act',
                            async () => {
                              await api.gmOverrideCombat(creds, 'reset_turn_actions');
                              await onRefresh();
                            },
                            'Erro ao resetar ações do turno.',
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-semibold text-zinc-200 hover:border-amber-400"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Liberar Ação/Mov.
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Combo ativo na sala */}
              {room.combo_state.active && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 text-[11px] text-purple-100">
                  <span className="inline-flex items-center gap-1.5 font-bold">
                    <Sparkles className="h-3.5 w-3.5 text-purple-300" />
                    Combo pronto por {room.combo_state.from_name}: +{room.combo_state.bonus_dice}d
                    {room.combo_state.bonus_damage_step > 0
                      ? ` e +${room.combo_state.bonus_damage_step} degrau`
                      : ''}
                  </span>
                  {isGm && (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runBusy(
                          'clr_combo',
                          async () => {
                            await api.gmUpdateRoomState(creds, {
                              combo_state: {
                                active: false,
                                tier: null,
                                from_name: null,
                                bonus_dice: 0,
                                bonus_damage_step: 0,
                              },
                            });
                            await onRefresh();
                          },
                          'Erro ao limpar combo.',
                        )
                      }
                      className="text-[10px] text-purple-300 hover:underline"
                    >
                      Limpar
                    </button>
                  )}
                </div>
              )}

              {/* Lista de Turnos */}
              <ol className="space-y-1.5">
                {combatState.turn_order.map((entry, idx) => {
                  const isCurrent = idx === combatState.active_turn_index;
                  const isOpen = entry.kind === 'open_player';
                  return (
                    <li
                      key={`${entry.slot_id}_${idx}`}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                        isCurrent
                          ? 'border-amber-400 bg-amber-500/15'
                          : isOpen
                            ? 'border-dashed border-sky-500/50 bg-sky-500/5'
                            : 'border-zinc-800 bg-zinc-950/75'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-mono text-[10px] font-bold text-zinc-500">
                          {idx + 1}.
                        </span>
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            entry.kind === 'enemy'
                              ? 'bg-red-500'
                              : isOpen
                                ? 'bg-sky-400'
                                : 'bg-emerald-400'
                          }`}
                        />
                        <span className="truncate font-semibold text-zinc-100">{entry.label}</span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {isOpen && canClaimOpen && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleClaimSlot(entry.slot_id)}
                            className="rounded-lg bg-sky-400 px-2 py-0.5 text-[10px] font-black text-zinc-950 hover:bg-sky-300"
                          >
                            Assumir
                          </button>
                        )}
                        {isGm && (
                          <>
                            {entry.kind === 'player' && entry.ref_id && (() => {
                              const pid = entry.ref_id;
                              const ov = combatOverrides[pid] ?? null;
                              const nextOv: PlayerCombatOverride | null =
                                ov === null ? 'allow' : ov === 'allow' ? 'block' : null;
                              return (
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSetPlayerCombatOverride(pid, nextOv)}
                                  className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${
                                    ov === 'allow'
                                      ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                                      : ov === 'block'
                                        ? 'border-red-400/60 bg-red-500/20 text-red-200'
                                        : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                                  }`}
                                  title="Alternar permissão manual deste jogador: Por Turno → Liberado → Bloqueado"
                                >
                                  {ov === 'allow' ? 'Livre' : ov === 'block' ? 'Bloq.' : 'Turno'}
                                </button>
                              );
                            })()}
                            {!isCurrent && (
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void runBusy(
                                    `jmp_${idx}`,
                                    async () => {
                                      await api.gmOverrideCombat(creds, 'set_active_index', {
                                        index: idx,
                                      });
                                      await onRefresh();
                                    },
                                    'Erro ao pular para turno.',
                                  )
                                }
                                className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 hover:border-amber-400"
                                title="Ativar esta vez agora"
                              >
                                Vez
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyKey !== null || idx === 0}
                              onClick={() => void handleReorder(idx, idx - 1)}
                              className="rounded border border-zinc-800 p-0.5 text-zinc-400 hover:text-white disabled:opacity-25"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={
                                busyKey !== null || idx === combatState.turn_order.length - 1
                              }
                              onClick={() => void handleReorder(idx, idx + 1)}
                              className="rounded border border-zinc-800 p-0.5 text-zinc-400 hover:text-white disabled:opacity-25"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleRemoveSlot(idx)}
                              className="rounded border border-zinc-800 p-0.5 text-zinc-500 hover:text-red-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>

              {/* Injetar turno extra (Modo Deus) */}
              {isGm && (
                <div className="flex items-center gap-1.5 border-t border-zinc-800 pt-2">
                  <select
                    value={extraSlotRef}
                    onChange={(e) => setExtraSlotRef(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100"
                  >
                    <option value="">+ Injetar Turno Extra (Chefe / Tempo Parado)...</option>
                    {players.map((p) => (
                      <option key={p.id} value={`player:${p.id}`}>
                        PC: {p.nick}
                      </option>
                    ))}
                    {enemyTokens.map((t) => (
                      <option key={t.id} value={`enemy:${t.id}`}>
                        Inimigo: {t.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!extraSlotRef || busyKey !== null}
                    onClick={() => void handleInsertExtraTurn()}
                    className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-400 hover:text-zinc-950 disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" />
                    Inserir
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* === 2. AÇÃO / ATAQUE DE INIMIGO / NPC (Mestre define 100% dos dados e da narrativa) === */}
        {isGm && (
          <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/85 p-3.5 text-xs">
            <button
              type="button"
              onClick={() => setAttackOpen((v) => !v)}
              className="flex w-full items-center justify-between text-left text-xs font-black uppercase tracking-wide text-red-300"
            >
              <span className="flex items-center gap-1.5">
                <Flame className="h-4 w-4" />
                Ação / Ataque de Inimigo / NPC
              </span>
              <span className="text-[10px] font-semibold text-zinc-400">
                {attackOpen ? 'Ocultar' : 'Abrir'}
              </span>
            </button>

            {attackOpen && (
              <div className="space-y-2.5 pt-1">
                <p className="text-[11px] text-zinc-400">
                  Você define tudo nos dados: role agora para narrar o desfecho ou mande os dados
                  fechados para o jogador apenas clicar em rolar.
                </p>

                {/* Quem age + Nome opcional da ação/golpe */}
                <div className="grid gap-1.5 sm:grid-cols-2">
                  <select
                    value={attackerTokenId}
                    onChange={(e) => setAttackerTokenId(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                  >
                    <option value="">Inimigo / NPC livre / Cena</option>
                    {enemyTokens.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {!attackerTokenId ? (
                    <input
                      type="text"
                      value={customAttackerName}
                      onChange={(e) => setCustomAttackerName(e.target.value)}
                      placeholder="Nome do inimigo / perigo (opcional)"
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                  ) : (
                    <input
                      type="text"
                      value={moveName}
                      onChange={(e) => setMoveName(e.target.value)}
                      placeholder="Ação / golpe (opcional — narre na call)"
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                    />
                  )}
                </div>

                {attackerMoves.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {attackerMoves.map((mv) => (
                      <button
                        key={mv.id}
                        type="button"
                        onClick={() => applyTemplateMove(mv)}
                        className="rounded-md border border-red-500/35 bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-200 hover:bg-red-500/20"
                      >
                        {mv.name} ({mv.rank})
                      </button>
                    ))}
                  </div>
                )}

                {/* Alvos (1 = Único, 2+ = AoE) */}
                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-zinc-400">
                    Jogador(es) Alvo ({targetPids.length} selecionado
                    {targetPids.length === 1 ? '' : 's'}
                    {targetPids.length > 1 ? ' — AoE!' : ''})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {players.map((p) => {
                      const active = targetPids.includes(p.id);
                      const ch = allCharacters.find((c) => c.participant_id === p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            setTargetPids((prev) =>
                              prev.includes(p.id)
                                ? prev.filter((id) => id !== p.id)
                                : [...prev, p.id],
                            )
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                            active
                              ? 'border-red-400 bg-red-500 text-white'
                              : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-red-400'
                          }`}
                        >
                          {ch?.core_data.char_name || p.nick}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Controle de Dados 100% do Mestre (Manual ou Template da ficha do alvo) */}
                <div className="space-y-2 rounded-xl border border-amber-500/30 bg-zinc-950/85 p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label="Base de dados da defesa/rolagem"
                      value={defStatKey}
                      onChange={(e) => setDefStatKey(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-semibold text-zinc-100 outline-none focus:border-amber-400"
                    >
                      {DEF_STAT_OPTIONS.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.key === 'manual'
                            ? `Manual (${defManualBase}d)`
                            : singleTargetChar
                              ? resolveCharStatDice(singleTargetChar, opt.key, defManualBase).label
                              : opt.label}
                        </option>
                      ))}
                    </select>

                    {defStatKey === 'manual' && (
                      <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5">
                        <span className="text-[10px] text-zinc-400">Dados:</span>
                        <button
                          type="button"
                          onClick={() => setDefManualBase((n) => Math.max(0, n - 1))}
                          className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                        >
                          −
                        </button>
                        <span className="font-mono font-bold text-amber-300">{defManualBase}d</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDefManualBase((n) => Math.min(rulesConfig.max_dice, n + 1))
                          }
                          className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Modo: Normal / Vantagem / Desvantagem / 2d6 menor + Extra */}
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
                          onClick={() => setDefRollMode(m)}
                          className={`rounded px-2 py-0.5 text-[10px] font-bold transition ${
                            defRollMode === m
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

                    {(defRollMode === 'advantage' || defRollMode === 'disadvantage') && (
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => setDefModeAmount(n)}
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              defModeAmount === n
                                ? defRollMode === 'advantage'
                                  ? 'bg-emerald-500 text-zinc-950'
                                  : 'bg-red-500 text-zinc-950'
                                : 'border border-zinc-700 bg-zinc-900 text-zinc-300'
                            }`}
                          >
                            {defRollMode === 'advantage' ? `+${n}d` : `−${n}d`}
                          </button>
                        ))}
                      </div>
                    )}

                    {defRollMode !== 'force_lowest' && (
                      <div className="ml-auto inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5">
                        <span className="text-[9px] text-zinc-400">Extra:</span>
                        <button
                          type="button"
                          onClick={() => setDefExtraMod((v) => Math.max(-6, v - 1))}
                          className="px-0.5 font-bold text-zinc-300 hover:text-amber-300"
                        >
                          −
                        </button>
                        <span className="font-mono text-[10px] font-bold text-zinc-100">
                          {defExtraMod > 0 ? `+${defExtraMod}d` : `${defExtraMod}d`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDefExtraMod((v) => Math.min(6, v + 1))}
                          className="px-0.5 font-bold text-zinc-300 hover:text-amber-300"
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Parâmetro Narrativo + Cego + Pool Preview */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    {(
                      [
                        ['narrative', 'Narrativo / Livre'],
                        ['esquivar', 'Esquivar'],
                        ['bloquear', 'Bloquear'],
                        ['contra_atacar', 'Contra-atacar'],
                        ['blocked', 'Sem Reação'],
                      ] as const
                    ).map(([key, lbl]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setGmReactionChoice(key)}
                        className={`rounded-lg border px-2 py-0.5 font-bold ${
                          gmReactionChoice === key
                            ? key === 'blocked'
                              ? 'border-red-400 bg-red-500 text-white'
                              : 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {key === 'blocked' && <ShieldOff className="mr-1 inline h-2.5 w-2.5" />}
                        {lbl}
                      </button>
                    ))}

                    <label className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-200">
                      <input
                        type="checkbox"
                        checked={defIsSecret}
                        onChange={(e) => setDefIsSecret(e.target.checked)}
                        className="h-2.5 w-2.5 accent-sky-400"
                      />
                      <EyeOff className="h-2.5 w-2.5" />
                      Só GM / Cego
                    </label>
                  </div>
                </div>

                {/* Referência opcional: Rank + Dano + Efeito Narrativo */}
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <label className="flex items-center justify-between rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1">
                    <span className="text-zinc-400">Rank (ref.):</span>
                    <select
                      value={attackRank}
                      onChange={(e) => setAttackRank(e.target.value as RankValue)}
                      className="bg-transparent font-mono font-bold text-amber-300 outline-none"
                    >
                      {ALL_RANKS.map((r) => (
                        <option key={r} value={r} className="bg-zinc-950">
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                  <select
                    value={attackDamage}
                    onChange={(e) =>
                      setAttackDamage(e.target.value as WoundSeverity | 'tactical')
                    }
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 font-semibold text-zinc-100"
                  >
                    <option value="light">Dano: Leve</option>
                    <option value="moderate">Dano: Moderado</option>
                    <option value="severe">Dano: Grave</option>
                    <option value="tactical">Narrativo / Tático</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <input
                    type="text"
                    value={attackEffect}
                    onChange={(e) => setAttackEffect(e.target.value)}
                    placeholder="Efeito narrativo opcional (ex.: Empurra, Inverte sentidos...)"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                  {attackEffect.trim() && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] text-purple-200">
                      <input
                        type="checkbox"
                        checked={applyEffectAsTag}
                        onChange={(e) => setApplyEffectAsTag(e.target.checked)}
                        className="h-3 w-3 accent-purple-400"
                      />
                      Criar Tag Narrativa automaticamente nos alvos
                    </label>
                  )}
                </div>

                {/* 3 Ações Diretas: Rolar Agora (Mestre) | Mandar PC Rolar (Fechado) | Física Real */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {gmReactionChoice !== 'blocked' && (
                    <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-[11px] font-black text-amber-300">
                      {defStatKey !== 'manual' && targetPids.length > 1
                        ? `${defStatKey} (por PC)`
                        : defPreviewInfo.pool.isLowestMode
                          ? `${defPreviewInfo.pool.diceToRoll}d6 menor`
                          : `${defPreviewInfo.pool.diceToRoll}d6`}
                    </span>
                  )}

                  {gmReactionChoice !== 'blocked' && (
                    <button
                      type="button"
                      disabled={targetPids.length === 0 || busyKey !== null}
                      onClick={() => void handleDispatchAttack('gm_roll_now')}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-amber-400 px-3 py-2 text-[11px] font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                      title="Você (Mestre) roda agora os dados para narrar se o inimigo acertou ou se o jogador reagiu"
                    >
                      <Dices className="h-3.5 w-3.5" />
                      Rolar Agora ({targetPids.length})
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={targetPids.length === 0 || busyKey !== null}
                    onClick={() => void handleDispatchAttack('send_to_player')}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-red-500 px-3 py-2 text-[11px] font-black text-white hover:bg-red-400 disabled:opacity-40"
                    title="Envia estes dados fechados para o jogador apenas clicar em Rolar (sem poder alterar nada)"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {gmReactionChoice === 'blocked'
                      ? `Avisar Sem Reação (${targetPids.length})`
                      : `Mandar PC Rolar (${targetPids.length})`}
                  </button>

                  <button
                    type="button"
                    disabled={targetPids.length === 0 || busyKey !== null}
                    onClick={() => void handleDispatchAttack('direct_physics')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-orange-500/50 bg-orange-500/15 px-2.5 py-2 text-[11px] font-bold text-orange-200 hover:bg-orange-500/25 disabled:opacity-40"
                    title="Aplica ferimento direto sem rolagem (com Undo)"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    Física Real
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* === 3. MODO DEUS: TEMPO PARADO, CONDIÇÕES, JOJO FX & BACKUP JSON (Só Mestre) === */}
        {isGm && (
          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5 text-xs">
            <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-300">
              <Crown className="h-4 w-4" />
              Modo Deus & Ferramentas da Sessão
            </h3>

            {/* Tempo Parado */}
            {!stoppedTime && (
              <div className="space-y-1.5 rounded-xl border border-purple-500/30 bg-purple-500/5 p-2.5 text-[11px]">
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase text-purple-300">
                  <Hourglass className="h-3 w-3" />
                  Tempo Parado (ZA WARUDO)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={tsTargetRef}
                    onChange={(e) => setTsTargetRef(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100"
                  >
                    <option value="">Quem parou o tempo?</option>
                    {allCharacters.map((c) => (
                      <option key={c.id} value={`player:${c.id}`}>
                        PC: {c.core_data.char_name || 'Personagem'}
                      </option>
                    ))}
                    {enemyTokens.map((t) => (
                      <option key={t.id} value={`token:${t.id}`}>
                        Inimigo: {t.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={tsActions}
                    onChange={(e) => setTsActions(Math.max(1, Number(e.target.value) || 1))}
                    className="w-12 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-zinc-100"
                    title="Ações no tempo parado"
                  />
                  <button
                    type="button"
                    disabled={!tsTargetRef || busyKey !== null}
                    onClick={() => void handleStartStoppedTime()}
                    className="rounded-lg bg-purple-500 px-2.5 py-1 text-[10px] font-bold text-white disabled:opacity-40"
                  >
                    Parar Tempo
                  </button>
                </div>
              </div>
            )}

            {/* Condições & Relógios (Reaproveitando ClocksConditionsTab!) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
                Condições ({conditions.length}) · Relógios ({customClocks.length})
              </span>
              <button
                type="button"
                onClick={() => setClocksModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20"
              >
                <Clock className="h-3 w-3" />
                Gerenciar
              </button>
            </div>

            {/* JoJo FX */}
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-purple-300">
                  <Tv className="h-3 w-3" />
                  JoJo FX ao Vivo
                </span>
                <button
                  type="button"
                  onClick={() => setFxOpen((v) => !v)}
                  className="text-[10px] font-semibold text-amber-300 hover:underline"
                >
                  {fxOpen ? 'Fechar Cut-In' : 'Cut-In'}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleTriggerFx('menacing_on')}
                  className="rounded-lg border border-purple-500/40 bg-purple-500/15 py-1 text-[10px] font-bold text-purple-200 hover:bg-purple-500/25"
                >
                  ゴゴ ON
                </button>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleTriggerFx('menacing_off')}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 py-1 text-[10px] font-semibold text-zinc-300"
                >
                  ゴゴ OFF
                </button>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleTriggerFx('to_be_continued')}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/25"
                >
                  To Be Cont.
                </button>
              </div>

              {fxOpen && (
                <div className="space-y-1.5 border-t border-zinc-800 pt-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={cutInStand}
                      onChange={(e) => setCutInStand(e.target.value)}
                      placeholder="Nome do Stand"
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                    />
                    <input
                      type="text"
                      value={cutInCry}
                      onChange={(e) => setCutInCry(e.target.value)}
                      placeholder="Grito (ORA ORA!)"
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleTriggerFx('cut_in')}
                    className="w-full rounded-lg bg-purple-500 py-1 text-[11px] font-black text-white hover:bg-purple-400"
                  >
                    Disparar Stand Cut-In!
                  </button>
                </div>
              )}
            </div>

            {/* Backup JSON da Sala */}
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void handleExportBackup()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 py-2 text-xs font-bold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar Backup Completo (.json)
            </button>
          </section>
        )}
      </div>

      {/* Modal: Condições & Relógios (reaproveitando ClocksConditionsTab sem duplicação!) */}
      {clocksModalOpen && isGm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
          onClick={() => setClocksModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="flex items-center gap-2 text-sm font-black text-zinc-50">
                <Clock className="h-4 w-4 text-amber-400" />
                Relógios & Condições (Com Relógio de Piora)
              </h3>
              <button
                type="button"
                onClick={() => setClocksModalOpen(false)}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ClocksConditionsTab
              creds={creds}
              roomId={room.id}
              scenes={scenes}
              tokens={tokens}
              characters={allCharacters}
              customClocks={customClocks}
              conditions={conditions}
              onRefresh={onRefresh}
            />
          </div>
        </div>
      )}
    </>
  );
}
