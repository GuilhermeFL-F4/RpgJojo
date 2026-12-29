import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type {
  CharacterCoreData,
  CharacterOptionalData,
  RankValue,
  ReflexDamage,
  RoomRulesConfig,
  StandStatKey,
  StandStats,
  ZoneKey,
} from '../../types';
import { resolveRulesConfig } from '../../lib/rulesConfig';
import { validateHumanStats } from '../../lib/rules/dice';
import { parseTurn2Output, type Turn2ParseResult } from '../../lib/rules/turn2Parser';
import { getBaseDamage } from '../../lib/rules/wounds';
import { StandRadarChart } from './StandRadarChart';

export interface Turn2ApplyPayload {
  corePatch: Partial<CharacterCoreData>;
  optionalPatch: Partial<CharacterOptionalData>;
  detectedKakugo: number | null;
}

interface Turn2ImporterProps {
  rulesConfig?: Partial<RoomRulesConfig> | null;
  onApply: (payload: Turn2ApplyPayload) => void;
  onCancel?: () => void;
}

const RANK_OPTIONS: readonly RankValue[] = ['Ø', 'E', 'D', 'C', 'B', 'A', '∞', '?'];
const ZONE_OPTIONS: ReadonlyArray<{ value: ZoneKey; label: string }> = [
  { value: 'colado', label: 'Colado (~2m)' },
  { value: 'perto', label: 'Perto (~10m)' },
  { value: 'medio', label: 'Médio (~50m)' },
  { value: 'longe', label: 'Longe (100m+ / km)' },
];
const REFLEX_OPTIONS: ReadonlyArray<{ value: ReflexDamage; label: string }> = [
  { value: 'sim', label: 'Sim (1:1)' },
  { value: 'parcial', label: 'Parcial / Reduzido' },
  { value: 'nao', label: 'Não / Imune' },
];
const STAT_FIELDS: ReadonlyArray<{ key: StandStatKey; label: string }> = [
  { key: 'poder', label: 'Poder Destrutivo' },
  { key: 'velocidade', label: 'Velocidade' },
  { key: 'alcance', label: 'Alcance' },
  { key: 'durabilidade', label: 'Durabilidade' },
  { key: 'precisao', label: 'Precisão' },
  { key: 'potencial', label: 'Potencial' },
];

const DEFAULT_STATS: StandStats = {
  poder: 'C',
  velocidade: 'C',
  alcance: 'D',
  durabilidade: 'C',
  precisao: 'C',
  potencial: 'B',
};

const OPTIONAL_LABELS: Record<string, string> = {
  age: 'Idade',
  occupation: 'Ocupação',
  mannerism: 'Maneirismo',
  edge_asset: 'Trunfo Prático',
  goal_secret: 'Objetivo / Segredo',
  contacts: 'Contatos',
  musical_reference: 'Referência Musical',
  stand_cry: 'Stand Cry',
  trigger: 'Gatilho',
  limits: 'Limites / Restrições',
  user_profile: 'Perfil do Usuário',
  soul_essence: 'Essência da Alma',
  appearance: 'Aparência & Simbolismo',
  tragic_flaw: 'Falha Trágica',
  tactical_applications: 'Aplicações Táticas',
  sub_stand: 'Sub-Stand / Atos',
};

