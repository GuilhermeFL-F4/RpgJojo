import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AuthSession, RoomEvent, RoomFxPayload, RoomSnapshot } from '../types';
import { clearSession, loadSession, saveSession } from '../lib/session';
import { api, isSupabaseConfigured, RpcError, supabase } from '../lib/supabase';

export type RealtimeStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

export interface CreateRoomInput {
  code: string;
  name: string;
  gmNick: string;
  gmPin: string;
  presetKey?: string;
}

export interface JoinRoomInput {
  code: string;
  nick?: string;
  pin?: string;
  asGm?: boolean;
  color?: string;
}

interface RoomContextValue {
  session: AuthSession | null;
  snapshot: RoomSnapshot | null;
  realtimeStatus: RealtimeStatus;
  lastFx: RoomFxPayload | null;
  isBootstrapping: boolean;
  isLoading: boolean;
  error: string | null;
  createRoom: (input: CreateRoomInput) => Promise<boolean>;
  joinRoom: (input: JoinRoomInput) => Promise<boolean>;
  leaveRoom: () => void;
  refreshSnapshot: (silent?: boolean) => Promise<void>;
  setSnapshot: (next: RoomSnapshot) => void;
  clearError: () => void;
  clearLastFx: () => void;
}

const RoomContext = createContext<RoomContextValue | null>(null);

export function RoomProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('disconnected');
  const [lastFx, setLastFx] = useState<RoomFxPayload | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<AuthSession | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const clearError = useCallback(() => setError(null), []);
  const clearLastFx = useCallback(() => setLastFx(null), []);

  const leaveRoom = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    clearSession();
    setSession(null);
    setSnapshot(null);
    setLastFx(null);
    setError(null);
    setRealtimeStatus('disconnected');
  }, []);

  const refreshSnapshot = useCallback(async (silent = false) => {
    const active = sessionRef.current;
    if (!active) return;

    if (!silent) setIsLoading(true);
    try {
      const next = await api.getRoomSnapshot({
        room_code: active.room_code,
        session_token: active.session_token,
      });
      setSnapshot(next);
      setError(null);
    } catch (err) {
      if (err instanceof RpcError && err.code.includes('UNAUTHORIZED')) {
        clearSession();
        setSession(null);
        setSnapshot(null);
        setError('Sua sessão expirou ou foi resetada pelo Mestre. Entre novamente.');
        return;
      }
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Erro ao atualizar a sala.');
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void refreshSnapshot(true);
    }, 120);
  }, [refreshSnapshot]);

  // Reconexão automática ao recarregar a página
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const saved = loadSession();
      if (!saved || !isSupabaseConfigured) {
        if (!cancelled) setIsBootstrapping(false);
        return;
      }

      try {
        const reconnected = await api.joinOrReconnectRoom({
          code: saved.room_code,
          sessionToken: saved.session_token,
        });
        const snap = await api.getRoomSnapshot({
          room_code: reconnected.room_code,
          session_token: reconnected.session_token,
        });

        if (cancelled) return;
        saveSession(reconnected);
        setSession(reconnected);
        setSnapshot(snap);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        if (
          err instanceof RpcError &&
          (err.code.includes('ROOM_NOT_FOUND') ||
            err.code.includes('UNAUTHORIZED') ||
            err.code.includes('INVALID_NICK') ||
            err.code.includes('NICK_TAKEN'))
        ) {
          clearSession();
          setError('Sessão anterior inválida. Entre novamente na sala.');
        } else {
          setError(err instanceof Error ? err.message : 'Não foi possível reconectar à sala.');
        }
      } finally {
        if (!cancelled) setIsBootstrapping(false);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  // Assinatura Realtime exclusiva em public.room_events
  useEffect(() => {
    if (!session || !supabase) {
      setRealtimeStatus('disconnected');
      return;
    }

    setRealtimeStatus('connecting');

    const channel = supabase
      .channel(`room_events:${session.room_id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'room_events',
          filter: `room_id=eq.${session.room_id}`,
        },
        (payload) => {
          const row = payload.new as Partial<RoomEvent>;
          if (row.fx_payload) {
            setLastFx(row.fx_payload);
          }
          scheduleRefresh();
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
        } else if (status === 'CHANNEL_ERROR') {
          setRealtimeStatus('error');
        } else if (status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeStatus('disconnected');
        }
      });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshSnapshot(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (supabase) {
        void supabase.removeChannel(channel);
      }
    };
  }, [session?.room_id, refreshSnapshot, scheduleRefresh]);

  const createRoom = useCallback(async (input: CreateRoomInput): Promise<boolean> => {
    setIsLoading(true);
    setError(null);
    try {
      const auth = await api.createRoom({
        code: input.code.trim().toUpperCase(),
        name: input.name.trim(),
        gmNick: input.gmNick.trim(),
        gmPin: input.gmPin.trim(),
        presetKey: input.presetKey,
      });
      const snap = await api.getRoomSnapshot({
        room_code: auth.room_code,
        session_token: auth.session_token,
      });
      saveSession(auth);
      setSession(auth);
      setSnapshot(snap);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar a sala.');
      return false;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const joinRoom = useCallback(async (input: JoinRoomInput): Promise<boolean> => {
    setIsLoading(true);
    setError(null);
    try {
      const auth = await api.joinOrReconnectRoom({
        code: input.code.trim().toUpperCase(),
        nick: input.asGm ? null : input.nick?.trim() || null,
        pin: input.pin?.trim() || null,
        asGm: Boolean(input.asGm),
        color: input.color,
      });
      const snap = await api.getRoomSnapshot({
        room_code: auth.room_code,
        session_token: auth.session_token,
      });
      saveSession(auth);
      setSession(auth);
      setSnapshot(snap);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao entrar na sala.');
      return false;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const value = useMemo<RoomContextValue>(
    () => ({
      session,
      snapshot,
      realtimeStatus,
      lastFx,
      isBootstrapping,
      isLoading,
      error,
      createRoom,
      joinRoom,
      leaveRoom,
      refreshSnapshot,
      setSnapshot,
      clearError,
      clearLastFx,
    }),
    [
      session,
      snapshot,
      realtimeStatus,
      lastFx,
      isBootstrapping,
      isLoading,
      error,
      createRoom,
      joinRoom,
      leaveRoom,
      refreshSnapshot,
      clearError,
      clearLastFx,
    ],
  );

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>;
}

export function useRoom(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) {
    throw new Error('useRoom precisa ser usado dentro de <RoomProvider>.');
  }
  return ctx;
}