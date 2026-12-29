import type {
  BaseDamageTable,
  HealthLabel,
  RankValue,
  ReactionType,
  RollTier,
  WoundSeverity,
  WoundsSchema,
  WoundsState,
} from '../../types';

export type EffectiveSeverity = WoundSeverity | 'none';

export const WOUND_PRESETS: Record<'standard' | 'minion' | 'boss', WoundsSchema> = {
  standard: { light: 2, moderate: 1, severe: 1 },
  minion: { light: 1, moderate: 1, severe: 0 },
  boss: { light: 2, moderate: 2, severe: 2 },
};

const SEVERITY_ORDER: readonly EffectiveSeverity[] = ['none', 'light', 'moderate', 'severe'];

export interface WoundApplicationResult {
  wounds: WoundsState;
  escalated: boolean;
  wentOut: boolean;
  triggeredLastBreathHint: boolean;
}

export interface ReactionOutcome {
  reactionType: ReactionType;
  rollTier: RollTier;
  incomingSeverity: EffectiveSeverity;
  resultingSeverity: EffectiveSeverity;
  stepsReduced: number;
  durabilityBonusApplied: boolean;
  counterWindow: boolean;
  summaryPt: string;
}

export function createWoundsFromSchema(schema: WoundsSchema = WOUND_PRESETS.standard): WoundsState {
  return {
    light: Array.from({ length: Math.max(0, schema.light) }, () => false),
    moderate: Array.from({ length: Math.max(0, schema.moderate) }, () => false),
    severe: Array.from({ length: Math.max(0, schema.severe) }, () => false),
    out: false,
  };
}

function cloneWounds(wounds: WoundsState): WoundsState {
  return {
    light: [...wounds.light],
    moderate: [...wounds.moderate],
    severe: [...wounds.severe],
    out: wounds.out,
    ...(wounds.notes !== undefined ? { notes: wounds.notes } : {}),
  };
}

export function getHealthLabel(wounds: WoundsState): HealthLabel {
  if (wounds.out) return 'out';
  if (wounds.severe.some(Boolean)) return 'severe';
  if (wounds.moderate.some(Boolean)) return 'moderate';
  if (wounds.light.some(Boolean)) return 'light';
  return 'healthy';
}

export function getHealthLabelPt(label: HealthLabel): string {
  switch (label) {
    case 'healthy':
      return 'Ileso';
    case 'light':
      return 'Leve';
    case 'moderate':
      return 'Moderado';
    case 'severe':
      return 'Grave';
    case 'out':
      return 'Fora de Combate';
  }
}

/**
 * Penalidade de ferimento no rolador (regra oficial v1.1):
 * Leve = 0d · Moderado = -1d · Grave = -2d (prevalece o pior nível ativo).
 */
export function getWoundPenalty(wounds: WoundsState): number {
  if (wounds.severe.some(Boolean)) return -2;
  if (wounds.moderate.some(Boolean)) return -1;
  return 0;
}

/**
 * Espelha exatamente public._escalate_wounds() do PostgreSQL:
 * - Overflow de Leve -> limpa Leves e sobe para Moderado.
 * - Overflow de Moderado -> limpa Moderados e sobe para Grave (ou cai se não houver caixa Grave).
 * - Dano novo com todas as caixas Grave cheias -> Fora de Combate (avisa Último Fôlego).
 */
