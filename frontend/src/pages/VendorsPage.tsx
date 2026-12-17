import { PlusOutlined } from '@ant-design/icons';
import { App, Button, Form, Input, Modal, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { vendorApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { TABLE_LOCALE } from '../format';
import type { Vendor } from '../types';

interface VendorForm {
  name: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  capabilities?: string;
  remark?: string;
}

export default function VendorsPage() {
  const { has } = useAuth();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<VendorForm>();

  const query = { keyword: keyword || undefined, page, pageSize: 20 };
  const { data, isLoading } = useQuery({
    queryKey: ['vendors', query],
    queryFn: () => vendorApi.list(query),
  });

  const create = useMutation({
    mutationFn: (values: VendorForm) => vendorApi.create(values),
    onSuccess: () => {
      setOpen(false);
      form.resetFields();
      void queryClient.invalidateQueries({ queryKey: ['vendors'] });
      message.success('设计公司已创建');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const columns: ColumnsType<Vendor> = [
    { title: '编号', dataIndex: 'code', width: 100 },
    { title: '名称', dataIndex: 'name', ellipsis: true },
    { title: '联系人', dataIndex: 'contactName', width: 110, render: (value) => value ?? '—' },
    { title: '电话', dataIndex: 'contactPhone', width: 130, render: (value) => value ?? '—' },
    { title: '能力', dataIndex: 'capabilities', ellipsis: true, render: (value) => value ?? '—' },
    { title: '在手订单', dataIndex: 'activeOrderCount', width: 100 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (value) => (value === 'active' ? <Tag color="success">合作中</Tag> : <Tag>停用</Tag>),
    },
  ];

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">设计公司</h2>
        {has('vendor:manage') && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              setOpen(true);
            }}
          >
            新增设计公司
          </Button>
        )}
      </div>

      <div className="filter-bar">
        <Input.Search
          allowClear
          placeholder="名称 / 编号 / 联系人"
          style={{ width: 260 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={() => setPage(1)}
        />
      </div>

      <Table<Vendor>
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
        title="新增设计公司"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.validateFields().then((values) => create.mutate(values))}
        confirmLoading={create.isPending}
        okText="创建"
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="名称"
            rules={[{ required: true, message: '请输入设计公司名称' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="contactName" label="联系人">
            <Input />
          </Form.Item>
          <Form.Item name="contactPhone" label="电话">
            <Input />
          </Form.Item>
          <Form.Item name="contactEmail" label="邮箱">
            <Input />
          </Form.Item>
          <Form.Item name="capabilities" label="能力（擅长领域、工具、层数）">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
