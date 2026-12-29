import { useState } from 'react';
import {
  CloudRain,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  Loader2,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  ScrollText,
  Sparkles,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ActiveLocalRule,
  BoardV2RoomState,
  CustomClock,
  Room,
  RoomMode,
  SceneOverlayKey,
} from '../../types';
import { api, type RoomModeCleanupOptions, type SessionCreds } from '../../lib/supabase';

interface BoardTopBarProps {
  creds: SessionCreds;
  isGm: boolean;
  room: Room;
  roomV2: BoardV2RoomState | null;
  customClocks: CustomClock[];
  onlineCount: number;
  totalParticipants: number;
  muted: boolean;
  onToggleMute: () => void;
  onOpenQuickRef: () => void;
  onRoomUpdated: (room: Room) => void;
  onRoomV2Updated: (next: BoardV2RoomState) => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const MODE_OPTIONS: ReadonlyArray<{
  value: RoomMode;
  label: string;
  short: string;
}> = [
  { value: 'roleplay', label: 'Roleplay', short: 'Roleplay' },
  { value: 'modo_a', label: 'Mistério (Modo A)', short: 'Mistério' },
  { value: 'modo_b', label: 'Combate (Modo B)', short: 'Combate' },
];

const OVERLAY_OPTIONS: ReadonlyArray<{ value: SceneOverlayKey; label: string }> = [
  { value: 'none', label: 'Sem clima' },
  { value: 'rain', label: 'Chuva' },
  { value: 'dark', label: 'Apagão' },
  { value: 'smoke', label: 'Fumaça' },
  { value: 'sepia', label: 'Sépia' },
  { value: 'tension', label: 'Tensão Vermelha' },
];

export function BoardTopBar({
  creds,
  isGm,
  room,
  roomV2,
  customClocks,
  onlineCount,
  totalParticipants,
  muted,
  onToggleMute,
  onOpenQuickRef,
  onRoomUpdated,
  onRoomV2Updated,
  onRefresh,
  onError,
}: BoardTopBarProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [newVar, setNewVar] = useState('');
  const [showVarInput, setShowVarInput] = useState(false);

  // Checklist ao voltar ao Roleplay
  const [pendingRoleplayModal, setPendingRoleplayModal] = useState(false);
  const [cleanup, setCleanup] = useState<RoomModeCleanupOptions>({
    clear_turn_order: true,
    clear_light_wounds: true,
    clear_scene_conditions: true,
    clear_non_persistent_tags: false,
  });

  // Editor de Lei Local
  const [localRuleOpen, setLocalRuleOpen] = useState(false);
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleText, setRuleText] = useState('');
  const [rulePublic, setRulePublic] = useState(false);

  const activeLocalRule = roomV2?.active_local_rule ?? null;
  const globalMoveLocked = Boolean(roomV2?.global_move_locked);
  const currentOverlay: SceneOverlayKey = roomV2?.scene_overlay ?? 'none';
  const mysteryBudget = Number(roomV2?.mystery_move_budget_meters ?? 15);
  const isMysteryMode = room.mode === 'modo_a';

  async function applyMode(nextMode: RoomMode, options: RoomModeCleanupOptions = {}) {
    setBusyKey(`mode_${nextMode}`);
    try {
      await api.gmSetRoomModeV2(creds, nextMode, options);
      setPendingRoleplayModal(false);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao trocar modo da sala.');
    } finally {
      setBusyKey(null);
    }
  }

  function handleModeClick(nextMode: RoomMode) {
    if (!isGm || busyKey || nextMode === room.mode) return;
    if (nextMode === 'roleplay' && (room.mode === 'modo_a' || room.mode === 'modo_b')) {
      setCleanup({
        clear_turn_order: room.mode === 'modo_b',
        clear_light_wounds: room.mode === 'modo_b',
        clear_scene_conditions: room.mode === 'modo_b',
        clear_non_persistent_tags: false,
      });
      setPendingRoleplayModal(true);
      return;
    }
    void applyMode(nextMode, {});
  }

