import { useState } from 'react';
import { EyeOff, HeartPulse, Maximize2, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_CHAR_VISIBILITY,
  DEFAULT_TOKEN_VISIBILITY,
  type AllySummary,
  type Character,
  type HealthLabel,
  type RankValue,
  type StandStats,
} from '../types';
import { getHealthLabel, getHealthLabelPt } from '../lib/rules/wounds';
import { StandRadarChart } from '../features/sheet/StandRadarChart';

interface WoundBoxes {
  light: boolean[];
  moderate: boolean[];
  severe: boolean[];
  out: boolean;
}

export type InspectFocus = 'combined' | 'user_only' | 'stand_only';

export interface InspectTarget {
  source: 'character' | 'npc';
  focus?: InspectFocus;
  title: string;
  accentColor: string;
  subtitle?: string;
  portraitUrl: string | null;
  standName: string | null;
  standArtUrl: string | null;
  healthState: HealthLabel | null;
  wounds: WoundBoxes | null;
  isOut?: boolean;
  humanStats: { fisico: number; mente: number; presenca: number } | null;
  standStats: Record<string, string> | null;
  extraStats: Record<string, unknown> | null;
  standMeta: {
    morphology?: string | null;
    era?: string | null;
    max_zone?: string | null;
    reflex_damage?: string | null;
  } | null;
  baseDamage: { partial: string; clean: string; crit: string } | null;
  abilityName: string | null;
  abilitySummary: string | null;
  bio: string | null;
  appearance: string | null;
  layers?: { layer_1?: string; layer_2?: string; layer_3?: string };
  inspectBlocked?: boolean;
  hiddenLabels: {
    portrait?: boolean;
    stand?: boolean;
    standArt?: boolean;
    stats?: boolean;
    ability?: boolean;
  };
}

const STAND_AXES = [
  { key: 'poder', label: 'POD' },
  { key: 'velocidade', label: 'VEL' },
  { key: 'alcance', label: 'ALC' },
  { key: 'durabilidade', label: 'DUR' },
  { key: 'precisao', label: 'PRE' },
  { key: 'potencial', label: 'POT' },
] as const;

const VALID_RANKS: ReadonlySet<string> = new Set(['E', 'D', 'C', 'B', 'A', 'Ø', '∞', '?']);

const HEALTH_CLASS: Record<HealthLabel, string> = {
  healthy: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  light: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  moderate: 'border-orange-500/40 bg-orange-500/10 text-orange-300',
  severe: 'border-red-500/40 bg-red-500/10 text-red-300',
  out: 'border-red-500/60 bg-red-500/20 text-red-200',
};

function isStandStatsMap(obj: Record<string, unknown> | null | undefined): obj is Record<string, string> {
  if (!obj || typeof obj !== 'object') return false;
  return STAND_AXES.some((a) => typeof obj[a.key] === 'string');
}

