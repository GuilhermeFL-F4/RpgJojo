import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Backpack,
  BookOpen,
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  Flame,
  ImagePlus,
  Loader2,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  User,
} from 'lucide-react';
import type {
  Character,
  CharacterCoreData,
  CharacterOptionalData,
  HumanStatKey,
  LockStatus,
  ParticipantRole,
  PocketItem,
  RankValue,
  ReflexDamage,
  RoomRulesConfig,
  RoomSettings,
  StandStatKey,
  StandStats,
  SubStandData,
  TacticalApplication,
  WoundsSchema,
  WoundsState,
  ZoneKey,
} from '../../types';
import { resolveRulesConfig } from '../../lib/rulesConfig';
import { api, type CharacterPatch, type SessionCreds } from '../../lib/supabase';
import { ALL_RANKS, validateHumanStats } from '../../lib/rules/dice';
import {
  canEditField,
  canFinalizeCharacter,
  canGrantKakugo,
} from '../../lib/rules/permissions';
import {
  WOUND_PRESETS,
  createWoundsFromSchema,
  getBaseDamage,
} from '../../lib/rules/wounds';
import { StandRadarChart } from './StandRadarChart';
import { WoundTrack } from './WoundTrack';
import { Turn2Importer, type Turn2ApplyPayload } from './Turn2Importer';
import { ImageUploadField } from '../../components/ImageUploadField';

type SheetTab = 'overview' | 'combat' | 'details';

interface CharacterSheetProps {
  character: Character;
  ownerNick?: string;
  ownerColor?: string;
  role: ParticipantRole;
  isOwner: boolean;
  settings: RoomSettings;
  rulesConfig?: Partial<RoomRulesConfig> | null;
  creds: SessionCreds;
  onSaved: (updated: Character) => void;
  onBack?: () => void;
}

const DEFAULT_STATS: StandStats = {
  poder: 'C',
  velocidade: 'C',
  alcance: 'D',
  durabilidade: 'C',
  precisao: 'C',
  potencial: 'B',
};

const ZONE_OPTIONS: ReadonlyArray<{ value: ZoneKey; label: string }> = [
  { value: 'colado', label: 'Colado (~2m)' },
  { value: 'perto', label: 'Perto (~10m)' },
  { value: 'medio', label: 'Médio (~50m)' },
  { value: 'longe', label: 'Longe (100m+ / km)' },
];

const REFLEX_OPTIONS: ReadonlyArray<{ value: ReflexDamage; label: string }> = [
  { value: 'sim', label: 'Sim (1:1)' },
  { value: 'parcial', label: 'Parcial / Reduzido' },
  { value: 'nao', label: 'Não / Imune' },
];

const HUMAN_FIELDS: ReadonlyArray<{ key: HumanStatKey; label: string }> = [
  { key: 'fisico', label: 'Físico' },
  { key: 'mente', label: 'Mente' },
  { key: 'presenca', label: 'Presença' },
];

const STAND_FIELDS: ReadonlyArray<{ key: StandStatKey; label: string }> = [
  { key: 'poder', label: 'Poder Destrutivo' },
  { key: 'velocidade', label: 'Velocidade' },
  { key: 'alcance', label: 'Alcance' },
  { key: 'durabilidade', label: 'Durabilidade' },
  { key: 'precisao', label: 'Precisão' },
  { key: 'potencial', label: 'Potencial' },
];

const STAND_ONLY_OPTIONAL_FIELDS: ReadonlySet<string> = new Set([
  'stand_art_url',
  'musical_reference',
  'stand_cry',
  'trigger',
  'limits',
  'tactical_applications',
  'sub_stand',
  'stand_hidden_from_owner',
]);

const LOCK_LABELS: Record<LockStatus, string> = {
  draft: 'Rascunho',
  locked: 'Travada',
  unlocked: 'Liberada',
};

const LOCK_STYLES: Record<LockStatus, string> = {
  draft: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  locked: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  unlocked: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
};

function normalizeCore(raw?: Partial<CharacterCoreData>): CharacterCoreData {
  const stats: StandStats = {
    poder: raw?.stats?.poder ?? DEFAULT_STATS.poder,
    velocidade: raw?.stats?.velocidade ?? DEFAULT_STATS.velocidade,
    alcance: raw?.stats?.alcance ?? DEFAULT_STATS.alcance,
    durabilidade: raw?.stats?.durabilidade ?? DEFAULT_STATS.durabilidade,
    precisao: raw?.stats?.precisao ?? DEFAULT_STATS.precisao,
    potencial: raw?.stats?.potencial ?? DEFAULT_STATS.potencial,
  };

  return {
    char_name: raw?.char_name ?? '',
    human_stats: {
      fisico: raw?.human_stats?.fisico ?? 2,
      mente: raw?.human_stats?.mente ?? 2,
      presenca: raw?.human_stats?.presenca ?? 2,
    },
    stand_name: raw?.stand_name ?? '',
    morphology: raw?.morphology ?? '',
    era: raw?.era ?? '',
    max_zone: raw?.max_zone ?? 'colado',
    reflex_damage: raw?.reflex_damage ?? 'sim',
    stats,
    stat_anchors: raw?.stat_anchors ? { ...raw.stat_anchors } : {},
    base_damage: raw?.base_damage ?? getBaseDamage(stats.poder),
    main_ability_name: raw?.main_ability_name ?? '',
    main_ability_summary: raw?.main_ability_summary ?? '',
  };
}

function normalizeWounds(
  raw?: Partial<WoundsState>,
  defaultSchema: WoundsSchema = WOUND_PRESETS.standard,
): WoundsState {
  const fallback = createWoundsFromSchema(defaultSchema);
  return {
    light: Array.isArray(raw?.light) ? [...raw.light] : fallback.light,
    moderate: Array.isArray(raw?.moderate) ? [...raw.moderate] : fallback.moderate,
    severe: Array.isArray(raw?.severe) ? [...raw.severe] : fallback.severe,
    out: Boolean(raw?.out),
    ...(raw?.notes !== undefined ? { notes: raw.notes } : {}),
  };
}

function normalizeOptional(raw?: CharacterOptionalData): CharacterOptionalData {
  if (!raw) return {};
  return {
    ...raw,
    tactical_applications: Array.isArray(raw.tactical_applications)
      ? raw.tactical_applications.map((item) => ({ ...item }))
      : undefined,
    sub_stand: raw.sub_stand
      ? {
          ...raw.sub_stand,
          ...(raw.sub_stand.stats ? { stats: { ...raw.sub_stand.stats } } : {}),
        }
      : null,
  };
}

