import type {
  ActionIntent,
  AuditKind,
  CharacterCoreData,
  CharacterOptionalData,
  ClueKind,
  CombatPhase,
  DurationType,
  EntityType,
  HealthLabel,
  InitiativeStat,
  LockStatus,
  NarrativeTagTargetKind,
  ParticipantRole,
  PocketItem,
  PromptKind,
  PromptStatus,
  RevealLayer,
  RollLogTier,
  RollTier,
  RollVisibilityScope,
  RoomMode,
  SceneOverlayKey,
  SecretPrepStatus,
  StandStats,
  TemplateKind,
  TurnSlotKind,
  VisibilityScope,
  WoundSeverity,
  WoundsSchema,
  WoundsState,
  ZoneKey,
  ReactionType,
  RankValue,
  BaseDamageTable,
  HumanStats,
} from './rules';

export type InitiativeMode = 'standard' | 'always_interleaved';
export type CombatTurnLockMode = 'enforce' | 'unlocked' | 'locked_all';
export type PlayerCombatOverride = 'allow' | 'block';

export interface ComboState {
  active: boolean;
  tier: RollTier | null;
  from_name: string | null;
  bonus_dice: number;
  bonus_damage_step: number;
}

export interface RoomSettings {
  free_roll_enabled: boolean;
  jojo_fx: boolean;
  show_ally_health: boolean;
  freeze_roleplay_move: boolean;
  players_edit_cosmetics: boolean;
  mystery_secret_costs_action?: boolean;
  combat_turn_lock?: CombatTurnLockMode;
  combat_override_by_pid?: Record<string, PlayerCombatOverride>;
}

export interface CharacterVisibility {
  inspectable: boolean;
  show_char_name: boolean;
  show_portrait: boolean;
  show_stand_name: boolean;
  show_stand_art: boolean;
  show_health: boolean;
  show_detailed_wounds: boolean;
  show_human_stats: boolean;
  show_stand_stats: boolean;
  show_ability: boolean;
  show_bio: boolean;
}

export interface TokenVisibility {
  inspectable: boolean;
  show_name: boolean;
  show_portrait: boolean;
  show_stand_name: boolean;
  show_stand_art: boolean;
  show_health: boolean;
  show_detailed_wounds: boolean;
  show_stats: boolean;
  show_ability: boolean;
}

export interface RoomRulesConfig {
  human_stats_min: number;
  human_stats_max: number;
  human_stats_sum: number;
  max_dice: number;
  min_lowest_dice: number;
  fail_max: number;
  partial_max: number;
  crit_sixes_required: number;
  combo_bonus_dice: number;
  combo_damage_step_partial: number;
  combo_damage_step_clean: number;
  kakugo_max: number;
  initial_kakugo_max: number;
  kakugo_upgrade_enabled: boolean;
  kakugo_sacrifice_enabled: boolean;
  kakugo_last_breath_enabled: boolean;
  strict_out: boolean;
  default_wounds_schema: WoundsSchema;
  initiative_mode: InitiativeMode;
  initiative_diff_1_pen: number;
  initiative_diff_2_pen: number;
  initiative_adv_2_bonus: number;
  default_char_visibility: CharacterVisibility;
  default_token_visibility: TokenVisibility;
}