export function inspectFromAlly(
  ally: AllySummary,
  opts?: { focus?: InspectFocus },
): InspectTarget {
  const vis = { ...DEFAULT_CHAR_VISIBILITY, ...(ally.visibility ?? {}) };
  const blocked = ally.inspectable === false || !vis.inspectable;
  const focus: InspectFocus = opts?.focus ?? 'combined';

  if (focus === 'user_only') {
    return {
      source: 'character',
      focus,
      title: blocked ? ally.nick : (ally.char_name || 'Identidade oculta'),
      subtitle: blocked ? 'Dossiê oculto pelo Mestre' : `${ally.nick} • Stand desacoplado`,
      accentColor: ally.color || '#f59e0b',
      portraitUrl: ally.portrait_url ?? null,
      standName: null,
      standArtUrl: null,
      healthState: ally.health_state ?? null,
      wounds: ally.wounds ?? null,
      isOut: ally.health_state === 'out',
      humanStats: ally.human_stats ?? null,
      standStats: null,
      extraStats: null,
      standMeta: null,
      baseDamage: null,
      abilityName: null,
      abilitySummary: null,
      bio: ally.bio ?? null,
      appearance: ally.appearance ?? null,
      inspectBlocked: blocked,
      hiddenLabels: {
        portrait: !vis.show_portrait,
        stats: !vis.show_human_stats,
      },
    };
  }

  if (focus === 'stand_only') {
    return {
      source: 'character',
      focus,
      title: blocked ? 'Stand ???' : (ally.stand_name || 'Stand oculto'),
      subtitle: blocked ? 'Stand oculto pelo Mestre' : 'Stand desacoplado',
      accentColor: '#a855f7',
      portraitUrl: null,
      standName: blocked ? null : (ally.stand_name ?? null),
      standArtUrl: blocked ? null : (ally.stand_art_url ?? null),
      healthState: null,
      wounds: null,
      isOut: false,
      humanStats: null,
      standStats: ally.stand_stats ?? null,
      extraStats: null,
      standMeta:
        ally.morphology || ally.era || ally.max_zone || ally.reflex_damage
          ? {
              morphology: ally.morphology,
              era: ally.era,
              max_zone: ally.max_zone,
              reflex_damage: ally.reflex_damage,
            }
          : null,
      baseDamage: ally.base_damage ?? null,
      abilityName: ally.main_ability_name ?? null,
      abilitySummary: ally.main_ability_summary ?? null,
      bio: null,
      appearance: null,
      inspectBlocked: blocked,
      hiddenLabels: {
        stand: !vis.show_stand_name,
        standArt: !vis.show_stand_art,
        stats: !vis.show_stand_stats,
        ability: !vis.show_ability,
      },
    };
  }

  return {
    source: 'character',
    focus,
    title: blocked ? ally.nick : (ally.char_name || 'Identidade oculta'),
    subtitle: blocked ? 'Dossiê oculto pelo Mestre' : ally.nick,
    accentColor: ally.color || '#f59e0b',
    portraitUrl: ally.portrait_url ?? null,
    standName: ally.stand_name ?? null,
    standArtUrl: ally.stand_art_url ?? null,
    healthState: ally.health_state ?? null,
    wounds: ally.wounds ?? null,
    isOut: ally.health_state === 'out',
    humanStats: ally.human_stats ?? null,
    standStats: ally.stand_stats ?? null,
    extraStats: null,
    standMeta:
      ally.morphology || ally.era || ally.max_zone || ally.reflex_damage
        ? {
            morphology: ally.morphology,
            era: ally.era,
            max_zone: ally.max_zone,
            reflex_damage: ally.reflex_damage,
          }
        : null,
    baseDamage: ally.base_damage ?? null,
    abilityName: ally.main_ability_name ?? null,
    abilitySummary: ally.main_ability_summary ?? null,
    bio: ally.bio ?? null,
    appearance: ally.appearance ?? null,
    inspectBlocked: blocked,
    hiddenLabels: {
      portrait: !vis.show_portrait,
      stand: !vis.show_stand_name,
      standArt: !vis.show_stand_art,
      stats: !vis.show_stand_stats && !vis.show_human_stats,
      ability: !vis.show_ability,
    },
  };
}

