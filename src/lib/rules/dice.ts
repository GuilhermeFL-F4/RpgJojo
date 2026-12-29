import type {
  Condition,
  HumanStats,
  RankValue,
  RollLogTier,
  RollableRank,
  RollTier,
  RoomRulesConfig,
} from '../../types';

export const RANK_TO_DICE: Record<RollableRank, number> = {
  E: 1,
  D: 2,
  C: 3,
  B: 4,
  A: 5,
};

export const ROLLABLE_RANKS: readonly RollableRank[] = ['E', 'D', 'C', 'B', 'A'];
export const ALL_RANKS: readonly RankValue[] = ['E', 'D', 'C', 'B', 'A', 'Ø', '∞', '?'];

export const MAX_DICE_POOL = 6;
export const HUMAN_STATS_REQUIRED_SUM = 6;
export const HUMAN_STAT_MIN = 0;
export const HUMAN_STAT_MAX = 4;

export interface RankComparisonResult {
  comparable: boolean;
  diff: number;
  modifier: number;
  reason: string;
}

export interface PoolCalculation {
  rawTotal: number;
  isLowestMode: boolean;
  diceToRoll: number;
  effectiveDiceCount: number;
  cappedAtSix: boolean;
}

export interface EvaluatedDice {
  diceValues: number[];
  isLowestMode: boolean;
  resultValue: number;
  sixesCount: number;
  tier: RollTier;
}

export interface RollPoolOptions {
  baseDice: number;
  modifiers?: number[];
  rules?: Partial<RoomRulesConfig> | null;
}

export interface LocalRollResult extends EvaluatedDice {
  pool: PoolCalculation;
}

export interface TierMeta {
  label: string;
  shortLabel: string;
  description: string;
  tone: 'danger' | 'warning' | 'success' | 'crit' | 'muted';
}

export function isRollableRank(rank: string): rank is RollableRank {
  return rank === 'E' || rank === 'D' || rank === 'C' || rank === 'B' || rank === 'A';
}

export function rankToDice(rank: RankValue | string | null | undefined): number | null {
  if (!rank) return null;
  const normalized = rank.trim().toUpperCase();
  if (isRollableRank(normalized)) {
    return RANK_TO_DICE[normalized];
  }
  return null;
}

/**
 * Comparação oficial Stand Bizarre RPG v1.1 (espelha combat_roll_initiative no SQL),
 * respeitando penalidades/bônus customizados em rooms.rules_config quando informados.
 */
export function compareRanks(
  actorRank: RankValue | number,
  opponentRank: RankValue | number,
  rules?: Partial<RoomRulesConfig> | null,
): RankComparisonResult {
  const actorNum = typeof actorRank === 'number' ? actorRank : rankToDice(actorRank);
  const opponentNum = typeof opponentRank === 'number' ? opponentRank : rankToDice(opponentRank);

  if (actorNum === null || opponentNum === null) {
    return {
      comparable: false,
      diff: 0,
      modifier: 0,
      reason: 'Rank especial (Ø, ∞ ou ?) — ajuste definido pelo Mestre.',
    };
  }

  const diff = actorNum - opponentNum;
  const diff1Pen = rules?.initiative_diff_1_pen ?? -1;
  const diff2Pen = rules?.initiative_diff_2_pen ?? -2;
  const adv2Bonus = rules?.initiative_adv_2_bonus ?? 1;

  if (diff >= 2) {
    return {
      comparable: true,
      diff,
      modifier: adv2Bonus,
      reason: `Vantagem clara (+${diff} ranks): ${adv2Bonus > 0 ? `+${adv2Bonus}d` : '0d'}`,
    };
  }
  if (diff >= 0) {
    return {
      comparable: true,
      diff,
      modifier: 0,
      reason: diff === 0 ? 'Ranks equivalentes: 0d' : 'Leve vantagem (+1 rank): 0d',
    };
  }
  if (diff === -1) {
    return {
      comparable: true,
      diff,
      modifier: diff1Pen,
      reason: `Inimigo 1 rank acima: ${diff1Pen}d`,
    };
  }

  return {
    comparable: true,
    diff,
    modifier: diff2Pen,
    reason: `Inimigo ${Math.abs(diff)} ranks acima: ${diff2Pen}d`,
  };
}

/**
 * Soma todos os modificadores antes de aplicar teto (max_dice) e piso 0d (min_lowest_dice menor).
 */
export function resolvePoolSize(
  baseDice: number,
  modifiers: number[] = [],
  rules?: Partial<RoomRulesConfig> | null,
): PoolCalculation {
  const maxDice = Math.min(10, Math.max(1, rules?.max_dice ?? MAX_DICE_POOL));
  const minLowestDice = Math.min(4, Math.max(1, rules?.min_lowest_dice ?? 2));
  const modSum = modifiers.reduce((acc, value) => acc + value, 0);
  const rawTotal = baseDice + modSum;

  if (rawTotal <= 0) {
    return {
      rawTotal,
      isLowestMode: true,
      diceToRoll: minLowestDice,
      effectiveDiceCount: 0,
      cappedAtSix: false,
    };
  }

  const cappedAtSix = rawTotal > maxDice;
  const clamped = Math.min(rawTotal, maxDice);

  return {
    rawTotal,
    isLowestMode: false,
    diceToRoll: clamped,
    effectiveDiceCount: clamped,
    cappedAtSix,
  };
}

