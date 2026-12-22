import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  Loader2,
  MapPin,
  Plus,
  Save,
  Search,
  Sparkles,
  Swords,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_TOKEN_VISIBILITY,
  type EntityMove,
  type EntityTemplate,
  type EntityType,
  type RankValue,
  type ReactionType,
  type RoomRulesConfig,
  type StandStats,
  type TemplateKind,
  type TokenVisibility,
  type WoundSeverity,
} from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';
import { WOUND_PRESETS, createWoundsFromSchema } from '../../lib/rules/wounds';
import { InspectCardModal, inspectFromToken } from '../../components/InspectCardModal';
import { VisibilityControls } from '../../components/VisibilityControls';

interface TemplatesTabProps {
  creds: SessionCreds;
  roomId: string;
  activeSceneId: string | null;
  templates: EntityTemplate[];
  rulesConfig?: RoomRulesConfig;
  onRefresh: () => Promise<void>;
}

// Ajuste estes valores se o union TemplateKind em src/types/rules.ts usar outros literais
const TEMPLATE_KIND_OPTIONS: ReadonlyArray<{
  value: TemplateKind;
  label: string;
  entityType: EntityType;
  color: string;
}> = [
  { value: 'npc', label: 'NPC / Civil', entityType: 'npc', color: '#38bdf8' },
  { value: 'enemy', label: 'Inimigo / Stand', entityType: 'enemy', color: '#ef4444' },
  { value: 'item', label: 'Item Pegável', entityType: 'item', color: '#10b981' },
  { value: 'prop', label: 'Objeto / Pista', entityType: 'prop', color: '#a1a1aa' },
];

const STAND_AXES: ReadonlyArray<{ key: keyof StandStats; label: string }> = [
  { key: 'poder', label: 'POD' },
  { key: 'velocidade', label: 'VEL' },
  { key: 'alcance', label: 'ALC' },
  { key: 'durabilidade', label: 'DUR' },
  { key: 'precisao', label: 'PRE' },
  { key: 'potencial', label: 'POT' },
];

const RANK_VALUES: readonly RankValue[] = ['E', 'D', 'C', 'B', 'A', '∞', 'Ø'];

const DAMAGE_OPTIONS: ReadonlyArray<{ value: WoundSeverity | 'tactical'; label: string }> = [
  { value: 'light', label: 'Leve' },
  { value: 'moderate', label: 'Moderado' },
  { value: 'severe', label: 'Grave' },
  { value: 'tactical', label: 'Tático (sem dano direto)' },
];

const REACTION_OPTIONS: ReadonlyArray<{ value: ReactionType; label: string }> = [
  { value: 'bloquear', label: 'Bloquear' },
  { value: 'esquivar', label: 'Esquivar' },
  { value: 'contra_atacar', label: 'Contra-atacar' },
];

function getKindMeta(kind: TemplateKind) {
  return (
    TEMPLATE_KIND_OPTIONS.find((opt) => opt.value === kind) ?? TEMPLATE_KIND_OPTIONS[0]
  );
}

function createEmptyTemplate(roomId: string, rulesConfig?: RoomRulesConfig): EntityTemplate {
  const now = new Date().toISOString();
  const defaultKind = TEMPLATE_KIND_OPTIONS[0].value;
  return {
    id: crypto.randomUUID(),
    room_id: roomId,
    kind: defaultKind,
    name: 'Novo template',
    category: '',
    is_generic: false,
    icon_key: defaultKind,
    avatar_url: null,
    stand_name: '',
    stand_art_url: null,
    visibility_config: {
      ...(rulesConfig?.default_token_visibility ?? DEFAULT_TOKEN_VISIBILITY),
    },
    layer_1: '',
    layer_2: '',
    layer_3: '',
    stats: {},
    wounds_schema: { ...(rulesConfig?.default_wounds_schema ?? WOUND_PRESETS.standard) },
    rule_summary: '',
    clues: [],
    weakness: '',
    moves: [],
    is_pickable: false,
    gm_secret_notes: '',
    created_at: now,
    updated_at: now,
  };
}

function cloneTemplate(tpl: EntityTemplate): EntityTemplate {
  return {
    ...tpl,
    visibility_config: {
      ...DEFAULT_TOKEN_VISIBILITY,
      ...(tpl.visibility_config ?? {}),
    },
    stats: { ...(tpl.stats ?? {}) },
    wounds_schema: {
      light: tpl.wounds_schema?.light ?? 2,
      moderate: tpl.wounds_schema?.moderate ?? 1,
      severe: tpl.wounds_schema?.severe ?? 1,
    },
    clues: [...(tpl.clues ?? [])],
    moves: (tpl.moves ?? []).map((m) => ({
      ...m,
      allowed_reactions: [...(m.allowed_reactions ?? [])],
    })),
  };
}

