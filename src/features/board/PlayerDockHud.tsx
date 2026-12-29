import { useState } from 'react';
import {
  Backpack,
  EyeOff,
  Flame,
  HeartPulse,
  Loader2,
  MapPin,
  PackageOpen,
  ShieldAlert,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type {
  Character,
  Condition,
  KakugoMode,
  NarrativeTag,
  RoomRulesConfig,
  SceneToken,
  SceneTokenV2,
  SecretPreparation,
  ZoneKey,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { getHealthLabel, getHealthLabelPt, getWoundPenalty } from '../../lib/rules/wounds';
import { getInitialProjectedStandPos } from '../../lib/rules/zones';

interface PlayerDockHudProps {
  creds: SessionCreds;
  isGm?: boolean;
  combatActionBlocked?: boolean;
  combatActionBlockedReason?: string;
  character: Character | null;
  myToken: SceneToken | null;
  myTokenV2: SceneTokenV2 | null;
  sceneWidthMeters: number;
  sceneAspectRatio: number;
  standMoveArmed: boolean;
  rulesConfig: RoomRulesConfig;
  conditions: Condition[];
  narrativeTags: NarrativeTag[];
  secretPreparations: SecretPreparation[];
  onToggleStandMoveArm: () => void;
  onUseSecretPrep: (prepId: string) => void;
  onOpenSecretComposer: () => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

export function PlayerDockHud({
  creds,
  isGm = false,
  combatActionBlocked = false,
  combatActionBlockedReason,
  character,
  myToken,
  myTokenV2,
  sceneWidthMeters,
  sceneAspectRatio,
  standMoveArmed,
  rulesConfig,
  conditions,
  narrativeTags,
  secretPreparations,
  onToggleStandMoveArm,
  onUseSecretPrep,
  onOpenSecretComposer,
  onRefresh,
  onError,
}: PlayerDockHudProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [kakugoModalMode, setKakugoModalMode] = useState<Exclude<KakugoMode, 'upgrade_roll'> | null>(
    null,
  );
  const [kakugoReason, setKakugoReason] = useState('');
  const [showPocket, setShowPocket] = useState(false);
  const [showPreps, setShowPreps] = useState(false);

  if (!character) {
    return null;
  }

  const hideStandForViewer = !isGm && Boolean(character.optional_data?.stand_hidden_from_owner);
  const actionsLocked = !isGm && combatActionBlocked;

  const health = getHealthLabel(character.wounds);
  const woundPenalty = getWoundPenalty(character.wounds);
  const activeConditions = conditions.filter(
    (c) =>
      c.target_char_id === character.id ||
      (myToken !== null && c.target_token_id === myToken.id),
  );
  const activeTags = narrativeTags.filter(
    (t) =>
      (t.target_kind === 'character' && t.target_id === character.id) ||
      (myToken !== null && t.target_kind === 'token' && t.target_id === myToken.id),
  );
  const myPreps = secretPreparations.filter(
    (p) => p.owner_participant_id === character.participant_id,
  );
  const activePreps = myPreps.filter((p) => p.status === 'active');

  async function handleStandState(summoned: boolean, projected: boolean) {
    if (busy || !myToken || !character || actionsLocked) return;
    setBusy('stand');
    try {
      const maxZone = (character.core_data.max_zone || 'colado') as ZoneKey;
      const pos = projected
        ? getInitialProjectedStandPos(
            { x_pct: Number(myToken.x_pct), y_pct: Number(myToken.y_pct) },
            maxZone,
            sceneWidthMeters,
            sceneAspectRatio,
          )
        : { x_pct: Number(myToken.x_pct), y_pct: Number(myToken.y_pct) };

      await api.playerMoveOwnStand(creds, {
        summoned,
        projected,
        standXPct: pos.x_pct,
        standYPct: pos.y_pct,
      });
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao atualizar estado do Stand.');
    } finally {
      setBusy(null);
    }
  }

  async function handleDropItem(index: number) {
    if (busy || actionsLocked) return;
    setBusy(`drop_${index}`);
    try {
      await api.pickupOrDropItem(creds, {
        action: 'drop',
        itemIndex: index,
        dropX: myToken ? Number(myToken.x_pct) : 50,
        dropY: myToken ? Number(myToken.y_pct) : 50,
      });
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao largar item no mapa.');
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmKakugo() {
    if (!kakugoModalMode || busy) return;
    setBusy('kakugo');
    try {
      await api.playerSpendKakugoV2(creds, {
        mode: kakugoModalMode,
        reason: kakugoReason.trim() || 'Narrado em call',
      });
      setKakugoModalMode(null);
      setKakugoReason('');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Não foi possível gastar Kakugo.');
    } finally {
      setBusy(null);
    }
  }

  const healthColor =
    health === 'out'
      ? 'border-red-500/60 bg-red-500/20 text-red-200'
      : health === 'severe'
        ? 'border-red-500/40 bg-red-500/10 text-red-300'
        : health === 'moderate'
          ? 'border-orange-500/40 bg-orange-500/10 text-orange-300'
          : health === 'light'
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';

  return (
    <>
      <section className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/85 p-3">
        {/* Linha principal: Personagem, Ferimentos, Kakugo, Stand, Bolso e Carteira Secreta */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Identidade & Ferimentos */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0">
              <p className="text-xs font-black text-zinc-100">
                {character.core_data.char_name || 'Meu Personagem'}
              </p>
              {!hideStandForViewer && (
                <p className="text-[10px] text-purple-300">
                  {character.core_data.stand_name || 'Sem Stand definido'}
                </p>
              )}
            </div>

            {/* Caixas de Ferimento */}
            <div
              className={`inline-flex items-center gap-2 rounded-xl border px-2.5 py-1 text-[11px] font-bold ${healthColor}`}
            >
              <HeartPulse className="h-3.5 w-3.5" />
              <span>{getHealthLabelPt(health)}</span>
              <div className="flex items-center gap-1 text-[9px] font-mono">
                {character.wounds.light.map((filled, idx) => (
                  <span
                    key={`l_${idx}`}
                    title="Ferimento Leve"
                    className={`h-2.5 w-2.5 rounded-sm border ${
                      filled ? 'border-amber-300 bg-amber-400' : 'border-zinc-600 bg-zinc-950'
                    }`}
                  />
                ))}
                {character.wounds.moderate.map((filled, idx) => (
                  <span
                    key={`m_${idx}`}
                    title="Ferimento Moderado (-1d)"
                    className={`h-2.5 w-2.5 rounded-sm border ${
                      filled ? 'border-orange-300 bg-orange-400' : 'border-zinc-600 bg-zinc-950'
                    }`}
                  />
                ))}
                {character.wounds.severe.map((filled, idx) => (
                  <span
                    key={`s_${idx}`}
                    title="Ferimento Grave (-2d)"
                    className={`h-2.5 w-2.5 rounded-sm border ${
                      filled ? 'border-red-300 bg-red-500' : 'border-zinc-600 bg-zinc-950'
                    }`}
                  />
                ))}
              </div>
              {woundPenalty < 0 && (
                <span className="rounded bg-zinc-950/80 px-1 py-0.5 font-mono text-[10px]">
                  {woundPenalty}d
                </span>
              )}
            </div>

            {/* Kakugo */}
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-purple-500/35 bg-purple-500/10 px-2.5 py-1 text-[11px]">
              <Flame className="h-3.5 w-3.5 text-purple-300" />
              <span className="font-bold text-purple-200">
                Kakugo {character.kakugo}/{rulesConfig.kakugo_max}
              </span>
              {character.kakugo >= 1 && rulesConfig.kakugo_sacrifice_enabled && (
                <button
                  type="button"
                  disabled={busy !== null || actionsLocked}
                  onClick={() => {
                    setKakugoReason('');
                    setKakugoModalMode('sacrifice_action');
                  }}
                  className="rounded-md border border-purple-400/50 bg-zinc-950 px-1.5 py-0.5 text-[10px] font-semibold text-purple-200 hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
                  title={
                    actionsLocked
                      ? combatActionBlockedReason || 'Aguarde seu turno'
                      : 'Gastar 1 Kakugo + 1 Leve para Ação de Sacrifício'
                  }
                >
                  Sacrifício
                </button>
              )}
              {character.kakugo >= 1 &&
                character.wounds.out &&
                rulesConfig.kakugo_last_breath_enabled && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      setKakugoReason('');
                      setKakugoModalMode('last_breath');
                    }}
                    className="rounded-md bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-red-400"
                    title="Gastar 1 Kakugo para ficar de pé (Último Fôlego)"
                  >
                    Último Fôlego!
                  </button>
                )}
            </div>
          </div>

          {/* Controles rápidos: Stand, Bolso, Preparações Secretas */}
          <div className="flex flex-wrap items-center gap-1.5">
            {myToken && myTokenV2 && !hideStandForViewer && (
              <div
                className="inline-flex items-center gap-1 rounded-xl border border-purple-500/30 bg-zinc-950 p-1 text-[11px]"
                title={actionsLocked ? combatActionBlockedReason : undefined}
              >
                <button
                  type="button"
                  disabled={busy !== null || actionsLocked}
                  onClick={() => void handleStandState(!myTokenV2.stand_summoned, false)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold transition disabled:opacity-40 ${
                    myTokenV2.stand_summoned
                      ? 'bg-purple-500 text-white'
                      : 'text-zinc-300 hover:text-purple-200'
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  {myTokenV2.stand_summoned ? 'Stand ON' : 'Invocar'}
                </button>
                {myTokenV2.stand_summoned && (
                  <>
                    <button
                      type="button"
                      disabled={busy !== null || actionsLocked}
                      onClick={() => void handleStandState(true, !myTokenV2.stand_projected)}
                      className={`rounded-lg px-2 py-0.5 font-semibold transition disabled:opacity-40 ${
                        myTokenV2.stand_projected
                          ? 'bg-sky-500/25 text-sky-200'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {myTokenV2.stand_projected ? 'Acoplar' : 'Projetar'}
                    </button>
                    {myTokenV2.stand_projected && (
                      <button
                        type="button"
                        disabled={actionsLocked}
                        onClick={onToggleStandMoveArm}
                        className={`rounded-lg px-2 py-0.5 font-bold transition disabled:opacity-40 ${
                          standMoveArmed
                            ? 'bg-amber-400 text-zinc-950'
                            : 'border border-purple-400/40 text-purple-200 hover:bg-purple-500/20'
                        }`}
                      >
                        {standMoveArmed ? 'Clique no mapa' : 'Mover Stand'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setShowPocket((v) => !v);
                setShowPreps(false);
              }}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
                showPocket
                  ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                  : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
              }`}
            >
              <Backpack className="h-3.5 w-3.5 text-emerald-400" />
              Bolso ({character.pocket_items.length})
            </button>

            <button
              type="button"
              onClick={() => {
                setShowPreps((v) => !v);
                setShowPocket(false);
              }}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
                showPreps
                  ? 'border-sky-400 bg-sky-500/15 text-sky-200'
                  : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5 text-sky-400" />
              Segredos ({activePreps.length})
            </button>

            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />}
          </div>
        </div>

        {/* Tags Narrativas e Condições ativas no personagem */}
        {(activeConditions.length > 0 || activeTags.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/80 pt-2 text-[10px]">
            {activeConditions.map((cond) => (
              <span
                key={cond.id}
                className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-semibold text-red-200"
              >
                <ShieldAlert className="h-3 w-3" />
                {cond.name}
                {cond.dice_mod !== 0 && (
                  <span className="font-mono">
                    {cond.dice_mod > 0 ? `+${cond.dice_mod}d` : `${cond.dice_mod}d`}
                  </span>
                )}
              </span>
            ))}
            {activeTags.map((tag) => (
              <span
                key={tag.id}
                title={tag.detail || tag.label}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-semibold text-zinc-200"
              >
                <Tag className="h-2.5 w-2.5 text-purple-400" />
                {tag.label}
                {tag.dice_mod !== null && tag.dice_mod !== 0 && (
                  <span className="font-mono text-amber-300">
                    {tag.dice_mod > 0 ? `+${tag.dice_mod}d` : `${tag.dice_mod}d`}
                  </span>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Drawer rápido: Bolso */}
        {showPocket && (
          <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-zinc-950/90 p-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-300">Itens no Bolso</span>
              <button
                type="button"
                onClick={() => setShowPocket(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {character.pocket_items.length === 0 ? (
              <p className="text-[11px] text-zinc-500">
                Bolso vazio. Pegue itens no mapa ou receba do Mestre.
              </p>
            ) : (
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {character.pocket_items.map((item, idx) => (
                  <li
                    key={`${item.name}_${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-zinc-100">{item.name}</p>
                      {item.note && <p className="truncate text-[10px] text-zinc-400">{item.note}</p>}
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null || actionsLocked}
                      onClick={() => void handleDropItem(idx)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-zinc-300 hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
                      title={
                        actionsLocked
                          ? combatActionBlockedReason || 'Aguarde seu turno'
                          : 'Colocar este item no mapa na sua posição'
                      }
                    >
                      <PackageOpen className="h-3 w-3" />
                      Largar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Drawer rápido: Carteira de Preparações Secretas */}
        {showPreps && (
          <div className="space-y-2 rounded-xl border border-sky-500/30 bg-zinc-950/90 p-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sky-300">
                Minha Carteira de Preparações Secretas (só você e o Mestre veem)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPreps(false);
                    onOpenSecretComposer();
                  }}
                  className="rounded-md bg-sky-400 px-2 py-0.5 text-[10px] font-bold text-zinc-950 hover:bg-sky-300"
                >
                  + Nova Ação Secreta
                </button>
                <button
                  type="button"
                  onClick={() => setShowPreps(false)}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            {myPreps.length === 0 ? (
              <p className="text-[11px] text-zinc-500">
                Nenhuma preparação secreta registrada ainda. Envie uma Ação Secreta ao Mestre para
                preparar armadilhas, marcas ou jogadas ocultas.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {myPreps.map((prep) => (
                  <li
                    key={prep.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-zinc-100">{prep.title}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                            prep.status === 'active'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : prep.status === 'used'
                                ? 'bg-zinc-800 text-zinc-400'
                                : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {prep.status === 'active'
                            ? 'Ativa'
                            : prep.status === 'used'
                              ? 'Usada'
                              : prep.status === 'failed'
                                ? 'Falhou'
                                : 'Descartada'}
                        </span>
                        {prep.linked_token_id && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-sky-300">
                            <MapPin className="h-2.5 w-2.5" />
                            Marca no mapa
                          </span>
                        )}
                      </div>
                      {prep.description && (
                        <p className="mt-0.5 text-[11px] text-zinc-400">{prep.description}</p>
                      )}
                    </div>
                    {prep.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowPreps(false);
                          onUseSecretPrep(prep.id);
                        }}
                        className="rounded-lg bg-amber-400 px-2.5 py-1 text-[10px] font-bold text-zinc-950 hover:bg-amber-300"
                      >
                        Vincular à Ação
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Modal curto de Kakugo (exige Motivo narrativo) */}
      {kakugoModalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
          onClick={() => setKakugoModalMode(null)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-purple-500/40 bg-zinc-950 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="flex items-center gap-2 text-sm font-black text-purple-200">
                <Flame className="h-4 w-4 text-purple-400" />
                {kakugoModalMode === 'last_breath'
                  ? 'Kakugo — Último Fôlego'
                  : 'Kakugo — Ação de Sacrifício (+1 Leve)'}
              </h3>
              <button
                type="button"
                onClick={() => setKakugoModalMode(null)}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-400">
              {kakugoModalMode === 'last_breath'
                ? 'Gasta 1 Determinação para ficar de pé e agir apesar de estar Fora de Combate.'
                : 'Gasta 1 Determinação e recebe 1 ferimento Leve para realizar uma ação heroica ou imediata.'}
            </p>

            <label className="block space-y-1 text-xs font-semibold text-zinc-200">
              Nota opcional (ou apenas narre na call)
              <textarea
                rows={2}
                value={kakugoReason}
                onChange={(e) => setKakugoReason(e.target.value)}
                placeholder="Opcional — deixe vazio se já narrou em voz na call..."
                className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-purple-400"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setKakugoModalMode(null)}
                className="rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleConfirmKakugo()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-500 px-4 py-2 text-xs font-bold text-white hover:bg-purple-400 disabled:opacity-40"
              >
                {busy === 'kakugo' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirmar Kakugo (-1)
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
