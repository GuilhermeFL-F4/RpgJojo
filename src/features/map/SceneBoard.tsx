import { useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  Columns4,
  Eye,
  EyeOff,
  Loader2,
  Map as MapIcon,
  Plus,
  Radar,
  Ruler,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AllySummary,
  Character,
  CharacterVisibility,
  EntityType,
  ParticipantPublic,
  RoomRulesConfig,
  Scene,
  SceneToken,
  TokenVisibility,
  ZoneKey,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import {
  InspectCardModal,
  inspectFromAlly,
  inspectFromCharacter,
  inspectFromToken,
  type InspectTarget,
} from '../../components/InspectCardModal';
import { VisibilityControls } from '../../components/VisibilityControls';

interface SceneBoardProps {
  creds: SessionCreds;
  isGm: boolean;
  scene: Scene | null;
  tokens: SceneToken[];
  myCharacter: Character | null;
  allCharacters?: Character[];
  allySummaries?: AllySummary[];
  participants?: ParticipantPublic[];
  showAllyHealth?: boolean;
  rulesConfig?: RoomRulesConfig;
  onRefresh: () => Promise<void>;
  onTokenUpdated?: (updated: SceneToken) => void;
  onCharacterUpdated?: (updated: Character) => void;
  onOpenStudio?: () => void;
}

const GENERIC_SPAWNERS: ReadonlyArray<{
  entity_type: EntityType;
  icon_key: string;
  label: string;
  color: string;
}> = [
  { entity_type: 'npc', icon_key: 'civil', label: 'Civil', color: '#38bdf8' },
  { entity_type: 'enemy', icon_key: 'ameaca', label: 'Ameaça', color: '#ef4444' },
  { entity_type: 'prop', icon_key: 'objeto', label: 'Objeto', color: '#a1a1aa' },
  { entity_type: 'item', icon_key: 'item', label: 'Item Pegável', color: '#10b981' },
  { entity_type: 'area', icon_key: 'perigo', label: 'Área / Perigo', color: '#f97316' },
];

const ZONE_MAX_METERS: Record<ZoneKey, number> = {
  colado: 2,
  perto: 10,
  medio: 50,
  longe: 100,
};

const ZONE_LABELS: Record<ZoneKey, string> = {
  colado: 'Colado (<= 2m)',
  perto: 'Perto (2-10m)',
  medio: 'Médio (10-50m)',
  longe: 'Longe (> 50m)',
};

function distanceMetersBetween(a: SceneToken, b: SceneToken, scene: Scene): number {
  const widthM = Number(scene.width_meters) || 25;
  const aspect = Number(scene.aspect_ratio) || 1.778;
  const heightM = widthM / aspect;
  const dx = ((b.x_pct - a.x_pct) / 100) * widthM;
  const dy = ((b.y_pct - a.y_pct) / 100) * heightM;
  return Math.hypot(dx, dy);
}

function metersToZone(m: number): ZoneKey {
  if (m <= 2) return 'colado';
  if (m <= 10) return 'perto';
  if (m <= 50) return 'medio';
  return 'longe';
}

function zonePt(z: ZoneKey): string {
  if (z === 'colado') return 'Colado';
  if (z === 'perto') return 'Perto';
  if (z === 'medio') return 'Médio';
  return 'Longe';
}

export function SceneBoard({
  creds,
  isGm,
  scene,
  tokens,
  myCharacter,
  allCharacters,
  allySummaries,
  participants,
  showAllyHealth = true,
  rulesConfig,
  onRefresh,
  onTokenUpdated,
  onCharacterUpdated,
  onOpenStudio,
}: SceneBoardProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'canvas' | 'columns'>('canvas');
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null);
  const [inspectingTokenId, setInspectingTokenId] = useState<string | null>(null);
  const [inspectAsPlayer, setInspectAsPlayer] = useState(false);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [showRuler, setShowRuler] = useState(false);
  const [showStandRing, setShowStandRing] = useState(false);
  const [moveArmed, setMoveArmed] = useState(false);
  const [spawnName, setSpawnName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const participantsById = useMemo(() => {
    const map = new Map<string, ParticipantPublic>();
    if (!participants) return map;
    for (const p of participants) {
      map.set(p.id, p);
    }
    return map;
  }, [participants]);

  const selectedToken = useMemo(
    () => tokens.find((t) => t.id === selectedTokenId) ?? null,
    [tokens, selectedTokenId],
  );

  const inspectingToken = useMemo(
    () => tokens.find((t) => t.id === inspectingTokenId) ?? null,
    [tokens, inspectingTokenId],
  );

  const myToken = useMemo(
    () =>
      myCharacter
        ? (tokens.find((t) => t.entity_type === 'character' && t.ref_id === myCharacter.id) ?? null)
        : null,
    [tokens, myCharacter],
  );

  const columns = useMemo(() => {
    const groups: Record<ZoneKey, SceneToken[]> = {
      colado: [],
      perto: [],
      medio: [],
      longe: [],
    };
    const anchor = myToken ?? selectedToken ?? tokens[0] ?? null;

    for (const tok of tokens) {
      if (tok.zone_override && groups[tok.zone_override]) {
        groups[tok.zone_override].push(tok);
        continue;
      }
      if (!scene || !anchor || tok.id === anchor.id) {
        groups.colado.push(tok);
        continue;
      }
      const dist = distanceMetersBetween(anchor, tok, scene);
      groups[metersToZone(dist)].push(tok);
    }
    return groups;
  }, [tokens, myToken, selectedToken, scene]);

  const inspectingLinkedChar = useMemo<Character | null>(() => {
    if (!inspectingToken || inspectingToken.entity_type !== 'character' || !inspectingToken.ref_id) {
      return null;
    }
    if (myCharacter?.id === inspectingToken.ref_id) return myCharacter;
    return allCharacters?.find((c) => c.id === inspectingToken.ref_id) ?? null;
  }, [inspectingToken, myCharacter, allCharacters]);

  const inspectTarget = useMemo<InspectTarget | null>(() => {
    if (!inspectingToken) return null;

    if (inspectingToken.entity_type === 'character' && inspectingToken.ref_id) {
      if (inspectingLinkedChar) {
        const owner = participantsById.get(inspectingLinkedChar.participant_id);
        const asPreview =
          !isGm && myCharacter?.id !== inspectingLinkedChar.id ? true : isGm ? inspectAsPlayer : false;
        return inspectFromCharacter(
          inspectingLinkedChar,
          owner?.nick ?? inspectingToken.label,
          owner?.color ?? inspectingToken.color ?? '#f59e0b',
          { asPlayerPreview: asPreview, showAllyHealth },
        );
      }

      const linkedAlly = allySummaries?.find((a) => a.character_id === inspectingToken.ref_id);
      if (linkedAlly) {
        return inspectFromAlly(linkedAlly);
      }
    }

    return inspectFromToken(inspectingToken, {
      asPlayerPreview: !isGm || inspectAsPlayer,
    });
  }, [
    inspectingToken,
    inspectingLinkedChar,
    allySummaries,
    participantsById,
    isGm,
    myCharacter,
    inspectAsPlayer,
    showAllyHealth,
  ]);

  if (!scene) {
    return (
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 text-center">
        <p className="text-sm text-zinc-300">Nenhum cenário ativo nesta sala ainda.</p>
        {isGm && onOpenStudio && (
          <button
            type="button"
            onClick={onOpenStudio}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300"
          >
            <Plus className="h-3.5 w-3.5" />
            Abrir Estúdio de Cenários
          </button>
        )}
      </section>
    );
  }

  const activeScene = scene;

  function findLinkedAlly(tok: SceneToken): AllySummary | null {
    if (tok.entity_type !== 'character' || !tok.ref_id) return null;
    return allySummaries?.find((a) => a.character_id === tok.ref_id) ?? null;
  }

  function canMoveToken(tok: SceneToken): boolean {
    if (isGm) return true;
    return Boolean(myCharacter && tok.entity_type === 'character' && tok.ref_id === myCharacter.id);
  }

  function canInspectToken(tok: SceneToken): boolean {
    if (isGm) return true;
    if (tok.entity_type === 'character') {
      if (myCharacter && tok.ref_id === myCharacter.id) return true;
      const ally = findLinkedAlly(tok);
      if (ally) return ally.inspectable !== false && ally.visibility?.inspectable !== false;
    }
    return tok.visibility_config?.inspectable !== false;
  }

  function getVisibleLabel(tok: SceneToken): string {
    if (isGm) return tok.label;
    if (tok.entity_type === 'character') {
      if (myCharacter && tok.ref_id === myCharacter.id) return tok.label;
      const ally = findLinkedAlly(tok);
      if (ally) {
        if (ally.inspectable === false || ally.visibility?.show_char_name === false) {
          return '???';
        }
        return ally.char_name || tok.label;
      }
    }
    if (tok.visibility_config?.show_name === false) {
      return '???';
    }
    return tok.label;
  }

  function canShowPortrait(tok: SceneToken): boolean {
    if (!tok.image_url) return false;
    if (isGm) return true;
    if (tok.entity_type === 'character') {
      if (myCharacter && tok.ref_id === myCharacter.id) return true;
      const ally = findLinkedAlly(tok);
      if (ally) {
        return ally.inspectable !== false && ally.visibility?.show_portrait !== false;
      }
    }
    return tok.visibility_config?.show_portrait !== false;
  }

  function openTokenInspect(tok: SceneToken) {
    setVisibilityError(null);
    setInspectAsPlayer(false);
    setInspectingTokenId(tok.id);
  }

  async function handleSetTokenVisibility(tok: SceneToken, patch: Partial<TokenVisibility>) {
    if (!isGm || savingVisibility) return;
    setSavingVisibility(true);
    setVisibilityError(null);
    try {
      const updated = await api.gmSetTokenVisibility(creds, tok.id, patch);
      if (onTokenUpdated) {
        onTokenUpdated(updated);
      } else {
        await onRefresh();
      }
    } catch (err) {
      setVisibilityError(
        err instanceof Error ? err.message : 'Erro ao atualizar visibilidade do token.',
      );
    } finally {
      setSavingVisibility(false);
    }
  }

  async function handleSetCharacterVisibility(
    ch: Character,
    patch: Partial<CharacterVisibility>,
  ) {
    if (!isGm || savingVisibility) return;
    setSavingVisibility(true);
    setVisibilityError(null);
    try {
      const updated = await api.gmSetCharacterVisibility(creds, ch.id, patch);
      if (onCharacterUpdated) {
        onCharacterUpdated(updated);
      } else {
        await onRefresh();
      }
    } catch (err) {
      setVisibilityError(
        err instanceof Error ? err.message : 'Erro ao atualizar visibilidade do personagem.',
      );
    } finally {
      setSavingVisibility(false);
    }
  }

  async function handleStageClick(e: MouseEvent<HTMLDivElement>) {
    if (!moveArmed || !selectedToken || !stageRef.current || !canMoveToken(selectedToken)) return;
    const rect = stageRef.current.getBoundingClientRect();
    const xPct = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100));

    setBusyId(selectedToken.id);
    setError(null);
    try {
      await api.moveToken(creds, {
        tokenId: selectedToken.id,
        xPct: Number(xPct.toFixed(2)),
        yPct: Number(yPct.toFixed(2)),
        zonesMoved: 1,
      });
      setMoveArmed(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível mover o token.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickSpawn(preset: (typeof GENERIC_SPAWNERS)[number]) {
    if (!isGm) return;
    setBusyId(`spawn_${preset.icon_key}`);
    setError(null);
    try {
      await api.gmSpawnToken(creds, {
        scene_id: activeScene.id,
        entity_type: preset.entity_type,
        icon_key: preset.icon_key,
        label: spawnName.trim() || preset.label,
        color: preset.color,
        x_pct: 50,
        y_pct: 50,
        reveal_layer: preset.entity_type === 'enemy' ? 0 : 1,
        is_pickable: preset.entity_type === 'item',
        ...(rulesConfig?.default_token_visibility
          ? { visibility_config: rulesConfig.default_token_visibility }
          : {}),
      });
      setSpawnName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar token no mapa.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleReveal(tok: SceneToken) {
    if (!isGm) return;
    setBusyId(tok.id);
    setError(null);
    try {
      const updated = await api.gmUpdateToken(creds, tok.id, {
        reveal_layer: tok.reveal_layer >= 1 ? 0 : 1,
      });
      if (onTokenUpdated) {
        onTokenUpdated(updated);
      } else {
        await onRefresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao alternar visibilidade.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteToken(tok: SceneToken) {
    if (!isGm) return;
    setBusyId(tok.id);
    setError(null);
    try {
      await api.gmDeleteToken(creds, tok.id);
      if (selectedTokenId === tok.id) setSelectedTokenId(null);
      if (inspectingTokenId === tok.id) setInspectingTokenId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover token.');
    } finally {
      setBusyId(null);
    }
  }

  const ringAnchor = myToken ?? selectedToken;
  const ringZone: ZoneKey = (myCharacter?.core_data.max_zone as ZoneKey) || 'colado';
  const ringDiameterPct = ringAnchor
    ? Math.min(200, ((ZONE_MAX_METERS[ringZone] * 2) / (Number(activeScene.width_meters) || 25)) * 100)
    : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-zinc-100">{activeScene.name}</h2>
          <p className="text-[11px] text-zinc-400">
            Escala: {activeScene.width_meters}m
            {activeScene.ambiance_note ? ` • ${activeScene.ambiance_note}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRuler((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
              showRuler
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
            }`}
          >
            <Ruler className="h-3.5 w-3.5" />
            Régua
          </button>

          <button
            type="button"
            onClick={() => setShowStandRing((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
              showStandRing
                ? 'border-purple-500/50 bg-purple-500/15 text-purple-300'
                : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
            }`}
          >
            <Radar className="h-3.5 w-3.5" />
            Alcance
          </button>

          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'canvas' ? 'columns' : 'canvas'))}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-amber-400"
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

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {isGm && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3">
          <input
            type="text"
            value={spawnName}
            onChange={(e) => setSpawnName(e.target.value)}
            placeholder="Nome rápido (opcional)"
            className="w-44 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400"
          />
          {GENERIC_SPAWNERS.map((sp) => (
            <button
              key={sp.icon_key}
              type="button"
              disabled={busyId === `spawn_${sp.icon_key}`}
              onClick={() => void handleQuickSpawn(sp)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-400 disabled:opacity-50"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: sp.color }} />
              + {sp.label}
            </button>
          ))}
        </div>
      )}

      {viewMode === 'canvas' ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-2">
            <div
              ref={stageRef}
              onClick={(e) => void handleStageClick(e)}
              className={`relative w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 ${
                moveArmed ? 'cursor-crosshair ring-2 ring-amber-400/60' : ''
              }`}
              style={{
                aspectRatio: String(Number(activeScene.aspect_ratio) || 1.778),
                backgroundImage: activeScene.bg_image_url
                  ? `url(${activeScene.bg_image_url})`
                  : 'radial-gradient(circle at center, rgba(63,63,70,0.35) 1px, transparent 1px)',
                backgroundSize: activeScene.bg_image_url ? 'cover' : '24px 24px',
                backgroundPosition: 'center',
              }}
            >
              {showStandRing && ringAnchor && (
                <div
                  className="pointer-events-none absolute rounded-full border-2 border-dashed border-purple-400/70 bg-purple-500/10"
                  style={{
                    left: `${ringAnchor.x_pct}%`,
                    top: `${ringAnchor.y_pct}%`,
                    width: `${ringDiameterPct}%`,
                    aspectRatio: '1 / 1',
                    transform: 'translate(-50%, -50%)',
                  }}
                />
              )}

              {showRuler && selectedToken && (
                <svg className="pointer-events-none absolute inset-0 h-full w-full">
                  {tokens
                    .filter((t) => t.id !== selectedToken.id)
                    .map((t) => {
                      const dist = distanceMetersBetween(selectedToken, t, activeScene);
                      const midX = (selectedToken.x_pct + t.x_pct) / 2;
                      const midY = (selectedToken.y_pct + t.y_pct) / 2;
                      return (
                        <g key={t.id}>
                          <line
                            x1={`${selectedToken.x_pct}%`}
                            y1={`${selectedToken.y_pct}%`}
                            x2={`${t.x_pct}%`}
                            y2={`${t.y_pct}%`}
                            stroke="#38bdf8"
                            strokeWidth="1.5"
                            strokeDasharray="4 4"
                          />
                          <text
                            x={`${midX}%`}
                            y={`${midY}%`}
                            fill="#e0f2fe"
                            fontSize="11"
                            fontWeight="700"
                            textAnchor="middle"
                            style={{ paintOrder: 'stroke', stroke: '#09090b', strokeWidth: 3 }}
                          >
                            {dist.toFixed(1)}m · {zonePt(metersToZone(dist))}
                          </text>
                        </g>
                      );
                    })}
                </svg>
              )}

              {tokens.map((tok) => {
                const isSelected = tok.id === selectedTokenId;
                const isHidden = tok.reveal_layer === 0;
                const visibleLabel = getVisibleLabel(tok);
                const showImg = canShowPortrait(tok);

                return (
                  <button
                    key={tok.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedTokenId(tok.id);
                      setMoveArmed(false);
                    }}
                    className={`group absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 transition ${
                      isHidden ? 'opacity-50' : ''
                    }`}
                    style={{ left: `${tok.x_pct}%`, top: `${tok.y_pct}%` }}
                  >
                    <span
                      className={`flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 text-xs font-black text-zinc-950 shadow-lg ${
                        isSelected ? 'scale-110 ring-2 ring-amber-300' : 'border-white/70'
                      }`}
                      style={{ backgroundColor: tok.color || '#7c3aed' }}
                    >
                      {showImg && tok.image_url ? (
                        <img
                          src={tok.image_url}
                          alt={visibleLabel}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        visibleLabel.slice(0, 2).toUpperCase()
                      )}
                    </span>
                    <span className="max-w-25 truncate rounded bg-zinc-950/85 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-100">
                      {visibleLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            {moveArmed && selectedToken && (
              <p className="text-center text-xs font-semibold text-amber-300">
                Clique em qualquer ponto do mapa para mover{' '}
                <strong>{getVisibleLabel(selectedToken)}</strong>.
              </p>
            )}
          </div>

          <aside className="space-y-4">
            {selectedToken ? (
              <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-zinc-100">
                      {getVisibleLabel(selectedToken)}
                    </h3>
                    <p className="text-[11px] uppercase text-zinc-400">
                      {selectedToken.entity_type} • Camada {selectedToken.reveal_layer}
                    </p>
                  </div>
                  {busyId === selectedToken.id && (
                    <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                  )}
                </div>

                {selectedToken.layer_1 && (isGm || canInspectToken(selectedToken)) && (
                  <p className="text-xs text-zinc-300">{selectedToken.layer_1}</p>
                )}

                <div className="flex flex-wrap gap-2">
                  {canInspectToken(selectedToken) ? (
                    <button
                      type="button"
                      onClick={() => openTokenInspect(selectedToken)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-100 transition hover:border-amber-400 hover:text-amber-300"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {isGm ? 'Card / Visibilidade' : 'Checar'}
                    </button>
                  ) : (
                    <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-500">
                      <EyeOff className="h-3.5 w-3.5" />
                      Card oculto
                    </span>
                  )}

                  {canMoveToken(selectedToken) && (
                    <button
                      type="button"
                      onClick={() => setMoveArmed((v) => !v)}
                      className={`flex-1 rounded-xl px-3 py-2 text-xs font-bold transition ${
                        moveArmed
                          ? 'bg-amber-300 text-zinc-950'
                          : 'bg-amber-400 text-zinc-950 hover:bg-amber-300'
                      }`}
                    >
                      {moveArmed ? 'Cancelar' : 'Mover'}
                    </button>
                  )}

                  {isGm && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleToggleReveal(selectedToken)}
                        className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs font-semibold text-zinc-200 hover:border-zinc-500"
                        title={selectedToken.reveal_layer >= 1 ? 'Ocultar (Camada 0)' : 'Revelar'}
                      >
                        {selectedToken.reveal_layer >= 1 ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteToken(selectedToken)}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                        title="Remover token"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </section>
            ) : (
              <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 text-xs text-zinc-400">
                Toque em um token no mapa para selecionar, checar, medir distância ou mover.
              </section>
            )}

            <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                5 Peças do Cenário
              </h3>
              {activeScene.five_pieces?.length ? (
                <ul className="space-y-1.5">
                  {activeScene.five_pieces.map((p) => (
                    <li
                      key={p.id}
                      className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-1.5 text-xs"
                    >
                      <p className="font-semibold text-zinc-100">{p.label}</p>
                      {p.detail && <p className="text-[11px] text-zinc-400">{p.detail}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-zinc-500">Nenhuma peça cadastrada nesta cena.</p>
              )}
            </section>
          </aside>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-4">
          {(['colado', 'perto', 'medio', 'longe'] as ZoneKey[]).map((zone) => (
            <section
              key={zone}
              className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3"
            >
              <h3 className="text-xs font-bold text-amber-300">{ZONE_LABELS[zone]}</h3>
              {columns[zone].length === 0 ? (
                <p className="text-[11px] text-zinc-500">Vazio</p>
              ) : (
                <ul className="space-y-1.5">
                  {columns[zone].map((tok) => {
                    const inspectable = canInspectToken(tok);
                    return (
                      <li
                        key={tok.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-2 text-xs text-zinc-100"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: tok.color || '#7c3aed' }}
                          />
                          <span className="truncate font-semibold">{getVisibleLabel(tok)}</span>
                        </div>
                        {inspectable && (
                          <button
                            type="button"
                            onClick={() => openTokenInspect(tok)}
                            className="shrink-0 rounded border border-zinc-700 bg-zinc-900 p-1 text-zinc-300 transition hover:border-amber-400 hover:text-amber-300"
                            title="Checar"
                          >
                            <Eye className="h-3 w-3" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      <InspectCardModal
        target={inspectTarget}
        onClose={() => {
          setInspectingTokenId(null);
          setInspectAsPlayer(false);
          setVisibilityError(null);
        }}
        footerSlot={
          isGm && inspectingToken ? (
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

              {inspectingLinkedChar ? (
                <VisibilityControls
                  mode="character"
                  value={inspectingLinkedChar.visibility_config}
                  saving={savingVisibility}
                  onChange={(patch) =>
                    void handleSetCharacterVisibility(inspectingLinkedChar, patch)
                  }
                />
              ) : (
                <VisibilityControls
                  mode="token"
                  value={inspectingToken.visibility_config}
                  saving={savingVisibility}
                  onChange={(patch) => void handleSetTokenVisibility(inspectingToken, patch)}
                />
              )}
            </div>
          ) : undefined
        }
      />
    </div>
  );
}