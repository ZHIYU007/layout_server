import { App, Button, Card, Descriptions, Form, Input, Tag } from 'antd';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { authApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { ROLE_LABEL } from '../format';

interface ProfileForm {
  designerCompany?: string;
}

/** 个人资料。设计师在这里填写自己的设计公司，管理员派单时能看到 */
export default function ProfilePage() {
  const { user, refresh } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm<ProfileForm>();

  useEffect(() => {
    form.setFieldsValue({ designerCompany: user?.designerCompany ?? '' });
  }, [user, form]);

  const save = useMutation({
    mutationFn: (values: ProfileForm) =>
      authApi.updateProfile(values.designerCompany?.trim() || null),
    onSuccess: () => {
      refresh();
      message.success('已保存');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  return (
    <Card title="个人资料" style={{ maxWidth: 640 }}>
      <Descriptions size="small" column={1} bordered style={{ marginBottom: 16 }}>
        <Descriptions.Item label="用户名">{user?.username}</Descriptions.Item>
        <Descriptions.Item label="姓名">{user?.realName}</Descriptions.Item>
        <Descriptions.Item label="角色">
          {user?.roles.map((role) => <Tag key={role}>{ROLE_LABEL[role] ?? role}</Tag>)}
        </Descriptions.Item>
      </Descriptions>

      {user?.roles.includes('designer') && (
        <Form<ProfileForm> form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <Form.Item
            name="designerCompany"
            label="设计公司"
            extra="你自己填写，管理员派单时会看到这个名字"
          >
            <Input maxLength={200} allowClear placeholder="如：某某设计工作室" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={save.isPending}>
            保存
          </Button>
        </Form>
      )}
    </Card>
  );
}
