import {
  DEFAULT_RULES_CONFIG,
  type RoomRulesConfig,
} from '../types';

export interface RulesPresetFile {
  format: 'stand-bizarre-rules-v1';
  name: string;
  description?: string;
  rules_config: RoomRulesConfig;
  exported_at: string;
}

export function resolveRulesConfig(
  cfg?: Partial<RoomRulesConfig> | null,
): RoomRulesConfig {
  return {
    ...DEFAULT_RULES_CONFIG,
    ...(cfg ?? {}),
    default_wounds_schema: {
      ...DEFAULT_RULES_CONFIG.default_wounds_schema,
      ...(cfg?.default_wounds_schema ?? {}),
    },
    default_char_visibility: {
      ...DEFAULT_RULES_CONFIG.default_char_visibility,
      ...(cfg?.default_char_visibility ?? {}),
    },
    default_token_visibility: {
      ...DEFAULT_RULES_CONFIG.default_token_visibility,
      ...(cfg?.default_token_visibility ?? {}),
    },
  };
}

export function previewDicePool(
  baseDice: number,
  modifier: number,
  useCombo: boolean,
  rules?: Partial<RoomRulesConfig> | null,
  comboBonusDice?: number,
): { diceCount: number; isLowest: boolean; rawTotal: number } {
  const cfg = resolveRulesConfig(rules);
  const combo = useCombo ? (comboBonusDice ?? cfg.combo_bonus_dice) : 0;
  const rawTotal = baseDice + modifier + combo;
  if (rawTotal <= 0) {
    return { diceCount: cfg.min_lowest_dice, isLowest: true, rawTotal };
  }
  return {
    diceCount: Math.min(rawTotal, cfg.max_dice),
    isLowest: false,
    rawTotal,
  };
}

export function describeRollBands(rules?: Partial<RoomRulesConfig> | null): string {
  const cfg = resolveRulesConfig(rules);
  const partialStart = cfg.fail_max + 1;
  return `1–${cfg.fail_max}: Falha | ${partialStart}–${cfg.partial_max}: Parcial | 6: Limpo (${cfg.crit_sixes_required}+ seis = Crítico)`;
}

export function downloadRulesPresetJson(
  name: string,
  rules: RoomRulesConfig,
  description = '',
): void {
  const payload: RulesPresetFile = {
    format: 'stand-bizarre-rules-v1',
    name: name.trim() || 'Preset Customizado',
    description: description.trim(),
    rules_config: resolveRulesConfig(rules),
    exported_at: new Date().toISOString(),
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = payload.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  a.href = url;
  a.download = `regras-${slug || 'preset'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function parseRulesPresetJson(rawJson: string): {
  name: string;
  description: string;
  rules_config: RoomRulesConfig;
} {
  const parsed = JSON.parse(rawJson) as Partial<RulesPresetFile> & Partial<RoomRulesConfig>;
  const sourceRules =
    parsed.rules_config && typeof parsed.rules_config === 'object'
      ? parsed.rules_config
      : parsed;

  return {
    name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Preset Importado',
    description: typeof parsed.description === 'string' ? parsed.description.trim() : '',
    rules_config: resolveRulesConfig(sourceRules),
  };
}