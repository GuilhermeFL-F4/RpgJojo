import { useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import {
  AlertTriangle,
  Columns4,
  Crosshair,
  Eraser,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  MousePointer2,
  Move,
  Pencil,
  Plus,
  Radar,
  Radio,
  RotateCcw,
  Ruler,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BoardV2RoomState,
  Character,
  ParticipantPublic,
  RoomMode,
  RoomRulesConfig,
  Scene,
  SceneToken,
  SceneTokenV2,
  VisibilityScope,
  ZoneKey,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { GENERIC_SPAWNERS } from '../../lib/spawners';
import {
  ZONE_META,
  clampPointToMaxMeters,
  distanceMetersBetweenTokens,
  distanceToZone,
  estimateZonesMovedByDistance,
  formatMetersPt,
  getInitialProjectedStandPos,
  getStandRangeRadiusPct,
} from '../../lib/rules/zones';
import { getHealthLabel } from '../../lib/rules/wounds';
import type {
  BoardPing,
  CameraFocusEvent,
  EphemeralStroke,
  StrokePoint,
  StrokeVisibility,
} from './useBoardBroadcast';
import { ZoneColumnsView } from './ZoneColumnsView';

type CanvasTool = 'select' | 'move' | 'ruler' | 'ping' | 'draw' | 'focus';

interface MapCanvasProps {
  creds: SessionCreds;
  isGm: boolean;
  roomMode: RoomMode;
  roomV2: BoardV2RoomState | null;
  mysteryUsedMeters: number;
  scenes: Scene[];
  scene: Scene;
  tokens: SceneToken[];
  tokenV2Map: Map<string, SceneTokenV2>;
  extraMarkersV2: SceneTokenV2[];
  myCharacter: Character | null;
  allCharacters: Character[];
  participants: ParticipantPublic[];
  rulesConfig: RoomRulesConfig;
  selectedId: string | null;
  moveArmed: boolean;
  standMoveArmed: boolean;
  pings: BoardPing[];
  strokes: EphemeralStroke[];
  cameraFocus: CameraFocusEvent | null;
  getVisibleLabel: (tok: SceneToken) => string;
  getVisibleStandLabel: (tok: SceneToken) => string;
  getStandArtUrl: (tok: SceneToken) => string | null;
  canShowPortrait: (tok: SceneToken) => boolean;
  canShowStandArt: (tok: SceneToken) => boolean;
  canInspectToken: (tok: SceneToken) => boolean;
  canMoveSelected: boolean;
  combatActionBlocked?: boolean;
  combatActionBlockedReason?: string;
  onSelectId: (id: string | null) => void;
  onSetMoveArmed: (armed: boolean) => void;
  onSetStandMoveArmed: (armed: boolean) => void;
  onInspectToken: (tok: SceneToken) => void;
  onSendPing: (sceneId: string, xPct: number, yPct: number) => void;
  onSendStroke: (sceneId: string, points: StrokePoint[], visibility: StrokeVisibility) => void;
  onClearStrokes: (scope?: 'public' | 'secret' | 'all') => void;
  onSendCameraFocus: (
    sceneId: string,
    xPct: number,
    yPct: number,
    zoom?: number,
    label?: string,
  ) => void;
  onClearCameraFocus: () => void;
  onOpenStudio?: () => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

function getRelativePct(
  clientX: number,
  clientY: number,
  el: HTMLElement,
): { xPct: number; yPct: number } {
  const rect = el.getBoundingClientRect();
  const xPct = Number(
    Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)).toFixed(2),
  );
  const yPct = Number(
    Math.min(100, Math.max(0, ((clientY - rect.top) / rect.height) * 100)).toFixed(2),
  );
  return { xPct, yPct };
}

function pointsToSvgPath(points: StrokePoint[]): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

export function MapCanvas({
  creds,
  isGm,
  roomMode,
  roomV2,
  mysteryUsedMeters,
  scenes,
  scene,
  tokens,
  tokenV2Map,
  extraMarkersV2,
  myCharacter,
  allCharacters,
  participants,
  rulesConfig,
  selectedId,
  moveArmed,
  standMoveArmed,
  pings,
  strokes,
  cameraFocus,
  getVisibleLabel,
  getVisibleStandLabel,
  getStandArtUrl,
  canShowPortrait,
  canShowStandArt,
  canInspectToken,
  canMoveSelected,
  combatActionBlocked = false,
  combatActionBlockedReason,
  onSelectId,
  onSetMoveArmed,
  onSetStandMoveArmed,
  onInspectToken,
  onSendPing,
  onSendStroke,
  onClearStrokes,
  onSendCameraFocus,
  onClearCameraFocus,
  onOpenStudio,
  onRefresh,
  onError,
}: MapCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'canvas' | 'columns'>('canvas');
  const [tool, setTool] = useState<CanvasTool>('select');
  const [strokeVisibility, setStrokeVisibility] = useState<StrokeVisibility>('public');
  const [showStandRing, setShowStandRing] = useState(false);
  const [rulerTarget, setRulerTarget] = useState<{ x_pct: number; y_pct: number } | null>(null);
  const [draftPoints, setDraftPoints] = useState<StrokePoint[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Spawner rápido + Marca Secreta (Mestre)
  const [spawnName, setSpawnName] = useState('');
  const [markerComposerOpen, setMarkerComposerOpen] = useState(false);
  const [markerLabel, setMarkerLabel] = useState('');
  const [markerNote, setMarkerNote] = useState('');
  const [markerScope, setMarkerScope] = useState<VisibilityScope>('gm_only');
  const [markerOwnerId, setMarkerOwnerId] = useState<string>('');
  const [markerColor, setMarkerColor] = useState('#38bdf8');

  const widthMeters = Number(scene.width_meters) || 25;
  const aspectRatio = Number(scene.aspect_ratio) || 1.778;
  const overlayKey = roomV2?.scene_overlay ?? 'none';

  const myToken = useMemo(
    () =>
      myCharacter
        ? (tokens.find((t) => t.entity_type === 'character' && t.ref_id === myCharacter.id) ?? null)
        : null,
    [tokens, myCharacter],
  );

  // Se selectedId for "stand:<tokenId>", resolve o token do Usuário dono
  const selectedStandOwnerId =
    selectedId && selectedId.startsWith('stand:') ? selectedId.slice('stand:'.length) : null;

  const selectedToken = useMemo(() => {
    if (!selectedId) return null;
    if (selectedStandOwnerId) {
      return tokens.find((t) => t.id === selectedStandOwnerId) ?? null;
    }
    return tokens.find((t) => t.id === selectedId) ?? null;
  }, [tokens, selectedId, selectedStandOwnerId]);

  const selectedMarker = useMemo(
    () => (selectedId ? (extraMarkersV2.find((m) => m.id === selectedId) ?? null) : null),
    [extraMarkersV2, selectedId],
  );

  const charactersById = useMemo(() => {
    const map = new Map<string, Character>();
    if (myCharacter) map.set(myCharacter.id, myCharacter);
    for (const ch of allCharacters) {
      map.set(ch.id, ch);
    }
    return map;
  }, [myCharacter, allCharacters]);

  const areaTokens = useMemo(
    () => tokens.filter((t) => t.entity_type === 'area'),
    [tokens],
  );

  const pointTokens = useMemo(
    () => tokens.filter((t) => t.entity_type !== 'area'),
    [tokens],
  );

  const scenePings = useMemo(
    () => pings.filter((p) => p.scene_id === scene.id),
    [pings, scene.id],
  );

  const sceneStrokes = useMemo(
    () => strokes.filter((s) => s.scene_id === scene.id),
    [strokes, scene.id],
  );

  const publicStrokesCount = sceneStrokes.filter((s) => s.visibility === 'public').length;
  const secretStrokesCount = sceneStrokes.filter((s) => s.visibility === 'secret').length;

  const activeCameraFocus = cameraFocus && cameraFocus.scene_id === scene.id ? cameraFocus : null;

  // Âncora da Régua e do Anel de Alcance (sempre no Usuário!)
  const anchorToken = selectedToken ?? myToken ?? pointTokens[0] ?? null;

  // Mostra anel de alcance automaticamente quando standMoveArmed estiver ativo!
  const standRingInfo = useMemo(() => {
    const ringTarget = standMoveArmed ? myToken : showStandRing ? anchorToken : null;
    if (!ringTarget) return null;
    const linked =
      ringTarget.entity_type === 'character' && ringTarget.ref_id
        ? charactersById.get(ringTarget.ref_id) ?? null
        : null;
    const zone = ((linked?.core_data.max_zone ?? myCharacter?.core_data.max_zone ?? 'colado') ||
      'colado') as ZoneKey;
    const ring = getStandRangeRadiusPct(zone, widthMeters, aspectRatio);
    return { anchor: ringTarget, zone, ring };
  }, [showStandRing, standMoveArmed, myToken, anchorToken, charactersById, myCharacter, widthMeters, aspectRatio]);

  const mysteryBudget = Number(roomV2?.mystery_move_budget_meters ?? 15);
  const mysteryUsed = Number(mysteryUsedMeters || 0);

  const effectiveTool: CanvasTool = standMoveArmed || moveArmed ? 'move' : tool;

  function selectTool(next: CanvasTool) {
    if (next === 'move' && !isGm && combatActionBlocked) {
      onSetMoveArmed(false);
      onSetStandMoveArmed(false);
      onError(combatActionBlockedReason || 'Aguarde seu turno para se mover no combate.');
      return;
    }
    setTool(next);
    if (next === 'move') {
      if (selectedStandOwnerId && myToken && selectedStandOwnerId === myToken.id) {
        onSetMoveArmed(false);
        onSetStandMoveArmed(true);
      } else if (canMoveSelected && (selectedToken || selectedMarker)) {
        onSetMoveArmed(true);
        onSetStandMoveArmed(false);
      }
    } else {
      onSetMoveArmed(false);
      onSetStandMoveArmed(false);
      if (next !== 'ruler') setRulerTarget(null);
    }
  }

  async function handleStageClick(e: MouseEvent<HTMLDivElement>) {
    if (!stageRef.current) return;
    if (effectiveTool === 'draw') return;

    const { xPct, yPct } = getRelativePct(e.clientX, e.clientY, stageRef.current);

    if (effectiveTool === 'ping') {
      onSendPing(scene.id, xPct, yPct);
      return;
    }

    if (effectiveTool === 'focus' && isGm) {
      onSendCameraFocus(scene.id, xPct, yPct, 1.55, scene.name);
      setTool('select');
      return;
    }

    if (effectiveTool === 'ruler') {
      setRulerTarget({ x_pct: xPct, y_pct: yPct });
      return;
    }

    // Mover Stand projetado respeitando a distância máxima definida na ficha (max_zone)
    if (standMoveArmed && myToken && myCharacter) {
      if (!isGm && combatActionBlocked) {
        onSetStandMoveArmed(false);
        onError(combatActionBlockedReason || 'Aguarde seu turno para mover o Stand no combate.');
        return;
      }
      const maxZone = (myCharacter.core_data.max_zone || 'colado') as ZoneKey;
      const maxMeters = ZONE_META[maxZone].maxMeters;
      const dist = distanceMetersBetweenTokens(
        myToken,
        { x_pct: xPct, y_pct: yPct },
        widthMeters,
        aspectRatio,
      );

      if (Number.isFinite(maxMeters) && dist > maxMeters + 0.05) {
        onError(
          `Fora do alcance do Stand (${ZONE_META[maxZone].label} — máx. ${maxMeters}m). Você clicou a ${formatMetersPt(dist)} do Usuário.`,
        );
        return;
      }

      setBusyKey('move_stand');
      try {
        await api.playerMoveOwnStand(creds, {
          summoned: true,
          projected: true,
          standXPct: xPct,
          standYPct: yPct,
        });
        onSetStandMoveArmed(false);
        if (tool === 'move') setTool('select');
        await onRefresh();
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Não foi possível mover o Stand projetado.');
      } finally {
        setBusyKey(null);
      }
      return;
    }

    if (moveArmed && canMoveSelected && (selectedToken || selectedMarker)) {
      const isMovingMarker = Boolean(selectedMarker && !selectedToken);
      const origin = selectedToken
        ? { x_pct: selectedToken.x_pct, y_pct: selectedToken.y_pct }
        : { x_pct: selectedMarker!.x_pct, y_pct: selectedMarker!.y_pct };
      const targetId = selectedToken ? selectedToken.id : selectedMarker!.id;
      const distMeters = distanceMetersBetweenTokens(
        origin,
        { x_pct: xPct, y_pct: yPct },
        widthMeters,
        aspectRatio,
      );
      const zonesMoved = isGm || isMovingMarker ? 0 : estimateZonesMovedByDistance(distMeters);

      setBusyKey(`move_${targetId}`);
      try {
        await api.moveTokenV2(creds, {
          tokenId: targetId,
          xPct,
          yPct,
          zonesMoved,
        });

        // Se o próprio Usuário se moveu enquanto o Stand está projetado, garante que o Stand continue dentro do limite!
        if (
          myToken &&
          myCharacter &&
          targetId === myToken.id
        ) {
          const myV2 = tokenV2Map.get(myToken.id);
          if (myV2?.stand_projected && myV2.stand_x_pct != null && myV2.stand_y_pct != null) {
            const maxZone = (myCharacter.core_data.max_zone || 'colado') as ZoneKey;
            const maxMeters = ZONE_META[maxZone].maxMeters;
            const clamped = clampPointToMaxMeters(
              { x_pct: xPct, y_pct: yPct },
              { x_pct: myV2.stand_x_pct, y_pct: myV2.stand_y_pct },
              maxMeters,
              widthMeters,
              aspectRatio,
            );
            if (clamped.clamped) {
              await api.playerMoveOwnStand(creds, {
                summoned: true,
                projected: true,
                standXPct: clamped.x_pct,
                standYPct: clamped.y_pct,
              });
            }
          }
        }

        onSetMoveArmed(false);
        if (tool === 'move') setTool('select');
        await onRefresh();
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Não foi possível mover o elemento.');
      } finally {
        setBusyKey(null);
      }
    }
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (effectiveTool !== 'draw' || !stageRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { xPct, yPct } = getRelativePct(e.clientX, e.clientY, stageRef.current);
    setDraftPoints([{ x: xPct, y: yPct }]);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (effectiveTool !== 'draw' || !draftPoints || !stageRef.current) return;
    const { xPct, yPct } = getRelativePct(e.clientX, e.clientY, stageRef.current);
    const last = draftPoints[draftPoints.length - 1];
    if (last && Math.hypot(xPct - last.x, yPct - last.y) < 0.7) return;
    setDraftPoints((prev) => (prev ? [...prev.slice(-110), { x: xPct, y: yPct }] : null));
  }

  function handlePointerUp() {
    if (effectiveTool !== 'draw' || !draftPoints) return;
    if (draftPoints.length >= 2) {
      onSendStroke(scene.id, draftPoints, strokeVisibility);
    }
    setDraftPoints(null);
  }

  async function handleSwitchScene(nextSceneId: string) {
    if (!isGm || !nextSceneId || nextSceneId === scene.id || busyKey) return;
    setBusyKey('switch_scene');
    try {
      await api.gmSwitchScene(creds, { newSceneId: nextSceneId, placePlayersAtSpawns: true });
      onSelectId(null);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao trocar de cenário.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUndo() {
    if (!isGm || busyKey) return;
    setBusyKey('undo');
    try {
      await api.gmUndoLast(creds);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Nada para desfazer no momento.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQuickSpawn(preset: (typeof GENERIC_SPAWNERS)[number]) {
    if (!isGm || busyKey) return;
    setBusyKey(`spawn_${preset.icon_key}`);
    try {
      const created = await api.gmSpawnToken(creds, {
        scene_id: scene.id,
        entity_type: preset.entity_type,
        icon_key: preset.icon_key,
        label: spawnName.trim() || preset.label,
        color: preset.color,
        x_pct: 50,
        y_pct: 50,
        reveal_layer: preset.entity_type === 'enemy' ? 0 : 1,
        is_pickable: preset.entity_type === 'item',
        ...(rulesConfig.default_token_visibility
          ? { visibility_config: rulesConfig.default_token_visibility }
          : {}),
      });
      setSpawnName('');
      onSelectId(created.id);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao criar token na cena.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateSecretMarker() {
    if (!isGm || !markerLabel.trim() || busyKey) return;
    setBusyKey('spawn_marker');
    try {
      const created = await api.gmUpsertSecretMarker(creds, {
        scene_id: scene.id,
        entity_type: 'marker',
        label: markerLabel.trim(),
        layer_1: markerNote.trim(),
        color: markerColor,
        x_pct: 50,
        y_pct: 50,
        visibility_scope: markerScope,
        owner_participant_id:
          markerScope === 'owner_and_gm'
            ? (markerOwnerId || participants.find((p) => p.role === 'player')?.id || null)
            : null,
      });
      setMarkerLabel('');
      setMarkerNote('');
      setMarkerComposerOpen(false);
      onSelectId(created.id);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao criar marca secreta.');
    } finally {
      setBusyKey(null);
    }
  }

  const stageTransformStyle = activeCameraFocus
    ? {
        transformOrigin: `${activeCameraFocus.x_pct}% ${activeCameraFocus.y_pct}%`,
        transform: `scale(${Math.min(1.85, Math.max(1.2, activeCameraFocus.zoom || 1.5))})`,
      }
    : undefined;

  const cursorClass =
    standMoveArmed || moveArmed
      ? 'cursor-crosshair'
      : effectiveTool === 'ping' || effectiveTool === 'focus' || effectiveTool === 'ruler'
        ? 'cursor-crosshair'
        : effectiveTool === 'draw'
          ? 'cursor-crosshair touch-none'
          : 'cursor-default';

  const myStandMaxZone = ((myCharacter?.core_data.max_zone || 'colado') as ZoneKey);
  const myStandMaxLabel = ZONE_META[myStandMaxZone];

  return (
    <div className="space-y-3">
      {/* Cabeçalho da Cena + Toolbar de Ferramentas */}
      <div className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/75 px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isGm && scenes.length > 1 ? (
              <select
                aria-label="Trocar cenário ativo"
                value={scene.id}
                disabled={busyKey !== null}
                onChange={(e) => void handleSwitchScene(e.target.value)}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-bold text-zinc-100 outline-none focus:border-amber-400"
              >
                {scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name} ({sc.width_meters}m)
                  </option>
                ))}
              </select>
            ) : (
              <h2 className="text-sm font-bold text-zinc-100">{scene.name}</h2>
            )}

            <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              {widthMeters}m
            </span>

            {roomMode === 'modo_a' && !isGm && myToken && (
              <span className="rounded-full border border-purple-500/40 bg-purple-500/15 px-2.5 py-0.5 text-[10px] font-bold text-purple-200">
                Deslocamento:{' '}
                {mysteryBudget >= 500
                  ? 'Livre'
                  : `${formatMetersPt(mysteryUsed)} / ${mysteryBudget}m`}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isGm && (
              <>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleUndo()}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-zinc-300 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
                  title="Desfazer última ação registrada"
                >
                  <RotateCcw className="h-3 w-3" />
                  Desfazer
                </button>
                {onOpenStudio && (
                  <button
                    type="button"
                    onClick={onOpenStudio}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-zinc-300 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    <Wrench className="h-3 w-3" />
                    Estúdio
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setViewMode((v) => (v === 'canvas' ? 'columns' : 'canvas'))}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-400"
            >
              {viewMode === 'canvas' ? (
                <>
                  <Columns4 className="h-3.5 w-3.5 text-amber-400" />
                  4 Colunas
                </>
              ) : (
                <>
                  <MapIcon className="h-3.5 w-3.5 text-amber-400" />
                  Mapa 2D
                </>
              )}
            </button>
          </div>
        </div>

        {/* Barra de ferramentas do Canvas */}
        {viewMode === 'canvas' && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/80 pt-2">
            {(
              [
                ['select', 'Selecionar', MousePointer2],
                ['move', 'Mover', Move],
                ['ruler', 'Régua', Ruler],
                ['ping', 'Ping', Radio],
                ['draw', 'Rascunho', Pencil],
              ] as const
            ).map(([key, label, Icon]) => {
              const active = effectiveTool === key;
              const blockedMove = key === 'move' && !isGm && combatActionBlocked;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={blockedMove}
                  title={blockedMove ? combatActionBlockedReason || 'Aguarde seu turno' : undefined}
                  onClick={() => selectTool(key)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? 'border-amber-400 bg-amber-400 text-zinc-950'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {label}
                </button>
              );
            })}

            {/* Seletor Público / Secreto do Rascunho */}
            {effectiveTool === 'draw' && (
              <div className="inline-flex items-center rounded-lg border border-zinc-700 bg-zinc-950 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setStrokeVisibility('public')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-bold transition ${
                    strokeVisibility === 'public'
                      ? 'bg-amber-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Globe className="h-2.5 w-2.5" />
                  Todos veem
                </button>
                <button
                  type="button"
                  onClick={() => setStrokeVisibility('secret')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-bold transition ${
                    strokeVisibility === 'secret'
                      ? 'bg-sky-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <EyeOff className="h-2.5 w-2.5" />
                  {isGm ? 'Só Mestre' : 'Secreto (Eu + GM)'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowStandRing((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                showStandRing || standMoveArmed
                  ? 'border-purple-400 bg-purple-500/20 text-purple-200'
                  : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
              }`}
              title="Exibir alcance do Stand centrado no Usuário"
            >
              <Radar className="h-3 w-3" />
              Alcance
            </button>

            {isGm && (
              <button
                type="button"
                onClick={() => selectTool(effectiveTool === 'focus' ? 'select' : 'focus')}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                  effectiveTool === 'focus'
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
                }`}
                title="Clique no mapa para focar a câmera de toda a mesa"
              >
                <Crosshair className="h-3 w-3" />
                Focar
              </button>
            )}

            {publicStrokesCount > 0 && (
              <button
                type="button"
                onClick={() => onClearStrokes('public')}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-zinc-300 hover:border-red-400 hover:text-red-300"
                title="Limpar rascunhos públicos"
              >
                <Eraser className="h-3 w-3" />
                Limpar Públicos ({publicStrokesCount})
              </button>
            )}

            {secretStrokesCount > 0 && (
              <button
                type="button"
                onClick={() => onClearStrokes('secret')}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:border-red-400 hover:text-red-300"
                title="Limpar rascunhos secretos"
              >
                <Eraser className="h-3 w-3" />
                Limpar Secretos ({secretStrokesCount})
              </button>
            )}

            {busyKey && <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-amber-400" />}
          </div>
        )}
      </div>

      {/* Banners contextuais do Canvas */}
      {viewMode === 'canvas' && standMoveArmed && (
        <div className="flex items-center justify-between rounded-xl border border-purple-400/50 bg-purple-500/15 px-3 py-2 text-xs font-semibold text-purple-100">
          <span>
            Mover Stand Projetado: toque dentro do anel roxo (
            <strong>
              {myStandMaxLabel.label} {myStandMaxLabel.rangeLabel}
            </strong>
            ).
          </span>
          <button
            type="button"
            onClick={() => onSetStandMoveArmed(false)}
            className="rounded-lg bg-zinc-950/70 px-2 py-0.5 text-[11px] text-purple-200 hover:text-white"
          >
            Cancelar
          </button>
        </div>
      )}

      {viewMode === 'canvas' && moveArmed && !standMoveArmed && (selectedToken || selectedMarker) && (
        <div className="flex items-center justify-between rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-100">
          <span>
            Mover:{' '}
            <strong>
              {selectedToken ? getVisibleLabel(selectedToken) : selectedMarker?.label}
            </strong>{' '}
            — toque/clique no destino no mapa.
          </span>
          <button
            type="button"
            onClick={() => {
              onSetMoveArmed(false);
              if (tool === 'move') setTool('select');
            }}
            className="rounded-lg bg-zinc-950/70 px-2 py-0.5 text-[11px] text-amber-200 hover:text-white"
          >
            Cancelar
          </button>
        </div>
      )}

      {viewMode === 'canvas' && activeCameraFocus && (
        <div className="flex items-center justify-between rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-100">
          <span className="inline-flex items-center gap-1.5">
            <Crosshair className="h-3.5 w-3.5 text-sky-300" />
            Foco da câmera por <strong>{activeCameraFocus.by}</strong>
            {activeCameraFocus.label ? ` — ${activeCameraFocus.label}` : ''}
          </span>
          <button
            type="button"
            onClick={onClearCameraFocus}
            className="rounded-lg bg-zinc-950/80 px-2 py-0.5 text-[11px] font-semibold text-sky-200 hover:text-white"
          >
            Resetar zoom
          </button>
        </div>
      )}

      {/* Palco 2D ou Fallback 4 Colunas */}
      {viewMode === 'columns' ? (
        <ZoneColumnsView
          scene={scene}
          tokens={tokens}
          tokenV2Map={tokenV2Map}
          extraMarkersV2={extraMarkersV2}
          selectedId={selectedStandOwnerId ?? selectedId}
          referenceTokenId={myToken?.id ?? selectedToken?.id ?? null}
          isGm={isGm}
          getVisibleLabel={getVisibleLabel}
          canShowPortrait={canShowPortrait}
          canInspectToken={canInspectToken}
          onSelectId={(id) => onSelectId(id)}
          onInspectToken={onInspectToken}
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-xl">
          <div
            ref={stageRef}
            onClick={(e) => void handleStageClick(e)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            style={{
              aspectRatio: String(aspectRatio),
              ...stageTransformStyle,
            }}
            className={`relative w-full select-none overflow-hidden transition-transform duration-300 ${cursorClass}`}
          >
            {/* Imagem de fundo ou grade tática */}
            {scene.bg_image_url ? (
              <img
                src={scene.bg_image_url}
                alt={scene.name}
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage:
                    'radial-gradient(circle at 1px 1px, rgba(161,161,170,0.18) 1px, transparent 0)',
                  backgroundSize: '24px 24px',
                  backgroundColor: '#09090b',
                }}
              />
            )}

            {/* Overlays de clima CSS */}
            {overlayKey === 'rain' && (
              <div
                className="pointer-events-none absolute inset-0 bg-sky-950/20"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(108deg, rgba(186,230,253,0.18) 0px, rgba(186,230,253,0.18) 1px, transparent 1px, transparent 16px)',
                }}
              />
            )}
            {overlayKey === 'dark' && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at center, rgba(0,0,0,0.22) 20%, rgba(0,0,0,0.78) 100%)',
                }}
              />
            )}
            {overlayKey === 'smoke' && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 30% 40%, rgba(228,228,231,0.24), transparent 55%), radial-gradient(circle at 75% 65%, rgba(212,212,216,0.22), transparent 55%)',
                }}
              />
            )}
            {overlayKey === 'sepia' && (
              <div className="pointer-events-none absolute inset-0 bg-amber-900/25 mix-blend-color" />
            )}
            {overlayKey === 'tension' && (
              <div
                className="pointer-events-none absolute inset-0 animate-pulse"
                style={{
                  boxShadow: 'inset 0 0 85px rgba(220,38,38,0.55)',
                }}
              />
            )}

            {/* Camada SVG: Alcance do Stand + Linhas de Stand Projetado + Régua + Rascunhos */}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              {/* Anel de alcance do Stand */}
              {standRingInfo && !standRingInfo.ring.coversWholeScene && (
                <ellipse
                  cx={standRingInfo.anchor.x_pct}
                  cy={standRingInfo.anchor.y_pct}
                  rx={standRingInfo.ring.rxPct}
                  ry={standRingInfo.ring.ryPct}
                  fill="rgba(168,85,247,0.12)"
                  stroke="rgba(192,132,252,0.85)"
                  strokeWidth="1.8"
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Linhas ligando Usuário ao Stand Projetado */}
              {pointTokens.map((tok) => {
                const v2 = tokenV2Map.get(tok.id);
                if (!v2?.stand_projected) return null;
                const linked = tok.ref_id ? charactersById.get(tok.ref_id) : null;
                const maxZone = (linked?.core_data.max_zone ?? 'colado') as ZoneKey;
                const fallbackPos = getInitialProjectedStandPos(
                  tok,
                  maxZone,
                  widthMeters,
                  aspectRatio,
                );
                const sx = v2.stand_x_pct ?? fallbackPos.x_pct;
                const sy = v2.stand_y_pct ?? fallbackPos.y_pct;
                const dist = distanceMetersBetweenTokens(
                  tok,
                  { x_pct: sx, y_pct: sy },
                  widthMeters,
                  aspectRatio,
                );
                const overLimit = dist > ZONE_META[maxZone].maxMeters + 0.05;

                return (
                  <line
                    key={`tether_${tok.id}`}
                    x1={tok.x_pct}
                    y1={tok.y_pct}
                    x2={sx}
                    y2={sy}
                    stroke={overLimit ? '#ef4444' : '#c084fc'}
                    strokeWidth="2"
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}

              {/* Linhas da Régua */}
              {effectiveTool === 'ruler' && anchorToken && (
                <>
                  {pointTokens
                    .filter((t) => t.id !== anchorToken.id)
                    .map((other) => (
                      <line
                        key={`ruler_${other.id}`}
                        x1={anchorToken.x_pct}
                        y1={anchorToken.y_pct}
                        x2={other.x_pct}
                        y2={other.y_pct}
                        stroke="rgba(56,189,248,0.65)"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  {rulerTarget && (
                    <line
                      x1={anchorToken.x_pct}
                      y1={anchorToken.y_pct}
                      x2={rulerTarget.x_pct}
                      y2={rulerTarget.y_pct}
                      stroke="#f59e0b"
                      strokeWidth="2"
                      strokeDasharray="4 2"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </>
              )}

              {/* Rascunhos Efêmeros (Públicos sólidos, Secretos tracejados em azul-celeste) */}
              {sceneStrokes.map((s) => (
                <polyline
                  key={s.id}
                  points={pointsToSvgPath(s.points)}
                  fill="none"
                  stroke={s.visibility === 'secret' ? '#38bdf8' : s.color || '#f59e0b'}
                  strokeWidth="2.5"
                  strokeDasharray={s.visibility === 'secret' ? '6 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {draftPoints && draftPoints.length >= 2 && (
                <polyline
                  points={pointsToSvgPath(draftPoints)}
                  fill="none"
                  stroke={strokeVisibility === 'secret' ? '#38bdf8' : '#fbbf24'}
                  strokeWidth="2.5"
                  strokeDasharray={strokeVisibility === 'secret' ? '6 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {/* Rótulo discreto nos rascunhos secretos (para autor e GM saberem de quem é) */}
            {sceneStrokes
              .filter((s) => s.visibility === 'secret' && s.points.length > 0)
              .map((s) => (
                <span
                  key={`sbadge_${s.id}`}
                  style={{ left: `${s.points[0].x}%`, top: `${s.points[0].y}%` }}
                  className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded border border-sky-400/50 bg-zinc-950/90 px-1.5 py-0.5 text-[9px] font-bold text-sky-200"
                >
                  🔒 {s.nick}
                </span>
              ))}

            {/* Indicação de alcance "Longe" cobrindo a cena toda */}
            {standRingInfo?.ring.coversWholeScene && (
              <div className="pointer-events-none absolute inset-1 rounded-xl border-2 border-dashed border-purple-400/60">
                <span className="absolute right-2 top-2 rounded-full bg-purple-950/90 px-2 py-0.5 text-[10px] font-bold text-purple-200">
                  Alcance: Longe (cena inteira)
                </span>
              </div>
            )}

            {/* Etiquetas da Régua */}
            {effectiveTool === 'ruler' && anchorToken && (
              <>
                {pointTokens
                  .filter((t) => t.id !== anchorToken.id)
                  .map((other) => {
                    const dist = distanceMetersBetweenTokens(
                      anchorToken,
                      other,
                      widthMeters,
                      aspectRatio,
                    );
                    const zone = distanceToZone(dist);
                    const midX = (anchorToken.x_pct + other.x_pct) / 2;
                    const midY = (anchorToken.y_pct + other.y_pct) / 2;
                    return (
                      <span
                        key={`rlabel_${other.id}`}
                        style={{ left: `${midX}%`, top: `${midY}%` }}
                        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-sky-400/50 bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[9px] font-bold text-sky-200"
                      >
                        {formatMetersPt(dist)} · {ZONE_META[zone].label}
                      </span>
                    );
                  })}
                {rulerTarget && (
                  <span
                    style={{
                      left: `${(anchorToken.x_pct + rulerTarget.x_pct) / 2}%`,
                      top: `${(anchorToken.y_pct + rulerTarget.y_pct) / 2}%`,
                    }}
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-amber-400 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300 shadow"
                  >
                    {(() => {
                      const d = distanceMetersBetweenTokens(
                        anchorToken,
                        rulerTarget,
                        widthMeters,
                        aspectRatio,
                      );
                      return `${formatMetersPt(d)} · ${ZONE_META[distanceToZone(d)].label}`;
                    })()}
                  </span>
                )}
              </>
            )}

            {/* Tokens de Área */}
            {areaTokens.map((tok) => {
              const v2 = tokenV2Map.get(tok.id);
              const selected = selectedId === tok.id;
              const isCircle = (v2?.area_shape ?? 'rect') === 'circle';
              const label = getVisibleLabel(tok);
              const w = Math.max(8, Number(tok.w_pct) || 14);
              const h = Math.max(8, Number(tok.h_pct) || 14);

              return (
                <button
                  key={tok.id}
                  type="button"
                  onClick={(e) => {
                    if (
                      effectiveTool === 'draw' ||
                      effectiveTool === 'ping' ||
                      effectiveTool === 'focus' ||
                      moveArmed ||
                      standMoveArmed
                    ) {
                      return;
                    }
                    e.stopPropagation();
                    onSelectId(tok.id);
                  }}
                  style={{
                    left: `${tok.x_pct}%`,
                    top: `${tok.y_pct}%`,
                    width: `${w}%`,
                    height: `${h}%`,
                    borderColor: tok.color || '#f97316',
                    backgroundColor: `${tok.color || '#f97316'}22`,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 border-2 border-dashed transition ${
                    isCircle ? 'rounded-full' : 'rounded-xl'
                  } ${selected ? 'ring-2 ring-amber-300' : ''} ${
                    tok.reveal_layer === 0 ? 'opacity-50' : ''
                  }`}
                >
                  <span className="inline-block rounded bg-zinc-950/85 px-1.5 py-0.5 text-[10px] font-bold text-zinc-100">
                    {label}
                  </span>
                </button>
              );
            })}

            {/* Sub-tokens de Stands Projetados (Desacoplados) — com imagem do Stand e seleção independente! */}
            {pointTokens.map((tok) => {
              const v2 = tokenV2Map.get(tok.id);
              if (!v2?.stand_projected) return null;
              const standSelectId = `stand:${tok.id}`;
              const isStandSelected = selectedId === standSelectId;
              const linked = tok.ref_id ? charactersById.get(tok.ref_id) : null;
              const maxZone = (linked?.core_data.max_zone ?? 'colado') as ZoneKey;
              const fallbackPos = getInitialProjectedStandPos(
                tok,
                maxZone,
                widthMeters,
                aspectRatio,
              );
              const sx = v2.stand_x_pct ?? fallbackPos.x_pct;
              const sy = v2.stand_y_pct ?? fallbackPos.y_pct;
              const dist = distanceMetersBetweenTokens(
                tok,
                { x_pct: sx, y_pct: sy },
                widthMeters,
                aspectRatio,
              );
              const overLimit = dist > ZONE_META[maxZone].maxMeters + 0.05;
              const standLabel = getVisibleStandLabel(tok);
              const standImg = canShowStandArt(tok) ? getStandArtUrl(tok) : null;

              return (
                <button
                  key={`stand_${tok.id}`}
                  type="button"
                  onClick={(e) => {
                    if (
                      effectiveTool === 'draw' ||
                      effectiveTool === 'ping' ||
                      effectiveTool === 'focus' ||
                      moveArmed ||
                      standMoveArmed
                    ) {
                      return;
                    }
                    e.stopPropagation();
                    onSelectId(standSelectId);
                  }}
                  style={{
                    left: `${sx}%`,
                    top: `${sy}%`,
                  }}
                  title={
                    overLimit
                      ? `${standLabel} fora do alcance (${formatMetersPt(dist)})`
                      : `${standLabel} (${formatMetersPt(dist)} do Usuário) — clique para inspecionar`
                  }
                  className="absolute z-20 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-0.5"
                >
                  <div className="relative">
                    <span
                      className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border-2 shadow-lg transition sm:h-11 sm:w-11 ${
                        overLimit
                          ? 'border-red-400 bg-red-950/90 text-red-200'
                          : isStandSelected
                            ? 'scale-110 border-amber-300 bg-purple-950 ring-2 ring-purple-400/80'
                            : 'border-purple-400 bg-purple-950/90 text-purple-200 hover:scale-105'
                      }`}
                    >
                      {standImg ? (
                        <img
                          src={standImg}
                          alt={standLabel}
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                      ) : overLimit ? (
                        <AlertTriangle className="h-4 w-4" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                    </span>

                    <span
                      title="Stand desacoplado"
                      className={`absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border shadow ${
                        overLimit
                          ? 'border-red-300 bg-red-600 text-white'
                          : 'border-purple-200 bg-purple-600 text-white'
                      }`}
                    >
                      {overLimit ? (
                        <AlertTriangle className="h-2.5 w-2.5" />
                      ) : (
                        <Sparkles className="h-2.5 w-2.5" />
                      )}
                    </span>
                  </div>

                  <span
                    className={`max-w-28 truncate rounded border px-1.5 py-0.5 text-[9px] font-bold shadow ${
                      overLimit
                        ? 'border-red-500/50 bg-zinc-950/95 text-red-300'
                        : 'border-purple-500/40 bg-zinc-950/95 text-purple-200'
                    }`}
                  >
                    {standLabel}
                  </span>
                </button>
              );
            })}

            {/* Tokens Principais (Personagens, NPCs, Inimigos, Objetos, Itens) */}
            {pointTokens.map((tok) => {
              const v2 = tokenV2Map.get(tok.id);
              const selected = selectedId === tok.id;
              const label = getVisibleLabel(tok);
              const showImg = canShowPortrait(tok);
              const linked =
                tok.entity_type === 'character' && tok.ref_id
                  ? charactersById.get(tok.ref_id) ?? null
                  : null;
              const health = linked
                ? getHealthLabel(linked.wounds)
                : tok.current_wounds
                  ? getHealthLabel(tok.current_wounds)
                  : null;
              const isOut = health === 'out';

              return (
                <button
                  key={tok.id}
                  type="button"
                  onClick={(e) => {
                    if (
                      effectiveTool === 'draw' ||
                      effectiveTool === 'ping' ||
                      effectiveTool === 'focus' ||
                      moveArmed ||
                      standMoveArmed
                    ) {
                      return;
                    }
                    e.stopPropagation();
                    onSelectId(tok.id);
                  }}
                  style={{
                    left: `${tok.x_pct}%`,
                    top: `${tok.y_pct}%`,
                  }}
                  className={`absolute z-10 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-0.5 transition ${
                    tok.reveal_layer === 0 ? 'opacity-60' : ''
                  }`}
                >
                  <div className="relative">
                    <div
                      style={{
                        borderColor: selected ? '#fbbf24' : tok.color || '#f59e0b',
                      }}
                      className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border-2 bg-zinc-900 shadow-lg transition sm:h-11 sm:w-11 ${
                        selected ? 'scale-110 ring-2 ring-amber-400/70' : 'hover:scale-105'
                      } ${isOut ? 'grayscale' : ''}`}
                    >
                      {showImg && tok.image_url ? (
                        <img
                          src={tok.image_url}
                          alt={label}
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span
                          className="flex h-full w-full items-center justify-center text-xs font-black text-zinc-950"
                          style={{ backgroundColor: tok.color || '#f59e0b' }}
                        >
                          {label.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>

                    {/* Badges V2 */}
                    {v2?.stand_summoned && !v2.stand_projected && (
                      <span
                        title="Stand Invocado (acoplado)"
                        className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-purple-300 bg-purple-600 text-white shadow"
                      >
                        <Sparkles className="h-2.5 w-2.5" />
                      </span>
                    )}
                    {v2?.is_pos_locked && (
                      <span
                        title="Posição travada"
                        className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-amber-300 bg-zinc-950 text-amber-300 shadow"
                      >
                        <Lock className="h-2.5 w-2.5" />
                      </span>
                    )}
                    {isGm && tok.reveal_layer === 0 && (
                      <span
                        title="Oculto dos jogadores (Camada 0)"
                        className="absolute -bottom-1 -left-1 flex h-4 w-4 items-center justify-center rounded-full border border-zinc-600 bg-zinc-950 text-zinc-300 shadow"
                      >
                        <EyeOff className="h-2.5 w-2.5" />
                      </span>
                    )}
                    {v2 && v2.colony_max != null && v2.colony_max > 0 && (
                      <span className="absolute -bottom-1 -right-1 rounded-full border border-zinc-700 bg-zinc-950 px-1 font-mono text-[8px] font-bold text-amber-300">
                        {v2.colony_current ?? 0}/{v2.colony_max}
                      </span>
                    )}
                  </div>

                  <span className="max-w-28 truncate rounded bg-zinc-950/90 px-1.5 py-0.5 text-[10px] font-bold text-zinc-100 shadow">
                    {label}
                  </span>
                </button>
              );
            })}

            {/* Marcas Privadas / Secretas Interativas (extraMarkersV2) */}
            {extraMarkersV2.map((marker) => {
              const selected = selectedId === marker.id;
              return (
                <button
                  key={marker.id}
                  type="button"
                  onClick={(e) => {
                    if (
                      effectiveTool === 'draw' ||
                      effectiveTool === 'ping' ||
                      effectiveTool === 'focus' ||
                      moveArmed ||
                      standMoveArmed
                    ) {
                      return;
                    }
                    e.stopPropagation();
                    onSelectId(marker.id);
                  }}
                  style={{
                    left: `${marker.x_pct}%`,
                    top: `${marker.y_pct}%`,
                  }}
                  title={`${marker.label} (${marker.visibility_scope === 'gm_only' ? 'Só Mestre' : 'Dono + Mestre'})`}
                  className="absolute z-15 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-0.5"
                >
                  <span
                    style={{
                      borderColor: selected ? '#fbbf24' : marker.color || '#38bdf8',
                      backgroundColor: `${marker.color || '#38bdf8'}33`,
                    }}
                    className={`flex h-7 w-7 rotate-45 items-center justify-center rounded-md border-2 border-dashed shadow-md transition ${
                      selected ? 'scale-110 ring-2 ring-amber-400' : 'hover:scale-105'
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5 -rotate-45 text-white" />
                  </span>
                  <span className="max-w-28 truncate rounded border border-sky-500/40 bg-zinc-950/90 px-1.5 py-0.5 text-[9px] font-bold text-sky-200">
                    {marker.label}
                  </span>
                </button>
              );
            })}

            {/* Pings Efêmeros */}
            {scenePings.map((ping) => (
              <div
                key={ping.id}
                style={{ left: `${ping.x_pct}%`, top: `${ping.y_pct}%` }}
                className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2"
              >
                <span
                  style={{ borderColor: ping.color }}
                  className="block h-10 w-10 animate-ping rounded-full border-2 opacity-80"
                />
                <span
                  style={{ backgroundColor: ping.color }}
                  className="absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                />
                <span className="absolute left-1/2 top-9 -translate-x-1/2 whitespace-nowrap rounded bg-zinc-950/90 px-1.5 py-0.5 text-[9px] font-bold text-zinc-100">
                  {ping.nick}
                </span>
              </div>
            ))}

            {/* Retícula de foco da câmera */}
            {activeCameraFocus && (
              <div
                style={{
                  left: `${activeCameraFocus.x_pct}%`,
                  top: `${activeCameraFocus.y_pct}%`,
                }}
                className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
              >
                <span className="block h-14 w-14 rounded-full border-2 border-dashed border-sky-400/80 shadow shadow-sky-400/30" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Barra rápida de Spawn do Mestre (Tokens + Marca Secreta) */}
      {isGm && (
        <div className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={spawnName}
              onChange={(e) => setSpawnName(e.target.value)}
              placeholder="Nome opcional p/ spawn..."
              className="w-40 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
            />
            {GENERIC_SPAWNERS.map((preset) => (
              <button
                key={preset.icon_key}
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleQuickSpawn(preset)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: preset.color }}
                />
                + {preset.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setMarkerComposerOpen((v) => !v)}
              className={`ml-auto inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                markerComposerOpen
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
              }`}
            >
              <MapPin className="h-3 w-3" />+ Marca Secreta
            </button>
          </div>

          {markerComposerOpen && (
            <div className="space-y-2 rounded-xl border border-sky-500/30 bg-zinc-950/90 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sky-300">
                  Nova Marca Privada (armadilha, selo, preparação)
                </span>
                <button
                  type="button"
                  onClick={() => setMarkerComposerOpen(false)}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={markerLabel}
                  onChange={(e) => setMarkerLabel(e.target.value)}
                  placeholder="Rótulo (ex.: Fio invisível)"
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400"
                />
                <input
                  type="text"
                  value={markerNote}
                  onChange={(e) => setMarkerNote(e.target.value)}
                  placeholder="Nota / gatilho opcional"
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={markerScope}
                  onChange={(e) => setMarkerScope(e.target.value as VisibilityScope)}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200"
                >
                  <option value="gm_only">Só Mestre</option>
                  <option value="owner_and_gm">Dono + Mestre</option>
                  <option value="public">Pública</option>
                </select>
                {markerScope === 'owner_and_gm' && (
                  <select
                    value={markerOwnerId}
                    onChange={(e) => setMarkerOwnerId(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200"
                  >
                    <option value="">Escolha o jogador dono...</option>
                    {participants
                      .filter((p) => p.role === 'player')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nick}
                        </option>
                      ))}
                  </select>
                )}
                <input
                  type="color"
                  value={markerColor}
                  onChange={(e) => setMarkerColor(e.target.value)}
                  className="h-7 w-9 cursor-pointer rounded border border-zinc-700 bg-zinc-900"
                  title="Cor da marca"
                />
                <button
                  type="button"
                  disabled={!markerLabel.trim() || busyKey !== null}
                  onClick={() => void handleCreateSecretMarker()}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg bg-sky-400 px-3 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-sky-300 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Colocar no Mapa
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
