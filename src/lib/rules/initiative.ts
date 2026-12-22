import type {
  Character,
  CombatState,
  InitiativeMode,
  InitiativeStat,
  ParticipantRole,
  RollTier,
  TurnActions,
  TurnOrderEntry,
} from '../../types';
import { rankToDice } from './dice';

export interface InitiativeActorRef {
  id: string;
  label: string;
}

export interface BuildTurnOrderParams {
  tier: RollTier;
  rollerParticipantId: string;
  players: InitiativeActorRef[];
  enemies: InitiativeActorRef[];
  initiativeMode?: InitiativeMode;
}

export interface MovementEconomyCheck {
  projectedZones: number;
  consumesMainAction: boolean;
  exceedsRunBudget: boolean;
  warning?: string;
}

export function getInitiativeBaseDice(character: Character, stat: InitiativeStat): number {
  if (stat === 'velocidade') {
    return rankToDice(character.core_data.stats.velocidade) ?? 3;
  }
  return character.core_data.human_stats.mente;
}

/**
 * Monta a ordem de turnos do Modo B espelhando exatamente combat_roll_initiative():
 * - Modo 'standard': 6/Crít = jogadores primeiro; 4–5 = intercalado; 1–3 = inimigos primeiro.
 * - Modo 'always_interleaved': 4–6/Crít = representante -> inimigo -> aberto...; 1–3 = inimigo -> aberto...
 */
export function buildTurnOrder(params: BuildTurnOrderParams): TurnOrderEntry[] {
  const { tier, rollerParticipantId, players, enemies, initiativeMode = 'standard' } = params;

  const sortedPlayers = [...players].sort((a, b) => {
    if (a.id === rollerParticipantId) return -1;
    if (b.id === rollerParticipantId) return 1;
    return 0;
  });

  const playerEntries: TurnOrderEntry[] = sortedPlayers.map((p) => ({
    slot_id: `p_${p.id}`,
    kind: 'player',
    ref_id: p.id,
    label: p.label,
  }));

  const enemyEntries: TurnOrderEntry[] = enemies.map((e) => ({
    slot_id: `e_${e.id}`,
    kind: 'enemy',
    ref_id: e.id,
    label: e.label,
  }));

  if (initiativeMode === 'always_interleaved') {
    const order: TurnOrderEntry[] = [];
    if (tier === 'partial' || tier === 'clean' || tier === 'crit') {
      if (playerEntries.length > 0) {
        order.push(playerEntries[0]);
      }

      const remainingPlayersCount = Math.max(0, playerEntries.length - 1);
      const maxLen = Math.max(enemyEntries.length, remainingPlayersCount);

      for (let i = 0; i < maxLen; i += 1) {
        if (i < enemyEntries.length) {
          order.push(enemyEntries[i]);
        }
        if (i < remainingPlayersCount) {
          order.push({
            slot_id: `open_${i + 1}`,
            kind: 'open_player',
            ref_id: null,
            label: 'Escolher Jogador',
          });
        }
      }

      return order;
    }

    // fail (1–3) em modo sempre intercalado
    const maxLen = Math.max(enemyEntries.length, playerEntries.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (i < enemyEntries.length) {
        order.push(enemyEntries[i]);
      }
      if (i < playerEntries.length) {
        order.push({
          slot_id: `open_${i + 1}`,
          kind: 'open_player',
          ref_id: null,
          label: 'Escolher Jogador',
        });
      }
    }
    return order;
  }

  if (tier === 'clean' || tier === 'crit') {
    return [...playerEntries, ...enemyEntries];
  }

  if (tier === 'partial') {
    const order: TurnOrderEntry[] = [];
    if (playerEntries.length > 0) {
      order.push(playerEntries[0]);
    }

    const remainingPlayersCount = Math.max(0, playerEntries.length - 1);
    const maxLen = Math.max(enemyEntries.length, remainingPlayersCount);

    for (let i = 0; i < maxLen; i += 1) {
      if (i < enemyEntries.length) {
        order.push(enemyEntries[i]);
      }
      if (i < remainingPlayersCount) {
        order.push({
          slot_id: `open_${i + 1}`,
          kind: 'open_player',
          ref_id: null,
          label: 'Escolher Jogador',
        });
      }
    }

    return order;
  }

  // 1–3 (fail)
  return [...enemyEntries, ...playerEntries];
}

