import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  Move,
  Plus,
  Ruler,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_TOKEN_VISIBILITY,
  type Character,
  type Condition,
  type CustomClock,
  type EntityTemplate,
  type EntityType,
  type FivePieceItem,
  type RankValue,
  type RevealLayer,
  type Room,
  type RoomRulesConfig,
  type RulePreset,
  type Scene,
  type SceneToken,
  type SpawnPoint,
  type StandStats,
  type TokenVisibility,
  type WoundSeverity,
  
  type ZoneKey,
} from '../../types';
import { api, type SceneTokenV2, type SessionCreds } from '../../lib/supabase';
import { GENERIC_SPAWNERS } from '../../lib/spawners';
import {
  WOUND_PRESETS,
  createWoundsFromSchema,
  getHealthLabel,
  getHealthLabelPt,
} from '../../lib/rules/wounds';
import { ImageUploadField } from '../../components/ImageUploadField';
import { InspectCardModal, inspectFromToken } from '../../components/InspectCardModal';
import { VisibilityControls } from '../../components/VisibilityControls';
import { RulesPresetsPanel } from '../../components/RulesPresetsPanel';
import { TemplatesTab } from './TemplatesTab';
import { ClocksConditionsTab } from './ClocksConditionsTab';

type StudioTab = 'scenes' | 'templates' | 'clocks' | 'rules';
type CanvasTool = 'select' | 'move' | 'spawn' | 'quick_token' | 'template';

interface SceneStudioProps {
  creds: SessionCreds;
  roomId: string;
  scenes: Scene[];
  activeSceneId: string | null;
  room?: Room;
  templates?: EntityTemplate[];
  tokens?: SceneToken[];
  tokensV2?: SceneTokenV2[];
  characters?: Character[];
  customClocks?: CustomClock[];
  conditions?: Condition[];
  rulePresets?: RulePreset[];
  rulesConfig?: RoomRulesConfig;
  initialTab?: StudioTab;
  onRefresh: () => Promise<void>;
  onOpenBoard: () => void;
  onRoomUpdated?: (updatedRoom: Room) => void;
  onRulesConfigUpdated?: (rulesConfig: RoomRulesConfig) => void;
  onTokenUpdated?: (updated: SceneToken) => void;
}

const STAND_AXES: ReadonlyArray<{ key: keyof StandStats; label: string }> = [
  { key: 'poder', label: 'POD' },
  { key: 'velocidade', label: 'VEL' },
  { key: 'alcance', label: 'ALC' },
  { key: 'durabilidade', label: 'DUR' },
  { key: 'precisao', label: 'PRE' },
  { key: 'potencial', label: 'POT' },
];

const RANK_VALUES: readonly RankValue[] = ['E', 'D', 'C', 'B', 'A', '∞', 'Ø'];

const ASPECT_PRESETS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '16:9', value: 1.778 },
  { label: '4:3', value: 1.333 },
  { label: '1:1', value: 1 },
  { label: '21:9', value: 2.333 },
];

function cloneScene(scene: Scene): Scene {
  return {
    ...scene,
    five_pieces: (scene.five_pieces ?? []).map((p) => ({ ...p })),
    spawn_points: (scene.spawn_points ?? []).map((s) => ({ ...s })),
  };
}

function cloneToken(tok: SceneToken): SceneToken {
  return {
    ...tok,
    stats: tok.stats ? { ...tok.stats } : {},
    hotspot_config: {
      ...(tok.hotspot_config ?? {}),
      enabled: Boolean(tok.hotspot_config?.enabled),
    },
    visibility_config: {
      ...DEFAULT_TOKEN_VISIBILITY,
      ...(tok.visibility_config ?? {}),
    },
  };
}

function entityTypeFromKind(kind: string): EntityType {
  if (kind === 'enemy' || kind === 'item' || kind === 'prop' || kind === 'area') return kind;
  return 'npc';
}

function colorFromEntityType(entityType: EntityType): string {
  switch (entityType) {
    case 'enemy':
      return '#ef4444';
    case 'item':
      return '#10b981';
    case 'prop':
      return '#a1a1aa';
    case 'area':
      return '#f97316';
    case 'character':
      return '#f59e0b';
    default:
      return '#38bdf8';
  }
}

