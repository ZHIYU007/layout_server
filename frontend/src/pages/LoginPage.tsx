import { App, Button, Form, Input } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { APP_NAME } from '../branding';

interface LoginForm {
  username: string;
  password: string;
}

const GREEN = '#0f7a5c';
const PIN_OFFSETS = [16, 22.5, 29];

function BrandIcon() {
  return (
    <svg className="login-logo" viewBox="0 0 48 48" aria-hidden="true">
      {PIN_OFFSETS.map((offset) => (
        <g key={offset} fill={GREEN}>
          <rect x={offset} y="4" width="3" height="8" rx="1" />
          <rect x={offset} y="36" width="3" height="8" rx="1" />
          <rect x="4" y={offset} width="8" height="3" rx="1" />
          <rect x="36" y={offset} width="8" height="3" rx="1" />
        </g>
      ))}
      <rect x="11" y="11" width="26" height="26" rx="5" fill={GREEN} />
      <rect x="18" y="18" width="12" height="12" rx="2" fill="#fff" opacity="0.92" />
    </svg>
  );
}

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (user) {
      navigate(user.mustChangePassword ? '/change-password' : '/orders', { replace: true });
    }
  }, [user, navigate]);

  const onFinish = async (values: LoginForm) => {
    setLoading(true);
    try {
      await login(values.username, values.password);
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <img className="login-bg" src="/login-bg.jpg" alt="" />
      <div className="login-overlay" />

      <div className="login-card">
        <BrandIcon />
        <h1 className="login-title">{APP_NAME}</h1>
        <p className="login-hint">
          使用管理员分配的账号登录，
          <br className="login-hint-break" />
          首次登录需要修改密码
        </p>
        <Form<LoginForm> layout="vertical" onFinish={onFinish} autoComplete="off" size="large">
          <Form.Item name="username" label="用户名" rules={[{ required: true, message: '请输入用户名' }]}>
            <Input autoFocus placeholder="用户名" />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password placeholder="密码" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            登录
          </Button>
        </Form>
      </div>
    </div>
  );
}
