import { ArrowLeftOutlined } from '@ant-design/icons';
import { App, Button, Card, DatePicker, Form, Input, InputNumber, Select, Space } from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { customerApi, orderApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';

interface OrderForm {
  customerId: number;
  projectName: string;
  boardName: string;
  layerCount?: number;
  boardSize?: string;
  componentCount?: number;
  netCount?: number;
  complexity?: 'low' | 'medium' | 'high';
  edaTool?: string;
  priority: 'normal' | 'urgent';
  orderAmountYuan?: number;
  promisedDate?: Dayjs;
  designRequirements?: string;
  stackupRequirements?: string;
  remark?: string;
}

export default function OrderNewPage() {
  const navigate = useNavigate();
  const { has } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm<OrderForm>();

  const customersQuery = useQuery({
    queryKey: ['customers', { page: 1, pageSize: 200 }],
    queryFn: () => customerApi.list({ page: 1, pageSize: 200 }),
  });

  const mutation = useMutation({
    mutationFn: async (values: OrderForm & { submitNow: boolean }) => {
      const { submitNow, ...form } = values;
      const created = await orderApi.create({
        customerId: form.customerId,
        projectName: form.projectName,
        boardName: form.boardName,
        layerCount: form.layerCount ?? null,
        boardSize: form.boardSize || null,
        componentCount: form.componentCount ?? null,
        netCount: form.netCount ?? null,
        complexity: form.complexity ?? null,
        edaTool: form.edaTool || null,
        priority: form.priority,
        orderAmountCents:
          form.orderAmountYuan === undefined ? null : Math.round(form.orderAmountYuan * 100),
        promisedDate: form.promisedDate ? form.promisedDate.format('YYYY-MM-DD') : null,
        designRequirements: form.designRequirements || null,
        stackupRequirements: form.stackupRequirements || null,
        remark: form.remark || null,
      });
      if (submitNow) await orderApi.submit(created.order.id);
      return created.order.id;
    },
    onSuccess: (orderId) => {
      message.success('订单已创建');
      navigate(`/orders/${orderId}`, { replace: true });
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const save = (submitNow: boolean) => {
    form
      .validateFields()
      .then((values) => mutation.mutate({ ...values, submitNow }))
      .catch(() => undefined);
  };

  return (
    <>
      <div className="page-header">
        <Space>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/orders')}>
            返回
          </Button>
          <h2 className="page-title">新建订单</h2>
        </Space>
      </div>

      <Card>
        <Form<OrderForm>
          form={form}
          layout="vertical"
          initialValues={{ priority: 'normal' }}
          style={{ maxWidth: 960 }}
        >
          <Form.Item
            name="customerId"
            label="客户"
            rules={[{ required: true, message: '请选择客户' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择客户"
              loading={customersQuery.isLoading}
              options={(customersQuery.data?.items ?? []).map((customer) => ({
                value: customer.id,
                label: `${customer.name}${customer.shortName ? `（${customer.shortName}）` : ''}`,
              }))}
            />
          </Form.Item>

          <Space size={16} wrap>
            <Form.Item
              name="projectName"
              label="项目名称"
              rules={[{ required: true, message: '请输入项目名称' }]}
            >
              <Input style={{ width: 280 }} placeholder="如：电机驱动" />
            </Form.Item>
            <Form.Item
              name="boardName"
              label="板卡名称"
              rules={[{ required: true, message: '请输入板卡名称' }]}
            >
              <Input style={{ width: 280 }} placeholder="如：电机驱动板 V2" />
            </Form.Item>
            <Form.Item name="priority" label="优先级">
              <Select
                style={{ width: 120 }}
                options={[
                  { value: 'normal', label: '普通' },
                  { value: 'urgent', label: '加急' },
                ]}
              />
            </Form.Item>
          </Space>

          <Space size={16} wrap>
            <Form.Item name="layerCount" label="层数">
              <InputNumber min={1} max={100} style={{ width: 120 }} />
            </Form.Item>
            <Form.Item name="boardSize" label="尺寸">
              <Input style={{ width: 160 }} placeholder="如：120×80 mm" />
            </Form.Item>
            <Form.Item name="componentCount" label="器件数">
              <InputNumber min={0} style={{ width: 120 }} />
            </Form.Item>
            <Form.Item name="netCount" label="网络数">
              <InputNumber min={0} style={{ width: 120 }} />
            </Form.Item>
            <Form.Item name="complexity" label="复杂度">
              <Select
                allowClear
                style={{ width: 120 }}
                options={[
                  { value: 'low', label: '低' },
                  { value: 'medium', label: '中' },
                  { value: 'high', label: '高' },
                ]}
              />
            </Form.Item>
            <Form.Item name="edaTool" label="EDA 工具">
              <Input style={{ width: 160 }} placeholder="Allegro / AD / PADS / KiCad" />
            </Form.Item>
          </Space>

          <Space size={16} wrap>
            {has('order:view_amount') && (
              <Form.Item name="orderAmountYuan" label="订单金额（元）">
                <InputNumber min={0} precision={2} style={{ width: 180 }} />
              </Form.Item>
            )}
            <Form.Item name="promisedDate" label="承诺交期">
              <DatePicker
                disabledDate={(date) => date.isBefore(dayjs().startOf('day'))}
                style={{ width: 180 }}
              />
            </Form.Item>
          </Space>

          <Form.Item name="designRequirements" label="布局与设计要求">
            <Input.TextArea rows={3} placeholder="结构约束、接口位置、散热、EMC 等要求" />
          </Form.Item>
          <Form.Item name="stackupRequirements" label="叠层、阻抗与特殊工艺">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>

          <Space>
            <Button onClick={() => save(false)} loading={mutation.isPending}>
              保存草稿
            </Button>
            <Button type="primary" onClick={() => save(true)} loading={mutation.isPending}>
              保存并提交
            </Button>
          </Space>
        </Form>
      </Card>
    </>
  );
}
