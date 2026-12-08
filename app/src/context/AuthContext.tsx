import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '../api/client';
import type { UserProfile } from '../types';

const TOKEN_STORAGE_KEY = 'auth_token';
const USER_CACHE_STORAGE_KEY = 'cached_user_profile';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  isOfflineSession: boolean;
  login: (login: string, password: string) => Promise<void>;
  register: (name: string, login: string, password: string) => Promise<void>;
  updateProfile: (updates: { name?: string; password?: string }) => Promise<void>;
  logout: () => void;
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

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      setLoading(false);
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
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          localStorage.removeItem(USER_CACHE_STORAGE_KEY);
          setUser(null);
          setIsOfflineSession(false);
        } else {
          const cached = readCachedUser();
          if (cached) {
            setUser(cached);
            setIsOfflineSession(true);
          }
        }
      })
      .finally(() => setLoading(false));
  }, []);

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

  const logout = () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_CACHE_STORAGE_KEY);
    setUser(null);
    setIsOfflineSession(false);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, isOfflineSession, login, register, updateProfile, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}