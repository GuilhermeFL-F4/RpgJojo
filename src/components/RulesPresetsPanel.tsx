import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Loader2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_CHAR_VISIBILITY,
  DEFAULT_RULES_CONFIG,
  DEFAULT_TOKEN_VISIBILITY,
  type CharacterVisibility,
  type InitiativeMode,
  type Room,
  type RoomRulesConfig,
  type RulePreset,
  type TokenVisibility,
} from '../types/database';
import { api, type SessionCreds } from '../lib/supabase';
import { WOUND_PRESETS } from '../lib/rules/wounds';

interface RulesPresetsPanelProps {
  creds: SessionCreds;
  room: Room;
  presets: RulePreset[];
  onRoomUpdated: (updatedRoom: Room) => void;
  onRulesConfigUpdated: (rulesConfig: RoomRulesConfig) => void;
  onPresetsRefresh: () => Promise<void>;
  compact?: boolean;
}

const CHAR_VISIBILITY_FIELDS: ReadonlyArray<{
  key: keyof CharacterVisibility;
  label: string;
}> = [
  { key: 'inspectable', label: 'Permitir inspecionar ficha' },
  { key: 'show_char_name', label: 'Nome do personagem' },
  { key: 'show_portrait', label: 'Retrato do usuário' },
  { key: 'show_stand_name', label: 'Nome do Stand' },
  { key: 'show_stand_art', label: 'Arte do Stand' },
  { key: 'show_health', label: 'Rótulo de saúde' },
  { key: 'show_detailed_wounds', label: 'Caixas de ferimento detalhadas' },
  { key: 'show_human_stats', label: 'Atributos humanos' },
  { key: 'show_stand_stats', label: 'Status do Stand (A–E)' },
  { key: 'show_ability', label: 'Habilidade principal' },
  { key: 'show_bio', label: 'Bio e aparência' },
];

const TOKEN_VISIBILITY_FIELDS: ReadonlyArray<{
  key: keyof TokenVisibility;
  label: string;
}> = [
  { key: 'inspectable', label: 'Permitir inspecionar token' },
  { key: 'show_name', label: 'Nome do token' },
  { key: 'show_portrait', label: 'Imagem / retrato' },
  { key: 'show_stand_name', label: 'Nome do Stand' },
  { key: 'show_stand_art', label: 'Arte do Stand' },
  { key: 'show_health', label: 'Rótulo de saúde' },
  { key: 'show_detailed_wounds', label: 'Caixas de ferimento detalhadas' },
  { key: 'show_stats', label: 'Status / resumo de regras' },
  { key: 'show_ability', label: 'Habilidade / camada extra' },
];

function normalizeRulesConfig(raw?: Partial<RoomRulesConfig> | null): RoomRulesConfig {
  return {
    ...DEFAULT_RULES_CONFIG,
    ...(raw ?? {}),
    default_wounds_schema: {
      ...DEFAULT_RULES_CONFIG.default_wounds_schema,
      ...(raw?.default_wounds_schema ?? {}),
    },
    default_char_visibility: {
      ...DEFAULT_CHAR_VISIBILITY,
      ...(raw?.default_char_visibility ?? {}),
    },
    default_token_visibility: {
      ...DEFAULT_TOKEN_VISIBILITY,
      ...(raw?.default_token_visibility ?? {}),
    },
  };
}

