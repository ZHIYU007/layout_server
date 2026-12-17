import { App, Button, Card, Form, Input } from 'antd';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';

interface PasswordForm {
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export default function ChangePasswordPage() {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const { message } = App.useApp();

  useEffect(() => {
    if (user && !user.mustChangePassword) navigate('/orders', { replace: true });
  }, [user, navigate]);

  const mutation = useMutation({
    mutationFn: (values: PasswordForm) => authApi.changePassword(values.oldPassword, values.newPassword),
    onSuccess: () => {
      message.success('密码已修改');
      refresh();
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f0f2f5' }}>
      <Card title="修改密码" style={{ width: 420 }}>
        {user?.mustChangePassword && (
          <p style={{ color: '#d46b08' }}>首次登录请先修改初始密码。</p>
        )}
        <Form<PasswordForm> layout="vertical" onFinish={(values) => mutation.mutate(values)}>
          <Form.Item name="oldPassword" label="原密码" rules={[{ required: true, message: '请输入原密码' }]}>
            <Input.Password autoFocus />
          </Form.Item>
          <Form.Item
            name="newPassword"
            label="新密码"
            rules={[
              { required: true, message: '请输入新密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请再次输入新密码' },
              ({ getFieldValue }) => ({
                validator: (_rule, value) =>
                  !value || getFieldValue('newPassword') === value
                    ? Promise.resolve()
                    : Promise.reject(new Error('两次输入的密码不一致')),
              }),
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={mutation.isPending}>
            保存
          </Button>
        </Form>
      </Card>
    </div>
  );
}
