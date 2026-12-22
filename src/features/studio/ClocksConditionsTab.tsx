import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  Loader2,
  Minus,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Character,
  Condition,
  ConditionFlags,
  CustomClock,
  DurationType,
  Scene,
  SceneToken,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';

interface ClocksConditionsTabProps {
  creds: SessionCreds;
  roomId: string;
  scenes: Scene[];
  tokens: SceneToken[];
  characters: Character[];
  customClocks: CustomClock[];
  conditions: Condition[];
  onRefresh: () => Promise<void>;
}

const COLOR_SWATCHES = ['#f59e0b', '#ef4444', '#a855f7', '#38bdf8', '#10b981', '#f97316'];

// Ajuste estes valores se o union DurationType em src/types/rules.ts usar outros literais
const DURATION_OPTIONS: ReadonlyArray<{ value: DurationType; label: string }> = [
  { value: 'rounds', label: 'Por rodadas' },
  { value: 'scene', label: 'Até fim da cena' },
  { value: 'permanent', label: 'Permanente / Manual' },
];

const CONDITION_PRESETS: ReadonlyArray<{
  name: string;
  icon: string;
  color: string;
  dice_mod: number;
  flags: ConditionFlags;
  auto_worsen: boolean;
}> = [
  {
    name: 'Atordoado',
    icon: 'zap',
    color: '#f59e0b',
    dice_mod: -1,
    flags: { no_move: true, no_reaction: false, no_stand: false },
    auto_worsen: false,
  },
  {
    name: 'Imobilizado',
    icon: 'lock',
    color: '#38bdf8',
    dice_mod: -1,
    flags: { no_move: true, no_reaction: true, no_stand: false },
    auto_worsen: false,
  },
  {
    name: 'Stand Suprimido',
    icon: 'shield-off',
    color: '#a855f7',
    dice_mod: -2,
    flags: { no_move: false, no_reaction: false, no_stand: true },
    auto_worsen: false,
  },
  {
    name: 'Sangrando / Veneno',
    icon: 'droplet',
    color: '#ef4444',
    dice_mod: 0,
    flags: { no_move: false, no_reaction: false, no_stand: false },
    auto_worsen: true,
  },
];

interface ClockFormState {
  id?: string;
  name: string;
  current_val: number;
  max_val: number;
  color: string;
  scene_id: string;
  is_public: boolean;
}

interface ConditionFormState {
  id?: string;
  name: string;
  icon: string;
  color: string;
  target: string; // "" | "char:<id>" | "tok:<id>"
  dice_mod: number;
  flags: ConditionFlags;
  duration_type: DurationType;
  rounds_left: number;
  worsen_stage: number;
  auto_worsen: boolean;
  is_public: boolean;
}

function emptyClockForm(): ClockFormState {
  return {
    name: '',
    current_val: 0,
    max_val: 4,
    color: '#f59e0b',
    scene_id: '',
    is_public: true,
  };
}

function emptyConditionForm(): ConditionFormState {
  return {
    name: '',
    icon: 'flame',
    color: '#ef4444',
    target: '',
    dice_mod: 0,
    flags: { no_move: false, no_reaction: false, no_stand: false },
    duration_type: DURATION_OPTIONS[0].value,
    rounds_left: 2,
    worsen_stage: 0,
    auto_worsen: false,
    is_public: true,
  };
}

