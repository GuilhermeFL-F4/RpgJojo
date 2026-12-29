import { useMemo } from 'react';
import { Eye, EyeOff, Lock, MapPin, Sparkles } from 'lucide-react';
import type { Scene, SceneToken, SceneTokenV2 } from '../../types';
import { ZONE_META, ZONE_ORDER, autoZoneLayout } from '../../lib/rules/zones';

interface ZoneColumnsViewProps {
  scene: Scene;
  tokens: SceneToken[];
  tokenV2Map: Map<string, SceneTokenV2>;
  extraMarkersV2: SceneTokenV2[];
  selectedId: string | null;
  referenceTokenId: string | null;
  isGm: boolean;
  getVisibleLabel: (tok: SceneToken) => string;
  canShowPortrait: (tok: SceneToken) => boolean;
  canInspectToken: (tok: SceneToken) => boolean;
  onSelectId: (id: string) => void;
  onInspectToken: (tok: SceneToken) => void;
}

export function ZoneColumnsView({
  scene,
  tokens,
  tokenV2Map,
  extraMarkersV2,
  selectedId,
  referenceTokenId,
  isGm,
  getVisibleLabel,
  canShowPortrait,
  canInspectToken,
  onSelectId,
  onInspectToken,
}: ZoneColumnsViewProps) {
  const buckets = useMemo(
    () =>
      autoZoneLayout(
        tokens,
        referenceTokenId,
        Number(scene.width_meters) || 25,
        Number(scene.aspect_ratio) || 1.778,
      ),
    [tokens, referenceTokenId, scene.width_meters, scene.aspect_ratio],
  );

  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {ZONE_ORDER.map((zone) => {
          const meta = ZONE_META[zone];
          const items = buckets[zone];
          return (
            <div
              key={zone}
              className="flex flex-col rounded-2xl border border-zinc-800 bg-zinc-950/75 p-3"
            >
              <div className="mb-2.5 flex items-center justify-between border-b border-zinc-800 pb-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: meta.color }}
                  />
                  <span className="text-xs font-bold text-zinc-100">{meta.label}</span>
                  <span className="font-mono text-[10px] text-zinc-500">{meta.rangeLabel}</span>
                </div>
                <span className="rounded-full bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-zinc-400">
                  {items.length}
                </span>
              </div>

              {items.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-zinc-600">Vazio</p>
              ) : (
                <ul className="space-y-2">
                  {items.map((tok) => {
                    const v2 = tokenV2Map.get(tok.id);
                    const selected = selectedId === tok.id;
                    const label = getVisibleLabel(tok);
                    const showImg = canShowPortrait(tok);
                    const canInspect = canInspectToken(tok);

                    return (
                      <li key={tok.id}>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => onSelectId(tok.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectId(tok.id);
                            }
                          }}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border p-2 transition ${
                            selected
                              ? 'border-amber-400 bg-amber-500/10'
                              : 'border-zinc-800 bg-zinc-900/70 hover:border-zinc-600'
                          } ${tok.reveal_layer === 0 ? 'opacity-65' : ''}`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {showImg && tok.image_url ? (
                              <img
                                src={tok.image_url}
                                alt={label}
                                className="h-8 w-8 shrink-0 rounded-full border border-zinc-700 object-cover"
                              />
                            ) : (
                              <span
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-black text-zinc-950"
                                style={{ backgroundColor: tok.color || '#f59e0b' }}
                              >
                                {label.slice(0, 2).toUpperCase()}
                              </span>
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-zinc-100">
                                {label}
                              </p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] text-zinc-400">
                                <span className="uppercase">{tok.entity_type}</span>
                                {v2?.stand_summoned && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-purple-500/20 px-1 text-purple-200">
                                    <Sparkles className="h-2.5 w-2.5" />
                                    {v2.stand_projected ? 'Proj.' : 'Stand'}
                                  </span>
                                )}
                                {v2?.is_pos_locked && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1 text-amber-200">
                                    <Lock className="h-2.5 w-2.5" />
                                  </span>
                                )}
                                {v2 && v2.colony_max != null && v2.colony_max > 0 && (
                                  <span className="rounded bg-zinc-800 px-1 font-mono text-zinc-200">
                                    {v2.colony_current ?? 0}/{v2.colony_max}
                                  </span>
                                )}
                                {isGm && tok.reveal_layer === 0 && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-zinc-800 px-1 text-zinc-300">
                                    <EyeOff className="h-2.5 w-2.5" />
                                    C0
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {canInspect && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectToken(tok);
                              }}
                              className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-950 p-1.5 text-zinc-300 hover:border-amber-400 hover:text-amber-300"
                              title="Checar card"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {/* Marcas privadas / secretas visíveis */}
      {extraMarkersV2.length > 0 && (
        <div className="rounded-2xl border border-sky-500/25 bg-sky-500/5 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase text-sky-300">
            <MapPin className="h-3.5 w-3.5" />
            Marcas no Mapa ({extraMarkersV2.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {extraMarkersV2.map((m) => {
              const selected = selectedId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectId(m.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                    selected
                      ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                      : 'border-sky-500/30 bg-zinc-950/80 text-zinc-200 hover:border-sky-400'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rotate-45 rounded-[2px]"
                    style={{ backgroundColor: m.color || '#38bdf8' }}
                  />
                  <span>{m.label}</span>
                  <span className="rounded bg-zinc-900 px-1 py-0.5 text-[9px] uppercase text-sky-300">
                    {m.visibility_scope === 'gm_only' ? 'Só GM' : 'Privada'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
