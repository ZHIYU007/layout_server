import {
  DeleteOutlined,
  FileTextOutlined,
  LogoutOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { App, Button, Layout, Menu, Space, Tag } from 'antd';
import { useMemo } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { APP_NAME } from '../branding';
import { ROLE_LABEL } from '../format';

const { Header, Sider, Content } = Layout;

const MENU = [
  { key: '/orders', label: '订单', permission: 'order:view', icon: <FileTextOutlined /> },
  { key: '/orders/trash', label: '回收站', permission: 'order:cancel', icon: <DeleteOutlined /> },
  { key: '/customers', label: '客户', permission: 'customer:view', icon: <TeamOutlined /> },
  { key: '/users', label: '用户', permission: 'system:users', icon: <UserOutlined /> },
];

export default function AppLayout() {
  const { user, has, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { message } = App.useApp();

  const items = useMemo(
    () => MENU.filter((item) => has(item.permission)).map(({ permission, ...item }) => item),
    [has],
  );
  // 订单详情、回收站都以 /orders 开头，取匹配得最长的那一项
  const selectedKey =
    MENU.filter((item) => has(item.permission) && location.pathname.startsWith(item.key)).sort(
      (a, b) => b.key.length - a.key.length,
    )[0]?.key ?? '/orders';

  const onLogout = async () => {
    await logout();
    message.success('已退出登录');
    navigate('/login', { replace: true });
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider width={200} theme="dark">
        <div style={{ color: '#fff', padding: '18px 20px', fontWeight: 600, fontSize: 16 }}>
          {APP_NAME}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selectedKey]}
          items={items}
          onClick={({ key }) => navigate(key)}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            padding: '0 24px',
            height: 56,
            lineHeight: '56px',
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <Space>
            <span>{user?.realName}</span>
            {user?.roles.map((role) => <Tag key={role}>{ROLE_LABEL[role] ?? role}</Tag>)}
            {user?.roles.includes('designer') && (
              <Button type="text" onClick={() => navigate('/profile')}>
                个人资料
              </Button>
            )}
          </Space>
          <Button type="text" icon={<LogoutOutlined />} onClick={onLogout}>
            退出
          </Button>
        </Header>
        <Content style={{ margin: 16, padding: 24, background: '#fff', borderRadius: 8 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
