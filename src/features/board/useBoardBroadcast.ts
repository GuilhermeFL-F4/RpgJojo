import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { ParticipantMe } from '../../types';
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

export interface EphemeralStroke {
  id: string;
  scene_id: string;
  points: StrokePoint[];
  color: string;
  nick: string;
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
const MAX_STROKES = 30;

export function useBoardBroadcast(roomId: string | undefined, me: ParticipantMe | undefined) {
  const channelRef = useRef<RealtimeChannel | null>(null);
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

  useEffect(() => {
    if (!roomId || !me || !supabase) return;

    const channel = supabase.channel(`board_live:${roomId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: me.id },
      },
    });

    channelRef.current = channel;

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
          addLocalStroke(s);
        }
      })
      .on('broadcast', { event: 'clear_strokes' }, () => {
        setStrokes([]);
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
      channelRef.current = null;
      if (supabase) {
        void supabase.removeChannel(channel);
      }
    };
  }, [roomId, me?.id, me?.nick, me?.role, me?.color, addLocalPing, addLocalStroke]);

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
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'ping',
        payload: ping,
      });
    },
    [me, addLocalPing],
  );

  const sendStroke = useCallback(
    (sceneId: string, points: StrokePoint[]) => {
      if (!me || points.length < 2) return;
      const stroke: EphemeralStroke = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        scene_id: sceneId,
        points,
        color: me.color || '#f59e0b',
        nick: me.nick,
        ts: Date.now(),
      };
      addLocalStroke(stroke);
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'ephemeral_stroke',
        payload: stroke,
      });
    },
    [me, addLocalStroke],
  );

  const clearStrokes = useCallback(() => {
    setStrokes([]);
    void channelRef.current?.send({
      type: 'broadcast',
      event: 'clear_strokes',
      payload: { ts: Date.now() },
    });
  }, []);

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
      void channelRef.current?.send({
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