export function applyWound(
  current: WoundsState,
  severity: WoundSeverity,
  strictOut = true,
  availableKakugo = 0,
): WoundApplicationResult {
  const next = cloneWounds(current);
  let escalated = false;

  const escalate = (w: WoundsState, sev: WoundSeverity): WoundsState => {
    if (w.out) return w;

    const severeFull = w.severe.length > 0 && w.severe.every(Boolean);
    if (severeFull && (strictOut || sev === 'moderate' || sev === 'severe')) {
      return { ...w, out: true };
    }

    const boxes = w[sev];
    const openIdx = boxes.findIndex((filled) => !filled);

    if (openIdx !== -1) {
      const updatedBoxes = [...boxes];
      updatedBoxes[openIdx] = true;
      return { ...w, [sev]: updatedBoxes };
    }

    // Nível cheio (ou inexistente no esquema de Capanga) -> limpa e escala
    const cleared = { ...w, [sev]: boxes.map(() => false) };
    escalated = true;

    if (sev === 'light') {
      return escalate(cleared, 'moderate');
    }
    if (sev === 'moderate') {
      if (w.severe.length === 0) {
        return { ...cleared, out: true };
      }
      return escalate(cleared, 'severe');
    }

    return { ...cleared, out: true };
  };

  const finalWounds = escalate(next, severity);
  const wentOut = !current.out && finalWounds.out;

  return {
    wounds: finalWounds,
    escalated,
    wentOut,
    triggeredLastBreathHint: wentOut && availableKakugo >= 1,
  };
}

export function stepWoundSeverity(
  severity: EffectiveSeverity,
  deltaSteps: number,
): EffectiveSeverity {
  const idx = SEVERITY_ORDER.indexOf(severity);
  const nextIdx = Math.min(SEVERITY_ORDER.length - 1, Math.max(0, idx + deltaSteps));
  return SEVERITY_ORDER[nextIdx];
}

export function applyComboToSeverity(
  incoming: EffectiveSeverity,
  comboBonusDamageStep: number,
): EffectiveSeverity {
  if (incoming === 'none' || comboBonusDamageStep <= 0) return incoming;
  return stepWoundSeverity(incoming, comboBonusDamageStep);
}

/**
 * Dano Base oficial por rank de Poder Destrutivo (MVP v1.0).
 */
export function getBaseDamage(powerRank: RankValue): BaseDamageTable {
  switch (powerRank) {
    case 'E':
    case 'D':
      return {
        partial: '1 Leve',
        clean: '1 Leve',
        crit: '1 Moderado',
      };
    case 'C':
      return {
        partial: '1 Leve',
        clean: '1 Moderado',
        crit: '1 Moderado + abertura',
      };
    case 'B':
      return {
        partial: '1 Moderado',
        clean: '1 Moderado',
        crit: '1 Grave',
      };
    case 'A':
      return {
        partial: '1 Moderado',
        clean: '1 Grave',
        crit: '1 Grave brutal',
      };
    default:
      return {
        partial: 'Definido pelo Mestre',
        clean: 'Definido pelo Mestre',
        crit: 'Definido pelo Mestre',
      };
  }
}

export function getSeverityLabelPt(severity: EffectiveSeverity): string {
  switch (severity) {
    case 'none':
      return 'Nenhum dano';
    case 'light':
      return 'Leve';
    case 'moderate':
      return 'Moderado';
    case 'severe':
      return 'Grave';
  }
}

/**
 * Resolução de Reação defensiva (não gasta Ação Principal):
 * - Bloquear (4–5): reduz 1 degrau; com Durabilidade A ou B reduz 1 degrau EXTRA (total 2).
 * - Esquivar (4–5): reduz 1 degrau (raspão/posição). (6 / Crít): anula totalmente.
 * - Contra-atacar (4–5): troca golpes; (6 / Crít): interrompe e abre contra-ataque.
 */