  async function handleStepTension(delta: number) {
    if (!isGm || busyKey) return;
    const next = Math.max(0, Math.min(room.tension_max, room.tension_current + delta));
    if (next === room.tension_current) return;
    setBusyKey('tension');
    try {
      const updated = await api.gmUpdateRoomState(creds, { tension_current: next });
      onRoomUpdated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao atualizar Tensão.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTensionMax(nextMax: number) {
    if (!isGm || busyKey) return;
    const clamped = Math.max(1, Math.min(12, nextMax));
    setBusyKey('tension_max');
    try {
      const updated = await api.gmUpdateRoomState(creds, {
        tension_max: clamped,
        tension_current: Math.min(room.tension_current, clamped),
      });
      onRoomUpdated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao alterar máximo da Tensão.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleStepClock(clock: CustomClock, delta: number) {
    if (!isGm || busyKey) return;
    const next = Math.max(0, Math.min(clock.max_val, clock.current_val + delta));
    if (next === clock.current_val) return;
    setBusyKey(`clock_${clock.id}`);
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
      onError(err instanceof Error ? err.message : 'Erro ao atualizar relógio.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddGlobalVar() {
    const trimmed = newVar.trim();
    if (!isGm || !trimmed || busyKey) return;
    setBusyKey('global_vars');
    try {
      const updated = await api.gmUpdateRoomState(creds, {
        global_vars: [...(room.global_vars ?? []), trimmed],
      });
      onRoomUpdated(updated);
      setNewVar('');
      setShowVarInput(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao adicionar variável global.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveGlobalVar(index: number) {
    if (!isGm || busyKey) return;
    setBusyKey('global_vars');
    try {
      const updated = await api.gmUpdateRoomState(creds, {
        global_vars: (room.global_vars ?? []).filter((_, idx) => idx !== index),
      });
      onRoomUpdated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao remover variável global.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleOverlayChange(next: SceneOverlayKey) {
    if (!isGm || busyKey) return;
    setBusyKey('overlay');
    try {
      const updated = await api.gmUpdateRoomV2(creds, { scene_overlay: next });
      onRoomV2Updated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao alterar overlay de clima.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleGlobalMoveLock() {
    if (!isGm || busyKey) return;
    setBusyKey('global_lock');
    try {
      const updated = await api.gmUpdateRoomV2(creds, {
        global_move_locked: !globalMoveLocked,
      });
      onRoomV2Updated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao alternar trava de movimento.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleJojoFx() {
    if (!isGm || busyKey) return;
    setBusyKey('jojo_fx');
    try {
      const updated = await api.gmUpdateRoomState(creds, {
        settings: {
          ...room.settings,
          jojo_fx: !room.settings.jojo_fx,
        },
      });
      onRoomUpdated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao alternar JoJo FX.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveLocalRule(nextRule: ActiveLocalRule | null) {
    if (!isGm || busyKey) return;
    setBusyKey('local_rule');
    try {
      const updated = await api.gmUpdateRoomV2(creds, { active_local_rule: nextRule });
      onRoomV2Updated(updated);
      setLocalRuleOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao salvar Lei Local.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMysteryBudgetQuick(meters: number) {
    if (!isGm || busyKey) return;
    setBusyKey('mystery_budget');
    try {
      const updated = await api.gmUpdateRoomV2(creds, {
        mystery_move_budget_meters: meters,
      });
      onRoomV2Updated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao ajustar limite do modo Mistério.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleResetMysteryBeat() {
    if (!isGm || busyKey) return;
    setBusyKey('mystery_reset');
    try {
      await api.gmResetMysteryBeat(creds, true);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao resetar batida do Mistério.');
    } finally {
      setBusyKey(null);
    }
  }

  function openLocalRuleEditor() {
    setRuleTitle(activeLocalRule?.title ?? '');
    setRuleText(activeLocalRule?.text ?? '');
    setRulePublic(activeLocalRule?.is_public ?? false);
    setLocalRuleOpen(true);
  }

  return (
    <>
      <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-3">
        {/* Linha 1: Modo da Sessão + Relógio de Tensão + Presença + Controles rápidos */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Seletor de Modo */}
          <div className="flex flex-wrap items-center gap-2">
            {isGm ? (
              <div
                className="inline-flex rounded-xl border border-zinc-700 bg-zinc-950 p-0.5"
                role="group"
                aria-label="Modo da sessão"
              >
                {MODE_OPTIONS.map((opt) => {
                  const active = room.mode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleModeClick(opt.value)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                        active
                          ? opt.value === 'modo_b'
                            ? 'bg-red-500 text-white'
                            : opt.value === 'modo_a'
                              ? 'bg-purple-500 text-white'
                              : 'bg-amber-400 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {opt.short}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold ${
                  room.mode === 'modo_b'
                    ? 'border-red-500/50 bg-red-500/15 text-red-200'
                    : room.mode === 'modo_a'
                      ? 'border-purple-500/50 bg-purple-500/15 text-purple-200'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                {MODE_OPTIONS.find((m) => m.value === room.mode)?.label}
              </span>
            )}

            {/* Relógio de Tensão (sempre manual) */}
            <div
              className={`flex items-center gap-2 rounded-xl border px-2.5 py-1 ${
                isMysteryMode
                  ? 'border-amber-500/60 bg-amber-500/10 shadow shadow-amber-500/10'
                  : 'border-zinc-800 bg-zinc-950/70'
              }`}
            >
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                <Flame className="h-3.5 w-3.5" />
                Tensão
              </span>

              <div className="flex items-center gap-1">
                {Array.from({ length: room.tension_max }, (_, idx) => (
                  <span
                    key={idx}
                    className={`h-2.5 w-3.5 rounded-sm border transition ${
                      idx < room.tension_current
                        ? 'border-amber-300 bg-amber-400'
                        : 'border-zinc-700 bg-zinc-900'
                    }`}
                  />
                ))}
              </div>

              <span className="font-mono text-[11px] font-bold text-zinc-200">
                {room.tension_current}/{room.tension_max}
              </span>

              {isGm && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={busyKey !== null || room.tension_current <= 0}
                    onClick={() => void handleStepTension(-1)}
                    className="rounded border border-zinc-700 bg-zinc-900 p-0.5 text-zinc-300 hover:border-amber-400 disabled:opacity-40"
                    title="Diminuir Tensão"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null || room.tension_current >= room.tension_max}
                    onClick={() => void handleStepTension(1)}
                    className="rounded border border-zinc-700 bg-zinc-900 p-0.5 text-zinc-300 hover:border-amber-400 disabled:opacity-40"
                    title="Avançar Tensão (+1 manual)"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <select
                    aria-label="Máximo de fatias da Tensão"
                    value={room.tension_max}
                    disabled={busyKey !== null}
                    onChange={(e) => void handleTensionMax(Number(e.target.value))}
                    className="ml-0.5 rounded border border-zinc-800 bg-zinc-950 px-1 py-0.5 font-mono text-[10px] text-zinc-400 outline-none focus:border-amber-400"
                    title="Máximo de fatias do Relógio de Tensão"
                  >
                    {[4, 6, 8, 10, 12].map((n) => (
                      <option key={n} value={n}>
                        /{n}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Controles direitos: Clima, Trava, Presença, FX, Mute, ? */}
          <div className="flex flex-wrap items-center gap-1.5">
            {isGm && (
              <>
                <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-300">
                  <CloudRain className="h-3.5 w-3.5 text-sky-400" />
                  <select
                    aria-label="Overlay de clima"
                    value={currentOverlay}
                    disabled={busyKey !== null}
                    onChange={(e) => void handleOverlayChange(e.target.value as SceneOverlayKey)}
                    className="bg-transparent text-[11px] font-semibold text-zinc-200 outline-none"
                  >
                    {OVERLAY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} className="bg-zinc-950">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleToggleGlobalMoveLock()}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                    globalMoveLocked
                      ? 'border-red-500/50 bg-red-500/15 text-red-200'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
                  }`}
                  title="Travar ou liberar movimento de todos os jogadores na cena"
                >
                  {globalMoveLocked ? (
                    <Lock className="h-3 w-3" />
                  ) : (
                    <Unlock className="h-3 w-3" />
                  )}
                  {globalMoveLocked ? 'Mov. Travado' : 'Mov. Livre'}
                </button>

                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleToggleJojoFx()}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                    room.settings.jojo_fx
                      ? 'border-purple-500/40 bg-purple-500/15 text-purple-200'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-500'
                  }`}
                  title="Ativar ou desativar efeitos JoJo FX na sala"
                >
                  <Sparkles className="h-3 w-3" />
                  FX
                </button>
              </>
            )}

            <span
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-300"
              title="Jogadores online agora no tabuleiro"
            >
              <Users className="h-3 w-3 text-emerald-400" />
              {onlineCount}/{totalParticipants}
            </span>

            <button
              type="button"
              onClick={onToggleMute}
              className="rounded-lg border border-zinc-700 bg-zinc-950 p-1.5 text-zinc-300 transition hover:border-zinc-500"
              title={muted ? 'Ativar sons locais' : 'Silenciar sons locais'}
            >
              {muted ? <VolumeX className="h-3.5 w-3.5 text-zinc-500" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onOpenQuickRef}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-bold text-amber-300 transition hover:bg-amber-500/20"
              title="Abrir Cola Rápida do livro v1.1"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Cola
            </button>
          </div>
        </div>

        {/* Linha 2: Relógios Extras, Variáveis Globais, Lei Local & Controles Mistério */}
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800/80 pt-2 text-[11px]">
          {/* Controles rápidos de orçamento do Mistério (sem prender o Mestre) */}
          {isGm && isMysteryMode && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-purple-500/35 bg-purple-500/10 px-2 py-1 text-purple-200">
              <span className="font-semibold">
                Batida:{' '}
                <strong className="font-mono">
                  {mysteryBudget >= 500 ? 'Livre' : `${mysteryBudget}m`}
                </strong>
              </span>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleMysteryBudgetQuick(mysteryBudget >= 500 ? 15 : 999)}
                className="rounded border border-purple-400/40 bg-zinc-950 px-1.5 py-0.5 text-[10px] font-semibold hover:border-amber-400"
                title="Alternar entre limite moderado (15m) e movimento sem limite no Mistério"
              >
                {mysteryBudget >= 500 ? 'Limitar 15m' : 'Deixar Livre'}
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleResetMysteryBeat()}
                className="inline-flex items-center gap-1 rounded border border-purple-400/40 bg-zinc-950 px-1.5 py-0.5 text-[10px] font-semibold hover:border-amber-400"
                title="Resetar deslocamento e giro desta batida"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Resetar Batida
              </button>
            </div>
          )}

          {/* Relógios Extras */}
          {customClocks.map((clock) => (
            <div
              key={clock.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: clock.color || '#f59e0b' }}
              />
              <span className="font-semibold text-zinc-200">{clock.name}</span>
              {!clock.is_public && (
                <EyeOff className="h-3 w-3 text-zinc-500" aria-label="Relógio secreto" />
              )}
              <span className="font-mono font-bold text-amber-300">
                {clock.current_val}/{clock.max_val}
              </span>
              {isGm && (
                <span className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={busyKey !== null || clock.current_val <= 0}
                    onClick={() => void handleStepClock(clock, -1)}
                    className="rounded border border-zinc-700 px-1 text-zinc-300 hover:border-amber-400 disabled:opacity-30"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null || clock.current_val >= clock.max_val}
                    onClick={() => void handleStepClock(clock, 1)}
                    className="rounded border border-zinc-700 px-1 text-zinc-300 hover:border-amber-400 disabled:opacity-30"
                  >
                    +
                  </button>
                </span>
              )}
            </div>
          ))}

          {/* Variáveis Globais */}
          {(room.global_vars ?? []).map((item, idx) => (
            <span
              key={`${idx}_${item}`}
              className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-200"
            >
              {item}
              {isGm && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleRemoveGlobalVar(idx)}
                  className="text-sky-300/70 hover:text-white"
                  aria-label={`Remover ${item}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}

          {isGm &&
            (showVarInput ? (
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={newVar}
                  onChange={(e) => setNewVar(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddGlobalVar();
                    }
                  }}
                  placeholder="Ex: Chão molhado"
                  className="w-36 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={!newVar.trim() || busyKey !== null}
                  onClick={() => void handleAddGlobalVar()}
                  className="rounded-lg bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-zinc-950 disabled:opacity-40"
                >
                  OK
                </button>
                <button
                  type="button"
                  onClick={() => setShowVarInput(false)}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowVarInput(true)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-700 px-2 py-0.5 text-[10px] font-semibold text-zinc-400 transition hover:border-sky-400 hover:text-sky-300"
              >
                <Plus className="h-3 w-3" />
                Variável de Cena
              </button>
            ))}

          {/* Lei Local / Regra Ativa */}
          {activeLocalRule ? (
            <button
              type="button"
              disabled={!isGm}
              onClick={isGm ? openLocalRuleEditor : undefined}
              className={`ml-auto inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-left text-[11px] ${
                activeLocalRule.is_public
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              } ${isGm ? 'cursor-pointer hover:brightness-110' : 'cursor-default'}`}
              title={activeLocalRule.text}
            >
              <ScrollText className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-64 truncate font-semibold">
                {activeLocalRule.title}: {activeLocalRule.text}
              </span>
              {!activeLocalRule.is_public && (
                <span className="rounded bg-rose-950/90 px-1 py-0.5 text-[9px] font-bold uppercase text-rose-300">
                  Só GM
                </span>
              )}
            </button>
          ) : (
            isGm && (
              <button
                type="button"
                onClick={openLocalRuleEditor}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-dashed border-zinc-700 px-2 py-0.5 text-[10px] font-semibold text-zinc-400 transition hover:border-amber-400 hover:text-amber-300"
              >
                <ScrollText className="h-3 w-3" />+ Lei Local
              </button>
            )
          )}
        </div>
      </section>

      {/* Modal: Checklist ao voltar para Roleplay */}
      {pendingRoleplayModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
          onClick={() => setPendingRoleplayModal(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-zinc-700 bg-zinc-950 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-sm font-black text-zinc-50">Voltar ao Roleplay</h3>
              <button
                type="button"
                onClick={() => setPendingRoleplayModal(false)}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-400">
              Escolha o que deseja limpar ao encerrar a fase atual.{' '}
              <strong className="text-zinc-200">
                Marcas no mapa, preparações secretas, tags persistentes e itens são sempre mantidos.
              </strong>
            </p>

            <div className="space-y-2 text-xs text-zinc-200">
              {(
                [
                  ['clear_turn_order', 'Limpar fila de turnos e economia de combate'],
                  ['clear_light_wounds', 'Descanso curto: apagar todos os ferimentos Leves'],
                  ['clear_scene_conditions', 'Limpar condições temporárias (rodadas / cena)'],
                  ['clear_non_persistent_tags', 'Limpar tags narrativas não persistentes'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(cleanup[key])}
                    onChange={(e) =>
                      setCleanup((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="h-4 w-4 accent-amber-400"
                  />
                </label>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingRoleplayModal(false)}
                className="rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:border-zinc-500"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void applyMode('roleplay', cleanup)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                {busyKey === 'mode_roleplay' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirmar Roleplay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Editor de Lei Local */}
      {localRuleOpen && isGm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
          onClick={() => setLocalRuleOpen(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-zinc-700 bg-zinc-950 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="flex items-center gap-2 text-sm font-black text-zinc-50">
                <ScrollText className="h-4 w-4 text-amber-400" />
                Lei Local / Regra Ativa da Cena
              </h3>
              <button
                type="button"
                onClick={() => setLocalRuleOpen(false)}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1 text-xs font-semibold text-zinc-300">
                Título
                <input
                  type="text"
                  value={ruleTitle}
                  onChange={(e) => setRuleTitle(e.target.value)}
                  placeholder="Ex: Quiet Riot — Calor por Barulho"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-amber-400"
                />
              </label>

              <label className="block space-y-1 text-xs font-semibold text-zinc-300">
                Descrição da Regra
                <textarea
                  rows={3}
                  value={ruleText}
                  onChange={(e) => setRuleText(e.target.value)}
                  placeholder="Ex: Todo metal num raio de 30m esquenta conforme o volume do som..."
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-amber-400"
                />
              </label>

              <button
                type="button"
                onClick={() => setRulePublic((v) => !v)}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  rulePublic
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                }`}
              >
                <span>
                  {rulePublic ? 'Visível para toda a mesa' : 'Oculta (visível apenas para o Mestre)'}
                </span>
                {rulePublic ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {activeLocalRule ? (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleSaveLocalRule(null)}
                  className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                >
                  Remover Lei
                </button>
              ) : (
                <span />
              )}

              <button
                type="button"
                disabled={!ruleTitle.trim() || !ruleText.trim() || busyKey !== null}
                onClick={() =>
                  void handleSaveLocalRule({
                    title: ruleTitle.trim(),
                    text: ruleText.trim(),
                    is_public: rulePublic,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                {busyKey === 'local_rule' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Salvar Lei Local
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
