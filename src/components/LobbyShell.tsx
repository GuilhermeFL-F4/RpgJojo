import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  HeartPulse,
  LayoutPanelLeft,
  Loader2,
  Lock,
  LogOut,
  Map as MapIcon,
  RefreshCw,
  ScrollText,
  Settings2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Unlock,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_CHAR_VISIBILITY,
  type AllySummary,
  type Character,
  type CharacterVisibility,
  type HealthLabel,
  type LockStatus,
  type Room,
  type RoomRulesConfig,
  type RoomSettings,
  type SceneToken,
} from '../types';
import { resolveRulesConfig } from '../lib/rulesConfig';
import { api, type CharacterPatch } from '../lib/supabase';
import {
  WOUND_PRESETS,
  createWoundsFromSchema,
  getBaseDamage,
  getHealthLabel,
  getHealthLabelPt,
} from '../lib/rules/wounds';
import { useRoom } from '../store/RoomContext';
import { CharacterSheet } from '../features/sheet/CharacterSheet';
import { BoardPage } from '../features/board/BoardPage';
import { DiceRollOverlay } from '../features/board/DiceRollOverlay';
import { SceneStudio } from '../features/studio/SceneStudio';
import { RulesPresetsPanel } from './RulesPresetsPanel';
import {
  InspectCardModal,
  inspectFromAlly,
  inspectFromCharacter,
  type InspectTarget,
} from './InspectCardModal';
import { VisibilityControls } from './VisibilityControls';

type ShellView = 'main' | 'board' | 'studio' | 'rules' | 'table';
type GmInterfaceMode = 'gm' | 'player' | 'split';
type InspectRef =
  | { kind: 'ally'; participantId: string }
  | { kind: 'character'; characterId: string };

const GM_MODE_STORAGE_KEY = 'stand_vtt_gm_interface_mode';
const GM_ONLY_VIEWS: ReadonlySet<ShellView> = new Set<ShellView>(['studio', 'rules']);

const MODE_LABELS = {
  roleplay: 'Roleplay',
  modo_a: 'Modo A',
  modo_b: 'Modo B (Combate)',
} as const;

const LOCK_LABELS: Record<LockStatus, string> = {
  draft: 'Rascunho',
  locked: 'Travada',
  unlocked: 'Liberada',
};

const HEALTH_BADGE_CLASS: Record<HealthLabel, string> = {
  healthy: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  light: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  moderate: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
  severe: 'border-red-500/40 bg-red-500/10 text-red-300',
  out: 'border-red-500/60 bg-red-500/20 text-red-200',
};

const ROOM_SETTING_TOGGLES: ReadonlyArray<{
  key: keyof RoomSettings;
  label: string;
  desc: string;
}> = [
  {
    key: 'players_edit_cosmetics',
    label: 'Permitir cosméticos com ficha travada',
    desc: 'Libera retrato, arte do Stand, aparência e biografia.',
  },
  {
    key: 'show_ally_health',
    label: 'Mostrar saúde dos aliados',
    desc: 'Exibe o rótulo (Ileso/Leve/Moderado/Grave) aos jogadores.',
  },
  {
    key: 'free_roll_enabled',
    label: 'Rolagem livre fora de combate',
    desc: 'Permite rolar dados mesmo sem Pedido de Teste.',
  },
];

function loadGmInterfaceMode(): GmInterfaceMode {
  try {
    const raw = window.localStorage.getItem(GM_MODE_STORAGE_KEY);
    if (raw === 'gm' || raw === 'player' || raw === 'split') return raw;
  } catch {
    // Ignora caso localStorage esteja indisponível
  }
  return 'gm';
}

