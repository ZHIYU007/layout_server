import { PlusOutlined } from '@ant-design/icons';
import { App, Button, Form, Input, Modal, Select, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { customerApi, userApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { formatDateTime, TABLE_LOCALE } from '../format';
import type { Customer } from '../types';

interface CustomerForm {
  name: string;
  shortName?: string;
  industry?: string;
  level?: 'A' | 'B' | 'C';
  salesOwnerId?: number;
  remark?: string;
}

export default function CustomersPage() {
  const { has } = useAuth();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<CustomerForm>();

  const query = { keyword: keyword || undefined, page, pageSize: 20 };
  const { data, isLoading } = useQuery({
    queryKey: ['customers', query],
    queryFn: () => customerApi.list(query),
  });

  const canChooseOwner = has('order:assign');
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => userApi.list(),
    enabled: open && canChooseOwner,
  });

  const create = useMutation({
    mutationFn: (values: CustomerForm) => customerApi.create(values),
    onSuccess: () => {
      setOpen(false);
      form.resetFields();
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      message.success('客户已创建');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const columns: ColumnsType<Customer> = [
    { title: '编号', dataIndex: 'code', width: 100 },
    {
      title: '客户名称',
      dataIndex: 'name',
      ellipsis: true,
      render: (value: string, row) => (row.shortName ? `${value}（${row.shortName}）` : value),
    },
    { title: '行业', dataIndex: 'industry', width: 120, render: (value) => value ?? '—' },
    {
      title: '等级',
      dataIndex: 'level',
      width: 80,
      render: (value) => (value ? <Tag>{value}</Tag> : '—'),
    },
    { title: '销售负责人', dataIndex: 'salesOwnerName', width: 120, render: (value) => value ?? '—' },
    { title: '订单数', dataIndex: 'orderCount', width: 90 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (value) =>
        value === 'active' ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 160,
      render: (value: string) => formatDateTime(value),
    },
  ];

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">客户</h2>
        {has('customer:create') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              setOpen(true);
            }}
          >
            新建客户
          </Button>
        )}
      </div>

      <div className="filter-bar">
        <Input.Search
          allowClear
          placeholder="名称 / 简称 / 编号"
          style={{ width: 260 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={() => setPage(1)}
        />
      </div>

      <Table<Customer>
        rowKey="id"
        loading={isLoading}
        columns={columns}
        dataSource={data?.items ?? []}
        locale={TABLE_LOCALE}
        scroll={{ x: 1000 }}
        pagination={{
          current: page,
          pageSize: 20,
          total: data?.total ?? 0,
          showTotal: (total) => `共 ${total} 条`,
          onChange: setPage,
        }}
      />

      <Modal
        title="新建客户"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.validateFields().then((values) => create.mutate(values))}
        confirmLoading={create.isPending}
        okText="创建"
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="客户名称"
            rules={[{ required: true, message: '请输入客户名称' }]}
          >
            <Input placeholder="公司全称" />
          </Form.Item>
          <Form.Item name="shortName" label="简称">
            <Input />
          </Form.Item>
          <Form.Item name="industry" label="行业">
            <Input />
          </Form.Item>
          <Form.Item name="level" label="等级">
            <Select
              allowClear
              options={[
                { value: 'A', label: 'A' },
                { value: 'B', label: 'B' },
                { value: 'C', label: 'C' },
              ]}
            />
          </Form.Item>
          {canChooseOwner && (
            <Form.Item name="salesOwnerId" label="销售负责人（不选则归自己）">
              <Select
                allowClear
                options={(usersQuery.data?.items ?? [])
                  .filter((user) => user.roles.includes('sales') && user.status === 'active')
                  .map((user) => ({ value: user.id, label: user.realName }))}
              />
            </Form.Item>
          )}
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