export function claimOpenSlot(
  turnOrder: TurnOrderEntry[],
  slotId: string,
  participantId: string,
  label: string,
): { ok: boolean; turnOrder: TurnOrderEntry[]; error?: string } {
  const alreadyPresent = turnOrder.some(
    (entry) => entry.kind === 'player' && entry.ref_id === participantId,
  );
  if (alreadyPresent) {
    return { ok: false, turnOrder, error: 'Você já possui um turno nesta rodada.' };
  }

  let claimed = false;
  const updated = turnOrder.map((entry) => {
    if (entry.slot_id === slotId && entry.kind === 'open_player') {
      claimed = true;
      return {
        slot_id: slotId,
        kind: 'player' as const,
        ref_id: participantId,
        label,
      };
    }
    return entry;
  });

  if (!claimed) {
    return { ok: false, turnOrder, error: 'Essa vaga já foi preenchida.' };
  }

  return { ok: true, turnOrder: updated };
}

export function getActiveTurnEntry(combat: CombatState): TurnOrderEntry | null {
  if (combat.phase !== 'active' || combat.turn_order.length === 0) {
    return null;
  }
  return combat.turn_order[combat.active_turn_index] ?? null;
}

export function isParticipantsTurn(combat: CombatState, participantId: string): boolean {
  const active = getActiveTurnEntry(combat);
  return active !== null && active.kind === 'player' && active.ref_id === participantId;
}

export function hasOpenSlotsForPlayer(combat: CombatState, participantId: string): boolean {
  if (combat.phase !== 'active') return false;
  const hasTurn = combat.turn_order.some(
    (e) => e.kind === 'player' && e.ref_id === participantId,
  );
  if (hasTurn) return false;
  return combat.turn_order.some((e) => e.kind === 'open_player');
}

export function getNextTurnState(combat: CombatState): {
  nextIndex: number;
  nextRound: number;
  wrappedRound: boolean;
} {
  if (combat.turn_order.length === 0) {
    return { nextIndex: 0, nextRound: combat.round_number, wrappedRound: false };
  }

  const nextIndex = combat.active_turn_index + 1;
  if (nextIndex >= combat.turn_order.length) {
    return {
      nextIndex: 0,
      nextRound: combat.round_number + 1,
      wrappedRound: true,
    };
  }

  return {
    nextIndex,
    nextRound: combat.round_number,
    wrappedRound: false,
  };
}

/**
 * Overrides "Modo Deus" do Mestre: reordenar turnos ou injetar turno extra (ex.: Tempo Parado / Chefe).
 */
export function reorderTurnOrder(
  turnOrder: TurnOrderEntry[],
  fromIndex: number,
  toIndex: number,
): TurnOrderEntry[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= turnOrder.length ||
    toIndex >= turnOrder.length ||
    fromIndex === toIndex
  ) {
    return [...turnOrder];
  }

  const copy = [...turnOrder];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

export function insertExtraTurnSlot(
  turnOrder: TurnOrderEntry[],
  afterIndex: number,
  target: Omit<TurnOrderEntry, 'slot_id' | 'is_extra'>,
): TurnOrderEntry[] {
  const copy = [...turnOrder];
  const insertAt = Math.min(copy.length, Math.max(0, afterIndex + 1));
  copy.splice(insertAt, 0, {
    ...target,
    slot_id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    is_extra: true,
  });
  return copy;
}

export function canInsertExtraTurn(role: ParticipantRole): boolean {
  return role === 'gm';
}

export function checkMovementEconomy(
  turnActions: TurnActions,
  zonesToMove: number,
): MovementEconomyCheck {
  const projectedZones = turnActions.moved_zones + Math.max(0, zonesToMove);
  const consumesMainAction = projectedZones >= 2 && !turnActions.main_action_used;
  const exceedsRunBudget = projectedZones >= 2 && turnActions.main_action_used;

  if (exceedsRunBudget) {
    return {
      projectedZones,
      consumesMainAction: false,
      exceedsRunBudget: true,
      warning: 'Você já gastou sua Ação Principal — mover 2+ Zonas exige override do Mestre ou Kakugo.',
    };
  }
  if (consumesMainAction) {
    return {
      projectedZones,
      consumesMainAction: true,
      exceedsRunBudget: false,
      warning: 'Mover 2 Zonas consome sua Ação Principal deste turno!',
    };
  }

  return {
    projectedZones,
    consumesMainAction: false,
    exceedsRunBudget: false,
  };
}