function saveGmInterfaceMode(mode: GmInterfaceMode) {
  try {
    window.localStorage.setItem(GM_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignora caso localStorage esteja indisponível
  }
}

function buildDefaultHumanStats(cfg: RoomRulesConfig) {
  const min = cfg.human_stats_min;
  const max = cfg.human_stats_max;
  const target = cfg.human_stats_sum;

  if (min <= 2 && max >= 2 && target === 6) {
    return { fisico: 2, mente: 2, presenca: 2 };
  }

  const vals = [min, min, min];
  let rem = Math.max(0, target - min * 3);
  let i = 0;

  while (rem > 0 && i < 100) {
    const idx = i % 3;
    if (vals[idx] < max) {
      vals[idx] += 1;
      rem -= 1;
    }
    i += 1;
  }

  return { fisico: vals[0], mente: vals[1], presenca: vals[2] };
}

export function LobbyShell() {
  const {
    session,
    snapshot,
    overlay,
    realtimeStatus,
    isLoading,
    leaveRoom,
    refreshSnapshot,
    setSnapshot,
    setOverlay,
    error,
  } = useRoom();

  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<ShellView>('main');
  const [gmMode, setGmMode] = useState<GmInterfaceMode>(() => loadGmInterfaceMode());
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [savingSettingKey, setSavingSettingKey] = useState<keyof RoomSettings | null>(null);
  const [quickLockId, setQuickLockId] = useState<string | null>(null);
  const [isCreatingGmpc, setIsCreatingGmpc] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [inspectRef, setInspectRef] = useState<InspectRef | null>(null);
  const [inspectAsPlayer, setInspectAsPlayer] = useState(false);
  const [savingVisibilityId, setSavingVisibilityId] = useState<string | null>(null);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [savingGlobalLock, setSavingGlobalLock] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const participantsById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof snapshot>['participants'][number]>();
    if (!snapshot) return map;
    for (const p of snapshot.participants) {
      map.set(p.id, p);
    }
    return map;
  }, [snapshot]);

  const ownCharacter = useMemo<Character | null>(() => {
    if (!snapshot) return null;
    if (snapshot.my_character) return snapshot.my_character;
    return snapshot.all_characters.find((c) => c.participant_id === snapshot.me.id) ?? null;
  }, [snapshot]);

  const otherCharacters = useMemo<Character[]>(() => {
    if (!snapshot) return [];
    return snapshot.all_characters.filter((c) => c.participant_id !== snapshot.me.id);
  }, [snapshot]);

  const visibleAllies = useMemo<AllySummary[]>(() => {
    if (!snapshot) return [];
    const filtered = snapshot.ally_summaries.filter((a) => a.participant_id !== snapshot.me.id);
    if (snapshot.me.role !== 'gm' || filtered.length > 0) return filtered;

    return otherCharacters.map((c) => {
      const owner = participantsById.get(c.participant_id);
      return {
        participant_id: c.participant_id,
        character_id: c.id,
        nick: owner?.nick ?? 'Jogador',
        color: owner?.color ?? '#7c3aed',
        inspectable: c.visibility_config?.inspectable ?? true,
        visibility: c.visibility_config,
        char_name: c.core_data.char_name,
        stand_name: c.core_data.stand_name,
        portrait_url:
          typeof c.optional_data.portrait_url === 'string'
            ? c.optional_data.portrait_url
            : null,
        health_state: getHealthLabel(c.wounds),
      } as AllySummary;
    });
  }, [snapshot, otherCharacters, participantsById]);

  const rulesConfig = useMemo<RoomRulesConfig>(
    () => resolveRulesConfig(snapshot?.room.rules_config),
    [snapshot?.room.rules_config],
  );

  const inspectedCharacter = useMemo<Character | null>(() => {
    if (!snapshot || inspectRef?.kind !== 'character') return null;
    return snapshot.all_characters.find((c) => c.id === inspectRef.characterId) ?? null;
  }, [snapshot, inspectRef]);

  const inspectTarget = useMemo<InspectTarget | null>(() => {
    if (!snapshot || !inspectRef) return null;

    if (inspectRef.kind === 'ally') {
      const fromSummary = snapshot.ally_summaries.find(
        (a) => a.participant_id === inspectRef.participantId,
      );
      if (fromSummary) return inspectFromAlly(fromSummary);

      if (snapshot.me.role === 'gm') {
        const fallbackChar = snapshot.all_characters.find(
          (c) => c.participant_id === inspectRef.participantId,
        );
        if (fallbackChar) {
          const owner = participantsById.get(fallbackChar.participant_id);
          return inspectFromCharacter(
            fallbackChar,
            owner?.nick ?? 'Jogador',
            owner?.color ?? '#7c3aed',
            {
              asPlayerPreview: true,
              showAllyHealth: snapshot.room.settings.show_ally_health,
            },
          );
        }
      }
      return null;
    }

    if (!inspectedCharacter) return null;
    const owner = participantsById.get(inspectedCharacter.participant_id);
    return inspectFromCharacter(
      inspectedCharacter,
      owner?.nick ?? 'Jogador',
      owner?.color ?? '#7c3aed',
      {
        asPlayerPreview: inspectAsPlayer,
        showAllyHealth: snapshot.room.settings.show_ally_health,
      },
    );
  }, [snapshot, inspectRef, inspectedCharacter, inspectAsPlayer, participantsById]);

  if (!snapshot || !session) return null;

  const { room, me, participants, all_characters } = snapshot;
  const rulePresets = snapshot.rule_presets ?? [];
  const isGm = me.role === 'gm';
  const effectiveMode: GmInterfaceMode = isGm ? gmMode : 'player';
  const creds = {
    room_code: session.room_code,
    session_token: session.session_token,
  };

  const selectedCharacter = selectedCharId
    ? (all_characters.find((c) => c.id === selectedCharId) ?? null)
    : null;

  function changeGmMode(next: GmInterfaceMode) {
    setGmMode(next);
    saveGmInterfaceMode(next);
    setActionError(null);
    setInspectRef(null);
    setInspectAsPlayer(false);
    setVisibilityError(null);
    if (next === 'player') {
      setSelectedCharId(null);
      setView((current) => (GM_ONLY_VIEWS.has(current) ? 'main' : current));
    }
  }

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
    } catch {
      // Ignora erro caso clipboard esteja bloqueado no contexto
    }
  }

  function handleRoomUpdated(updatedRoom: Room) {
    if (!snapshot) return;
    setSnapshot({
      ...snapshot,
      room: updatedRoom,
    });
  }

  function handleRulesConfigUpdated(nextRulesConfig: RoomRulesConfig) {
    if (!snapshot) return;
    setSnapshot({
      ...snapshot,
      room: {
        ...snapshot.room,
        rules_config: nextRulesConfig,
      },
    });
  }

  function handleTokenUpdated(updated: SceneToken) {
    if (!snapshot) return;
    setSnapshot({
      ...snapshot,
      tokens: snapshot.tokens.map((t) => (t.id === updated.id ? updated : t)),
    });
  }

  async function handleRefreshVoid() {
    await refreshSnapshot(false);
  }

  function handleCharacterSaved(updated: Character) {
    if (!snapshot) return;
    const existsInAll = snapshot.all_characters.some((c) => c.id === updated.id);
    const nextAll = existsInAll
      ? snapshot.all_characters.map((c) => (c.id === updated.id ? updated : c))
      : [...snapshot.all_characters, updated];

    const nextMy =
      updated.participant_id === snapshot.me.id || snapshot.my_character?.id === updated.id
        ? updated
        : snapshot.my_character;

    const showHealth = snapshot.room.settings.show_ally_health;
    const nextAllySummaries = snapshot.ally_summaries.map((ally) => {
      if (ally.character_id !== updated.id && ally.participant_id !== updated.participant_id) {
        return ally;
      }

      const vis = updated.visibility_config ?? ally.visibility ?? DEFAULT_CHAR_VISIBILITY;
      const canShow = (flag: boolean) => vis.inspectable && flag;
      const portrait =
        typeof updated.optional_data.portrait_url === 'string'
          ? updated.optional_data.portrait_url
          : null;
      const standArt =
        typeof updated.optional_data.stand_art_url === 'string'
          ? updated.optional_data.stand_art_url
          : null;
      const bio =
        typeof updated.optional_data.bio === 'string' ? updated.optional_data.bio : null;
      const appearance =
        typeof updated.optional_data.appearance === 'string'
          ? updated.optional_data.appearance
          : null;

      return {
        ...ally,
        ...(updated.visibility_config
          ? { inspectable: vis.inspectable, visibility: vis }
          : {}),
        char_name: canShow(vis.show_char_name) ? updated.core_data.char_name || null : null,
        stand_name: canShow(vis.show_stand_name) ? updated.core_data.stand_name || null : null,
        portrait_url: canShow(vis.show_portrait) ? portrait : null,
        ...(ally.stand_art_url !== undefined || updated.visibility_config
          ? { stand_art_url: canShow(vis.show_stand_art) ? standArt : null }
          : {}),
        health_state:
          showHealth && canShow(vis.show_health) ? getHealthLabel(updated.wounds) : null,
        ...(ally.wounds !== undefined || updated.visibility_config
          ? { wounds: showHealth && canShow(vis.show_detailed_wounds) ? updated.wounds : null }
          : {}),
        ...(ally.human_stats !== undefined || updated.visibility_config
          ? { human_stats: canShow(vis.show_human_stats) ? updated.core_data.human_stats : null }
          : {}),
        ...(ally.stand_stats !== undefined || updated.visibility_config
          ? { stand_stats: canShow(vis.show_stand_stats) ? { ...updated.core_data.stats } : null }
          : {}),
        ...(ally.morphology !== undefined || updated.visibility_config
          ? {
              morphology: canShow(vis.show_stand_stats)
                ? updated.core_data.morphology || null
                : null,
            }
          : {}),
        ...(ally.era !== undefined || updated.visibility_config
          ? { era: canShow(vis.show_stand_stats) ? updated.core_data.era || null : null }
          : {}),
        ...(ally.max_zone !== undefined || updated.visibility_config
          ? {
              max_zone: canShow(vis.show_stand_stats)
                ? updated.core_data.max_zone || null
                : null,
            }
          : {}),
        ...(ally.reflex_damage !== undefined || updated.visibility_config
          ? {
              reflex_damage: canShow(vis.show_stand_stats)
                ? updated.core_data.reflex_damage || null
                : null,
            }
          : {}),
        ...(ally.base_damage !== undefined || updated.visibility_config
          ? { base_damage: canShow(vis.show_stand_stats) ? updated.core_data.base_damage : null }
          : {}),
        ...(ally.main_ability_name !== undefined || updated.visibility_config
          ? {
              main_ability_name: canShow(vis.show_ability)
                ? updated.core_data.main_ability_name || null
                : null,
            }
          : {}),
        ...(ally.main_ability_summary !== undefined || updated.visibility_config
          ? {
              main_ability_summary: canShow(vis.show_ability)
                ? updated.core_data.main_ability_summary || null
                : null,
            }
          : {}),
        ...(ally.bio !== undefined || updated.visibility_config
          ? { bio: canShow(vis.show_bio) ? bio : null }
          : {}),
        ...(ally.appearance !== undefined || updated.visibility_config
          ? { appearance: canShow(vis.show_bio) ? appearance : null }
          : {}),
      };
    });

    setSnapshot({
      ...snapshot,
      my_character: nextMy,
      all_characters: nextAll,
      ally_summaries: nextAllySummaries,
    });
  }

  async function handleSetCharacterVisibility(
    ch: Character,
    patch: Partial<CharacterVisibility>,
  ) {
    if (!isGm || savingVisibilityId) return;
    setSavingVisibilityId(ch.id);
    setVisibilityError(null);
    try {
      const updated = await api.gmSetCharacterVisibility(creds, ch.id, patch);
      handleCharacterSaved(updated);
    } catch (err) {
      setVisibilityError(
        err instanceof Error ? err.message : 'Erro ao atualizar visibilidade da ficha.',
      );
    } finally {
      setSavingVisibilityId(null);
    }
  }

  async function handleCreateGmCharacter(openAsPlayer = false) {
    if (!isGm || isCreatingGmpc || !snapshot) return;
    setIsCreatingGmpc(true);
    setActionError(null);
    try {
      const patch: CharacterPatch = {
        kakugo: 0,
        pocket_items: [],
        campaign_notes: '',
        wounds: createWoundsFromSchema(rulesConfig.default_wounds_schema ?? WOUND_PRESETS.standard),
        core_data: {
          char_name: me.nick,
          human_stats: buildDefaultHumanStats(rulesConfig),
          stand_name: '',
          morphology: '',
          era: '',
          max_zone: 'colado',
          reflex_damage: 'sim',
          stats: {
            poder: 'C',
            velocidade: 'C',
            alcance: 'D',
            durabilidade: 'C',
            precisao: 'C',
            potencial: 'B',
          },
          stat_anchors: {},
          base_damage: getBaseDamage('C'),
          main_ability_name: '',
          main_ability_summary: '',
        },
        optional_data: {},
      };

      const created = await api.saveCharacter(creds, me.id, patch, false);
      handleCharacterSaved(created);
      if (openAsPlayer) {
        changeGmMode('player');
      } else if (gmMode === 'gm') {
        setSelectedCharId(created.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível criar a ficha do Mestre.';
      setActionError(
        msg.includes('Ficha não encontrada') || msg.includes('CHARACTER_NOT_FOUND')
          ? 'O banco ainda não cria ficha automaticamente para o Mestre (save_character retornou CHARACTER_NOT_FOUND).'
          : msg,
      );
    } finally {
      setIsCreatingGmpc(false);
    }
  }

  async function handleToggleSetting(key: keyof RoomSettings) {
    if (!isGm || savingSettingKey || !snapshot) return;
    setSavingSettingKey(key);
    setActionError(null);
    try {
      const currentValue = Boolean(room.settings[key]);
      const updatedRoom = await api.gmUpdateRoomState(creds, {
        settings: {
          ...room.settings,
          [key]: !currentValue,
        },
      });
      handleRoomUpdated(updatedRoom);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao atualizar configuração da sala.');
    } finally {
      setSavingSettingKey(null);
    }
  }

  async function handleToggleGlobalMoveLock() {
    if (!isGm || savingGlobalLock || !overlay) return;
    setSavingGlobalLock(true);
    setActionError(null);
    try {
      const updatedRoomV2 = await api.gmUpdateRoomV2(creds, {
        global_move_locked: !overlay.room_v2.global_move_locked,
      });
      setOverlay({ ...overlay, room_v2: updatedRoomV2 });
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Erro ao alterar trava global de movimento.',
      );
    } finally {
      setSavingGlobalLock(false);
    }
  }

  async function handleQuickLock(ch: Character) {
    if (!isGm || quickLockId) return;
    setQuickLockId(ch.id);
    setActionError(null);
    try {
      const nextStatus: LockStatus = ch.lock_status === 'locked' ? 'unlocked' : 'locked';
      const updated = await api.gmSetCharacterLock(creds, ch.id, nextStatus);
      handleCharacterSaved(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao alterar trava da ficha.');
    } finally {
      setQuickLockId(null);
    }
  }

  function openCharacterDossier(ch: Character) {
    setVisibilityError(null);
    setInspectAsPlayer(false);
    setInspectRef({ kind: 'character', characterId: ch.id });
  }

  function renderCreateGmpcCard(compact = false) {
    return (
      <section
        className={`rounded-2xl border border-amber-500/35 bg-amber-500/5 ${
          compact ? 'p-4' : 'p-6'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-sm font-bold text-amber-200">
              <Sparkles className="h-4 w-4 text-amber-400" />
              Jogar também como Jogador (Mestre-Jogador)
            </h2>
            <p className="text-xs text-zinc-300/90">
              Crie sua própria ficha para jogar junto da mesa mantendo todos os privilégios e
              controles de Mestre ativos o tempo todo.
            </p>
          </div>
          <button
            type="button"
            disabled={isCreatingGmpc}
            onClick={() => void handleCreateGmCharacter(!compact)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            {isCreatingGmpc ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UserPlus className="h-3.5 w-3.5" />
            )}
            Criar Minha Ficha
          </button>
        </div>
      </section>
    );
  }

  function renderOwnSheet() {
    if (!ownCharacter) {
      return isGm ? (
        renderCreateGmpcCard(false)
      ) : (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 text-sm text-zinc-400">
          Carregando sua ficha... Clique no botão de atualizar se demorar.
        </section>
      );
    }

    return (
      <CharacterSheet
        character={ownCharacter}
        ownerNick={me.nick}
        ownerColor={me.color}
        role={me.role}
        isOwner
        settings={room.settings}
        rulesConfig={rulesConfig}
        creds={creds}
        onSaved={handleCharacterSaved}
      />
    );
  }

  function renderRoomSettingsCard(compact = false) {
    return (
      <section
        className={`space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 ${
          compact ? 'p-4' : 'p-5'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
            <Settings2 className="h-4 w-4 text-amber-400" />
            Opções Rápidas da Sala
          </h2>
          {isGm && effectiveMode === 'split' && compact && (
            <button
              type="button"
              onClick={() => setView('rules')}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/20"
            >
              <SlidersHorizontal className="h-3 w-3" />
              Regras
            </button>
          )}
        </div>
        <div className="space-y-2">
          {ROOM_SETTING_TOGGLES.map((item) => {
            const active = Boolean(room.settings[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                disabled={savingSettingKey === item.key}
                onClick={() => void handleToggleSetting(item.key)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-amber-500/40 bg-amber-500/10'
                    : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-zinc-100">{item.label}</p>
                  {!compact && <p className="mt-0.5 text-[11px] text-zinc-400">{item.desc}</p>}
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    active ? 'bg-amber-400 text-zinc-950' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {savingSettingKey === item.key ? '...' : active ? 'ON' : 'OFF'}
                </span>
              </button>
            );
          })}
          {isGm && overlay && (
            <button
              type="button"
              disabled={savingGlobalLock}
              onClick={() => void handleToggleGlobalMoveLock()}
              className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition ${
                overlay.room_v2.global_move_locked
                  ? 'border-red-500/40 bg-red-500/10'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-zinc-100">
                  Travar movimento global (V2)
                </p>
                {!compact && (
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Impede todos os jogadores de mover tokens no mapa.
                  </p>
                )}
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  overlay.room_v2.global_move_locked
                    ? 'bg-red-400 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {savingGlobalLock
                  ? '...'
                  : overlay.room_v2.global_move_locked
                    ? 'ON'
                    : 'OFF'}
              </span>
            </button>
          )}
        </div>
      </section>
    );
  }

  function renderParticipantsCard(compact = false) {
    return (
      <section
        className={`rounded-2xl border border-zinc-800 bg-zinc-900/70 ${
          compact ? 'p-4' : 'p-5'
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
            <Users className="h-4 w-4 text-amber-400" />
            Participantes ({participants.length})
          </h2>
          <span className="text-xs text-zinc-500">
            Você: <strong className="text-zinc-200">{me.nick}</strong>
          </span>
        </div>

        <ul className="space-y-2">
          {participants.map((p) => (
            <li
              key={p.id}
              className={`flex items-center justify-between rounded-xl border px-3 py-2 text-sm ${
                p.id === me.id
                  ? 'border-amber-500/40 bg-amber-500/5'
                  : 'border-zinc-800 bg-zinc-950/60'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                <span className="font-medium text-zinc-100">{p.nick}</span>
                {p.role === 'gm' && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                    <Crown className="h-3 w-3" />
                    Mestre
                  </span>
                )}
              </div>
              {p.has_pin && (
                <span
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400"
                  title="Protegido com PIN"
                >
                  <Shield className="h-3 w-3" />
                  PIN
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
    );
  }

  function renderAlliesCard() {
    return (
      <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
        <h2 className="text-sm font-bold text-zinc-100">
          Aliados na Mesa ({visibleAllies.length})
        </h2>

        {visibleAllies.length === 0 ? (
          <p className="text-xs text-zinc-400">Nenhum outro jogador na sala ainda.</p>
        ) : (
          <ul className="space-y-2.5">
            {visibleAllies.map((ally) => {
              const canInspect = ally.inspectable !== false;
              return (
                <li
                  key={ally.participant_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3"
                >
                  <div className="flex items-center gap-3">
                    {ally.portrait_url ? (
                      <img
                        src={ally.portrait_url}
                        alt={ally.char_name || ally.nick}
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    ) : (
                      <span
                        className="flex h-10 w-10 items-center justify-center rounded-full text-xs font-black text-zinc-950"
                        style={{ backgroundColor: ally.color }}
                      >
                        {(ally.char_name || ally.nick).slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <div>
                      <p className="text-sm font-semibold text-zinc-100">
                        {ally.char_name || ally.nick}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {ally.stand_name || 'Stand oculto'} • {ally.nick}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {room.settings.show_ally_health && ally.health_state && (
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${HEALTH_BADGE_CLASS[ally.health_state]}`}
                      >
                        {getHealthLabelPt(ally.health_state)}
                      </span>
                    )}

                    {canInspect ? (
                      <button
                        type="button"
                        onClick={() => {
                          setVisibilityError(null);
                          setInspectRef({ kind: 'ally', participantId: ally.participant_id });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Checar
                      </button>
                    ) : (
                      <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-500">
                        Oculto
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  function renderCharacterCard(ch: Character, opts?: { highlightSelf?: boolean; compact?: boolean }) {
    const owner = participantsById.get(ch.participant_id);
    const health = getHealthLabel(ch.wounds);
    const isActiveInSplit = effectiveMode === 'split' && selectedCharId === ch.id;

    return (
      <article
        key={ch.id}
        className={`space-y-3 rounded-2xl border p-4 ${
          opts?.highlightSelf
            ? 'border-amber-500/40 bg-amber-500/5'
            : isActiveInSplit
              ? 'border-sky-500/50 bg-sky-500/5'
              : 'border-zinc-800 bg-zinc-900/70'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: owner?.color || '#7c3aed' }}
              />
              <h3 className="text-sm font-bold text-zinc-100">
                {ch.core_data.char_name || owner?.nick || 'Sem nome'}
              </h3>
              {opts?.highlightSelf && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                  Meu Personagem
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400">
              Stand:{' '}
              <span className="text-amber-300">{ch.core_data.stand_name || 'Não definido'}</span>
              {owner && !opts?.highlightSelf ? ` • ${owner.nick}` : ''}
            </p>
          </div>

          <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold text-zinc-300">
            {LOCK_LABELS[ch.lock_status]}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${HEALTH_BADGE_CLASS[health]}`}
          >
            <HeartPulse className="h-3 w-3" />
            {getHealthLabelPt(health)}
          </span>
          <span className="rounded-full border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-[11px] font-semibold text-purple-300">
            Kakugo: {ch.kakugo}/{rulesConfig.kakugo_max}
          </span>
          {Boolean(ch.optional_data?.stand_hidden_from_owner) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-purple-400/50 bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-200">
              <EyeOff className="h-3 w-3" />
              Stand Oculto
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              if (opts?.highlightSelf && effectiveMode === 'split') {
                setSelectedCharId(null);
              } else {
                setSelectedCharId(ch.id);
              }
            }}
            className="flex-1 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300"
          >
            {opts?.highlightSelf && effectiveMode === 'split' ? 'Focar Minha Ficha' : 'Abrir Ficha'}
          </button>

          <button
            type="button"
            onClick={() => openCharacterDossier(ch)}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
            title="Checar dossiê e visibilidade"
          >
            <Eye className="h-3.5 w-3.5" />
            Dossiê
          </button>

          <button
            type="button"
            disabled={quickLockId === ch.id}
            onClick={() => void handleQuickLock(ch)}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-300 transition hover:border-zinc-500 disabled:opacity-50"
            title={ch.lock_status === 'locked' ? 'Destravar ficha' : 'Travar ficha'}
          >
            {quickLockId === ch.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : ch.lock_status === 'locked' ? (
              <Unlock className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5" />
            )}
            {ch.lock_status === 'locked' ? 'Liberar' : 'Travar'}
          </button>
        </div>
      </article>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
        <div
          className={`mx-auto flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
            effectiveMode === 'split' ? 'max-w-360' : 'max-w-6xl'
          }`}
        >
          <div>
            <h1 className="text-base font-bold text-zinc-50">{room.name}</h1>
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-amber-300 transition hover:bg-zinc-700"
                title="Copiar código da sala"
              >
                {room.code}
                {copied ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
              <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-zinc-300">
                {MODE_LABELS[room.mode]}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isGm && (
              <div
                className="inline-flex rounded-lg border border-zinc-700 bg-zinc-900 p-0.5"
                role="group"
                aria-label="Alternar interface Mestre e Jogador"
              >
                <button
                  type="button"
                  onClick={() => changeGmMode('gm')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    gmMode === 'gm'
                      ? 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Crown className="h-3 w-3" />
                  Mestre
                </button>
                <button
                  type="button"
                  onClick={() => changeGmMode('player')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    gmMode === 'player'
                      ? 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  Jogador
                </button>
                <button
                  type="button"
                  onClick={() => changeGmMode('split')}
                  className={`hidden items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition xl:inline-flex ${
                    gmMode === 'split'
                      ? 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                  title="Jogar e mestrar lado a lado"
                >
                  <LayoutPanelLeft className="h-3 w-3" />
                  Lado a Lado
                </button>
              </div>
            )}

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                realtimeStatus === 'connected'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : realtimeStatus === 'error'
                    ? 'border-red-500/40 bg-red-500/10 text-red-300'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-400'
              }`}
            >
              {realtimeStatus === 'connected' ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              {realtimeStatus === 'connected'
                ? 'Ao vivo'
                : realtimeStatus === 'connecting'
                  ? 'Conectando'
                  : realtimeStatus === 'error'
                    ? 'Erro Realtime'
                    : 'Offline'}
            </span>

            <button
              type="button"
              onClick={() => void handleRefreshVoid()}
              disabled={isLoading}
              className="rounded-lg border border-zinc-700 bg-zinc-900 p-2 text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:opacity-50"
              title="Atualizar sala"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={leaveRoom}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition hover:border-red-500/50 hover:text-red-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sair
            </button>
          </div>
        </div>

        <div
          className={`mx-auto flex flex-wrap gap-1 px-4 pb-2.5 ${
            effectiveMode === 'split' ? 'max-w-360' : 'max-w-6xl'
          }`}
        >
          <button
            type="button"
            onClick={() => setView('main')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              view === 'main'
                ? 'bg-zinc-800 text-amber-300'
                : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            {effectiveMode === 'player' ? 'Minha Ficha' : `Fichas (${all_characters.length})`}
          </button>

          <button
            type="button"
            onClick={() => setView('board')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              view === 'board'
                ? 'bg-zinc-800 text-amber-300'
                : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
            Tabuleiro
          </button>

          {isGm && (
            <>
              <button
                type="button"
                onClick={() => setView('studio')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  view === 'studio'
                    ? 'bg-zinc-800 text-amber-300'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                <Wrench className="h-3.5 w-3.5" />
                Estúdio
              </button>

              <button
                type="button"
                onClick={() => setView('rules')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  view === 'rules'
                    ? 'bg-zinc-800 text-amber-300'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Regras & Presets
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setView('table')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              view === 'table'
                ? 'bg-zinc-800 text-amber-300'
                : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            {effectiveMode === 'player'
              ? `Mesa & Aliados (${visibleAllies.length})`
              : 'Mesa & Opções'}
          </button>
        </div>
      </header>

      <main
        className={`mx-auto space-y-5 px-4 py-6 ${
          effectiveMode === 'split' || view === 'board' ? 'max-w-360' : 'max-w-6xl'
        }`}
      >
        {(error || actionError) && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{actionError || error}</span>
          </div>
        )}

        {isGm && effectiveMode === 'player' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2 text-xs text-amber-200">
            <span className="inline-flex items-center gap-1.5">
              <Crown className="h-3.5 w-3.5 text-amber-400" />
              Interface de Jogador ativa — você continua com privilégios totais de Mestre.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => changeGmMode('split')}
                className="hidden rounded-lg border border-amber-500/40 bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/15 xl:inline-flex"
              >
                Abrir Lado a Lado
              </button>
              <button
                type="button"
                onClick={() => changeGmMode('gm')}
                className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300"
              >
                Painel Mestre
              </button>
            </div>
          </div>
        )}

        {view === 'board' && (
          <BoardPage
            creds={creds}
            me={me}
            isGm={isGm}
            room={room}
            overlay={overlay}
            scenes={snapshot.all_scenes}
            activeScene={snapshot.active_scene}
            tokens={snapshot.tokens}
            templates={snapshot.entity_templates}
            customClocks={snapshot.custom_clocks}
            combatState={snapshot.combat_state}
            conditions={snapshot.conditions}
            rollLogs={snapshot.roll_logs}
            prompts={snapshot.prompts}
            myCharacter={ownCharacter}
            allCharacters={isGm ? all_characters : []}
            allySummaries={snapshot.ally_summaries}
            participants={participants}
            rulesConfig={rulesConfig}
            onRefresh={handleRefreshVoid}
            onRoomUpdated={handleRoomUpdated}
            onOverlayUpdated={setOverlay}
            onTokenUpdated={handleTokenUpdated}
            onCharacterUpdated={handleCharacterSaved}
            onOpenStudio={isGm ? () => setView('studio') : undefined}
          />
        )}

        {view === 'studio' && isGm && (
           <SceneStudio
             creds={creds}
             roomId={room.id}
             scenes={snapshot.all_scenes}
             activeSceneId={room.active_scene_id}
             room={room}
             templates={snapshot.entity_templates}
             tokens={snapshot.tokens}
             tokensV2={overlay?.tokens_v2}
             characters={all_characters}
             customClocks={snapshot.custom_clocks}
             conditions={snapshot.conditions}
             rulePresets={rulePresets}
             rulesConfig={rulesConfig}
             onRefresh={handleRefreshVoid}
             onOpenBoard={() => setView('board')}
             onRoomUpdated={handleRoomUpdated}
             onRulesConfigUpdated={handleRulesConfigUpdated}
             onTokenUpdated={handleTokenUpdated}
           />
         )}

         
        {view === 'rules' && isGm && (
          <RulesPresetsPanel
            creds={creds}
            room={room}
            presets={rulePresets}
            onRoomUpdated={handleRoomUpdated}
            onRulesConfigUpdated={handleRulesConfigUpdated}
            onPresetsRefresh={handleRefreshVoid}
          />
        )}

        {effectiveMode === 'split' && view === 'main' && (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-4">
              {selectedCharacter && selectedCharacter.participant_id !== me.id ? (
                <CharacterSheet
                  character={selectedCharacter}
                  ownerNick={participantsById.get(selectedCharacter.participant_id)?.nick}
                  ownerColor={participantsById.get(selectedCharacter.participant_id)?.color}
                  role={me.role}
                  isOwner={false}
                  settings={room.settings}
                  rulesConfig={rulesConfig}
                  creds={creds}
                  onSaved={handleCharacterSaved}
                  onBack={() => setSelectedCharId(null)}
                />
              ) : (
                renderOwnSheet()
              )}
            </div>

            <aside className="space-y-4">
              <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-1.5 text-sm font-bold text-zinc-100">
                    <Crown className="h-4 w-4 text-amber-400" />
                    Painel Mestre ({otherCharacters.length})
                  </h2>
                  {selectedCharacter && selectedCharacter.participant_id !== me.id && (
                    <button
                      type="button"
                      onClick={() => setSelectedCharId(null)}
                      className="text-[11px] font-semibold text-amber-300 hover:underline"
                    >
                      Minha Ficha
                    </button>
                  )}
                </div>

                {!ownCharacter && renderCreateGmpcCard(true)}

                {otherCharacters.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    Nenhum jogador entrou ainda. Código:{' '}
                    <strong className="font-mono text-amber-300">{room.code}</strong>
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {otherCharacters.map((ch) => renderCharacterCard(ch, { compact: true }))}
                  </div>
                )}
              </section>

              {renderRoomSettingsCard(true)}
              {renderParticipantsCard(true)}
            </aside>
          </div>
        )}

        {effectiveMode === 'split' && view === 'table' && (
          <div className="grid gap-5 md:grid-cols-2">
            {renderParticipantsCard(false)}
            {renderRoomSettingsCard(false)}
          </div>
        )}

        {effectiveMode === 'player' && (
          <>
            {view === 'main' && renderOwnSheet()}
            {view === 'table' && (
              <div className="grid gap-5 md:grid-cols-2">
                {renderParticipantsCard(false)}
                {renderAlliesCard()}
                {isGm && <div className="md:col-span-2">{renderRoomSettingsCard(false)}</div>}
              </div>
            )}
          </>
        )}

        {effectiveMode === 'gm' && (
          <>
            {view === 'main' &&
              (selectedCharacter ? (
                <CharacterSheet
                  character={selectedCharacter}
                  ownerNick={participantsById.get(selectedCharacter.participant_id)?.nick}
                  ownerColor={participantsById.get(selectedCharacter.participant_id)?.color}
                  role={me.role}
                  isOwner={selectedCharacter.participant_id === me.id}
                  settings={room.settings}
                  rulesConfig={rulesConfig}
                  creds={creds}
                  onSaved={handleCharacterSaved}
                  onBack={() => setSelectedCharId(null)}
                />
              ) : (
                <div className="space-y-5">
                  {ownCharacter
                    ? renderCharacterCard(ownCharacter, { highlightSelf: true })
                    : renderCreateGmpcCard(false)}

                  <section className="space-y-4">
                    <h2 className="text-sm font-bold text-zinc-100">
                      Fichas dos Jogadores ({otherCharacters.length})
                    </h2>

                    {otherCharacters.length === 0 ? (
                      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 text-sm text-zinc-400">
                        Nenhum jogador entrou ainda. Compartilhe o código{' '}
                        <strong className="font-mono text-amber-300">{room.code}</strong> para que
                        as fichas apareçam aqui automaticamente.
                      </div>
                    ) : (
                      <div className="grid gap-4 md:grid-cols-2">
                        {otherCharacters.map((ch) => renderCharacterCard(ch))}
                      </div>
                    )}
                  </section>
                </div>
              ))}

            {view === 'table' && (
              <div className="grid gap-5 md:grid-cols-2">
                {renderParticipantsCard(false)}
                {renderRoomSettingsCard(false)}
              </div>
            )}
          </>
        )}
      </main>

      <DiceRollOverlay
        roomId={room.id}
        rollLogs={snapshot.roll_logs}
        rulesConfig={rulesConfig}
      />

      <InspectCardModal
        target={inspectTarget}
        onClose={() => {
          setInspectRef(null);
          setInspectAsPlayer(false);
          setVisibilityError(null);
        }}
        footerSlot={
          isGm && inspectedCharacter && inspectRef?.kind === 'character' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-zinc-400">
                  Visualização do card
                </span>
                <div className="inline-flex rounded-lg border border-zinc-700 bg-zinc-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setInspectAsPlayer(false)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      !inspectAsPlayer
                        ? 'bg-amber-400 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    Visão Mestre
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectAsPlayer(true)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      inspectAsPlayer
                        ? 'bg-amber-400 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    Prévia Jogador
                  </button>
                </div>
              </div>

              {visibilityError && (
                <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
                  {visibilityError}
                </p>
              )}

              <VisibilityControls
                mode="character"
                value={inspectedCharacter.visibility_config}
                saving={savingVisibilityId === inspectedCharacter.id}
                onChange={(patch) => void handleSetCharacterVisibility(inspectedCharacter, patch)}
              />
            </div>
          ) : undefined
        }
      />
    </div>
  );
}