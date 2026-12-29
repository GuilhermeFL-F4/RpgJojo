import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Compass,
  Crown,
  Dices,
  EyeOff,
  Layers,
  Lock,
  Map as MapIcon,
  MapPin,
  Plus,
  Search,
  Swords,
  Tag,
  Users,
  X,
} from 'lucide-react';
import type {
  AllySummary,
  BoardV2Overlay,
  BoardV2RoomState,
  Character,
  CharacterVisibility,
  CombatState,
  Condition,
  CustomClock,
  EntityTemplate,
  ParticipantMe,
  ParticipantPublic,
  Prompt,
  RollLog,
  Room,
  RoomRulesConfig,
  Scene,
  SceneToken,
  SceneTokenV2,
  TokenVisibility,
  VisibilityScope,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { getCombatActionAccess } from '../../lib/rules/permissions';
import { useRoom } from '../../store/RoomContext';
import {
  InspectCardModal,
  inspectFromAlly,
  inspectFromCharacter,
  inspectFromToken,
  type InspectFocus,
  type InspectTarget,
} from '../../components/InspectCardModal';
import { VisibilityControls } from '../../components/VisibilityControls';
import { ActionComposer } from './ActionComposer';
import { BoardTopBar } from './BoardTopBar';
import { CombatPanel } from './CombatPanel';
import { GmPlayersDrawer } from './GmPlayersDrawer';
import { JoJoFxOverlay } from './JoJoFxOverlay';
import { MapCanvas } from './MapCanvas';
import { MysteryPanel } from './MysteryPanel';
import { PlayerDockHud } from './PlayerDockHud';
import { PriorityModals } from './PriorityModals';
import { QuickRefModal } from './QuickRefModal';
import { TokenPopover } from './TokenPopover';
import { UnifiedFeedAndRoller } from './UnifiedFeedAndRoller';
import { useBoardBroadcast } from './useBoardBroadcast';

interface BoardPageProps {
  creds: SessionCreds;
  me: ParticipantMe;
  isGm: boolean;
  room: Room;
  overlay: BoardV2Overlay | null;
  scenes: Scene[];
  activeScene: Scene | null;
  tokens: SceneToken[];
  templates: EntityTemplate[];
  customClocks: CustomClock[];
  combatState: CombatState;
  conditions: Condition[];
  rollLogs: RollLog[];
  prompts: Prompt[];
  myCharacter: Character | null;
  allCharacters: Character[];
  allySummaries: AllySummary[];
  participants: ParticipantPublic[];
  rulesConfig: RoomRulesConfig;
  onRefresh: () => Promise<void>;
  onRoomUpdated: (room: Room) => void;
  onOverlayUpdated: (next: BoardV2Overlay | null) => void;
  onTokenUpdated?: (updated: SceneToken) => void;
  onCharacterUpdated?: (updated: Character) => void;
  onOpenStudio?: () => void;
}

type SidebarTab = 'gm' | 'feed' | 'combat' | 'mystery' | 'selection' | 'scene';
type MobileTab = 'map' | SidebarTab;

const MUTE_STORAGE_KEY = 'stand_vtt_board_muted';
const SCENE_TAG_COLORS = ['#f59e0b', '#a855f7', '#38bdf8', '#ef4444', '#10b981'];

function loadMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function BoardPage({
  creds,
  me,
  isGm,
  room,
  overlay,
  scenes,
  activeScene,
  tokens,
  templates,
  customClocks,
  combatState,
  conditions,
  rollLogs,
  prompts,
  myCharacter,
  allCharacters,
  allySummaries,
  participants,
  rulesConfig,
  onRefresh,
  onRoomUpdated,
  onOverlayUpdated,
  onTokenUpdated,
  onCharacterUpdated,
  onOpenStudio,
}: BoardPageProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [moveArmed, setMoveArmed] = useState(false);
  const [standMoveArmed, setStandMoveArmed] = useState(false);
  const [inspectingTokenId, setInspectingTokenId] = useState<string | null>(null);
  const [inspectingFocus, setInspectingFocus] = useState<InspectFocus>('combined');
  const [inspectingCharId, setInspectingCharId] = useState<string | null>(null);
  const [inspectAsPlayer, setInspectAsPlayer] = useState(false);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [quickRefOpen, setQuickRefOpen] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => loadMuted());
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(isGm ? 'gm' : 'feed');
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [composerTab, setComposerTab] = useState<'action' | 'secret'>('secret');
  const [preselectedPrepId, setPreselectedPrepId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Criador rápido de Tag Narrativa da Cena (Mestre)
  const [showSceneTagForm, setShowSceneTagForm] = useState(false);
  const [sceneTagLabel, setSceneTagLabel] = useState('');
  const [sceneTagDetail, setSceneTagDetail] = useState('');
  const [sceneTagMod, setSceneTagMod] = useState('');
  const [sceneTagColor, setSceneTagColor] = useState(SCENE_TAG_COLORS[0]);
  const [sceneTagScope, setSceneTagScope] = useState<VisibilityScope>('public');
  const [sceneTagPersistent, setSceneTagPersistent] = useState(false);
  const [busySceneTag, setBusySceneTag] = useState(false);

  const { lastFx, clearLastFx } = useRoom();

  const {
    pings,
    strokes,
    cameraFocus,
    presenceById,
    sendPing,
    sendStroke,
    clearStrokes,
    sendCameraFocus,
    clearCameraFocus,
  } = useBoardBroadcast(room.id, me, participants);

  const roomV2 = overlay?.room_v2 ?? null;
  const globalMoveLocked = Boolean(roomV2?.global_move_locked);
  const tokensV2 = overlay?.tokens_v2 ?? [];
  const narrativeTags = overlay?.narrative_tags ?? [];
  const secretPreps = overlay?.secret_preparations ?? [];
  const secretPrompts = overlay?.secret_prompts ?? [];
  const secretRolls = overlay?.secret_rolls ?? [];
  const mysteryMoveUsedBy = overlay?.combat_v2.mystery_move_used_by ?? {};

  const tokenV2Map = useMemo(() => {
    const map = new Map<string, SceneTokenV2>();
    for (const t of tokensV2) map.set(t.id, t);
    return map;
  }, [tokensV2]);

  const extraMarkersV2 = useMemo(() => {
    if (!activeScene) return [];
    const baseIds = new Set(tokens.map((t) => t.id));
    return tokensV2.filter(
      (t) =>
        t.scene_id === activeScene.id &&
        !baseIds.has(t.id) &&
        (isGm || t.visibility_scope !== 'gm_only'),
    );
  }, [activeScene, tokens, tokensV2, isGm]);

  const participantsById = useMemo(() => {
    const map = new Map<string, ParticipantPublic>();
    for (const p of participants) map.set(p.id, p);
    return map;
  }, [participants]);

  const myToken = useMemo(
    () =>
      myCharacter
        ? (tokens.find((t) => t.entity_type === 'character' && t.ref_id === myCharacter.id) ?? null)
        : null,
    [tokens, myCharacter],
  );

  const myTokenV2 = myToken ? tokenV2Map.get(myToken.id) ?? null : null;

  const myActiveSecretPreps = useMemo(
    () =>
      secretPreps.filter(
        (p) => p.owner_participant_id === me.id && p.status === 'active',
      ),
    [secretPreps, me.id],
  );

  // Contador de pedidos pendentes do Mestre (badge ao vivo)
  const pendingGmCount = useMemo(() => {
    if (!isGm) return 0;
    const ids = new Set<string>();
    for (const pr of [...prompts, ...secretPrompts]) {
      if (
        pr.status === 'pending' &&
        (pr.kind === 'interaction_request' ||
          pr.kind === 'secret_action_request' ||
          pr.kind === 'secret_use_proposal')
      ) {
        ids.add(pr.id);
      }
    }
    return ids.size;
  }, [isGm, prompts, secretPrompts]);

  const selectedStandOwnerId =
    selectedId && selectedId.startsWith('stand:') ? selectedId.slice('stand:'.length) : null;

  useEffect(() => {
    if (!selectedId) return;
    if (selectedStandOwnerId) {
      const ownerV2 = tokenV2Map.get(selectedStandOwnerId);
      const ownerExists = tokens.some((t) => t.id === selectedStandOwnerId);
      if (!ownerExists || !ownerV2?.stand_projected) {
        setSelectedId(null);
        setMoveArmed(false);
        setStandMoveArmed(false);
      }
      return;
    }
    const stillExists =
      tokens.some((t) => t.id === selectedId) || extraMarkersV2.some((m) => m.id === selectedId);
    if (!stillExists) {
      setSelectedId(null);
      setMoveArmed(false);
      setStandMoveArmed(false);
    }
  }, [selectedId, selectedStandOwnerId, tokens, extraMarkersV2, tokenV2Map]);

  const selectedToken = useMemo(() => {
    if (!selectedId) return null;
    if (selectedStandOwnerId) {
      return tokens.find((t) => t.id === selectedStandOwnerId) ?? null;
    }
    return tokens.find((t) => t.id === selectedId) ?? null;
  }, [selectedId, selectedStandOwnerId, tokens]);

  const selectedMarker = useMemo(
    () => (selectedId ? (extraMarkersV2.find((m) => m.id === selectedId) ?? null) : null),
    [selectedId, extraMarkersV2],
  );

  const selectedTokenV2 = useMemo(() => {
    if (!selectedId) return null;
    if (selectedStandOwnerId) {
      return tokenV2Map.get(selectedStandOwnerId) ?? null;
    }
    return tokenV2Map.get(selectedId) ?? selectedMarker ?? null;
  }, [selectedId, selectedStandOwnerId, tokenV2Map, selectedMarker]);

  const selectedLinkedChar = useMemo<Character | null>(() => {
    if (!selectedToken || selectedToken.entity_type !== 'character' || !selectedToken.ref_id) {
      return null;
    }
    if (myCharacter?.id === selectedToken.ref_id) return myCharacter;
    return allCharacters.find((c) => c.id === selectedToken.ref_id) ?? null;
  }, [selectedToken, myCharacter, allCharacters]);

  const inspectingToken = useMemo(
    () => (inspectingTokenId ? (tokens.find((t) => t.id === inspectingTokenId) ?? null) : null),
    [inspectingTokenId, tokens],
  );

  const inspectingDirectChar = useMemo<Character | null>(
    () =>
      inspectingCharId
        ? (allCharacters.find((c) => c.id === inspectingCharId) ??
          (myCharacter?.id === inspectingCharId ? myCharacter : null))
        : null,
    [inspectingCharId, allCharacters, myCharacter],
  );

  const inspectingLinkedChar = useMemo<Character | null>(() => {
    if (inspectingDirectChar) return inspectingDirectChar;
    if (!inspectingToken || inspectingToken.entity_type !== 'character' || !inspectingToken.ref_id) {
      return null;
    }
    if (myCharacter?.id === inspectingToken.ref_id) return myCharacter;
    return allCharacters.find((c) => c.id === inspectingToken.ref_id) ?? null;
  }, [inspectingDirectChar, inspectingToken, myCharacter, allCharacters]);

  const inspectTarget = useMemo<InspectTarget | null>(() => {
    if (inspectingDirectChar) {
      const owner = participantsById.get(inspectingDirectChar.participant_id);
      return inspectFromCharacter(
        inspectingDirectChar,
        owner?.nick ?? 'Jogador',
        owner?.color ?? '#f59e0b',
        {
          asPlayerPreview: isGm ? inspectAsPlayer : true,
          showAllyHealth: room.settings.show_ally_health,
          focus: 'combined',
        },
      );
    }

    if (!inspectingToken) return null;
    if (inspectingToken.entity_type === 'character' && inspectingToken.ref_id) {
      const tokV2 = tokenV2Map.get(inspectingToken.id);
      const effectiveFocus: InspectFocus =
        inspectingFocus === 'stand_only'
          ? 'stand_only'
          : tokV2?.stand_projected
            ? 'user_only'
            : 'combined';

      if (inspectingLinkedChar) {
        const owner = participantsById.get(inspectingLinkedChar.participant_id);
        const asPreview =
          !isGm && myCharacter?.id !== inspectingLinkedChar.id
            ? true
            : isGm
              ? inspectAsPlayer
              : false;
        const hideStandOnInspect =
          !isGm && Boolean(inspectingLinkedChar.optional_data?.stand_hidden_from_owner);
        return inspectFromCharacter(
          inspectingLinkedChar,
          owner?.nick ?? inspectingToken.label,
          owner?.color ?? inspectingToken.color ?? '#f59e0b',
          {
            asPlayerPreview: asPreview,
            showAllyHealth: room.settings.show_ally_health,
            focus: hideStandOnInspect ? 'user_only' : effectiveFocus,
          },
        );
      }
      const ally = allySummaries.find((a) => a.character_id === inspectingToken.ref_id);
      if (ally) return inspectFromAlly(ally, { focus: effectiveFocus });
    }
    return inspectFromToken(inspectingToken, {
      asPlayerPreview: !isGm || inspectAsPlayer,
    });
  }, [
    inspectingDirectChar,
    inspectingToken,
    inspectingFocus,
    inspectingLinkedChar,
    allySummaries,
    participantsById,
    tokenV2Map,
    isGm,
    myCharacter,
    inspectAsPlayer,
    room.settings.show_ally_health,
  ]);

  const sceneNarrativeTags = useMemo(() => {
    if (!activeScene) return [];
    return narrativeTags.filter(
      (t) => t.target_kind === 'scene' && (!t.scene_id || t.scene_id === activeScene.id),
    );
  }, [narrativeTags, activeScene]);

  const onlineCount = Math.max(1, Object.keys(presenceById).length);

  function findLinkedAlly(tok: SceneToken): AllySummary | null {
    if (tok.entity_type !== 'character' || !tok.ref_id) return null;
    return allySummaries.find((a) => a.character_id === tok.ref_id) ?? null;
  }

  function getVisibleLabel(tok: SceneToken): string {
    if (isGm) return tok.label;
    if (tok.entity_type === 'character') {
      if (myCharacter && tok.ref_id === myCharacter.id) return tok.label;
      const ally = findLinkedAlly(tok);
      if (ally) {
        if (ally.inspectable === false || ally.visibility?.show_char_name === false) return '???';
        return ally.char_name || tok.label;
      }
    }
    if (tok.visibility_config?.show_name === false) return '???';
    return tok.label;
  }

  function canShowPortrait(tok: SceneToken): boolean {
    if (!tok.image_url) return false;
    if (isGm) return true;
    if (tok.entity_type === 'character') {
      if (myCharacter && tok.ref_id === myCharacter.id) return true;
      const ally = findLinkedAlly(tok);
      if (ally) return ally.inspectable !== false && ally.visibility?.show_portrait !== false;
    }
    return tok.visibility_config?.show_portrait !== false;
  }

  function getStandArtUrl(tok: SceneToken): string | null {
    if (tok.entity_type === 'character' && tok.ref_id) {
      if (myCharacter && tok.ref_id === myCharacter.id) {
        const ownArt = myCharacter.optional_data.stand_art_url;
        return typeof ownArt === 'string' && ownArt ? ownArt : tok.stand_art_url ?? null;
      }
      const gmChar = allCharacters.find((c) => c.id === tok.ref_id);
      if (gmChar) {
        const art = gmChar.optional_data.stand_art_url;
        return typeof art === 'string' && art ? art : tok.stand_art_url ?? null;
      }
      const ally = findLinkedAlly(tok);
      if (ally?.stand_art_url) return ally.stand_art_url;
    }
    return tok.stand_art_url ?? null;
  }

  function canShowStandArt(tok: SceneToken): boolean {
    const url = getStandArtUrl(tok);
    if (!url) return false;
    if (isGm) return true;
    if (tok.entity_type === 'character') {
      if (myCharacter && tok.ref_id === myCharacter.id) return true;
      const ally = findLinkedAlly(tok);
      if (ally) return ally.inspectable !== false && ally.visibility?.show_stand_art !== false;
    }
    return tok.visibility_config?.show_stand_art !== false;
  }

  function getVisibleStandLabel(tok: SceneToken): string {
    if (tok.entity_type === 'character' && tok.ref_id) {
      if (myCharacter && tok.ref_id === myCharacter.id) {
        return myCharacter.core_data.stand_name || tok.stand_name || 'Stand';
      }
      if (isGm) {
        const gmChar = allCharacters.find((c) => c.id === tok.ref_id);
        return gmChar?.core_data.stand_name || tok.stand_name || 'Stand';
      }
      const ally = findLinkedAlly(tok);
      if (ally) {
        if (ally.inspectable === false || ally.visibility?.show_stand_name === false) {
          return 'Stand ???';
        }
        return ally.stand_name || tok.stand_name || 'Stand';
      }
    }
    if (!isGm && tok.visibility_config?.show_stand_name === false) return 'Stand ???';
    return tok.stand_name || 'Stand';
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

  const isSelectedMyChar = Boolean(
    selectedToken &&
      myCharacter &&
      selectedToken.entity_type === 'character' &&
      selectedToken.ref_id === myCharacter.id,
  );

  const isSelectedMyMarker = Boolean(
    selectedMarker && selectedMarker.owner_participant_id === me.id,
  );

  const combatActionAccess = useMemo(
    () =>
      getCombatActionAccess({
        isGm,
        room,
        combatState,
        participantId: me.id,
      }),
    [isGm, room, combatState, me.id],
  );
  const combatActionBlocked = !combatActionAccess.allowed;
  const combatActionBlockedReason = combatActionAccess.reason;

  // Desarma movimento automaticamente se o turno do jogador acabar ou o Mestre bloquear
  useEffect(() => {
    if (combatActionBlocked) {
      setMoveArmed(false);
      setStandMoveArmed(false);
    }
  }, [combatActionBlocked]);

  const { canMoveSelected, moveBlockedReason } = useMemo(() => {
    if (!selectedToken && !selectedMarker) {
      return { canMoveSelected: false, moveBlockedReason: undefined };
    }
    if (selectedStandOwnerId) {
      return { canMoveSelected: false, moveBlockedReason: undefined };
    }
    if (isGm) {
      return { canMoveSelected: true, moveBlockedReason: undefined };
    }
    if (!isSelectedMyChar && !isSelectedMyMarker) {
      return { canMoveSelected: false, moveBlockedReason: undefined };
    }
    if (combatActionBlocked) {
      return {
        canMoveSelected: false,
        moveBlockedReason: combatActionBlockedReason || 'Aguarde seu turno para se mover.',
      };
    }
    if (globalMoveLocked) {
      return { canMoveSelected: false, moveBlockedReason: 'Movimento global travado pelo Mestre.' };
    }
    if (selectedTokenV2?.is_pos_locked) {
      return { canMoveSelected: false, moveBlockedReason: 'Sua posição foi travada pelo Mestre.' };
    }
    return { canMoveSelected: true, moveBlockedReason: undefined };
  }, [
    selectedToken,
    selectedMarker,
    selectedStandOwnerId,
    isGm,
    isSelectedMyChar,
    isSelectedMyMarker,
    combatActionBlocked,
    combatActionBlockedReason,
    globalMoveLocked,
    selectedTokenV2,
  ]);

  function handleSelectId(nextId: string | null) {
    setSelectedId(nextId);
    setMoveArmed(false);
    setStandMoveArmed(false);
    if (nextId) {
      setSidebarTab('selection');
    }
  }

  function handleToggleMute() {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUTE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignora indisponibilidade de localStorage
      }
      return next;
    });
  }

  function handleRoomV2Updated(nextRoomV2: BoardV2RoomState) {
    if (!overlay) {
      void onRefresh();
      return;
    }
    onOverlayUpdated({
      ...overlay,
      room_v2: nextRoomV2,
    });
  }

  async function handleSetTokenVisibility(tok: SceneToken, patch: Partial<TokenVisibility>) {
    if (!isGm || savingVisibility) return;
    setSavingVisibility(true);
    setVisibilityError(null);
    try {
      const updated = await api.gmSetTokenVisibility(creds, tok.id, patch);
      if (onTokenUpdated) onTokenUpdated(updated);
      else await onRefresh();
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
      if (onCharacterUpdated) onCharacterUpdated(updated);
      else await onRefresh();
    } catch (err) {
      setVisibilityError(
        err instanceof Error ? err.message : 'Erro ao atualizar visibilidade do personagem.',
      );
    } finally {
      setSavingVisibility(false);
    }
  }

  async function handleCreateSceneTag() {
    if (!isGm || !activeScene || !sceneTagLabel.trim() || busySceneTag) return;
    const parsedMod =
      sceneTagMod.trim() === '' ? null : Math.max(-4, Math.min(4, Number(sceneTagMod)));
    setBusySceneTag(true);
    try {
      await api.gmUpsertNarrativeTag(creds, {
        scene_id: activeScene.id,
        target_kind: 'scene',
        target_id: activeScene.id,
        label: sceneTagLabel.trim(),
        detail: sceneTagDetail.trim(),
        color: sceneTagColor,
        dice_mod: Number.isNaN(parsedMod) ? null : parsedMod,
        duration_label: 'Cena',
        is_persistent: sceneTagPersistent,
        visibility_scope: sceneTagScope,
      });
      setSceneTagLabel('');
      setSceneTagDetail('');
      setSceneTagMod('');
      setShowSceneTagForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar tag da cena.');
    } finally {
      setBusySceneTag(false);
    }
  }

  async function handleDeleteSceneTag(tagId: string) {
    if (!isGm || busySceneTag) return;
    setBusySceneTag(true);
    try {
      await api.gmDeleteNarrativeTag(creds, tagId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover tag da cena.');
    } finally {
      setBusySceneTag(false);
    }
  }

  function renderSelectionPanel() {
    return (
      <div className="space-y-3">
        {activeScene && (selectedToken || selectedMarker) ? (
          <TokenPopover
            creds={creds}
            isGm={isGm}
            sceneId={activeScene.id}
            sceneWidthMeters={Number(activeScene.width_meters) || 25}
            sceneAspectRatio={Number(activeScene.aspect_ratio) || 1.778}
            selectedIsStand={Boolean(selectedStandOwnerId)}
            token={selectedToken}
            tokenV2={selectedTokenV2}
            visibleLabel={
              selectedStandOwnerId && selectedToken
                ? getVisibleStandLabel(selectedToken)
                : selectedToken
                  ? getVisibleLabel(selectedToken)
                  : (selectedMarker?.label ?? 'Marca')
            }
            canInspect={selectedToken ? canInspectToken(selectedToken) : false}
            canMove={canMoveSelected}
            moveBlockedReason={moveBlockedReason}
            combatActionBlocked={combatActionBlocked}
            combatActionBlockedReason={combatActionBlockedReason}
            moveArmed={moveArmed}
            standMoveArmed={standMoveArmed}
            isMyCharacterToken={isSelectedMyChar}
            linkedCharacter={selectedLinkedChar}
            participants={participants}
            narrativeTags={narrativeTags}
            rulesConfig={rulesConfig}
            onToggleMoveArm={() => {
              setStandMoveArmed(false);
              setMoveArmed((v) => !v);
            }}
            onToggleStandMoveArm={() => {
              setMoveArmed(false);
              setStandMoveArmed((v) => !v);
            }}
            onOpenInspect={() => {
              if (!selectedToken) return;
              setVisibilityError(null);
              setInspectAsPlayer(false);
              setInspectingCharId(null);
              setInspectingFocus(selectedStandOwnerId ? 'stand_only' : 'combined');
              setInspectingTokenId(selectedToken.id);
            }}
            onCameraFocus={(xPct, yPct, label) => {
              if (activeScene) sendCameraFocus(activeScene.id, xPct, yPct, 1.65, label);
            }}
            onTokenUpdated={onTokenUpdated}
            onRefresh={onRefresh}
            onDeleted={() => handleSelectId(null)}
            onError={setError}
          />
        ) : (
          <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase text-zinc-400">
              <Layers className="h-3.5 w-3.5 text-amber-400" />
              Elementos na Cena ({tokens.length + extraMarkersV2.length})
            </h3>
            {tokens.length === 0 && extraMarkersV2.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Clique em qualquer token ou marca no mapa para inspecionar, mover ou aplicar tags.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tokens.map((tok) => (
                  <button
                    key={tok.id}
                    type="button"
                    onClick={() => handleSelectId(tok.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: tok.color || '#f59e0b' }}
                    />
                    {getVisibleLabel(tok)}
                  </button>
                ))}
                {extraMarkersV2.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectId(m.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-200 transition hover:border-sky-400"
                  >
                    <MapPin className="h-3 w-3" />
                    {m.label}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tags Narrativas da Cena */}
        {activeScene && (
          <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase text-zinc-400">
                <Tag className="h-3.5 w-3.5 text-amber-400" />
                Tags da Cena ({sceneNarrativeTags.length})
              </h3>
              {isGm && (
                <button
                  type="button"
                  onClick={() => setShowSceneTagForm((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-300 hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  Nova Tag
                </button>
              )}
            </div>

            {sceneNarrativeTags.length === 0 ? (
              <p className="text-[11px] text-zinc-500">
                Nenhuma tag ativa na cena. Use para aspectos ambientais ou efeitos livres de Stand.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {sceneNarrativeTags.map((tag) => (
                  <span
                    key={tag.id}
                    title={tag.detail || tag.label}
                    className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-100"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: tag.color || '#f59e0b' }}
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
                        disabled={busySceneTag}
                        onClick={() => void handleDeleteSceneTag(tag.id)}
                        className="text-zinc-500 hover:text-red-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            {isGm && showSceneTagForm && (
              <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 text-[11px]">
                <input
                  type="text"
                  value={sceneTagLabel}
                  onChange={(e) => setSceneTagLabel(e.target.value)}
                  placeholder="Ex.: Escuridão densa, Vapor quente..."
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-amber-400"
                />
                <input
                  type="text"
                  value={sceneTagDetail}
                  onChange={(e) => setSceneTagDetail(e.target.value)}
                  placeholder="Detalhe narrativo opcional"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 outline-none focus:border-amber-400"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min={-4}
                    max={4}
                    value={sceneTagMod}
                    onChange={(e) => setSceneTagMod(e.target.value)}
                    placeholder="Mod. d6 (opcional)"
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
                  />
                  <select
                    value={sceneTagScope}
                    onChange={(e) => setSceneTagScope(e.target.value as VisibilityScope)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200"
                  >
                    <option value="public">Pública</option>
                    <option value="gm_only">Só GM</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1">
                    {SCENE_TAG_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setSceneTagColor(c)}
                        style={{ backgroundColor: c }}
                        className={`h-4 w-4 rounded-full ${
                          sceneTagColor === c ? 'ring-2 ring-white' : 'opacity-65'
                        }`}
                      />
                    ))}
                  </div>
                  <label className="inline-flex items-center gap-1 text-[10px] text-zinc-300">
                    <input
                      type="checkbox"
                      checked={sceneTagPersistent}
                      onChange={(e) => setSceneTagPersistent(e.target.checked)}
                      className="h-3 w-3 accent-amber-400"
                    />
                    Persistente
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!sceneTagLabel.trim() || busySceneTag}
                  onClick={() => void handleCreateSceneTag()}
                  className="w-full rounded-lg bg-amber-400 py-1 text-xs font-bold text-zinc-950 disabled:opacity-40"
                >
                  Adicionar Tag na Cena
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    );
  }

  function renderSceneInfoPanel() {
    return (
      <div className="space-y-3">
        {activeScene && (
          <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase text-amber-300">
              <Compass className="h-3.5 w-3.5" />
              5 Peças da Cena
            </h3>
            {activeScene.ambiance_note && (
              <p className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 text-xs italic text-zinc-300">
                {activeScene.ambiance_note}
              </p>
            )}
            {activeScene.five_pieces.length > 0 ? (
              <ul className="space-y-1.5 text-xs">
                {activeScene.five_pieces.map((piece) => (
                  <li
                    key={piece.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-2"
                  >
                    <p className="font-bold text-zinc-100">{piece.label}</p>
                    {piece.detail && (
                      <p className="mt-0.5 text-[11px] text-zinc-400">{piece.detail}</p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-zinc-500">
                Nenhuma peça cadastrada para esta cena no Estúdio.
              </p>
            )}

            {isGm && activeScene.gm_notes && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-2.5 text-xs">
                <p className="mb-1 text-[10px] font-bold uppercase text-rose-300">
                  Notas Secretas do Mestre
                </p>
                <p className="whitespace-pre-wrap text-zinc-200">{activeScene.gm_notes}</p>
              </div>
            )}
          </section>
        )}

        <section className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3.5">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase text-zinc-400">
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            Presença no Tabuleiro ({onlineCount}/{participants.length})
          </h3>
          <ul className="space-y-1.5 text-xs">
            {participants.map((p) => {
              const pres = presenceById[p.id];
              const isOnline = Boolean(pres) || p.id === me.id;
              const isAway = Boolean(pres && !pres.active);
              return (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5"
                >
                  <span className="flex items-center gap-2 font-medium text-zinc-200">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isOnline ? (isAway ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-zinc-600'
                      }`}
                    />
                    {p.nick}
                    {p.role === 'gm' && (
                      <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-300">
                        GM
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {isOnline ? (isAway ? 'Aba oculta' : 'Online') : 'Offline'}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    );
  }

  function renderSidebarContent(tab: SidebarTab) {
    if (tab === 'gm' && isGm) {
      return (
        <GmPlayersDrawer
          creds={creds}
          room={room}
          roomMode={room.mode}
          rulesConfig={rulesConfig}
          comboState={room.combo_state}
          allCharacters={allCharacters}
          participants={participants}
          tokens={tokens}
          tokenV2Map={tokenV2Map}
          prompts={prompts}
          secretPrompts={secretPrompts}
          secretPreparations={secretPreps}
          mysteryMoveUsedBy={mysteryMoveUsedBy}
          onRoomUpdated={onRoomUpdated}
          onInspectCharacter={(ch) => {
            setVisibilityError(null);
            setInspectAsPlayer(false);
            setInspectingTokenId(null);
            setInspectingCharId(ch.id);
          }}
          onRefresh={onRefresh}
          onError={setError}
        />
      );
    }

    if (tab === 'feed') {
      return (
        <UnifiedFeedAndRoller
          creds={creds}
          me={me}
          isGm={isGm}
          room={room}
          activeSceneId={activeScene?.id ?? null}
          rulesConfig={rulesConfig}
          comboState={room.combo_state}
          myCharacter={myCharacter}
          allCharacters={allCharacters}
          participants={participants}
          tokens={tokens}
          templates={templates}
          narrativeTags={narrativeTags}
          rollLogs={rollLogs}
          secretRolls={secretRolls}
          prompts={prompts}
          secretPrompts={secretPrompts}
          combatActionBlocked={combatActionBlocked}
          combatActionBlockedReason={combatActionBlockedReason}
          onRoomUpdated={onRoomUpdated}
          onRefresh={onRefresh}
          onError={setError}
        />
      );
    }

    if (tab === 'combat') {
      return (
        <CombatPanel
          creds={creds}
          me={me}
          isGm={isGm}
          room={room}
          roomV2={roomV2}
          scenes={scenes}
          activeSceneId={activeScene?.id ?? null}
          combatState={combatState}
          combatV2={overlay?.combat_v2 ?? null}
          rulesConfig={rulesConfig}
          conditions={conditions}
          customClocks={customClocks}
          allCharacters={allCharacters}
          participants={participants}
          prompts={prompts}
          tokens={tokens}
          templates={templates}
          onRoomUpdated={onRoomUpdated}
          onRoomV2Updated={handleRoomV2Updated}
          onRefresh={onRefresh}
          onError={setError}
        />
      );
    }

    if (tab === 'mystery') {
      return (
        <MysteryPanel
          creds={creds}
          me={me}
          isGm={isGm}
          room={room}
          roomV2={roomV2}
          activeSceneId={activeScene?.id ?? null}
          combatState={combatState}
          combatV2={overlay?.combat_v2 ?? null}
          rulesConfig={rulesConfig}
          allCharacters={allCharacters}
          participants={participants}
          tokens={tokens}
          onRoomV2Updated={handleRoomV2Updated}
          onSelectTokenId={(id) => {
            handleSelectId(id);
            setMobileTab('map');
          }}
          onRefresh={onRefresh}
          onError={setError}
        />
      );
    }

    if (tab === 'selection') return renderSelectionPanel();
    return renderSceneInfoPanel();
  }

  const cluesCount = roomV2?.clues_board?.length ?? 0;
  const mysteryTabLabel = room.mode === 'modo_a' ? 'Mistério' : 'Pistas';
  const pendingRollReqCount = prompts.filter(
    (p) => p.status === 'pending' && p.kind === 'interaction_request',
  ).length;
  const hasCombatQueue =
    combatState.phase === 'active' ||
    (combatState.phase === 'idle' && combatState.turn_order.length > 0);
  const showCombatTab =
    isGm || room.mode === 'modo_b' || combatState.phase !== 'idle' || hasCombatQueue;
  const activeCombatEntry = hasCombatQueue
    ? (combatState.turn_order[combatState.active_turn_index] ?? null)
    : null;
  const isMyCombatTurn =
    activeCombatEntry !== null &&
    activeCombatEntry.kind === 'player' &&
    activeCombatEntry.ref_id === me.id;

  const sidebarTabs: ReadonlyArray<{
    key: SidebarTab;
    label: string;
    badge?: number;
    accent?: 'purple' | 'red';
  }> = isGm
    ? [
        { key: 'gm', label: 'Mestre', badge: pendingGmCount },
        { key: 'feed', label: 'Dados' },
        {
          key: 'combat',
          label: 'Combate',
          badge: pendingRollReqCount,
          accent: room.mode === 'modo_b' ? 'red' : undefined,
        },
        {
          key: 'mystery',
          label: mysteryTabLabel,
          badge: room.mode === 'modo_a' ? undefined : cluesCount,
          accent: room.mode === 'modo_a' ? 'purple' : undefined,
        },
        { key: 'selection', label: 'Seleção' },
        { key: 'scene', label: 'Cena' },
      ]
    : [
        { key: 'feed', label: 'Dados' },
        ...(showCombatTab
          ? [
              {
                key: 'combat' as const,
                label: 'Combate',
                accent: room.mode === 'modo_b' ? ('red' as const) : undefined,
              },
            ]
          : []),
        {
          key: 'mystery',
          label: mysteryTabLabel,
          badge: cluesCount,
          accent: room.mode === 'modo_a' ? 'purple' : undefined,
        },
        { key: 'selection', label: 'Seleção' },
        { key: 'scene', label: 'Cena' },
      ];

  return (
    <div className="space-y-3.5">
      {/* Barra Global V2 */}
      <BoardTopBar
        creds={creds}
        isGm={isGm}
        room={room}
        roomV2={roomV2}
        customClocks={customClocks}
        onlineCount={onlineCount}
        totalParticipants={participants.length}
        muted={muted}
        onToggleMute={handleToggleMute}
        onOpenQuickRef={() => setQuickRefOpen(true)}
        onRoomUpdated={onRoomUpdated}
        onRoomV2Updated={handleRoomV2Updated}
        onRefresh={onRefresh}
        onError={setError}
      />

      {/* JoJo FX Overlay (Menacing, Cut-In, To Be Continued, Banner de Modo) */}
      <JoJoFxOverlay
        enabled={Boolean(room.settings.jojo_fx)}
        lastFx={lastFx}
        onClearFx={clearLastFx}
      />

      {/* Modais Prioritários (Reação / Pedido de Teste / Ação Secreta / Preparação Julgada / Sussurro) */}
      <PriorityModals
        creds={creds}
        me={me}
        myCharacter={myCharacter}
        myTokenId={myToken?.id ?? null}
        conditions={conditions}
        rulesConfig={rulesConfig}
        comboState={room.combo_state}
        prompts={prompts}
        secretPrompts={secretPrompts}
        onRefresh={onRefresh}
        onError={setError}
      />

      {/* Mini-banner de Vez Atual quando o Combate está ativo */}
      {hasCombatQueue && activeCombatEntry && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
            isMyCombatTurn
              ? 'border-amber-400 bg-amber-500/15 text-amber-100'
              : 'border-red-500/40 bg-red-500/10 text-red-100'
          }`}
        >
          <span className="inline-flex items-center gap-2 font-bold">
            <Swords className="h-3.5 w-3.5" />
            Rodada {combatState.round_number} • Vez de:{' '}
            <strong className="text-white">{activeCombatEntry.label}</strong>
            {isMyCombatTurn && (
              <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-zinc-950">
                SUA VEZ!
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              setSidebarTab('combat');
              setMobileTab('combat');
            }}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:border-amber-400"
          >
            Abrir Combate
          </button>
        </div>
      )}

      {/* Alerta de erro */}
      {error && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-300 hover:text-white"
            aria-label="Fechar erro"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Aviso de bloqueio fora do turno no Combate para Jogadores */}
      {!isGm && room.mode === 'modo_b' && combatActionBlocked && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/45 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-200">
          <Lock className="h-3.5 w-3.5 shrink-0 text-red-400" />
          <span>{combatActionBlockedReason}</span>
        </div>
      )}

      {/* HUD Pessoal do Jogador (ou Mestre-Jogador) */}
      <PlayerDockHud
        creds={creds}
        isGm={isGm}
        combatActionBlocked={combatActionBlocked}
        combatActionBlockedReason={combatActionBlockedReason}
        character={myCharacter}
        myToken={myToken}
        myTokenV2={myTokenV2}
        sceneWidthMeters={Number(activeScene?.width_meters) || 25}
        sceneAspectRatio={Number(activeScene?.aspect_ratio) || 1.778}
        standMoveArmed={standMoveArmed}
        rulesConfig={rulesConfig}
        conditions={conditions}
        narrativeTags={narrativeTags}
        secretPreparations={secretPreps}
        onToggleStandMoveArm={() => {
          setMoveArmed(false);
          setStandMoveArmed((v) => !v);
          setMobileTab('map');
        }}
        onUseSecretPrep={(prepId) => {
          setPreselectedPrepId(prepId);
          setComposerTab('action');
          setMobileTab('map');
        }}
        onOpenSecretComposer={() => {
          setComposerTab('secret');
          setMobileTab('map');
        }}
        onRefresh={onRefresh}
        onError={setError}
      />

      {/* Abas Mobile (< lg) */}
      <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-800 bg-zinc-900/70 p-1 lg:hidden">
        {(
          [
            ['map', 'Mapa', MapIcon, 0],
            ...(isGm ? ([['gm', 'Mestre', Crown, pendingGmCount]] as const) : []),
            ['feed', 'Dados', Dices, 0],
            ...(showCombatTab
              ? ([['combat', 'Combate', Swords, isGm ? pendingRollReqCount : 0]] as const)
              : []),
            ['mystery', mysteryTabLabel, Search, cluesCount],
            ['selection', 'Seleção', Layers, 0],
            ['scene', 'Cena', Compass, 0],
          ] as const
        ).map(([key, label, Icon, badge]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileTab(key)}
            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
              mobileTab === key
                ? 'bg-amber-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
            {badge > 0 && (
              <span className="rounded-full bg-red-500 px-1.5 font-mono text-[9px] text-white">
                {badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Palco Vivo + Sidebar */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Coluna Esquerda: Mapa + ActionComposer */}
        <div className={mobileTab === 'map' ? 'space-y-3' : 'hidden space-y-3 lg:block'}>
          {activeScene ? (
            <MapCanvas
              creds={creds}
              isGm={isGm}
              roomMode={room.mode}
              roomV2={roomV2}
              mysteryUsedMeters={Number(mysteryMoveUsedBy[me.id] ?? 0)}
              scenes={scenes}
              scene={activeScene}
              tokens={tokens}
              tokenV2Map={tokenV2Map}
              extraMarkersV2={extraMarkersV2}
              myCharacter={myCharacter}
              allCharacters={allCharacters}
              participants={participants}
              rulesConfig={rulesConfig}
              selectedId={selectedId}
              moveArmed={moveArmed}
              standMoveArmed={standMoveArmed}
              pings={pings}
              strokes={strokes}
              cameraFocus={cameraFocus}
              getVisibleLabel={getVisibleLabel}
              getVisibleStandLabel={getVisibleStandLabel}
              getStandArtUrl={getStandArtUrl}
              canShowPortrait={canShowPortrait}
              canShowStandArt={canShowStandArt}
              canInspectToken={canInspectToken}
              canMoveSelected={canMoveSelected}
              combatActionBlocked={combatActionBlocked}
              combatActionBlockedReason={combatActionBlockedReason}
              onSelectId={handleSelectId}
              onSetMoveArmed={setMoveArmed}
              onSetStandMoveArmed={setStandMoveArmed}
              onInspectToken={(tok) => {
                setVisibilityError(null);
                setInspectAsPlayer(false);
                setInspectingCharId(null);
                setInspectingFocus('combined');
                setInspectingTokenId(tok.id);
              }}
              onSendPing={sendPing}
              onSendStroke={sendStroke}
              onClearStrokes={clearStrokes}
              onSendCameraFocus={sendCameraFocus}
              onClearCameraFocus={clearCameraFocus}
              onOpenStudio={onOpenStudio}
              onRefresh={onRefresh}
              onError={setError}
            />
          ) : (
            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/75 p-8 text-center">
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
          )}

          {/* Compositor de Ação (Pública / Preparação Secreta / Ação Secreta Privada) */}
          <ActionComposer
            creds={creds}
            isGm={isGm}
            roomMode={room.mode}
            freeRollEnabled={room.settings.free_roll_enabled}
            comboState={room.combo_state}
            rulesConfig={rulesConfig}
            character={myCharacter}
            myToken={myToken}
            tokens={tokens}
            selectedTokenId={selectedToken?.id ?? null}
            activeSecretPreps={myActiveSecretPreps}
            actionBlocked={combatActionBlocked}
            actionBlockedReason={combatActionBlockedReason}
            initialTab={composerTab}
            preselectedPrepId={preselectedPrepId}
            onClearPreselectedPrep={() => setPreselectedPrepId(null)}
            onRefresh={onRefresh}
            onError={setError}
          />
        </div>

        {/* Coluna Direita: Gaveta Mestre / Dados & Feed / Seleção & Tags / Cena & 5 Peças */}
        <aside className={mobileTab === 'map' ? 'hidden space-y-3 lg:block' : 'space-y-3'}>
          <div className="hidden flex-wrap gap-1 rounded-xl border border-zinc-800 bg-zinc-900/70 p-1 lg:flex">
            {sidebarTabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSidebarTab(t.key)}
                className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                  sidebarTab === t.key
                    ? t.accent === 'red'
                      ? 'bg-red-500/25 text-red-200'
                      : t.accent === 'purple'
                        ? 'bg-purple-500/25 text-purple-200'
                        : 'bg-zinc-800 text-amber-300'
                    : t.accent === 'red'
                      ? 'text-red-300/80 hover:text-red-200'
                      : t.accent === 'purple'
                        ? 'text-purple-300/80 hover:text-purple-200'
                        : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t.label}
                {t.badge != null && t.badge > 0 && (
                  <span className="rounded-full bg-red-500 px-1.5 font-mono text-[9px] text-white">
                    {t.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="lg:hidden">
            {mobileTab !== 'map' && renderSidebarContent(mobileTab)}
          </div>

          <div className="hidden lg:block">{renderSidebarContent(sidebarTab)}</div>
        </aside>
      </div>

      {/* Modal de Inspeção de Card + Controles de Visibilidade (Mestre) */}
      <InspectCardModal
        target={inspectTarget}
        onClose={() => {
          setInspectingTokenId(null);
          setInspectingCharId(null);
          setInspectingFocus('combined');
          setInspectAsPlayer(false);
          setVisibilityError(null);
        }}
        footerSlot={
          isGm && (inspectingToken || inspectingDirectChar) ? (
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
                  onChange={(patch) => void handleSetCharacterVisibility(inspectingLinkedChar, patch)}
                />
              ) : inspectingToken ? (
                <VisibilityControls
                  mode="token"
                  value={inspectingToken.visibility_config}
                  saving={savingVisibility}
                  onChange={(patch) => void handleSetTokenVisibility(inspectingToken, patch)}
                />
              ) : null}
            </div>
          ) : undefined
        }
      />

      {/* Cola Rápida v1.1 */}
      <QuickRefModal
        open={quickRefOpen}
        rulesConfig={rulesConfig}
        onClose={() => setQuickRefOpen(false)}
      />
    </div>
  );
}
