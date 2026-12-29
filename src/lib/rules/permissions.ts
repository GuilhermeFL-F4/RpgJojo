import type {
  CharacterCoreData,
  CombatState,
  Condition,
  LockStatus,
  ParticipantRole,
  Prompt,
  RevealLayer,
  Room,
  RoomRulesConfig,
  RoomSettings,
  SceneToken,
} from '../../types';
import { validateHumanStats } from './dice';
import { isParticipantsTurn } from './initiative';

export interface PermissionCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Campos estruturais travados quando lock_status === 'locked' (espelha save_character no SQL).
 */
export const LOCKED_CORE_FIELDS: readonly string[] = [
  'char_name',
  'human_stats',
  'stand_name',
  'morphology',
  'era',
  'max_zone',
  'reflex_damage',
  'stats',
  'stat_anchors',
  'base_damage',
  'main_ability_name',
  'main_ability_summary',
];

/**
 * Campos dinâmicos sempre editáveis pelo dono da ficha e pelo Mestre.
 */
export const ALWAYS_EDITABLE_DYNAMIC_FIELDS: readonly string[] = [
  'wounds',
  'kakugo',
  'pocket_items',
  'campaign_notes',
];

/**
 * Campos cosméticos liberáveis pelo Mestre (settings.players_edit_cosmetics = true).
 * Lista idêntica à validação SQL em save_character().
 */
export const COSMETIC_OPTIONAL_FIELDS: readonly string[] = [
  'portrait_url',
  'stand_art_url',
  'bio',
  'appearance',
];

export function canViewFullCharacter(role: ParticipantRole, isOwner: boolean): boolean {
  return role === 'gm' || isOwner;
}

export function canGrantKakugo(role: ParticipantRole): boolean {
  return role === 'gm';
}

export function canViewTokenLayer(
  role: ParticipantRole,
  revealLayer: RevealLayer,
  targetLayer: RevealLayer,
): boolean {
  if (role === 'gm') return true;
  if (revealLayer === 0) return false;
  return revealLayer >= targetLayer;
}

export function canEditField(params: {
  role: ParticipantRole;
  isOwner: boolean;
  lockStatus: LockStatus;
  fieldKey: string;
  settings?: Partial<RoomSettings>;
}): boolean {
  const { role, isOwner, lockStatus, fieldKey, settings } = params;

  if (role === 'gm') return true;
  if (!isOwner) return false;

  if (ALWAYS_EDITABLE_DYNAMIC_FIELDS.includes(fieldKey)) {
    return true;
  }

  if (lockStatus === 'draft' || lockStatus === 'unlocked') {
    return true;
  }

  // lockStatus === 'locked'
  if (LOCKED_CORE_FIELDS.includes(fieldKey)) {
    return false;
  }

  if (COSMETIC_OPTIONAL_FIELDS.includes(fieldKey)) {
    return Boolean(settings?.players_edit_cosmetics);
  }

  return false;
}

function hasActiveFlag(
  conditions: Condition[],
  flag: 'no_move' | 'no_reaction' | 'no_stand',
  target: { tokenId?: string | null; charId?: string | null },
): Condition | undefined {
  return conditions.find((c) => {
    const matchesToken = target.tokenId != null && c.target_token_id === target.tokenId;
    const matchesChar = target.charId != null && c.target_char_id === target.charId;
    return (matchesToken || matchesChar) && Boolean(c.flags[flag]);
  });
}

export function canMoveToken(params: {
  role: ParticipantRole;
  token: SceneToken;
  room: Pick<Room, 'mode' | 'settings'>;
  combat: CombatState;
  conditions: Condition[];
  myCharId?: string | null;
  myParticipantId?: string | null;
  globalMoveLocked?: boolean;
  isPosLocked?: boolean;
}): PermissionCheckResult {
  const {
    role,
    token,
    room,
    combat,
    conditions,
    myCharId,
    myParticipantId,
    globalMoveLocked = false,
    isPosLocked = false,
  } = params;

  if (role === 'gm') {
    return { allowed: true };
  }

  if (token.entity_type !== 'character' || !myCharId || token.ref_id !== myCharId) {
    return { allowed: false, reason: 'Você só pode mover o seu próprio personagem.' };
  }

  if (globalMoveLocked) {
    return { allowed: false, reason: 'O Mestre travou globalmente o movimento na cena.' };
  }

  if (isPosLocked) {
    return { allowed: false, reason: 'A posição deste token foi travada pelo Mestre.' };
  }

  if (
    (room.mode === 'roleplay' || room.mode === 'modo_a') &&
    room.settings.freeze_roleplay_move
  ) {
    return { allowed: false, reason: 'O Mestre congelou o movimento para narrar a cena.' };
  }

  const blockingCond = hasActiveFlag(conditions, 'no_move', {
    tokenId: token.id,
    charId: myCharId,
  });
  if (blockingCond) {
    return { allowed: false, reason: `Bloqueado pela condição "${blockingCond.name}".` };
  }

  if (room.mode === 'modo_b' && combat.phase === 'active') {
    if (!myParticipantId || !isParticipantsTurn(combat, myParticipantId)) {
      const active = combat.turn_order[combat.active_turn_index];
      return {
        allowed: false,
        reason: active ? `Aguardando a vez de ${active.label}.` : 'Fora do seu turno.',
      };
    }
  }

  return { allowed: true };
}

