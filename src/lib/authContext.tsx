import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from './api.ts';

export interface AuthUser {
  id: string;
  name: string;
  username: string;
  role: 'customer' | 'admin';
  telegramChatId: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  walletBalanceVnd: number;
  loading: boolean;
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  walletBalanceVnd: 0,
  loading: true,
  refreshMe: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [walletBalanceVnd, setWalletBalanceVnd] = useState(0);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    try {
      const data = await apiRequest<{ user: AuthUser | null; walletBalanceVnd: number }>('/api/me');
      setUser(data.user);
      setWalletBalanceVnd(data.walletBalanceVnd ?? 0);
    } catch {
      setUser(null);
      setWalletBalanceVnd(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const signOut = useCallback(async () => {
    // Đi tiếp tới trung tâm để đăng xuất cả ở đó; trung tâm sẽ đưa về lại trang chủ.
    const { next } = await apiRequest<{ next: string }>('/api/auth/sign-out', { method: 'POST' });
    window.location.assign(next);
  }, []);

  return (
    <AuthContext.Provider value={{ user, walletBalanceVnd, loading, refreshMe, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