export function calculateBlockReduction(params: {
  incomingSeverity: EffectiveSeverity;
  rollTier: RollTier;
  durabilityRank: RankValue;
  reactionType: ReactionType;
}): ReactionOutcome {
  const { incomingSeverity, rollTier, durabilityRank, reactionType } = params;
  const hasHighDurability = durabilityRank === 'A' || durabilityRank === 'B';

  if (incomingSeverity === 'none') {
    return {
      reactionType,
      rollTier,
      incomingSeverity,
      resultingSeverity: 'none',
      stepsReduced: 0,
      durabilityBonusApplied: false,
      counterWindow: rollTier === 'clean' || rollTier === 'crit',
      summaryPt: 'Sem dano direto para reduzir.',
    };
  }

  let stepsReduced = 0;
  let durabilityBonusApplied = false;
  let counterWindow = false;
  let summaryPt = '';

  if (reactionType === 'bloquear') {
    if (rollTier === 'fail') {
      stepsReduced = 0;
      summaryPt = `Bloqueio falhou: sofre ${getSeverityLabelPt(incomingSeverity)}.`;
    } else if (rollTier === 'partial') {
      stepsReduced = 1;
      if (hasHighDurability) {
        stepsReduced = 2;
        durabilityBonusApplied = true;
      }
      const result = stepWoundSeverity(incomingSeverity, -stepsReduced);
      summaryPt = durabilityBonusApplied
        ? `Bloqueio firme (Durabilidade ${durabilityRank} reduz 1 degrau extra!): ${getSeverityLabelPt(result)}.`
        : `Bloqueio parcial (-1 degrau): ${getSeverityLabelPt(result)}.`;
    } else {
      stepsReduced = 3;
      counterWindow = rollTier === 'crit';
      summaryPt =
        rollTier === 'crit'
          ? 'Bloqueio perfeito (Crítico): zero dano e abertura para contra-atacar!'
          : 'Bloqueio limpo: zero dano.';
    }
  } else if (reactionType === 'esquivar') {
    if (rollTier === 'fail') {
      stepsReduced = 0;
      summaryPt = `Esquiva falhou: sofre ${getSeverityLabelPt(incomingSeverity)}.`;
    } else if (rollTier === 'partial') {
      stepsReduced = 1;
      const result = stepWoundSeverity(incomingSeverity, -1);
      summaryPt = `Esquiva por um triz (-1 degrau): ${getSeverityLabelPt(result)}.`;
    } else {
      stepsReduced = 3;
      counterWindow = rollTier === 'crit';
      summaryPt =
        rollTier === 'crit'
          ? 'Esquiva impecável (Crítico): sai ileso e ganha reposicionamento/abertura!'
          : 'Esquiva limpa: evita totalmente o ataque.';
    }
  } else {
    // contra_atacar (Livro v1.1 p. 6: 4–5 = acerta mas toma golpe reduzido em 1 degrau, mín. 1 Leve)
    if (rollTier === 'fail') {
      stepsReduced = 0;
      summaryPt = `Contra-ataque falhou: sofre ${getSeverityLabelPt(incomingSeverity)}.`;
    } else if (rollTier === 'partial') {
      const currentIdx = SEVERITY_ORDER.indexOf(incomingSeverity);
      // Mínimo 1 Leve (índice 1): reduz 1 degrau se incoming >= moderate
      stepsReduced = currentIdx >= 2 ? 1 : 0;
      const result = stepWoundSeverity(incomingSeverity, -stepsReduced);
      counterWindow = true;
      summaryPt =
        stepsReduced > 0
          ? `Troca franca (-1 degrau, mín. Leve): sofre ${getSeverityLabelPt(result)} e acerta o contra-golpe!`
          : `Troca franca (mín. Leve): sofre ${getSeverityLabelPt(result)} e acerta o contra-golpe!`;
    } else {
      stepsReduced = 3;
      counterWindow = true;
      summaryPt =
        rollTier === 'crit'
          ? 'Contra-ataque brutal (Crítico): anula o golpe e revida com impacto máximo!'
          : 'Contra-ataque limpo: interrompe o inimigo e revida sem sofrer dano.';
    }
  }

  const resultingSeverity = stepWoundSeverity(incomingSeverity, -stepsReduced);

  return {
    reactionType,
    rollTier,
    incomingSeverity,
    resultingSeverity,
    stepsReduced: Math.min(stepsReduced, SEVERITY_ORDER.indexOf(incomingSeverity)),
    durabilityBonusApplied,
    counterWindow,
    summaryPt,
  };
}

/**
 * Converte estágio do Relógio de Piora (1–4) em ferimento correspondente.
 */
export function applyWorsenStage(current: WoundsState, stage: number): WoundsState {
  if (stage <= 0) return cloneWounds(current);
  if (stage === 1) return applyWound(current, 'light', false).wounds;
  if (stage === 2) return applyWound(current, 'moderate', false).wounds;
  if (stage === 3) return applyWound(current, 'severe', false).wounds;
  return { ...cloneWounds(current), out: true };
}