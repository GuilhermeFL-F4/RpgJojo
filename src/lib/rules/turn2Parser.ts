import type {
  CharacterCoreData,
  CharacterOptionalData,
  RankValue,
  ReflexDamage,
  RoomRulesConfig,
  StandStatKey,
  StandStats,
  SubStandData,
  TacticalApplication,
  ZoneKey,
} from '../../types';
import { getBaseDamage } from './wounds';

export interface Turn2ParseResult {
  corePatch: Partial<CharacterCoreData>;
  optionalPatch: Partial<CharacterOptionalData>;
  detectedKakugo: number | null;
  detectedFields: string[];
  missingRequired: string[];
  warnings: string[];
  rawSections: Record<string, string>;
}

const SECTION_ALIASES: Array<{ key: string; patterns: string[] }> = [
  { key: 'identificacao', patterns: ['IDENTIFICACAO', 'DADOS GERAIS', 'FICHA'] },
  { key: 'perfil_usuario', patterns: ['PERFIL DO USUARIO', 'USUARIO'] },
  { key: 'essencia', patterns: ['ESSENCIA DA ALMA', 'ESSENCIA'] },
  { key: 'aparencia', patterns: ['APARENCIA & SIMBOLISMO', 'APARENCIA E SIMBOLISMO', 'APARENCIA'] },
  { key: 'habilidade', patterns: ['HABILIDADE PRINCIPAL', 'HABILIDADE DO STAND', 'PODER PRINCIPAL'] },
  { key: 'sub_stand', patterns: ['SUB-STAND', 'SUBSTAND', 'ATOS', 'REQUIEM', 'EVOLUCAO'] },
  { key: 'aplicacoes', patterns: ['APLICACOES TATICAS', 'USO TATICO', 'COMBOS'] },
  { key: 'falha_tragica', patterns: ['FALHA TRAGICA', 'DEFEITO TRAGICO', 'FRAQUEZA MORAL'] },
  { key: 'status', patterns: ['STATUS OFICIAIS', 'STATUS DO STAND', 'ATRIBUTOS DO STAND', 'STATUS'] },
];

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function cleanLine(value: string): string {
  return value
    .replace(/^\s*[-*•>+]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .trim();
}

function normalizeHeaderCandidate(line: string): string {
  return stripAccents(
    line
      .replace(/^#+\s*/, '')
      .replace(/^\d+[\).\s-]+/, '')
      .replace(/[*_`[\]()]/g, '')
      .replace(/[:—–-]+$/g, '')
      .trim(),
  ).toUpperCase();
}

function detectSectionKey(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const isMarkedHeader =
    /^#{1,4}\s+/.test(trimmed) ||
    /^\*\*[^*]{3,60}\*\*:?$/.test(trimmed) ||
    /^[A-ZÀ-Ú0-9\s&/()-]{4,45}:?$/.test(trimmed);

  if (!isMarkedHeader) return null;

  const normalized = normalizeHeaderCandidate(trimmed);
  for (const section of SECTION_ALIASES) {
    if (section.patterns.some((p) => normalized === p || normalized.startsWith(`${p} `))) {
      return section.key;
    }
  }

  return null;
}

function splitIntoSections(rawText: string): Record<string, string> {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const sections: Record<string, string[]> = { _root: [] };
  let current = '_root';

  for (const line of lines) {
    const detected = detectSectionKey(line);
    if (detected) {
      current = detected;
      if (!sections[current]) sections[current] = [];
      continue;
    }
    sections[current].push(line);
  }

  const out: Record<string, string> = {};
  for (const [k, arr] of Object.entries(sections)) {
    out[k] = arr.join('\n').trim();
  }
  return out;
}

function findFieldValue(text: string, labels: string[]): string | null {
  const lines = text.split('\n');
  const normalizedLabels = labels.map((l) => stripAccents(l).toLowerCase());

  for (const raw of lines) {
    const line = cleanLine(raw);
    const sepIdx = line.indexOf(':');
    if (sepIdx === -1) continue;

    const keyPart = stripAccents(line.slice(0, sepIdx)).toLowerCase().trim();
    const valPart = line.slice(sepIdx + 1).trim();

    if (
      normalizedLabels.some(
        (lbl) => keyPart === lbl || keyPart.startsWith(`${lbl} `) || keyPart.startsWith(`${lbl}(`),
      )
    ) {
      if (valPart) return valPart;
    }
  }

  return null;
}

function normalizeRank(raw: string): { rank: RankValue; anchor?: string } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const anchorMatch = cleaned.match(/\(([^)]+)\)/) ?? cleaned.match(/[—–-]\s*(.+)$/);
  const anchor = anchorMatch ? anchorMatch[1].trim() : undefined;

  const head = stripAccents(cleaned.split(/[\s(—–-]/)[0]).toUpperCase();

  if (head === 'A' || head === 'B' || head === 'C' || head === 'D' || head === 'E') {
    return { rank: head, anchor };
  }
  if (head === 'Ø' || head === 'O/' || head === '0' || head === 'NENHUM' || head === 'NULO') {
    return { rank: 'Ø', anchor };
  }
  if (head === '∞' || head === 'INFINITO' || head === 'INF') {
    return { rank: '∞', anchor };
  }
  if (head === '?' || head === 'OCULTO' || head === 'DESCONHECIDO') {
    return { rank: '?', anchor };
  }

  return null;
}

function normalizeZone(raw: string | null): ZoneKey | null {
  if (!raw) return null;
  const n = stripAccents(raw).toLowerCase();
  if (n.includes('colado') || n.includes('2m') || n.includes('corpo a corpo')) return 'colado';
  if (n.includes('perto') || n.includes('10m') || n.includes('curto')) return 'perto';
  if (n.includes('medio') || n.includes('50m')) return 'medio';
  if (n.includes('longe') || n.includes('km') || n.includes('longo') || n.includes('100m')) return 'longe';
  return null;
}

function normalizeReflexDamage(raw: string | null): ReflexDamage | null {
  if (!raw) return null;
  const n = stripAccents(raw).toLowerCase();
  if (n.includes('parcial') || n.includes('reduz') || n.includes('metade')) return 'parcial';
  if (n.includes('nao') || n.includes('nenhum') || n.includes('imune')) return 'nao';
  if (n.includes('sim') || n.includes('1:1') || n.includes('total')) return 'sim';
  return null;
}

function parseStandStatsBlock(blockText: string): {
  stats: Partial<StandStats>;
  anchors: Partial<Record<StandStatKey, string>>;
} {
  const mapping: Array<{ key: StandStatKey; labels: string[] }> = [
    { key: 'poder', labels: ['poder destrutivo', 'poder'] },
    { key: 'velocidade', labels: ['velocidade'] },
    { key: 'alcance', labels: ['alcance'] },
    { key: 'durabilidade', labels: ['durabilidade', 'resistencia'] },
    { key: 'precisao', labels: ['precisao'] },
    { key: 'potencial', labels: ['potencial de desenvolvimento', 'potencial'] },
  ];

  const stats: Partial<StandStats> = {};
  const anchors: Partial<Record<StandStatKey, string>> = {};

  for (const item of mapping) {
    const val = findFieldValue(blockText, item.labels);
    if (!val) continue;
    const parsed = normalizeRank(val);
    if (!parsed) continue;
    stats[item.key] = parsed.rank;
    if (parsed.anchor) {
      anchors[item.key] = parsed.anchor;
    }
  }

  return { stats, anchors };
}

function parseHumanStats(text: string): { fisico: number; mente: number; presenca: number } | null {
  const norm = stripAccents(text).toLowerCase();
  const fMatch = norm.match(/fisico\s*[:=]\s*([0-9]+)/);
  const mMatch = norm.match(/mente\s*[:=]\s*([0-9]+)/);
  const pMatch = norm.match(/presenca\s*[:=]\s*([0-9]+)/);

  if (!fMatch || !mMatch || !pMatch) return null;

  return {
    fisico: Number(fMatch[1]),
    mente: Number(mMatch[1]),
    presenca: Number(pMatch[1]),
  };
}

function parseTacticalApplications(text: string): TacticalApplication[] {
  if (!text) return [];
  const items: TacticalApplication[] = [];
  const lines = text.split('\n').map(cleanLine).filter(Boolean);

  for (const line of lines) {
    const stripped = line.replace(/^\d+[\).\s-]+/, '').trim();
    if (!stripped) continue;

    const sep = stripped.indexOf(':');
    if (sep !== -1 && sep < 60) {
      items.push({
        title: stripped.slice(0, sep).trim(),
        description: stripped.slice(sep + 1).trim(),
      });
    } else {
      items.push({
        title: `Aplicação ${items.length + 1}`,
        description: stripped,
      });
    }

    if (items.length >= 3) break;
  }

  return items;
}

/**
 * Parser resiliente da saída do Arquiteto de Stands (Turno 2).
 * Nunca lança erro em texto malformado e sempre devolve detectedFields + missingRequired
 * para abrir a tela de revisão editável antes de salvar no Supabase.
 */
export function parseTurn2Output(
  rawText: string,
  rules?: Partial<RoomRulesConfig> | null,
): Turn2ParseResult {
  const humanMin = rules?.human_stats_min ?? 0;
  const humanMax = rules?.human_stats_max ?? 4;
  const humanSum = rules?.human_stats_sum ?? 6;
  const initKakugoMax = rules?.initial_kakugo_max ?? 1;

  const normalizedRaw = rawText.replace(/\r\n/g, '\n').trim();
  const rawSections = splitIntoSections(normalizedRaw);
  const idScope = [rawSections.identificacao, rawSections._root].filter(Boolean).join('\n');
  const fullFallback = normalizedRaw;

  const detectedFields: string[] = [];
  const warnings: string[] = [];
  const corePatch: Partial<CharacterCoreData> = {};
  const optionalPatch: Partial<CharacterOptionalData> = {};

  const mark = (field: string) => {
    if (!detectedFields.includes(field)) detectedFields.push(field);
  };

  // Identificação obrigatória
  const charName = findFieldValue(idScope, ['nome do personagem', 'personagem', 'usuario', 'nome']);
  if (charName) {
    corePatch.char_name = charName;
    mark('char_name');
  }

  const standName = findFieldValue(fullFallback, ['nome do stand', 'stand']);
  if (standName) {
    corePatch.stand_name = standName;
    mark('stand_name');
  }

  const morphology = findFieldValue(fullFallback, ['morfologia / classe', 'morfologia', 'classe', 'tipo']);
  if (morphology) {
    corePatch.morphology = morphology;
    mark('morphology');
  }

  const era = findFieldValue(fullFallback, ['era', 'parte']);
  if (era) {
    corePatch.era = era;
    mark('era');
  }

  const maxZoneRaw = findFieldValue(fullFallback, ['zona maxima', 'alcance maximo', 'zona']);
  const maxZone = normalizeZone(maxZoneRaw);
  if (maxZone) {
    corePatch.max_zone = maxZone;
    mark('max_zone');
  } else if (maxZoneRaw) {
    warnings.push(`Não foi possível normalizar Zona Máxima ("${maxZoneRaw}"). Escolha manualmente.`);
  }

  const reflexRaw = findFieldValue(fullFallback, ['dano reflexo', 'reflexo de dano', 'reflexo']);
  const reflex = normalizeReflexDamage(reflexRaw);
  if (reflex) {
    corePatch.reflex_damage = reflex;
    mark('reflex_damage');
  }

  const humanStats = parseHumanStats(idScope) ?? parseHumanStats(fullFallback);
  if (humanStats) {
    corePatch.human_stats = humanStats;
    mark('human_stats');
    const values = [humanStats.fisico, humanStats.mente, humanStats.presenca];
    if (values.some((v) => v < humanMin || v > humanMax)) {
      warnings.push(
        `Há atributos humanos fora do limite desta sala (${humanMin} a ${humanMax}). Ajuste na revisão.`,
      );
    }
    const sum = humanStats.fisico + humanStats.mente + humanStats.presenca;
    if (sum !== humanSum) {
      warnings.push(`Atributos humanos detectados somam ${sum} (esperado: ${humanSum}). Ajuste na revisão.`);
    }
  }

  let detectedKakugo: number | null = null;
  const kakugoRaw = findFieldValue(fullFallback, ['kakugo inicial', 'kakugo']);
  if (kakugoRaw) {
    const kMatch = kakugoRaw.match(/[0-9]+/);
    if (kMatch) {
      detectedKakugo = Math.min(initKakugoMax, Math.max(0, Number(kMatch[0])));
      mark('kakugo');
    }
  }

  // Status oficiais (prioriza seção própria para não confundir com Sub-Stand)
  const statusSource = rawSections.status || idScope || fullFallback;
  const mainStatsParsed = parseStandStatsBlock(statusSource);
  if (Object.keys(mainStatsParsed.stats).length > 0) {
    corePatch.stats = {
      poder: mainStatsParsed.stats.poder ?? 'C',
      velocidade: mainStatsParsed.stats.velocidade ?? 'C',
      alcance: mainStatsParsed.stats.alcance ?? 'D',
      durabilidade: mainStatsParsed.stats.durabilidade ?? 'C',
      precisao: mainStatsParsed.stats.precisao ?? 'C',
      potencial: mainStatsParsed.stats.potencial ?? 'B',
    };
    corePatch.stat_anchors = mainStatsParsed.anchors;
    mark('stats');

    if (mainStatsParsed.stats.poder) {
      corePatch.base_damage = getBaseDamage(mainStatsParsed.stats.poder);
      mark('base_damage');
    }
  }

  // Habilidade Principal
  const abilityBlock = rawSections.habilidade || '';
  const abilityName = findFieldValue(abilityBlock || fullFallback, [
    'nome da habilidade',
    'habilidade principal',
    'titulo da habilidade',
  ]);
  if (abilityName) {
    corePatch.main_ability_name = abilityName;
    mark('main_ability_name');
  }

  const abilitySummary =
    findFieldValue(abilityBlock || fullFallback, ['premissa', 'resumo', 'efeito principal', 'descricao']) ||
    abilityBlock ||
    null;
  if (abilitySummary) {
    corePatch.main_ability_summary = abilitySummary.trim();
    mark('main_ability_summary');
  }

  const trigger = findFieldValue(abilityBlock || fullFallback, ['gatilho', 'ativacao', 'condicao']);
  if (trigger) {
    optionalPatch.trigger = trigger;
    mark('trigger');
  }
  const limits = findFieldValue(abilityBlock || fullFallback, ['limites', 'restricoes', 'custo']);
  if (limits) {
    optionalPatch.limits = limits;
    mark('limits');
  }

  // Campos opcionais
  const optMap: Array<{ key: keyof CharacterOptionalData; labels: string[] }> = [
    { key: 'age', labels: ['idade'] },
    { key: 'occupation', labels: ['ocupacao', 'profissao'] },
    { key: 'mannerism', labels: ['maneirismo', 'tique'] },
    { key: 'edge_asset', labels: ['trunfo pratico', 'trunfo'] },
    { key: 'goal_secret', labels: ['objetivo / segredo', 'objetivo', 'segredo'] },
    { key: 'contacts', labels: ['contatos', 'aliados'] },
    { key: 'musical_reference', labels: ['referencia musical', 'musica', 'referencia'] },
    { key: 'stand_cry', labels: ['stand cry', 'grito'] },
  ];

  for (const item of optMap) {
    const val = findFieldValue(fullFallback, item.labels);
    if (val) {
      optionalPatch[item.key] = val;
      mark(String(item.key));
    }
  }

  if (rawSections.perfil_usuario) {
    optionalPatch.user_profile = rawSections.perfil_usuario;
    mark('user_profile');
  }
  if (rawSections.essencia) {
    optionalPatch.soul_essence = rawSections.essencia;
    mark('soul_essence');
  }
  if (rawSections.aparencia) {
    optionalPatch.appearance = rawSections.aparencia;
    mark('appearance');
  }
  if (rawSections.falha_tragica) {
    optionalPatch.tragic_flaw = rawSections.falha_tragica;
    mark('tragic_flaw');
  }

  if (rawSections.aplicacoes) {
    const apps = parseTacticalApplications(rawSections.aplicacoes);
    if (apps.length > 0) {
      optionalPatch.tactical_applications = apps;
      mark('tactical_applications');
    }
  }

  if (rawSections.sub_stand) {
    const subParsed = parseStandStatsBlock(rawSections.sub_stand);
    const subName =
      findFieldValue(rawSections.sub_stand, ['nome', 'sub-stand', 'ato', 'requiem']) ?? 'Sub-Stand';
    const subData: SubStandData = {
      name: subName,
      summary: rawSections.sub_stand,
      ...(Object.keys(subParsed.stats).length > 0 ? { stats: subParsed.stats } : {}),
    };
    optionalPatch.sub_stand = subData;
    mark('sub_stand');
  }

  // Checa obrigatórios ausentes para destacar em amarelo na tela de revisão
  const missingRequired: string[] = [];
  if (!corePatch.char_name) missingRequired.push('Nome do Personagem');
  if (!corePatch.human_stats) missingRequired.push('Atributos Humanos (Físico/Mente/Presença)');
  if (!corePatch.stand_name) missingRequired.push('Nome do Stand');
  if (!corePatch.morphology) missingRequired.push('Morfologia / Classe');
  if (!corePatch.max_zone) missingRequired.push('Zona Máxima');
  if (!corePatch.reflex_damage) missingRequired.push('Dano Reflexo');
  if (!corePatch.stats) missingRequired.push('6 Status Oficiais');
  if (!corePatch.main_ability_summary) missingRequired.push('Resumo da Habilidade Principal');

  if (detectedFields.length === 0) {
    warnings.push('Nenhum bloco padrão foi reconhecido. Confira se o texto está no formato do Turno 2.');
  }

  return {
    corePatch,
    optionalPatch,
    detectedKakugo,
    detectedFields,
    missingRequired,
    warnings,
    rawSections,
  };
}