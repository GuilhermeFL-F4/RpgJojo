import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  ActionIntent,
  AuthSession,
  BoardV2CombatState,
  BoardV2Overlay,
  BoardV2RoomState,
  Character,
  CharacterCoreData,
  CharacterOptionalData,
  CombatState,
  ComboState,
  Condition,
  CustomClock,
  EntityTemplate,
  InitiativeStat,
  KakugoMode,
  LockStatus,
  NarrativeTag,
  PocketItem,
  Prompt,
  PromptStatus,
  ReactionPromptPayload,
  RollLog,
  Room,
  RoomFxPayload,
  RoomMode,
  RoomRulesConfig,
  RoomSettings,
  RoomSnapshot,
  RulePreset,
  Scene,
  SceneToken,
  SceneTokenV2,
  SecretPreparation,
  TestRequestPayload,
  WhisperCluePayload,
  WoundSeverity,
  WoundsState,
  CharacterVisibility,
  TokenVisibility,
} from '../types';
import { translateRpcError } from './rules';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

export class RpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}

async function callRpc<T>(fnName: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) {
    throw new RpcError(
      'SUPABASE_NOT_CONFIGURED',
      'Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no arquivo .env.local e reinicie o npm run dev.',
    );
  }

  const { data, error } = await supabase.rpc(fnName, args);

  if (error) {
    const raw = error.message || 'UNKNOWN_RPC_ERROR';
    throw new RpcError(raw, translateRpcError(raw));
  }

  return data as T;
}

export interface CharacterPatch {
  core_data?: Partial<CharacterCoreData>;
  optional_data?: Partial<CharacterOptionalData>;
  wounds?: WoundsState;
  kakugo?: number;
  pocket_items?: PocketItem[];
  campaign_notes?: string;
  lock_status?: LockStatus;
}

export interface RoomStatePatch {
  name?: string;
  mode?: RoomMode;
  global_vars?: string[];
  tension_max?: number;
  tension_current?: number;
  combo_state?: ComboState;
  settings?: Partial<RoomSettings>;
  rules_config?: Partial<RoomRulesConfig>;
}

export type ManualFxType =
  | 'cut_in'
  | 'to_be_continued'
  | 'menacing_on'
  | 'menacing_off'
  | 'mode_banner';

export type GmPromptKind = 'test_request' | 'reaction_prompt' | 'whisper_clue';

export type CombatOverrideAction =
  | 'set_turn_order'
  | 'set_active_index'
  | 'reset_turn_actions'
  | 'mark_mystery_acted'
  | 'end_combat';

export interface SecretRollReceipt {
  id: string;
  is_secret: true;
  tier: 'secret';
  status: 'sent_to_gm';
}

export type SubmitRollResult = RollLog | SecretRollReceipt;

export type SpendKakugoResult =
  | { mode: 'upgrade_roll'; kakugo_left: number; roll: RollLog }
  | { mode: 'sacrifice_action' | 'last_breath'; kakugo_left: number; wounds: WoundsState };

export type SessionCreds = Pick<AuthSession, 'room_code' | 'session_token'>;

export type {
  BoardV2CombatState,
  BoardV2Overlay,
  BoardV2RoomState,
  SceneTokenV2,
};

export interface RoomModeCleanupOptions {
  clear_turn_order?: boolean;
  clear_light_wounds?: boolean;
  clear_scene_conditions?: boolean;
  clear_non_persistent_tags?: boolean;
}

export interface SecretActionRollResult {
  id?: string;
  is_secret?: boolean;
  visibility_scope?: string;
  tier?: string;
  status?: string;
  roll?: RollLog;
  secret_preparation?: SecretPreparation;
  marker_token_id?: string | null;
}

export interface RollAdjudicationActions {
  note?: string;
  complication_picked?: string | null;
  wound_severity?: WoundSeverity;
  target_type?: 'character' | 'token';
  target_id?: string;
  narrative_tag?: Record<string, unknown>;
  tension_delta?: number;
  refund_kakugo_participant_id?: string;
}