export function inspectFromCharacter(
  ch: Character,
  ownerNick: string,
  ownerColor: string,
  opts?: { asPlayerPreview?: boolean; showAllyHealth?: boolean; focus?: InspectFocus },
): InspectTarget {
  const vis = { ...DEFAULT_CHAR_VISIBILITY, ...(ch.visibility_config ?? {}) };
  const preview = opts?.asPlayerPreview ?? false;
  const globalHealth = opts?.showAllyHealth ?? true;
  const focus: InspectFocus = opts?.focus ?? 'combined';
  const blocked = preview && !vis.inspectable;

  const can = (flag: boolean) => !preview || (vis.inspectable && flag);
  const portrait =
    typeof ch.optional_data.portrait_url === 'string' ? ch.optional_data.portrait_url : null;
  const standArt =
    typeof ch.optional_data.stand_art_url === 'string' ? ch.optional_data.stand_art_url : null;
  const bio = typeof ch.optional_data.bio === 'string' ? ch.optional_data.bio : null;
  const appearance =
    typeof ch.optional_data.appearance === 'string' ? ch.optional_data.appearance : null;

  if (focus === 'user_only') {
    return {
      source: 'character',
      focus,
      title: blocked
        ? ownerNick
        : can(vis.show_char_name)
          ? ch.core_data.char_name || ownerNick
          : 'Identidade oculta',
      subtitle: blocked ? 'Oculto para os jogadores' : `${ownerNick} • Stand desacoplado`,
      accentColor: ownerColor || '#f59e0b',
      portraitUrl: can(vis.show_portrait) ? portrait : null,
      standName: null,
      standArtUrl: null,
      healthState: can(vis.show_health && globalHealth) ? getHealthLabel(ch.wounds) : null,
      wounds: can(vis.show_detailed_wounds && globalHealth)
        ? {
            light: ch.wounds.light,
            moderate: ch.wounds.moderate,
            severe: ch.wounds.severe,
            out: ch.wounds.out,
          }
        : null,
      isOut: can(vis.show_health && globalHealth) ? ch.wounds.out : false,
      humanStats: can(vis.show_human_stats) ? ch.core_data.human_stats : null,
      standStats: null,
      extraStats: null,
      standMeta: null,
      baseDamage: null,
      abilityName: null,
      abilitySummary: null,
      bio: can(vis.show_bio) ? bio : null,
      appearance: can(vis.show_bio) ? appearance : null,
      inspectBlocked: blocked,
      hiddenLabels: {
        portrait: preview && !vis.show_portrait,
        stats: preview && !vis.show_human_stats,
      },
    };
  }

  if (focus === 'stand_only') {
    const resolvedStandName = can(vis.show_stand_name) ? ch.core_data.stand_name || null : null;
    return {
      source: 'character',
      focus,
      title: blocked ? 'Stand ???' : (resolvedStandName || 'Stand oculto'),
      subtitle: blocked
        ? 'Oculto para os jogadores'
        : preview
          ? 'Stand desacoplado'
          : `Stand de ${ch.core_data.char_name || ownerNick}`,
      accentColor: '#a855f7',
      portraitUrl: null,
      standName: resolvedStandName,
      standArtUrl: can(vis.show_stand_art) ? standArt : null,
      healthState: null,
      wounds: null,
      isOut: false,
      humanStats: null,
      standStats: can(vis.show_stand_stats) ? ch.core_data.stats : null,
      extraStats: null,
      standMeta: can(vis.show_stand_stats)
        ? {
            morphology: ch.core_data.morphology,
            era: ch.core_data.era,
            max_zone: ch.core_data.max_zone,
            reflex_damage: ch.core_data.reflex_damage,
          }
        : null,
      baseDamage: can(vis.show_stand_stats) ? ch.core_data.base_damage : null,
      abilityName: can(vis.show_ability) ? ch.core_data.main_ability_name || null : null,
      abilitySummary: can(vis.show_ability) ? ch.core_data.main_ability_summary || null : null,
      bio: null,
      appearance: null,
      inspectBlocked: blocked,
      hiddenLabels: {
        stand: preview && !vis.show_stand_name,
        standArt: preview && !vis.show_stand_art,
        stats: preview && !vis.show_stand_stats,
        ability: preview && !vis.show_ability,
      },
    };
  }

  return {
    source: 'character',
    focus,
    title: blocked
      ? ownerNick
      : can(vis.show_char_name)
        ? ch.core_data.char_name || ownerNick
        : 'Identidade oculta',
    subtitle: blocked ? 'Oculto para os jogadores' : ownerNick,
    accentColor: ownerColor || '#f59e0b',
    portraitUrl: can(vis.show_portrait) ? portrait : null,
    standName: can(vis.show_stand_name) ? ch.core_data.stand_name || null : null,
    standArtUrl: can(vis.show_stand_art) ? standArt : null,
    healthState: can(vis.show_health && globalHealth) ? getHealthLabel(ch.wounds) : null,
    wounds: can(vis.show_detailed_wounds && globalHealth)
      ? {
          light: ch.wounds.light,
          moderate: ch.wounds.moderate,
          severe: ch.wounds.severe,
          out: ch.wounds.out,
        }
      : null,
    isOut: can(vis.show_health && globalHealth) ? ch.wounds.out : false,
    humanStats: can(vis.show_human_stats) ? ch.core_data.human_stats : null,
    standStats: can(vis.show_stand_stats) ? ch.core_data.stats : null,
    extraStats: null,
    standMeta: can(vis.show_stand_stats)
      ? {
          morphology: ch.core_data.morphology,
          era: ch.core_data.era,
          max_zone: ch.core_data.max_zone,
          reflex_damage: ch.core_data.reflex_damage,
        }
      : null,
    baseDamage: can(vis.show_stand_stats) ? ch.core_data.base_damage : null,
    abilityName: can(vis.show_ability) ? ch.core_data.main_ability_name || null : null,
    abilitySummary: can(vis.show_ability) ? ch.core_data.main_ability_summary || null : null,
    bio: can(vis.show_bio) ? bio : null,
    appearance: can(vis.show_bio) ? appearance : null,
    inspectBlocked: blocked,
    hiddenLabels: {
      portrait: preview && !vis.show_portrait,
      stand: preview && !vis.show_stand_name,
      standArt: preview && !vis.show_stand_art,
      stats: preview && !vis.show_stand_stats && !vis.show_human_stats,
      ability: preview && !vis.show_ability,
    },
  };
}