function clampHumanStat(value: string, min: number, max: number): number {
  const num = Number(value);
  if (Number.isNaN(num)) return min;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function buildDefaultHumanStats(min: number, max: number, requiredSum: number) {
  if (min <= 2 && max >= 2 && requiredSum === 6) {
    return { fisico: 2, mente: 2, presenca: 2 };
  }

  const vals = [min, min, min];
  let rem = Math.max(0, requiredSum - min * 3);
  let i = 0;

  while (rem > 0 && i < 100) {
    const idx = i % 3;
    if (vals[idx] < max) {
      vals[idx] += 1;
      rem -= 1;
    }
    i += 1;
  }

  return { fisico: vals[0], mente: vals[1], presenca: vals[2] };
}

export function Turn2Importer({ rulesConfig, onApply, onCancel }: Turn2ImporterProps) {
  const cfg = useMemo(() => resolveRulesConfig(rulesConfig), [rulesConfig]);
  const humanMin = cfg.human_stats_min;
  const humanMax = cfg.human_stats_max;
  const humanRequiredSum = cfg.human_stats_sum;
  const initialKakugoMax = Math.min(cfg.initial_kakugo_max, cfg.kakugo_max);

  const [rawText, setRawText] = useState('');
  const [parseResult, setParseResult] = useState<Turn2ParseResult | null>(null);

  // Estado editável da revisão
  const [charName, setCharName] = useState('');
  const [standName, setStandName] = useState('');
  const [morphology, setMorphology] = useState('');
  const [era, setEra] = useState('');
  const [maxZone, setMaxZone] = useState<ZoneKey>('colado');
  const [reflexDamage, setReflexDamage] = useState<ReflexDamage>('sim');
  const [humanStats, setHumanStats] = useState(() =>
    buildDefaultHumanStats(humanMin, humanMax, humanRequiredSum),
  );
  const [stats, setStats] = useState<StandStats>(DEFAULT_STATS);
  const [statAnchors, setStatAnchors] = useState<Partial<Record<StandStatKey, string>>>({});
  const [abilityName, setAbilityName] = useState('');
  const [abilitySummary, setAbilitySummary] = useState('');
  const [kakugo, setKakugo] = useState<number>(0);

  function handleParse() {
    if (!rawText.trim()) return;
    const result = parseTurn2Output(rawText, cfg);
    setParseResult(result);

    setCharName(result.corePatch.char_name ?? '');
    setStandName(result.corePatch.stand_name ?? '');
    setMorphology(result.corePatch.morphology ?? '');
    setEra(result.corePatch.era ?? '');
    setMaxZone(result.corePatch.max_zone ?? 'colado');
    setReflexDamage(result.corePatch.reflex_damage ?? 'sim');
    setHumanStats(
      result.corePatch.human_stats ??
        buildDefaultHumanStats(humanMin, humanMax, humanRequiredSum),
    );
    setStats(result.corePatch.stats ?? DEFAULT_STATS);
    setStatAnchors(result.corePatch.stat_anchors ?? {});
    setAbilityName(result.corePatch.main_ability_name ?? '');
    setAbilitySummary(result.corePatch.main_ability_summary ?? '');
    setKakugo(Math.min(initialKakugoMax, Math.max(0, result.detectedKakugo ?? 0)));
  }

  function handleApply() {
    if (!parseResult) return;

    const corePatch: Partial<CharacterCoreData> = {
      ...parseResult.corePatch,
      char_name: charName.trim(),
      stand_name: standName.trim(),
      morphology: morphology.trim(),
      era: era.trim(),
      max_zone: maxZone,
      reflex_damage: reflexDamage,
      human_stats: humanStats,
      stats,
      stat_anchors: statAnchors,
      base_damage: getBaseDamage(stats.poder),
      main_ability_name: abilityName.trim(),
      main_ability_summary: abilitySummary.trim(),
    };

    onApply({
      corePatch,
      optionalPatch: parseResult.optionalPatch,
      detectedKakugo: Math.min(initialKakugoMax, Math.max(0, kakugo)),
    });
  }

  const humanCheck = validateHumanStats(humanStats, cfg);
  const humanSum = humanStats.fisico + humanStats.mente + humanStats.presenca;
  const detectedOptionalKeys = parseResult
    ? Object.keys(parseResult.optionalPatch).filter((k) => Boolean(OPTIONAL_LABELS[k]))
    : [];

  if (!parseResult) {
    return (
      <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-zinc-100">
              <ClipboardPaste className="h-4 w-4 text-amber-400" />
              Importar Ficha do Turno 2
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Cole o texto gerado pelo Arquiteto de Stands para preencher e revisar tudo automaticamente.
            </p>
          </div>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-500"
            >
              Cancelar
            </button>
          )}
        </div>

        <textarea
          rows={11}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder={`Exemplo:\nIDENTIFICAÇÃO\nNome do Personagem: ...\nNome do Stand: ...\nMorfologia: ...\nZona Máxima: Perto (10m)\nDano Reflexo: Sim\nFísico: 2 | Mente: 2 | Presença: 2\n\nSTATUS OFICIAIS\nPoder: B\nVelocidade: A\n...`}
          className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3.5 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={!rawText.trim()}
            onClick={handleParse}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-zinc-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Wand2 className="h-4 w-4" />
            Analisar e Revisar
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-zinc-100">
            <Sparkles className="h-4 w-4 text-amber-400" />
            Revisão da Importação
          </h2>
          <p className="text-xs text-zinc-400">
            {parseResult.detectedFields.length} campo(s) reconhecido(s). Confira e ajuste antes de
            aplicar na ficha.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setParseResult(null)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-500"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Voltar ao texto
        </button>
      </header>

      {(parseResult.missingRequired.length > 0 || parseResult.warnings.length > 0) && (
        <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          {parseResult.missingRequired.length > 0 && (
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-semibold">Campos obrigatórios não detectados:</p>
                <p className="mt-0.5 text-amber-200/85">
                  {parseResult.missingRequired.join(' · ')}
                </p>
              </div>
            </div>
          )}
          {parseResult.warnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-6 text-amber-200/90">
              {parseResult.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Nome do Personagem *</label>
              <input
                type="text"
                value={charName}
                onChange={(e) => setCharName(e.target.value)}
                className={`w-full rounded-xl border bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none ${
                  !charName.trim()
                    ? 'border-amber-500/70 focus:border-amber-400'
                    : 'border-zinc-700 focus:border-amber-400'
                }`}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Nome do Stand *</label>
              <input
                type="text"
                value={standName}
                onChange={(e) => setStandName(e.target.value)}
                className={`w-full rounded-xl border bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none ${
                  !standName.trim()
                    ? 'border-amber-500/70 focus:border-amber-400'
                    : 'border-zinc-700 focus:border-amber-400'
                }`}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Morfologia / Classe *</label>
              <input
                type="text"
                value={morphology}
                onChange={(e) => setMorphology(e.target.value)}
                className={`w-full rounded-xl border bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none ${
                  !morphology.trim()
                    ? 'border-amber-500/70 focus:border-amber-400'
                    : 'border-zinc-700 focus:border-amber-400'
                }`}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Era / Parte</label>
              <input
                type="text"
                value={era}
                onChange={(e) => setEra(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Zona Máxima *</label>
              <select
                value={maxZone}
                onChange={(e) => setMaxZone(e.target.value as ZoneKey)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
              >
                {ZONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Dano Reflexo *</label>
              <select
                value={reflexDamage}
                onChange={(e) => setReflexDamage(e.target.value as ReflexDamage)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
              >
                {REFLEX_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Atributos Humanos + Kakugo inicial */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">
                Atributos Humanos ({humanMin}–{humanMax})
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  humanCheck.valid
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-red-500/15 text-red-300'
                }`}
              >
                Soma: {humanSum}/{humanRequiredSum}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(['fisico', 'mente', 'presenca'] as const).map((key) => (
                <div key={key} className="space-y-1">
                  <label className="block text-[11px] capitalize text-zinc-400">
                    {key === 'fisico' ? 'Físico' : key === 'presenca' ? 'Presença' : 'Mente'}
                  </label>
                  <input
                    type="number"
                    min={humanMin}
                    max={humanMax}
                    value={humanStats[key]}
                    onChange={(e) =>
                      setHumanStats((prev) => ({
                        ...prev,
                        [key]: clampHumanStat(e.target.value, humanMin, humanMax),
                      }))
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              ))}

              <div className="space-y-1">
                <label className="block text-[11px] text-zinc-400">
                  {initialKakugoMax === 0
                    ? 'Kakugo Inicial (fixo 0)'
                    : `Kakugo Inicial (0–${initialKakugoMax})`}
                </label>
                <select
                  disabled={initialKakugoMax === 0}
                  value={Math.min(initialKakugoMax, kakugo)}
                  onChange={(e) => setKakugo(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-sm text-zinc-100 focus:border-amber-400 focus:outline-none disabled:opacity-60"
                >
                  {Array.from({ length: initialKakugoMax + 1 }, (_, val) => (
                    <option key={val} value={val}>
                      {val}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!humanCheck.valid && humanCheck.error && (
              <p className="mt-2 text-[11px] text-red-300">{humanCheck.error}</p>
            )}
          </div>

          {/* 6 Status Oficiais */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {STAT_FIELDS.map((field) => (
              <div
                key={field.key}
                className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5"
              >
                <label className="block text-[11px] font-medium text-zinc-400">
                  {field.label}
                </label>
                <select
                  value={stats[field.key]}
                  onChange={(e) =>
                    setStats((prev) => ({ ...prev, [field.key]: e.target.value as RankValue }))
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-sm font-bold text-amber-300 focus:border-amber-400 focus:outline-none"
                >
                  {RANK_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {/* Habilidade Principal */}
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">Nome da Habilidade</label>
              <input
                type="text"
                value={abilityName}
                onChange={(e) => setAbilityName(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-300">
                Resumo da Habilidade Principal *
              </label>
              <textarea
                rows={4}
                value={abilitySummary}
                onChange={(e) => setAbilitySummary(e.target.value)}
                className={`w-full rounded-xl border bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:outline-none ${
                  !abilitySummary.trim()
                    ? 'border-amber-500/70 focus:border-amber-400'
                    : 'border-zinc-700 focus:border-amber-400'
                }`}
              />
            </div>
          </div>
        </div>

        {/* Coluna lateral: preview do hexágono + opcionais detectados */}
        <div className="space-y-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="mb-1 text-center text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Preview do Stand
            </p>
            <StandRadarChart stats={stats} anchors={statAnchors} compact />
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-xs">
            <p className="mb-2 font-semibold text-zinc-200">
              Extras detectados ({detectedOptionalKeys.length})
            </p>
            {detectedOptionalKeys.length === 0 ? (
              <p className="text-zinc-500">Nenhum campo extra reconhecido no texto.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {detectedOptionalKeys.map((key) => (
                  <span
                    key={key}
                    className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300"
                  >
                    {OPTIONAL_LABELS[key]}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 pt-4">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-xs font-semibold text-zinc-300 transition hover:border-zinc-500"
          >
            Cancelar
          </button>
        )}
        <button
          type="button"
          onClick={handleApply}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-zinc-950 transition hover:bg-amber-300"
        >
          <CheckCircle2 className="h-4 w-4" />
          Aplicar na Ficha
        </button>
      </div>
    </section>
  );
}