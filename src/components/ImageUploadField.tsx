import { useRef, useState } from 'react';
import { ImagePlus, Link2, Loader2, Trash2, Upload } from 'lucide-react';
import { uploadVttImage, type UploadImageKind } from '../lib/media';

interface ImageUploadFieldProps {
  label: string;
  value: string | null | undefined;
  onChange: (nextUrl: string | null) => void;
  roomId: string;
  folder: 'characters' | 'stands' | 'npcs' | 'scenes';
  kind: UploadImageKind;
  disabled?: boolean;
  hint?: string;
}

export function ImageUploadField({
  label,
  value,
  onChange,
  roomId,
  folder,
  kind,
  disabled = false,
  hint,
}: ImageUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || disabled) return;

    setError(null);
    setIsUploading(true);
    try {
      const publicUrl = await uploadVttImage(file, { roomId, folder, kind });
      onChange(publicUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao enviar imagem.');
    } finally {
      setIsUploading(false);
    }
  }

  function handleApplyUrl() {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed)) {
      setError('A URL precisa começar com http:// ou https://');
      return;
    }
    setError(null);
    onChange(trimmed);
    setUrlDraft('');
    setShowUrlInput(false);
  }

  return (
    <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-zinc-200">{label}</span>
        {hint && <span className="text-[10px] text-zinc-500">{hint}</span>}
      </div>

      <div className="flex items-center gap-3">
        <div
          className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 ${
            kind === 'portrait' ? 'h-20 w-20' : 'h-24 w-20'
          }`}
        >
          {value ? (
            <img
              src={value}
              alt={label}
              className={`h-full w-full ${
                kind === 'portrait' ? 'object-cover' : 'object-contain bg-zinc-950'
              }`}
            />
          ) : (
            <ImagePlus className="h-6 w-6 text-zinc-600" />
          )}

          {isUploading && (
            <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/75">
              <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-wrap gap-1.5">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
            disabled={disabled || isUploading}
          />

          <button
            type="button"
            disabled={disabled || isUploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            {value ? 'Trocar' : 'Enviar'}
          </button>

          <button
            type="button"
            disabled={disabled || isUploading}
            onClick={() => {
              setShowUrlInput((v) => !v);
              setError(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-300 transition hover:border-zinc-500 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            URL
          </button>

          {value && (
            <button
              type="button"
              disabled={disabled || isUploading}
              onClick={() => onChange(null)}
              className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
              title="Remover imagem"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remover
            </button>
          )}
        </div>
      </div>

      {showUrlInput && (
        <div className="flex gap-1.5 pt-1">
          <input
            type="url"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="https://..."
            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleApplyUrl}
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-zinc-700"
          >
            Aplicar
          </button>
        </div>
      )}

      {error && <p className="text-[11px] text-red-300">{error}</p>}
    </div>
  );
}