export function SceneStudio({
  creds,
  roomId,
  scenes,
  activeSceneId,
  room,
  templates = [],
  tokens = [],
  tokensV2 = [],
  characters = [],
  customClocks = [],
  conditions = [],
  rulePresets = [],
  rulesConfig,
  initialTab = 'scenes',
  onRefresh,
  onOpenBoard,
  onRoomUpdated,
  onRulesConfigUpdated,
  onTokenUpdated,
}: SceneStudioProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    activeSceneId ?? scenes[0]?.id ?? null,
  );
  const [draft, setDraft] = useState<Scene | null>(null);

  const [canvasTool, setCanvasTool] = useState<CanvasTool>('select');
  const [quickTypeIdx, setQuickTypeIdx] = useState(0);
  const [spawnTemplateId, setSpawnTemplateId] = useState<string>('');
  const [showGridMetrics, setShowGridMetrics] = useState(true);

  const [selectedSpawnId, setSelectedSpawnId] = useState<string | null>(null);
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState<SceneToken | null>(null);

  const [placePlayersAtSpawns, setPlacePlayersAtSpawns] = useState(true);
  const [migrateTokenIds, setMigrateTokenIds] = useState<string[]>([]);

  const [newPieceLabel, setNewPieceLabel] = useState('');
  const [newPieceDetail, setNewPieceDetail] = useState('');

  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectAsPlayer, setInspectAsPlayer] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const selectedScene = useMemo(
    () => scenes.find((scene) => scene.id === selectedSceneId) ?? null,
    [scenes, selectedSceneId],
  );

  const isEditingActiveScene = Boolean(draft && draft.id === activeSceneId);

  const sceneTokens = useMemo(
    () => (isEditingActiveScene ? tokens : []),
    [isEditingActiveScene, tokens],
  );

  const tokenV2Map = useMemo(() => {
    const map = new Map<string, SceneTokenV2>();
    if (!isEditingActiveScene) return map;
    for (const tok of tokensV2) {
      map.set(tok.id, tok);
    }
    return map;
  }, [isEditingActiveScene, tokensV2]);

  const extraMarkersV2 = useMemo(() => {
    if (!isEditingActiveScene || !draft) return [];
    const baseIds = new Set(sceneTokens.map((t) => t.id));
    return tokensV2.filter((t) => t.scene_id === draft.id && !baseIds.has(t.id));
  }, [isEditingActiveScene, draft, sceneTokens, tokensV2]);

  const selectedToken = useMemo(
    () => sceneTokens.find((t) => t.id === selectedTokenId) ?? null,
    [sceneTokens, selectedTokenId],
  );

  const selectedTokenV2 = useMemo(
    () => (selectedTokenId ? (tokenV2Map.get(selectedTokenId) ?? null) : null),
    [selectedTokenId, tokenV2Map],
  );

  const selectedSpawn = useMemo(
    () => draft?.spawn_points.find((s) => s.id === selectedSpawnId) ?? null,
    [draft, selectedSpawnId],
  );

  useEffect(() => {
    if (selectedSceneId && scenes.some((scene) => scene.id === selectedSceneId)) return;
    setSelectedSceneId(
      activeSceneId && scenes.some((scene) => scene.id === activeSceneId)
        ? activeSceneId
        : (scenes[0]?.id ?? null),
    );
  }, [activeSceneId, scenes, selectedSceneId]);

  useEffect(() => {
    setDraft(selectedScene ? cloneScene(selectedScene) : null);
    setSelectedSpawnId(null);
    setSelectedTokenId(null);
    setTokenDraft(null);
    setMigrateTokenIds([]);
  }, [selectedScene]);

  useEffect(() => {
    setTokenDraft(selectedToken ? cloneToken(selectedToken) : null);
  }, [selectedToken]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const inputClass =
    'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400';

  function updateDraft<K extends keyof Scene>(key: K, value: Scene[K]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  function updateTokenDraft<K extends keyof SceneToken>(key: K, value: SceneToken[K]) {
    setTokenDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  async function handleUndoLast() {
    setBusyAction('undo');
    setError(null);
    setFeedback(null);
    try {
      await api.gmUndoLast(creds);
      await onRefresh();
      setFeedback('Última ação desfeita.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nada para desfazer no momento.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateScene() {
    setBusyAction('create');
    setError(null);
    setFeedback(null);
    try {
      const created = await api.gmUpsertScene(creds, {
        room_id: roomId,
        name: 'Novo cenário',
        bg_image_url: null,
        width_meters: 25,
        aspect_ratio: 1.778,
        five_pieces: [],
        spawn_points: [],
        ambiance_note: '',
        gm_notes: '',
        is_standby: false,
      });
      await onRefresh();
      setSelectedSceneId(created.id);
      setFeedback('Novo cenário criado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveScene() {
    if (!draft) return;
    setBusyAction('save');
    setError(null);
    setFeedback(null);
    try {
      await api.gmUpsertScene(creds, { ...draft });
      await onRefresh();
      setFeedback(`Cenário "${draft.name}" salvo.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleActivateScene() {
    if (!selectedSceneId) return;
    setBusyAction('activate');
    setError(null);
    setFeedback(null);
    try {
      await api.gmSwitchScene(creds, {
        newSceneId: selectedSceneId,
        migrateTokenIds,
        placePlayersAtSpawns,
      });
      setMigrateTokenIds([]);
      await onRefresh();
      setFeedback('Cenário ativado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ativar o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteScene() {
    if (!selectedSceneId || selectedSceneId === activeSceneId) return;
    if (!window.confirm('Excluir este cenário? Esta ação não pode ser desfeita.')) return;

    setBusyAction('delete');
    setError(null);
    try {
      await api.gmDeleteScene(creds, selectedSceneId);
      setSelectedSceneId(null);
      await onRefresh();
      setFeedback('Cenário excluído.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível excluir o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  function handleAddPiece() {
    if (!draft || !newPieceLabel.trim()) return;
    const item: FivePieceItem = {
      id: crypto.randomUUID(),
      label: newPieceLabel.trim(),
      detail: newPieceDetail.trim() || undefined,
    };
    updateDraft('five_pieces', [...draft.five_pieces, item]);
    setNewPieceLabel('');
    setNewPieceDetail('');
  }

  function handleMovePiece(index: number, delta: -1 | 1) {
    if (!draft) return;
    const target = index + delta;
    if (target < 0 || target >= draft.five_pieces.length) return;
    const next = [...draft.five_pieces];
    [next[index], next[target]] = [next[target], next[index]];
    updateDraft('five_pieces', next);
  }

  async function handleCanvasClick(e: MouseEvent<HTMLDivElement>) {
    if (!draft || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const xPct = Number(
      Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)).toFixed(2),
    );
    const yPct = Number(
      Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)).toFixed(2),
    );

    if (canvasTool === 'spawn') {
      const nextSpawn: SpawnPoint = {
        id: crypto.randomUUID(),
        label: `Spawn ${draft.spawn_points.length + 1}`,
        x_pct: xPct,
        y_pct: yPct,
      };
      updateDraft('spawn_points', [...draft.spawn_points, nextSpawn]);
      setSelectedSpawnId(nextSpawn.id);
      setSelectedTokenId(null);
      setCanvasTool('select');
      setFeedback('Ponto de spawn adicionado. Clique em Salvar cenário para gravar.');
      return;
    }

    if (canvasTool === 'move') {
      if (selectedSpawnId) {
        updateDraft(
          'spawn_points',
          draft.spawn_points.map((sp) =>
            sp.id === selectedSpawnId ? { ...sp, x_pct: xPct, y_pct: yPct } : sp,
          ),
        );
        setCanvasTool('select');
        setFeedback('Spawn movido no rascunho. Clique em Salvar cenário para gravar.');
        return;
      }
      if (selectedToken && isEditingActiveScene) {
        setBusyAction('move_tok');
        setError(null);
        try {
          const moved = await api.moveTokenV2(creds, {
            tokenId: selectedToken.id,
            xPct,
            yPct,
            zonesMoved: 0,
          });
          if (onTokenUpdated) {
            onTokenUpdated({
              ...selectedToken,
              x_pct: moved.x_pct,
              y_pct: moved.y_pct,
            });
          } else {
            await onRefresh();
          }
          setCanvasTool('select');
          setFeedback(`"${selectedToken.label}" movido.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Erro ao mover token.');
        } finally {
          setBusyAction(null);
        }
      }
      return;
    }

    if (canvasTool === 'quick_token') {
      if (!isEditingActiveScene) {
        setError('Ative este cenário antes de posicionar tokens diretamente nele.');
        return;
      }
      const preset = GENERIC_SPAWNERS[quickTypeIdx];
      setBusyAction('spawn_tok');
      setError(null);
      try {
        const spawned = await api.gmSpawnToken(creds, {
          scene_id: draft.id,
          entity_type: preset.entity_type,
          icon_key: preset.icon_key,
          label: preset.label,
          color: preset.color,
          x_pct: xPct,
          y_pct: yPct,
          reveal_layer: preset.entity_type === 'enemy' ? 0 : 1,
          is_pickable: preset.entity_type === 'item',
          ...(rulesConfig?.default_token_visibility
            ? { visibility_config: rulesConfig.default_token_visibility }
            : {}),
        });
        await onRefresh();
        setSelectedTokenId(spawned.id);
        setSelectedSpawnId(null);
        setCanvasTool('select');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao criar token no canvas.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (canvasTool === 'template') {
      if (!isEditingActiveScene) {
        setError('Ative este cenário antes de spawnar templates nele.');
        return;
      }
      const tpl = templates.find((t) => t.id === spawnTemplateId);
      if (!tpl) {
        setError('Selecione um template antes de clicar no canvas.');
        return;
      }
      setBusyAction('spawn_tpl');
      setError(null);
      try {
        const entityType = entityTypeFromKind(tpl.kind);
        const spawned = await api.gmSpawnToken(creds, {
          scene_id: draft.id,
          template_id: tpl.id,
          entity_type: entityType,
          icon_key: tpl.icon_key || tpl.kind,
          label: tpl.name,
          color: colorFromEntityType(entityType),
          image_url: tpl.avatar_url,
          stand_name: tpl.stand_name || null,
          stand_art_url: tpl.stand_art_url || null,
          stats: { ...(tpl.stats ?? {}) } as Record<string, unknown>,
          rule_summary: tpl.rule_summary || null,
          visibility_config: {
            ...DEFAULT_TOKEN_VISIBILITY,
            ...(tpl.visibility_config ?? {}),
          },
          x_pct: xPct,
          y_pct: yPct,
          reveal_layer: entityType === 'enemy' ? 0 : 1,
          is_pickable: tpl.is_pickable || entityType === 'item',
          layer_1: tpl.layer_1,
          layer_2: tpl.layer_2,
          layer_3: tpl.layer_3,
          current_wounds: createWoundsFromSchema(tpl.wounds_schema),
          gm_only_notes: tpl.gm_secret_notes,
        });
        await onRefresh();
        setSelectedTokenId(spawned.id);
        setSelectedSpawnId(null);
        setCanvasTool('select');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao spawnar template no canvas.');
      } finally {
        setBusyAction(null);
      }
    }
  }

  async function handleSaveToken() {
    if (!tokenDraft) return;
    setBusyAction('save_tok');
    setError(null);
    setFeedback(null);
    try {
      const updated = await api.gmUpdateToken(creds, tokenDraft.id, {
        label: tokenDraft.label,
        entity_type: tokenDraft.entity_type,
        color: tokenDraft.color,
        image_url: tokenDraft.image_url,
        stand_name: tokenDraft.stand_name || null,
        stand_art_url: tokenDraft.stand_art_url || null,
        stats: tokenDraft.stats ?? {},
        rule_summary: tokenDraft.rule_summary || null,
        w_pct: tokenDraft.w_pct,
        h_pct: tokenDraft.h_pct,
        zone_override: tokenDraft.zone_override,
        reveal_layer: tokenDraft.reveal_layer,
        is_pickable: tokenDraft.is_pickable,
        layer_1: tokenDraft.layer_1,
        layer_2: tokenDraft.layer_2,
        layer_3: tokenDraft.layer_3,
        hotspot_config: tokenDraft.hotspot_config,
        gm_only_notes: tokenDraft.gm_only_notes ?? '',
      });

      let finalToken = updated;
      const coordsChanged =
        selectedToken &&
        (tokenDraft.x_pct !== selectedToken.x_pct ||
          tokenDraft.y_pct !== selectedToken.y_pct);

      if (coordsChanged) {
        const moved = await api.moveTokenV2(creds, {
          tokenId: tokenDraft.id,
          xPct: tokenDraft.x_pct,
          yPct: tokenDraft.y_pct,
          zonesMoved: 0,
        });
        finalToken = {
          ...updated,
          x_pct: moved.x_pct,
          y_pct: moved.y_pct,
        };
      }

      if (onTokenUpdated) onTokenUpdated(finalToken);
      else await onRefresh();
      setFeedback(`Token "${finalToken.label}" atualizado.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar alterações do token.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTokenVisibility(patch: Partial<TokenVisibility>) {
    if (!tokenDraft) return;
    setBusyAction('vis_tok');
    setError(null);
    try {
      const updated = await api.gmSetTokenVisibility(creds, tokenDraft.id, patch);
      setTokenDraft(cloneToken(updated));
      if (onTokenUpdated) onTokenUpdated(updated);
      else await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar visibilidade do token.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleApplyWound(severity: WoundSeverity) {
    if (!tokenDraft) return;
    setBusyAction('wound_tok');
    setError(null);
    try {
      await api.gmApplyWound(creds, {
        targetType: 'token',
        targetId: tokenDraft.id,
        severity,
        strictOut: rulesConfig?.strict_out ?? true,
      });
      await onRefresh();
      setFeedback('Ferimento aplicado ao token.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao aplicar ferimento.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResetTokenWounds() {
    if (!tokenDraft) return;
    setBusyAction('wound_tok');
    setError(null);
    try {
      const updated = await api.gmUpdateToken(creds, tokenDraft.id, {
        current_wounds: createWoundsFromSchema(
          rulesConfig?.default_wounds_schema ?? WOUND_PRESETS.standard,
        ),
        is_out: false,
      });
      if (onTokenUpdated) onTokenUpdated(updated);
      else await onRefresh();
      setFeedback('Ferimentos do token resetados.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao resetar ferimentos.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteToken() {
    if (!tokenDraft) return;
    if (!window.confirm(`Remover "${tokenDraft.label}" do mapa?`)) return;
    setBusyAction('del_tok');
    setError(null);
    try {
      await api.gmDeleteToken(creds, tokenDraft.id);
      setSelectedTokenId(null);
      setTokenDraft(null);
      await onRefresh();
      setFeedback('Token removido do cenário.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover token.');
    } finally {
      setBusyAction(null);
    }
  }

  function updateTokenStat(axis: keyof StandStats, raw: string) {
    setTokenDraft((prev) => {
      if (!prev) return prev;
      const next: Record<string, unknown> = { ...(prev.stats ?? {}) };
      if (raw === '') delete next[axis];
      else next[axis] = raw;
      return { ...prev, stats: next };
    });
  }

  const inspectTarget = useMemo(
    () =>
      inspectOpen && tokenDraft
        ? inspectFromToken(tokenDraft, { asPlayerPreview: inspectAsPlayer })
        : null,
    [inspectOpen, tokenDraft, inspectAsPlayer],
  );

  const canvasHint =
    canvasTool === 'spawn'
      ? 'Clique no canvas para adicionar um Ponto de Spawn dos jogadores.'
      : canvasTool === 'move'
        ? selectedSpawn
          ? `Clique no canvas para mover o spawn "${selectedSpawn.label}".`
          : selectedToken
            ? `Clique no canvas para reposicionar "${selectedToken.label}".`
            : 'Selecione um token ou spawn primeiro.'
        : canvasTool === 'quick_token'
          ? `Clique no canvas para posicionar "${GENERIC_SPAWNERS[quickTypeIdx].label}".`
          : canvasTool === 'template'
            ? spawnTemplateId
              ? 'Clique no canvas para posicionar o template selecionado.'
              : 'Escolha um template na barra acima.'
            : null;

  return (
    <div className="space-y-4">
      {/* Cabeçalho da Oficina */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
            <Wrench className="h-4 w-4 text-amber-400" />
            Oficina de Criação (Sandbox do Mestre)
          </h2>
          <p className="text-[11px] text-zinc-400">
            Prepare cenários, spawns, templates, relógios, condições e regras sem restrição de
            turno.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleUndoLast()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-amber-400 disabled:opacity-50"
            title="Desfazer última ação do Mestre no banco"
          >
            {busyAction === 'undo' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Undo2 className="h-3.5 w-3.5" />
            )}
            Desfazer
          </button>

          <button
            type="button"
            onClick={onOpenBoard}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-zinc-500"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Ir para o mapa
          </button>
        </div>
      </div>

      {/* Navegação interna da Oficina */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-1.5">
        {(
          [
            { id: 'scenes', label: `Cenários & Canvas (${scenes.length})`, icon: MapIcon },
            { id: 'templates', label: `Templates (${templates.length})`, icon: BookOpen },
            {
              id: 'clocks',
              label: `Relógios & Condições (${customClocks.length + conditions.length})`,
              icon: Clock,
            },
            { id: 'rules', label: 'Regras & Presets', icon: SlidersHorizontal },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'bg-amber-400 text-zinc-950'
                  : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'templates' && (
        <TemplatesTab
          creds={creds}
          roomId={roomId}
          activeSceneId={activeSceneId}
          templates={templates}
          rulesConfig={rulesConfig}
          onRefresh={onRefresh}
        />
      )}

      {tab === 'clocks' && (
        <ClocksConditionsTab
          creds={creds}
          roomId={roomId}
          scenes={scenes}
          tokens={tokens}
          characters={characters}
          customClocks={customClocks}
          conditions={conditions}
          onRefresh={onRefresh}
        />
      )}

      {tab === 'rules' &&
        (room && onRoomUpdated && onRulesConfigUpdated ? (
          <RulesPresetsPanel
            creds={creds}
            room={room}
            presets={rulePresets}
            onRoomUpdated={onRoomUpdated}
            onRulesConfigUpdated={onRulesConfigUpdated}
            onPresetsRefresh={onRefresh}
          />
        ) : (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 text-xs text-zinc-400">
            Passe <code className="text-amber-300">room</code>,{' '}
            <code className="text-amber-300">onRoomUpdated</code> e{' '}
            <code className="text-amber-300">onRulesConfigUpdated</code> para editar as regras
            direto nesta aba.
          </section>
        ))}

      {tab === 'scenes' && (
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

          <div className="grid gap-4 xl:grid-cols-[230px_minmax(0,1fr)_310px]">
            {/* Coluna 1: Lista de cenários */}
            <aside className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase text-zinc-300">Cenários</h3>
                <button
                  type="button"
                  onClick={() => void handleCreateScene()}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2 py-1 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
                >
                  {busyAction === 'create' ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Plus className="h-3 w-3" />
                  )}
                  Novo
                </button>
              </div>

              {scenes.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-500">Nenhum cenário criado.</p>
              ) : (
                <div className="space-y-1.5">
                  {scenes.map((scene) => {
                    const isActive = scene.id === activeSceneId;
                    const isSelected = scene.id === selectedSceneId;
                    return (
                      <button
                        key={scene.id}
                        type="button"
                        onClick={() => setSelectedSceneId(scene.id)}
                        className={`w-full rounded-xl border px-3 py-2 text-left transition ${
                          isSelected
                            ? 'border-amber-400/70 bg-amber-400/10'
                            : 'border-zinc-800 bg-zinc-950/70 hover:border-zinc-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-zinc-100">
                            {scene.name}
                          </span>
                          {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                        </div>
                        <span className="mt-0.5 block text-[10px] text-zinc-500">
                          {scene.width_meters}m · {scene.spawn_points?.length ?? 0} spawns ·{' '}
                          {isActive ? 'Ativo' : scene.is_standby ? 'Espera' : 'Inativo'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Migração ao ativar outro cenário */}
              {draft && !isEditingActiveScene && (
                <div className="space-y-2 border-t border-zinc-800 pt-3 text-[11px]">
                  <label className="flex items-start gap-1.5 text-zinc-300">
                    <input
                      type="checkbox"
                      checked={placePlayersAtSpawns}
                      onChange={(e) => setPlacePlayersAtSpawns(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-amber-400"
                    />
                    Posicionar jogadores nos spawns ao ativar
                  </label>

                  {tokens.length > 0 && (
                    <div className="space-y-1">
                      <span className="block text-[10px] font-bold uppercase text-zinc-400">
                        Migrar tokens da cena atual:
                      </span>
                      <div className="max-h-28 space-y-1 overflow-y-auto">
                        {tokens.map((tok) => (
                          <label key={tok.id} className="flex items-center gap-1.5 text-zinc-300">
                            <input
                              type="checkbox"
                              checked={migrateTokenIds.includes(tok.id)}
                              onChange={() =>
                                setMigrateTokenIds((prev) =>
                                  prev.includes(tok.id)
                                    ? prev.filter((id) => id !== tok.id)
                                    : [...prev, tok.id],
                                )
                              }
                              className="h-3 w-3 accent-amber-400"
                            />
                            <span className="truncate">{tok.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleActivateScene()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
                  >
                    {busyAction === 'activate' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <MapIcon className="h-3.5 w-3.5" />
                    )}
                    Ativar este cenário
                  </button>
                </div>
              )}
            </aside>

            {/* Coluna 2: Canvas Sandbox + Configuração da Cena */}
            {draft ? (
              <section className="min-w-0 space-y-4">
                {/* Barra de ferramentas do Canvas */}
                <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-2.5">
                  <button
                    type="button"
                    onClick={() => setCanvasTool('select')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      canvasTool === 'select'
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    Selecionar
                  </button>

                  <button
                    type="button"
                    disabled={!selectedToken && !selectedSpawn}
                    onClick={() => setCanvasTool('move')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                      canvasTool === 'move'
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    <Move className="h-3.5 w-3.5" />
                    Mover
                  </button>

                  <button
                    type="button"
                    onClick={() => setCanvasTool('spawn')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      canvasTool === 'spawn'
                        ? 'bg-emerald-400 text-zinc-950'
                        : 'bg-zinc-950 text-emerald-300 hover:bg-zinc-800'
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5" />+ Spawn
                  </button>

                  <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-1.5 py-0.5">
                    <select
                      value={quickTypeIdx}
                      onChange={(e) => setQuickTypeIdx(Number(e.target.value))}
                      className="bg-transparent text-[11px] text-zinc-200 outline-none"
                    >
                      {GENERIC_SPAWNERS.map((sp, idx) => (
                        <option key={sp.icon_key} value={idx} className="bg-zinc-950">
                          {sp.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!isEditingActiveScene}
                      onClick={() => setCanvasTool('quick_token')}
                      className={`rounded px-2 py-1 text-[10px] font-bold transition disabled:opacity-40 ${
                        canvasTool === 'quick_token'
                          ? 'bg-sky-400 text-zinc-950'
                          : 'bg-zinc-800 text-sky-300 hover:bg-zinc-700'
                      }`}
                    >
                      + Token
                    </button>
                  </div>

                  {templates.length > 0 && (
                    <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-1.5 py-0.5">
                      <select
                        value={spawnTemplateId}
                        onChange={(e) => setSpawnTemplateId(e.target.value)}
                        className="max-w-36 bg-transparent text-[11px] text-zinc-200 outline-none"
                      >
                        <option value="" className="bg-zinc-950">
                          Template...
                        </option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id} className="bg-zinc-950">
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!isEditingActiveScene || !spawnTemplateId}
                        onClick={() => setCanvasTool('template')}
                        className={`rounded px-2 py-1 text-[10px] font-bold transition disabled:opacity-40 ${
                          canvasTool === 'template'
                            ? 'bg-purple-400 text-zinc-950'
                            : 'bg-zinc-800 text-purple-300 hover:bg-zinc-700'
                        }`}
                      >
                        + Spawnar
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowGridMetrics((v) => !v)}
                    className={`ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                      showGridMetrics ? 'bg-zinc-800 text-sky-300' : 'bg-zinc-950 text-zinc-400'
                    }`}
                  >
                    <Ruler className="h-3.5 w-3.5" />
                    Grade
                  </button>
                </div>

                {canvasHint && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-center text-[11px] font-semibold text-amber-200">
                    {canvasHint}
                  </p>
                )}

                {!isEditingActiveScene && (
                  <p className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-[11px] text-zinc-400">
                    Editando cenário inativo: imagem, escala, 5 peças e pontos de spawn funcionam
                    livremente. Para posicionar tokens ao vivo, clique em{' '}
                    <strong className="text-amber-300">Ativar este cenário</strong>.
                  </p>
                )}

                {/* Canvas interativo */}
                <div
                  ref={stageRef}
                  onClick={(e) => void handleCanvasClick(e)}
                  className={`relative w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 ${
                    canvasTool !== 'select' ? 'cursor-crosshair ring-2 ring-amber-400/50' : ''
                  }`}
                  style={{
                    aspectRatio: String(Number(draft.aspect_ratio) || 1.778),
                    backgroundImage: draft.bg_image_url
                      ? `url(${draft.bg_image_url})`
                      : 'radial-gradient(circle at center, rgba(63,63,70,0.4) 1px, transparent 1px)',
                    backgroundSize: draft.bg_image_url ? 'cover' : '24px 24px',
                    backgroundPosition: 'center',
                  }}
                >
                  {showGridMetrics && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage:
                          'linear-gradient(to right, rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px)',
                        backgroundSize: '10% 10%',
                      }}
                    >
                      <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-200">
                        {draft.width_meters}m de largura
                      </span>
                    </div>
                  )}

                  {/* Pontos de Spawn */}
                  {draft.spawn_points.map((sp) => {
                    const isSel = sp.id === selectedSpawnId;
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedSpawnId(sp.id);
                          setSelectedTokenId(null);
                          setCanvasTool('select');
                        }}
                        className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5"
                        style={{ left: `${sp.x_pct}%`, top: `${sp.y_pct}%` }}
                      >
                        <span
                          className={`flex h-7 w-7 items-center justify-center rounded-md border-2 border-emerald-300 bg-emerald-500/30 text-emerald-100 shadow ${
                            isSel ? 'scale-110 ring-2 ring-white' : ''
                          }`}
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </span>
                        <span className="rounded bg-emerald-950/90 px-1 py-0.5 text-[9px] font-bold text-emerald-200">
                          {sp.label}
                        </span>
                      </button>
                    );
                  })}

                  {/* Tokens da cena ativa */}
                  {sceneTokens.map((tok) => {
                    const isSel = tok.id === selectedTokenId;
                    const v2 = tokenV2Map.get(tok.id);
                    const isGmOnly = v2?.visibility_scope === 'gm_only';
                    const isOwnerOnly = v2?.visibility_scope === 'owner_and_gm';
                    return (
                      <button
                        key={tok.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTokenId(tok.id);
                          setSelectedSpawnId(null);
                          setCanvasTool('select');
                        }}
                        className={`absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 ${
                          tok.reveal_layer === 0 || isGmOnly ? 'opacity-60' : ''
                        }`}
                        style={{ left: `${tok.x_pct}%`, top: `${tok.y_pct}%` }}
                      >
                        <span className="relative">
                          <span
                            className={`flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 text-[11px] font-black text-zinc-950 shadow-lg ${
                              isSel
                                ? 'scale-110 ring-2 ring-amber-300'
                                : v2?.stand_summoned
                                  ? 'border-white/80 ring-2 ring-purple-400/80'
                                  : 'border-white/80'
                            }`}
                            style={{ backgroundColor: tok.color || '#7c3aed' }}
                          >
                            {tok.image_url ? (
                              <img
                                src={tok.image_url}
                                alt={tok.label}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              tok.label.slice(0, 2).toUpperCase()
                            )}
                          </span>
                          {v2?.is_pos_locked && (
                            <span
                              className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-zinc-900 bg-amber-400 text-zinc-950"
                              title="Posição travada (V2)"
                            >
                              <Lock className="h-2.5 w-2.5" />
                            </span>
                          )}
                          {(isGmOnly || isOwnerOnly) && (
                            <span
                              className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-zinc-900 bg-zinc-950 text-sky-300"
                              title={isGmOnly ? 'Apenas Mestre (V2)' : 'Dono e Mestre (V2)'}
                            >
                              <EyeOff className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </span>
                        <span className="max-w-24 truncate rounded bg-zinc-950/90 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-100">
                          {tok.label}
                        </span>
                        {v2 && v2.colony_current !== null && v2.colony_max !== null && (
                          <span className="rounded bg-purple-950/90 px-1 py-0.5 font-mono text-[8px] font-bold text-purple-200">
                            {v2.colony_current}/{v2.colony_max}
                          </span>
                        )}
                      </button>
                    );
                  })}

                  {/* Marcadores extras vindos apenas do overlay V2 (somente visualização) */}
                  {extraMarkersV2.map((marker) => (
                    <div
                      key={`v2_${marker.id}`}
                      title={`${marker.label} · ${marker.visibility_scope}`}
                      className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 opacity-80"
                      style={{ left: `${marker.x_pct}%`, top: `${marker.y_pct}%` }}
                    >
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-md border-2 border-dashed border-sky-300 text-[10px] font-black text-zinc-950 shadow"
                        style={{ backgroundColor: marker.color || '#38bdf8' }}
                      >
                        {marker.label.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="max-w-24 truncate rounded bg-zinc-950/90 px-1.5 py-0.5 text-[8px] font-semibold text-sky-200">
                        {marker.label}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Configurações gerais da cena */}
                <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-xs font-semibold text-zinc-300 md:col-span-2">
                      Nome do cenário
                      <input
                        type="text"
                        value={draft.name}
                        onChange={(e) => updateDraft('name', e.target.value)}
                        className={inputClass}
                      />
                    </label>
                    <div className="md:col-span-2">
                      <ImageUploadField
                        label="Imagem de fundo do cenário"
                        hint="WebP até 3 MB · ou URL externa"
                        value={draft.bg_image_url}
                        roomId={roomId}
                        folder="scenes"
                        kind="stand"
                        disabled={busyAction !== null}
                        onChange={(nextUrl) => updateDraft('bg_image_url', nextUrl)}
                      />
                    </div>
                    <label className="space-y-1 text-xs font-semibold text-zinc-300">
                      Largura em metros
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={draft.width_meters}
                        onChange={(e) =>
                          updateDraft('width_meters', Math.max(1, Number(e.target.value) || 1))
                        }
                        className={inputClass}
                      />
                    </label>
                    <div className="space-y-1 text-xs font-semibold text-zinc-300">
                      <div className="flex items-center justify-between gap-2">
                        <span>Proporção</span>
                        <div className="flex gap-1">
                          {ASPECT_PRESETS.map((ap) => (
                            <button
                              key={ap.label}
                              type="button"
                              onClick={() => updateDraft('aspect_ratio', ap.value)}
                              className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-400"
                            >
                              {ap.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0.1}
                        step={0.01}
                        value={draft.aspect_ratio}
                        onChange={(e) =>
                          updateDraft('aspect_ratio', Math.max(0.1, Number(e.target.value) || 1))
                        }
                        className={inputClass}
                      />
                    </div>
                  </div>

                  {/* 5 Peças do Cenário */}
                  <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                    <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-amber-300">
                      <Sparkles className="h-3.5 w-3.5" />
                      5 Peças do Cenário ({draft.five_pieces.length})
                    </h4>
                    <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
                      <input
                        type="text"
                        value={newPieceLabel}
                        onChange={(e) => setNewPieceLabel(e.target.value)}
                        placeholder="Nome da peça (ex: Balcão)"
                        className={inputClass}
                      />
                      <input
                        type="text"
                        value={newPieceDetail}
                        onChange={(e) => setNewPieceDetail(e.target.value)}
                        placeholder="Detalhe tático / interativo (opcional)"
                        className={inputClass}
                      />
                      <button
                        type="button"
                        onClick={handleAddPiece}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-amber-400"
                      >
                        + Peça
                      </button>
                    </div>
                    {draft.five_pieces.length > 0 && (
                      <ul className="space-y-1.5">
                        {draft.five_pieces.map((piece, idx) => (
                          <li
                            key={piece.id}
                            className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2"
                          >
                            <input
                              type="text"
                              value={piece.label}
                              onChange={(e) =>
                                updateDraft(
                                  'five_pieces',
                                  draft.five_pieces.map((p) =>
                                    p.id === piece.id ? { ...p, label: e.target.value } : p,
                                  ),
                                )
                              }
                              className="w-36 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
                            />
                            <input
                              type="text"
                              value={piece.detail ?? ''}
                              onChange={(e) =>
                                updateDraft(
                                  'five_pieces',
                                  draft.five_pieces.map((p) =>
                                    p.id === piece.id
                                      ? { ...p, detail: e.target.value || undefined }
                                      : p,
                                  ),
                                )
                              }
                              placeholder="Detalhe..."
                              className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
                            />
                            <button
                              type="button"
                              onClick={() => handleMovePiece(idx, -1)}
                              disabled={idx === 0}
                              className="rounded p-1 text-zinc-400 hover:text-white disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMovePiece(idx, 1)}
                              disabled={idx === draft.five_pieces.length - 1}
                              className="rounded p-1 text-zinc-400 hover:text-white disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(
                                  'five_pieces',
                                  draft.five_pieces.filter((p) => p.id !== piece.id),
                                )
                              }
                              className="rounded p-1 text-zinc-400 hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Ambiência & Notas */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-xs font-semibold text-zinc-300">
                      Ambiência
                      <textarea
                        rows={2}
                        value={draft.ambiance_note}
                        onChange={(e) => updateDraft('ambiance_note', e.target.value)}
                        className={`${inputClass} resize-y`}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-semibold text-zinc-300">
                      Notas do Mestre
                      <textarea
                        rows={2}
                        value={draft.gm_notes ?? ''}
                        onChange={(e) => updateDraft('gm_notes', e.target.value)}
                        className={`${inputClass} resize-y`}
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-300">
                      <input
                        type="checkbox"
                        checked={draft.is_standby}
                        onChange={(e) => updateDraft('is_standby', e.target.checked)}
                        className="h-4 w-4 accent-amber-400"
                      />
                      Cenário de espera
                    </label>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteScene()}
                        disabled={busyAction !== null || draft.id === activeSceneId}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Excluir
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleSaveScene()}
                        disabled={busyAction !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
                      >
                        {busyAction === 'save' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        Salvar Cenário
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            ) : (
              <section className="flex min-h-64 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 text-center text-sm text-zinc-400">
                Selecione um cenário ou crie um novo.
              </section>
            )}

            {/* Coluna 3: Inspetor de Token / Spawn */}
            <aside className="max-h-[82vh] space-y-3 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-300">
                Inspetor do Canvas
              </h3>

              {selectedSpawn && draft && (
                <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-300">
                      <MapPin className="h-3.5 w-3.5" /> Ponto de Spawn
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        updateDraft(
                          'spawn_points',
                          draft.spawn_points.filter((s) => s.id !== selectedSpawn.id),
                        );
                        setSelectedSpawnId(null);
                      }}
                      className="text-red-300 hover:text-red-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <label className="block space-y-1 text-[11px] text-zinc-300">
                    Rótulo
                    <input
                      type="text"
                      value={selectedSpawn.label}
                      onChange={(e) =>
                        updateDraft(
                          'spawn_points',
                          draft.spawn_points.map((s) =>
                            s.id === selectedSpawn.id ? { ...s, label: e.target.value } : s,
                          ),
                        )
                      }
                      className={inputClass}
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      X (%)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={selectedSpawn.x_pct}
                        onChange={(e) =>
                          updateDraft(
                            'spawn_points',
                            draft.spawn_points.map((s) =>
                              s.id === selectedSpawn.id
                                ? { ...s, x_pct: Number(e.target.value) || 0 }
                                : s,
                            ),
                          )
                        }
                        className={inputClass}
                      />
                    </label>
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      Y (%)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={selectedSpawn.y_pct}
                        onChange={(e) =>
                          updateDraft(
                            'spawn_points',
                            draft.spawn_points.map((s) =>
                              s.id === selectedSpawn.id
                                ? { ...s, y_pct: Number(e.target.value) || 0 }
                                : s,
                            ),
                          )
                        }
                        className={inputClass}
                      />
                    </label>
                  </div>
                  <p className="text-[10px] text-zinc-400">
                    Salve o cenário para gravar as posições dos spawns.
                  </p>
                </div>
              )}

              {tokenDraft && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-zinc-100">
                      {tokenDraft.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => setInspectOpen(true)}
                      className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-amber-400"
                    >
                      <Eye className="h-3 w-3" /> Prévia
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="col-span-2 space-y-1 text-[11px] text-zinc-300">
                      Rótulo
                      <input
                        type="text"
                        value={tokenDraft.label}
                        onChange={(e) => updateTokenDraft('label', e.target.value)}
                        className={inputClass}
                      />
                    </label>
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      Tipo
                      <select
                        value={tokenDraft.entity_type}
                        onChange={(e) =>
                          updateTokenDraft('entity_type', e.target.value as EntityType)
                        }
                        className={inputClass}
                      >
                        <option value="character">Personagem</option>
                        <option value="npc">NPC</option>
                        <option value="enemy">Inimigo</option>
                        <option value="prop">Objeto</option>
                        <option value="item">Item</option>
                        <option value="area">Área</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      Cor
                      <input
                        type="color"
                        value={tokenDraft.color || '#7c3aed'}
                        onChange={(e) => updateTokenDraft('color', e.target.value)}
                        className="h-7 w-full cursor-pointer rounded border border-zinc-700 bg-zinc-950"
                      />
                    </label>
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      Revelação
                      <select
                        value={tokenDraft.reveal_layer}
                        onChange={(e) =>
                          updateTokenDraft(
                            'reveal_layer',
                            Number(e.target.value) as RevealLayer,
                          )
                        }
                        className={inputClass}
                      >
                        <option value={0}>0 (Oculto)</option>
                        <option value={1}>1 (Camada 1)</option>
                        <option value={2}>2 (Camada 2)</option>
                        <option value={3}>3 (Camada 3)</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      Zona fixa
                      <select
                        value={tokenDraft.zone_override ?? ''}
                        onChange={(e) =>
                          updateTokenDraft(
                            'zone_override',
                            (e.target.value || null) as ZoneKey | null,
                          )
                        }
                        className={inputClass}
                      >
                        <option value="">Automática</option>
                        <option value="colado">Colado</option>
                        <option value="perto">Perto</option>
                        <option value="medio">Médio</option>
                        <option value="longe">Longe</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      X (%)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={tokenDraft.x_pct}
                        onChange={(e) =>
                          updateTokenDraft('x_pct', Number(e.target.value) || 0)
                        }
                        className={inputClass}
                      />
                    </label>
                    <label className="space-y-1 text-[10px] text-zinc-400">
                      Y (%)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={tokenDraft.y_pct}
                        onChange={(e) =>
                          updateTokenDraft('y_pct', Number(e.target.value) || 0)
                        }
                        className={inputClass}
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-300">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={tokenDraft.is_pickable}
                        onChange={(e) => updateTokenDraft('is_pickable', e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-400"
                      />
                      Item pegável
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        updateTokenDraft(
                          'reveal_layer',
                          (tokenDraft.reveal_layer >= 1 ? 0 : 1) as RevealLayer,
                        )
                      }
                      className="inline-flex items-center gap-1 text-[10px] text-zinc-300 hover:text-amber-300"
                    >
                      {tokenDraft.reveal_layer >= 1 ? (
                        <>
                          <EyeOff className="h-3 w-3" /> Esconder
                        </>
                      ) : (
                        <>
                          <Eye className="h-3 w-3" /> Mostrar
                        </>
                      )}
                    </button>
                  </div>

                  <label className="block space-y-1 text-[10px] text-zinc-400">
                    URL da imagem
                    <input
                      type="url"
                      value={tokenDraft.image_url ?? ''}
                      onChange={(e) =>
                        updateTokenDraft('image_url', e.target.value.trim() || null)
                      }
                      placeholder="https://..."
                      className={inputClass}
                    />
                  </label>
                  <label className="block space-y-1 text-[10px] text-zinc-400">
                    Nome do Stand
                    <input
                      type="text"
                      value={tokenDraft.stand_name ?? ''}
                      onChange={(e) => updateTokenDraft('stand_name', e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="block space-y-1 text-[10px] text-zinc-400">
                    Arte do Stand (URL)
                    <input
                      type="url"
                      value={tokenDraft.stand_art_url ?? ''}
                      onChange={(e) =>
                        updateTokenDraft('stand_art_url', e.target.value.trim() || null)
                      }
                      placeholder="https://..."
                      className={inputClass}
                    />
                  </label>

                  {/* Stats rápidos */}
                  <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
                    <span className="text-[10px] font-bold uppercase text-zinc-400">
                      Status do Stand
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {STAND_AXES.map((axis) => (
                        <label key={axis.key} className="space-y-0.5 text-[9px] text-zinc-400">
                          {axis.label}
                          <select
                            value={
                              typeof tokenDraft.stats?.[axis.key] === 'string'
                                ? (tokenDraft.stats[axis.key] as string)
                                : ''
                            }
                            onChange={(e) => updateTokenStat(axis.key, e.target.value)}
                            className="w-full rounded border border-zinc-700 bg-zinc-950 px-1 py-1 text-[10px] text-zinc-100"
                          >
                            <option value="">—</option>
                            {RANK_VALUES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Camadas e resumo */}
                  <div className="space-y-1.5">
                    <textarea
                      rows={2}
                      value={tokenDraft.layer_1}
                      onChange={(e) => updateTokenDraft('layer_1', e.target.value)}
                      placeholder="Camada 1 (visual)"
                      className={`${inputClass} resize-y`}
                    />
                    <textarea
                      rows={2}
                      value={tokenDraft.layer_2}
                      onChange={(e) => updateTokenDraft('layer_2', e.target.value)}
                      placeholder="Camada 2 (investigação)"
                      className={`${inputClass} resize-y`}
                    />
                    <textarea
                      rows={2}
                      value={tokenDraft.layer_3}
                      onChange={(e) => updateTokenDraft('layer_3', e.target.value)}
                      placeholder="Camada 3 (segredo)"
                      className={`${inputClass} resize-y`}
                    />
                    <textarea
                      rows={2}
                      value={tokenDraft.rule_summary ?? ''}
                      onChange={(e) => updateTokenDraft('rule_summary', e.target.value)}
                      placeholder="Resumo de habilidade/regras"
                      className={`${inputClass} resize-y`}
                    />
                    <textarea
                      rows={2}
                      value={tokenDraft.gm_only_notes ?? ''}
                      onChange={(e) => updateTokenDraft('gm_only_notes', e.target.value)}
                      placeholder="Notas secretas do Mestre"
                      className={`${inputClass} resize-y`}
                    />
                  </div>

                  {/* Hotspot */}
                  <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
                    <label className="flex items-center justify-between text-[11px] font-semibold text-zinc-200">
                      <span>Hotspot interativo</span>
                      <input
                        type="checkbox"
                        checked={Boolean(tokenDraft.hotspot_config?.enabled)}
                        onChange={(e) =>
                          updateTokenDraft('hotspot_config', {
                            ...tokenDraft.hotspot_config,
                            enabled: e.target.checked,
                          })
                        }
                        className="h-3.5 w-3.5 accent-amber-400"
                      />
                    </label>
                    {tokenDraft.hotspot_config?.enabled && (
                      <div className="space-y-1.5">
                        <input
                          type="text"
                          value={tokenDraft.hotspot_config.label ?? ''}
                          onChange={(e) =>
                            updateTokenDraft('hotspot_config', {
                              ...tokenDraft.hotspot_config,
                              label: e.target.value,
                            })
                          }
                          placeholder="Rótulo (ex: Vasculhar gaveta)"
                          className={inputClass}
                        />
                        <label className="inline-flex items-center gap-1.5 text-[10px] text-zinc-300">
                          <input
                            type="checkbox"
                            checked={Boolean(tokenDraft.hotspot_config.has_test)}
                            onChange={(e) =>
                              updateTokenDraft('hotspot_config', {
                                ...tokenDraft.hotspot_config,
                                has_test: e.target.checked,
                              })
                            }
                            className="h-3 w-3 accent-amber-400"
                          />
                          Exige teste
                        </label>
                        {tokenDraft.hotspot_config.has_test && (
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={tokenDraft.hotspot_config.stat ?? ''}
                              onChange={(e) =>
                                updateTokenDraft('hotspot_config', {
                                  ...tokenDraft.hotspot_config,
                                  stat: e.target.value,
                                })
                              }
                              placeholder="Atributo"
                              className={inputClass}
                            />
                            <input
                              type="number"
                              value={tokenDraft.hotspot_config.modifier ?? 0}
                              onChange={(e) =>
                                updateTokenDraft('hotspot_config', {
                                  ...tokenDraft.hotspot_config,
                                  modifier: Number(e.target.value) || 0,
                                })
                              }
                              placeholder="Mod."
                              className={inputClass}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Ferimentos rápidos do token */}
                  {tokenDraft.entity_type !== 'character' && (
                    <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold uppercase text-zinc-400">Saúde</span>
                        <span className="font-semibold text-zinc-200">
                          {tokenDraft.current_wounds
                            ? getHealthLabelPt(getHealthLabel(tokenDraft.current_wounds))
                            : 'Ileso'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(['light', 'moderate', 'severe'] as const).map((sev) => (
                          <button
                            key={sev}
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleApplyWound(sev)}
                            className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-amber-400"
                          >
                            + {sev === 'light' ? 'Leve' : sev === 'moderate' ? 'Mod.' : 'Grave'}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleResetTokenWounds()}
                          className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-400 hover:text-white"
                        >
                          Zerar
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedTokenV2 && (
                    <div className="space-y-1 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5 text-[10px] text-zinc-300">
                      <span className="block font-bold uppercase text-sky-300">Estado V2</span>
                      <div className="grid grid-cols-2 gap-1">
                        <span>
                          Escopo:{' '}
                          <strong className="text-zinc-100">
                            {selectedTokenV2.visibility_scope === 'gm_only'
                              ? 'Só Mestre'
                              : selectedTokenV2.visibility_scope === 'owner_and_gm'
                                ? 'Dono + Mestre'
                                : 'Público'}
                          </strong>
                        </span>
                        <span>
                          Posição:{' '}
                          <strong
                            className={
                              selectedTokenV2.is_pos_locked
                                ? 'text-amber-300'
                                : 'text-zinc-100'
                            }
                          >
                            {selectedTokenV2.is_pos_locked ? 'Travada' : 'Livre'}
                          </strong>
                        </span>
                        <span>
                          Stand:{' '}
                          <strong className="text-zinc-100">
                            {selectedTokenV2.stand_projected
                              ? 'Projetado'
                              : selectedTokenV2.stand_summoned
                                ? 'Invocado'
                                : 'Recolhido'}
                          </strong>
                        </span>
                        {selectedTokenV2.colony_current !== null &&
                          selectedTokenV2.colony_max !== null && (
                            <span>
                              Colônia:{' '}
                              <strong className="text-purple-200">
                                {selectedTokenV2.colony_current}/{selectedTokenV2.colony_max}
                              </strong>
                            </span>
                          )}
                        {selectedTokenV2.prop_state && (
                          <span className="col-span-2">
                            Estado do objeto:{' '}
                            <strong className="text-zinc-100">
                              {selectedTokenV2.prop_state}
                            </strong>
                          </span>
                        )}
                        {selectedTokenV2.area_shape && (
                          <span className="col-span-2">
                            Formato da área:{' '}
                            <strong className="text-zinc-100">
                              {selectedTokenV2.area_shape}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Visibilidade ao vivo */}
                  <VisibilityControls
                    mode="token"
                    value={tokenDraft.visibility_config}
                    saving={busyAction === 'vis_tok'}
                    onChange={(patch) => void handleTokenVisibility(patch)}
                  />

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleSaveToken()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
                    >
                      {busyAction === 'save_tok' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Salvar Token
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDeleteToken()}
                      className="rounded-lg border border-red-500/40 bg-red-500/10 p-2 text-red-300 hover:bg-red-500/20 disabled:opacity-50"
                      title="Remover token"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {!selectedSpawn && !tokenDraft && (
                <p className="py-4 text-xs text-zinc-500">
                  Clique em um token ou ponto de spawn no canvas para editar suas propriedades,
                  camadas, hotspot e visibilidade.
                </p>
              )}

              {/* Lista rápida de spawns do cenário */}
              {draft && draft.spawn_points.length > 0 && (
                <div className="space-y-1.5 border-t border-zinc-800 pt-3">
                  <span className="text-[10px] font-bold uppercase text-zinc-400">
                    Spawns ({draft.spawn_points.length})
                  </span>
                  <div className="space-y-1">
                    {draft.spawn_points.map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => {
                          setSelectedSpawnId(sp.id);
                          setSelectedTokenId(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg border px-2 py-1 text-[11px] transition ${
                          sp.id === selectedSpawnId
                            ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-200'
                            : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span className="truncate">{sp.label}</span>
                        <span className="font-mono text-[10px] text-zinc-500">
                          {sp.x_pct.toFixed(0)}%, {sp.y_pct.toFixed(0)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      <InspectCardModal
        target={inspectTarget}
        onClose={() => setInspectOpen(false)}
        footerSlot={
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-400">Prévia do card</span>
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
        }
      />
    </div>
  );
}