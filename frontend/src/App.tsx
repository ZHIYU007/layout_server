import { App as AntdApp, ConfigProvider, Result, Spin } from 'antd';
import zhCNImport from 'antd/es/locale/zh_CN';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import AppLayout from './components/AppLayout';
import ChangePasswordPage from './pages/ChangePasswordPage';
import CustomersPage from './pages/CustomersPage';
import LoginPage from './pages/LoginPage';
import OrderDetailPage from './pages/OrderDetailPage';
import OrderNewPage from './pages/OrderNewPage';
import OrdersPage from './pages/OrdersPage';
import ProfilePage from './pages/ProfilePage';
import TrashPage from './pages/TrashPage';
import UsersPage from './pages/UsersPage';

dayjs.locale('zh-cn');

/**
 * 中文语言包。
 * antd 的 locale 入口是 CommonJS 包装，不同打包器的互操作方式不一致，
 * 真正的语言包有时会多包一层 default，这里统一解包。
 */
const zhCN = ((zhCNImport as { default?: typeof zhCNImport }).default ??
  zhCNImport) as typeof zhCNImport;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false },
  },
});

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100vh' }}>
        <Spin size="large" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return children;
}

function NotFoundPage() {
  return <Result status="404" title="404" subTitle="页面不存在" />;
}

export default function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <AntdApp>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route
                  path="/change-password"
                  element={
                    <RequireAuth>
                      <ChangePasswordPage />
                    </RequireAuth>
                  }
                />
                <Route
                  element={
                    <RequireAuth>
                      <AppLayout />
                    </RequireAuth>
                  }
                >
                  <Route path="/" element={<Navigate to="/orders" replace />} />
                  <Route path="/orders" element={<OrdersPage />} />
                  <Route path="/orders/new" element={<OrderNewPage />} />
                  <Route path="/orders/trash" element={<TrashPage />} />
                  <Route path="/orders/:id" element={<OrderDetailPage />} />
                  <Route path="/customers" element={<CustomersPage />} />
                  <Route path="/users" element={<UsersPage />} />
                  <Route path="/profile" element={<ProfilePage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </BrowserRouter>
          </AuthProvider>
        </QueryClientProvider>
      </AntdApp>
    </ConfigProvider>
  );
}
