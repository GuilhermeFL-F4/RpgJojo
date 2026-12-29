import { useState } from 'react';
import {
  Backpack,
  Compass,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  HeartPulse,
  Loader2,
  Lock,
  MessageSquare,
  Move,
  Plus,
  Send,
  Sparkles,
  Tag,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  Character,
  NarrativeTag,
  ParticipantPublic,
  RevealLayer,
  RoomRulesConfig,
  SceneToken,
  SceneTokenV2,
  VisibilityScope,
  WoundSeverity,
  ZoneKey,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { getHealthLabel, getHealthLabelPt } from '../../lib/rules/wounds';
import {
  ZONE_META,
  distanceMetersBetweenTokens,
  formatMetersPt,
  getInitialProjectedStandPos,
} from '../../lib/rules/zones';

interface TokenPopoverProps {
  creds: SessionCreds;
  isGm: boolean;
  sceneId: string;
  sceneWidthMeters: number;
  sceneAspectRatio: number;
  selectedIsStand?: boolean;
  token: SceneToken | null;
  tokenV2: SceneTokenV2 | null;
  visibleLabel: string;
  canInspect: boolean;
  canMove: boolean;
  moveBlockedReason?: string;
  combatActionBlocked?: boolean;
  combatActionBlockedReason?: string;
  moveArmed: boolean;
  standMoveArmed: boolean;
  isMyCharacterToken: boolean;
  linkedCharacter: Character | null;
  participants: ParticipantPublic[];
  narrativeTags: NarrativeTag[];
  rulesConfig: RoomRulesConfig;
  onToggleMoveArm: () => void;
  onToggleStandMoveArm: () => void;
  onOpenInspect: () => void;
  onCameraFocus: (xPct: number, yPct: number, label: string) => void;
  onTokenUpdated?: (tok: SceneToken) => void;
  onRefresh: () => Promise<void>;
  onDeleted: () => void;
  onError: (msg: string) => void;
}

const TAG_COLORS = ['#a855f7', '#f59e0b', '#ef4444', '#38bdf8', '#10b981', '#ec4899'];

export function TokenPopover({
  creds,
  isGm,
  sceneId,
  sceneWidthMeters,
  sceneAspectRatio,
  selectedIsStand = false,
  token,
  tokenV2,
  visibleLabel,
  canInspect,
  canMove,
  moveBlockedReason,
  combatActionBlocked = false,
  combatActionBlockedReason,
  moveArmed,
  standMoveArmed,
  isMyCharacterToken,
  linkedCharacter,
  participants,
  narrativeTags,
  rulesConfig,
  onToggleMoveArm,
  onToggleStandMoveArm,
  onOpenInspect,
  onCameraFocus,
  onTokenUpdated,
  onRefresh,
  onDeleted,
  onError,
}: TokenPopoverProps) {
  const [busy, setBusy] = useState<string | null>(null);

  // Interação rápida do jogador
  const [interactionMsg, setInteractionMsg] = useState('');
  const [showInteractionInput, setShowInteractionInput] = useState(false);

  // Criador rápido de Tag Narrativa (Mestre)
  const [showTagForm, setShowTagForm] = useState(false);
  const [tagLabel, setTagLabel] = useState('');
  const [tagDetail, setTagDetail] = useState('');
  const [tagMod, setTagMod] = useState<string>('');
  const [tagDuration, setTagDuration] = useState('Cena');
  const [tagColor, setTagColor] = useState(TAG_COLORS[0]);
  const [tagScope, setTagScope] = useState<VisibilityScope>('public');
  const [tagPersistent, setTagPersistent] = useState(false);

  // Editor de marca privada (Mestre)
  const [markerLabel, setMarkerLabel] = useState(tokenV2?.label ?? token?.label ?? '');
  const [markerNote, setMarkerNote] = useState(tokenV2?.layer_1 ?? token?.layer_1 ?? '');
  const [editingMarker, setEditingMarker] = useState(false);

  // Editor rápido de Hotspot (Mestre)
  const [hotspotEditorOpen, setHotspotEditorOpen] = useState(false);
  const [hsLabel, setHsLabel] = useState(token?.hotspot_config?.label ?? 'Investigar a fundo');
  const [hsStat, setHsStat] = useState(token?.hotspot_config?.stat ?? 'Mente');
  const [hsMod, setHsMod] = useState<number>(Number(token?.hotspot_config?.modifier ?? 0));

  const activeId = token?.id ?? tokenV2?.id ?? null;
  if (!activeId) return null;

  const entityType = token?.entity_type ?? tokenV2?.entity_type ?? 'marker';
  const isMarkerOnly = !token && Boolean(tokenV2);
  const isMarker = entityType === 'marker' || isMarkerOnly;
  const xPct = token?.x_pct ?? tokenV2?.x_pct ?? 50;
  const yPct = token?.y_pct ?? tokenV2?.y_pct ?? 50;
  const revealLayer = token?.reveal_layer ?? tokenV2?.reveal_layer ?? 1;
  const isPickable = Boolean(token?.is_pickable ?? tokenV2?.is_pickable);
  const layer1 = token?.layer_1 ?? tokenV2?.layer_1 ?? '';
  const layer2 = token?.layer_2 ?? tokenV2?.layer_2 ?? '';
  const layer3 = token?.layer_3 ?? tokenV2?.layer_3 ?? '';
  const visibilityScope: VisibilityScope = tokenV2?.visibility_scope ?? 'public';

  const ownerParticipant = linkedCharacter
    ? participants.find((p) => p.id === linkedCharacter.participant_id) ?? null
    : tokenV2?.owner_participant_id
      ? participants.find((p) => p.id === tokenV2.owner_participant_id) ?? null
      : null;

  const targetTags = narrativeTags.filter(
    (t) =>
      (t.target_kind === 'token' && t.target_id === activeId) ||
      (linkedCharacter && t.target_kind === 'character' && t.target_id === linkedCharacter.id),
  );

  async function runAction(key: string, fn: () => Promise<void>, fallbackErr: string) {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusy(null);
    }
  }

  async function handleSetLayer(nextLayer: RevealLayer) {
    if (!token) return;
    await runAction(
      'layer',
      async () => {
        const updated = await api.gmUpdateToken(creds, token.id, { reveal_layer: nextLayer });
        if (onTokenUpdated) onTokenUpdated(updated);
        else await onRefresh();
      },
      'Erro ao alterar camada de revelação.',
    );
  }

  async function handleApplyWound(severity: WoundSeverity) {
    await runAction(
      `wound_${severity}`,
      async () => {
        if (linkedCharacter) {
          await api.gmApplyWound(creds, {
            targetType: 'character',
            targetId: linkedCharacter.id,
            severity,
            strictOut: rulesConfig.strict_out,
          });
        } else {
          await api.gmApplyWound(creds, {
            targetType: 'token',
            targetId: activeId!,
            severity,
            strictOut: rulesConfig.strict_out,
          });
        }
        await onRefresh();
      },
      'Erro ao aplicar ferimento.',
    );
  }

  async function handlePlayerStandToggle(summoned: boolean, projected: boolean) {
    await runAction(
      'stand',
      async () => {
        const maxZone = ((linkedCharacter?.core_data.max_zone || 'colado') as ZoneKey);
        const pos = projected
          ? getInitialProjectedStandPos(
              { x_pct: xPct, y_pct: yPct },
              maxZone,
              sceneWidthMeters,
              sceneAspectRatio,
            )
          : { x_pct: xPct, y_pct: yPct };

        await api.playerMoveOwnStand(creds, {
          summoned,
          projected,
          standXPct: pos.x_pct,
          standYPct: pos.y_pct,
        });
        await onRefresh();
      },
      'Não foi possível atualizar estado do Stand.',
    );
  }

  async function handleGmQuickCharPatch(patch: Record<string, unknown>) {
    if (!linkedCharacter) return;
    await runAction(
      'gm_char',
      async () => {
        await api.gmEditPlayerQuick(creds, linkedCharacter.participant_id, patch);
        await onRefresh();
      },
      'Erro ao atualizar estado do personagem.',
    );
  }

  async function handlePickupItem() {
    if (!token) return;
    await runAction(
      'pickup',
      async () => {
        await api.pickupOrDropItem(creds, { action: 'pickup', tokenId: token.id });
        onDeleted();
        await onRefresh();
      },
      'Não foi possível pegar o item.',
    );
  }

  async function handleRequestInteraction(customMessage?: string) {
    const finalMsg = (customMessage ?? interactionMsg).trim();
    if (!token || !finalMsg) return;
    await runAction(
      'interact',
      async () => {
        await api.playerRequestInteraction(creds, token.id, finalMsg);
        setInteractionMsg('');
        setShowInteractionInput(false);
        await onRefresh();
      },
      'Erro ao enviar pedido de interação.',
    );
  }

  async function handleSaveHotspot(enabled: boolean) {
    if (!token) return;
    await runAction(
      'hotspot',
      async () => {
        const updated = await api.gmUpdateToken(creds, token.id, {
          hotspot_config: {
            enabled,
            label: hsLabel.trim() || 'Investigar a fundo',
            stat: hsStat.trim() || 'Mente',
            modifier: hsMod,
            reason: `${token.label}: ${hsLabel.trim() || 'Investigar'}`,
          },
        });
        setHotspotEditorOpen(false);
        if (onTokenUpdated) onTokenUpdated(updated);
        else await onRefresh();
      },
      'Erro ao salvar hotspot.',
    );
  }

  async function handleDuplicateToken() {
    if (!token) return;
    await runAction(
      'dup',
      async () => {
        await api.gmSpawnToken(creds, {
          scene_id: sceneId,
          entity_type: token.entity_type,
          icon_key: token.icon_key ?? undefined,
          label: `${token.label} (2)`,
          color: token.color ?? undefined,
          image_url: token.image_url,
          stand_name: token.stand_name ?? undefined,
          stand_art_url: token.stand_art_url ?? undefined,
          stats: token.stats ?? undefined,
          rule_summary: token.rule_summary ?? undefined,
          visibility_config: token.visibility_config,
          x_pct: Math.min(95, Number(token.x_pct) + 4),
          y_pct: Math.min(95, Number(token.y_pct) + 4),
          reveal_layer: token.reveal_layer,
          is_pickable: token.is_pickable,
          layer_1: token.layer_1,
          layer_2: token.layer_2,
          layer_3: token.layer_3,
          gm_only_notes: token.gm_only_notes,
        });
        await onRefresh();
      },
      'Erro ao duplicar token.',
    );
  }

  async function handleDelete() {
    await runAction(
      'delete',
      async () => {
        await api.gmDeleteToken(creds, activeId!);
        onDeleted();
        await onRefresh();
      },
      'Erro ao remover token.',
    );
  }

  async function handleMarkerScope(nextScope: VisibilityScope) {
    await runAction(
      'marker_scope',
      async () => {
        await api.gmUpsertSecretMarker(creds, {
          id: activeId,
          scene_id: sceneId,
          visibility_scope: nextScope,
          owner_participant_id:
            nextScope === 'owner_and_gm'
              ? (tokenV2?.owner_participant_id ??
                  participants.find((p) => p.role === 'player')?.id ??
                  null)
              : null,
        });
        await onRefresh();
      },
      'Erro ao alterar visibilidade da marca.',
    );
  }

  async function handleSaveMarkerEdit() {
    if (!markerLabel.trim()) return;
    await runAction(
      'marker_save',
      async () => {
        await api.gmUpsertSecretMarker(creds, {
          id: activeId,
          scene_id: sceneId,
          label: markerLabel.trim(),
          layer_1: markerNote.trim(),
        });
        setEditingMarker(false);
        await onRefresh();
      },
      'Erro ao atualizar marca.',
    );
  }

  async function handleCreateTag() {
    if (!tagLabel.trim()) return;
    const parsedMod = tagMod.trim() === '' ? null : Math.max(-4, Math.min(4, Number(tagMod)));
    await runAction(
      'create_tag',
      async () => {
        await api.gmUpsertNarrativeTag(creds, {
          scene_id: sceneId,
          target_kind: linkedCharacter ? 'character' : 'token',
          target_id: linkedCharacter ? linkedCharacter.id : activeId,
          label: tagLabel.trim(),
          detail: tagDetail.trim(),
          color: tagColor,
          dice_mod: Number.isNaN(parsedMod) ? null : parsedMod,
          duration_label: tagDuration.trim() || 'Cena',
          is_persistent: tagPersistent,
          visibility_scope: tagScope,
          owner_participant_id:
            tagScope === 'owner_and_gm' ? (linkedCharacter?.participant_id ?? null) : null,
        });
        setTagLabel('');
        setTagDetail('');
        setTagMod('');
        setShowTagForm(false);
        await onRefresh();
      },
      'Erro ao criar tag narrativa.',
    );
  }

  async function handleDeleteTag(tagId: string) {
    await runAction(
      `del_tag_${tagId}`,
      async () => {
        await api.gmDeleteNarrativeTag(creds, tagId);
        await onRefresh();
      },
      'Erro ao remover tag narrativa.',
    );
  }

  const healthText = linkedCharacter
    ? getHealthLabelPt(getHealthLabel(linkedCharacter.wounds))
    : token?.current_wounds
      ? getHealthLabelPt(getHealthLabel(token.current_wounds))
      : null;

  // Painel contextual dedicado quando o sub-token do STAND DESACOPLADO está selecionado!
  if (selectedIsStand && token && tokenV2?.stand_projected) {
    const standX = tokenV2.stand_x_pct ?? xPct;
    const standY = tokenV2.stand_y_pct ?? yPct;
    const maxZone = (linkedCharacter?.core_data.max_zone || 'colado') as ZoneKey;
    const distMeters = distanceMetersBetweenTokens(
      { x_pct: xPct, y_pct: yPct },
      { x_pct: standX, y_pct: standY },
      sceneWidthMeters,
      sceneAspectRatio,
    );

    return (
      <section className="space-y-3 rounded-2xl border border-purple-500/40 bg-zinc-900/85 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 truncate text-sm font-bold text-purple-200">
              <Sparkles className="h-4 w-4 shrink-0 text-purple-400" />
              {visibleLabel}
            </h3>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
              <span className="rounded bg-purple-500/20 px-1.5 py-0.5 font-bold uppercase text-purple-200">
                Stand Desacoplado
              </span>
              <span className="font-mono">
                {formatMetersPt(distMeters)} do Usuário
              </span>
              {linkedCharacter && (
                <span>
                  • Alcance {ZONE_META[maxZone].label} ({ZONE_META[maxZone].rangeLabel})
                </span>
              )}
            </div>
          </div>
          {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-purple-400" />}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {canInspect ? (
            <button
              type="button"
              onClick={onOpenInspect}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-purple-500/40 bg-purple-500/15 px-2.5 py-1.5 text-xs font-bold text-purple-100 transition hover:bg-purple-500/25"
            >
              <Eye className="h-3.5 w-3.5" />
              {isGm ? 'Card / Visib. (Stand)' : 'Checar Stand'}
            </button>
          ) : (
            <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-500">
              <EyeOff className="h-3.5 w-3.5" />
              Stand oculto
            </span>
          )}

          {isMyCharacterToken && (
            <>
              <button
                type="button"
                onClick={onToggleStandMoveArm}
                className={`inline-flex flex-1 items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
                  standMoveArmed
                    ? 'bg-amber-300 text-zinc-950'
                    : 'bg-purple-500 text-white hover:bg-purple-400'
                }`}
              >
                <Move className="h-3.5 w-3.5" />
                {standMoveArmed ? 'Cancelar' : 'Mover Stand'}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handlePlayerStandToggle(true, false)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-1.5 text-xs font-semibold text-zinc-200 hover:border-purple-400 hover:text-purple-200 disabled:opacity-40"
              >
                Acoplar ao Usuário
              </button>
            </>
          )}
        </div>

        {isGm && (
          <div className="flex flex-wrap gap-1.5 border-t border-zinc-800 pt-2.5">
            {linkedCharacter && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  void handleGmQuickCharPatch({ stand_summoned: true, stand_projected: false })
                }
                className="flex-1 rounded-lg border border-purple-500/40 bg-zinc-950 px-2 py-1.5 text-[11px] font-semibold text-purple-200 hover:bg-purple-500/15"
              >
                Acoplar (GM)
              </button>
            )}
            <button
              type="button"
              onClick={() => onCameraFocus(standX, standY, visibleLabel)}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] font-semibold text-zinc-200 hover:border-sky-400 hover:text-sky-300"
            >
              <Crosshair className="h-3.5 w-3.5" />
              Focar Mesa
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
      {/* Topo */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-bold text-zinc-100">{visibleLabel}</h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] uppercase text-zinc-400">
            <span>{entityType}</span>
            {!isMarker && <span>• Camada {revealLayer}</span>}
            {visibilityScope !== 'public' && (
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold text-sky-300">
                {visibilityScope === 'gm_only'
                  ? 'Só Mestre'
                  : `Dono + GM${ownerParticipant ? ` (${ownerParticipant.nick})` : ''}`}
              </span>
            )}
            {isGm && healthText && (
              <span className="inline-flex items-center gap-0.5 rounded bg-zinc-800 px-1.5 py-0.5 font-semibold text-zinc-200 normal-case">
                <HeartPulse className="h-2.5 w-2.5 text-red-400" />
                {healthText}
              </span>
            )}
          </div>
        </div>
        {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />}
      </div>

      {/* Camadas reveladas */}
      {(layer1 || layer2 || layer3) && (isGm || canInspect || isMarker) && (
        <div className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-xs">
          {layer1 && <p className="text-zinc-200">{layer1}</p>}
          {layer2 && <p className="border-t border-zinc-800 pt-1 text-sky-200">{layer2}</p>}
          {layer3 && <p className="border-t border-zinc-800 pt-1 text-amber-200">{layer3}</p>}
        </div>
      )}

      {/* Aviso de bloqueio de movimento (jogador) */}
      {!isGm && (isMyCharacterToken || isMarker) && !canMove && moveBlockedReason && (
        <p className="inline-flex w-full items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          {moveBlockedReason}
        </p>
      )}

      {/* Aviso quando o Stand do Usuário está desacoplado */}
      {token?.entity_type === 'character' && tokenV2?.stand_projected && (
        <p className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1.5 text-[11px] text-purple-200">
          Stand desacoplado: a inspeção deste token mostra apenas dados do Usuário até o Stand
          acoplar novamente.
        </p>
      )}

      {/* Ações principais */}
      <div className="flex flex-wrap gap-1.5">
        {!isMarker &&
          (canInspect ? (
            <button
              type="button"
              onClick={onOpenInspect}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 transition hover:border-amber-400 hover:text-amber-300"
            >
              <Eye className="h-3.5 w-3.5" />
              {isGm ? 'Card / Visib.' : 'Checar'}
            </button>
          ) : (
            <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-500">
              <EyeOff className="h-3.5 w-3.5" />
              Card oculto
            </span>
          ))}

        {canMove && (
          <button
            type="button"
            onClick={onToggleMoveArm}
            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
              moveArmed
                ? 'bg-amber-300 text-zinc-950'
                : 'bg-amber-400 text-zinc-950 hover:bg-amber-300'
            }`}
          >
            <Move className="h-3.5 w-3.5" />
            {moveArmed ? 'Cancelar' : 'Mover'}
          </button>
        )}

        {!isGm && isPickable && (
          <button
            type="button"
            disabled={busy !== null || combatActionBlocked}
            onClick={() => void handlePickupItem()}
            title={combatActionBlocked ? combatActionBlockedReason : undefined}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40"
          >
            <Backpack className="h-3.5 w-3.5" />
            Pegar Item
          </button>
        )}
      </div>

      {/* Controles de Stand do próprio Jogador (ocultos se Stand ainda não foi revelado ao dono) */}
      {isMyCharacterToken &&
        tokenV2 &&
        (isGm || !linkedCharacter?.optional_data?.stand_hidden_from_owner) && (
        <div
          className="space-y-1.5 rounded-xl border border-purple-500/30 bg-purple-950/20 p-2.5"
          title={!isGm && combatActionBlocked ? combatActionBlockedReason : undefined}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-purple-200">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3.5 w-3.5 text-purple-400" />
              Meu Stand
            </span>
            <span className="text-[10px] font-semibold text-purple-300">
              {tokenV2.stand_projected
                ? 'Projetado'
                : tokenV2.stand_summoned
                  ? 'Invocado'
                  : 'Guardado'}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={busy !== null || (!isGm && combatActionBlocked)}
              onClick={() =>
                void handlePlayerStandToggle(!tokenV2.stand_summoned, false)
              }
              className="flex-1 rounded-lg border border-purple-500/40 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-purple-200 hover:bg-purple-500/20 disabled:opacity-40"
            >
              {tokenV2.stand_summoned ? 'Guardar' : 'Invocar'}
            </button>
            {tokenV2.stand_summoned && (
              <>
                <button
                  type="button"
                  disabled={busy !== null || (!isGm && combatActionBlocked)}
                  onClick={() =>
                    void handlePlayerStandToggle(true, !tokenV2.stand_projected)
                  }
                  className="flex-1 rounded-lg border border-purple-500/40 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-purple-200 hover:bg-purple-500/20 disabled:opacity-40"
                >
                  {tokenV2.stand_projected ? 'Acoplar' : 'Projetar'}
                </button>
                {tokenV2.stand_projected && (
                  <button
                    type="button"
                    disabled={!isGm && combatActionBlocked}
                    onClick={onToggleStandMoveArm}
                    className={`w-full rounded-lg px-2 py-1 text-[11px] font-bold transition disabled:opacity-40 ${
                      standMoveArmed
                        ? 'bg-purple-400 text-zinc-950'
                        : 'border border-purple-400/50 bg-purple-500/20 text-purple-100 hover:bg-purple-500/30'
                    }`}
                  >
                    {standMoveArmed ? 'Clique no mapa p/ Stand (Cancelar)' : 'Mover Stand Projetado'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Interação rápida do Jogador */}
      {!isGm && !isMyCharacterToken && token && (
        <div className="space-y-1.5">
          {combatActionBlocked ? (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-red-200">
              {combatActionBlockedReason || 'Aguarde seu turno para interagir no combate.'}
            </p>
          ) : token.hotspot_config?.enabled && !showInteractionInput ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void handleRequestInteraction(token.hotspot_config.label || 'Investigar hotspot')
              }
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-500/45 bg-sky-500/15 px-2.5 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
            >
              <Compass className="h-3.5 w-3.5" />
              {token.hotspot_config.label || 'Investigar Hotspot'}
            </button>
          ) : showInteractionInput ? (
            <div className="flex gap-1.5">
              <input
                type="text"
                value={interactionMsg}
                onChange={(e) => setInteractionMsg(e.target.value)}
                placeholder="Nota opcional (ou fale na call)..."
                className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
              />
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  void handleRequestInteraction(interactionMsg.trim() || 'Interagir / investigar')
                }
                className="rounded-lg bg-amber-400 px-2.5 py-1 text-xs font-bold text-zinc-950 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowInteractionInput(true)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Sinalizar Interação
            </button>
          )}
        </div>
      )}

      {/* Controles exclusivos do Mestre */}
      {isGm && (
        <div className="space-y-2.5 border-t border-zinc-800 pt-2.5">
          {/* Camadas 0-3 ou Escopo de Marca */}
          {isMarker ? (
            <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase text-sky-300">
                <span>Visibilidade da Marca</span>
                <button
                  type="button"
                  onClick={() => {
                    setMarkerLabel(tokenV2?.label ?? token?.label ?? '');
                    setMarkerNote(layer1);
                    setEditingMarker((v) => !v);
                  }}
                  className="text-amber-300 hover:underline"
                >
                  {editingMarker ? 'Fechar' : 'Editar texto'}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ['gm_only', 'Só Mestre'],
                    ['owner_and_gm', 'Dono + GM'],
                    ['public', 'Público'],
                  ] as const
                ).map(([sc, lbl]) => (
                  <button
                    key={sc}
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleMarkerScope(sc)}
                    className={`rounded-lg border px-1.5 py-1 text-[10px] font-semibold transition ${
                      visibilityScope === sc
                        ? 'border-amber-400 bg-amber-400 text-zinc-950'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              {editingMarker && (
                <div className="space-y-1.5 pt-1">
                  <input
                    type="text"
                    value={markerLabel}
                    onChange={(e) => setMarkerLabel(e.target.value)}
                    placeholder="Rótulo da marca"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
                  />
                  <textarea
                    rows={2}
                    value={markerNote}
                    onChange={(e) => setMarkerNote(e.target.value)}
                    placeholder="Descrição / detalhe"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    disabled={!markerLabel.trim() || busy !== null}
                    onClick={() => void handleSaveMarkerEdit()}
                    className="w-full rounded-lg bg-amber-400 py-1 text-xs font-bold text-zinc-950 disabled:opacity-50"
                  >
                    Salvar Marca
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <span className="block text-[10px] font-bold uppercase text-zinc-400">
                Camada de Revelação (0 = Oculto)
              </span>
              <div className="grid grid-cols-4 gap-1">
                {([0, 1, 2, 3] as RevealLayer[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleSetLayer(lvl)}
                    className={`rounded-lg border py-1 font-mono text-[11px] font-bold transition ${
                      revealLayer === lvl
                        ? lvl === 0
                          ? 'border-zinc-500 bg-zinc-700 text-white'
                          : 'border-amber-400 bg-amber-400 text-zinc-950'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-600'
                    }`}
                  >
                    C{lvl}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Hotspot Investigável (tokens de cena) */}
          {token && entityType !== 'character' && !isMarker && (
            <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-sky-300">
                  <Compass className="h-3 w-3" />
                  Hotspot: {token.hotspot_config?.enabled ? 'ATIVO' : 'OFF'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setHsLabel(token.hotspot_config?.label ?? 'Investigar a fundo');
                    setHsStat(token.hotspot_config?.stat ?? 'Mente');
                    setHsMod(Number(token.hotspot_config?.modifier ?? 0));
                    setHotspotEditorOpen((v) => !v);
                  }}
                  className="text-[10px] font-semibold text-amber-300 hover:underline"
                >
                  {hotspotEditorOpen ? 'Fechar' : 'Configurar'}
                </button>
              </div>
              {hotspotEditorOpen && (
                <div className="space-y-1.5 pt-1">
                  <input
                    type="text"
                    value={hsLabel}
                    onChange={(e) => setHsLabel(e.target.value)}
                    placeholder="Ação (ex.: Examinar fechadura)"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={hsStat}
                      onChange={(e) => setHsStat(e.target.value)}
                      placeholder="Status (ex.: Mente)"
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
                    />
                    <input
                      type="number"
                      min={-4}
                      max={4}
                      value={hsMod}
                      onChange={(e) => setHsMod(Number(e.target.value))}
                      placeholder="Mod. d6"
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-100"
                    />
                  </div>
                  <div className="flex gap-1.5">
                    {token.hotspot_config?.enabled && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void handleSaveHotspot(false)}
                        className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[10px] font-bold text-red-200"
                      >
                        Desativar
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleSaveHotspot(true)}
                      className="flex-1 rounded-lg bg-sky-400 py-1 text-[11px] font-bold text-zinc-950 disabled:opacity-40"
                    >
                      Salvar Hotspot
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Espelho de Stand / Trava de Posição / Colônia (personagens) */}
          {linkedCharacter && tokenV2 && (
            <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-[11px]">
              <span className="block text-[10px] font-bold uppercase text-zinc-400">
                Estado V2 (Override do Mestre)
              </span>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void handleGmQuickCharPatch({
                      stand_summoned: !tokenV2.stand_summoned,
                      ...(!tokenV2.stand_summoned ? {} : { stand_projected: false }),
                    })
                  }
                  className={`rounded-lg border px-1.5 py-1 text-[10px] font-semibold ${
                    tokenV2.stand_summoned
                      ? 'border-purple-500/50 bg-purple-500/20 text-purple-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                  }`}
                >
                  {tokenV2.stand_summoned ? 'Stand ON' : 'Stand OFF'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void handleGmQuickCharPatch({
                      stand_summoned: true,
                      stand_projected: !tokenV2.stand_projected,
                    })
                  }
                  className={`rounded-lg border px-1.5 py-1 text-[10px] font-semibold ${
                    tokenV2.stand_projected
                      ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                  }`}
                >
                  {tokenV2.stand_projected ? 'Projetado' : 'Acoplado'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void handleGmQuickCharPatch({ is_pos_locked: !tokenV2.is_pos_locked })
                  }
                  className={`inline-flex items-center justify-center gap-0.5 rounded-lg border px-1.5 py-1 text-[10px] font-semibold ${
                    tokenV2.is_pos_locked
                      ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                  }`}
                >
                  {tokenV2.is_pos_locked ? (
                    <Lock className="h-2.5 w-2.5" />
                  ) : (
                    <Unlock className="h-2.5 w-2.5" />
                  )}
                  Pos.
                </button>
              </div>
            </div>
          )}

          {/* Dano rápido (NPC/Inimigo ou Personagem) */}
          {(linkedCharacter || entityType === 'npc' || entityType === 'enemy') && (
            <div className="space-y-1">
              <span className="block text-[10px] font-bold uppercase text-zinc-400">
                Aplicar Ferimento (com Undo)
              </span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ['light', '+ Leve', 'text-amber-300 border-amber-500/30 bg-amber-500/10'],
                    ['moderate', '+ Mod.', 'text-orange-300 border-orange-500/30 bg-orange-500/10'],
                    ['severe', '+ Grave', 'text-red-300 border-red-500/30 bg-red-500/10'],
                  ] as const
                ).map(([sev, label, cls]) => (
                  <button
                    key={sev}
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleApplyWound(sev)}
                    className={`rounded-lg border py-1 text-[10px] font-bold transition hover:brightness-125 disabled:opacity-40 ${cls}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Ações utilitárias do Mestre */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onCameraFocus(xPct, yPct, visibleLabel)}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] font-semibold text-zinc-200 hover:border-sky-400 hover:text-sky-300"
              title="Puxar câmera de todos para este ponto"
            >
              <Crosshair className="h-3.5 w-3.5" />
              Focar Mesa
            </button>
            {token && entityType !== 'character' && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleDuplicateToken()}
                className="rounded-lg border border-zinc-700 bg-zinc-950 p-1.5 text-zinc-300 hover:border-amber-400 hover:text-amber-300"
                title="Duplicar token"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleDelete()}
              className="rounded-lg border border-red-500/40 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
              title="Remover do mapa"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Tags Narrativas vinculadas ao alvo */}
      <div className="space-y-2 border-t border-zinc-800 pt-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-zinc-400">
            <Tag className="h-3 w-3 text-purple-400" />
            Tags Narrativas ({targetTags.length})
          </span>
          {isGm && (
            <button
              type="button"
              onClick={() => setShowTagForm((v) => !v)}
              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-300 hover:underline"
            >
              <Plus className="h-3 w-3" />
              Tag
            </button>
          )}
        </div>

        {targetTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {targetTags.map((tag) => (
              <span
                key={tag.id}
                title={[tag.detail, tag.duration_label].filter(Boolean).join(' · ')}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-zinc-100"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: tag.color || '#a855f7' }}
                />
                {tag.label}
                {tag.dice_mod !== null && tag.dice_mod !== 0 && (
                  <span className="font-mono text-amber-300">
                    {tag.dice_mod > 0 ? `+${tag.dice_mod}d` : `${tag.dice_mod}d`}
                  </span>
                )}
                {tag.visibility_scope !== 'public' && (
                  <EyeOff className="h-2.5 w-2.5 text-sky-300" />
                )}
                {isGm && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteTag(tag.id)}
                    className="text-zinc-500 hover:text-red-300"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        {isGm && showTagForm && (
          <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5 text-[11px]">
            <input
              type="text"
              value={tagLabel}
              onChange={(e) => setTagLabel(e.target.value)}
              placeholder="Ex: Sentidos invertidos, Amarrado, Cobertura"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
            />
            <input
              type="text"
              value={tagDetail}
              onChange={(e) => setTagDetail(e.target.value)}
              placeholder="Detalhe opcional"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 outline-none focus:border-amber-400"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                min={-4}
                max={4}
                value={tagMod}
                onChange={(e) => setTagMod(e.target.value)}
                placeholder="Mod. d6 (vazio = narrativo)"
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
              />
              <input
                type="text"
                value={tagDuration}
                onChange={(e) => setTagDuration(e.target.value)}
                placeholder="Duração (Cena, 1 rod.)"
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setTagColor(c)}
                    style={{ backgroundColor: c }}
                    className={`h-4 w-4 rounded-full ${tagColor === c ? 'ring-2 ring-white' : 'opacity-65'}`}
                  />
                ))}
              </div>
              <select
                value={tagScope}
                onChange={(e) => setTagScope(e.target.value as VisibilityScope)}
                className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200"
              >
                <option value="public">Pública</option>
                <option value="owner_and_gm">Dono + GM</option>
                <option value="gm_only">Só GM</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <label className="inline-flex items-center gap-1 text-[10px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={tagPersistent}
                  onChange={(e) => setTagPersistent(e.target.checked)}
                  className="h-3 w-3 accent-amber-400"
                />
                Persistente (mantém no Roleplay)
              </label>
              <button
                type="button"
                disabled={!tagLabel.trim() || busy !== null}
                onClick={() => void handleCreateTag()}
                className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-zinc-950 disabled:opacity-40"
              >
                Criar Tag
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
