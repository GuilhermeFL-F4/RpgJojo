import { BookOpen, X } from 'lucide-react';
import type { RoomRulesConfig } from '../../types';
import { describeRollBands, resolveRulesConfig } from '../../lib/rulesConfig';

interface QuickRefModalProps {
  open: boolean;
  rulesConfig?: Partial<RoomRulesConfig> | null;
  onClose: () => void;
}

export function QuickRefModal({ open, rulesConfig, onClose }: QuickRefModalProps) {
  if (!open) return null;

  const cfg = resolveRulesConfig(rulesConfig);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/95 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-sm font-black text-zinc-50">
            <BookOpen className="h-4 w-4 text-amber-400" />
            Cola Rápida — Stand Bizarre RPG v1.1
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:text-white"
            aria-label="Fechar cola rápida"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-4 p-5 text-xs text-zinc-300 md:grid-cols-2">
          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-300">
              Piscina d6 (Sala Atual)
            </h3>
            <p className="font-semibold text-zinc-100">{describeRollBands(cfg)}</p>
            <ul className="space-y-1 text-[11px] text-zinc-400">
              <li>
                <strong className="text-zinc-200">Ranks:</strong> E=1d · D=2d · C=3d · B=4d · A=5d
                (Potencial é narrativo).
              </li>
              <li>
                <strong className="text-zinc-200">Teto / Piso:</strong> máx. {cfg.max_dice}d6; ≤ 0d
                rola {cfg.min_lowest_dice}d6 e pega o menor.
              </li>
              <li>
                <strong className="text-zinc-200">Comparação de Ranks:</strong> +2 ranks →{' '}
                {cfg.initiative_adv_2_bonus >= 0
                  ? `+${cfg.initiative_adv_2_bonus}d`
                  : `${cfg.initiative_adv_2_bonus}d`}{' '}
                · +1/0 → 0d · inimigo +1 → {cfg.initiative_diff_1_pen}d · inimigo +2 →{' '}
                {cfg.initiative_diff_2_pen}d.
              </li>
            </ul>
          </section>

          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-300">
              Zonas & Turno (Modo B)
            </h3>
            <ul className="space-y-1 text-[11px] text-zinc-400">
              <li>
                <strong className="text-zinc-200">Colado:</strong> 0–2m ·{' '}
                <strong className="text-zinc-200">Perto:</strong> 2–10m ·{' '}
                <strong className="text-zinc-200">Médio:</strong> 10–50m ·{' '}
                <strong className="text-zinc-200">Longe:</strong> 50m+.
              </li>
              <li>
                <strong className="text-zinc-200">No turno:</strong> 1 Movimento Curto (1 Zona) + 1
                Ação Principal (ou correr 2 Zonas) + Ações Livres (invocar/guardar Stand, fala
                curta, pegar algo leve).
              </li>
              <li>
                <strong className="text-zinc-200">Iniciativa:</strong> 6 = todos PCs primeiro ·
                4–5 = intercalado · 1–3 = inimigos primeiro.
              </li>
            </ul>
          </section>

          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-300">
              Reações (Não Gastam Ação Principal)
            </h3>
            <ul className="space-y-1 text-[11px] text-zinc-400">
              <li>
                <strong className="text-zinc-200">Esquivar (Vel./Físico):</strong> 6 ileso · 4–5
                −1 degrau ou perde posição · 1–3 golpe inteiro.
              </li>
              <li>
                <strong className="text-zinc-200">Bloquear (Dur./Poder):</strong> 6 ileso · 4–5 −1
                degrau (Dur A/B reduz +1) · 1–3 quebra.
              </li>
              <li>
                <strong className="text-zinc-200">Contra-atacar (Vel./Pre./Poder):</strong> 6 ileso
                e acerta · 4–5 acerta e toma −1 degrau (mín. 1 Leve) · 1–3 erra e toma inteiro.
              </li>
            </ul>
          </section>

          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-300">
              Ferimentos, Combo & Kakugo (Máx. {cfg.kakugo_max})
            </h3>
            <ul className="space-y-1 text-[11px] text-zinc-400">
              <li>
                <strong className="text-zinc-200">Escalada:</strong> 2 Leves → Moderado (−1d) →
                Grave (−2d) → Fora de Combate. Descanso curto apaga Leves.
              </li>
              <li>
                <strong className="text-zinc-200">Combo:</strong> 4–5 dá +{cfg.combo_bonus_dice}d
                ao aliado; 6/Crít também soma +{cfg.combo_damage_step_clean} degrau de dano.
              </li>
              <li>
                <strong className="text-zinc-200">Kakugo (1 pt):</strong> Subir 1 faixa (sem gerar
                crítico), Ação de Sacrifício (+1 Leve) ou Último Fôlego antes de cair.
              </li>
            </ul>
          </section>

          <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5 md:col-span-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-300">
              6 Complicações Rápidas (Resultados 4–5) & 5 Peças
            </h3>
            <p className="text-[11px] text-zinc-400">
              <strong className="text-zinc-200">Complicações:</strong> 1) Raspão · 2) Perde
              posição/cobertura · 3) Cenário piora · 4) Exposição/Alerta · 5) Item/limite no
              vermelho · 6) Custo colateral / +1 Tensão.
            </p>
            <p className="text-[11px] text-zinc-400">
              <strong className="text-zinc-200">5 Peças do Cenário:</strong> (1) Superfície/clima ·
              (2) Objeto móvel/ferramenta · (3) Energia/perigo natural · (4) Visão/som/cobertura ·
              (5) Elemento humano/urgência.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
