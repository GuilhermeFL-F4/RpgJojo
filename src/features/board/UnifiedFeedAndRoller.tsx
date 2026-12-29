import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Dices,
  EyeOff,
  Flame,
  Gavel,
  HeartPulse,
  Loader2,
  Lock,
  MessageSquare,
  Scale,
  Send,
  Share2,
  Sparkles,
  Tag,
  Trash2,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  Character,
  ComboState,
  EntityTemplate,
  NarrativeTag,
  ParticipantMe,
  ParticipantPublic,
  Prompt,
  RankValue,
  RollLog,
  Room,
  RoomRulesConfig,
  SceneToken,
  WoundSeverity,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import {
  ALL_RANKS,
  compareRanks,
  getTierMeta,
  rankToDice,
  resolvePoolSize,
} from '../../lib/rules/dice';
import { getWoundPenalty } from '../../lib/rules/wounds';

interface UnifiedFeedAndRollerProps {
  creds: SessionCreds;
  me: ParticipantMe;
  isGm: boolean;
  room: Room;
  activeSceneId: string | null;
  rulesConfig: RoomRulesConfig;
  comboState: ComboState;
  myCharacter: Character | null;
  allCharacters: Character[];
  participants: ParticipantPublic[];
  tokens: SceneToken[];
  templates: EntityTemplate[];
  narrativeTags: NarrativeTag[];
  rollLogs: RollLog[];
  secretRolls: RollLog[];
  prompts: Prompt[];
  secretPrompts: Prompt[];
  combatActionBlocked?: boolean;
  combatActionBlockedReason?: string;
  onRoomUpdated: (room: Room) => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

type FeedFilter = 'all' | 'rolls' | 'clues' | 'secrets';
type RollMode = 'normal' | 'advantage' | 'disadvantage' | 'force_lowest';

interface StatOption {
  key: string;
  label: string;
  dice: number;
}

const SIX_COMPLICATIONS: ReadonlyArray<string> = [
  'Dano ou custo físico',
  'Posição pior / risco imediato',
  'Recurso ou Stand pressionado',
  'Abertura para o inimigo',
  'Efeito menor / parcial',
  'Tensão ou Relógio avança',
];

const INTENT_LABELS: Record<string, string> = {
  attack: 'Ataque',
  advantage: 'Vantagem / Defesa',
  narrative_effect: 'Efeito Narrativo',
  combo: 'Combo',
  study: 'Estudar',
  secret: 'Ação Secreta',
  reaction: 'Reação',
  free: 'Ação Livre',
};

const STAND_STAT_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['poder', 'Poder'],
  ['velocidade', 'Velocidade'],
  ['alcance', 'Alcance'],
  ['durabilidade', 'Durabilidade'],
  ['precisao', 'Precisão'],
  ['potencial', 'Potencial'],
];

function buildCharacterStats(ch: Character, includeStand = true): StatOption[] {
  const list: StatOption[] = [];
  const h = ch.core_data.human_stats;
  list.push(
    { key: 'Físico', label: `Físico (${h.fisico}d)`, dice: h.fisico },
    { key: 'Mente', label: `Mente (${h.mente}d)`, dice: h.mente },
    { key: 'Presença', label: `Presença (${h.presenca}d)`, dice: h.presenca },
  );
  if (!includeStand) return list;
  const s = ch.core_data.stats as Record<string, string | undefined>;
  for (const [k, label] of STAND_STAT_LABELS) {
    const rk = s[k];
    const d = rankToDice(rk);
    if (d !== null) {
      list.push({ key: label, label: `${label} ${rk} (${d}d)`, dice: d });
    }
  }
  return list;
}

function buildRecordStats(stats: Record<string, unknown> | null | undefined): StatOption[] {
  if (!stats) return [];
  const list: StatOption[] = [];
  for (const [k, label] of STAND_STAT_LABELS) {
    const raw = stats[k];
    if (typeof raw === 'string') {
      const d = rankToDice(raw);
      if (d !== null) {
        list.push({ key: label, label: `${label} ${raw} (${d}d)`, dice: d });
      }
    }
  }
  return list;
}