export function canRollFree(params: {
  role: ParticipantRole;
  room: Pick<Room, 'mode' | 'settings'>;
  combat: CombatState;
  myParticipantId: string;
}): PermissionCheckResult {
  const { role, room, combat, myParticipantId } = params;

  if (role === 'gm') return { allowed: true };

  if (room.mode === 'modo_b' && combat.phase === 'active') {
    if (isParticipantsTurn(combat, myParticipantId)) {
      return { allowed: true };
    }
    const active = combat.turn_order[combat.active_turn_index];
    return {
      allowed: false,
      reason: active
        ? `Aguardando vez de ${active.label} (reações chegam em pop-up).`
        : 'Fora do seu turno.',
    };
  }

  if (room.settings.free_roll_enabled) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'Rolagem livre desativada — aguarde um Pedido de Teste do Mestre.',
  };
}

export function canReactToPrompt(
  prompt: Prompt,
  conditions: Condition[],
  target: { tokenId?: string | null; charId?: string | null },
): PermissionCheckResult {
  if (prompt.kind !== 'reaction_prompt' || prompt.status !== 'pending') {
    return { allowed: false, reason: 'Esta reação não está mais ativa.' };
  }

  const blocking = hasActiveFlag(conditions, 'no_reaction', target);
  if (blocking) {
    return {
      allowed: false,
      reason: `A condição "${blocking.name}" impede reações agora.`,
    };
  }

  return { allowed: true };
}

export function canUseStand(
  conditions: Condition[],
  target: { tokenId?: string | null; charId?: string | null },
): PermissionCheckResult {
  const blocking = hasActiveFlag(conditions, 'no_stand', target);
  if (blocking) {
    return { allowed: false, reason: `Stand bloqueado por "${blocking.name}".` };
  }
  return { allowed: true };
}

export function canAdvanceTurn(
  role: ParticipantRole,
  combat: CombatState,
  myParticipantId: string,
): boolean {
  if (combat.phase !== 'active') return false;
  if (role === 'gm') return true;
  return isParticipantsTurn(combat, myParticipantId);
}

/**
 * Define se um jogador pode agir no Combate (andar, projetar/mover Stand, pedir rolagem, interagir):
 * - Mestre sempre livre; fora do Modo B sempre livre.
 * - Override individual do Mestre (`allow` / `block`) prevalece sobre o modo global.
 * - Modo global: 'enforce' (padrão: só na própria vez), 'unlocked' (todos liberados), 'locked_all' (todos travados).
 */
export function getCombatActionAccess(params: {
  isGm: boolean;
  room: Pick<Room, 'mode' | 'settings'>;
  combatState: CombatState;
  participantId: string;
}): PermissionCheckResult {
  const { isGm, room, combatState, participantId } = params;

  if (isGm || room.mode !== 'modo_b') {
    return { allowed: true };
  }

  const override = room.settings.combat_override_by_pid?.[participantId];
  if (override === 'allow') {
    return { allowed: true };
  }
  if (override === 'block') {
    return {
      allowed: false,
      reason: 'Suas ações no combate foram bloqueadas manualmente pelo Mestre.',
    };
  }

  const mode = room.settings.combat_turn_lock ?? 'enforce';
  if (mode === 'unlocked') {
    return { allowed: true };
  }
  if (mode === 'locked_all') {
    return {
      allowed: false,
      reason: 'O Mestre bloqueou todas as ações dos jogadores no combate.',
    };
  }

  const hasQueue =
    combatState.phase === 'active' ||
    (combatState.phase === 'idle' && combatState.turn_order.length > 0);
  if (!hasQueue) {
    return {
      allowed: false,
      reason:
        combatState.phase === 'initiative'
          ? 'Aguardando a rolagem de Iniciativa para liberar os turnos.'
          : 'Aguardando o Mestre iniciar os turnos do combate.',
    };
  }

  const activeEntry = combatState.turn_order[combatState.active_turn_index] ?? null;
  if (activeEntry && activeEntry.kind === 'player' && activeEntry.ref_id === participantId) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: activeEntry
      ? `Aguarde seu turno — vez atual de ${activeEntry.label}.`
      : 'Aguarde seu turno para agir no combate.',
  };
}

