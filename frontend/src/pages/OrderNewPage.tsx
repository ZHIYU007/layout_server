import { ArrowLeftOutlined, CloseOutlined, InboxOutlined } from '@ant-design/icons';
import {
  App,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Upload,
} from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { customerApi, fileApi, orderApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { formatSize } from '../format';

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
  /** 改版订单关联的原订单 */
  relatedOrderId?: number;
}

export default function OrderNewPage() {
  const navigate = useNavigate();
  const { has } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm<OrderForm>();
  /** 选好但还没上传的文件。订单要创建后才有编号，所以先留在本地 */
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  const addFile = (file: File) => {
    setPendingFiles((list) => {
      // 同一个文件不重复添加
      const exists = list.some(
        (item) =>
          item.name === file.name &&
          item.size === file.size &&
          item.lastModified === file.lastModified,
      );
      return exists ? list : [...list, file];
    });
  };

  const customersQuery = useQuery({
    queryKey: ['customers', { page: 1, pageSize: 200 }],
    queryFn: () => customerApi.list({ page: 1, pageSize: 200 }),
  });

  // 关联原订单：同一客户已完成的订单
  const customerId = Form.useWatch('customerId', form);
  const relatedQuery = useQuery({
    queryKey: ['orders', { customerId, forRelated: true }],
    queryFn: () => orderApi.list({ customerId, page: 1, pageSize: 100 }),
    enabled: customerId !== undefined,
  });
  const relatedOptions = (relatedQuery.data?.items ?? [])
    .filter((order) => order.status === 'completed')
    .map((order) => ({ value: order.id, label: `${order.orderNo} · ${order.boardName}` }));

  /** 选中原订单后带出基本信息；交期、金额、备注不复制，新订单要重新定 */
  const applyRelated = async (relatedId: number | undefined) => {
    if (relatedId === undefined) return;
    try {
      const source = (await orderApi.get(relatedId)).order;
      form.setFieldsValue({
        projectName: source.projectName,
        boardName: source.boardName,
        layerCount: source.layerCount ?? undefined,
        boardSize: source.boardSize ?? undefined,
        componentCount: source.componentCount ?? undefined,
        netCount: source.netCount ?? undefined,
        complexity: source.complexity ?? undefined,
        edaTool: source.edaTool ?? undefined,
        designRequirements: source.designRequirements ?? undefined,
        stackupRequirements: source.stackupRequirements ?? undefined,
        priority: source.priority,
      });
      message.success('已从原订单复制基本信息');
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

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
        relatedOrderId: form.relatedOrderId ?? null,
      });
      const orderId = created.order.id;

      // 逐个上传，一个失败不影响其他
      const failed: string[] = [];
      for (const file of pendingFiles) {
        try {
          await fileApi.upload(orderId, { category: 'input', files: [file] });
        } catch {
          failed.push(file.name);
        }
      }

      // 关联了原订单：把它的最新输入资料和交付物复制过来，作为新订单的输入资料
      const copyFailed: string[] = [];
      if (form.relatedOrderId !== undefined) {
        try {
          const source = await fileApi.list(form.relatedOrderId);
          const latest = source.items.filter(
            (file) =>
              file.isLatest && (file.category === 'input' || file.category === 'deliverable'),
          );
          for (const file of latest) {
            try {
              await fileApi.copy(orderId, form.relatedOrderId, file.id);
            } catch {
              copyFailed.push(file.originalName);
            }
          }
        } catch {
          copyFailed.push('原订单的文件');
        }
      }

      // 订单已经创建，提交失败不丢弃订单，提示后到详情页处理
      let submitError: string | null = null;
      if (submitNow) {
        try {
          await orderApi.submit(orderId);
        } catch (error) {
          submitError = errorMessage(error);
        }
      }
      return { orderId, failed, copyFailed, submitError };
    },
    onSuccess: ({ orderId, failed, copyFailed, submitError }) => {
      message.success('订单已创建');
      if (failed.length > 0) {
        message.warning({
          content: `有 ${failed.length} 个文件上传失败：${failed.join('、')}。可在订单详情的"文件"页签补传`,
          duration: 6,
        });
      }
      if (copyFailed.length > 0) {
        message.warning({
          content: `从原订单复制文件失败：${copyFailed.join('、')}。可在订单详情的"文件"页签重新上传`,
          duration: 6,
        });
      }
      if (submitError) {
        message.warning({
          content: `订单已创建，但提交失败：${submitError}。可在订单详情页重新提交`,
          duration: 6,
        });
      }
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

          <Form.Item
            name="relatedOrderId"
            label="关联原订单（选填）"
            extra="改版订单用：选同一客户已完成的订单，自动带出基本信息；保存时把它的最新文件复制为新订单的输入资料"
          >
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={customerId === undefined ? '先选择客户' : '选择原订单'}
              loading={relatedQuery.isLoading}
              options={relatedOptions}
              onChange={(value) => void applyRelated(value)}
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

          <Form.Item label="相关文件（选填）">
            <Upload.Dragger
              multiple
              showUploadList={false}
              beforeUpload={(file) => {
                addFile(file);
                return Upload.LIST_IGNORE;
              }}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">点击或拖拽文件到这里</p>
              <p className="ant-upload-hint">保存订单时一并上传为订单资料</p>
            </Upload.Dragger>
            {pendingFiles.length > 0 && (
              <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                {pendingFiles.map((file, index) => (
                  <li
                    key={`${file.name}-${file.lastModified}-${index}`}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0' }}
                  >
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {file.name}
                    </span>
                    <span style={{ color: '#999' }}>{formatSize(file.size)}</span>
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<CloseOutlined />}
                      aria-label={`移除 ${file.name}`}
                      onClick={() =>
                        setPendingFiles((list) => list.filter((_item, i) => i !== index))
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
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
