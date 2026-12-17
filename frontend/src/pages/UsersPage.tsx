import { PlusOutlined } from '@ant-design/icons';
import { App, Button, Form, Input, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { roleApi, userApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { formatDateTime, ROLE_LABEL, TABLE_LOCALE } from '../format';
import type { UserItem } from '../types';

interface CreateUserForm {
  username: string;
  realName: string;
  password: string;
  roles: string[];
}

export default function UsersPage() {
  const { user: currentUser } = useAuth();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserItem | null>(null);
  const [createForm] = Form.useForm<CreateUserForm>();
  const [resetForm] = Form.useForm<{ password: string }>();

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: () => userApi.list() });
  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: roleApi.list });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['users'] });
  };

  const create = useMutation({
    mutationFn: (values: CreateUserForm) => userApi.create(values),
    onSuccess: () => {
      setCreateOpen(false);
      createForm.resetFields();
      invalidate();
      message.success('用户已创建，对方首次登录时需要修改密码');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const update = useMutation({
    mutationFn: (input: { id: number; body: Record<string, unknown>; successText: string }) =>
      userApi.update(input.id, input.body),
    onSuccess: (_result, input) => {
      invalidate();
      message.success(input.successText);
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const columns: ColumnsType<UserItem> = [
    { title: '用户名', dataIndex: 'username', width: 140 },
    { title: '姓名', dataIndex: 'realName', width: 140 },
    {
      title: '设计公司',
      dataIndex: 'designerCompany',
      width: 160,
      ellipsis: true,
      render: (value) => value ?? '—',
    },
    {
      title: '角色',
      dataIndex: 'roles',
      width: 220,
      render: (roles: string[]) => (
        <Space size={4} wrap>
          {roles.map((role) => (
            <Tag key={role} color={role === 'admin' ? 'gold' : undefined}>
              {ROLE_LABEL[role] ?? role}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (value) => (value === 'active' ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '最近登录',
      dataIndex: 'lastLoginAt',
      width: 160,
      render: (value: string | null) => formatDateTime(value),
    },
    {
      title: '操作',
      key: 'actions',
      width: 180,
      render: (_value, row) => {
        const isSelf = row.id === currentUser?.id;
        return (
          <Space>
            <a
              className="clickable"
              onClick={() => {
                resetForm.resetFields();
                setResetTarget(row);
              }}
            >
              重置密码
            </a>
            {!isSelf && (
              <a
                className="clickable"
                onClick={() =>
                  update.mutate({
                    id: row.id,
                    body: { status: row.status === 'active' ? 'disabled' : 'active' },
                    successText: row.status === 'active' ? '已停用' : '已启用',
                  })
                }
              >
                {row.status === 'active' ? '停用' : '启用'}
              </a>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">用户</h2>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            createForm.resetFields();
            setCreateOpen(true);
          }}
        >
          新建用户
        </Button>
      </div>

      <Table<UserItem>
        rowKey="id"
        loading={usersQuery.isLoading}
        columns={columns}
        dataSource={usersQuery.data?.items ?? []}
        locale={TABLE_LOCALE}
        pagination={false}
        scroll={{ x: 900 }}
      />

      <Modal
        title="新建用户"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.validateFields().then((values) => create.mutate(values))}
        confirmLoading={create.isPending}
        okText="创建"
      >
        <Form form={createForm} layout="vertical">
          <Form.Item
            name="username"
            label="用户名"
            rules={[
              { required: true, message: '请输入用户名' },
              { pattern: /^[a-zA-Z0-9_.-]+$/, message: '只能包含字母、数字、下划线、点和连字符' },
            ]}
          >
            <Input placeholder="登录用的账号" />
          </Form.Item>
          <Form.Item
            name="realName"
            label="姓名"
            rules={[{ required: true, message: '请输入姓名' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="password"
            label="初始密码"
            rules={[
              { required: true, message: '请输入初始密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            name="roles"
            label="角色"
            rules={[{ required: true, message: '请选择角色' }]}
          >
            <Select
              mode="multiple"
              options={(rolesQuery.data?.items ?? []).map((role) => ({
                value: role.code,
                label: role.name,
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`重置密码 · ${resetTarget?.realName ?? ''}`}
        open={resetTarget !== null}
        onCancel={() => setResetTarget(null)}
        onOk={() => {
          if (!resetTarget) return;
          resetForm.validateFields().then((values) => {
            update.mutate(
              {
                id: resetTarget.id,
                body: { password: values.password },
                successText: '密码已重置，对方下次登录需要修改密码',
              },
              { onSuccess: () => setResetTarget(null) },
            );
          });
        }}
        confirmLoading={update.isPending}
        okText="重置"
      >
        <Form form={resetForm} layout="vertical">
          <Form.Item
            name="password"
            label="新密码"
            rules={[
              { required: true, message: '请输入新密码' },
              { min: 8, message: '密码至少 8 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