export function evaluateDice(
  diceValues: number[],
  isLowestMode: boolean,
  rules?: Partial<RoomRulesConfig> | null,
): EvaluatedDice {
  if (diceValues.length === 0) {
    throw new Error('EMPTY_DICE_ARRAY');
  }

  const failMax = rules?.fail_max ?? 3;
  const partialMax = Math.max(failMax + 1, rules?.partial_max ?? 5);
  const critSixes = rules?.crit_sixes_required ?? 2;

  const sixesCount = diceValues.filter((d) => d === 6).length;
  const resultValue = isLowestMode ? Math.min(...diceValues) : Math.max(...diceValues);

  let tier: RollTier;
  if (resultValue <= failMax) {
    tier = 'fail';
  } else if (resultValue <= partialMax) {
    tier = 'partial';
  } else if (!isLowestMode && sixesCount >= critSixes) {
    tier = 'crit';
  } else {
    tier = 'clean';
  }

  return {
    diceValues: [...diceValues],
    isLowestMode,
    resultValue,
    sixesCount,
    tier,
  };
}

/**
 * Rolagem local pura (para testes unitários e simulações).
 * Em sessão real, o resultado oficial sempre vem da RPC submit_roll no Supabase.
 */
export function rollPool(options: RollPoolOptions, rng: () => number = Math.random): LocalRollResult {
  const pool = resolvePoolSize(options.baseDice, options.modifiers ?? [], options.rules);
  const diceValues: number[] = [];

  for (let i = 0; i < pool.diceToRoll; i += 1) {
    const face = Math.floor(rng() * 6) + 1;
    diceValues.push(Math.min(6, Math.max(1, face)));
  }

  return {
    ...evaluateDice(diceValues, pool.isLowestMode, options.rules),
    pool,
  };
}

export function applyKakugoUpgrade(tier: RollTier): {
  canUpgrade: boolean;
  nextTier: RollTier;
} {
  if (tier === 'fail') {
    return { canUpgrade: true, nextTier: 'partial' };
  }
  if (tier === 'partial') {
    return { canUpgrade: true, nextTier: 'clean' };
  }
  return { canUpgrade: false, nextTier: tier };
}

export function sumConditionDiceMod(
  conditions: Condition[],
  target: { tokenId?: string | null; charId?: string | null },
): number {
  return conditions.reduce((total, cond) => {
    const matchesToken = target.tokenId != null && cond.target_token_id === target.tokenId;
    const matchesChar = target.charId != null && cond.target_char_id === target.charId;
    if (!matchesToken && !matchesChar) return total;
    return total + cond.dice_mod;
  }, 0);
}

export function validateHumanStats(
  humanStats: HumanStats,
  rules?: Partial<RoomRulesConfig> | null,
): {
  valid: boolean;
  sum: number;
  error?: string;
} {
  const min = rules?.human_stats_min ?? HUMAN_STAT_MIN;
  const max = rules?.human_stats_max ?? HUMAN_STAT_MAX;
  const requiredSum = rules?.human_stats_sum ?? HUMAN_STATS_REQUIRED_SUM;

  const values = [humanStats.fisico, humanStats.mente, humanStats.presenca];
  const allInt = values.every((v) => Number.isInteger(v));
  if (!allInt) {
    return { valid: false, sum: 0, error: 'Atributos humanos devem ser números inteiros.' };
  }

  const outOfRange = values.some((v) => v < min || v > max);
  const sum = values[0] + values[1] + values[2];

  if (outOfRange) {
    return {
      valid: false,
      sum,
      error: `Cada atributo humano deve ficar entre ${min} e ${max}.`,
    };
  }
  if (sum !== requiredSum) {
    return {
      valid: false,
      sum,
      error: `A soma de Físico, Mente e Presença precisa ser exatamente ${requiredSum} (atual: ${sum}).`,
    };
  }

  return { valid: true, sum };
}

export function getTierMeta(
  tier: RollLogTier,
  rules?: Partial<RoomRulesConfig> | null,
): TierMeta {
  const failMax = rules?.fail_max ?? 3;
  const partialMax = Math.max(failMax + 1, rules?.partial_max ?? 5);
  const critSixes = rules?.crit_sixes_required ?? 2;
  const partialStart = failMax + 1;

  const failShort = failMax <= 1 ? '1' : `1–${failMax}`;
  const partialShort = partialStart === partialMax ? `${partialStart}` : `${partialStart}–${partialMax}`;
  const critShort = critSixes === 2 ? '6,6+' : `${critSixes}×6+`;

  switch (tier) {
    case 'fail':
      return {
        label: 'Falha',
        shortLabel: failShort,
        description: 'Algo dá errado ou a cena complica.',
        tone: 'danger',
      };
    case 'partial':
      return {
        label: 'Deu certo, mas...',
        shortLabel: partialShort,
        description: 'Sucesso parcial com custo, risco ou abertura.',
        tone: 'warning',
      };
    case 'clean':
      return {
        label: 'Sucesso Limpo',
        shortLabel: '6',
        description: 'Sai exatamente como planejado.',
        tone: 'success',
      };
    case 'crit':
      return {
        label: 'Crítico — Momento Araki!',
        shortLabel: critShort,
        description: 'Impacto máximo e vantagem narrativa imediata.',
        tone: 'crit',
      };
    case 'secret':
      return {
        label: 'Rolagem Secreta',
        shortLabel: '?',
        description: 'Enviada apenas para o Mestre.',
        tone: 'muted',
      };
    case 'blind':
      return {
        label: 'Rolagem Cega',
        shortLabel: '??',
        description: 'Resultado visível apenas para o Mestre.',
        tone: 'muted',
      };
  }
}