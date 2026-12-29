import type { SceneToken, ZoneKey } from '../../types';

export const ZONE_ORDER: readonly ZoneKey[] = ['colado', 'perto', 'medio', 'longe'];

export const ZONE_META: Record<
  ZoneKey,
  { label: string; rangeLabel: string; maxMeters: number; color: string }
> = {
  colado: { label: 'Colado', rangeLabel: '≤ 2m', maxMeters: 2, color: '#ef4444' },
  perto: { label: 'Perto', rangeLabel: '2–10m', maxMeters: 10, color: '#f59e0b' },
  medio: { label: 'Médio', rangeLabel: '10–50m', maxMeters: 50, color: '#3b82f6' },
  longe: { label: 'Longe', rangeLabel: '> 50m', maxMeters: Number.POSITIVE_INFINITY, color: '#8b5cf6' },
};

export interface SceneWidthPreset {
  id: string;
  label: string;
  widthMeters: number;
}

export const SCENE_WIDTH_PRESETS: readonly SceneWidthPreset[] = [
  { id: 'room', label: 'Sala (10m)', widthMeters: 10 },
  { id: 'diner', label: 'Lanchonete / Quadra (25m)', widthMeters: 25 },
  { id: 'parking', label: 'Estacionamento (60m)', widthMeters: 60 },
  { id: 'block', label: 'Quarteirão (150m)', widthMeters: 150 },
];

export interface TokenDistanceInfo {
  meters: number;
  zone: ZoneKey;
  formatted: string;
  overridden: boolean;
}

export interface RangeRingPct {
  rxPct: number;
  ryPct: number;
  radiusMeters: number;
  coversWholeScene: boolean;
}

export function getZoneIndex(zone: ZoneKey): number {
  return ZONE_ORDER.indexOf(zone);
}

/**
 * Converte delta percentual (x_pct / y_pct) em metros reais preservando aspect_ratio da cena.
 */
export function pctToMeters(
  dxPct: number,
  dyPct: number,
  widthMeters: number,
  aspectRatio = 1.778,
): number {
  const safeWidth = Math.max(1, widthMeters);
  const safeRatio = Math.max(0.2, aspectRatio);
  const heightMeters = safeWidth / safeRatio;

  const dxMeters = (dxPct / 100) * safeWidth;
  const dyMeters = (dyPct / 100) * heightMeters;

  return Math.hypot(dxMeters, dyMeters);
}

export function distanceMetersBetweenTokens(
  a: Pick<SceneToken, 'x_pct' | 'y_pct'>,
  b: Pick<SceneToken, 'x_pct' | 'y_pct'>,
  widthMeters: number,
  aspectRatio = 1.778,
): number {
  return pctToMeters(b.x_pct - a.x_pct, b.y_pct - a.y_pct, widthMeters, aspectRatio);
}

/**
 * Faixas oficiais de distância (Stand Bizarre RPG v1.1):
 * <= 2m Colado | > 2m e <= 10m Perto | > 10m e <= 50m Médio | > 50m Longe
 */
export function distanceToZone(meters: number): ZoneKey {
  if (meters <= 2) return 'colado';
  if (meters <= 10) return 'perto';
  if (meters <= 50) return 'medio';
  return 'longe';
}

export function formatMetersPt(meters: number): string {
  return `${meters.toFixed(1).replace('.', ',')}m`;
}

export function formatDistance(meters: number, zone?: ZoneKey): string {
  const resolved = zone ?? distanceToZone(meters);
  return `${formatMetersPt(meters)} · ${ZONE_META[resolved].label}`;
}

export function getDistanceInfoBetweenTokens(
  from: Pick<SceneToken, 'x_pct' | 'y_pct'>,
  to: Pick<SceneToken, 'x_pct' | 'y_pct' | 'zone_override'>,
  widthMeters: number,
  aspectRatio = 1.778,
): TokenDistanceInfo {
  const meters = distanceMetersBetweenTokens(from, to, widthMeters, aspectRatio);
  const computedZone = distanceToZone(meters);
  const zone = to.zone_override ?? computedZone;

  return {
    meters,
    zone,
    formatted: to.zone_override
      ? `${ZONE_META[zone].label} (fixada)`
      : formatDistance(meters, zone),
    overridden: to.zone_override !== null,
  };
}

/**
 * Quantas Zonas um deslocamento em metros equivale para a economia do Modo B.
 * (1 Zona = movimento livre · 2+ Zonas = consome Ação Principal.)
 */
export function estimateZonesMovedByDistance(meters: number): number {
  if (meters <= 0.4) return 0;
  if (meters <= 10) return 1;
  if (meters <= 50) return 2;
  return 3;
}

export function zonesMovedBetween(from: ZoneKey, to: ZoneKey): number {
  return Math.abs(getZoneIndex(to) - getZoneIndex(from));
}

/**
 * Calcula raios percentuais elípticos para o anel de alcance do Stand renderizar
 * como um círculo geometricamente real em telas PC/Mobile de qualquer proporção.
 */
