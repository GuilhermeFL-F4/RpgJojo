import { Eye, EyeOff, Loader2 } from 'lucide-react';
import {
  DEFAULT_CHAR_VISIBILITY,
  DEFAULT_TOKEN_VISIBILITY,
  type CharacterVisibility,
  type TokenVisibility,
} from '../types';

type CharField = { key: keyof CharacterVisibility; label: string };
type TokenField = { key: keyof TokenVisibility; label: string };

const CHAR_FIELDS: CharField[] = [
  { key: 'inspectable', label: 'Permitir checar card' },
  { key: 'show_char_name', label: 'Nome do personagem' },
  { key: 'show_portrait', label: 'Imagem do personagem' },
  { key: 'show_stand_name', label: 'Nome do Stand' },
  { key: 'show_stand_art', label: 'Imagem do Stand' },
  { key: 'show_health', label: 'Estado de saúde' },
  { key: 'show_detailed_wounds', label: 'Caixas de ferimento' },
  { key: 'show_human_stats', label: 'Status humanos' },
  { key: 'show_stand_stats', label: 'Status do Stand (radar)' },
  { key: 'show_ability', label: 'Habilidade principal' },
  { key: 'show_bio', label: 'Aparência / Bio' },
];

const TOKEN_FIELDS: TokenField[] = [
  { key: 'inspectable', label: 'Permitir checar card' },
  { key: 'show_name', label: 'Nome / Rótulo' },
  { key: 'show_portrait', label: 'Imagem do NPC' },
  { key: 'show_stand_name', label: 'Nome do Stand' },
  { key: 'show_stand_art', label: 'Imagem do Stand' },
  { key: 'show_health', label: 'Estado de saúde' },
  { key: 'show_detailed_wounds', label: 'Caixas de ferimento' },
  { key: 'show_stats', label: 'Status / Radar' },
  { key: 'show_ability', label: 'Resumo / Habilidade' },
];

interface CharProps {
  mode: 'character';
  value: CharacterVisibility | undefined;
  saving?: boolean;
  onChange: (patch: Partial<CharacterVisibility>) => void;
}

interface TokenProps {
  mode: 'token';
  value: TokenVisibility | undefined;
  saving?: boolean;
  onChange: (patch: Partial<TokenVisibility>) => void;
}

export function VisibilityControls(props: CharProps | TokenProps) {
  if (props.mode === 'character') {
    const current: CharacterVisibility = { ...DEFAULT_CHAR_VISIBILITY, ...(props.value ?? {}) };

    const presets: { label: string; patch: CharacterVisibility }[] = [
      {
        label: 'Ocultar',
        patch: {
          inspectable: false,
          show_char_name: false,
          show_portrait: false,
          show_stand_name: false,
          show_stand_art: false,
          show_health: false,
          show_detailed_wounds: false,
          show_human_stats: false,
          show_stand_stats: false,
          show_ability: false,
          show_bio: false,
        },
      },
      {
        label: 'Básico',
        patch: {
          inspectable: true,
          show_char_name: true,
          show_portrait: true,
          show_stand_name: false,
          show_stand_art: false,
          show_health: true,
          show_detailed_wounds: false,
          show_human_stats: false,
          show_stand_stats: false,
          show_ability: false,
          show_bio: true,
        },
      },
      {
        label: 'Stand',
        patch: {
          inspectable: true,
          show_char_name: true,
          show_portrait: true,
          show_stand_name: true,
          show_stand_art: true,
          show_health: true,
          show_detailed_wounds: false,
          show_human_stats: false,
          show_stand_stats: false,
          show_ability: false,
          show_bio: true,
        },
      },
      {
        label: 'Tudo',
        patch: {
          inspectable: true,
          show_char_name: true,
          show_portrait: true,
          show_stand_name: true,
          show_stand_art: true,
          show_health: true,
          show_detailed_wounds: true,
          show_human_stats: true,
          show_stand_stats: true,
          show_ability: true,
          show_bio: true,
        },
      },
    ];

    return (
      <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-300">
            {props.saving && <Loader2 className="h-3 w-3 animate-spin" />}
            O que outros veem ao checar
          </span>
          <div className="flex flex-wrap gap-1">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                disabled={props.saving}
                onClick={() => props.onChange(p.patch)}
                className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-zinc-300 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-50"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {CHAR_FIELDS.map((f) => {
            const on = current[f.key];
            const lockedByInspect = f.key !== 'inspectable' && !current.inspectable;
            return (
              <button
                key={f.key}
                type="button"
                disabled={props.saving}
                onClick={() => props.onChange({ [f.key]: !on })}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition disabled:opacity-50 ${
                  on && !lockedByInspect
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-zinc-800 bg-zinc-900/70 text-zinc-500'
                }`}
              >
                <span>{f.label}</span>
                {on && !lockedByInspect ? (
                  <Eye className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const current: TokenVisibility = { ...DEFAULT_TOKEN_VISIBILITY, ...(props.value ?? {}) };

  const presets: { label: string; patch: TokenVisibility }[] = [
    {
      label: 'Ocultar',
      patch: {
        inspectable: false,
        show_name: false,
        show_portrait: false,
        show_stand_name: false,
        show_stand_art: false,
        show_health: false,
        show_detailed_wounds: false,
        show_stats: false,
        show_ability: false,
      },
    },
    {
      label: 'Básico',
      patch: {
        inspectable: true,
        show_name: true,
        show_portrait: true,
        show_stand_name: false,
        show_stand_art: false,
        show_health: false,
        show_detailed_wounds: false,
        show_stats: false,
        show_ability: false,
      },
    },
    {
      label: 'Stand',
      patch: {
        inspectable: true,
        show_name: true,
        show_portrait: true,
        show_stand_name: true,
        show_stand_art: true,
        show_health: true,
        show_detailed_wounds: false,
        show_stats: false,
        show_ability: false,
      },
    },
    {
      label: 'Tudo',
      patch: {
        inspectable: true,
        show_name: true,
        show_portrait: true,
        show_stand_name: true,
        show_stand_art: true,
        show_health: true,
        show_detailed_wounds: true,
        show_stats: true,
        show_ability: true,
      },
    },
  ];

  return (
    <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-300">
          {props.saving && <Loader2 className="h-3 w-3 animate-spin" />}
          Visibilidade deste NPC / Token
        </span>
        <div className="flex flex-wrap gap-1">
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              disabled={props.saving}
              onClick={() => props.onChange(p.patch)}
              className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-zinc-300 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-50"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {TOKEN_FIELDS.map((f) => {
          const on = current[f.key];
          const lockedByInspect = f.key !== 'inspectable' && !current.inspectable;
          return (
            <button
              key={f.key}
              type="button"
              disabled={props.saving}
              onClick={() => props.onChange({ [f.key]: !on })}
              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition disabled:opacity-50 ${
                on && !lockedByInspect
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-zinc-800 bg-zinc-900/70 text-zinc-500'
              }`}
            >
              <span>{f.label}</span>
              {on && !lockedByInspect ? (
                <Eye className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <EyeOff className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}