function normalizePocket(raw?: PocketItem[]): PocketItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({ ...item }));
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function clampHuman(raw: string, min: number, max: number): number {
  const n = Number(raw);
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function CharacterSheet({
  character,
  ownerNick,
  ownerColor,
  role,
  isOwner,
  settings,
  rulesConfig,
  creds,
  onSaved,
  onBack,
}: CharacterSheetProps) {
  const isGm = role === 'gm';
  const canGrant = canGrantKakugo(role);

  const cfg = useMemo(() => resolveRulesConfig(rulesConfig), [rulesConfig]);
  const humanMin = cfg.human_stats_min;
  const humanMax = cfg.human_stats_max;
  const humanRequiredSum = cfg.human_stats_sum;
  const kakugoMax = cfg.kakugo_max;
  const initialKakugoMax = Math.min(cfg.initial_kakugo_max, cfg.kakugo_max);

  const [tab, setTab] = useState<SheetTab>('overview');
  const [showImporter, setShowImporter] = useState(false);

  const [coreDraft, setCoreDraft] = useState<CharacterCoreData>(() =>
    normalizeCore(character.core_data),
  );
  const [optionalDraft, setOptionalDraft] = useState<CharacterOptionalData>(() =>
    normalizeOptional(character.optional_data),
  );
  const [woundsDraft, setWoundsDraft] = useState<WoundsState>(() =>
    normalizeWounds(character.wounds, cfg.default_wounds_schema),
  );
  const [kakugoDraft, setKakugoDraft] = useState<number>(character.kakugo ?? 0);
  const [pocketDraft, setPocketDraft] = useState<PocketItem[]>(() =>
    normalizePocket(character.pocket_items),
  );
  const [notesDraft, setNotesDraft] = useState<string>(character.campaign_notes ?? '');

  // Novo item no bolso
  const [newItemName, setNewItemName] = useState('');
  const [newItemNote, setNewItemNote] = useState('');

  // Ajuste de Kakugo (exclusivo Mestre)
  const [kakugoReason, setKakugoReason] = useState('');
  const [isAdjustingKakugo, setIsAdjustingKakugo] = useState(false);
  const [isChangingLock, setIsChangingLock] = useState(false);
  const [isTogglingStandHidden, setIsTogglingStandHidden] = useState(false);

  const standHiddenFromOwner = Boolean(character.optional_data?.stand_hidden_from_owner);
  const hideStandForViewer = !isGm && standHiddenFromOwner;

  const [isSaving, setIsSaving] = useState(false);
  const [savingMediaKey, setSavingMediaKey] = useState<'portrait_url' | 'stand_art_url' | null>(
    null,
  );
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'error' | 'info';
    text: string;
  } | null>(null);

  const baselineCore = useMemo(() => normalizeCore(character.core_data), [character.core_data]);
  const baselineOptional = useMemo(
    () => normalizeOptional(character.optional_data),
    [character.optional_data],
  );
  const baselineWounds = useMemo(
    () => normalizeWounds(character.wounds, cfg.default_wounds_schema),
    [character.wounds, cfg.default_wounds_schema],
  );
  const baselinePocket = useMemo(
    () => normalizePocket(character.pocket_items),
    [character.pocket_items],
  );
  const baselineNotes = character.campaign_notes ?? '';

  const allow = (fieldKey: string) =>
    canEditField({
      role,
      isOwner,
      lockStatus: character.lock_status,
      fieldKey,
      settings,
    });

  const canEditDynamic = isGm || isOwner;
  const canEditAnyCore =
    allow('char_name') || allow('stand_name') || allow('stats') || allow('main_ability_summary');
  const canEditPlayerInitialKakugo = !isGm && isOwner && character.lock_status !== 'locked';

  const isDirty = useMemo(() => {
    const coreChanged = !sameJson(coreDraft, baselineCore);
    const optChanged = !sameJson(optionalDraft, baselineOptional);
    const woundsChanged = !sameJson(woundsDraft, baselineWounds);
    const pocketChanged = !sameJson(pocketDraft, baselinePocket);
    const notesChanged = notesDraft !== baselineNotes;
    const kakugoChanged = canEditPlayerInitialKakugo && kakugoDraft !== character.kakugo;
    return coreChanged || optChanged || woundsChanged || pocketChanged || notesChanged || kakugoChanged;
  }, [
    coreDraft,
    baselineCore,
    optionalDraft,
    baselineOptional,
    woundsDraft,
    baselineWounds,
    pocketDraft,
    baselinePocket,
    notesDraft,
    baselineNotes,
    canEditPlayerInitialKakugo,
    kakugoDraft,
    character.kakugo,
  ]);

  // Troca de ficha (Mestre selecionando outro jogador)
  useEffect(() => {
    setCoreDraft(normalizeCore(character.core_data));
    setOptionalDraft(normalizeOptional(character.optional_data));
    setWoundsDraft(normalizeWounds(character.wounds, cfg.default_wounds_schema));
    setKakugoDraft(character.kakugo ?? 0);
    setPocketDraft(normalizePocket(character.pocket_items));
    setNotesDraft(character.campaign_notes ?? '');
    setShowImporter(false);
    setFeedback(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.id]);

  // Atualiza Kakugo em tempo real (ajustes do Mestre / gastos externos)
  useEffect(() => {
    if (!canEditPlayerInitialKakugo || kakugoDraft === character.kakugo) {
      setKakugoDraft(character.kakugo ?? 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.kakugo, character.lock_status]);

  // Sincroniza outros campos quando o servidor muda e não há rascunho pendente
  useEffect(() => {
    if (isDirty) return;
    setCoreDraft(normalizeCore(character.core_data));
    setOptionalDraft(normalizeOptional(character.optional_data));
    setWoundsDraft(normalizeWounds(character.wounds, cfg.default_wounds_schema));
    setPocketDraft(normalizePocket(character.pocket_items));
    setNotesDraft(character.campaign_notes ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.updated_at]);

  function handleDiscard() {
    setCoreDraft(baselineCore);
    setOptionalDraft(baselineOptional);
    setWoundsDraft(baselineWounds);
    setKakugoDraft(character.kakugo ?? 0);
    setPocketDraft(baselinePocket);
    setNotesDraft(baselineNotes);
    setFeedback(null);
  }

  function updateCore<K extends keyof CharacterCoreData>(key: K, value: CharacterCoreData[K]) {
    setCoreDraft((prev) => ({ ...prev, [key]: value }));
  }

  function updateStandStat(key: StandStatKey, rank: RankValue) {
    setCoreDraft((prev) => {
      const nextStats = { ...prev.stats, [key]: rank };
      return {
        ...prev,
        stats: nextStats,
        base_damage: key === 'poder' ? getBaseDamage(rank) : prev.base_damage,
      };
    });
  }

  function updateAnchor(key: StandStatKey, value: string) {
    setCoreDraft((prev) => {
      const nextAnchors = { ...prev.stat_anchors };
      if (value.trim()) {
        nextAnchors[key] = value;
      } else {
        delete nextAnchors[key];
      }
      return { ...prev, stat_anchors: nextAnchors };
    });
  }

  function updateOptional<K extends keyof CharacterOptionalData>(
    key: K,
    value: CharacterOptionalData[K],
  ) {
    setOptionalDraft((prev) => ({ ...prev, [key]: value }));
  }

  async function handleMediaChange(
    key: 'portrait_url' | 'stand_art_url',
    nextUrl: string | null,
  ) {
    if (!allow(key)) return;
    setOptionalDraft((prev) => ({ ...prev, [key]: nextUrl }));
    setSavingMediaKey(key);
    setFeedback(null);
    try {
      const updated = await api.saveCharacter(
        creds,
        character.participant_id,
        { optional_data: { [key]: nextUrl } },
        false,
      );
      onSaved(updated);
      setFeedback({
        tone: 'ok',
        text: nextUrl ? 'Imagem enviada e salva na ficha.' : 'Imagem removida da ficha.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar imagem na ficha.',
      });
    } finally {
      setSavingMediaKey(null);
    }
  }

  function updateTacticalApp(index: number, patch: Partial<TacticalApplication>) {
    setOptionalDraft((prev) => {
      const list = [...(prev.tactical_applications ?? [])];
      list[index] = { ...list[index], ...patch };
      return { ...prev, tactical_applications: list };
    });
  }

  function addTacticalApp() {
    setOptionalDraft((prev) => ({
      ...prev,
      tactical_applications: [
        ...(prev.tactical_applications ?? []),
        { title: '', description: '' },
      ],
    }));
  }

  function removeTacticalApp(index: number) {
    setOptionalDraft((prev) => ({
      ...prev,
      tactical_applications: (prev.tactical_applications ?? []).filter((_, idx) => idx !== index),
    }));
  }

  function updateSubStand(patch: Partial<SubStandData>) {
    setOptionalDraft((prev) => {
      const current: SubStandData = prev.sub_stand ?? { name: '', summary: '' };
      return { ...prev, sub_stand: { ...current, ...patch } };
    });
  }

  function updateSubStandStat(key: StandStatKey, value: string) {
    setOptionalDraft((prev) => {
      const current: SubStandData = prev.sub_stand ?? { name: '', summary: '' };
      const nextStats: Partial<StandStats> = { ...(current.stats ?? {}) };
      if (!value) {
        delete nextStats[key];
      } else {
        nextStats[key] = value as RankValue;
      }
      return {
        ...prev,
        sub_stand: {
          ...current,
          stats: nextStats,
        },
      };
    });
  }

  function handleAddPocketItem() {
    const cleanName = newItemName.trim();
    if (!cleanName || !canEditDynamic) return;
    setPocketDraft((prev) => [
      ...prev,
      {
        name: cleanName,
        ...(newItemNote.trim() ? { note: newItemNote.trim() } : {}),
      },
    ]);
    setNewItemName('');
    setNewItemNote('');
  }

  function handleRemovePocketItem(index: number) {
    if (!canEditDynamic) return;
    setPocketDraft((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handleUpdatePocketItem(index: number, patch: Partial<PocketItem>) {
    if (!canEditDynamic) return;
    setPocketDraft((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  }

  function handleApplyImport(payload: Turn2ApplyPayload) {
    setCoreDraft((prev) => {
      const mergedStats: StandStats = payload.corePatch.stats
        ? { ...prev.stats, ...payload.corePatch.stats }
        : prev.stats;
      const mergedAnchors = payload.corePatch.stat_anchors
        ? { ...prev.stat_anchors, ...payload.corePatch.stat_anchors }
        : prev.stat_anchors;

      return {
        ...prev,
        ...payload.corePatch,
        human_stats: payload.corePatch.human_stats ?? prev.human_stats,
        stats: mergedStats,
        stat_anchors: mergedAnchors,
        base_damage: payload.corePatch.base_damage ?? getBaseDamage(mergedStats.poder),
      };
    });

    setOptionalDraft((prev) => ({
      ...prev,
      ...payload.optionalPatch,
    }));

    if (payload.detectedKakugo !== null && canEditPlayerInitialKakugo) {
      setKakugoDraft(Math.min(initialKakugoMax, Math.max(0, payload.detectedKakugo)));
    }

    setShowImporter(false);
    setTab('overview');
    setFeedback({
      tone: 'info',
      text: 'Dados do Turno 2 aplicados ao rascunho. Revise e clique em "Salvar Alterações" ou "Finalizar e Travar".',
    });
  }

  function buildPermittedPatch(includeAllForFinalize: boolean): CharacterPatch {
    const patch: CharacterPatch = {};

    const corePatch: Partial<CharacterCoreData> = {};
    let hasCore = false;

    const assignCore = <K extends keyof CharacterCoreData>(
      key: K,
      nextValue: CharacterCoreData[K],
      prevValue: CharacterCoreData[K],
    ) => {
      if (!allow(key)) return;
      if (includeAllForFinalize || !sameJson(nextValue, prevValue)) {
        corePatch[key] = nextValue;
        hasCore = true;
      }
    };

    assignCore('char_name', coreDraft.char_name.trim(), baselineCore.char_name);
    assignCore('human_stats', coreDraft.human_stats, baselineCore.human_stats);
    assignCore('era', coreDraft.era.trim(), baselineCore.era);
    if (!hideStandForViewer) {
      assignCore('stand_name', coreDraft.stand_name.trim(), baselineCore.stand_name);
      assignCore('morphology', coreDraft.morphology.trim(), baselineCore.morphology);
      assignCore('max_zone', coreDraft.max_zone, baselineCore.max_zone);
      assignCore('reflex_damage', coreDraft.reflex_damage, baselineCore.reflex_damage);
      assignCore('stats', coreDraft.stats, baselineCore.stats);
      assignCore('stat_anchors', coreDraft.stat_anchors, baselineCore.stat_anchors);
      assignCore('base_damage', getBaseDamage(coreDraft.stats.poder), baselineCore.base_damage);
      assignCore(
        'main_ability_name',
        coreDraft.main_ability_name.trim(),
        baselineCore.main_ability_name,
      );
      assignCore(
        'main_ability_summary',
        coreDraft.main_ability_summary.trim(),
        baselineCore.main_ability_summary,
      );
    }

    if (hasCore) {
      patch.core_data = corePatch;
    }

    const optPatch: Partial<CharacterOptionalData> = {};
    let hasOpt = false;
    const allOptKeys = Array.from(
      new Set([...Object.keys(baselineOptional), ...Object.keys(optionalDraft)]),
    );

    for (const key of allOptKeys) {
      if (hideStandForViewer && STAND_ONLY_OPTIONAL_FIELDS.has(key)) continue;
      if (!isGm && key === 'stand_hidden_from_owner') continue;
      if (!allow(key)) continue;
      const nextVal = optionalDraft[key];
      const prevVal = baselineOptional[key];
      if (!sameJson(nextVal, prevVal)) {
        optPatch[key] = nextVal;
        hasOpt = true;
      }
    }

    if (hasOpt) {
      patch.optional_data = optPatch;
    }

    if (canEditDynamic) {
      if (includeAllForFinalize || !sameJson(woundsDraft, baselineWounds)) {
        patch.wounds = woundsDraft;
      }
      if (includeAllForFinalize || !sameJson(pocketDraft, baselinePocket)) {
        patch.pocket_items = pocketDraft;
      }
      if (includeAllForFinalize || notesDraft !== baselineNotes) {
        patch.campaign_notes = notesDraft;
      }
    }

    if (canEditPlayerInitialKakugo && (includeAllForFinalize || kakugoDraft !== character.kakugo)) {
      patch.kakugo = Math.min(initialKakugoMax, Math.max(0, kakugoDraft));
    }

    return patch;
  }

  async function handleSave(finalizeLock = false) {
    if (isSaving) return;

    if (finalizeLock) {
      const check = canFinalizeCharacter(coreDraft, kakugoDraft, role, cfg);
      if (!check.ready) {
        const parts: string[] = [];
        if (check.missingFields.length > 0) {
          parts.push(`Faltam: ${check.missingFields.join(', ')}.`);
        }
        if (check.errors.length > 0) {
          parts.push(check.errors.join(' '));
        }
        setFeedback({ tone: 'error', text: parts.join(' ') });
        return;
      }
    } else if (allow('human_stats') && !sameJson(coreDraft.human_stats, baselineCore.human_stats)) {
      const hCheck = validateHumanStats(coreDraft.human_stats, cfg);
      if (!hCheck.valid && hCheck.error) {
        setFeedback({ tone: 'error', text: hCheck.error });
        return;
      }
    }

    const patch = buildPermittedPatch(finalizeLock);
    if (!finalizeLock && Object.keys(patch).length === 0) {
      setFeedback({ tone: 'info', text: 'Nenhuma alteração pendente para salvar.' });
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      const updated = await api.saveCharacter(
        creds,
        character.participant_id,
        patch,
        finalizeLock,
      );
      setCoreDraft(normalizeCore(updated.core_data));
      setOptionalDraft(normalizeOptional(updated.optional_data));
      setWoundsDraft(normalizeWounds(updated.wounds, cfg.default_wounds_schema));
      setKakugoDraft(updated.kakugo ?? 0);
      setPocketDraft(normalizePocket(updated.pocket_items));
      setNotesDraft(updated.campaign_notes ?? '');
      onSaved(updated);
      setFeedback({
        tone: 'ok',
        text: finalizeLock
          ? 'Ficha finalizada e travada com sucesso!'
          : 'Ficha salva com sucesso.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar a ficha.',
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleGmLockChange(nextStatus: LockStatus) {
    if (!isGm || isChangingLock || nextStatus === character.lock_status) return;
    setIsChangingLock(true);
    setFeedback(null);
    try {
      const updated = await api.gmSetCharacterLock(creds, character.id, nextStatus);
      onSaved(updated);
      setFeedback({
        tone: 'ok',
        text: `Status da ficha alterado para "${LOCK_LABELS[nextStatus]}".`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Erro ao alterar trava da ficha.',
      });
    } finally {
      setIsChangingLock(false);
    }
  }

  async function handleToggleStandHiddenForOwner() {
    if (!isGm || isTogglingStandHidden) return;
    const nextHidden = !standHiddenFromOwner;
    setIsTogglingStandHidden(true);
    setFeedback(null);
    try {
      let updated = await api.saveCharacter(
        creds,
        character.participant_id,
        { optional_data: { stand_hidden_from_owner: nextHidden } },
        false,
      );
      if (nextHidden) {
        // Também oculta o Stand no card de inspeção para outros jogadores não darem spoiler
        try {
          updated = await api.gmSetCharacterVisibility(creds, character.id, {
            show_stand_name: false,
            show_stand_art: false,
            show_stand_stats: false,
            show_ability: false,
          });
        } catch {
          // Mantém o salvamento principal mesmo se visibilidade falhar
        }
      }
      setOptionalDraft((prev) => ({ ...prev, stand_hidden_from_owner: nextHidden }));
      onSaved(updated);
      setFeedback({
        tone: 'ok',
        text: nextHidden
          ? 'Stand ocultado na ficha do jogador. Você continua vendo e editando tudo normalmente.'
          : 'Stand revelado na ficha do jogador!',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Erro ao alterar visibilidade do Stand na ficha.',
      });
    } finally {
      setIsTogglingStandHidden(false);
    }
  }

  async function handleGmKakugoDelta(delta: number) {
    if (!canGrant || isAdjustingKakugo) return;
    setIsAdjustingKakugo(true);
    setFeedback(null);
    try {
      const updated = await api.gmAdjustKakugo(
        creds,
        character.id,
        delta,
        kakugoReason.trim(),
      );
      setKakugoDraft(updated.kakugo ?? 0);
      setKakugoReason('');
      onSaved(updated);
      setFeedback({
        tone: 'ok',
        text: `Kakugo ajustado para ${updated.kakugo}.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Erro ao ajustar Kakugo.',
      });
    } finally {
      setIsAdjustingKakugo(false);
    }
  }

  const humanCheck = validateHumanStats(coreDraft.human_stats, cfg);
  const humanSum =
    coreDraft.human_stats.fisico +
    coreDraft.human_stats.mente +
    coreDraft.human_stats.presenca;

  if (showImporter) {
    return (
      <Turn2Importer
        rulesConfig={cfg}
        onApply={handleApplyImport}
        onCancel={() => setShowImporter(false)}
      />
    );
  }

  const portraitUrl =
    typeof optionalDraft.portrait_url === 'string' && optionalDraft.portrait_url.trim()
      ? optionalDraft.portrait_url.trim()
      : null;
  const standArtUrl =
    typeof optionalDraft.stand_art_url === 'string' && optionalDraft.stand_art_url.trim()
      ? optionalDraft.stand_art_url.trim()
      : null;

  return (
    <div className="space-y-4">
      {/* Cabeçalho da ficha */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="mt-0.5 rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-zinc-300 transition hover:border-zinc-500 hover:text-white"
                title="Voltar à lista de fichas"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black text-zinc-50">
                  {coreDraft.char_name || ownerNick || 'Personagem sem nome'}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${LOCK_STYLES[character.lock_status]}`}
                >
                  {character.lock_status === 'locked' ? (
                    <Lock className="h-3 w-3" />
                  ) : (
                    <Unlock className="h-3 w-3" />
                  )}
                  {LOCK_LABELS[character.lock_status]}
                </span>
                {ownerNick && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: ownerColor || '#7c3aed' }}
                    />
                    {ownerNick}
                  </span>
                )}
              </div>
              {!hideStandForViewer ? (
                <p className="text-xs text-zinc-400">
                  Stand:{' '}
                  <strong className="text-amber-300">
                    {coreDraft.stand_name || 'Ainda não definido'}
                  </strong>
                  {coreDraft.morphology ? ` • ${coreDraft.morphology}` : ''}
                </p>
              ) : (
                <p className="text-xs text-zinc-500">Ficha de Personagem</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditAnyCore && !hideStandForViewer && (
              <button
                type="button"
                onClick={() => setShowImporter(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Importar Turno 2
              </button>
            )}

            {isDirty && (
              <button
                type="button"
                onClick={handleDiscard}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-300 transition hover:border-zinc-500 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Descartar
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSave(false)}
              disabled={isSaving || !isDirty}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Salvar Alterações
            </button>

            {isOwner && !hideStandForViewer && character.lock_status !== 'locked' && (
              <button
                type="button"
                onClick={() => void handleSave(true)}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5" />
                Finalizar e Travar
              </button>
            )}
          </div>
        </div>

        {/* Controles rápidos de trava e visibilidade do Stand (exclusivo Mestre) */}
        {isGm && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Shield className="h-3.5 w-3.5 text-amber-400" />
                Trava da ficha:
              </span>
              {(['draft', 'unlocked', 'locked'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  disabled={isChangingLock || character.lock_status === status}
                  onClick={() => void handleGmLockChange(status)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    character.lock_status === status
                      ? LOCK_STYLES[status]
                      : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {LOCK_LABELS[status]}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={isTogglingStandHidden}
              onClick={() => void handleToggleStandHiddenForOwner()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                standHiddenFromOwner
                  ? 'border-purple-400 bg-purple-500/20 text-purple-200 hover:bg-purple-500/30'
                  : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-purple-400 hover:text-purple-200'
              }`}
              title="Oculta todos os campos de Stand na ficha e no HUD deste jogador até você revelar"
            >
              {isTogglingStandHidden ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : standHiddenFromOwner ? (
                <EyeOff className="h-3.5 w-3.5 text-purple-300" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-emerald-400" />
              )}
              {standHiddenFromOwner
                ? 'Stand Oculto do Jogador — Revelar'
                : 'Stand Visível ao Jogador — Ocultar'}
            </button>
          </div>
        )}

        {isGm && standHiddenFromOwner && (
          <p className="mt-3 rounded-xl border border-purple-500/40 bg-purple-500/10 px-3 py-2 text-xs text-purple-100">
            <strong className="text-purple-300">Stand oculto na ficha do jogador:</strong> você
            pode preencher e editar todos os dados do Stand abaixo desde já, mas o jogador só verá
            os dados humanos até você clicar em <strong>Revelar</strong>.
          </p>
        )}

        {/* Aviso de ficha travada para jogador */}
        {!isGm && character.lock_status === 'locked' && (
          <p className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-400">
            Campos estruturais travados. Você ainda pode atualizar{' '}
            <strong className="text-zinc-200">ferimentos, itens de bolso e notas</strong>
            {settings.players_edit_cosmetics
              ? ', além de retrato, arte, aparência e biografia.'
              : '. Peça ao Mestre para liberar caso precise alterar atributos ou habilidade.'}
          </p>
        )}

        {feedback && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
              feedback.tone === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : feedback.tone === 'error'
                  ? 'border-red-500/40 bg-red-500/10 text-red-200'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-200'
            }`}
          >
            {feedback.tone === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  feedback.tone === 'error' ? 'text-red-400' : 'text-sky-400'
                }`}
              />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </section>

      {/* Navegação interna da ficha */}
      <nav className="grid grid-cols-3 gap-1 rounded-xl border border-zinc-800 bg-zinc-900 p-1">
        <button
          type="button"
          onClick={() => setTab('overview')}
          className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
            tab === 'overview'
              ? 'bg-zinc-800 text-amber-300 shadow'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          Visão Geral
        </button>
        <button
          type="button"
          onClick={() => setTab('combat')}
          className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
            tab === 'combat'
              ? 'bg-zinc-800 text-amber-300 shadow'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Backpack className="h-3.5 w-3.5" />
          Combate & Bolsa
        </button>
        <button
          type="button"
          onClick={() => setTab('details')}
          className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
            tab === 'details'
              ? 'bg-zinc-800 text-amber-300 shadow'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <User className="h-3.5 w-3.5" />
          Detalhes & Extras
        </button>
      </nav>

      {/* ABA 1 — Visão Geral */}
      {tab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-[1fr_310px]">
          <div className="space-y-4">
            {/* Identificação */}
            <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <h3 className="text-sm font-bold text-zinc-100">Identificação</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-xs text-zinc-400">Nome do Personagem *</label>
                  <input
                    type="text"
                    readOnly={!allow('char_name')}
                    value={coreDraft.char_name}
                    onChange={(e) => updateCore('char_name', e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                  />
                </div>
                {!hideStandForViewer && (
                  <div className="space-y-1">
                    <label className="block text-xs text-zinc-400">Nome do Stand *</label>
                    <input
                      type="text"
                      readOnly={!allow('stand_name')}
                      value={coreDraft.stand_name}
                      onChange={(e) => updateCore('stand_name', e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-amber-200 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                    />
                  </div>
                )}
                {!hideStandForViewer && (
                  <div className="space-y-1">
                    <label className="block text-xs text-zinc-400">Morfologia / Classe *</label>
                    <input
                      type="text"
                      readOnly={!allow('morphology')}
                      value={coreDraft.morphology}
                      onChange={(e) => updateCore('morphology', e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <label className="block text-xs text-zinc-400">Era / Parte</label>
                  <input
                    type="text"
                    readOnly={!allow('era')}
                    value={coreDraft.era}
                    onChange={(e) => updateCore('era', e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                  />
                </div>
                {!hideStandForViewer && (
                  <>
                    <div className="space-y-1">
                      <label className="block text-xs text-zinc-400">Zona Máxima *</label>
                      <select
                        disabled={!allow('max_zone')}
                        value={coreDraft.max_zone}
                        onChange={(e) => updateCore('max_zone', e.target.value as ZoneKey)}
                        className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none disabled:opacity-70"
                      >
                        {ZONE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs text-zinc-400">Dano Reflexo *</label>
                      <select
                        disabled={!allow('reflex_damage')}
                        value={coreDraft.reflex_damage}
                        onChange={(e) => updateCore('reflex_damage', e.target.value as ReflexDamage)}
                        className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none disabled:opacity-70"
                      >
                        {REFLEX_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Atributos Humanos */}
            <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-100">
                  Atributos Humanos ({humanMin}–{humanMax})
                </h3>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                    humanCheck.valid
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-red-500/15 text-red-300'
                  }`}
                >
                  Soma: {humanSum}/{humanRequiredSum}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {HUMAN_FIELDS.map((field) => (
                  <div
                    key={field.key}
                    className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-center"
                  >
                    <label className="block text-xs font-medium text-zinc-400">
                      {field.label}
                    </label>
                    <input
                      type="number"
                      min={humanMin}
                      max={humanMax}
                      readOnly={!allow('human_stats')}
                      value={coreDraft.human_stats[field.key]}
                      onChange={(e) =>
                        updateCore('human_stats', {
                          ...coreDraft.human_stats,
                          [field.key]: clampHuman(e.target.value, humanMin, humanMax),
                        })
                      }
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-center font-mono text-lg font-black text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                    />
                  </div>
                ))}
              </div>
              {!humanCheck.valid && humanCheck.error && (
                <p className="text-xs text-red-300">{humanCheck.error}</p>
              )}
            </section>

            {/* 6 Status Oficiais + Âncoras (oculto se Stand estiver oculto do jogador) */}
            {!hideStandForViewer && (
              <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                <h3 className="text-sm font-bold text-zinc-100">Status Oficiais do Stand</h3>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {STAND_FIELDS.map((field) => (
                    <div
                      key={field.key}
                      className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-zinc-300">{field.label}</label>
                        <select
                          disabled={!allow('stats')}
                          value={coreDraft.stats[field.key]}
                          onChange={(e) => updateStandStat(field.key, e.target.value as RankValue)}
                          className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-sm font-black text-amber-300 focus:border-amber-400 focus:outline-none disabled:opacity-75"
                        >
                          {ALL_RANKS.map((rank) => (
                            <option key={rank} value={rank}>
                              {rank}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="text"
                        readOnly={!allow('stat_anchors')}
                        placeholder="Âncora narrativa (opcional)"
                        value={coreDraft.stat_anchors[field.key] ?? ''}
                        onChange={(e) => updateAnchor(field.key, e.target.value)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1 text-[11px] text-zinc-300 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Habilidade Principal */}
            {!hideStandForViewer && (
              <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                <h3 className="text-sm font-bold text-zinc-100">Habilidade Principal</h3>
                <div className="space-y-1">
                  <label className="block text-xs text-zinc-400">Nome da Habilidade</label>
                  <input
                    type="text"
                    readOnly={!allow('main_ability_name')}
                    value={coreDraft.main_ability_name}
                    onChange={(e) => updateCore('main_ability_name', e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-semibold text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs text-zinc-400">Resumo / Premissa *</label>
                  <textarea
                    rows={4}
                    readOnly={!allow('main_ability_summary')}
                    value={coreDraft.main_ability_summary}
                    onChange={(e) => updateCore('main_ability_summary', e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs leading-relaxed text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                  />
                </div>
              </section>
            )}
          </div>

          {/* Coluna lateral: Radar + Imagens + Kakugo */}
          <div className="space-y-4">
            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              {!hideStandForViewer && (
                <>
                  <p className="mb-1 text-center text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
                    Hexágono de Status
                  </p>
                  <StandRadarChart stats={coreDraft.stats} anchors={coreDraft.stat_anchors} />
                </>
              )}
              <div
                className={`space-y-2 ${
                  !hideStandForViewer ? 'mt-3 border-t border-zinc-800 pt-3' : ''
                }`}
              >
                <div className={hideStandForViewer ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2'}>
                  <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                    {portraitUrl ? (
                      <img
                        src={portraitUrl}
                        alt={coreDraft.char_name || 'Retrato'}
                        className={`${hideStandForViewer ? 'h-48' : 'h-24'} w-full object-cover object-top`}
                      />
                    ) : (
                      <div
                        className={`flex ${hideStandForViewer ? 'h-36' : 'h-24'} items-center justify-center px-2 text-center text-[10px] text-zinc-600`}
                      >
                        Sem imagem do personagem
                      </div>
                    )}
                    <p className="border-t border-zinc-800 py-1 text-center text-[10px] font-semibold text-zinc-400">
                      {hideStandForViewer ? 'Personagem' : 'Usuário'}
                    </p>
                  </div>
                  {!hideStandForViewer && (
                    <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                      {standArtUrl ? (
                        <img
                          src={standArtUrl}
                          alt={coreDraft.stand_name || 'Stand'}
                          className="h-24 w-full object-contain p-1"
                        />
                      ) : (
                        <div className="flex h-24 items-center justify-center px-2 text-center text-[10px] text-zinc-600">
                          Sem imagem do Stand
                        </div>
                      )}
                      <p className="border-t border-zinc-800 py-1 text-center text-[10px] font-semibold text-amber-300/90">
                        Stand
                      </p>
                    </div>
                  )}
                </div>
                {(allow('portrait_url') || (!hideStandForViewer && allow('stand_art_url'))) && (
                  <button
                    type="button"
                    onClick={() => setTab('details')}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-300 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    {hideStandForViewer
                      ? portraitUrl
                        ? 'Alterar imagem'
                        : 'Adicionar imagem'
                      : portraitUrl || standArtUrl
                        ? 'Alterar imagens'
                        : 'Adicionar imagens'}
                  </button>
                )}
              </div>
            </section>

            {/* Kakugo */}
            <section className="space-y-3 rounded-2xl border border-purple-500/30 bg-purple-950/20 p-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-purple-200">
                  <Flame className="h-4 w-4 text-purple-400" />
                  Kakugo (Determinação)
                </h3>
                <span className="font-mono text-xs font-bold text-purple-300">
                  {kakugoDraft}/{kakugoMax}
                </span>
              </div>

              {kakugoMax > 0 ? (
                <div className="flex items-center gap-2">
                  {Array.from({ length: kakugoMax }, (_, idx) => (
                    <span
                      key={idx}
                      className={`h-3 flex-1 rounded-full transition ${
                        idx < kakugoDraft
                          ? 'bg-linear-to-r from-purple-500 to-amber-400 shadow shadow-purple-500/40'
                          : 'bg-zinc-800'
                      }`}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-zinc-400">Kakugo desativado nas regras desta sala.</p>
              )}

              {canEditPlayerInitialKakugo && kakugoMax > 0 && (
                initialKakugoMax === 0 ? (
                  <p className="text-[11px] text-zinc-400">
                    Kakugo inicial fixado em 0 pelas regras desta sala.
                  </p>
                ) : (
                  <div className="space-y-1">
                    <label className="block text-[11px] text-zinc-400">
                      Kakugo inicial (0 a {initialKakugoMax})
                    </label>
                    <select
                      value={Math.min(initialKakugoMax, kakugoDraft)}
                      onChange={(e) => setKakugoDraft(Number(e.target.value))}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 focus:border-purple-400 focus:outline-none"
                    >
                      {Array.from({ length: initialKakugoMax + 1 }, (_, val) => (
                        <option key={val} value={val}>
                          {val}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              )}

              {canGrant && kakugoMax > 0 && (
                <div className="space-y-2 border-t border-purple-500/20 pt-2.5">
                  <input
                    type="text"
                    placeholder="Motivo (opcional)"
                    value={kakugoReason}
                    onChange={(e) => setKakugoReason(e.target.value)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-purple-400 focus:outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isAdjustingKakugo || character.kakugo <= 0}
                      onClick={() => void handleGmKakugoDelta(-1)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs font-semibold text-zinc-300 transition hover:border-red-400/50 hover:text-red-300 disabled:opacity-40"
                    >
                      <Minus className="h-3.5 w-3.5" />
                      -1 Kakugo
                    </button>
                    <button
                      type="button"
                      disabled={isAdjustingKakugo || character.kakugo >= kakugoMax}
                      onClick={() => void handleGmKakugoDelta(1)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-purple-500/50 bg-purple-500/20 px-2 py-1.5 text-xs font-semibold text-purple-200 transition hover:bg-purple-500/30 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      +1 Kakugo
                    </button>
                  </div>
                </div>
              )}

              {!canGrant && !canEditPlayerInitialKakugo && kakugoMax > 0 && (
                <p className="text-[11px] text-zinc-400">
                  Apenas o Mestre concede Kakugo extra. O gasto em rolagens e reações acontece no
                  painel de dados.
                </p>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ABA 2 — Combate & Bolsa */}
      {tab === 'combat' && (
        <div className="space-y-4">
          <WoundTrack
            wounds={woundsDraft}
            onChange={setWoundsDraft}
            availableKakugo={character.kakugo}
            powerRank={hideStandForViewer ? undefined : coreDraft.stats.poder}
            rulesConfig={cfg}
            readOnly={!canEditDynamic}
          />

          {/* Itens de bolso */}
          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
                <Backpack className="h-4 w-4 text-amber-400" />
                Itens de Bolso ({pocketDraft.length})
              </h3>
            </div>

            {pocketDraft.length === 0 ? (
              <p className="text-xs text-zinc-500">Nenhum item carregado no momento.</p>
            ) : (
              <ul className="space-y-2">
                {pocketDraft.map((item, idx) => (
                  <li
                    key={idx}
                    className="flex flex-wrap items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 sm:flex-nowrap"
                  >
                    <div className="grid flex-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        readOnly={!canEditDynamic}
                        value={item.name}
                        onChange={(e) => handleUpdatePocketItem(idx, { name: e.target.value })}
                        placeholder="Nome do item"
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                      />
                      <input
                        type="text"
                        readOnly={!canEditDynamic}
                        value={item.note ?? ''}
                        onChange={(e) => handleUpdatePocketItem(idx, { note: e.target.value })}
                        placeholder="Nota / efeito rápido"
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                      />
                    </div>
                    {canEditDynamic && (
                      <button
                        type="button"
                        onClick={() => handleRemovePocketItem(idx)}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:border-red-500/40 hover:text-red-300"
                        title="Remover item"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {canEditDynamic && (
              <div className="grid gap-2 border-t border-zinc-800 pt-3 sm:grid-cols-[1fr_1fr_auto]">
                <input
                  type="text"
                  placeholder="Novo item (ex.: Lanterna)"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                />
                <input
                  type="text"
                  placeholder="Nota curta (opcional)"
                  value={newItemNote}
                  onChange={(e) => setNewItemNote(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newItemName.trim()}
                  onClick={handleAddPocketItem}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar
                </button>
              </div>
            )}
          </section>

          {/* Notas de campanha */}
          <section className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
              <BookOpen className="h-4 w-4 text-amber-400" />
              Notas da Campanha
            </h3>
            <textarea
              rows={5}
              readOnly={!canEditDynamic}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Pistas anotadas, nomes de NPCs, dívidas, suspeitas..."
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-xs leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none read-only:opacity-75"
            />
          </section>
        </div>
      )}

      {/* ABA 3 — Detalhes & Extras */}
      {tab === 'details' && (
        <div className="space-y-4">
          {/* Cosméticos */}
          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-zinc-100">Visual & Biografia</h3>
              {character.lock_status === 'locked' && !isGm && (
                <span className="text-[11px] text-zinc-400">
                  {settings.players_edit_cosmetics
                    ? 'Edição cosmética liberada pelo Mestre'
                    : 'Bloqueado pela trava da ficha'}
                </span>
              )}
            </div>

            <div className={hideStandForViewer ? 'grid gap-3' : 'grid gap-3 sm:grid-cols-2'}>
              <ImageUploadField
                label="Imagem do Personagem"
                hint="WebP até 3 MB"
                value={portraitUrl}
                roomId={character.room_id}
                folder="characters"
                kind="portrait"
                disabled={!allow('portrait_url') || savingMediaKey === 'portrait_url'}
                onChange={(url) => void handleMediaChange('portrait_url', url)}
              />
              {!hideStandForViewer && (
                <ImageUploadField
                  label="Imagem do Stand"
                  hint="WebP até 3 MB"
                  value={standArtUrl}
                  roomId={character.room_id}
                  folder="stands"
                  kind="stand"
                  disabled={!allow('stand_art_url') || savingMediaKey === 'stand_art_url'}
                  onChange={(url) => void handleMediaChange('stand_art_url', url)}
                />
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs text-zinc-400">Aparência & Simbolismo</label>
                <textarea
                  rows={3}
                  readOnly={!allow('appearance')}
                  value={typeof optionalDraft.appearance === 'string' ? optionalDraft.appearance : ''}
                  onChange={(e) => updateOptional('appearance', e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-zinc-400">Biografia</label>
                <textarea
                  rows={3}
                  readOnly={!allow('bio')}
                  value={typeof optionalDraft.bio === 'string' ? optionalDraft.bio : ''}
                  onChange={(e) => updateOptional('bio', e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                />
              </div>
            </div>
          </section>

          {/* Extras narrativos & mecânicos */}
          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <h3 className="text-sm font-bold text-zinc-100">
              {hideStandForViewer ? 'Perfil do Personagem' : 'Perfil & Regras do Stand'}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  { key: 'age', label: 'Idade', standOnly: false },
                  { key: 'occupation', label: 'Ocupação', standOnly: false },
                  { key: 'musical_reference', label: 'Referência Musical', standOnly: true },
                  { key: 'stand_cry', label: 'Stand Cry', standOnly: true },
                  { key: 'mannerism', label: 'Maneirismo', standOnly: false },
                  { key: 'edge_asset', label: 'Trunfo Prático', standOnly: false },
                  { key: 'goal_secret', label: 'Objetivo / Segredo', standOnly: false },
                  { key: 'contacts', label: 'Contatos / Aliados', standOnly: false },
                ] as const
              )
                .filter((f) => !hideStandForViewer || !f.standOnly)
                .map((field) => (
                  <div key={field.key} className="space-y-1">
                    <label className="block text-xs text-zinc-400">{field.label}</label>
                    <input
                      type="text"
                      readOnly={!allow(field.key)}
                      value={typeof optionalDraft[field.key] === 'string' ? (optionalDraft[field.key] as string) : ''}
                      onChange={(e) => updateOptional(field.key, e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                    />
                  </div>
                ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  { key: 'trigger', label: 'Gatilho de Ativação', standOnly: true },
                  { key: 'limits', label: 'Limites & Restrições', standOnly: true },
                  { key: 'user_profile', label: 'Perfil do Usuário', standOnly: false },
                  { key: 'soul_essence', label: 'Essência da Alma', standOnly: false },
                  { key: 'tragic_flaw', label: 'Falha Trágica', standOnly: false },
                ] as const
              )
                .filter((f) => !hideStandForViewer || !f.standOnly)
                .map((field) => (
                  <div key={field.key} className="space-y-1">
                    <label className="block text-xs text-zinc-400">{field.label}</label>
                    <textarea
                      rows={2}
                      readOnly={!allow(field.key)}
                      value={typeof optionalDraft[field.key] === 'string' ? (optionalDraft[field.key] as string) : ''}
                      onChange={(e) => updateOptional(field.key, e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-70"
                    />
                  </div>
                ))}
            </div>
          </section>

          {/* Aplicações Táticas (Stand) */}
          {!hideStandForViewer && (
            <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-100">Aplicações Táticas</h3>
                {allow('tactical_applications') && (
                  <button
                    type="button"
                    onClick={addTacticalApp}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    <Plus className="h-3 w-3" />
                    Adicionar
                  </button>
                )}
              </div>

              {(optionalDraft.tactical_applications ?? []).length === 0 ? (
                <p className="text-xs text-zinc-500">Nenhuma aplicação tática registada.</p>
              ) : (
                <div className="space-y-2">
                  {(optionalDraft.tactical_applications ?? []).map((app, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly={!allow('tactical_applications')}
                          placeholder="Título"
                          value={app.title}
                          onChange={(e) => updateTacticalApp(idx, { title: e.target.value })}
                          className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                        />
                        {allow('tactical_applications') && (
                          <button
                            type="button"
                            onClick={() => removeTacticalApp(idx)}
                            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:border-red-500/40 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        readOnly={!allow('tactical_applications')}
                        placeholder="Descrição"
                        value={app.description}
                        onChange={(e) => updateTacticalApp(idx, { description: e.target.value })}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Sub-Stand / Atos / Requiem */}
          {!hideStandForViewer && (
            <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-100">Sub-Stand / Atos / Evolução</h3>
                {allow('sub_stand') && (
                  optionalDraft.sub_stand ? (
                    <button
                      type="button"
                      onClick={() => updateOptional('sub_stand', null)}
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-400 hover:border-red-500/40 hover:text-red-300"
                    >
                      Remover
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateOptional('sub_stand', { name: '', summary: '' })}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 hover:border-amber-400 hover:text-amber-300"
                    >
                      <Plus className="h-3 w-3" />
                      Adicionar Sub-Stand
                    </button>
                  )
                )}
              </div>

              {!optionalDraft.sub_stand ? (
                <p className="text-xs text-zinc-500">Nenhum Sub-Stand configurado.</p>
              ) : (
                <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      readOnly={!allow('sub_stand')}
                      placeholder="Nome do Sub-Stand"
                      value={optionalDraft.sub_stand.name}
                      onChange={(e) => updateSubStand({ name: e.target.value })}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                    />
                    <input
                      type="text"
                      readOnly={!allow('sub_stand')}
                      placeholder="Tipo (ex.: Ato 2, Sub-Stand, Requiem)"
                      value={optionalDraft.sub_stand.kind ?? ''}
                      onChange={(e) => updateSubStand({ kind: e.target.value })}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                    />
                  </div>
                  <textarea
                    rows={3}
                    readOnly={!allow('sub_stand')}
                    placeholder="Resumo do Sub-Stand"
                    value={optionalDraft.sub_stand.summary}
                    onChange={(e) => updateSubStand({ summary: e.target.value })}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 focus:border-amber-400 focus:outline-none read-only:opacity-75"
                  />
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {STAND_FIELDS.map((field) => (
                      <div key={field.key} className="space-y-1">
                        <label className="block text-[10px] text-zinc-500">{field.label}</label>
                        <select
                          disabled={!allow('sub_stand')}
                          value={optionalDraft.sub_stand?.stats?.[field.key] ?? ''}
                          onChange={(e) => updateSubStandStat(field.key, e.target.value)}
                          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-1.5 py-1 font-mono text-xs text-amber-300 focus:border-amber-400 focus:outline-none disabled:opacity-70"
                        >
                          <option value="">—</option>
                          {ALL_RANKS.map((rank) => (
                            <option key={rank} value={rank}>
                              {rank}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}