export interface RulePreset {
  id: string;
  preset_key: string | null;
  name: string;
  description: string;
  rules_config: RoomRulesConfig;
  is_system: boolean;
  source_room_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Room {
  id: string;
  code: string;
  name: string;
  mode: RoomMode;
  active_scene_id: string | null;
  global_vars: string[];
  tension_current: number;
  tension_max: number;
  combo_state: ComboState;
  settings: RoomSettings;
  rules_config: RoomRulesConfig;
  created_at: string;
  updated_at: string;
}

export interface ParticipantPublic {
  id: string;
  nick: string;
  role: ParticipantRole;
  color: string;
  avatar_url: string | null;
  has_pin: boolean;
  last_seen_at: string;
}

export interface ParticipantMe {
  id: string;
  room_id: string;
  nick: string;
  role: ParticipantRole;
  color: string;
  avatar_url: string | null;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

export interface Character {
  id: string;
  room_id: string;
  participant_id: string;
  lock_status: LockStatus;
  core_data: CharacterCoreData;
  optional_data: CharacterOptionalData;
  wounds: WoundsState;
  kakugo: number;
  pocket_items: PocketItem[];
  campaign_notes: string;
  visibility_config?: CharacterVisibility;
  created_at: string;
  updated_at: string;
}

export interface AllySummary {
  participant_id: string;
  character_id: string;
  nick: string;
  color: string;
  inspectable?: boolean;
  visibility?: CharacterVisibility;
  char_name: string | null;
  stand_name: string | null;
  portrait_url: string | null;
  stand_art_url?: string | null;
  health_state: HealthLabel | null;
  wounds?: WoundsState | null;
  human_stats?: HumanStats | null;
  stand_stats?: Record<string, string> | null;
  morphology?: string | null;
  era?: string | null;
  max_zone?: string | null;
  reflex_damage?: string | null;
  base_damage?: BaseDamageTable | null;
  main_ability_name?: string | null;
  main_ability_summary?: string | null;
  bio?: string | null;
  appearance?: string | null;
}

export interface EntityMove {
  id: string;
  name: string;
  stat_label: string;
  rank: RankValue;
  damage: WoundSeverity | 'tactical';
  effect?: string;
  allowed_reactions: ReactionType[];
  is_aoe?: boolean;
}

export interface EntityTemplate {
  id: string;
  room_id: string;
  kind: TemplateKind;
  name: string;
  category: string;
  is_generic: boolean;
  icon_key: string;
  avatar_url: string | null;
  stand_name?: string;
  stand_art_url?: string | null;
  visibility_config?: TokenVisibility;
  layer_1: string;
  layer_2: string;
  layer_3: string;
  stats: Partial<StandStats>;
  wounds_schema: WoundsSchema;
  rule_summary: string;
  clues: string[];
  weakness: string;
  moves: EntityMove[];
  is_pickable: boolean;
  gm_secret_notes: string;
  created_at: string;
  updated_at: string;
}

export interface FivePieceItem {
  id: string;
  label: string;
  detail?: string;
}

export interface SpawnPoint {
  id: string;
  label: string;
  x_pct: number;
  y_pct: number;
}

export interface Scene {
  id: string;
  room_id: string;
  name: string;
  bg_image_url: string | null;
  width_meters: number;
  aspect_ratio: number;
  five_pieces: FivePieceItem[];
  spawn_points: SpawnPoint[];
  ambiance_note: string;
  gm_notes?: string;
  is_standby: boolean;
  created_at: string;
  updated_at: string;
}

export interface HotspotConfig {
  enabled: boolean;
  label?: string;
  stat?: string;
  modifier?: number;
  reason?: string;
  has_test?: boolean;
}

export interface SceneToken {
  id: string;
  room_id?: string;
  scene_id: string;
  entity_type: EntityType;
  ref_id: string | null;
  template_id?: string | null;
  label: string;
  icon_key: string | null;
  image_url: string | null;
  color: string | null;
  stand_name?: string | null;
  stand_art_url?: string | null;
  stats?: Record<string, unknown> | null;
  rule_summary?: string | null;
  visibility_config?: TokenVisibility;
  health_state?: HealthLabel | null;
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
  zone_override: ZoneKey | null;
  reveal_layer: RevealLayer;
  is_pickable: boolean;
  layer_1: string;
  layer_2: string;
  layer_3: string;
  hotspot_config: HotspotConfig;
  current_wounds?: WoundsState;
  is_out?: boolean | null;
  gm_only_notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface TurnOrderEntry {
  slot_id: string;
  kind: TurnSlotKind;
  ref_id: string | null;
  label: string;
  is_extra?: boolean;
}

export interface TurnActions {
  moved_zones: number;
  main_action_used: boolean;
}

export interface CombatState {
  room_id: string;
  phase: CombatPhase;
  round_number: number;
  roller_participant_id: string | null;
  initiative_stat: InitiativeStat | null;
  initiative_tier: RollTier | null;
  turn_order: TurnOrderEntry[];
  active_turn_index: number;
  turn_actions: TurnActions;
  mystery_acted_ids: string[];
  updated_at: string;
}

export interface ConditionFlags {
  no_move: boolean;
  no_reaction: boolean;
  no_stand: boolean;
}

export interface Condition {
  id: string;
  room_id: string;
  target_token_id: string | null;
  target_char_id: string | null;
  name: string;
  icon: string;
  color: string;
  dice_mod: number;
  flags: ConditionFlags;
  duration_type: DurationType;
  rounds_left: number | null;
  worsen_stage: number;
  auto_worsen: boolean;
  is_public: boolean;
  created_at: string;
  updated_at: string;
}

export interface CustomClock {
  id: string;
  room_id: string;
  scene_id: string | null;
  name: string;
  current_val: number;
  max_val: number;
  color: string;
  is_public: boolean;
  created_at: string;
  updated_at: string;
}

export interface RollLog {
  id: string;
  room_id?: string;
  actor_participant_id: string | null;
  actor_name: string;
  label: string;
  stat_used: string | null;
  dice_count: number;
  is_lowest_mode: boolean;
  dice_values: number[];
  result_value: number | null;
  tier: RollLogTier;
  kakugo_spent: number;
  combo_used: boolean;
  is_secret: boolean;
  visibility_scope?: RollVisibilityScope;
  nearby_participant_ids?: string[];
  action_intent?: ActionIntent | null;
  action_description?: string;
  linked_secret_prep_id?: string | null;
  kakugo_reason?: string;
  gm_adjudication_note?: string;
  complication_picked?: string | null;
  context: Record<string, unknown>;
  created_at: string;
}

export interface ActiveLocalRule {
  title: string;
  text: string;
  is_public: boolean;
}

export interface StoppedTimeTarget {
  kind: 'player' | 'enemy' | 'token';
  id: string;
  label?: string;
  actions_left: number;
}

export interface RoomClue {
  id: string;
  kind: ClueKind;
  title: string;
  body: string;
  is_public: boolean;
  shared_with_ids?: string[];
}

export interface SecretPreparation {
  id: string;
  room_id: string;
  scene_id: string | null;
  owner_participant_id: string;
  title: string;
  description: string;
  status: SecretPrepStatus;
  linked_token_id: string | null;
  roll_log_id: string | null;
  created_in_mode: RoomMode;
  gm_notes?: string;
  is_revealed_publicly: boolean;
  created_at: string;
  updated_at: string;
}

export interface NarrativeTag {
  id: string;
  room_id: string;
  scene_id: string | null;
  target_kind: NarrativeTagTargetKind;
  target_id: string | null;
  label: string;
  detail: string;
  color: string;
  dice_mod: number | null;
  duration_label: string;
  is_persistent: boolean;
  visibility_scope: VisibilityScope;
  owner_participant_id: string | null;
  created_by_role: ParticipantRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface BoardV2RoomState {
  global_move_locked: boolean;
  mystery_move_budget_meters: number;
  combat_move_zone_limit: number;
  proximity_reveal_meters: number;
  scene_overlay: SceneOverlayKey;
  active_local_rule: ActiveLocalRule | null;
  stopped_time_target: StoppedTimeTarget | null;
  clues_board: RoomClue[];
}

export interface BoardV2CombatState {
  secret_main_action_used: boolean;
  secret_mystery_acted_ids: string[];
  i_acted_secretly_in_mystery: boolean;
  mystery_move_used_by: Record<string, number>;
}

export interface SceneTokenV2
  extends Omit<
    Partial<SceneToken>,
    | 'id'
    | 'scene_id'
    | 'entity_type'
    | 'ref_id'
    | 'label'
    | 'icon_key'
    | 'image_url'
    | 'color'
    | 'x_pct'
    | 'y_pct'
    | 'w_pct'
    | 'h_pct'
    | 'zone_override'
    | 'reveal_layer'
    | 'is_pickable'
    | 'layer_1'
    | 'layer_2'
    | 'layer_3'
  > {
  id: string;
  scene_id: string;
  entity_type: SceneToken['entity_type'];
  ref_id: string | null;
  label: string;
  icon_key: string | null;
  image_url: string | null;
  color: string | null;
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
  zone_override: ZoneKey | null;
  reveal_layer: number;
  is_pickable: boolean;
  layer_1: string;
  layer_2: string;
  layer_3: string;
  visibility_scope: VisibilityScope;
  owner_participant_id: string | null;
  stand_summoned: boolean;
  stand_projected: boolean;
  stand_x_pct: number | null;
  stand_y_pct: number | null;
  colony_current: number | null;
  colony_max: number | null;
  is_pos_locked: boolean;
  prop_state: string;
  area_shape: 'rect' | 'circle' | string;
}

export interface BoardV2Overlay {
  private_seq: number;
  room_v2: BoardV2RoomState;
  secret_preparations: SecretPreparation[];
  narrative_tags: NarrativeTag[];
  tokens_v2: SceneTokenV2[];
  secret_prompts: Prompt[];
  secret_rolls: RollLog[];
  combat_v2: BoardV2CombatState;
}

export interface TestRequestPayload {
  stat: string;
  base_dice?: number;
  modifier: number;
  reason: string;
  is_secret: boolean;
}

export interface ReactionPromptPayload {
  attacker_name: string;
  move_name: string;
  attack_rank: RankValue;
  incoming_damage: WoundSeverity | 'tactical';
  effect?: string;
  allowed_reactions: ReactionType[];
  is_aoe?: boolean;
  reaction_modifier?: number;
  base_dice?: number;
  stat_label?: string;
  is_lowest_mode?: boolean;
  is_secret?: boolean;
  gm_reaction_type?: ReactionType | 'narrative';
}

export interface InteractionRequestPayload {
  token_id: string;
  token_label: string;
  actor_nick: string;
  message: string;
}

export interface WhisperCluePayload {
  title?: string;
  text: string;
  image_url?: string | null;
}

export type PromptPayload =
  | TestRequestPayload
  | ReactionPromptPayload
  | InteractionRequestPayload
  | WhisperCluePayload
  | Record<string, unknown>;

export interface Prompt {
  id: string;
  room_id: string;
  target_participant_id: string | null;
  from_participant_id: string | null;
  kind: PromptKind;
  payload: PromptPayload;
  status: PromptStatus;
  is_shared: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor_name: string;
  kind: AuditKind;
  summary: string;
  created_at: string;
}

export interface RoomFxPayload {
  fx:
    | 'tension_pulse'
    | 'cut_in'
    | 'to_be_continued'
    | 'menacing_on'
    | 'menacing_off'
    | 'mode_banner';
  current?: number;
  max?: number;
  mode?: RoomMode;
  stand_name?: string;
  stand_cry?: string;
  image_url?: string | null;
  ts?: number;
}

export interface RoomEvent {
  id: number;
  room_id: string;
  scope: string;
  fx_payload: RoomFxPayload | null;
  created_at: string;
}

export interface RoomSnapshot {
  room: Room;
  me: ParticipantMe;
  participants: ParticipantPublic[];
  my_character: Character | null;
  all_characters: Character[];
  ally_summaries: AllySummary[];
  active_scene: Scene | null;
  all_scenes: Scene[];
  entity_templates: EntityTemplate[];
  tokens: SceneToken[];
  combat_state: CombatState;
  conditions: Condition[];
  custom_clocks: CustomClock[];
  roll_logs: RollLog[];
  prompts: Prompt[];
  audit_logs: AuditLogEntry[];
  rule_presets: RulePreset[];
}

export interface AuthSession {
  room_id: string;
  room_code: string;
  participant_id: string;
  nick: string;
  role: ParticipantRole;
  character_id?: string | null;
  scene_id?: string | null;
  session_token: string;
}

export const DEFAULT_CHAR_VISIBILITY: CharacterVisibility = {
  inspectable: true,
  show_char_name: true,
  show_portrait: true,
  show_stand_name: true,
  show_stand_art: false,
  show_health: true,
  show_detailed_wounds: false,
  show_human_stats: false,
  show_stand_stats: false,
  show_ability: false,
  show_bio: true,
};

export const DEFAULT_TOKEN_VISIBILITY: TokenVisibility = {
  inspectable: true,
  show_name: true,
  show_portrait: true,
  show_stand_name: false,
  show_stand_art: false,
  show_health: false,
  show_detailed_wounds: false,
  show_stats: false,
  show_ability: false,
};

export const DEFAULT_RULES_CONFIG: RoomRulesConfig = {
  human_stats_min: 0,
  human_stats_max: 4,
  human_stats_sum: 6,
  max_dice: 6,
  min_lowest_dice: 2,
  fail_max: 3,
  partial_max: 5,
  crit_sixes_required: 2,
  combo_bonus_dice: 1,
  combo_damage_step_partial: 0,
  combo_damage_step_clean: 1,
  kakugo_max: 3,
  initial_kakugo_max: 1,
  kakugo_upgrade_enabled: true,
  kakugo_sacrifice_enabled: true,
  kakugo_last_breath_enabled: true,
  strict_out: true,
  default_wounds_schema: { light: 2, moderate: 1, severe: 1 },
  initiative_mode: 'standard',
  initiative_diff_1_pen: -1,
  initiative_diff_2_pen: -2,
  initiative_adv_2_bonus: 1,
  default_char_visibility: DEFAULT_CHAR_VISIBILITY,
  default_token_visibility: DEFAULT_TOKEN_VISIBILITY,
};