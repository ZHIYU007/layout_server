import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { authApi } from './api';
import type { AuthUser, UserScope } from './types';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** 是否具备某个权限点；管理员拥有全部权限 */
  has: (permission: string) => boolean;
  /** 数据范围，只用于界面提示；真正的过滤在后端 */
  scope: UserScope;
  refresh: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** 与后端的数据范围规则保持一致：只有单一角色的用户才受限 */
function scopeOf(user: AuthUser | null): UserScope {
  const roles = user?.roles ?? [];
  if (roles.length === 0 || roles.includes('admin')) return 'all';
  if (roles.every((role) => role === 'sales')) return 'sales';
  if (roles.every((role) => role === 'reviewer')) return 'reviewer';
  if (roles.every((role) => role === 'designer')) return 'designer';
  return 'all';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: authApi.me,
    retry: false,
    staleTime: 60_000,
  });
  const user = meQuery.data?.user ?? null;

  /**
   * 清掉登录态和其他缓存。
   * TanStack Query 5 里 setQueryData(key, undefined) 是空操作，缓存不会变，
   * 必须用 resetQueries：把当前用户置空，并重新确认一次登录状态。
   */
  const clearSession = useCallback(() => {
    void queryClient.resetQueries({ queryKey: ['me'] });
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
  }, [queryClient]);

  useEffect(() => {
    const onUnauthorized = () => {
      // 登录失效。多个请求同时 401 时，只在还有登录态时处理一次
      if (queryClient.getQueryData(['me'])) clearSession();
    };
    window.addEventListener('auth:unauthorized', onUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', onUnauthorized);
  }, [queryClient, clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading: meQuery.isLoading,
      login: async (username, password) => {
        await authApi.login(username, password);
        await queryClient.invalidateQueries({ queryKey: ['me'] });
      },
      logout: async () => {
        try {
          await authApi.logout();
        } finally {
          // 即使请求失败，本地也要退出
          clearSession();
        }
      },
      has: (permission) =>
        !!user && (user.roles.includes('admin') || user.permissions.includes(permission)),
      scope: scopeOf(user),
      refresh: () => {
        void queryClient.invalidateQueries({ queryKey: ['me'] });
      },
    }),
    [user, meQuery.isLoading, queryClient, clearSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return context;
}