function areRulesEqual(a: RoomRulesConfig, b: RoomRulesConfig): boolean {
  const sameTop =
    a.human_stats_min === b.human_stats_min &&
    a.human_stats_max === b.human_stats_max &&
    a.human_stats_sum === b.human_stats_sum &&
    a.max_dice === b.max_dice &&
    a.min_lowest_dice === b.min_lowest_dice &&
    a.fail_max === b.fail_max &&
    a.partial_max === b.partial_max &&
    a.crit_sixes_required === b.crit_sixes_required &&
    a.combo_bonus_dice === b.combo_bonus_dice &&
    a.combo_damage_step_partial === b.combo_damage_step_partial &&
    a.combo_damage_step_clean === b.combo_damage_step_clean &&
    a.kakugo_max === b.kakugo_max &&
    a.initial_kakugo_max === b.initial_kakugo_max &&
    a.kakugo_upgrade_enabled === b.kakugo_upgrade_enabled &&
    a.kakugo_sacrifice_enabled === b.kakugo_sacrifice_enabled &&
    a.kakugo_last_breath_enabled === b.kakugo_last_breath_enabled &&
    a.strict_out === b.strict_out &&
    a.initiative_mode === b.initiative_mode &&
    a.initiative_diff_1_pen === b.initiative_diff_1_pen &&
    a.initiative_diff_2_pen === b.initiative_diff_2_pen &&
    a.initiative_adv_2_bonus === b.initiative_adv_2_bonus;

  if (!sameTop) return false;

  const sameWounds =
    a.default_wounds_schema.light === b.default_wounds_schema.light &&
    a.default_wounds_schema.moderate === b.default_wounds_schema.moderate &&
    a.default_wounds_schema.severe === b.default_wounds_schema.severe;

  if (!sameWounds) return false;

  for (const field of CHAR_VISIBILITY_FIELDS) {
    if (a.default_char_visibility[field.key] !== b.default_char_visibility[field.key]) {
      return false;
    }
  }

  for (const field of TOKEN_VISIBILITY_FIELDS) {
    if (a.default_token_visibility[field.key] !== b.default_token_visibility[field.key]) {
      return false;
    }
  }

  return true;
}

