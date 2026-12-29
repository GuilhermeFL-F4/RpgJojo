import type { RankValue, StandStatKey, StandStats } from '../../types';

interface StandRadarChartProps {
  stats: StandStats;
  anchors?: Partial<Record<StandStatKey, string>>;
  compact?: boolean;
  color?: string;
}

const AXES: Array<{ key: StandStatKey; label: string; angleDeg: number }> = [
  { key: 'poder', label: 'Poder', angleDeg: -90 },
  { key: 'velocidade', label: 'Veloc.', angleDeg: -30 },
  { key: 'alcance', label: 'Alcance', angleDeg: 30 },
  { key: 'durabilidade', label: 'Durab.', angleDeg: 90 },
  { key: 'precisao', label: 'Precisão', angleDeg: 150 },
  { key: 'potencial', label: 'Potenc.', angleDeg: 210 },
];

const RANK_LEVEL: Record<RankValue, number> = {
  Ø: 0,
  '?': 0,
  E: 1,
  D: 2,
  C: 3,
  B: 4,
  A: 5,
  '∞': 5.65,
};

const CX = 140;
const CY = 126;
const MAX_R = 72;
const LABEL_R = 98;
const GRID_LEVELS = [1, 2, 3, 4, 5];

function polarPoint(angleDeg: number, radius: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: CX + Math.cos(rad) * radius,
    y: CY + Math.sin(rad) * radius,
  };
}

function buildPolygonPoints(radii: number[]): string {
  return AXES.map((axis, idx) => {
    const pt = polarPoint(axis.angleDeg, radii[idx]);
    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
  }).join(' ');
}

export function StandRadarChart({
  stats,
  anchors,
  compact = false,
  color = '#fbbf24',
}: StandRadarChartProps) {
  const valueRadii = AXES.map((axis) => {
    const rank = stats[axis.key];
    return (RANK_LEVEL[rank] / 5) * MAX_R;
  });

  const dataPolygon = buildPolygonPoints(valueRadii);
  const hasUnknown = AXES.some((axis) => stats[axis.key] === '?');

  return (
    <div className={`mx-auto w-full ${compact ? 'max-w-[240px]' : 'max-w-[300px]'}`}>
      <svg
        viewBox="0 0 280 252"
        className="h-auto w-full select-none"
        role="img"
        aria-label="Gráfico hexagonal de status do Stand"
      >
        {/* Anéis de grade (E → A) */}
        {GRID_LEVELS.map((level) => {
          const r = (level / 5) * MAX_R;
          return (
            <polygon
              key={level}
              points={buildPolygonPoints(AXES.map(() => r))}
              fill={level === 5 ? 'rgba(24, 24, 27, 0.7)' : 'none'}
              stroke={level === 5 ? '#52525b' : '#27272a'}
              strokeWidth={level === 5 ? 1.5 : 1}
            />
          );
        })}

        {/* Eixos */}
        {AXES.map((axis) => {
          const outer = polarPoint(axis.angleDeg, MAX_R);
          return (
            <line
              key={axis.key}
              x1={CX}
              y1={CY}
              x2={outer.x}
              y2={outer.y}
              stroke="#3f3f46"
              strokeWidth={1}
            />
          );
        })}

        {/* Polígono do Stand */}
        <polygon
          points={dataPolygon}
          fill={color}
          fillOpacity={0.22}
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeDasharray={hasUnknown ? '5 4' : undefined}
        />

        {/* Vértices e marcadores especiais */}
        {AXES.map((axis, idx) => {
          const rank = stats[axis.key];
          const pt = polarPoint(axis.angleDeg, valueRadii[idx]);
          const anchorText = anchors?.[axis.key];
          const isInf = rank === '∞';
          const isUnknown = rank === '?';

          return (
            <g key={`dot-${axis.key}`}>
              {isInf && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={7}
                  fill="rgba(168, 85, 247, 0.28)"
                  stroke="#c084fc"
                  strokeWidth={1}
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isUnknown ? 4 : 3.5}
                fill={isInf ? '#c084fc' : isUnknown ? '#71717a' : color}
                stroke="#09090b"
                strokeWidth={1.5}
              >
                <title>
                  {axis.label}: {rank}
                  {anchorText ? ` (${anchorText})` : ''}
                </title>
              </circle>
            </g>
          );
        })}

        {/* Rótulos e Ranks */}
        {AXES.map((axis) => {
          const rank = stats[axis.key];
          const pt = polarPoint(axis.angleDeg, LABEL_R);
          const anchorText = anchors?.[axis.key];
          const textAnchor =
            Math.abs(pt.x - CX) < 12 ? 'middle' : pt.x > CX ? 'start' : 'end';

          return (
            <g key={`label-${axis.key}`}>
              <title>
                {axis.label}: {rank}
                {anchorText ? ` — ${anchorText}` : ''}
              </title>
              <text
                x={pt.x}
                y={pt.y - 4}
                textAnchor={textAnchor}
                className="fill-zinc-400 text-[10px] font-semibold uppercase tracking-wide"
              >
                {axis.label}
              </text>
              <text
                x={pt.x}
                y={pt.y + 12}
                textAnchor={textAnchor}
                className={`text-[15px] font-black ${
                  rank === '∞'
                    ? 'fill-purple-300'
                    : rank === 'A'
                      ? 'fill-amber-300'
                      : rank === '?'
                        ? 'fill-zinc-500'
                        : 'fill-zinc-100'
                }`}
              >
                {rank}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}