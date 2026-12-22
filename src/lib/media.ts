import { supabase } from './supabase';

const BUCKET = 'vtt-assets';
const MAX_BYTES = 3 * 1024 * 1024; // 3 MB — mesmo limite do bucket vtt-assets

export type UploadImageKind = 'portrait' | 'stand';

async function compressToWebp(file: File, kind: UploadImageKind): Promise<File> {
  if (file.type === 'image/gif') {
    return file;
  }

  const maxDim = kind === 'portrait' ? 512 : 960;

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }

    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.86),
    );

    if (!blob || (file.type === 'image/webp' && blob.size >= file.size)) {
      return file;
    }

    return new File([blob], 'asset.webp', { type: 'image/webp' });
  } catch {
    return file;
  }
}

export async function uploadVttImage(
    
  file: File,
  opts: {
    roomId: string;
    folder: 'characters' | 'stands' | 'npcs' | 'scenes';
    kind: UploadImageKind;
  },
): Promise<string> {
  if (!supabase) {
    throw new Error(
      'Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no arquivo .env.local e reinicie o npm run dev.',
    );
  }
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (PNG, JPG, WebP ou GIF).');
  }

  const processed = await compressToWebp(file, opts.kind);

  if (processed.size > MAX_BYTES) {
    throw new Error('A imagem passou de 3 MB mesmo após compressão. Tente uma imagem menor.');
  }

  const ext =
    processed.type === 'image/webp'
      ? 'webp'
      : processed.type === 'image/gif'
        ? 'gif'
        : processed.type === 'image/png'
          ? 'png'
          : 'jpg';

  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const path = `${opts.roomId}/${opts.folder}/${id}.${ext}`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, processed, {
    contentType: processed.type || 'image/webp',
    cacheControl: '31536000',
    upsert: false,
  });

  if (error) {
    throw new Error(`Erro no upload: ${error.message}`);
  }

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}