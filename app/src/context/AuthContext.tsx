import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, setUnauthorizedHandler } from '../api/client';
import type { UserProfile } from '../types';

const TOKEN_STORAGE_KEY = 'auth_token';
const USER_CACHE_STORAGE_KEY = 'cached_user_profile';
const TICKETS_CACHE_PREFIX = 'eventpass_tickets_cache_';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  isOfflineSession: boolean;
  login: (login: string, password: string) => Promise<void>;
  register: (name: string, login: string, password: string) => Promise<void>;
  updateProfile: (updates: { name?: string; password?: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readCachedUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem(USER_CACHE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  } catch {
    return null;
  }
}

async function clearOfflineTicketsCache(): Promise<void> {
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(TICKETS_CACHE_PREFIX)) {
      keysToRemove.push(key);
    }
  }
  for (const key of keysToRemove) {
    localStorage.removeItem(key);
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames.map(async (cacheName) => {
          const cache = await window.caches.open(cacheName);
          const requests = await cache.keys();
          await Promise.all(
            requests
              .filter((req) => {
                try {
                  const { pathname } = new URL(req.url);
                  return pathname === '/api/tickets/my' || pathname.endsWith('/api/tickets/my');
                } catch {
                  return false;
                }
              })
              .map((req) => cache.delete(req))
          );
        })
      );
    } catch {
      // Ignore Cache Storage errors in restricted contexts
    }
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(() =>
    localStorage.getItem(TOKEN_STORAGE_KEY) ? readCachedUser() : null
  );
  const [loading, setLoading] = useState<boolean>(() =>
    Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
  );
  const [isOfflineSession, setIsOfflineSession] = useState(false);

  const persistSession = (token: string, profile: UserProfile) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.setItem(USER_CACHE_STORAGE_KEY, JSON.stringify(profile));
    setUser(profile);
    setIsOfflineSession(false);
  };

const clearSession = useCallback(async () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_CACHE_STORAGE_KEY);
    setUser(null);
    setIsOfflineSession(false);
    await clearOfflineTicketsCache();
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void clearSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      return;
    }

    api
      .getMe()
      .then((profile) => {
        localStorage.setItem(USER_CACHE_STORAGE_KEY, JSON.stringify(profile));
        setUser(profile);
        setIsOfflineSession(false);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          void clearSession();
        } else {
          const cached = readCachedUser();
          if (cached) {
            setUser(cached);
            setIsOfflineSession(true);
          }
        }
      })
      .finally(() => setLoading(false));
  }, [clearSession]);

  const login = async (loginValue: string, password: string) => {
    const res = await api.login({ login: loginValue, password });
    persistSession(res.token, res.user);
  };

  const register = async (name: string, loginValue: string, password: string) => {
    const res = await api.register({ name, login: loginValue, password });
    persistSession(res.token, res.user);
  };

  const updateProfile = async (updates: { name?: string; password?: string }) => {
    const updated = await api.updateMe(updates);
    localStorage.setItem(USER_CACHE_STORAGE_KEY, JSON.stringify(updated));
    setUser(updated);
  };

  const logout = clearSession;

  return (
    <AuthContext.Provider
      value={{ user, loading, isOfflineSession, login, register, updateProfile, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}