export function inspectFromToken(
  tok: {
    label: string;
    color?: string | null;
    image_url?: string | null;
    stand_name?: string | null;
    stand_art_url?: string | null;
    stats?: Record<string, unknown> | null;
    rule_summary?: string | null;
    layer_1?: string;
    layer_2?: string;
    layer_3?: string;
    health_state?: HealthLabel | null;
    current_wounds?: WoundBoxes | null;
    is_out?: boolean | null;
    visibility_config?: Partial<typeof DEFAULT_TOKEN_VISIBILITY>;
  },
  opts?: { asPlayerPreview?: boolean },
): InspectTarget {
  const vis = { ...DEFAULT_TOKEN_VISIBILITY, ...(tok.visibility_config ?? {}) };
  const preview = opts?.asPlayerPreview ?? false;
  const blocked = preview && !vis.inspectable;
  const can = (flag: boolean) => !preview || (vis.inspectable && flag);

  const rawStats = can(vis.show_stats) ? tok.stats ?? null : null;
  const hasStand = isStandStatsMap(rawStats);
  const derivedHealth: HealthLabel | null = tok.health_state
    ? tok.health_state
    : tok.current_wounds
      ? getHealthLabel({ ...tok.current_wounds, notes: '' })
      : null;

  return {
    source: 'npc',
    title: blocked ? '???' : can(vis.show_name) ? tok.label : '???',
    subtitle: 'NPC / Entidade em cena',
    accentColor: tok.color || '#64748b',
    portraitUrl: can(vis.show_portrait) ? tok.image_url ?? null : null,
    standName: can(vis.show_stand_name) ? tok.stand_name || null : null,
    standArtUrl: can(vis.show_stand_art) ? tok.stand_art_url ?? null : null,
    healthState: can(vis.show_health) ? derivedHealth : null,
    wounds: can(vis.show_detailed_wounds) ? tok.current_wounds ?? null : null,
    isOut: can(vis.show_health) ? Boolean(tok.is_out ?? tok.current_wounds?.out) : false,
    humanStats: null,
    standStats: hasStand ? rawStats : null,
    extraStats: !hasStand ? rawStats : null,
    standMeta: null,
    baseDamage: null,
    abilityName: null,
    abilitySummary: can(vis.show_ability) ? tok.rule_summary || null : null,
    bio: null,
    appearance: null,
    layers: { layer_1: tok.layer_1, layer_2: tok.layer_2, layer_3: tok.layer_3 },
    inspectBlocked: blocked,
    hiddenLabels: {
      portrait: preview && !vis.show_portrait,
      stand: preview && !vis.show_stand_name,
      standArt: preview && !vis.show_stand_art,
      stats: preview && !vis.show_stats,
      ability: preview && !vis.show_ability,
    },
  };
}

function toStandStats(raw: Record<string, string>): StandStats {
  const pick = (key: keyof StandStats): RankValue => {
    const normalized = (raw[key] ?? '?').trim().toUpperCase();
    return VALID_RANKS.has(normalized) ? (normalized as RankValue) : '?';
  };
  return {
    poder: pick('poder'),
    velocidade: pick('velocidade'),
    alcance: pick('alcance'),
    durabilidade: pick('durabilidade'),
    precisao: pick('precisao'),
    potencial: pick('potencial'),
  };
}

interface InspectCardModalProps {
  target: InspectTarget | null;
  onClose: () => void;
  footerSlot?: React.ReactNode;
}

