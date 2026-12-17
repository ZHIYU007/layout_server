import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { authApi } from './api';
import type { AuthUser } from './types';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** 是否具备某个权限点；管理员拥有全部权限 */
  has: (permission: string) => boolean;
  refresh: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: authApi.me,
    retry: false,
    staleTime: 60_000,
  });
  const user = meQuery.data?.user ?? null;

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.setQueryData(['me'], undefined);
    };
    window.addEventListener('auth:unauthorized', onUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', onUnauthorized);
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading: meQuery.isLoading,
      login: async (username, password) => {
        await authApi.login(username, password);
        await queryClient.invalidateQueries({ queryKey: ['me'] });
      },
      logout: async () => {
        await authApi.logout();
        queryClient.setQueryData(['me'], undefined);
        queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
      },
      has: (permission) =>
        !!user && (user.roles.includes('admin') || user.permissions.includes(permission)),
      refresh: () => {
        void queryClient.invalidateQueries({ queryKey: ['me'] });
      },
    }),
    [user, meQuery.isLoading, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return context;
}