export function UnifiedFeedAndRoller({
  creds,
  me,
  isGm,
  room,
  activeSceneId,
  rulesConfig,
  comboState,
  myCharacter,
  allCharacters,
  participants,
  tokens,
  templates,
  narrativeTags,
  rollLogs,
  secretRolls,
  prompts,
  secretPrompts,
  combatActionBlocked = false,
  combatActionBlockedReason,
  onRoomUpdated,
  onRefresh,
  onError,
}: UnifiedFeedAndRollerProps) {
  // === Quem rola (controle central do Mestre) ===
  // "gm_self" | "player:<participant_id>" | "token:<token_id>" | "tpl:<template_id>"
  const [gmRollerRef, setGmRollerRef] = useState<string>('gm_self');

  // === Bandeja de Dados Flexível ===
  const [label, setLabel] = useState('');
  const [statKey, setStatKey] = useState<string>('manual');
  const [manualBase, setManualBase] = useState<number>(2);
  const [rollMode, setRollMode] = useState<RollMode>('normal');
  const [modeAmount, setModeAmount] = useState<number>(1);
  const [extraMod, setExtraMod] = useState<number>(0);
  const [includeWoundPenalty, setIncludeWoundPenalty] = useState<boolean>(false);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [useCombo, setUseCombo] = useState<boolean>(false);
  const [isSecretRoll, setIsSecretRoll] = useState<boolean>(false);
  const [requestSentMsg, setRequestSentMsg] = useState<string | null>(null);

  // Assistente opcional de comparação de Ranks
  const [showRankHelper, setShowRankHelper] = useState(false);
  const [actorRank, setActorRank] = useState<RankValue>('C');
  const [oppRank, setOppRank] = useState<RankValue>('C');

  // Feed e Arbitragem
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [clearMenuOpen, setClearMenuOpen] = useState(false);

  // Kakugo upgrade no card (motivo opcional — pode narrar em call)
  const [kakugoRollId, setKakugoRollId] = useState<string | null>(null);
  const [kakugoReason, setKakugoReason] = useState('');

  // Arbitragem GM no card
  const [adjudicatingRollId, setAdjudicatingRollId] = useState<string | null>(null);
  const [adjNote, setAdjNote] = useState('');
  const [adjTargetRef, setAdjTargetRef] = useState('');
  const [adjTagLabel, setAdjTagLabel] = useState('');
  const [adjTagMod, setAdjTagMod] = useState('');

  const participantsById = useMemo(() => {
    const map = new Map<string, ParticipantPublic>();
    for (const p of participants) map.set(p.id, p);
    return map;
  }, [participants]);

  // Alvo selecionado pelo Mestre na bandeja
  const targetPlayerChar = useMemo<Character | null>(() => {
    if (!isGm) return myCharacter;
    if (!gmRollerRef.startsWith('player:')) return null;
    const pid = gmRollerRef.slice('player:'.length);
    return allCharacters.find((c) => c.participant_id === pid) ?? null;
  }, [isGm, gmRollerRef, allCharacters, myCharacter]);

  const targetSceneToken = useMemo<SceneToken | null>(() => {
    if (!isGm || !gmRollerRef.startsWith('token:')) return null;
    const tid = gmRollerRef.slice('token:'.length);
    return tokens.find((t) => t.id === tid) ?? null;
  }, [isGm, gmRollerRef, tokens]);

  const targetTemplate = useMemo<EntityTemplate | null>(() => {
    if (!isGm || !gmRollerRef.startsWith('tpl:')) return null;
    const id = gmRollerRef.slice('tpl:'.length);
    return templates.find((t) => t.id === id) ?? null;
  }, [isGm, gmRollerRef, templates]);

  const isRequestingPlayerRoll = isGm && gmRollerRef.startsWith('player:');
  const targetParticipantId = isRequestingPlayerRoll ? gmRollerRef.slice('player:'.length) : null;
  const targetParticipant = targetParticipantId
    ? participantsById.get(targetParticipantId) ?? null
    : null;

  // Opções de status dinâmicas conforme quem vai rolar (Jogador, Token, Template ou Manual)
  const statChoices = useMemo<StatOption[]>(() => {
    const list: StatOption[] = [{ key: 'manual', label: 'Manual (escolher dados)', dice: manualBase }];
    if (isGm) {
      if (targetPlayerChar) {
        list.push(...buildCharacterStats(targetPlayerChar));
      } else if (targetSceneToken) {
        list.push(...buildRecordStats(targetSceneToken.stats));
      } else if (targetTemplate) {
        list.push(...buildRecordStats(targetTemplate.stats as Record<string, unknown>));
      } else if (myCharacter) {
        list.push(...buildCharacterStats(myCharacter));
      }
    } else if (myCharacter) {
      list.push(
        ...buildCharacterStats(
          myCharacter,
          !Boolean(myCharacter.optional_data?.stand_hidden_from_owner),
        ),
      );
    }
    return list;
  }, [isGm, targetPlayerChar, targetSceneToken, targetTemplate, myCharacter, manualBase]);

  // Se o statKey atual não existir no novo alvo, volta para manual
  const selectedStat = statChoices.find((s) => s.key === statKey) ?? statChoices[0];
  const effectiveStatKey = selectedStat.key;

  const activeWoundPenalty = useMemo(() => {
    const ch = isGm ? targetPlayerChar : myCharacter;
    if (ch) return getWoundPenalty(ch.wounds);
    if (targetSceneToken?.current_wounds) return getWoundPenalty(targetSceneToken.current_wounds);
    return 0;
  }, [isGm, targetPlayerChar, myCharacter, targetSceneToken]);

  const applicableModTags = useMemo(() => {
    const charId = isGm ? targetPlayerChar?.id : myCharacter?.id;
    const tokId = targetSceneToken?.id;
    return narrativeTags.filter(
      (t) =>
        t.dice_mod !== null &&
        t.dice_mod !== 0 &&
        (t.target_kind === 'scene' ||
          (charId && t.target_kind === 'character' && t.target_id === charId) ||
          (tokId && t.target_kind === 'token' && t.target_id === tokId)),
    );
  }, [narrativeTags, isGm, targetPlayerChar, myCharacter, targetSceneToken]);

  const baseDice = effectiveStatKey === 'manual' ? manualBase : selectedStat.dice;

  const modeModifier =
    rollMode === 'advantage'
      ? Math.max(1, modeAmount)
      : rollMode === 'disadvantage'
        ? -Math.max(1, modeAmount)
        : 0;

  const tagsModifier = applicableModTags
    .filter((t) => selectedTagIds.includes(t.id))
    .reduce((acc, t) => acc + Number(t.dice_mod ?? 0), 0);

  const woundModifier = includeWoundPenalty ? activeWoundPenalty : 0;
  const comboDice = useCombo && comboState.active ? comboState.bonus_dice : 0;

  const effectiveBase = rollMode === 'force_lowest' ? 0 : baseDice;
  const effectiveMod =
    rollMode === 'force_lowest' ? 0 : modeModifier + extraMod + tagsModifier + woundModifier;

  const poolPreview = resolvePoolSize(
    effectiveBase,
    [effectiveMod, rollMode === 'force_lowest' ? 0 : comboDice],
    rulesConfig,
  );

  const rankComparison = useMemo(
    () => compareRanks(actorRank, oppRank, rulesConfig),
    [actorRank, oppRank, rulesConfig],
  );

  const mergedRolls = useMemo(() => {
    const map = new Map<string, RollLog>();
    for (const r of rollLogs) map.set(r.id, r);
    for (const r of secretRolls) map.set(r.id, r);
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
  }, [rollLogs, secretRolls]);

  const visibleClues = useMemo(
    () => prompts.filter((p) => p.kind === 'whisper_clue'),
    [prompts],
  );

  const resolvedSecretFeedback = useMemo(() => {
    const map = new Map<string, Prompt>();
    for (const p of [...prompts, ...secretPrompts]) {
      if (
        (p.kind === 'secret_action_request' || p.kind === 'item_granted') &&
        (p.status === 'accepted' || p.status === 'denied' || p.status === 'resolved')
      ) {
        map.set(p.id, p);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, 12);
  }, [prompts, secretPrompts]);

  const adjudicationTargets = useMemo(() => {
    const items: Array<{ value: string; label: string }> = [];
    for (const ch of allCharacters) {
      items.push({
        value: `character:${ch.id}`,
        label: `PC: ${ch.core_data.char_name || 'Personagem'}`,
      });
    }
    for (const tok of tokens) {
      if (tok.entity_type === 'enemy' || tok.entity_type === 'npc') {
        items.push({
          value: `token:${tok.id}`,
          label: `${tok.entity_type === 'enemy' ? 'Inimigo' : 'NPC'}: ${tok.label}`,
        });
      }
    }
    return items;
  }, [allCharacters, tokens]);

  const npcEnemyTokens = useMemo(
    () => tokens.filter((t) => t.entity_type === 'enemy' || t.entity_type === 'npc'),
    [tokens],
  );

  const npcEnemyTemplates = useMemo(
    () => templates.filter((t) => t.kind === 'enemy' || t.kind === 'npc'),
    [templates],
  );

  const canPlayerRollDirect = room.settings.free_roll_enabled && !combatActionBlocked;

  async function handleToggleFreeRoll() {
    if (!isGm || busyKey) return;
    setBusyKey('free_roll');
    try {
      const updated = await api.gmUpdateRoomState(creds, {
        settings: {
          ...room.settings,
          free_roll_enabled: !room.settings.free_roll_enabled,
        },
      });
      onRoomUpdated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao alternar rolagem livre.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTriggerRollOrRequest(forceDirectGmRoll = false) {
    if (busyKey) return;
    setRequestSentMsg(null);

    const modeTag =
      rollMode === 'advantage'
        ? `Vantagem +${modeAmount}d`
        : rollMode === 'disadvantage'
          ? `Desvantagem −${modeAmount}d`
          : rollMode === 'force_lowest'
            ? `Piso (${rulesConfig.min_lowest_dice}d6 menor)`
            : 'Normal';

    // Caso 1: Mestre envia pedido de rolagem fechada p/ o Jogador apenas clicar em Rolar
    if (isRequestingPlayerRoll && targetParticipantId && !forceDirectGmRoll) {
      setBusyKey('req_roll');
      try {
        const statDisplay =
          effectiveStatKey === 'manual'
            ? `${effectiveBase}d6 (Manual)`
            : effectiveStatKey;

        await api.gmCreatePrompt(creds, {
          targetParticipantId,
          kind: 'test_request',
          payload: {
            stat: statDisplay,
            base_dice: effectiveBase,
            modifier: effectiveMod,
            reason: label.trim() || `${statDisplay} • ${modeTag}`,
            is_secret: isSecretRoll,
          },
        });
        setLabel('');
        setRequestSentMsg(
          `Rolagem enviada para ${targetPlayerChar?.core_data.char_name || targetParticipant?.nick || 'jogador'}!`,
        );
        await onRefresh();
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Erro ao solicitar rolagem ao jogador.');
      } finally {
        setBusyKey(null);
      }
      return;
    }

    // Caso 2: Rolagem direta (Mestre por si/Jogador/NPC/Template, ou Jogador se Livre PCs estiver ON)
    if (!isGm && !canPlayerRollDirect) return;

    setBusyKey('roll');
    try {
      const entityPrefix = isRequestingPlayerRoll
        ? `${targetDisplayName}: `
        : targetSceneToken
          ? `${targetSceneToken.label}: `
          : targetTemplate
            ? `${targetTemplate.name}: `
            : '';
      const autoLabel =
        effectiveStatKey === 'manual'
          ? `${entityPrefix}Rolagem ${modeTag}`
          : `${entityPrefix}${effectiveStatKey} (${modeTag})`;

      await api.submitRoll(creds, {
        label: label.trim()
          ? isRequestingPlayerRoll
            ? `${targetDisplayName} — ${label.trim()}`
            : label.trim()
          : autoLabel,
        statUsed: effectiveStatKey === 'manual' ? null : effectiveStatKey,
        baseDice: effectiveBase,
        modifier: effectiveMod,
        useCombo: rollMode === 'force_lowest' ? false : useCombo && comboState.active,
        isSecret: isGm && isSecretRoll,
        context: {
          roll_mode: rollMode,
          mode_amount: rollMode === 'normal' ? 0 : modeAmount,
          wound_penalty_included: includeWoundPenalty,
          ...(isRequestingPlayerRoll && targetParticipantId
            ? {
                on_behalf_of_participant_id: targetParticipantId,
                on_behalf_of_name: targetDisplayName,
              }
            : {}),
          ...(targetSceneToken ? { token_label: targetSceneToken.label } : {}),
          ...(targetTemplate ? { template_name: targetTemplate.name } : {}),
        },
      });
      setLabel('');
      setUseCombo(false);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao rolar dados.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpgradeRollKakugo(rollId: string) {
    if (busyKey) return;
    setBusyKey(`kakugo_${rollId}`);
    try {
      await api.playerSpendKakugoV2(creds, {
        mode: 'upgrade_roll',
        reason: kakugoReason.trim() || 'Narrado em call',
        rollId,
      });
      setKakugoRollId(null);
      setKakugoReason('');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao gastar Kakugo nesta rolagem.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQuickAdjudicate(
    roll: RollLog,
    actions: Parameters<typeof api.gmAdjudicateRoll>[2],
  ) {
    if (!isGm || busyKey) return;
    setBusyKey(`adj_${roll.id}`);
    try {
      await api.gmAdjudicateRoll(creds, roll.id, actions);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao arbitrar rolagem.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApplyWoundFromAdjudicate(roll: RollLog, severity: WoundSeverity) {
    if (!adjTargetRef) {
      onError('Escolha um alvo na lista antes de aplicar o ferimento.');
      return;
    }
    const [targetType, targetId] = adjTargetRef.split(':') as ['character' | 'token', string];
    await handleQuickAdjudicate(roll, {
      target_type: targetType,
      target_id: targetId,
      wound_severity: severity,
    });
  }

  async function handleCreateTagFromAdjudicate(roll: RollLog) {
    if (!adjTagLabel.trim()) return;
    const [targetType, targetId] = adjTargetRef ? adjTargetRef.split(':') : ['scene', activeSceneId];
    const parsedMod = adjTagMod.trim() === '' ? null : Math.max(-4, Math.min(4, Number(adjTagMod)));
    await handleQuickAdjudicate(roll, {
      narrative_tag: {
        scene_id: activeSceneId,
        target_kind: targetType === 'character' || targetType === 'token' ? targetType : 'scene',
        target_id: targetId || activeSceneId,
        label: adjTagLabel.trim(),
        dice_mod: Number.isNaN(parsedMod) ? null : parsedMod,
        duration_label: 'Cena',
        visibility_scope: 'public',
      },
    });
    setAdjTagLabel('');
    setAdjTagMod('');
  }

  async function handleShareClue(promptId: string) {
    if (busyKey) return;
    setBusyKey(`clue_${promptId}`);
    try {
      await api.shareWhisperClue(creds, promptId);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao compartilhar pista.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleClearHistory(
    scope: 'rolls' | 'clues' | 'resolved_prompts' | 'audit' | 'all',
    opts?: { rollId?: string; promptId?: string },
  ) {
    if (!isGm || busyKey) return;
    setBusyKey(`clear_${scope}_${opts?.rollId ?? opts?.promptId ?? 'all'}`);
    try {
      await api.gmClearHistory(creds, scope, opts);
      setClearMenuOpen(false);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao limpar histórico.';
      onError(
        msg.includes('gm_clear_history') || msg.includes('function')
          ? 'Rode a função SQL public.gm_clear_history no Supabase para habilitar a limpeza de históricos.'
          : msg,
      );
    } finally {
      setBusyKey(null);
    }
  }

  const filteredRolls = mergedRolls.filter((r) => {
    if (filter === 'clues') return false;
    if (filter === 'secrets') {
      return r.is_secret || r.visibility_scope !== 'public';
    }
    return true;
  });

  const targetDisplayName = targetPlayerChar
    ? targetPlayerChar.core_data.char_name || targetParticipant?.nick || 'Jogador'
    : targetSceneToken
      ? targetSceneToken.label
      : targetTemplate
        ? targetTemplate.name
        : 'Mestre';

  return (
    <div className="space-y-3">
      {/* === BANDEJA DE DADOS (Controlada pelo Mestre ou Livre quando liberada) === */}
      <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/85 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-300">
            <Dices className="h-4 w-4" />
            {isGm ? 'Controle de Dados (Mestre)' : 'Dados d6'}
          </h3>

          <div className="flex flex-wrap items-center gap-1.5">
            {isGm && (
              <>
                <button
                  type="button"
                  onClick={() => setShowRankHelper((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition ${
                    showRankHelper
                      ? 'border-sky-400 bg-sky-500/15 text-sky-200'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title="Assistente opcional para comparar dois Ranks"
                >
                  <Scale className="h-3 w-3" />
                  Ranks
                </button>

                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleToggleFreeRoll()}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold transition ${
                    room.settings.free_roll_enabled
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500'
                  }`}
                  title="Quando OFF, os jogadores não customizam dados: o Mestre rola ou dispara pedidos prontos"
                >
                  {room.settings.free_roll_enabled ? (
                    <Unlock className="h-3 w-3" />
                  ) : (
                    <Lock className="h-3 w-3" />
                  )}
                  Livre PCs: {room.settings.free_roll_enabled ? 'ON' : 'OFF'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Se for Jogador e Rolagem Livre estiver OFF (ou bloqueado fora do turno): aviso limpo */}
        {!isGm && !canPlayerRollDirect ? (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-3 text-center text-xs text-zinc-400">
            {combatActionBlocked ? (
              <span className="font-semibold text-red-200">
                {combatActionBlockedReason || 'Aguarde seu turno para agir no combate.'}
              </span>
            ) : (
              <>
                O <strong className="text-amber-300">Mestre</strong> controla e customiza as
                rolagens (inclusive no Combate). Fale sua ação na call e use{' '}
                <strong className="text-zinc-200">Pedir Rolagem</strong> abaixo do mapa, ou aguarde
                o Mestre disparar os dados.
              </>
            )}
          </div>
        ) : (
          <>
            {/* Seletor de QUEM ROLA (Mestre escolhe Jogador, Inimigo/NPC da cena, Template ou Eu mesmo) */}
            {isGm && (
              <div className="space-y-1.5 rounded-xl border border-amber-500/25 bg-zinc-950/80 p-2.5 text-xs">
                <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-amber-300">
                  <UserCheck className="h-3.5 w-3.5" />
                  Quem vai rolar? (Mestre escolhe)
                </label>
                <select
                  value={gmRollerRef}
                  onChange={(e) => {
                    setGmRollerRef(e.target.value);
                    setStatKey('manual');
                    setIncludeWoundPenalty(false);
                    setRequestSentMsg(null);
                  }}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 outline-none focus:border-amber-400"
                >
                  <option value="gm_self">Eu (Mestre — rolagem direta)</option>
                  {allCharacters.length > 0 && (
                    <optgroup label="Jogadores (dispara botão de rolar na tela deles)">
                      {allCharacters.map((ch) => {
                        const p = participantsById.get(ch.participant_id);
                        return (
                          <option key={ch.id} value={`player:${ch.participant_id}`}>
                            Jogador: {ch.core_data.char_name || p?.nick || 'PC'}
                            {p ? ` (${p.nick})` : ''}
                          </option>
                        );
                      })}
                    </optgroup>
                  )}
                  {npcEnemyTokens.length > 0 && (
                    <optgroup label="NPCs / Inimigos na Cena (Mestre rola com status)">
                      {npcEnemyTokens.map((tok) => (
                        <option key={tok.id} value={`token:${tok.id}`}>
                          Cena: {tok.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {npcEnemyTemplates.length > 0 && (
                    <optgroup label="Templates do Estúdio (Mestre rola com status)">
                      {npcEnemyTemplates.map((tpl) => (
                        <option key={tpl.id} value={`tpl:${tpl.id}`}>
                          Template: {tpl.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}

            {/* Assistente opcional de comparação de Ranks */}
            {showRankHelper && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5 text-[11px]">
                <span className="font-semibold text-sky-200">Rank:</span>
                <select
                  value={actorRank}
                  onChange={(e) => setActorRank(e.target.value as RankValue)}
                  className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-zinc-100"
                >
                  {ALL_RANKS.map((rk) => (
                    <option key={rk} value={rk}>
                      {rk}
                    </option>
                  ))}
                </select>
                <span className="font-semibold text-sky-200">vs:</span>
                <select
                  value={oppRank}
                  onChange={(e) => setOppRank(e.target.value as RankValue)}
                  className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-zinc-100"
                >
                  {ALL_RANKS.map((rk) => (
                    <option key={rk} value={rk}>
                      {rk}
                    </option>
                  ))}
                </select>
                <span className="text-zinc-300">{rankComparison.reason}</span>
                {rankComparison.comparable && rankComparison.modifier !== 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (rankComparison.modifier > 0) {
                        setRollMode('advantage');
                        setModeAmount(rankComparison.modifier);
                      } else {
                        setRollMode('disadvantage');
                        setModeAmount(Math.abs(rankComparison.modifier));
                      }
                    }}
                    className="ml-auto rounded-lg bg-sky-400 px-2 py-0.5 text-[10px] font-bold text-zinc-950"
                  >
                    Usar {rankComparison.modifier > 0 ? `+${rankComparison.modifier}d` : `${rankComparison.modifier}d`}
                  </button>
                )}
              </div>
            )}

            {/* Status / Template ou Base Manual */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Template de status ou base manual"
                value={effectiveStatKey}
                onChange={(e) => setStatKey(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 outline-none focus:border-amber-400"
              >
                {statChoices.map((sc) => (
                  <option key={sc.key} value={sc.key}>
                    {sc.label}
                  </option>
                ))}
              </select>

              {effectiveStatKey === 'manual' && (
                <div className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">
                  <span className="text-[10px] text-zinc-400">Base:</span>
                  <button
                    type="button"
                    onClick={() => setManualBase((n) => Math.max(0, n - 1))}
                    className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                  >
                    −
                  </button>
                  <span className="font-mono font-bold text-amber-300">{manualBase}d</span>
                  <button
                    type="button"
                    onClick={() => setManualBase((n) => Math.min(rulesConfig.max_dice, n + 1))}
                    className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            {/* Modo Livre (Normal / Vantagem +Nd / Desvantagem −Nd / Piso 2d6 menor) */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/75 p-2 text-[11px]">
              <div className="inline-flex flex-wrap rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
                {(
                  [
                    ['normal', 'Normal'],
                    ['advantage', 'Vantagem'],
                    ['disadvantage', 'Desvantagem'],
                    ['force_lowest', `${rulesConfig.min_lowest_dice}d6 menor`],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRollMode(m)}
                    className={`rounded-md px-2 py-1 text-[11px] font-bold transition ${
                      rollMode === m
                        ? m === 'advantage'
                          ? 'bg-emerald-400 text-zinc-950'
                          : m === 'disadvantage' || m === 'force_lowest'
                            ? 'bg-red-400 text-zinc-950'
                            : 'bg-amber-400 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {(rollMode === 'advantage' || rollMode === 'disadvantage') && (
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setModeAmount(n)}
                      className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold transition ${
                        modeAmount === n
                          ? rollMode === 'advantage'
                            ? 'bg-emerald-500 text-zinc-950'
                            : 'bg-red-500 text-zinc-950'
                          : 'border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {rollMode === 'advantage' ? `+${n}d` : `−${n}d`}
                    </button>
                  ))}
                </div>
              )}

              {rollMode !== 'force_lowest' && (
                <div className="ml-auto inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-0.5">
                  <span className="text-[10px] text-zinc-400">Extra:</span>
                  <button
                    type="button"
                    onClick={() => setExtraMod((v) => Math.max(-6, v - 1))}
                    className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                  >
                    −
                  </button>
                  <span className="font-mono font-bold text-zinc-100">
                    {extraMod > 0 ? `+${extraMod}d` : `${extraMod}d`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setExtraMod((v) => Math.min(6, v + 1))}
                    className="px-1 font-bold text-zinc-300 hover:text-amber-300"
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            {/* Nota curta OPCIONAL (falam em call, só preenche se quiser) */}
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Nota curta opcional (pode deixar vazio e falar na call)..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-1.5 text-[11px] text-zinc-200 outline-none focus:border-amber-400"
            />

            {/* Modificadores opcionais (Ferimento / Tags / Combo / Secreto) + Botão Disparo */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {activeWoundPenalty < 0 && (
                <button
                  type="button"
                  onClick={() => setIncludeWoundPenalty((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold transition ${
                    includeWoundPenalty
                      ? 'border-red-400 bg-red-500/20 text-red-200'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500'
                  }`}
                >
                  <HeartPulse className="h-3 w-3" />
                  Ferimento ({activeWoundPenalty}d) {includeWoundPenalty ? '✓' : ''}
                </button>
              )}

              {applicableModTags.map((tag) => {
                const active = selectedTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() =>
                      setSelectedTagIds((prev) =>
                        prev.includes(tag.id)
                          ? prev.filter((id) => id !== tag.id)
                          : [...prev, tag.id],
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition ${
                      active
                        ? 'border-purple-400 bg-purple-500/20 text-purple-200'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500'
                    }`}
                  >
                    <Tag className="h-2.5 w-2.5" />
                    {tag.label} ({Number(tag.dice_mod) > 0 ? `+${tag.dice_mod}d` : `${tag.dice_mod}d`})
                  </button>
                );
              })}

              {comboState.active && rollMode !== 'force_lowest' && (
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-purple-500/40 bg-purple-500/15 px-2.5 py-0.5 font-semibold text-purple-200">
                  <input
                    type="checkbox"
                    checked={useCombo}
                    onChange={(e) => setUseCombo(e.target.checked)}
                    className="h-3 w-3 accent-purple-400"
                  />
                  Combo (+{comboState.bonus_dice}d)
                </label>
              )}

              {isGm && (
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 font-semibold text-sky-200">
                  <input
                    type="checkbox"
                    checked={isSecretRoll}
                    onChange={(e) => setIsSecretRoll(e.target.checked)}
                    className="h-3 w-3 accent-sky-400"
                  />
                  <EyeOff className="h-3 w-3" />
                  {isRequestingPlayerRoll ? 'Só GM / Cego' : 'Só GM'}
                </label>
              )}

              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 font-mono text-xs font-bold text-amber-300">
                  {poolPreview.isLowestMode
                    ? `${poolPreview.diceToRoll}d6 menor`
                    : `${poolPreview.diceToRoll}d6`}
                </span>

                {isRequestingPlayerRoll ? (
                  <>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleTriggerRollOrRequest(true)}
                      className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-zinc-950 transition hover:bg-amber-300 disabled:opacity-40"
                      title="Você (Mestre) roda agora para este jogador"
                    >
                      {busyKey === 'roll' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Dices className="h-3.5 w-3.5" />
                      )}
                      Rolar Agora
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleTriggerRollOrRequest(false)}
                      className="inline-flex items-center gap-1 rounded-xl border border-sky-400/50 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
                      title="Envia estes dados prontos para o jogador apenas clicar em Rolar"
                    >
                      {busyKey === 'req_roll' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Mandar p/ {targetDisplayName}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleTriggerRollOrRequest(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-1.5 text-xs font-black text-zinc-950 transition hover:bg-amber-300 disabled:opacity-40"
                  >
                    {busyKey === 'roll' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Dices className="h-3.5 w-3.5" />
                    )}
                    Rolar
                  </button>
                )}
              </div>
            </div>

            {requestSentMsg && (
              <p className="text-[11px] font-semibold text-emerald-300">{requestSentMsg}</p>
            )}
          </>
        )}
      </section>

      {/* === FEED UNIFICADO === */}
      <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/75 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2">
          <h3 className="text-xs font-black uppercase tracking-wide text-zinc-300">
            Histórico de Rolagens & Pistas
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
              {(
                [
                  ['all', 'Tudo'],
                  ['rolls', `Dados (${mergedRolls.length})`],
                  ['clues', `Pistas (${visibleClues.length})`],
                  ['secrets', 'Segredos'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilter(k)}
                  className={`rounded-md px-2 py-0.5 font-semibold transition ${
                    filter === k
                      ? 'bg-zinc-800 text-amber-300'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {isGm && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setClearMenuOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                  clearMenuOpen
                    ? 'border-red-400 bg-red-500/20 text-red-200'
                    : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-red-500/50 hover:text-red-300'
                }`}
                title="Apagar históricos mutáveis (dados, pistas, logs)"
              >
                <Trash2 className="h-3 w-3" />
                Limpar
              </button>
            )}
          </div>
        </div>

        {/* Painel rápido de limpeza de históricos (só GM) */}
        {isGm && clearMenuOpen && (
          <div className="space-y-2 rounded-xl border border-red-500/35 bg-red-500/5 p-2.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-red-200">
                Apagar históricos (fichas, tokens, marcas e segredos ativos não são afetados)
              </span>
              <button
                type="button"
                onClick={() => setClearMenuOpen(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleClearHistory('rolls')}
                className="rounded-lg border border-red-500/40 bg-zinc-950 px-2.5 py-1 text-[10px] font-bold text-red-200 hover:bg-red-500/20 disabled:opacity-40"
              >
                Apagar Rolagens ({mergedRolls.length})
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleClearHistory('clues')}
                className="rounded-lg border border-red-500/40 bg-zinc-950 px-2.5 py-1 text-[10px] font-bold text-red-200 hover:bg-red-500/20 disabled:opacity-40"
              >
                Apagar Pistas ({visibleClues.length})
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleClearHistory('resolved_prompts')}
                className="rounded-lg border border-red-500/40 bg-zinc-950 px-2.5 py-1 text-[10px] font-bold text-red-200 hover:bg-red-500/20 disabled:opacity-40"
              >
                Apagar Pedidos Encerrados
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleClearHistory('audit')}
                className="rounded-lg border border-red-500/40 bg-zinc-950 px-2.5 py-1 text-[10px] font-bold text-red-200 hover:bg-red-500/20 disabled:opacity-40"
              >
                Apagar Logs/Undo
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleClearHistory('all')}
                className="ml-auto rounded-lg bg-red-500 px-2.5 py-1 text-[10px] font-black text-white hover:bg-red-400 disabled:opacity-40"
              >
                Limpar Tudo
              </button>
            </div>
          </div>
        )}

        {/* Pistas Sussurradas */}
        {(filter === 'all' || filter === 'clues') && visibleClues.length > 0 && (
          <div className="space-y-1.5">
            {visibleClues.slice(0, filter === 'clues' ? 30 : 3).map((clue) => {
              const pl = clue.payload as { title?: string; text?: string };
              return (
                <article
                  key={clue.id}
                  className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-amber-200">
                        {pl.title || 'Pista Sussurrada'}
                        {clue.is_shared && (
                          <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] uppercase text-emerald-300">
                            Compartilhada
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-zinc-200">{pl.text}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {!clue.is_shared && (isGm || clue.target_participant_id === me.id) && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleShareClue(clue.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-zinc-950 px-2 py-1 text-[10px] font-bold text-amber-300 hover:bg-amber-400 hover:text-zinc-950"
                        >
                          <Share2 className="h-3 w-3" />
                          Revelar à Mesa
                        </button>
                      )}
                      {isGm && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleClearHistory('clues', { promptId: clue.id })}
                          className="rounded-lg border border-zinc-800 bg-zinc-950 p-1 text-zinc-500 hover:border-red-500/50 hover:text-red-300"
                          title="Apagar esta pista do histórico"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Retornos privados recentes */}
        {(filter === 'all' || filter === 'secrets') && resolvedSecretFeedback.length > 0 && (
          <div className="space-y-1.5">
            {resolvedSecretFeedback
              .slice(0, filter === 'secrets' ? 12 : 3)
              .map((pr) => {
                const pl = pr.payload as Record<string, unknown>;
                const isItem = pr.kind === 'item_granted';
                const itemObj = pl.item as { name?: string; note?: string } | undefined;
                return (
                  <article
                    key={pr.id}
                    className={`rounded-xl border px-3 py-2 text-[11px] ${
                      pr.status === 'denied'
                        ? 'border-red-500/35 bg-red-500/10 text-red-200'
                        : 'border-sky-500/35 bg-sky-500/10 text-sky-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-bold">
                        <EyeOff className="h-3 w-3" />
                        {isItem
                          ? `Item recebido${pl.silent ? ' (silencioso)' : ''}: ${itemObj?.name ?? 'Item'}`
                          : `Ação Secreta (${pr.status === 'denied' ? 'Negada' : 'Aprovada'}): ${String(pl.title ?? '')}`}
                      </span>
                      <span className="text-[10px] opacity-70">Privado</span>
                    </div>
                    {typeof pl.justification === 'string' && pl.justification && (
                      <p className="mt-0.5 text-zinc-200">Mestre: {pl.justification}</p>
                    )}
                    {isItem && itemObj?.note && (
                      <p className="mt-0.5 text-zinc-300">{itemObj.note}</p>
                    )}
                  </article>
                );
              })}
          </div>
        )}

        {/* Lista de Rolagens */}
        {filter !== 'clues' && (
          <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
            {filteredRolls.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">
                Nenhuma rolagem registrada ainda nesta categoria.
              </p>
            ) : (
              filteredRolls.map((roll) => {
                const meta = getTierMeta(roll.tier, rulesConfig);
                const toneClasses =
                  meta.tone === 'crit'
                    ? 'border-amber-400/70 bg-amber-500/10'
                    : meta.tone === 'success'
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : meta.tone === 'warning'
                        ? 'border-amber-500/35 bg-zinc-950/80'
                        : meta.tone === 'danger'
                          ? 'border-red-500/40 bg-red-500/5'
                          : 'border-sky-500/35 bg-sky-500/5';

                const badgeClasses =
                  meta.tone === 'crit'
                    ? 'bg-amber-400 text-zinc-950'
                    : meta.tone === 'success'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : meta.tone === 'warning'
                        ? 'bg-amber-500/20 text-amber-200'
                        : meta.tone === 'danger'
                          ? 'bg-red-500/20 text-red-200'
                          : 'bg-sky-500/20 text-sky-200';

                const canSpendKakugo =
                  myCharacter !== null &&
                  myCharacter.kakugo >= 1 &&
                  rulesConfig.kakugo_upgrade_enabled &&
                  roll.actor_participant_id === me.id &&
                  (roll.tier === 'fail' || roll.tier === 'partial') &&
                  roll.visibility_scope !== 'gm_only';

                const isAdjOpen = adjudicatingRollId === roll.id;

                return (
                  <article
                    key={roll.id}
                    className={`space-y-2 rounded-xl border p-3 text-xs ${toneClasses}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-zinc-100">
                            {typeof roll.context?.on_behalf_of_name === 'string' &&
                            roll.context.on_behalf_of_name
                              ? roll.context.on_behalf_of_name
                              : roll.actor_name}
                          </span>
                          {typeof roll.context?.on_behalf_of_name === 'string' &&
                            roll.context.on_behalf_of_name && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                                via Mestre
                              </span>
                            )}
                          {roll.action_intent && (
                            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
                              {INTENT_LABELS[roll.action_intent] ?? roll.action_intent}
                            </span>
                          )}
                          {roll.stat_used && (
                            <span className="text-[11px] text-zinc-400">• {roll.stat_used}</span>
                          )}
                          {(roll.is_secret || roll.visibility_scope !== 'public') && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-200">
                              <EyeOff className="h-2.5 w-2.5" />
                              {roll.visibility_scope === 'gm_only' ? 'Cega / Só GM' : 'Secreta'}
                            </span>
                          )}
                          {roll.combo_used && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-purple-500/20 px-1.5 py-0.5 text-[9px] font-bold text-purple-200">
                              <Sparkles className="h-2.5 w-2.5" />
                              Combo
                            </span>
                          )}
                        </div>
                        {(roll.action_description || roll.label) && (
                          <p className="mt-0.5 text-[11px] text-zinc-300">
                            {roll.action_description || roll.label}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${badgeClasses}`}>
                          {meta.label}
                        </span>
                        {isGm && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleClearHistory('rolls', { rollId: roll.id })}
                            className="rounded-md border border-zinc-800 bg-zinc-950/80 p-1 text-zinc-500 hover:border-red-500/50 hover:text-red-300"
                            title="Apagar esta rolagem do histórico"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Dados */}
                    {roll.dice_values.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {roll.dice_values.map((val, idx) => (
                          <span
                            key={idx}
                            className={`flex h-7 w-7 items-center justify-center rounded-lg border font-mono text-xs font-black ${
                              val === 6
                                ? 'border-amber-300 bg-amber-400 text-zinc-950'
                                : val === roll.result_value
                                  ? 'border-zinc-400 bg-zinc-800 text-white'
                                  : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                            }`}
                          >
                            {val}
                          </span>
                        ))}
                        <span className="ml-1 font-mono text-[11px] text-zinc-400">
                          {roll.is_lowest_mode ? 'Menor' : 'Maior'}:{' '}
                          <strong className="text-zinc-100">{roll.result_value ?? '?'}</strong>
                        </span>
                      </div>
                    )}

                    {/* Kakugo / Complicação / Nota */}
                    {roll.kakugo_spent > 0 && (
                      <p className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1 text-[11px] text-purple-200">
                        <strong className="inline-flex items-center gap-1">
                          <Flame className="h-3 w-3" />
                          Kakugo (+{roll.kakugo_spent} faixa):
                        </strong>{' '}
                        {roll.kakugo_reason || 'Narrado em call'}
                      </p>
                    )}

                    {roll.complication_picked && (
                      <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200">
                        <strong className="inline-flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3" />
                          Complicação (4–5):
                        </strong>{' '}
                        {roll.complication_picked}
                      </p>
                    )}

                    {roll.gm_adjudication_note && (
                      <p className="rounded-lg border border-zinc-700 bg-zinc-950/70 px-2.5 py-1 text-[11px] text-zinc-200">
                        <strong className="text-amber-300">Arbitragem do Mestre:</strong>{' '}
                        {roll.gm_adjudication_note}
                      </p>
                    )}

                    {/* Ações no card: Kakugo (opcional escrever) + Arbitrar (GM) */}
                    {(canSpendKakugo || isGm) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {canSpendKakugo &&
                          (kakugoRollId === roll.id ? (
                            <div className="flex w-full flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={kakugoReason}
                                onChange={(e) => setKakugoReason(e.target.value)}
                                placeholder="Nota opcional (ou narre na call)..."
                                className="min-w-0 flex-1 rounded-lg border border-purple-500/50 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-100 outline-none"
                              />
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() => void handleUpgradeRollKakugo(roll.id)}
                                className="rounded-lg bg-purple-500 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-40"
                              >
                                Confirmar (-1)
                              </button>
                              <button
                                type="button"
                                onClick={() => setKakugoRollId(null)}
                                className="text-[11px] text-zinc-400 hover:text-white"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setKakugoReason('');
                                setKakugoRollId(roll.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-purple-500/40 bg-purple-500/15 px-2.5 py-1 text-[11px] font-bold text-purple-200 hover:bg-purple-500/25"
                            >
                              <Flame className="h-3 w-3" />
                              Gastar 1 Kakugo ({roll.tier === 'fail' ? '→ 4–5' : '→ 6'})
                            </button>
                          ))}

                        {isGm && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isAdjOpen) {
                                setAdjudicatingRollId(null);
                              } else {
                                setAdjudicatingRollId(roll.id);
                                setAdjNote(roll.gm_adjudication_note || '');
                              }
                            }}
                            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[10px] font-bold text-amber-300 hover:border-amber-400"
                          >
                            <Gavel className="h-3 w-3" />
                            Arbitrar (GM)
                            {isAdjOpen ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Painel expandido de Arbitragem do Mestre */}
                    {isGm && isAdjOpen && (
                      <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-zinc-950/90 p-2.5 text-[11px]">
                        <div className="space-y-1">
                          <span className="block text-[10px] font-bold uppercase text-amber-300">
                            Cardápio das 6 Complicações (4–5 ou livre)
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {SIX_COMPLICATIONS.map((comp) => (
                              <button
                                key={comp}
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void handleQuickAdjudicate(roll, { complication_picked: comp })
                                }
                                className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                                  roll.complication_picked === comp
                                    ? 'border-amber-400 bg-amber-400 text-zinc-950'
                                    : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-amber-400'
                                }`}
                              >
                                {comp}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800 pt-2">
                          <select
                            value={adjTargetRef}
                            onChange={(e) => setAdjTargetRef(e.target.value)}
                            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-200"
                          >
                            <option value="">Alvo p/ dano ou tag...</option>
                            {adjudicationTargets.map((t) => (
                              <option key={t.value} value={t.value}>
                                {t.label}
                              </option>
                            ))}
                          </select>

                          {(
                            [
                              ['light', '+ Leve', 'text-amber-300 border-amber-500/40'],
                              ['moderate', '+ Mod.', 'text-orange-300 border-orange-500/40'],
                              ['severe', '+ Grave', 'text-red-300 border-red-500/40'],
                            ] as const
                          ).map(([sev, lbl, cls]) => (
                            <button
                              key={sev}
                              type="button"
                              disabled={!adjTargetRef || busyKey !== null}
                              onClick={() => void handleApplyWoundFromAdjudicate(roll, sev)}
                              className={`rounded-lg border bg-zinc-900 px-2 py-1 text-[10px] font-bold disabled:opacity-35 ${cls}`}
                            >
                              {lbl}
                            </button>
                          ))}

                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleQuickAdjudicate(roll, { tension_delta: 1 })}
                            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/20"
                          >
                            +1 Tensão
                          </button>

                          {roll.kakugo_spent > 0 && roll.actor_participant_id && (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void handleQuickAdjudicate(roll, {
                                  refund_kakugo_participant_id:
                                    roll.actor_participant_id ?? undefined,
                                })
                              }
                              className="rounded-lg border border-purple-500/40 bg-purple-500/10 px-2 py-1 text-[10px] font-bold text-purple-200"
                            >
                              Devolver 1 Kakugo
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800 pt-2">
                          <input
                            type="text"
                            value={adjTagLabel}
                            onChange={(e) => setAdjTagLabel(e.target.value)}
                            placeholder="+ Tag Narrativa (ex.: Parede, Atordoado)..."
                            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-purple-400"
                          />
                          <input
                            type="number"
                            min={-4}
                            max={4}
                            value={adjTagMod}
                            onChange={(e) => setAdjTagMod(e.target.value)}
                            placeholder="±d6"
                            className="w-14 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none"
                          />
                          <button
                            type="button"
                            disabled={!adjTagLabel.trim() || busyKey !== null}
                            onClick={() => void handleCreateTagFromAdjudicate(roll)}
                            className="rounded-lg bg-purple-500 px-2.5 py-1 text-[10px] font-bold text-white disabled:opacity-40"
                          >
                            + Tag
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5 border-t border-zinc-800 pt-2">
                          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                          <input
                            type="text"
                            value={adjNote}
                            onChange={(e) => setAdjNote(e.target.value)}
                            placeholder="Nota opcional do Mestre..."
                            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
                          />
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleQuickAdjudicate(roll, { note: adjNote })}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[10px] font-bold text-zinc-950"
                          >
                            <Check className="h-3 w-3" />
                            Salvar
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
}