/**
 * Validação prévia do formulário espelhando public._validate_core_data() no SQL.
 */
export function canFinalizeCharacter(
  core: CharacterCoreData,
  kakugo: number,
  role: ParticipantRole,
  rules?: Partial<RoomRulesConfig> | null,
): { ready: boolean; missingFields: string[]; errors: string[] } {
  const missingFields: string[] = [];
  const errors: string[] = [];

  if (!core.char_name.trim()) missingFields.push('Nome do Personagem');
  if (!core.stand_name.trim()) missingFields.push('Nome do Stand');
  if (!core.morphology.trim()) missingFields.push('Morfologia / Classe');
  if (!core.main_ability_summary.trim()) missingFields.push('Resumo da Habilidade Principal');

  if (!['colado', 'perto', 'medio', 'longe'].includes(core.max_zone)) {
    missingFields.push('Zona Máxima');
  }
  if (!['sim', 'nao', 'parcial'].includes(core.reflex_damage)) {
    missingFields.push('Dano Reflexo');
  }

  const humanCheck = validateHumanStats(core.human_stats, rules);
  if (!humanCheck.valid && humanCheck.error) {
    errors.push(humanCheck.error);
  }

  const requiredStats = ['poder', 'velocidade', 'alcance', 'durabilidade', 'precisao', 'potencial'] as const;
  for (const key of requiredStats) {
    const val = core.stats[key];
    if (!['E', 'D', 'C', 'B', 'A', 'Ø', '∞', '?'].includes(val)) {
      missingFields.push(`Status: ${key}`);
    }
  }

  const initialKakugoMax = rules?.initial_kakugo_max ?? 1;
  if (role !== 'gm' && (kakugo < 0 || kakugo > initialKakugoMax)) {
    errors.push(
      initialKakugoMax === 0
        ? 'O Kakugo inicial nesta sala deve ser 0.'
        : `O Kakugo inicial nesta sala deve ficar entre 0 e ${initialKakugoMax}.`,
    );
  }

  return {
    ready: missingFields.length === 0 && errors.length === 0,
    missingFields,
    errors,
  };
}