export function ClocksConditionsTab({
  creds,
  roomId,
  scenes,
  tokens,
  characters,
  customClocks,
  conditions,
  onRefresh,
}: ClocksConditionsTabProps) {
  const [clockForm, setClockForm] = useState<ClockFormState>(() => emptyClockForm());
  const [condForm, setCondForm] = useState<ConditionFormState>(() => emptyConditionForm());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2400);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const sceneNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of scenes) map.set(s.id, s.name);
    return map;
  }, [scenes]);

  const charNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of characters) {
      map.set(c.id, c.core_data.char_name || 'Personagem');
    }
    return map;
  }, [characters]);

  const tokenNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tokens) map.set(t.id, t.label);
    return map;
  }, [tokens]);

  const inputClass =
    'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400';

  async function handleSaveClock() {
    const trimmed = clockForm.name.trim();
    if (!trimmed) {
      setError('Informe um nome para o relógio.');
      return;
    }
    setBusyKey('save_clock');
    setError(null);
    setFeedback(null);
    try {
      const maxVal = Math.max(1, Math.min(20, clockForm.max_val));
      const curVal = Math.max(0, Math.min(maxVal, clockForm.current_val));
      await api.gmUpsertClock(creds, {
        ...(clockForm.id ? { id: clockForm.id } : {}),
        room_id: roomId,
        scene_id: clockForm.scene_id || null,
        name: trimmed,
        current_val: curVal,
        max_val: maxVal,
        color: clockForm.color,
        is_public: clockForm.is_public,
      });
      setClockForm(emptyClockForm());
      await onRefresh();
      setFeedback(`Relógio "${trimmed}" salvo.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar relógio.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleStepClock(clock: CustomClock, delta: number) {
    const next = Math.max(0, Math.min(clock.max_val, clock.current_val + delta));
    if (next === clock.current_val) return;
    setBusyKey(`clock_${clock.id}`);
    setError(null);
    try {
      await api.gmUpsertClock(creds, {
        id: clock.id,
        room_id: clock.room_id,
        scene_id: clock.scene_id,
        name: clock.name,
        current_val: next,
        max_val: clock.max_val,
        color: clock.color,
        is_public: clock.is_public,
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar relógio.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteClock(clock: CustomClock) {
    if (!window.confirm(`Excluir o relógio "${clock.name}"?`)) return;
    setBusyKey(`del_clock_${clock.id}`);
    setError(null);
    try {
      await api.gmDeleteClock(creds, clock.id);
      if (clockForm.id === clock.id) setClockForm(emptyClockForm());
      await onRefresh();
      setFeedback(`Relógio "${clock.name}" removido.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir relógio.');
    } finally {
      setBusyKey(null);
    }
  }

  function editClock(clock: CustomClock) {
    setClockForm({
      id: clock.id,
      name: clock.name,
      current_val: clock.current_val,
      max_val: clock.max_val,
      color: clock.color || '#f59e0b',
      scene_id: clock.scene_id ?? '',
      is_public: clock.is_public,
    });
  }

  async function handleSaveCondition() {
    const trimmed = condForm.name.trim();
    if (!trimmed) {
      setError('Informe um nome para a condição.');
      return;
    }
    setBusyKey('save_cond');
    setError(null);
    setFeedback(null);
    try {
      const targetCharId = condForm.target.startsWith('char:')
        ? condForm.target.slice(5)
        : null;
      const targetTokenId = condForm.target.startsWith('tok:')
        ? condForm.target.slice(4)
        : null;

      await api.gmUpsertCondition(creds, {
        ...(condForm.id ? { id: condForm.id } : {}),
        room_id: roomId,
        target_char_id: targetCharId,
        target_token_id: targetTokenId,
        name: trimmed,
        icon: condForm.icon.trim() || 'flame',
        color: condForm.color,
        dice_mod: condForm.dice_mod,
        flags: condForm.flags,
        duration_type: condForm.duration_type,
        rounds_left:
          condForm.duration_type === 'rounds' ? Math.max(0, condForm.rounds_left) : null,
        worsen_stage: Math.max(0, Math.min(4, condForm.worsen_stage)),
        auto_worsen: condForm.auto_worsen,
        is_public: condForm.is_public,
      });
      setCondForm(emptyConditionForm());
      await onRefresh();
      setFeedback(`Condição "${trimmed}" salva.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar condição.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteCondition(cond: Condition) {
    if (!window.confirm(`Remover a condição "${cond.name}"?`)) return;
    setBusyKey(`del_cond_${cond.id}`);
    setError(null);
    try {
      await api.gmDeleteCondition(creds, cond.id);
      if (condForm.id === cond.id) setCondForm(emptyConditionForm());
      await onRefresh();
      setFeedback(`Condição "${cond.name}" removida.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover condição.');
    } finally {
      setBusyKey(null);
    }
  }

  function editCondition(cond: Condition) {
    const target = cond.target_char_id
      ? `char:${cond.target_char_id}`
      : cond.target_token_id
        ? `tok:${cond.target_token_id}`
        : '';
    setCondForm({
      id: cond.id,
      name: cond.name,
      icon: cond.icon || 'flame',
      color: cond.color || '#ef4444',
      target,
      dice_mod: cond.dice_mod ?? 0,
      flags: {
        no_move: Boolean(cond.flags?.no_move),
        no_reaction: Boolean(cond.flags?.no_reaction),
        no_stand: Boolean(cond.flags?.no_stand),
      },
      duration_type: cond.duration_type,
      rounds_left: cond.rounds_left ?? 1,
      worsen_stage: cond.worsen_stage ?? 0,
      auto_worsen: Boolean(cond.auto_worsen),
      is_public: Boolean(cond.is_public),
    });
  }

  function formatConditionTarget(cond: Condition): string {
    if (cond.target_char_id) return charNameById.get(cond.target_char_id) ?? 'Personagem';
    if (cond.target_token_id) return tokenNameById.get(cond.target_token_id) ?? 'Token';
    return 'Global / Sem alvo';
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Painel de Relógios Extras */}
        <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
            <Clock className="h-4 w-4 text-amber-400" />
            Relógios & Contadores ({customClocks.length})
          </h3>

          <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-zinc-400">
                {clockForm.id ? 'Editando relógio' : 'Novo relógio'}
              </span>
              {clockForm.id && (
                <button
                  type="button"
                  onClick={() => setClockForm(emptyClockForm())}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                >
                  <X className="h-3 w-3" /> Cancelar edição
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={clockForm.name}
                onChange={(e) => setClockForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Ex: Alarme da Polícia, Bomba"
                className={inputClass}
              />
              <select
                value={clockForm.scene_id}
                onChange={(e) => setClockForm((f) => ({ ...f, scene_id: e.target.value }))}
                className={inputClass}
              >
                <option value="">Global da sala</option>
                {scenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    Cena: {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-[80px_80px_1fr] items-end gap-2">
              <label className="space-y-1 text-[10px] text-zinc-400">
                Atual
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={clockForm.current_val}
                  onChange={(e) =>
                    setClockForm((f) => ({ ...f, current_val: Number(e.target.value) || 0 }))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[10px] text-zinc-400">
                Máximo
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={clockForm.max_val}
                  onChange={(e) =>
                    setClockForm((f) => ({ ...f, max_val: Math.max(1, Number(e.target.value) || 1) }))
                  }
                  className={inputClass}
                />
              </label>
              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setClockForm((f) => ({ ...f, color: hex }))}
                    style={{ backgroundColor: hex }}
                    className={`h-5 w-5 rounded-full transition ${
                      clockForm.color === hex ? 'ring-2 ring-white scale-110' : 'opacity-65'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <input
                  type="checkbox"
                  checked={clockForm.is_public}
                  onChange={(e) => setClockForm((f) => ({ ...f, is_public: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                Visível para os jogadores
              </label>

              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleSaveClock()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                {busyKey === 'save_clock' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                {clockForm.id ? 'Atualizar' : 'Criar Relógio'}
              </button>
            </div>
          </div>

          {customClocks.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              Nenhum relógio criado ainda.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {customClocks.map((clock) => (
                <li
                  key={clock.id}
                  className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-zinc-100">{clock.name}</p>
                      <p className="text-[10px] text-zinc-400">
                        {clock.scene_id
                          ? `Cena: ${sceneNameById.get(clock.scene_id) ?? '—'}`
                          : 'Global da sala'}
                        {' · '}
                        {clock.is_public ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-400">
                            <Eye className="h-2.5 w-2.5" /> Público
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-zinc-500">
                            <EyeOff className="h-2.5 w-2.5" /> Secreto
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyKey === `clock_${clock.id}` || clock.current_val <= 0}
                        onClick={() => void handleStepClock(clock, -1)}
                        className="rounded border border-zinc-700 bg-zinc-900 p-1 text-zinc-200 hover:border-amber-400 disabled:opacity-40"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="min-w-10 text-center font-mono text-xs font-bold text-zinc-100">
                        {clock.current_val}/{clock.max_val}
                      </span>
                      <button
                        type="button"
                        disabled={
                          busyKey === `clock_${clock.id}` || clock.current_val >= clock.max_val
                        }
                        onClick={() => void handleStepClock(clock, 1)}
                        className="rounded border border-zinc-700 bg-zinc-900 p-1 text-zinc-200 hover:border-amber-400 disabled:opacity-40"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => editClock(clock)}
                        className="ml-1 rounded border border-zinc-700 bg-zinc-900 p-1 text-zinc-300 hover:border-zinc-500"
                        title="Editar"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleDeleteClock(clock)}
                        className="rounded border border-red-500/30 bg-red-500/10 p-1 text-red-300 hover:bg-red-500/20"
                        title="Excluir"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {Array.from({ length: clock.max_val }, (_, i) => (
                      <span
                        key={i}
                        className="h-2.5 flex-1 rounded-sm border border-zinc-800 transition"
                        style={{
                          backgroundColor:
                            i < clock.current_val ? clock.color || '#f59e0b' : '#18181b',
                        }}
                      />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Painel de Condições & Status */}
        <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
            <Flame className="h-4 w-4 text-rose-400" />
            Condições & Status ({conditions.length})
          </h3>

          <div className="flex flex-wrap gap-1.5">
            {CONDITION_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() =>
                  setCondForm((f) => ({
                    ...f,
                    id: undefined,
                    name: preset.name,
                    icon: preset.icon,
                    color: preset.color,
                    dice_mod: preset.dice_mod,
                    flags: { ...preset.flags },
                    auto_worsen: preset.auto_worsen,
                  }))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-amber-400"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: preset.color }} />
                {preset.name}
              </button>
            ))}
          </div>

          <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-zinc-400">
                {condForm.id ? 'Editando condição' : 'Nova condição'}
              </span>
              {condForm.id && (
                <button
                  type="button"
                  onClick={() => setCondForm(emptyConditionForm())}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"
                >
                  <X className="h-3 w-3" /> Cancelar edição
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={condForm.name}
                onChange={(e) => setCondForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Nome (ex: Cego, Sangrando)"
                className={inputClass}
              />
              <select
                value={condForm.target}
                onChange={(e) => setCondForm((f) => ({ ...f, target: e.target.value }))}
                className={inputClass}
              >
                <option value="">Sem alvo fixo (modelo / global)</option>
                {characters.length > 0 && (
                  <optgroup label="Personagens">
                    {characters.map((c) => (
                      <option key={c.id} value={`char:${c.id}`}>
                        {c.core_data.char_name || 'Sem nome'}
                      </option>
                    ))}
                  </optgroup>
                )}
                {tokens.length > 0 && (
                  <optgroup label="Tokens na cena ativa">
                    {tokens.map((t) => (
                      <option key={t.id} value={`tok:${t.id}`}>
                        {t.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="space-y-1 text-[10px] text-zinc-400">
                Mod. dados
                <input
                  type="number"
                  min={-5}
                  max={5}
                  value={condForm.dice_mod}
                  onChange={(e) =>
                    setCondForm((f) => ({ ...f, dice_mod: Number(e.target.value) || 0 }))
                  }
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-[10px] text-zinc-400">
                Duração
                <select
                  value={condForm.duration_type}
                  onChange={(e) =>
                    setCondForm((f) => ({
                      ...f,
                      duration_type: e.target.value as DurationType,
                    }))
                  }
                  className={inputClass}
                >
                  {DURATION_OPTIONS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[10px] text-zinc-400">
                Rodadas
                <input
                  type="number"
                  min={0}
                  max={20}
                  disabled={condForm.duration_type !== 'rounds'}
                  value={condForm.rounds_left}
                  onChange={(e) =>
                    setCondForm((f) => ({ ...f, rounds_left: Number(e.target.value) || 0 }))
                  }
                  className={`${inputClass} disabled:opacity-40`}
                />
              </label>
              <label className="space-y-1 text-[10px] text-zinc-400">
                Piora (0–4)
                <input
                  type="number"
                  min={0}
                  max={4}
                  value={condForm.worsen_stage}
                  onChange={(e) =>
                    setCondForm((f) => ({
                      ...f,
                      worsen_stage: Math.max(0, Math.min(4, Number(e.target.value) || 0)),
                    }))
                  }
                  className={inputClass}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-300">
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={condForm.flags.no_move}
                  onChange={(e) =>
                    setCondForm((f) => ({
                      ...f,
                      flags: { ...f.flags, no_move: e.target.checked },
                    }))
                  }
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                Sem mover
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={condForm.flags.no_reaction}
                  onChange={(e) =>
                    setCondForm((f) => ({
                      ...f,
                      flags: { ...f.flags, no_reaction: e.target.checked },
                    }))
                  }
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                Sem reação
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={condForm.flags.no_stand}
                  onChange={(e) =>
                    setCondForm((f) => ({
                      ...f,
                      flags: { ...f.flags, no_stand: e.target.checked },
                    }))
                  }
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                Sem Stand
              </label>
              <label className="inline-flex items-center gap-1 text-rose-300">
                <input
                  type="checkbox"
                  checked={condForm.auto_worsen}
                  onChange={(e) =>
                    setCondForm((f) => ({ ...f, auto_worsen: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-rose-400"
                />
                Piora automática
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setCondForm((f) => ({ ...f, color: hex }))}
                    style={{ backgroundColor: hex }}
                    className={`h-4 w-4 rounded-full transition ${
                      condForm.color === hex ? 'ring-2 ring-white scale-110' : 'opacity-65'
                    }`}
                  />
                ))}
                <label className="ml-2 inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-300">
                  <input
                    type="checkbox"
                    checked={condForm.is_public}
                    onChange={(e) => setCondForm((f) => ({ ...f, is_public: e.target.checked }))}
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Pública
                </label>
              </div>

              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleSaveCondition()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                {busyKey === 'save_cond' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                {condForm.id ? 'Atualizar' : 'Aplicar / Criar'}
              </button>
            </div>
          </div>

          {conditions.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              Nenhuma condição ativa registrada.
            </p>
          ) : (
            <ul className="space-y-2">
              {conditions.map((cond) => (
                <li
                  key={cond.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: cond.color || '#ef4444' }}
                      />
                      <span className="font-bold text-zinc-100">{cond.name}</span>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                        {formatConditionTarget(cond)}
                      </span>
                      {cond.dice_mod !== 0 && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          {cond.dice_mod > 0 ? `+${cond.dice_mod}d` : `${cond.dice_mod}d`}
                        </span>
                      )}
                      {cond.rounds_left !== null && (
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                          {cond.rounds_left} rod.
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1 text-[10px] text-zinc-400">
                      {cond.flags?.no_move && <span>· Sem mover</span>}
                      {cond.flags?.no_reaction && <span>· Sem reação</span>}
                      {cond.flags?.no_stand && <span>· Sem Stand</span>}
                      {cond.auto_worsen && (
                        <span className="text-rose-300">· Piora ({cond.worsen_stage}/4)</span>
                      )}
                      {!cond.is_public && <span className="text-zinc-500">· Secreta</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => editCondition(cond)}
                      className="rounded border border-zinc-700 bg-zinc-900 p-1 text-zinc-300 hover:border-zinc-500"
                      title="Editar"
                    >
                      <Edit3 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleDeleteCondition(cond)}
                      className="rounded border border-red-500/30 bg-red-500/10 p-1 text-red-300 hover:bg-red-500/20"
                      title="Excluir"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}