function createEmptyMove(): EntityMove {
  return {
    id: crypto.randomUUID(),
    name: 'Novo golpe',
    stat_label: 'Poder Destrutivo',
    rank: 'C',
    damage: 'light',
    effect: '',
    allowed_reactions: ['bloquear', 'esquivar'],
    is_aoe: false,
  };
}

export function TemplatesTab({
  creds,
  roomId,
  activeSceneId,
  templates,
  rulesConfig,
  onRefresh,
}: TemplatesTabProps) {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<TemplateKind | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(templates[0]?.id ?? null);
  const [draft, setDraft] = useState<EntityTemplate | null>(null);
  const [isNewUnsaved, setIsNewUnsaved] = useState(false);
  const [newClue, setNewClue] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewAsPlayer, setPreviewAsPlayer] = useState(true);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? null,
    [templates, selectedId],
  );

  useEffect(() => {
    if (isNewUnsaved) return;
    if (selectedTemplate) {
      setDraft(cloneTemplate(selectedTemplate));
      return;
    }
    if (templates.length > 0 && !selectedId) {
      setSelectedId(templates[0].id);
    } else if (!selectedTemplate && templates.length === 0) {
      setDraft(null);
    }
  }, [selectedTemplate, templates, selectedId, isNewUnsaved]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((t) => {
      if (kindFilter !== 'all' && t.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        (t.stand_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [templates, search, kindFilter]);

  const inputClass =
    'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-amber-400';

  function updateDraft<K extends keyof EntityTemplate>(key: K, value: EntityTemplate[K]) {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function handleNew() {
    const fresh = createEmptyTemplate(roomId, rulesConfig);
    setIsNewUnsaved(true);
    setSelectedId(fresh.id);
    setDraft(fresh);
    setError(null);
  }

  function handleSelect(tpl: EntityTemplate) {
    setIsNewUnsaved(false);
    setSelectedId(tpl.id);
    setDraft(cloneTemplate(tpl));
    setError(null);
  }

  function handleDuplicate() {
    if (!draft) return;
    const now = new Date().toISOString();
    const copy: EntityTemplate = {
      ...cloneTemplate(draft),
      id: crypto.randomUUID(),
      name: `${draft.name} (Cópia)`,
      created_at: now,
      updated_at: now,
    };
    setIsNewUnsaved(true);
    setSelectedId(copy.id);
    setDraft(copy);
    setFeedback('Cópia criada no editor. Clique em Salvar Template para gravar.');
  }

  async function handleSave() {
    if (!draft || !draft.name.trim()) {
      setError('Dê um nome ao template antes de salvar.');
      return;
    }
    setBusyAction('save');
    setError(null);
    setFeedback(null);
    try {
      const saved = await api.gmUpsertTemplate(creds, {
        ...draft,
        name: draft.name.trim(),
        category: draft.category.trim(),
        icon_key: draft.icon_key.trim() || draft.kind,
      });
      setIsNewUnsaved(false);
      setSelectedId(saved.id);
      setDraft(cloneTemplate(saved));
      await onRefresh();
      setFeedback(`Template "${saved.name}" salvo.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar template.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDelete() {
    if (!draft) return;
    if (isNewUnsaved) {
      setIsNewUnsaved(false);
      setSelectedId(templates[0]?.id ?? null);
      setDraft(templates[0] ? cloneTemplate(templates[0]) : null);
      return;
    }
    if (!window.confirm(`Excluir o template "${draft.name}"?`)) return;

    setBusyAction('delete');
    setError(null);
    setFeedback(null);
    try {
      await api.gmDeleteTemplate(creds, draft.id);
      setSelectedId(null);
      setDraft(null);
      await onRefresh();
      setFeedback('Template excluído.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir template.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSpawn(tpl: EntityTemplate) {
    if (!activeSceneId) {
      setError('Ative um cenário antes de spawnar tokens.');
      return;
    }
    setBusyAction(`spawn_${tpl.id}`);
    setError(null);
    setFeedback(null);
    try {
      const kindMeta = getKindMeta(tpl.kind);
      await api.gmSpawnToken(creds, {
        scene_id: activeSceneId,
        template_id: isNewUnsaved ? null : tpl.id,
        entity_type: kindMeta.entityType,
        icon_key: tpl.icon_key || tpl.kind,
        label: tpl.name,
        color: kindMeta.color,
        image_url: tpl.avatar_url,
        stand_name: tpl.stand_name || null,
        stand_art_url: tpl.stand_art_url || null,
        stats: { ...(tpl.stats ?? {}) } as Record<string, unknown>,
        rule_summary: tpl.rule_summary || null,
        visibility_config: {
          ...DEFAULT_TOKEN_VISIBILITY,
          ...(tpl.visibility_config ?? {}),
        },
        x_pct: 50,
        y_pct: 50,
        reveal_layer: kindMeta.entityType === 'enemy' ? 0 : 1,
        is_pickable: tpl.is_pickable || kindMeta.entityType === 'item',
        layer_1: tpl.layer_1,
        layer_2: tpl.layer_2,
        layer_3: tpl.layer_3,
        current_wounds: createWoundsFromSchema(tpl.wounds_schema),
        gm_only_notes: tpl.gm_secret_notes,
      });
      await onRefresh();
      setFeedback(`"${tpl.name}" spawnado no centro do cenário ativo.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao spawnar template.');
    } finally {
      setBusyAction(null);
    }
  }

  function updateStatAxis(axis: keyof StandStats, raw: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextStats: Partial<StandStats> = { ...(prev.stats ?? {}) };
      if (raw === '') {
        delete nextStats[axis];
      } else {
        nextStats[axis] = raw as RankValue;
      }
      return { ...prev, stats: nextStats };
    });
  }

  function addClue() {
    const trimmed = newClue.trim();
    if (!trimmed || !draft) return;
    updateDraft('clues', [...draft.clues, trimmed]);
    setNewClue('');
  }

  function updateMove(moveId: string, patch: Partial<EntityMove>) {
    if (!draft) return;
    updateDraft(
      'moves',
      draft.moves.map((m) => (m.id === moveId ? { ...m, ...patch } : m)),
    );
  }

  function toggleMoveReaction(move: EntityMove, reaction: ReactionType) {
    const has = move.allowed_reactions.includes(reaction);
    const next = has
      ? move.allowed_reactions.filter((r) => r !== reaction)
      : [...move.allowed_reactions, reaction];
    updateMove(move.id, { allowed_reactions: next });
  }

  const previewTarget = useMemo(() => {
    if (!previewOpen || !draft) return null;
    const meta = getKindMeta(draft.kind);
    return inspectFromToken(
      {
        label: draft.name,
        color: meta.color,
        image_url: draft.avatar_url,
        stand_name: draft.stand_name || null,
        stand_art_url: draft.stand_art_url || null,
        stats: draft.stats as Record<string, unknown>,
        rule_summary: draft.rule_summary || null,
        layer_1: draft.layer_1,
        layer_2: draft.layer_2,
        layer_3: draft.layer_3,
        current_wounds: createWoundsFromSchema(draft.wounds_schema),
        visibility_config: draft.visibility_config,
      },
      { asPlayerPreview: previewAsPlayer },
    );
  }, [previewOpen, draft, previewAsPlayer]);

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
        {/* Biblioteca */}
        <aside className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-300">
              Biblioteca ({templates.length})
            </h3>
            <button
              type="button"
              onClick={handleNew}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo
            </button>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar nome, Stand ou categoria"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-1.5 pl-8 pr-2.5 text-xs text-zinc-100 outline-none focus:border-amber-400"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setKindFilter('all')}
              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                kindFilter === 'all'
                  ? 'bg-amber-400 text-zinc-950'
                  : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Todos
            </button>
            {TEMPLATE_KIND_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setKindFilter(opt.value)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                  kindFilter === opt.value
                    ? 'bg-amber-400 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label.split(' ')[0]}
              </button>
            ))}
          </div>

          <div className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-0.5">
            {filteredTemplates.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">
                Nenhum template encontrado.
              </p>
            ) : (
              filteredTemplates.map((tpl) => {
                const meta = getKindMeta(tpl.kind);
                const isSelected = !isNewUnsaved && tpl.id === selectedId;
                return (
                  <div
                    key={tpl.id}
                    className={`flex items-center gap-2 rounded-xl border p-2 transition ${
                      isSelected
                        ? 'border-amber-400/70 bg-amber-400/10'
                        : 'border-zinc-800 bg-zinc-950/70 hover:border-zinc-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelect(tpl)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      {tpl.avatar_url ? (
                        <img
                          src={tpl.avatar_url}
                          alt={tpl.name}
                          className="h-9 w-9 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[11px] font-black text-zinc-950"
                          style={{ backgroundColor: meta.color }}
                        >
                          {tpl.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-zinc-100">{tpl.name}</p>
                        <p className="truncate text-[10px] text-zinc-400">
                          {meta.label}
                          {tpl.stand_name ? ` · ${tpl.stand_name}` : ''}
                          {tpl.moves?.length ? ` · ${tpl.moves.length} golpes` : ''}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={!activeSceneId || busyAction !== null}
                      onClick={() => void handleSpawn(tpl)}
                      title="Spawnar na cena ativa"
                      className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 p-1.5 text-amber-300 transition hover:border-amber-400 disabled:opacity-40"
                    >
                      {busyAction === `spawn_${tpl.id}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <MapPin className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Editor */}
        {draft ? (
          <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-100">
                  <Sparkles className="h-4 w-4 text-amber-400" />
                  {isNewUnsaved ? 'Novo Template (não salvo)' : draft.name}
                </h3>
                <p className="text-[11px] text-zinc-400">
                  Molde reutilizável para spawnar NPCs, inimigos, itens, objetos ou áreas.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-amber-400 hover:text-amber-300"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Prévia
                </button>
                <button
                  type="button"
                  onClick={handleDuplicate}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-zinc-500"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Duplicar
                </button>
                <button
                  type="button"
                  disabled={!activeSceneId || busyAction !== null}
                  onClick={() => void handleSpawn(draft)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-40"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  Spawnar na cena
                </button>
              </div>
            </div>

            {/* Identificação */}
            <div className="grid gap-3 md:grid-cols-3">
              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Nome
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => updateDraft('name', e.target.value)}
                  className={inputClass}
                />
              </label>

              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Tipo (kind)
                <select
                  value={draft.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as TemplateKind;
                    updateDraft('kind', nextKind);
                  }}
                  className={inputClass}
                >
                  {TEMPLATE_KIND_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Categoria / Tag
                <input
                  type="text"
                  value={draft.category}
                  onChange={(e) => updateDraft('category', e.target.value)}
                  placeholder="Ex: Capanga, Vilão, Pista"
                  className={inputClass}
                />
              </label>

              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Nome do Stand (opcional)
                <input
                  type="text"
                  value={draft.stand_name ?? ''}
                  onChange={(e) => updateDraft('stand_name', e.target.value)}
                  placeholder="Ex: Killer Queen"
                  className={inputClass}
                />
              </label>

              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Chave de ícone
                <input
                  type="text"
                  value={draft.icon_key}
                  onChange={(e) => updateDraft('icon_key', e.target.value)}
                  placeholder="npc, ameaca, item..."
                  className={inputClass}
                />
              </label>

              <div className="flex flex-wrap items-end gap-3 pb-1">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                  <input
                    type="checkbox"
                    checked={draft.is_pickable}
                    onChange={(e) => updateDraft('is_pickable', e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Pegável
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                  <input
                    type="checkbox"
                    checked={draft.is_generic}
                    onChange={(e) => updateDraft('is_generic', e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Genérico
                </label>
              </div>
            </div>

            {/* Imagens com prévia */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                <label className="block space-y-1 text-[11px] font-semibold text-zinc-300">
                  URL da Imagem / Retrato
                  <input
                    type="url"
                    value={draft.avatar_url ?? ''}
                    onChange={(e) => updateDraft('avatar_url', e.target.value.trim() || null)}
                    placeholder="https://..."
                    className={inputClass}
                  />
                </label>
                {draft.avatar_url && (
                  <img
                    src={draft.avatar_url}
                    alt={draft.name}
                    className="h-28 w-full rounded-lg bg-zinc-900 object-contain"
                  />
                )}
              </div>

              <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                <label className="block space-y-1 text-[11px] font-semibold text-zinc-300">
                  URL da Arte do Stand
                  <input
                    type="url"
                    value={draft.stand_art_url ?? ''}
                    onChange={(e) =>
                      updateDraft('stand_art_url', e.target.value.trim() || null)
                    }
                    placeholder="https://..."
                    className={inputClass}
                  />
                </label>
                {draft.stand_art_url && (
                  <img
                    src={draft.stand_art_url}
                    alt={draft.stand_name || 'Stand'}
                    className="h-28 w-full rounded-lg bg-zinc-900 object-contain"
                  />
                )}
              </div>
            </div>

            {/* Atributos do Stand + Ferimentos */}
            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
              <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                <h4 className="text-[11px] font-bold uppercase text-zinc-400">
                  Atributos do Stand (Radar)
                </h4>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {STAND_AXES.map((axis) => (
                    <label key={axis.key} className="space-y-1 text-[10px] font-bold text-zinc-400">
                      {axis.label}
                      <select
                        value={(draft.stats?.[axis.key] as string | undefined) ?? ''}
                        onChange={(e) => updateStatAxis(axis.key, e.target.value)}
                        className={inputClass}
                      >
                        <option value="">—</option>
                        {RANK_VALUES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h4 className="text-[11px] font-bold uppercase text-zinc-400">Ferimentos</h4>
                  <div className="flex gap-1">
                    {(['standard', 'minion', 'boss'] as const).map((presetKey) => (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() =>
                          updateDraft('wounds_schema', { ...WOUND_PRESETS[presetKey] })
                        }
                        className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-400"
                      >
                        {presetKey === 'standard'
                          ? 'Padrão'
                          : presetKey === 'minion'
                            ? 'Capanga'
                            : 'Chefe'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['light', 'moderate', 'severe'] as const).map((sev) => (
                    <label key={sev} className="space-y-1 text-[10px] text-zinc-400">
                      {sev === 'light' ? 'Leves' : sev === 'moderate' ? 'Mod.' : 'Graves'}
                      <input
                        type="number"
                        min={0}
                        max={6}
                        value={draft.wounds_schema[sev]}
                        onChange={(e) =>
                          updateDraft('wounds_schema', {
                            ...draft.wounds_schema,
                            [sev]: Math.max(0, Math.min(6, Number(e.target.value) || 0)),
                          })
                        }
                        className={inputClass}
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Camadas & Resumo */}
            <div className="grid gap-3 md:grid-cols-3">
              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Camada 1 (Visual imediato)
                <textarea
                  rows={2}
                  value={draft.layer_1}
                  onChange={(e) => updateDraft('layer_1', e.target.value)}
                  className={`${inputClass} resize-y`}
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-sky-300">
                Camada 2 (Inspeção / Teste)
                <textarea
                  rows={2}
                  value={draft.layer_2}
                  onChange={(e) => updateDraft('layer_2', e.target.value)}
                  className={`${inputClass} resize-y`}
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-amber-300">
                Camada 3 (Segredo / Stand)
                <textarea
                  rows={2}
                  value={draft.layer_3}
                  onChange={(e) => updateDraft('layer_3', e.target.value)}
                  className={`${inputClass} resize-y`}
                />
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Resumo de Regras / Habilidade
                <textarea
                  rows={2}
                  value={draft.rule_summary}
                  onChange={(e) => updateDraft('rule_summary', e.target.value)}
                  className={`${inputClass} resize-y`}
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-zinc-300">
                Fraqueza / Condição de vitória
                <textarea
                  rows={2}
                  value={draft.weakness}
                  onChange={(e) => updateDraft('weakness', e.target.value)}
                  className={`${inputClass} resize-y`}
                />
              </label>
            </div>

            {/* Pistas */}
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
              <h4 className="text-[11px] font-bold uppercase text-zinc-400">
                Pistas vinculadas ({draft.clues.length})
              </h4>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newClue}
                  onChange={(e) => setNewClue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addClue();
                    }
                  }}
                  placeholder="Ex: Cheiro forte de enxofre no paletó"
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={addClue}
                  className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-amber-400"
                >
                  Adicionar
                </button>
              </div>
              {draft.clues.length > 0 && (
                <ul className="space-y-1">
                  {draft.clues.map((clue, idx) => (
                    <li
                      key={`${idx}-${clue}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5 text-xs text-zinc-200"
                    >
                      <span>{clue}</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft(
                            'clues',
                            draft.clues.filter((_, i) => i !== idx),
                          )
                        }
                        className="text-zinc-500 hover:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Movimentos Táticos */}
            <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-zinc-300">
                  <Swords className="h-3.5 w-3.5 text-amber-400" />
                  Golpes & Movimentos Táticos ({draft.moves.length})
                </h4>
                <button
                  type="button"
                  onClick={() => updateDraft('moves', [...draft.moves, createEmptyMove()])}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:border-amber-400"
                >
                  <Plus className="h-3 w-3" />
                  Adicionar golpe
                </button>
              </div>

              {draft.moves.length === 0 ? (
                <p className="text-[11px] text-zinc-500">
                  Nenhum golpe cadastrado ainda. Adicione ataques para disparar pedidos de reação
                  em combate.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {draft.moves.map((move) => (
                    <div
                      key={move.id}
                      className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3"
                    >
                      <div className="grid gap-2 md:grid-cols-[1.2fr_1fr_70px_130px_auto]">
                        <input
                          type="text"
                          value={move.name}
                          onChange={(e) => updateMove(move.id, { name: e.target.value })}
                          placeholder="Nome do golpe"
                          className={inputClass}
                        />
                        <input
                          type="text"
                          value={move.stat_label}
                          onChange={(e) => updateMove(move.id, { stat_label: e.target.value })}
                          placeholder="Atributo base"
                          className={inputClass}
                        />
                        <select
                          value={move.rank}
                          onChange={(e) =>
                            updateMove(move.id, { rank: e.target.value as RankValue })
                          }
                          className={inputClass}
                        >
                          {RANK_VALUES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <select
                          value={move.damage}
                          onChange={(e) =>
                            updateMove(move.id, {
                              damage: e.target.value as WoundSeverity | 'tactical',
                            })
                          }
                          className={inputClass}
                        >
                          {DAMAGE_OPTIONS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            updateDraft(
                              'moves',
                              draft.moves.filter((m) => m.id !== move.id),
                            )
                          }
                          className="rounded-lg border border-red-500/30 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                          title="Remover golpe"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={move.effect ?? ''}
                        onChange={(e) => updateMove(move.id, { effect: e.target.value })}
                        placeholder="Efeito adicional (empurra, cega, explode em área...)"
                        className={inputClass}
                      />

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-300">
                        <span className="text-zinc-500">Reações permitidas:</span>
                        {REACTION_OPTIONS.map((rx) => (
                          <label key={rx.value} className="inline-flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={move.allowed_reactions.includes(rx.value)}
                              onChange={() => toggleMoveReaction(move, rx.value)}
                              className="h-3.5 w-3.5 accent-amber-400"
                            />
                            {rx.label}
                          </label>
                        ))}
                        <label className="ml-auto inline-flex items-center gap-1 text-orange-300">
                          <input
                            type="checkbox"
                            checked={Boolean(move.is_aoe)}
                            onChange={(e) => updateMove(move.id, { is_aoe: e.target.checked })}
                            className="h-3.5 w-3.5 accent-orange-400"
                          />
                          Ataque em área (AoE)
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Visibilidade padrão do Template */}
            <VisibilityControls
              mode="token"
              value={draft.visibility_config}
              onChange={(patch: Partial<TokenVisibility>) =>
                updateDraft('visibility_config', {
                  ...DEFAULT_TOKEN_VISIBILITY,
                  ...(draft.visibility_config ?? {}),
                  ...patch,
                })
              }
            />

            <label className="block space-y-1 text-[11px] font-semibold text-rose-300">
              Notas secretas do Mestre
              <textarea
                rows={2}
                value={draft.gm_secret_notes}
                onChange={(e) => updateDraft('gm_secret_notes', e.target.value)}
                className={`${inputClass} resize-y`}
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isNewUnsaved ? 'Descartar rascunho' : 'Excluir template'}
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                {busyAction === 'save' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Salvar Template
              </button>
            </div>
          </section>
        ) : (
          <section className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 text-center">
            <p className="text-sm text-zinc-400">
              Selecione um template da biblioteca ou crie um molde reutilizável.
            </p>
            <button
              type="button"
              onClick={handleNew}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Criar primeiro template
            </button>
          </section>
        )}
      </div>

      <InspectCardModal
        target={previewTarget}
        onClose={() => setPreviewOpen(false)}
        footerSlot={
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-400">Prévia do card</span>
            <div className="inline-flex rounded-lg border border-zinc-700 bg-zinc-900 p-0.5">
              <button
                type="button"
                onClick={() => setPreviewAsPlayer(false)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                  !previewAsPlayer
                    ? 'bg-amber-400 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Visão Mestre
              </button>
              <button
                type="button"
                onClick={() => setPreviewAsPlayer(true)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                  previewAsPlayer
                    ? 'bg-amber-400 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Visão Jogador
              </button>
            </div>
          </div>
        }
      />
    </div>
  );
}