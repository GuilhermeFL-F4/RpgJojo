import type { AuthSession } from '../types';

const SESSION_STORAGE_KEY = 'stand_bizarre_vtt_session_v1';

function isValidSession(value: unknown): value is AuthSession {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.room_id === 'string' &&
    typeof s.room_code === 'string' &&
    typeof s.participant_id === 'string' &&
    typeof s.nick === 'string' &&
    (s.role === 'gm' || s.role === 'player') &&
    typeof s.session_token === 'string'
  );
}

export function loadSession(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSession(parsed)) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignora falhas de quota ou modo privado restrito
  }
}

export function updateSession(patch: Partial<AuthSession>): AuthSession | null {
  const current = loadSession();
  if (!current) return null;
  const updated: AuthSession = { ...current, ...patch };
  saveSession(updated);
  return updated;
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignora falhas de acesso ao storage
  }
}