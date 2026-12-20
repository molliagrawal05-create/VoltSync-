import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, signInWithGoogle, logOutFirebase } from '../lib/firebase.ts';
import type { SessionUser, NotificationItem } from '../types.ts';

interface AuthContextValue {
  user: SessionUser | null;
  token: string | null;
  loading: boolean;
  notifications: NotificationItem[];
  unreadCount: number;
  lastEvent: { type: string; data: unknown; timestamp: string } | null;
  wsConnected: boolean;
  apiFetch: <T = unknown>(url: string, init?: RequestInit) => Promise<T>;
  loginWithEmail: (email: string, password: string) => Promise<SessionUser>;
  registerDriver: (payload: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    licenseNumber?: string;
  }) => Promise<{ user: SessionUser; demoVerificationToken?: string }>;
  loginWithGooglePopup: () => Promise<SessionUser>;
  logout: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (id: number) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Keep bearer session token strictly in React memory (never persisted in localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<{ type: string; data: unknown; timestamp: string } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const manualSessionRef = useRef(false);

  const apiFetch = useCallback(
    async <T = unknown>(url: string, init: RequestInit = {}): Promise<T> => {
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers });
      const contentType = res.headers.get('content-type') ?? '';
      if (!res.ok) {
        const errBody = contentType.includes('application/json') ? await res.json() : { error: await res.text() };
        throw new Error(errBody?.error || `Request failed (${res.status})`);
      }
      return (contentType.includes('application/json') ? await res.json() : await res.text()) as T;
    },
    [token],
  );

  const refreshNotifications = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications');
      setNotifications(data.notifications);
    } catch {
      // ignore transient error
    }
  }, [apiFetch, token]);

  // Restore Firebase Google session if already signed in
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (manualSessionRef.current) {
        setLoading(false);
        return;
      }
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          const res = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (res.ok) {
            const data = (await res.json()) as { user: SessionUser };
            setToken(idToken);
            setUser(data.user);
          }
        } catch {
          // ignore
        }
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  // Connect real WebSocket for live notifications & fleet updates
  useEffect(() => {
    if (!token || !user) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    refreshNotifications();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as { type: string; data: unknown; timestamp: string };
        setLastEvent(msg);
        if (msg.type === 'notification:new') {
          const item = msg.data as NotificationItem;
          setNotifications((prev) => (prev.some((n) => n.id === item.id) ? prev : [item, ...prev]));
        }
      } catch {
        // ignore malformed message
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [token, user, refreshNotifications]);

  const loginWithEmail = async (email: string, password: string): Promise<SessionUser> => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Invalid credentials');
    }
    manualSessionRef.current = true;
    setToken(data.token);
    setUser(data.user);
    return data.user as SessionUser;
  };

  const registerDriver = async (payload: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    licenseNumber?: string;
  }) => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Registration failed');
    }
    manualSessionRef.current = true;
    setToken(data.token);
    setUser(data.user);
    return {
      user: data.user as SessionUser,
      demoVerificationToken: data.demoVerificationToken as string | undefined,
    };
  };

  const loginWithGooglePopup = async (): Promise<SessionUser> => {
    const cred = await signInWithGoogle();
    const idToken = await cred.user.getIdToken();
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to verify Google account');
    }
    manualSessionRef.current = false;
    setToken(idToken);
    setUser(data.user);
    return data.user as SessionUser;
  };

  const logout = async () => {
    try {
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      await logOutFirebase().catch(() => {});
    } finally {
      manualSessionRef.current = false;
      setToken(null);
      setUser(null);
      setNotifications([]);
    }
  };

  const markNotificationRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  };

  const markAllNotificationsRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        notifications,
        unreadCount,
        lastEvent,
        wsConnected,
        apiFetch,
        loginWithEmail,
        registerDriver,
        loginWithGooglePopup,
        logout,
        refreshNotifications,
        markNotificationRead,
        markAllNotificationsRead,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