export const api = {
  // ---------------------------------------------------------------------------
  // BLOCO B — Salas, acesso por Nick, PIN e reconexão
  // ---------------------------------------------------------------------------
  createRoom(params: {
    code: string;
    name: string;
    gmNick: string;
    gmPin: string;
    presetKey?: string;
  }): Promise<AuthSession> {
    return callRpc<AuthSession>('create_room', {
      p_code: params.code,
      p_name: params.name,
      p_gm_nick: params.gmNick,
      p_gm_pin: params.gmPin,
      p_preset_key: params.presetKey ?? 'padrao_v1_1',
    });
  },

  joinOrReconnectRoom(params: {
    code: string;
    nick?: string | null;
    sessionToken?: string | null;
    pin?: string | null;
    asGm?: boolean;
    color?: string;
  }): Promise<AuthSession> {
    return callRpc<AuthSession>('join_or_reconnect_room', {
      p_code: params.code,
      p_nick: params.nick ?? null,
      p_session_token: params.sessionToken ?? null,
      p_pin: params.pin ?? null,
      p_as_gm: params.asGm ?? false,
      p_color: params.color ?? '#7c3aed',
    });
  },

  gmResetPlayerAccess(
    creds: SessionCreds,
    targetParticipantId: string,
    newPin?: string | null,
  ): Promise<{ participant_id: string; nick: string; recovery_token: string }> {
    return callRpc('gm_reset_player_access', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_participant_id: targetParticipantId,
      p_new_pin: newPin ?? null,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO C — Snapshot filtrado por papel
  // ---------------------------------------------------------------------------
  getRoomSnapshot(creds: SessionCreds): Promise<RoomSnapshot> {
    return callRpc<RoomSnapshot>('get_room_snapshot', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO D — Fichas e trava de edição
  // ---------------------------------------------------------------------------
  saveCharacter(
    creds: SessionCreds,
    targetParticipantId: string,
    patch: CharacterPatch,
    finalizeLock = false,
  ): Promise<Character> {
    return callRpc<Character>('save_character', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_participant_id: targetParticipantId,
      p_patch: patch,
      p_finalize_lock: finalizeLock,
    });
  },

  gmSetCharacterLock(
    creds: SessionCreds,
    characterId: string,
    lockStatus: LockStatus,
  ): Promise<Character> {
    return callRpc<Character>('gm_set_character_lock', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_character_id: characterId,
      p_lock_status: lockStatus,
    });
  },

  gmSetCharacterVisibility(
    creds: SessionCreds,
    characterId: string,
    visibility: Partial<CharacterVisibility>,
  ): Promise<Character> {
    return callRpc<Character>('gm_set_character_visibility', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_character_id: characterId,
      p_visibility: visibility,
    });
  },

  gmAdjustKakugo(
    creds: SessionCreds,
    characterId: string,
    delta: number,
    reason = '',
  ): Promise<Character> {
    return callRpc<Character>('gm_adjust_kakugo', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_character_id: characterId,
      p_delta: delta,
      p_reason: reason,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO E — Estado global da sala, regras/presets, relógios extras e FX
  // ---------------------------------------------------------------------------
  gmUpdateRoomState(creds: SessionCreds, patch: RoomStatePatch): Promise<Room> {
    return callRpc<Room>('gm_update_room_state', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_patch: patch,
    });
  },

  gmUpdateRulesConfig(
    creds: SessionCreds,
    patch: Partial<RoomRulesConfig>,
  ): Promise<RoomRulesConfig> {
    return callRpc<RoomRulesConfig>('gm_update_rules_config', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_patch: patch,
    });
  },

  gmApplyRulePreset(
    creds: SessionCreds,
    presetRef: string,
  ): Promise<Room> {
    return callRpc<Room>('gm_apply_rule_preset', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_preset_ref: presetRef,
    });
  },

  gmSaveRulePreset(
    creds: SessionCreds,
    preset: {
      id?: string;
      name: string;
      description?: string;
      rules_config?: Partial<RoomRulesConfig>;
    },
  ): Promise<RulePreset> {
    return callRpc<RulePreset>('gm_save_rule_preset', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_preset: preset,
    });
  },

  gmDeleteRulePreset(
    creds: SessionCreds,
    presetId: string,
  ): Promise<{ deleted: string }> {
    return callRpc('gm_delete_rule_preset', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_preset_id: presetId,
    });
  },

  gmUpsertClock(
    creds: SessionCreds,
    clock: Partial<CustomClock> & Record<string, unknown>,
  ): Promise<CustomClock> {
    return callRpc<CustomClock>('gm_upsert_clock', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_clock: clock,
    });
  },

  gmDeleteClock(creds: SessionCreds, clockId: string): Promise<{ deleted: string }> {
    return callRpc('gm_delete_clock', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_clock_id: clockId,
    });
  },

  gmTriggerFx(
    creds: SessionCreds,
    fxType: ManualFxType,
    payload: Record<string, unknown> = {},
  ): Promise<RoomFxPayload> {
    return callRpc<RoomFxPayload>('gm_trigger_fx', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_fx_type: fxType,
      p_payload: payload,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO F — Dados d6, Kakugo atômico, Combo e Prompts/AoE/Sussurros
  // ---------------------------------------------------------------------------
  submitRoll(
    creds: SessionCreds,
    params: {
      label: string;
      statUsed: string | null;
      baseDice: number;
      modifier?: number;
      promptId?: string | null;
      useCombo?: boolean;
      isSecret?: boolean;
      context?: Record<string, unknown>;
    },
  ): Promise<SubmitRollResult> {
    return callRpc<SubmitRollResult>('submit_roll', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_label: params.label,
      p_stat_used: params.statUsed,
      p_base_dice: params.baseDice,
      p_modifier: params.modifier ?? 0,
      p_prompt_id: params.promptId ?? null,
      p_use_combo: params.useCombo ?? false,
      p_is_secret: params.isSecret ?? false,
      p_context: params.context ?? {},
    });
  },

  spendKakugo(
    creds: SessionCreds,
    mode: KakugoMode,
    rollId?: string | null,
  ): Promise<SpendKakugoResult> {
    return callRpc<SpendKakugoResult>('spend_kakugo', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_mode: mode,
      p_roll_id: rollId ?? null,
    });
  },

  gmCreatePrompt(
    creds: SessionCreds,
    params: {
      targetParticipantId: string;
      kind: GmPromptKind;
      payload: TestRequestPayload | ReactionPromptPayload | WhisperCluePayload | Record<string, unknown>;
    },
  ): Promise<Prompt> {
    return callRpc<Prompt>('gm_create_prompt', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_participant_id: params.targetParticipantId,
      p_kind: params.kind,
      p_payload: params.payload,
    });
  },

  gmCreateAoeReaction(
    creds: SessionCreds,
    targetParticipantIds: string[],
    payload: ReactionPromptPayload | Record<string, unknown>,
  ): Promise<{ created_prompt_ids: string[] }> {
    return callRpc('gm_create_aoe_reaction', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_participant_ids: targetParticipantIds,
      p_payload: payload,
    });
  },

  playerRequestInteraction(
    creds: SessionCreds,
    tokenId: string,
    message: string,
  ): Promise<Prompt> {
    return callRpc<Prompt>('player_request_interaction', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token_id: tokenId,
      p_message: message,
    });
  },

  shareWhisperClue(creds: SessionCreds, promptId: string): Promise<Prompt> {
    return callRpc<Prompt>('share_whisper_clue', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_prompt_id: promptId,
    });
  },

  gmResolvePrompt(
    creds: SessionCreds,
    promptId: string,
    status: Exclude<PromptStatus, 'pending'> = 'resolved',
  ): Promise<Prompt> {
    return callRpc<Prompt>('gm_resolve_prompt', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_prompt_id: promptId,
      p_status: status,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO G — Estúdio (Templates e Cenários), Tokens, Itens e Undo
  // ---------------------------------------------------------------------------
  gmUpsertTemplate(
    creds: SessionCreds,
    template: Partial<EntityTemplate> & Record<string, unknown>,
  ): Promise<EntityTemplate> {
    return callRpc<EntityTemplate>('gm_upsert_template', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_template: template,
    });
  },

  gmDeleteTemplate(creds: SessionCreds, templateId: string): Promise<{ deleted: string }> {
    return callRpc('gm_delete_template', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_template_id: templateId,
    });
  },

  gmUpsertScene(
    creds: SessionCreds,
    scene: Partial<Scene> & Record<string, unknown>,
  ): Promise<Scene> {
    return callRpc<Scene>('gm_upsert_scene', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_scene: scene,
    });
  },

  gmDeleteScene(creds: SessionCreds, sceneId: string): Promise<{ deleted: string }> {
    return callRpc('gm_delete_scene', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_scene_id: sceneId,
    });
  },

  gmSwitchScene(
    creds: SessionCreds,
    params: {
      newSceneId: string;
      migrateTokenIds?: string[];
      placePlayersAtSpawns?: boolean;
    },
  ): Promise<{ active_scene_id: string }> {
    return callRpc('gm_switch_scene', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_new_scene_id: params.newSceneId,
      p_migrate_token_ids: params.migrateTokenIds ?? [],
      p_place_players_at_spawns: params.placePlayersAtSpawns ?? true,
    });
  },

  gmSpawnToken(
    creds: SessionCreds,
    token: Partial<SceneToken> & Record<string, unknown>,
  ): Promise<SceneToken> {
    return callRpc<SceneToken>('gm_spawn_token', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token: token,
    });
  },

  moveToken(
    creds: SessionCreds,
    params: {
      tokenId: string;
      xPct: number;
      yPct: number;
      zonesMoved?: number;
    },
  ): Promise<{ id: string; x_pct: number; y_pct: number }> {
    return callRpc('move_token', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token_id: params.tokenId,
      p_x_pct: params.xPct,
      p_y_pct: params.yPct,
      p_zones_moved: params.zonesMoved ?? 1,
    });
  },

  gmUpdateToken(
    creds: SessionCreds,
    tokenId: string,
    patch: Partial<SceneToken> & Record<string, unknown>,
  ): Promise<SceneToken> {
    return callRpc<SceneToken>('gm_update_token', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token_id: tokenId,
      p_patch: patch,
    });
  },

  gmSetTokenVisibility(
    creds: SessionCreds,
    tokenId: string,
    visibility: Partial<TokenVisibility>,
  ): Promise<SceneToken> {
    return callRpc<SceneToken>('gm_set_token_visibility', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token_id: tokenId,
      p_visibility: visibility,
    });
  },

  gmDeleteToken(creds: SessionCreds, tokenId: string): Promise<{ deleted: string }> {
    return callRpc('gm_delete_token', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token_id: tokenId,
    });
  },

  pickupOrDropItem(
    creds: SessionCreds,
    params: {
      action: 'pickup' | 'drop';
      tokenId?: string | null;
      itemIndex?: number | null;
      dropX?: number;
      dropY?: number;
    },
  ): Promise<{ picked: PocketItem } | SceneToken> {
    return callRpc('pickup_or_drop_item', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_action: params.action,
      p_token_id: params.tokenId ?? null,
      p_item_index: params.itemIndex ?? null,
      p_drop_x: params.dropX ?? 50,
      p_drop_y: params.dropY ?? 50,
    });
  },

  gmUndoLast(creds: SessionCreds, snapshotId?: string | null): Promise<{ undone: string }> {
    return callRpc('gm_undo_last', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_snapshot_id: snapshotId ?? null,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO H — Combate (Modo B), Condições e Dano com Escalada
  // ---------------------------------------------------------------------------
  combatStartInitiative(
    creds: SessionCreds,
    rollerParticipantId?: string | null,
  ): Promise<CombatState> {
    return callRpc<CombatState>('combat_start_initiative', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_roller_participant_id: rollerParticipantId ?? null,
    });
  },

  combatRollInitiative(
    creds: SessionCreds,
    params: {
      stat: InitiativeStat;
      enemyTokenIds?: string[] | null;
      enemyVelRank?: string | null;
      bonusMod?: number;
    },
  ): Promise<{ roll: RollLog; combat_state: CombatState }> {
    return callRpc('combat_roll_initiative', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_stat: params.stat,
      p_enemy_token_ids: params.enemyTokenIds ?? null,
      p_enemy_vel_rank: params.enemyVelRank ?? null,
      p_bonus_mod: params.bonusMod ?? 0,
    });
  },

  combatClaimOpenSlot(creds: SessionCreds, slotId: string): Promise<CombatState> {
    return callRpc<CombatState>('combat_claim_open_slot', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_slot_id: slotId,
    });
  },

  combatAdvanceTurn(creds: SessionCreds): Promise<CombatState> {
    return callRpc<CombatState>('combat_advance_turn', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
    });
  },

  gmOverrideCombat(
    creds: SessionCreds,
    action: CombatOverrideAction,
    payload: Record<string, unknown> = {},
  ): Promise<CombatState> {
    return callRpc<CombatState>('gm_override_combat', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_action: action,
      p_payload: payload,
    });
  },

  gmUpsertCondition(
    creds: SessionCreds,
    condition: Partial<Condition> & Record<string, unknown>,
  ): Promise<Condition> {
    return callRpc<Condition>('gm_upsert_condition', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_condition: condition,
    });
  },

  gmDeleteCondition(creds: SessionCreds, conditionId: string): Promise<{ deleted: string }> {
    return callRpc('gm_delete_condition', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_condition_id: conditionId,
    });
  },

  gmApplyWound(
    creds: SessionCreds,
    params: {
      targetType: 'character' | 'token';
      targetId: string;
      severity: WoundSeverity;
      strictOut?: boolean | null;
    },
  ): Promise<WoundsState> {
    return callRpc<WoundsState>('gm_apply_wound', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_type: params.targetType,
      p_target_id: params.targetId,
      p_severity: params.severity,
      p_strict_out: params.strictOut ?? null,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO I — Backup JSON seguro
  // ---------------------------------------------------------------------------
  exportRoomBackup(creds: SessionCreds): Promise<Record<string, unknown>> {
    return callRpc<Record<string, unknown>>('export_room_backup', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
    });
  },

  // ---------------------------------------------------------------------------
  // BLOCO V2 — Overlay, movimento validado, segredos e tags (004_board_v2)
  // ---------------------------------------------------------------------------
  getBoardV2Overlay(creds: SessionCreds): Promise<BoardV2Overlay> {
    return callRpc<BoardV2Overlay>('get_board_v2_overlay', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
    });
  },

  moveTokenV2(
    creds: SessionCreds,
    params: {
      tokenId: string;
      xPct: number;
      yPct: number;
      zonesMoved?: number;
    },
  ): Promise<{ id: string; x_pct: number; y_pct: number; mystery_move_used: number }> {
    return callRpc('move_token_v2', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_token_id: params.tokenId,
      p_x_pct: params.xPct,
      p_y_pct: params.yPct,
      p_zones_moved: params.zonesMoved ?? 1,
      p_meters_moved: null,
    });
  },

  gmAdjudgeSecretUse(
    creds: SessionCreds,
    params: {
      promptId: string;
      verdict: 'makes_sense' | 'narrative_only' | 'no_sense';
      bonusDice?: number;
      consumePrep?: boolean;
      revealPublicly?: boolean;
      gmNote?: string;
    },
  ): Promise<Prompt> {
    return callRpc<Prompt>('gm_adjudge_secret_use', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_prompt_id: params.promptId,
      p_verdict: params.verdict,
      p_bonus_dice: params.bonusDice ?? 1,
      p_consume_prep: params.consumePrep ?? true,
      p_reveal_publicly: params.revealPublicly ?? false,
      p_gm_note: params.gmNote ?? '',
    });
  },

  gmUpsertSecretMarker(
    creds: SessionCreds,
    marker: Record<string, unknown>,
  ): Promise<SceneTokenV2> {
    return callRpc<SceneTokenV2>('gm_upsert_secret_marker', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_marker: marker,
    });
  },

  gmUpsertNarrativeTag(
    creds: SessionCreds,
    tag: Partial<NarrativeTag> & Record<string, unknown>,
  ): Promise<NarrativeTag> {
    return callRpc<NarrativeTag>('gm_upsert_narrative_tag', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_tag: tag,
    });
  },

  gmDeleteNarrativeTag(
    creds: SessionCreds,
    tagId: string,
  ): Promise<{ deleted: string }> {
    return callRpc<{ deleted: string }>('gm_delete_narrative_tag', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_tag_id: tagId,
    });
  },

  gmUpdateRoomV2(
    creds: SessionCreds,
    patch: Partial<BoardV2RoomState> & { settings?: Partial<RoomSettings> },
  ): Promise<BoardV2RoomState> {
    return callRpc<BoardV2RoomState>('gm_update_room_v2', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_patch: patch,
    });
  },

  gmEditPlayerQuick(
    creds: SessionCreds,
    targetParticipantId: string,
    patch: Record<string, unknown>,
  ): Promise<Character> {
    return callRpc<Character>('gm_edit_player_quick', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_participant_id: targetParticipantId,
      p_patch: patch,
    });
  },

  pollPrivateSync(creds: SessionCreds): Promise<{ private_seq: number }> {
    return callRpc<{ private_seq: number }>('poll_private_sync', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
    });
  },

  gmSetRoomModeV2(
    creds: SessionCreds,
    nextMode: RoomMode,
    cleanup: RoomModeCleanupOptions = {},
  ): Promise<{ mode: RoomMode }> {
    return callRpc<{ mode: RoomMode }>('gm_set_room_mode_v2', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_next_mode: nextMode,
      p_cleanup: cleanup,
    });
  },

  gmResetMysteryBeat(
    creds: SessionCreds,
    clearActed = true,
  ): Promise<{ ok: boolean }> {
    return callRpc<{ ok: boolean }>('gm_reset_mystery_beat', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_clear_acted: clearActed,
    });
  },

  gmGrantItemToPlayer(
    creds: SessionCreds,
    targetParticipantId: string,
    item: PocketItem,
    silent = false,
  ): Promise<{ granted: PocketItem; silent: boolean }> {
    return callRpc<{ granted: PocketItem; silent: boolean }>('gm_grant_item_to_player', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_target_participant_id: targetParticipantId,
      p_item: item,
      p_silent: silent,
    });
  },

  gmAdjudicateRoll(
    creds: SessionCreds,
    rollId: string,
    actions: RollAdjudicationActions,
  ): Promise<RollLog> {
    return callRpc<RollLog>('gm_adjudicate_roll', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_roll_id: rollId,
      p_actions: actions,
    });
  },

  playerMoveOwnStand(
    creds: SessionCreds,
    params: {
      summoned: boolean;
      projected: boolean;
      standXPct?: number | null;
      standYPct?: number | null;
    },
  ): Promise<{
    id: string;
    stand_summoned: boolean;
    stand_projected: boolean;
    stand_x_pct: number | null;
    stand_y_pct: number | null;
  }> {
    return callRpc('player_move_own_stand', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_summoned: params.summoned,
      p_projected: params.projected,
      p_stand_x_pct: params.standXPct ?? null,
      p_stand_y_pct: params.standYPct ?? null,
    });
  },

  playerSubmitSecretAction(
    creds: SessionCreds,
    params: {
      title: string;
      description?: string;
      createMarker?: boolean;
      xPct?: number | null;
      yPct?: number | null;
      statHint?: string | null;
    },
  ): Promise<Prompt> {
    return callRpc<Prompt>('player_submit_secret_action', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_title: params.title,
      p_description: params.description ?? '',
      p_create_marker: params.createMarker ?? false,
      p_x_pct: params.xPct ?? null,
      p_y_pct: params.yPct ?? null,
      p_stat_hint: params.statHint ?? null,
    });
  },

  gmResolveSecretAction(
    creds: SessionCreds,
    params: {
      promptId: string;
      decision: 'deny' | 'accept_direct' | 'require_roll';
      options?: Record<string, unknown>;
    },
  ): Promise<{
    prompt: Prompt;
    secret_preparation?: SecretPreparation | null;
    marker_token_id?: string | null;
  }> {
    return callRpc('gm_resolve_secret_action', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_prompt_id: params.promptId,
      p_decision: params.decision,
      p_options: params.options ?? {},
    });
  },

  playerRollSecretAction(
    creds: SessionCreds,
    promptId: string,
  ): Promise<SecretActionRollResult> {
    return callRpc<SecretActionRollResult>('player_roll_secret_action', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_prompt_id: promptId,
    });
  },

  playerProposeSecretUse(
    creds: SessionCreds,
    params: {
      secretPrepId: string;
      actionIntent: Exclude<ActionIntent, 'secret' | 'reaction'>;
      actionDescription: string;
      connectionExplanation: string;
      statUsed?: string | null;
      baseDice?: number;
      modifier?: number;
      useCombo?: boolean;
    },
  ): Promise<Prompt> {
    return callRpc<Prompt>('player_propose_secret_use', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_secret_prep_id: params.secretPrepId,
      p_action_intent: params.actionIntent,
      p_action_description: params.actionDescription,
      p_connection_explanation: params.connectionExplanation,
      p_stat_used: params.statUsed ?? null,
      p_base_dice: params.baseDice ?? 2,
      p_modifier: params.modifier ?? 0,
      p_use_combo: params.useCombo ?? false,
    });
  },

  playerRollAdjudgedSecretUse(
    creds: SessionCreds,
    promptId: string,
  ): Promise<RollLog> {
    return callRpc<RollLog>('player_roll_adjudged_secret_use', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_prompt_id: promptId,
    });
  },

  playerExecuteTurnAction(
    creds: SessionCreds,
    params: {
      actionIntent: Exclude<ActionIntent, 'secret' | 'reaction'>;
      actionDescription: string;
      statUsed?: string | null;
      baseDice?: number;
      modifier?: number;
      useCombo?: boolean;
    },
  ): Promise<RollLog> {
    return callRpc<RollLog>('player_execute_turn_action', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_action_intent: params.actionIntent,
      p_action_description: params.actionDescription,
      p_stat_used: params.statUsed ?? null,
      p_base_dice: params.baseDice ?? 2,
      p_modifier: params.modifier ?? 0,
      p_use_combo: params.useCombo ?? false,
    });
  },

  playerSpendKakugoV2(
    creds: SessionCreds,
    params: {
      mode: KakugoMode;
      reason: string;
      rollId?: string | null;
    },
  ): Promise<SpendKakugoResult> {
    return callRpc<SpendKakugoResult>('player_spend_kakugo_v2', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_mode: params.mode,
      p_reason: params.reason,
      p_roll_id: params.rollId ?? null,
    });
  },

  gmClearHistory(
    creds: SessionCreds,
    scope: 'rolls' | 'clues' | 'resolved_prompts' | 'audit' | 'all' = 'rolls',
    opts?: { rollId?: string | null; promptId?: string | null },
  ): Promise<{
    deleted_rolls: number;
    deleted_prompts: number;
    deleted_audit: number;
  }> {
    return callRpc('gm_clear_history', {
      p_room_code: creds.room_code,
      p_session_token: creds.session_token,
      p_scope: scope,
      p_roll_id: opts?.rollId ?? null,
      p_prompt_id: opts?.promptId ?? null,
    });
  },
};