export function getStandRangeRadiusPct(
  maxZone: ZoneKey,
  widthMeters: number,
  aspectRatio = 1.778,
): RangeRingPct {
  const safeWidth = Math.max(1, widthMeters);
  const safeRatio = Math.max(0.2, aspectRatio);
  const heightMeters = safeWidth / safeRatio;

  if (maxZone === 'longe') {
    return {
      rxPct: 100,
      ryPct: 100,
      radiusMeters: Math.hypot(safeWidth, heightMeters),
      coversWholeScene: true,
    };
  }

  const radiusMeters = ZONE_META[maxZone].maxMeters;
  return {
    rxPct: (radiusMeters / safeWidth) * 100,
    ryPct: (radiusMeters / heightMeters) * 100,
    radiusMeters,
    coversWholeScene: false,
  };
}

/**
 * Calcula posição inicial segura (%) para projetar um Stand sempre dentro do seu alcance real.
 */
export function getInitialProjectedStandPos(
  origin: { x_pct: number; y_pct: number },
  maxZone: ZoneKey,
  widthMeters: number,
  aspectRatio = 1.778,
): { x_pct: number; y_pct: number } {
  const safeWidth = Math.max(1, widthMeters);
  const safeRatio = Math.max(0.2, aspectRatio);
  const heightMeters = safeWidth / safeRatio;
  const maxMeters = ZONE_META[maxZone].maxMeters;
  const desiredMeters = Number.isFinite(maxMeters) ? Math.min(1.6, maxMeters * 0.65) : Math.min(3, safeWidth * 0.06);

  const dxPct = Math.min(8, Math.max(1.2, (desiredMeters / safeWidth) * 100));
  const dyPct = Math.min(8, Math.max(1.2, (desiredMeters * 0.45 / heightMeters) * 100));

  const candidateX = origin.x_pct + dxPct <= 96 ? origin.x_pct + dxPct : Math.max(4, origin.x_pct - dxPct);
  const candidateY = origin.y_pct - dyPct >= 4 ? origin.y_pct - dyPct : Math.min(96, origin.y_pct + dyPct);

  return {
    x_pct: Number(candidateX.toFixed(2)),
    y_pct: Number(candidateY.toFixed(2)),
  };
}

/**
 * Se um ponto alvo ultrapassar maxMeters a partir de origin, traz o ponto para dentro da borda do raio.
 */
export function clampPointToMaxMeters(
  origin: { x_pct: number; y_pct: number },
  point: { x_pct: number; y_pct: number },
  maxMeters: number,
  widthMeters: number,
  aspectRatio = 1.778,
): { x_pct: number; y_pct: number; clamped: boolean } {
  if (!Number.isFinite(maxMeters)) {
    return { x_pct: point.x_pct, y_pct: point.y_pct, clamped: false };
  }
  const dist = distanceMetersBetweenTokens(origin, point, widthMeters, aspectRatio);
  if (dist <= maxMeters || dist === 0) {
    return { x_pct: point.x_pct, y_pct: point.y_pct, clamped: false };
  }
  const ratio = (maxMeters * 0.95) / dist;
  const nx = Math.min(98, Math.max(2, origin.x_pct + (point.x_pct - origin.x_pct) * ratio));
  const ny = Math.min(98, Math.max(2, origin.y_pct + (point.y_pct - origin.y_pct) * ratio));
  return {
    x_pct: Number(nx.toFixed(2)),
    y_pct: Number(ny.toFixed(2)),
    clamped: true,
  };
}

/**
 * Organiza os tokens na Vista Alternativa de 4 Colunas (Colado · Perto · Médio · Longe).
 * Se nenhum token de referência for escolhido, distribui pelo eixo X do mapa (25% cada faixa).
 */
export function autoZoneLayout(
  tokens: SceneToken[],
  referenceTokenId: string | null,
  widthMeters: number,
  aspectRatio = 1.778,
): Record<ZoneKey, SceneToken[]> {
  const buckets: Record<ZoneKey, SceneToken[]> = {
    colado: [],
    perto: [],
    medio: [],
    longe: [],
  };

  const reference = referenceTokenId
    ? tokens.find((t) => t.id === referenceTokenId) ?? null
    : null;

  for (const token of tokens) {
    if (token.zone_override) {
      buckets[token.zone_override].push(token);
      continue;
    }

    if (reference) {
      if (token.id === reference.id) {
        buckets.colado.push(token);
      } else {
        const dist = distanceMetersBetweenTokens(reference, token, widthMeters, aspectRatio);
        buckets[distanceToZone(dist)].push(token);
      }
      continue;
    }

    // Sem token âncora: fallback intuitivo por faixas horizontais
    if (token.x_pct < 25) buckets.colado.push(token);
    else if (token.x_pct < 50) buckets.perto.push(token);
    else if (token.x_pct < 75) buckets.medio.push(token);
    else buckets.longe.push(token);
  }

  return buckets;
}