export function InspectCardModal({ target, onClose, footerSlot }: InspectCardModalProps) {
  const [zoomUrl, setZoomUrl] = useState<{ src: string; alt: string } | null>(null);

  if (!target) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
        onClick={onClose}
      >
        <div
          className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Topo */}
          <div
            className="flex items-start justify-between gap-3 border-b border-zinc-800 px-5 py-4"
            style={{ borderTop: `3px solid ${target.accentColor}` }}
          >
            <div className="space-y-0.5">
              <h2 className="text-lg font-black text-zinc-50">{target.title}</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                {target.subtitle && <span>{target.subtitle}</span>}
                {target.standName && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300">
                    <Sparkles className="h-3 w-3" />
                    {target.standName}
                  </span>
                )}
                {target.healthState && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${HEALTH_CLASS[target.healthState]}`}
                  >
                    <HeartPulse className="h-3 w-3" />
                    {getHealthLabelPt(target.healthState)}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:text-white"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-4 p-5">
            {target.inspectBlocked ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 py-10 text-center">
                <EyeOff className="h-7 w-7 text-zinc-600" />
                <p className="text-sm font-semibold text-zinc-300">Informações ocultas pelo Mestre</p>
                <p className="text-xs text-zinc-500">
                  Os detalhes deste personagem ainda não foram revelados para a mesa.
                </p>
              </div>
            ) : (
              <>
                {/* Galeria: Usuário + Stand (ou foco exclusivo quando desacoplado) */}
                {target.focus === 'user_only' && (
                  <p className="rounded-xl border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-[11px] text-purple-200">
                    Stand desacoplado no mapa — inspecione o token do Stand para ver os detalhes
                    dele.
                  </p>
                )}

                <div
                  className={`grid gap-3 ${
                    target.focus === 'user_only' || target.focus === 'stand_only'
                      ? 'grid-cols-1'
                      : 'sm:grid-cols-2'
                  }`}
                >
                  {target.focus !== 'stand_only' && (
                    <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-2.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        {target.source === 'npc' ? 'NPC / Alvo' : 'Usuário'}
                      </span>
                      {target.portraitUrl ? (
                        <button
                          type="button"
                          onClick={() => setZoomUrl({ src: target.portraitUrl!, alt: target.title })}
                          className="group relative block h-56 w-full overflow-hidden rounded-lg bg-zinc-950"
                        >
                          <img
                            src={target.portraitUrl}
                            alt={target.title}
                            className="h-full w-full object-cover object-top"
                          />
                          <span className="absolute right-2 top-2 rounded bg-black/60 p-1 text-zinc-200 opacity-0 transition group-hover:opacity-100">
                            <Maximize2 className="h-3.5 w-3.5" />
                          </span>
                        </button>
                      ) : (
                        <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-zinc-800 bg-zinc-950/60 text-xs text-zinc-500">
                          {target.hiddenLabels.portrait ? 'Imagem oculta pelo Mestre' : 'Sem imagem'}
                        </div>
                      )}
                    </div>
                  )}

                  {target.focus !== 'user_only' && (
                    <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 p-2.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                        Stand {target.standName ? `— ${target.standName}` : ''}
                      </span>
                      {target.standArtUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomUrl({
                              src: target.standArtUrl!,
                              alt: target.standName || 'Stand',
                            })
                          }
                          className="group relative block h-56 w-full overflow-hidden rounded-lg bg-zinc-950"
                        >
                          <img
                            src={target.standArtUrl}
                            alt={target.standName || 'Stand'}
                            className="h-full w-full object-contain"
                          />
                          <span className="absolute right-2 top-2 rounded bg-black/60 p-1 text-zinc-200 opacity-0 transition group-hover:opacity-100">
                            <Maximize2 className="h-3.5 w-3.5" />
                          </span>
                        </button>
                      ) : (
                        <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-zinc-800 bg-zinc-950/60 text-xs text-zinc-500">
                          {target.hiddenLabels.standArt
                            ? 'Arte do Stand oculta pelo Mestre'
                            : 'Sem arte de Stand'}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Ferimentos detalhados (se liberado) */}
                {target.wounds && (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 px-3.5 py-2.5 text-xs">
                    {(['light', 'moderate', 'severe'] as const).map((sev) => (
                      <div key={sev} className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-zinc-400">
                          {sev === 'light' ? 'Leve' : sev === 'moderate' ? 'Moderado' : 'Grave'}
                        </span>
                        <div className="flex gap-1">
                          {target.wounds![sev].map((filled, idx) => (
                            <span
                              key={idx}
                              className={`h-3.5 w-3.5 rounded border ${
                                filled
                                  ? sev === 'severe'
                                    ? 'border-red-400 bg-red-500'
                                    : sev === 'moderate'
                                      ? 'border-orange-400 bg-orange-500'
                                      : 'border-amber-400 bg-amber-400'
                                  : 'border-zinc-700 bg-zinc-950'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Status Humanos e Radar Stand */}
                {(target.humanStats || target.standStats || target.extraStats) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {target.standStats && (
                      <div className="flex flex-col items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                        <StandRadarChart
                          stats={toStandStats(target.standStats)}
                          color={target.accentColor}
                          compact
                        />
                      </div>
                    )}

                    <div className="space-y-3">
                      {target.humanStats && (
                        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
                          <h3 className="mb-2 text-[11px] font-bold uppercase text-zinc-400">
                            Atributos Humanos
                          </h3>
                          <div className="grid grid-cols-3 gap-2 text-center">
                            <div className="rounded-lg bg-zinc-950 py-2">
                              <div className="text-[10px] text-zinc-500">Físico</div>
                              <div className="text-base font-black text-zinc-100">
                                {target.humanStats.fisico}
                              </div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 py-2">
                              <div className="text-[10px] text-zinc-500">Mente</div>
                              <div className="text-base font-black text-zinc-100">
                                {target.humanStats.mente}
                              </div>
                            </div>
                            <div className="rounded-lg bg-zinc-950 py-2">
                              <div className="text-[10px] text-zinc-500">Presença</div>
                              <div className="text-base font-black text-zinc-100">
                                {target.humanStats.presenca}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {target.standMeta && (
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          {target.standMeta.morphology && (
                            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-zinc-300">
                              {target.standMeta.morphology}
                            </span>
                          )}
                          {target.standMeta.max_zone && (
                            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-zinc-300">
                              Alcance: {target.standMeta.max_zone}
                            </span>
                          )}
                          {target.standMeta.era && (
                            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-zinc-300">
                              {target.standMeta.era}
                            </span>
                          )}
                        </div>
                      )}

                      {target.extraStats && Object.keys(target.extraStats).length > 0 && (
                        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
                          <h3 className="mb-2 text-[11px] font-bold uppercase text-zinc-400">
                            Status
                          </h3>
                          <div className="flex flex-wrap gap-1.5">
                            {Object.entries(target.extraStats).map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200"
                              >
                                <strong className="text-amber-300">{k}:</strong>{' '}
                                {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Habilidade */}
                {target.abilitySummary && (
                  <div className="space-y-1 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5">
                    <h3 className="text-xs font-bold text-amber-300">
                      {target.abilityName || 'Habilidade'}
                    </h3>
                    <p className="whitespace-pre-wrap text-xs text-zinc-200">
                      {target.abilitySummary}
                    </p>
                  </div>
                )}

                {/* Bio / Aparência */}
                {(target.appearance || target.bio) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {target.appearance && (
                      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
                        <h3 className="mb-1 text-[11px] font-bold uppercase text-zinc-400">
                          Aparência
                        </h3>
                        <p className="whitespace-pre-wrap text-xs text-zinc-300">
                          {target.appearance}
                        </p>
                      </div>
                    )}
                    {target.bio && (
                      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
                        <h3 className="mb-1 text-[11px] font-bold uppercase text-zinc-400">Bio</h3>
                        <p className="whitespace-pre-wrap text-xs text-zinc-300">{target.bio}</p>
                      </div>
                    )}
                  </div>
                )}

                {/* Camadas reveladas (NPCs / cenas) */}
                {target.layers &&
                  (target.layers.layer_1 || target.layers.layer_2 || target.layers.layer_3) && (
                    <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
                      {target.layers.layer_1 && (
                        <p className="text-xs text-zinc-200">{target.layers.layer_1}</p>
                      )}
                      {target.layers.layer_2 && (
                        <p className="border-t border-zinc-800 pt-2 text-xs text-sky-200">
                          {target.layers.layer_2}
                        </p>
                      )}
                      {target.layers.layer_3 && (
                        <p className="border-t border-zinc-800 pt-2 text-xs text-amber-200">
                          {target.layers.layer_3}
                        </p>
                      )}
                    </div>
                  )}
              </>
            )}

            {footerSlot && <div className="border-t border-zinc-800 pt-3">{footerSlot}</div>}
          </div>
        </div>
      </div>

      {/* Lightbox de imagem */}
      {zoomUrl && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setZoomUrl(null)}
        >
          <img
            src={zoomUrl.src}
            alt={zoomUrl.alt}
            className="max-h-[92vh] max-w-[92vw] rounded-xl object-contain"
          />
        </div>
      )}
    </>
  );
}