import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { ParticipantMe, ParticipantPublic } from '../../types';
import { supabase } from '../../lib/supabase';

export interface BoardPing {
  id: string;
  scene_id: string;
  x_pct: number;
  y_pct: number;
  color: string;
  nick: string;
  ts: number;
}

export interface StrokePoint {
  x: number;
  y: number;
}

export type StrokeVisibility = 'public' | 'secret';

export interface EphemeralStroke {
  id: string;
  scene_id: string;
  points: StrokePoint[];
  color: string;
  nick: string;
  author_id: string;
  visibility: StrokeVisibility;
  ts: number;
}

export interface CameraFocusEvent {
  id: string;
  scene_id: string;
  x_pct: number;
  y_pct: number;
  zoom: number;
  label?: string;
  by: string;
  ts: number;
}

export interface BoardPresenceMember {
  participant_id: string;
  nick: string;
  role: 'gm' | 'player';
  color: string;
  active: boolean;
}

const PING_TTL_MS = 3200;
const MAX_STROKES = 40;

export function useBoardBroadcast(
  roomId: string | undefined,
  me: ParticipantMe | undefined,
  participants: ParticipantPublic[] = [],
) {
  const publicChannelRef = useRef<RealtimeChannel | null>(null);
  const secretChannelsRef = useRef<Map<string, RealtimeChannel>>(new Map());
  const [pings, setPings] = useState<BoardPing[]>([]);
  const [strokes, setStrokes] = useState<EphemeralStroke[]>([]);
  const [cameraFocus, setCameraFocus] = useState<CameraFocusEvent | null>(null);
  const [presenceById, setPresenceById] = useState<Record<string, BoardPresenceMember>>({});

  const addLocalPing = useCallback((ping: BoardPing) => {
    setPings((prev) => [...prev.slice(-12), ping]);
    window.setTimeout(() => {
      setPings((prev) => prev.filter((item) => item.id !== ping.id));
    }, PING_TTL_MS);
  }, []);

  const addLocalStroke = useCallback((stroke: EphemeralStroke) => {
    setStrokes((prev) => [...prev.slice(-(MAX_STROKES - 1)), stroke]);
  }, []);

  // Canal público (Pings, Rascunhos públicos, Foco de Câmera e Presença)
  useEffect(() => {
    if (!roomId || !me || !supabase) return;

    const channel = supabase.channel(`board_live:${roomId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: me.id },
      },
    });

    publicChannelRef.current = channel;

    const syncPresence = () => {
      const state = channel.presenceState<BoardPresenceMember>();
      const next: Record<string, BoardPresenceMember> = {};
      for (const [key, list] of Object.entries(state)) {
        const latest = list[list.length - 1];
        if (latest) {
          next[key] = latest;
        }
      }
      setPresenceById(next);
    };

    channel
      .on('broadcast', { event: 'ping' }, ({ payload }) => {
        if (!payload || typeof payload !== 'object') return;
        const p = payload as BoardPing;
        if (typeof p.x_pct === 'number' && typeof p.y_pct === 'number') {
          addLocalPing(p);
        }
      })
      .on('broadcast', { event: 'ephemeral_stroke' }, ({ payload }) => {
        if (!payload || typeof payload !== 'object') return;
        const s = payload as EphemeralStroke;
        if (Array.isArray(s.points) && s.points.length >= 2) {
          addLocalStroke({
            ...s,
            visibility: 'public',
            author_id: s.author_id || '',
          });
        }
      })
      .on('broadcast', { event: 'clear_strokes' }, () => {
        setStrokes((prev) => prev.filter((s) => s.visibility === 'secret'));
      })
      .on('broadcast', { event: 'camera_focus' }, ({ payload }) => {
        if (!payload || typeof payload !== 'object') return;
        const cf = payload as CameraFocusEvent;
        if (typeof cf.x_pct === 'number' && typeof cf.y_pct === 'number') {
          setCameraFocus(cf);
        }
      })
      .on('presence', { event: 'sync' }, syncPresence)
      .on('presence', { event: 'join' }, syncPresence)
      .on('presence', { event: 'leave' }, syncPresence)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void channel.track({
            participant_id: me.id,
            nick: me.nick,
            role: me.role,
            color: me.color,
            active: document.visibilityState === 'visible',
          } satisfies BoardPresenceMember);
        }
      });

    const onVisibility = () => {
      void channel.track({
        participant_id: me.id,
        nick: me.nick,
        role: me.role,
        color: me.color,
        active: document.visibilityState === 'visible',
      } satisfies BoardPresenceMember);
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      publicChannelRef.current = null;
      if (supabase) {
        void supabase.removeChannel(channel);
      }
    };
  }, [roomId, me?.id, me?.nick, me?.role, me?.color, addLocalPing, addLocalStroke]);

  // Canais privados de rascunhos secretos (zero vazamento no WebSocket para outros jogadores!):
  // - Jogador assina APENAS `board_secret:${roomId}:${me.id}`
  // - Mestre assina `board_secret:${roomId}:${player.id}` para cada jogador da sala
  const playerIdsKey =
    me?.role === 'gm'
      ? participants
          .filter((p) => p.role === 'player')
          .map((p) => p.id)
          .sort()
          .join(',')
      : me?.id ?? '';

  useEffect(() => {
    if (!roomId || !me || !supabase) return;

    const targetIds =
      me.role === 'gm'
        ? playerIdsKey
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [me.id];

    const created: RealtimeChannel[] = [];
    const map = new Map<string, RealtimeChannel>();

    for (const pid of targetIds) {
      const ch = supabase.channel(`board_secret:${roomId}:${pid}`, {
        config: { broadcast: { self: false } },
      });

      ch.on('broadcast', { event: 'secret_stroke' }, ({ payload }) => {
        if (!payload || typeof payload !== 'object') return;
        const s = payload as EphemeralStroke;
        if (Array.isArray(s.points) && s.points.length >= 2) {
          addLocalStroke({
            ...s,
            visibility: 'secret',
            author_id: s.author_id || pid,
          });
        }
      })
        .on('broadcast', { event: 'clear_secret_strokes' }, ({ payload }) => {
          const targetAuthor =
            payload && typeof payload === 'object'
              ? (payload as { author_id?: string }).author_id
              : undefined;
          setStrokes((prev) =>
            prev.filter((s) => {
              if (s.visibility !== 'secret') return true;
              if (targetAuthor) return s.author_id !== targetAuthor;
              return false;
            }),
          );
        })
        .subscribe();

      created.push(ch);
      map.set(pid, ch);
    }

    secretChannelsRef.current = map;

    return () => {
      secretChannelsRef.current = new Map();
      if (supabase) {
        for (const ch of created) {
          void supabase.removeChannel(ch);
        }
      }
    };
  }, [roomId, me?.id, me?.role, playerIdsKey, addLocalStroke]);

  const sendPing = useCallback(
    (sceneId: string, xPct: number, yPct: number) => {
      if (!me) return;
      const ping: BoardPing = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        scene_id: sceneId,
        x_pct: xPct,
        y_pct: yPct,
        color: me.color || '#f59e0b',
        nick: me.nick,
        ts: Date.now(),
      };
      addLocalPing(ping);
      void publicChannelRef.current?.send({
        type: 'broadcast',
        event: 'ping',
        payload: ping,
      });
    },
    [me, addLocalPing],
  );

  const sendStroke = useCallback(
    (sceneId: string, points: StrokePoint[], visibility: StrokeVisibility = 'public') => {
      if (!me || points.length < 2) return;
      const stroke: EphemeralStroke = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        scene_id: sceneId,
        points,
        color: visibility === 'secret' ? '#38bdf8' : me.color || '#f59e0b',
        nick: me.nick,
        author_id: me.id,
        visibility,
        ts: Date.now(),
      };
      addLocalStroke(stroke);

      if (visibility === 'public') {
        void publicChannelRef.current?.send({
          type: 'broadcast',
          event: 'ephemeral_stroke',
          payload: stroke,
        });
      } else if (me.role !== 'gm') {
        // Jogador envia somente no canal privado (só ele + Mestre)
        const priv = secretChannelsRef.current.get(me.id);
        void priv?.send({
          type: 'broadcast',
          event: 'secret_stroke',
          payload: stroke,
        });
      }
      // Se GM desenha 'secret', permanece estritamente local (Só Mestre) — zero broadcast!
    },
    [me, addLocalStroke],
  );

  const clearStrokes = useCallback(
    (scope: 'public' | 'secret' | 'all' = 'all') => {
      if (!me) return;
      if (scope === 'public' || scope === 'all') {
        setStrokes((prev) => prev.filter((s) => s.visibility === 'secret'));
        void publicChannelRef.current?.send({
          type: 'broadcast',
          event: 'clear_strokes',
          payload: { ts: Date.now() },
        });
      }
      if (scope === 'secret' || scope === 'all') {
        if (me.role === 'gm') {
          setStrokes((prev) => prev.filter((s) => s.visibility !== 'secret'));
          for (const ch of secretChannelsRef.current.values()) {
            void ch.send({
              type: 'broadcast',
              event: 'clear_secret_strokes',
              payload: { ts: Date.now() },
            });
          }
        } else {
          setStrokes((prev) =>
            prev.filter((s) => !(s.visibility === 'secret' && s.author_id === me.id)),
          );
          const priv = secretChannelsRef.current.get(me.id);
          void priv?.send({
            type: 'broadcast',
            event: 'clear_secret_strokes',
            payload: { author_id: me.id, ts: Date.now() },
          });
        }
      }
    },
    [me],
  );

  const sendCameraFocus = useCallback(
    (sceneId: string, xPct: number, yPct: number, zoom = 1.6, label?: string) => {
      if (!me) return;
      const ev: CameraFocusEvent = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        scene_id: sceneId,
        x_pct: xPct,
        y_pct: yPct,
        zoom,
        label,
        by: me.nick,
        ts: Date.now(),
      };
      setCameraFocus(ev);
      void publicChannelRef.current?.send({
        type: 'broadcast',
        event: 'camera_focus',
        payload: ev,
      });
    },
    [me],
  );

  const clearCameraFocus = useCallback(() => setCameraFocus(null), []);

  return {
    pings,
    strokes,
    cameraFocus,
    presenceById,
    sendPing,
    sendStroke,
    clearStrokes,
    sendCameraFocus,
    clearCameraFocus,
  };
}
