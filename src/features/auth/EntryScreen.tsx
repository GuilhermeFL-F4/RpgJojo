import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Crown,
  KeyRound,
  Loader2,
  LogIn,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useRoom } from '../../store/RoomContext';

type EntryTab = 'join' | 'gm' | 'create';

const PLAYER_COLORS = [
  '#7c3aed',
  '#f59e0b',
  '#ef4444',
  '#10b981',
  '#3b82f6',
  '#ec4899',
];

const DEFAULT_PRESET_KEY = 'padrao_v1_1';
const CUSTOM_PRESET_VALUE = '__custom__';

// Adicione aqui outros valores de preset_key que existam no seed do seu Supabase
const INITIAL_RULE_PRESETS: ReadonlyArray<{
  key: string;
  label: string;
  description: string;
}> = [
  {
    key: DEFAULT_PRESET_KEY,
    label: 'Padrão v1.1',
    description: 'Regras oficiais base do sistema.',
  },
];

export function EntryScreen() {
  const { createRoom, joinRoom, isLoading, error, clearError } = useRoom();

  const [tab, setTab] = useState<EntryTab>('join');
  const [roomCode, setRoomCode] = useState('');
  const [roomName, setRoomName] = useState('');
  const [nick, setNick] = useState('');
  const [pin, setPin] = useState('');
  const [color, setColor] = useState(PLAYER_COLORS[0]);
  const [presetKey, setPresetKey] = useState(DEFAULT_PRESET_KEY);
  const [customPresetKey, setCustomPresetKey] = useState('');

  function handleTabChange(next: EntryTab) {
    setTab(next);
    clearError();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isSupabaseConfigured || isLoading) return;

    if (tab === 'create') {
      const resolvedPresetKey =
        presetKey === CUSTOM_PRESET_VALUE
          ? customPresetKey.trim() || DEFAULT_PRESET_KEY
          : presetKey;

      await createRoom({
        code: roomCode,
        name: roomName,
        gmNick: nick,
        gmPin: pin,
        presetKey: resolvedPresetKey,
      });
      return;
    }

    if (tab === 'gm') {
      await joinRoom({
        code: roomCode,
        pin,
        asGm: true,
      });
      return;
    }

    await joinRoom({
      code: roomCode,
      nick,
      pin: pin || undefined,
      color,
    });
  }

  const selectedPresetMeta = INITIAL_RULE_PRESETS.find((p) => p.key === presetKey);

  return (
    <main className="min-h-screen flex items-center justify-center bg-zinc-950 px-4 py-10 text-zinc-100">
      <div className="w-full max-w-md space-y-6">
        <header className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-amber-300">
            <Sparkles className="h-3.5 w-3.5" />
            Mesa Virtual • MVP
          </div>
          <h1 className="text-3xl font-black tracking-tight text-zinc-50">
            Stand <span className="text-amber-400">Bizarre</span> VTT
          </h1>
          <p className="text-sm text-zinc-400">
            Entre com o código da sala para abrir sua ficha e jogar em tempo real.
          </p>
        </header>

        {!isSupabaseConfigured && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold">Supabase não configurado</p>
              <p className="mt-0.5 text-xs text-amber-200/80">
                Renomeie <code className="rounded bg-zinc-900 px-1 py-0.5">.env .local</code> para{' '}
                <code className="rounded bg-zinc-900 px-1 py-0.5">.env.local</code>, confira{' '}
                <code className="rounded bg-zinc-900 px-1 py-0.5">VITE_SUPABASE_URL</code> e{' '}
                <code className="rounded bg-zinc-900 px-1 py-0.5">VITE_SUPABASE_ANON_KEY</code> e
                reinicie o servidor (<code className="rounded bg-zinc-900 px-1 py-0.5">npm run dev</code>).
              </p>
            </div>
          </div>
        )}

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/90 p-5 shadow-2xl shadow-black/50 backdrop-blur">
          <div className="mb-5 grid grid-cols-3 gap-1 rounded-xl bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => handleTabChange('join')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                tab === 'join'
                  ? 'bg-zinc-800 text-amber-300 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <LogIn className="h-3.5 w-3.5" />
              Jogador
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('gm')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                tab === 'gm'
                  ? 'bg-zinc-800 text-amber-300 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Crown className="h-3.5 w-3.5" />
              Mestre
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('create')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                tab === 'create'
                  ? 'bg-zinc-800 text-amber-300 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Criar Sala
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="room-code" className="block text-xs font-medium text-zinc-300">
                Código da Sala
              </label>
              <input
                id="room-code"
                type="text"
                required
                minLength={3}
                maxLength={24}
                autoComplete="off"
                placeholder="Ex: MORIOH99"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
            </div>

            {tab === 'create' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="room-name" className="block text-xs font-medium text-zinc-300">
                    Nome da Campanha
                  </label>
                  <input
                    id="room-name"
                    type="text"
                    required
                    placeholder="Ex: Noite na Lanchonete"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="rule-preset"
                    className="flex items-center gap-1.5 text-xs font-medium text-zinc-300"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-zinc-500" />
                    Preset de Regras Inicial
                  </label>
                  <select
                    id="rule-preset"
                    value={presetKey}
                    onChange={(e) => setPresetKey(e.target.value)}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
                  >
                    {INITIAL_RULE_PRESETS.map((preset) => (
                      <option key={preset.key} value={preset.key}>
                        {preset.label} ({preset.key})
                      </option>
                    ))}
                    <option value={CUSTOM_PRESET_VALUE}>Outra chave (preset do SQL)...</option>
                  </select>
                  {presetKey === CUSTOM_PRESET_VALUE ? (
                    <input
                      id="custom-preset-key"
                      type="text"
                      autoComplete="off"
                      placeholder="Ex: chave_do_seed"
                      value={customPresetKey}
                      onChange={(e) => setCustomPresetKey(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                    />
                  ) : (
                    selectedPresetMeta && (
                      <p className="text-[11px] text-zinc-500">{selectedPresetMeta.description}</p>
                    )
                  )}
                </div>
              </>
            )}

            {tab !== 'gm' && (
              <div className="space-y-1.5">
                <label htmlFor="user-nick" className="block text-xs font-medium text-zinc-300">
                  {tab === 'create' ? 'Nick do Mestre' : 'Seu Nick'}
                </label>
                <input
                  id="user-nick"
                  type="text"
                  required
                  placeholder={tab === 'create' ? 'Ex: MestreGui' : 'Ex: Jotaro'}
                  value={nick}
                  onChange={(e) => setNick(e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="user-pin"
                className="flex items-center gap-1.5 text-xs font-medium text-zinc-300"
              >
                <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                {tab === 'join' ? 'PIN Pessoal (opcional, mín. 4 dígitos)' : 'PIN do Mestre (mín. 4)'}
              </label>
              <input
                id="user-pin"
                type="password"
                required={tab !== 'join'}
                minLength={tab === 'join' && pin.length === 0 ? undefined : 4}
                placeholder={
                  tab === 'join'
                    ? 'Opcional — usado para recuperar em outro aparelho'
                    : '••••'
                }
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
            </div>

            {tab === 'join' && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-zinc-300">Cor do Token</span>
                <div className="flex items-center gap-2">
                  {PLAYER_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Selecionar cor ${hex}`}
                      onClick={() => setColor(hex)}
                      style={{ backgroundColor: hex }}
                      className={`h-7 w-7 rounded-full transition ${
                        color === hex
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-zinc-900 scale-110'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!isSupabaseConfigured || isLoading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Conectando...
                </>
              ) : tab === 'create' ? (
                <>
                  <Plus className="h-4 w-4" />
                  Criar Sala e Entrar
                </>
              ) : tab === 'gm' ? (
                <>
                  <Crown className="h-4 w-4" />
                  Entrar como Mestre
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  Entrar na Mesa
                </>
              )}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}