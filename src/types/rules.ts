export type RoomMode = 'roleplay' | 'modo_a' | 'modo_b';

export type ParticipantRole = 'gm' | 'player';

export type LockStatus = 'draft' | 'locked' | 'unlocked';

export type ZoneKey = 'colado' | 'perto' | 'medio' | 'longe';

export type RollableRank = 'E' | 'D' | 'C' | 'B' | 'A';
export type SpecialRank = 'Ø' | '∞' | '?';
export type RankValue = RollableRank | SpecialRank;

export type HumanStatKey = 'fisico' | 'mente' | 'presenca';
export type StandStatKey =
  | 'poder'
  | 'velocidade'
  | 'alcance'
  | 'durabilidade'
  | 'precisao'
  | 'potencial';

export type InitiativeStat = 'velocidade' | 'mente';
export type ReflexDamage = 'sim' | 'nao' | 'parcial';

export type RollTier = 'fail' | 'partial' | 'clean' | 'crit';
export type RollLogTier = RollTier | 'secret';

export type WoundSeverity = 'light' | 'moderate' | 'severe';
export type HealthLabel = 'healthy' | 'light' | 'moderate' | 'severe' | 'out';

export type KakugoMode = 'upgrade_roll' | 'sacrifice_action' | 'last_breath';
export type ReactionType = 'esquivar' | 'bloquear' | 'contra_atacar';

export type EntityType = 'character' | 'npc' | 'enemy' | 'prop' | 'item' | 'area';
export type TemplateKind = 'npc' | 'enemy' | 'prop' | 'item';
export type RevealLayer = 0 | 1 | 2 | 3;

export type CombatPhase = 'idle' | 'initiative' | 'active';
export type TurnSlotKind = 'player' | 'enemy' | 'open_player';

export type DurationType = 'rounds' | 'scene' | 'permanent';

export type PromptKind =
  | 'test_request'
  | 'reaction_prompt'
  | 'interaction_request'
  | 'whisper_clue';
export type PromptStatus = 'pending' | 'resolved' | 'dismissed';

export type AuditKind = 'undo' | 'sheet_log';

export interface HumanStats {
  fisico: number;
  mente: number;
  presenca: number;
}

export type StandStats = Record<StandStatKey, RankValue>;
export type StatAnchors = Partial<Record<StandStatKey, string>>;

export interface BaseDamageTable {
  partial: string;
  clean: string;
  crit: string;
}

export interface WoundsSchema {
  light: number;
  moderate: number;
  severe: number;
}

export interface WoundsState {
  light: boolean[];
  moderate: boolean[];
  severe: boolean[];
  out: boolean;
  notes?: string;
}

export interface TacticalApplication {
  title: string;
  description: string;
}

export interface SubStandData {
  name: string;
  kind?: string;
  summary: string;
  stats?: Partial<StandStats>;
  notes?: string;
}

export interface CharacterCoreData {
  char_name: string;
  human_stats: HumanStats;
  stand_name: string;
  morphology: string;
  era: string;
  max_zone: ZoneKey;
  reflex_damage: ReflexDamage;
  stats: StandStats;
  stat_anchors: StatAnchors;
  base_damage: BaseDamageTable;
  main_ability_name: string;
  main_ability_summary: string;
}

export interface CharacterOptionalData {
  age?: string;
  occupation?: string;
  appearance?: string;
  portrait_url?: string | null;
  edge_asset?: string;
  mannerism?: string;
  bio?: string;
  goal_secret?: string;
  contacts?: string;
  stand_art_url?: string | null;
  musical_reference?: string;
  user_profile?: string;
  soul_essence?: string;
  stand_cry?: string;
  trigger?: string;
  limits?: string;
  tragic_flaw?: string;
  tactical_applications?: TacticalApplication[];
  sub_stand?: SubStandData | null;
  [key: string]: unknown;
}

export interface PocketItem {
  name: string;
  note?: string;
  icon_key?: string;
  image_url?: string | null;
}