const RPC_ERROR_PT: Record<string, string> = {
  UNAUTHORIZED: 'Sessão inválida ou expirada. Entre novamente na sala.',
  FORBIDDEN_GM_ONLY: 'Ação exclusiva do Mestre.',
  FORBIDDEN_MOVE: 'Você não tem permissão para mover este token.',
  FORBIDDEN: 'Você não tem permissão para essa ação.',
  ROOM_NOT_FOUND: 'Sala não encontrada. Confira o código digitado.',
  ROOM_CODE_TAKEN: 'Esse código de sala já existe. Escolha outro.',
  INVALID_ROOM_CODE: 'O código da sala precisa ter pelo menos 3 caracteres.',
  INVALID_ROOM_NAME: 'Informe o nome da campanha.',
  INVALID_NICK: 'Digite um nick válido.',
  INVALID_GM_PIN_MIN_4: 'O PIN do Mestre precisa ter pelo menos 4 dígitos/caracteres.',
  INVALID_GM_PIN: 'PIN do Mestre incorreto.',
  NICK_RESERVED_GM: 'Esse nick pertence ao Mestre. Use a aba "Entrar como Mestre" com o PIN.',
  NICK_TAKEN_NEEDS_TOKEN_OR_PIN:
    'Esse nick já está em uso. Informe seu PIN pessoal ou peça ao Mestre para resetar seu acesso.',
  CHARACTER_LOCKED: 'Esta ficha está travada. Peça ao Mestre para destravá-la se precisar editar.',
  CHARACTER_NOT_FOUND: 'Ficha não encontrada.',
  INVALID_HUMAN_STATS_RANGE: 'Um ou mais atributos humanos estão fora do limite configurado na sala.',
  INVALID_HUMAN_STATS_SUM:
    'Físico + Mente + Presença precisa bater com a soma configurada nas regras desta sala.',
  INITIAL_KAKUGO_MUST_BE_0_OR_1:
    'O Kakugo inicial ultrapassa o limite permitido pelas regras desta sala.',
  ONLY_GM_CAN_GRANT_KAKUGO: 'Apenas o Mestre pode conceder Kakugo extra.',
  KAKUGO_MODE_DISABLED: 'Esse uso de Kakugo está desativado nas regras desta sala.',
  NOT_YOUR_TURN: 'Ainda não é o seu turno.',
  FREE_ROLL_DISABLED: 'Rolagem livre desativada. Aguarde o Mestre pedir um teste.',
  MOVEMENT_FROZEN_BY_GM: 'O Mestre congelou o movimento temporariamente.',
  CONDITION_BLOCKS_MOVEMENT: 'Uma condição ativa impede você de se mover.',
  INSUFFICIENT_KAKUGO: 'Você não possui Kakugo suficiente.',
  ROLL_CANNOT_BE_UPGRADED: 'Apenas resultados 1–3 ou 4–5 podem subir de faixa com Kakugo.',
  CANNOT_UPGRADE_SECRET_ROLL: 'Rolagens secretas não podem ser alteradas com Kakugo.',
  SLOT_ALREADY_TAKEN: 'Essa vaga de iniciativa já foi ocupada por outro jogador.',
  PLAYER_ALREADY_IN_ORDER: 'Você já está na ordem de turnos desta rodada.',
  NOTHING_TO_UNDO: 'Não há ações recentes para desfazer.',
  ITEM_NOT_PICKABLE: 'Este item não pode ser colocado no bolso.',
  CANNOT_DELETE_ACTIVE_SCENE: 'Troque para outro cenário antes de excluir a cena ativa.',
  PRESET_NOT_FOUND: 'Preset de regras não encontrado.',
  CANNOT_MODIFY_SYSTEM_PRESET: 'Presets oficiais não podem ser editados; salve como um novo preset.',
  CANNOT_DELETE_SYSTEM_PRESET: 'Presets oficiais do sistema não podem ser excluídos.',
  INVALID_PRESET_NAME: 'Informe um nome para salvar o preset de regras.',
  INVALID_VERDICT: 'Veredito inválido para julgar o uso secreto.',
  PROMPT_NOT_FOUND_OR_RESOLVED: 'Esse aviso não foi encontrado ou já foi resolvido.',
  TAG_NOT_FOUND: 'Tag narrativa não encontrada.',
  INVALID_VISIBILITY_SCOPE: 'Escopo de visibilidade inválido.',
  NO_ACTIVE_SCENE: 'Não há cenário ativo na sala no momento.',
  TOKEN_NOT_FOUND: 'Token não encontrado no cenário.',
  MAIN_ACTION_ALREADY_USED: 'Você já gastou sua Ação Principal neste turno.',
  MYSTERY_BUDGET_EXCEEDED: 'Limite de deslocamento do modo Mistério atingido.',
  TOKEN_POSITION_LOCKED: 'A posição deste token está travada pelo Mestre.',
  MISSING_TITLE: 'Informe um título para a ação.',
  MISSING_DESCRIPTION: 'Descreva a ação antes de enviar.',
  MISSING_ITEM_NAME: 'Informe o nome do item.',
  MISSING_KAKUGO_REASON: 'Explique brevemente como o Kakugo muda a cena.',
  INVALID_DECISION: 'Decisão inválida para esta solicitação.',
  INVALID_ACTION_INTENT: 'Intenção de ação inválida.',
  SECRET_PREP_NOT_ACTIVE: 'Esta preparação secreta não está mais ativa.',
  CONDITION_BLOCKS_STAND: 'Uma condição ativa impede você de invocar o Stand agora.',
  CANNOT_UPGRADE_BLIND_ROLL: 'Rolagens cegas não podem ser alteradas com Kakugo.',
  ROLL_NOT_FOUND: 'Rolagem não encontrada.',
  INVALID_MODE: 'Modo de sala inválido.',
  INVALID_HISTORY_SCOPE: 'Escopo de limpeza de histórico inválido.',
};

export function translateRpcError(rawMessage: string): string {
  const cleaned = rawMessage.trim();
  for (const [code, message] of Object.entries(RPC_ERROR_PT)) {
    if (cleaned.includes(code)) {
      return message;
    }
  }
  return cleaned || 'Erro inesperado ao comunicar com o servidor.';
}