function clampInt(raw: string, fallback: number, min: number, max: number): number {
  if (raw.trim() === '' || raw.trim() === '-') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function validateRulesConfig(cfg: RoomRulesConfig): string | null {
  if (cfg.human_stats_min > cfg.human_stats_max) {
    return 'O mínimo dos atributos humanos não pode ser maior que o máximo.';
  }
  const minSum = cfg.human_stats_min * 3;
  const maxSum = cfg.human_stats_max * 3;
  if (cfg.human_stats_sum < minSum || cfg.human_stats_sum > maxSum) {
    return `A soma de atributos humanos precisa ficar entre ${minSum} e ${maxSum} para esses limites.`;
  }
  if (cfg.fail_max >= cfg.partial_max) {
    return 'O limite de Falha precisa ser menor que o limite de Sucesso Parcial.';
  }
  if (cfg.partial_max > 5) {
    return 'O limite de Sucesso Parcial não pode ultrapassar 5 (o 6 é Sucesso Limpo).';
  }
  if (cfg.initial_kakugo_max > cfg.kakugo_max) {
    return 'O Kakugo inicial máximo não pode ultrapassar o Kakugo máximo.';
  }
  return null;
}

export function RulesPresetsPanel({
  creds,
  room,
  presets,
  onRoomUpdated,
  onRulesConfigUpdated,
  onPresetsRefresh,
  compact = false,
}: RulesPresetsPanelProps) {
  const savedConfig = useMemo(() => normalizeRulesConfig(room.rules_config), [room.rules_config]);

  const [draft, setDraft] = useState<RoomRulesConfig>(savedConfig);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showVisibility, setShowVisibility] = useState(false);

  useEffect(() => {
    setDraft(savedConfig);
  }, [savedConfig]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const isDirty = useMemo(() => !areRulesEqual(draft, savedConfig), [draft, savedConfig]);
  const validationError = useMemo(() => validateRulesConfig(draft), [draft]);

  const activePresetId = useMemo(() => {
    const found = presets.find((p) => areRulesEqual(normalizeRulesConfig(p.rules_config), savedConfig));
    return found?.id ?? null;
  }, [presets, savedConfig]);

  const rangePreview = useMemo(() => {
    const failText = draft.fail_max <= 1 ? '1' : `1–${draft.fail_max}`;
    const partialStart = draft.fail_max + 1;
    const partialText =
      partialStart === draft.partial_max ? `${partialStart}` : `${partialStart}–${draft.partial_max}`;
    return `Falha ${failText} · Parcial ${partialText} · Limpo 6 · Crítico ${draft.crit_sixes_required}×6+`;
  }, [draft.crit_sixes_required, draft.fail_max, draft.partial_max]);

  function updateField<K extends keyof RoomRulesConfig>(key: K, value: RoomRulesConfig[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function updateWoundSchema(key: 'light' | 'moderate' | 'severe', value: number) {
    setDraft((prev) => ({
      ...prev,
      default_wounds_schema: {
        ...prev.default_wounds_schema,
        [key]: value,
      },
    }));
  }

  function toggleCharVisibility(key: keyof CharacterVisibility) {
    setDraft((prev) => ({
      ...prev,
      default_char_visibility: {
        ...prev.default_char_visibility,
        [key]: !prev.default_char_visibility[key],
      },
    }));
  }

  function toggleTokenVisibility(key: keyof TokenVisibility) {
    setDraft((prev) => ({
      ...prev,
      default_token_visibility: {
        ...prev.default_token_visibility,
        [key]: !prev.default_token_visibility[fieldKeySafe(key)],
      },
    }));
  }

  function fieldKeySafe<T extends string>(key: T): T {
    return key;
  }

  async function handleSaveRules() {
    if (validationError || busyKey) return;
    setBusyKey('save_rules');
    setError(null);
    setFeedback(null);
    try {
      const updated = await api.gmUpdateRulesConfig(creds, draft);
      const normalized = normalizeRulesConfig(updated);
      setDraft(normalized);
      onRulesConfigUpdated(normalized);
      setFeedback('Regras da sala atualizadas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar regras da sala.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApplyPreset(preset: RulePreset) {
    if (busyKey) return;
    setBusyKey(`apply_${preset.id}`);
    setError(null);
    setFeedback(null);
    try {
      const updatedRoom = await api.gmApplyRulePreset(creds, preset.preset_key ?? preset.id);
      const normalized = normalizeRulesConfig(updatedRoom.rules_config);
      setDraft(normalized);
      onRoomUpdated({ ...updatedRoom, rules_config: normalized });
      setFeedback(`Preset "${preset.name}" aplicado à sala.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao aplicar preset.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveNewPreset() {
    const trimmedName = presetName.trim();
    if (!trimmedName || validationError || busyKey) return;
    setBusyKey('create_preset');
    setError(null);
    setFeedback(null);
    try {
      await api.gmSaveRulePreset(creds, {
        name: trimmedName,
        description: presetDesc.trim(),
        rules_config: draft,
      });
      setPresetName('');
      setPresetDesc('');
      await onPresetsRefresh();
      setFeedback(`Preset "${trimmedName}" salvo na biblioteca.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar novo preset.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleOverwritePreset(preset: RulePreset) {
    if (preset.is_system || validationError || busyKey) return;
    setBusyKey(`overwrite_${preset.id}`);
    setError(null);
    setFeedback(null);
    try {
      await api.gmSaveRulePreset(creds, {
        id: preset.id,
        name: preset.name,
        description: preset.description,
        rules_config: draft,
      });
      await onPresetsRefresh();
      setFeedback(`Preset "${preset.name}" atualizado com o rascunho atual.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar preset.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeletePreset(preset: RulePreset) {
    if (preset.is_system || busyKey) return;
    setBusyKey(`delete_${preset.id}`);
    setError(null);
    setFeedback(null);
    try {
      await api.gmDeleteRulePreset(creds, preset.id);
      setConfirmDeleteId(null);
      await onPresetsRefresh();
      setFeedback(`Preset "${preset.name}" excluído.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir preset.');
    } finally {
      setBusyKey(null);
    }
  }

  const inputClass =
    'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400';

  return (
    <div className="space-y-4">
      {(error || validationError) && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error || validationError}</span>
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Presets */}
      <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
            <Sparkles className="h-4 w-4 text-amber-400" />
            Presets de Regras ({presets.length})
          </h2>
          <span className="text-[11px] text-zinc-400">
            Aplicar um preset substitui imediatamente as regras ativas desta sala.
          </span>
        </div>

        {presets.length === 0 ? (
          <p className="text-xs text-zinc-400">
            Nenhum preset encontrado ainda. Você pode editar as regras abaixo e salvar seu próprio
            preset.
          </p>
        ) : (
          <div className={`grid gap-3 ${compact ? 'grid-cols-1' : 'md:grid-cols-2 xl:grid-cols-3'}`}>
            {presets.map((preset) => {
              const cfg = normalizeRulesConfig(preset.rules_config);
              const isActive = preset.id === activePresetId;
              const isDeleting = confirmDeleteId === preset.id;

              return (
                <article
                  key={preset.id}
                  className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 ${
                    isActive
                      ? 'border-amber-500/50 bg-amber-500/10'
                      : 'border-zinc-800 bg-zinc-950/60'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold text-zinc-100">{preset.name}</h3>
                      <div className="flex shrink-0 items-center gap-1">
                        {isActive && (
                          <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold uppercase text-zinc-950">
                            Ativo
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            preset.is_system
                              ? 'bg-zinc-800 text-zinc-300'
                              : 'bg-purple-500/20 text-purple-300'
                          }`}
                        >
                          {preset.is_system ? 'Sistema' : 'Custom'}
                        </span>
                      </div>
                    </div>

                    {preset.description && (
                      <p className="text-[11px] text-zinc-400">{preset.description}</p>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-1 text-[10px] font-semibold text-zinc-300">
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5">
                        Soma {cfg.human_stats_sum}
                      </span>
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5">
                        Máx {cfg.max_dice}d6
                      </span>
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5">
                        Kakugo {cfg.kakugo_max}
                      </span>
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5">
                        {cfg.initiative_mode === 'always_interleaved'
                          ? 'Inic. Intercalada'
                          : 'Inic. Padrão'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleApplyPreset(preset)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
                    >
                      {busyKey === `apply_${preset.id}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      {isActive ? 'Reaplicar' : 'Aplicar'}
                    </button>

                    {!preset.is_system && !isDeleting && (
                      <>
                        <button
                          type="button"
                          disabled={busyKey !== null || Boolean(validationError)}
                          onClick={() => void handleOverwritePreset(preset)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-400 disabled:opacity-50"
                          title="Sobrescrever este preset com os valores do editor abaixo"
                        >
                          {busyKey === `overwrite_${preset.id}` ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Save className="h-3 w-3" />
                          )}
                          Atualizar
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => setConfirmDeleteId(preset.id)}
                          className="inline-flex items-center rounded-lg border border-red-500/40 bg-red-500/10 p-1.5 text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                          title="Excluir preset customizado"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                    {!preset.is_system && isDeleting && (
                      <>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleDeletePreset(preset)}
                          className="rounded-lg bg-red-500 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-red-400 disabled:opacity-50"
                        >
                          {busyKey === `delete_${preset.id}` ? '...' : 'Confirmar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-zinc-700 px-2 py-1.5 text-[11px] text-zinc-300 hover:border-zinc-500"
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Salvar rascunho como novo preset */}
        <div className="border-t border-zinc-800 pt-3">
          <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'md:grid-cols-[1fr_1.4fr_auto]'}`}>
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Nome do novo preset (ex.: One-Shot Brutal)"
              className={inputClass}
            />
            <input
              type="text"
              value={presetDesc}
              onChange={(e) => setPresetDesc(e.target.value)}
              placeholder="Descrição curta (opcional)"
              className={inputClass}
            />
            <button
              type="button"
              disabled={!presetName.trim() || Boolean(validationError) || busyKey !== null}
              onClick={() => void handleSaveNewPreset()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 text-xs font-semibold text-purple-200 transition hover:bg-purple-500/25 disabled:opacity-50"
            >
              {busyKey === 'create_preset' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" />
              )}
              Salvar como Preset
            </button>
          </div>
        </div>
      </section>

      {/* Editor de regras */}
      <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
              <SlidersHorizontal className="h-4 w-4 text-amber-400" />
              Ajuste Fino das Regras da Sala
            </h2>
            <p className="mt-0.5 text-[11px] text-amber-300/90">{rangePreview}</p>
          </div>
          {isDirty && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
              Alterações não salvas
            </span>
          )}
        </div>

        <div className={`grid gap-4 ${compact ? 'grid-cols-1' : 'lg:grid-cols-2'}`}>
          {/* Bloco 1: Atributos e Ferimentos */}
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <h3 className="text-xs font-bold text-zinc-200">Atributos Humanos & Ferimentos</h3>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Mínimo</span>
                <input
                  type="number"
                  min={0}
                  max={4}
                  value={draft.human_stats_min}
                  onChange={(e) =>
                    updateField('human_stats_min', clampInt(e.target.value, draft.human_stats_min, 0, 4))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Máximo</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={draft.human_stats_max}
                  onChange={(e) =>
                    updateField('human_stats_max', clampInt(e.target.value, draft.human_stats_max, 1, 6))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Soma exata</span>
                <input
                  type="number"
                  min={1}
                  max={18}
                  value={draft.human_stats_sum}
                  onChange={(e) =>
                    updateField('human_stats_sum', clampInt(e.target.value, draft.human_stats_sum, 1, 18))
                  }
                  className={inputClass}
                />
              </label>
            </div>

            <div className="space-y-1.5 border-t border-zinc-800/80 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-zinc-300">
                  Caixas de Ferimento Padrão
                </span>
                <div className="flex gap-1">
                  {(['standard', 'minion', 'boss'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => updateField('default_wounds_schema', { ...WOUND_PRESETS[key] })}
                      className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-400"
                    >
                      {key === 'standard' ? 'Padrão' : key === 'minion' ? 'Capanga' : 'Chefe'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>Leves</span>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={draft.default_wounds_schema.light}
                    onChange={(e) =>
                      updateWoundSchema(
                        'light',
                        clampInt(e.target.value, draft.default_wounds_schema.light, 0, 6),
                      )
                    }
                    className={inputClass}
                  />
                </label>
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>Moderados</span>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={draft.default_wounds_schema.moderate}
                    onChange={(e) =>
                      updateWoundSchema(
                        'moderate',
                        clampInt(e.target.value, draft.default_wounds_schema.moderate, 0, 6),
                      )
                    }
                    className={inputClass}
                  />
                </label>
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>Graves</span>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={draft.default_wounds_schema.severe}
                    onChange={(e) =>
                      updateWoundSchema(
                        'severe',
                        clampInt(e.target.value, draft.default_wounds_schema.severe, 0, 6),
                      )
                    }
                    className={inputClass}
                  />
                </label>
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-2 text-[11px] text-zinc-200">
              <span>Nocaute estrito (qualquer dano com Grave cheio derruba)</span>
              <input
                type="checkbox"
                checked={draft.strict_out}
                onChange={(e) => updateField('strict_out', e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
            </label>
          </div>

          {/* Bloco 2: Dados d6 e Faixas */}
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <h3 className="text-xs font-bold text-zinc-200">Dados d6 & Faixas de Resultado</h3>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Teto da parada (d6)</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={draft.max_dice}
                  onChange={(e) => updateField('max_dice', clampInt(e.target.value, draft.max_dice, 1, 10))}
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Dados em 0d (pegar menor)</span>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={draft.min_lowest_dice}
                  onChange={(e) =>
                    updateField('min_lowest_dice', clampInt(e.target.value, draft.min_lowest_dice, 1, 4))
                  }
                  className={inputClass}
                />
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Falha até</span>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={draft.fail_max}
                  onChange={(e) => updateField('fail_max', clampInt(e.target.value, draft.fail_max, 1, 4))}
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Parcial até</span>
                <input
                  type="number"
                  min={2}
                  max={5}
                  value={draft.partial_max}
                  onChange={(e) =>
                    updateField('partial_max', clampInt(e.target.value, draft.partial_max, 2, 5))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>6s p/ Crítico</span>
                <input
                  type="number"
                  min={2}
                  max={4}
                  value={draft.crit_sixes_required}
                  onChange={(e) =>
                    updateField(
                      'crit_sixes_required',
                      clampInt(e.target.value, draft.crit_sixes_required, 2, 4),
                    )
                  }
                  className={inputClass}
                />
              </label>
            </div>
          </div>

          {/* Bloco 3: Combo & Kakugo */}
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <h3 className="text-xs font-bold text-zinc-200">Combo & Kakugo</h3>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Dados bônus combo</span>
                <input
                  type="number"
                  min={0}
                  max={3}
                  value={draft.combo_bonus_dice}
                  onChange={(e) =>
                    updateField('combo_bonus_dice', clampInt(e.target.value, draft.combo_bonus_dice, 0, 3))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>+Dano (Parcial)</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  value={draft.combo_damage_step_partial}
                  onChange={(e) =>
                    updateField(
                      'combo_damage_step_partial',
                      clampInt(e.target.value, draft.combo_damage_step_partial, 0, 2),
                    )
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>+Dano (Limpo)</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  value={draft.combo_damage_step_clean}
                  onChange={(e) =>
                    updateField(
                      'combo_damage_step_clean',
                      clampInt(e.target.value, draft.combo_damage_step_clean, 0, 2),
                    )
                  }
                  className={inputClass}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Kakugo máximo</span>
                <input
                  type="number"
                  min={0}
                  max={6}
                  value={draft.kakugo_max}
                  onChange={(e) =>
                    updateField('kakugo_max', clampInt(e.target.value, draft.kakugo_max, 0, 6))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Kakugo inicial máx.</span>
                <input
                  type="number"
                  min={0}
                  max={6}
                  value={draft.initial_kakugo_max}
                  onChange={(e) =>
                    updateField(
                      'initial_kakugo_max',
                      clampInt(e.target.value, draft.initial_kakugo_max, 0, 6),
                    )
                  }
                  className={inputClass}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              {(
                [
                  ['kakugo_upgrade_enabled', 'Permitir subir faixa de rolagem (1 Kakugo)'],
                  ['kakugo_sacrifice_enabled', 'Permitir ação por sacrifício'],
                  ['kakugo_last_breath_enabled', 'Permitir Último Fôlego ao cair'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5 text-[11px] text-zinc-200"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={draft[key]}
                    onChange={(e) => updateField(key, e.target.checked)}
                    className="h-4 w-4 accent-amber-400"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Bloco 4: Iniciativa */}
          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <h3 className="text-xs font-bold text-zinc-200">Iniciativa (Modo B)</h3>
            <label className="block space-y-1 text-[11px] text-zinc-400">
              <span>Modo da ordem de turnos</span>
              <select
                value={draft.initiative_mode}
                onChange={(e) => updateField('initiative_mode', e.target.value as InitiativeMode)}
                className={inputClass}
              >
                <option value="standard">Padrão (6+ jogadores · 4–5 intercalado · 1–3 inimigos)</option>
                <option value="always_interleaved">Sempre intercalada (com vagas abertas)</option>
              </select>
            </label>

            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Inim. +1 rank</span>
                <input
                  type="number"
                  min={-4}
                  max={0}
                  value={draft.initiative_diff_1_pen}
                  onChange={(e) =>
                    updateField(
                      'initiative_diff_1_pen',
                      clampInt(e.target.value, draft.initiative_diff_1_pen, -4, 0),
                    )
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Inim. +2 ranks</span>
                <input
                  type="number"
                  min={-5}
                  max={0}
                  value={draft.initiative_diff_2_pen}
                  onChange={(e) =>
                    updateField(
                      'initiative_diff_2_pen',
                      clampInt(e.target.value, draft.initiative_diff_2_pen, -5, 0),
                    )
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[11px] text-zinc-400">
                <span>Jog. +2 ranks</span>
                <input
                  type="number"
                  min={0}
                  max={3}
                  value={draft.initiative_adv_2_bonus}
                  onChange={(e) =>
                    updateField(
                      'initiative_adv_2_bonus',
                      clampInt(e.target.value, draft.initiative_adv_2_bonus, 0, 3),
                    )
                  }
                  className={inputClass}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Visibilidade padrão (recolhível) */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60">
          <button
            type="button"
            onClick={() => setShowVisibility((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-bold text-zinc-200 hover:text-white"
          >
            <span className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-amber-400" />
              Visibilidade Padrão (novas fichas e tokens)
            </span>
            {showVisibility ? (
              <ChevronUp className="h-4 w-4 text-zinc-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-zinc-400" />
            )}
          </button>

          {showVisibility && (
            <div className={`grid gap-4 border-t border-zinc-800 p-3.5 ${compact ? 'grid-cols-1' : 'md:grid-cols-2'}`}>
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase text-zinc-400">Fichas de Aliados</h4>
                {CHAR_VISIBILITY_FIELDS.map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/60 px-2.5 py-1.5 text-[11px] text-zinc-200"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={draft.default_char_visibility[item.key]}
                      onChange={() => toggleCharVisibility(item.key)}
                      className="h-3.5 w-3.5 accent-amber-400"
                    />
                  </label>
                ))}
              </div>

              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase text-zinc-400">Tokens no Mapa</h4>
                {TOKEN_VISIBILITY_FIELDS.map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/60 px-2.5 py-1.5 text-[11px] text-zinc-200"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={draft.default_token_visibility[item.key]}
                      onChange={() => toggleTokenVisibility(item.key)}
                      className="h-3.5 w-3.5 accent-amber-400"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Barra de ações */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 pt-3">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() => setDraft(normalizeRulesConfig(DEFAULT_RULES_CONFIG))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-300 transition hover:border-zinc-500 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Carregar Padrão v1.1
          </button>

          {isDirty && (
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => setDraft(savedConfig)}
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-300 transition hover:border-zinc-500 disabled:opacity-50"
            >
              Descartar
            </button>
          )}

          <button
            type="button"
            disabled={!isDirty || Boolean(validationError) || busyKey !== null}
            onClick={() => void handleSaveRules()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            {busyKey === 'save_rules' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Salvar Regras da Sala
          </button>
        </div>
      </section>
    </div>
  );
}