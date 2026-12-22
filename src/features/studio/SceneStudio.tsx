import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Loader2,
  Map as MapIcon,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type { Scene } from '../../types';
import { api, type SessionCreds } from '../../lib/supabase';

interface SceneStudioProps {
  creds: SessionCreds;
  roomId: string;
  scenes: Scene[];
  activeSceneId: string | null;
  onRefresh: () => Promise<void>;
  onOpenBoard: () => void;
}

function createScene(roomId: string): Scene {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    room_id: roomId,
    name: 'Novo cenário',
    bg_image_url: null,
    width_meters: 25,
    aspect_ratio: 16 / 9,
    five_pieces: [],
    spawn_points: [],
    ambiance_note: '',
    gm_notes: '',
    is_standby: false,
    created_at: now,
    updated_at: now,
  };
}

export function SceneStudio({
  creds,
  roomId,
  scenes,
  activeSceneId,
  onRefresh,
  onOpenBoard,
}: SceneStudioProps) {
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    activeSceneId ?? scenes[0]?.id ?? null,
  );
  const [draft, setDraft] = useState<Scene | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedScene = useMemo(
    () => scenes.find((scene) => scene.id === selectedSceneId) ?? null,
    [scenes, selectedSceneId],
  );

  useEffect(() => {
    if (selectedSceneId && scenes.some((scene) => scene.id === selectedSceneId)) return;
    setSelectedSceneId(
      activeSceneId && scenes.some((scene) => scene.id === activeSceneId)
        ? activeSceneId
        : (scenes[0]?.id ?? null),
    );
  }, [activeSceneId, scenes, selectedSceneId]);

  useEffect(() => {
    setDraft(selectedScene ? { ...selectedScene } : null);
  }, [selectedScene]);

  async function handleCreate() {
    setBusyAction('create');
    setError(null);
    try {
      const scene = createScene(roomId);
      await api.gmUpsertScene(creds, { ...scene });
      setSelectedSceneId(scene.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSave() {
    if (!draft) return;
    setBusyAction('save');
    setError(null);
    try {
      await api.gmUpsertScene(creds, { ...draft });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleActivate() {
    if (!selectedSceneId) return;
    setBusyAction('activate');
    setError(null);
    try {
      await api.gmSwitchScene(creds, { newSceneId: selectedSceneId });
      await onRefresh();
      onOpenBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ativar o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDelete() {
    if (!selectedSceneId || selectedSceneId === activeSceneId) return;
    if (!window.confirm('Excluir este cenário? Esta ação não pode ser desfeita.')) return;

    setBusyAction('delete');
    setError(null);
    try {
      await api.gmDeleteScene(creds, selectedSceneId);
      setSelectedSceneId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível excluir o cenário.');
    } finally {
      setBusyAction(null);
    }
  }

  function updateDraft<K extends keyof Scene>(key: K, value: Scene[K]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-zinc-100">Estúdio de Cenários</h2>
          <p className="text-[11px] text-zinc-400">Crie, edite e ative os cenários da sala.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onOpenBoard}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-zinc-500"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar ao mapa
          </button>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            {busyAction === 'create' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Novo cenário
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3">
          {scenes.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-zinc-400">
              Nenhum cenário criado.
            </p>
          ) : (
            scenes.map((scene) => {
              const isActive = scene.id === activeSceneId;
              const isSelected = scene.id === selectedSceneId;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => setSelectedSceneId(scene.id)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                    isSelected
                      ? 'border-amber-400/70 bg-amber-400/10'
                      : 'border-zinc-800 bg-zinc-950/70 hover:border-zinc-600'
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-zinc-100">{scene.name}</span>
                    {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                  </span>
                  <span className="mt-1 block text-[10px] text-zinc-500">
                    {scene.width_meters}m • {isActive ? 'Ativo' : 'Inativo'}
                  </span>
                </button>
              );
            })
          )}
        </aside>

        {draft ? (
          <section className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-1 text-xs font-semibold text-zinc-300">
                Nome
                <input
                  type="text"
                  value={draft.name}
                  onChange={(event) => updateDraft('name', event.target.value)}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-400"
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-zinc-300">
                URL da imagem de fundo
                <input
                  type="url"
                  value={draft.bg_image_url ?? ''}
                  onChange={(event) =>
                    updateDraft('bg_image_url', event.target.value.trim() || null)
                  }
                  placeholder="https://..."
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-400"
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-zinc-300">
                Largura em metros
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={draft.width_meters}
                  onChange={(event) =>
                    updateDraft('width_meters', Math.max(1, Number(event.target.value) || 1))
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-400"
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-zinc-300">
                Proporção do mapa
                <input
                  type="number"
                  min="0.1"
                  step="0.01"
                  value={draft.aspect_ratio}
                  onChange={(event) =>
                    updateDraft('aspect_ratio', Math.max(0.1, Number(event.target.value) || 1))
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-400"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs font-semibold text-zinc-300">
              Ambiência
              <textarea
                rows={2}
                value={draft.ambiance_note}
                onChange={(event) => updateDraft('ambiance_note', event.target.value)}
                className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-400"
              />
            </label>

            <label className="block space-y-1 text-xs font-semibold text-zinc-300">
              Notas do Mestre
              <textarea
                rows={4}
                value={draft.gm_notes ?? ''}
                onChange={(event) => updateDraft('gm_notes', event.target.value)}
                className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-amber-400"
              />
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-300">
              <input
                type="checkbox"
                checked={draft.is_standby}
                onChange={(event) => updateDraft('is_standby', event.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              Cenário de espera
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-4">
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={busyAction !== null || draft.id === activeSceneId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                title={
                  draft.id === activeSceneId
                    ? 'Ative outro cenário antes de excluir este.'
                    : 'Excluir cenário'
                }
              >
                {busyAction === 'delete' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Excluir
              </button>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-zinc-500 disabled:opacity-50"
                >
                  {busyAction === 'save' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Salvar
                </button>
                <button
                  type="button"
                  onClick={() => void handleActivate()}
                  disabled={busyAction !== null || draft.id === activeSceneId}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busyAction === 'activate' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MapIcon className="h-3.5 w-3.5" />
                  )}
                  {draft.id === activeSceneId ? 'Cenário ativo' : 'Ativar cenário'}
                </button>
              </div>
            </div>
          </section>
        ) : (
          <section className="flex min-h-64 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/70 p-8 text-center text-sm text-zinc-400">
            Selecione um cenário ou crie um novo.
          </section>
        )}
      </div>
    </div>
  );
}
