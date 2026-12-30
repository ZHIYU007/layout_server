import { ArrowLeftOutlined } from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Steps,
  Switch,
  Tabs,
  Tag,
  Timeline,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { fileApi, orderApi, userApi } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import FileTable from '../components/FileTable';
import FileUploader from '../components/FileUploader';
import {
  ACTION_LABEL,
  CHANGE_TYPE_LABEL,
  deadlineText,
  formatDateTime,
  formatMoney,
  ORDER_STATUS_COLOR,
  ORDER_STATUS_LABEL,
  STAGE_STATUS_LABEL,
  warningTag,
} from '../format';
import type { ChangeType, FileItem, RelatedOrder, StageStatus } from '../types';
import StagePanel, { AttachmentList } from './order/StagePanel';

interface AssignForm {
  designerId: number;
  pmOwnerId: number;
  reviewerId: number;
  /** 环节序号到审核人的映射，只填与默认审核人不同的环节 */
  stageReviewers?: Record<string, number | undefined>;
  plannedDates?: Record<string, Dayjs>;
  routingNeedsCustomerConfirm?: boolean;
}

interface ChangeForm {
  type: ChangeType;
  description: string;
  stageSeqs?: number[];
  newPromisedDate?: Dayjs;
}

/** 变更可以重开的环节：已结束，或已过内部审核、正在等客户确认 */
const REOPENABLE_STATUSES: StageStatus[] = ['completed', 'skipped', 'pending_confirm'];

function RelatedLink({ order, prefix }: { order: RelatedOrder; prefix: string }) {
  const navigate = useNavigate();
  return order.accessible ? (
    <a className="clickable" onClick={() => navigate(`/orders/${order.id}`)}>
      {prefix} {order.orderNo}
    </a>
  ) : (
    <span>
      {prefix} {order.orderNo}
    </span>
  );
}

function stepStatus(status: StageStatus): 'wait' | 'process' | 'finish' | 'error' {
  if (status === 'completed' || status === 'skipped') return 'finish';
  if (status === 'rework') return 'error';
  if (status === 'not_started') return 'wait';
  return 'process';
}

export default function OrderDetailPage() {
  const { id } = useParams();
  const orderId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, has } = useAuth();
  const { message } = App.useApp();

  const [tab, setTab] = useState('stages');
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [reasonAction, setReasonAction] = useState<'suspend' | 'cancel' | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeAttachments, setChangeAttachments] = useState<FileItem[]>([]);
  const [assignForm] = Form.useForm<AssignForm>();
  const [reasonForm] = Form.useForm<{ reason: string }>();
  const [changeForm] = Form.useForm<ChangeForm>();

  const enabled = Number.isInteger(orderId) && orderId > 0;
  const detailQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => orderApi.get(orderId),
    enabled,
  });
  const stagesQuery = useQuery({
    queryKey: ['order-stages', orderId],
    queryFn: () => orderApi.stages(orderId),
    enabled,
  });
  const timelineQuery = useQuery({
    queryKey: ['order-timeline', orderId],
    queryFn: () => orderApi.timeline(orderId),
    enabled: enabled && tab === 'timeline',
  });
  const filesQuery = useQuery({
    queryKey: ['order-files', orderId],
    queryFn: () => fileApi.list(orderId),
    enabled: enabled && tab === 'files',
  });
  const changesQuery = useQuery({
    queryKey: ['order-changes', orderId],
    queryFn: () => orderApi.changes(orderId),
    enabled,
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => userApi.list(),
    enabled: assignOpen,
  });

  const detail = detailQuery.data;
  const order = detail?.order;

  useEffect(() => {
    const firstSeq = detail?.stages[0]?.seq;
    if (order && selectedSeq === null && firstSeq !== undefined) {
      setSelectedSeq(order.currentStageSeq ?? firstSeq);
    }
  }, [order, detail, selectedSeq]);

  const invalidate = () => {
    for (const key of ['order', 'order-stages', 'order-timeline', 'order-files', 'order-changes']) {
      void queryClient.invalidateQueries({ queryKey: [key, orderId] });
    }
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
  };

  const run = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onSuccess: () => invalidate(),
    onError: (error) => message.error(errorMessage(error)),
  });
  const busy = run.isPending;

  const assign = useMutation({
    mutationFn: (values: AssignForm) => {
      const plannedDates: Record<string, string> = {};
      const reviewerIds: Record<string, number> = {};
      for (const { seq } of detail?.stages ?? []) {
        const date = values.plannedDates?.[String(seq)];
        if (date) plannedDates[String(seq)] = date.format('YYYY-MM-DD');
        const stageReviewer = values.stageReviewers?.[String(seq)];
        if (stageReviewer && stageReviewer !== values.reviewerId) {
          reviewerIds[String(seq)] = stageReviewer;
        }
      }
      return orderApi.assign(orderId, {
        designerId: values.designerId,
        pmOwnerId: values.pmOwnerId,
        reviewerId: values.reviewerId,
        reviewerIds: Object.keys(reviewerIds).length > 0 ? reviewerIds : undefined,
        plannedDates: Object.keys(plannedDates).length > 0 ? plannedDates : undefined,
        routingNeedsCustomerConfirm: values.routingNeedsCustomerConfirm ?? false,
      });
    },
    onSuccess: (result) => {
      invalidate();
      setAssignOpen(false);
      message.success('派单成功');
      for (const warning of result.warnings) message.warning(warning);
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const submitAssign = () => {
    assignForm.validateFields().then((values) => assign.mutate(values));
  };

  const submitReason = () => {
    if (!reasonAction) return;
    reasonForm.validateFields().then((values) => {
      const action = reasonAction;
      run.mutate(
        () =>
          action === 'suspend'
            ? orderApi.suspend(orderId, values.reason)
            : orderApi.cancel(orderId, values.reason),
        {
          onSuccess: () => {
            setReasonAction(null);
            reasonForm.resetFields();
            message.success(action === 'suspend' ? '订单已挂起' : '订单已取消，已移入回收站');
          },
        },
      );
    });
  };

  const changeMutation = useMutation({
    mutationFn: (values: ChangeForm) =>
      orderApi.createChange(orderId, {
        type: values.type,
        description: values.description,
        stageSeqs: values.stageSeqs ?? [],
        newPromisedDate: values.newPromisedDate
          ? values.newPromisedDate.format('YYYY-MM-DD')
          : null,
        attachmentFileIds: changeAttachments.map((file) => file.id),
      }),
    onSuccess: (result) => {
      invalidate();
      setChangeOpen(false);
      changeForm.resetFields();
      setChangeAttachments([]);
      message.success('变更已登记');
      for (const warning of result.warnings) {
        message.warning({ content: warning, duration: 6 });
      }
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const openChange = () => {
    changeForm.resetFields();
    setChangeAttachments([]);
    setChangeOpen(true);
  };

  /** 取消登记时，把已经上传但没用上的附件删掉 */
  const cancelChange = () => {
    for (const file of changeAttachments) {
      if (file.changeId === null) void fileApi.remove(file.id).catch(() => undefined);
    }
    setChangeAttachments([]);
    setChangeOpen(false);
  };

  const submitChange = () => {
    changeForm
      .validateFields()
      .then((values) => changeMutation.mutate(values))
      .catch(() => undefined);
  };

  if (detailQuery.isLoading) {
    return <Spin size="large" style={{ display: 'block', margin: '80px auto' }} />;
  }
  if (detailQuery.isError || !detail || !order) {
    return <Alert type="error" showIcon message="无法加载订单" description={errorMessage(detailQuery.error)} />;
  }

  const warning = warningTag(detail.warning, order.promisedDate);
  const canSubmitOrder = has('order:edit') && order.status === 'draft';
  const canAssign =
    has('order:assign') && (order.status === 'pending_assign' || order.status === 'in_progress');
  const canSuspend =
    has('order:suspend') && (order.status === 'in_progress' || order.status === 'pending_accept');
  const canResume = has('order:suspend') && order.status === 'suspended';
  const canCancel =
    has('order:cancel') && order.status !== 'completed' && order.status !== 'cancelled';
  const canRestore = has('order:cancel') && order.status === 'cancelled';

  const activeUsers = (usersQuery.data?.items ?? []).filter((user) => user.status === 'active');
  const userOptions = (roles: string[]) =>
    activeUsers
      .filter((user) => user.roles.some((role) => roles.includes(role)))
      .map((user) => ({ value: user.id, label: user.realName }));
  const designerOptions = activeUsers
    .filter((user) => user.roles.includes('designer'))
    .map((user) => ({
      value: user.id,
      label: user.designerCompany ? `${user.realName}（${user.designerCompany}）` : user.realName,
    }));

  const stageDetails = stagesQuery.data?.items ?? [];
  const selectedStage = stageDetails.find((item) => item.stage.seq === selectedSeq);
  // 显示序号按订单里环节的先后顺序从 1 开始编，不直接用库里的 seq
  const stageNoOf = (seq: number | null) => detail.stages.findIndex((stage) => stage.seq === seq) + 1;
  const selectedStageNo = stageNoOf(selectedSeq);

  const allFiles = filesQuery.data?.items ?? [];
  const changes = changesQuery.data?.items ?? [];
  const isAdmin = user?.roles.includes('admin') ?? false;
  const canChange =
    isAdmin && (order.status === 'in_progress' || order.status === 'pending_accept');
  // 变更还没完成返工时的延期提醒
  const deadline = deadlineText(order.promisedDate);
  const datePart = order.promisedDate
    ? `当前交期 ${order.promisedDate}${deadline ? `（${deadline}）` : ''}`
    : '当前没有填写交期';
  const changeBanner =
    detail.openChangeWithoutNewDate > 0
      ? `此订单有 ${detail.openChangeCount} 项变更未完成返工，其中 ${detail.openChangeWithoutNewDate} 项没有定新交期。${datePart}`
      : `此订单有 ${detail.openChangeCount} 项变更未完成返工。${datePart}`;
  const fileTableProps = {
    showCategory: true,
    canDelete: has('file:delete'),
    currentUserId: user?.id,
    isAdmin,
    onChanged: invalidate,
  };

  return (
    <>
      <div className="page-header">
        <Space wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/orders')}>
            返回
          </Button>
          <h2 className="page-title">
            {order.orderNo} · {order.boardName}
          </h2>
          <Tag color={ORDER_STATUS_COLOR[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Tag>
          {order.priority === 'urgent' && <Tag color="red">加急</Tag>}
          {warning && <Tag color={warning.color}>{warning.text}</Tag>}
        </Space>
        <Space wrap>
          {canSubmitOrder && (
            <Button
              type="primary"
              loading={busy}
              onClick={() =>
                run.mutate(() => orderApi.submit(orderId), {
                  onSuccess: () => message.success('已提交，等待派单'),
                })
              }
            >
              提交
            </Button>
          )}
          {canAssign && (
            <Button
              onClick={() => {
                // 重新派单时，带出各环节单独指定的审核人
                const stageReviewers: Record<string, number> = {};
                for (const stage of detail.stages) {
                  if (stage.reviewerId && stage.reviewerId !== order.reviewerId) {
                    stageReviewers[String(stage.seq)] = stage.reviewerId;
                  }
                }
                assignForm.setFieldsValue({
                  designerId: order.designerId ?? undefined,
                  pmOwnerId: order.pmOwnerId ?? undefined,
                  reviewerId: order.reviewerId ?? undefined,
                  stageReviewers,
                  routingNeedsCustomerConfirm: order.routingNeedsCustomerConfirm,
                });
                setAssignOpen(true);
              }}
            >
              {order.status === 'in_progress' ? '重新派单' : '派单'}
            </Button>
          )}
          {canSuspend && (
            <Button
              onClick={() => {
                reasonForm.resetFields();
                setReasonAction('suspend');
              }}
            >
              挂起
            </Button>
          )}
          {canResume && (
            <Button
              loading={busy}
              onClick={() =>
                run.mutate(() => orderApi.resume(orderId), {
                  onSuccess: () => message.success('订单已恢复'),
                })
              }
            >
              恢复
            </Button>
          )}
          {canCancel && (
            <Button
              danger
              onClick={() => {
                reasonForm.resetFields();
                setReasonAction('cancel');
              }}
            >
              取消订单
            </Button>
          )}
          {canRestore && (
            <Popconfirm
              title="恢复这张订单？"
              description="订单回到取消前的状态，环节记录原样保留"
              okText="恢复"
              cancelText="取消"
              onConfirm={() =>
                run.mutate(() => orderApi.restore(orderId), {
                  onSuccess: () => message.success('订单已恢复'),
                })
              }
            >
              <Button loading={busy}>恢复订单</Button>
            </Popconfirm>
          )}
        </Space>
      </div>

      {order.status === 'suspended' && order.suspendReason && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={`订单已挂起：${order.suspendReason}`}
        />
      )}
      {order.status === 'cancelled' && order.cancelReason && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={`订单已取消：${order.cancelReason}`}
          action={
            has('order:cancel') ? (
              <Button size="small" onClick={() => navigate('/orders/trash')}>
                打开回收站
              </Button>
            ) : undefined
          }
        />
      )}
      {detail.openChangeCount > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={changeBanner} />
      )}

      <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3, lg: 4 }} bordered>
        {/* 审核人和设计师看不到客户信息，设计师也看不到销售 */}
        {detail.customer && (
          <Descriptions.Item label="客户">{detail.customer.name}</Descriptions.Item>
        )}
        {detail.contact && (
          <Descriptions.Item label="联系人">{detail.contact.name}</Descriptions.Item>
        )}
        {detail.salesOwner && (
          <Descriptions.Item label="销售">{detail.salesOwner.realName}</Descriptions.Item>
        )}
        <Descriptions.Item label="负责人">{detail.pmOwner?.realName ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="设计师">
          {detail.designer
            ? `${detail.designer.realName}${detail.designer.designerCompany ? `（${detail.designer.designerCompany}）` : ''}`
            : '—'}
        </Descriptions.Item>
        <Descriptions.Item label="审核人">{detail.reviewer?.realName ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="承诺交期">{order.promisedDate ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="项目名称">{order.projectName}</Descriptions.Item>
        <Descriptions.Item label="层数">{order.layerCount ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="尺寸">{order.boardSize ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="器件数">{order.componentCount ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="网络数">{order.netCount ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="EDA 工具">{order.edaTool ?? '—'}</Descriptions.Item>
        {has('order:view_amount') && (
          <Descriptions.Item label="订单金额">
            {formatMoney(order.orderAmountCents)}
          </Descriptions.Item>
        )}
        {has('order:view_cost') && (
          <Descriptions.Item label="设计成本">
            {formatMoney(order.costAmountCents)}
          </Descriptions.Item>
        )}
        <Descriptions.Item label="布线需客户确认">
          {order.routingNeedsCustomerConfirm ? '是' : '否'}
        </Descriptions.Item>
        {order.designRequirements && (
          <Descriptions.Item label="设计要求" span={4}>
            {order.designRequirements}
          </Descriptions.Item>
        )}
        {order.stackupRequirements && (
          <Descriptions.Item label="叠层与工艺" span={4}>
            {order.stackupRequirements}
          </Descriptions.Item>
        )}
        {order.remark && (
          <Descriptions.Item label="备注" span={4}>
            {order.remark}
          </Descriptions.Item>
        )}
        {(detail.relatedOrder || detail.relatedFrom.length > 0) && (
          <Descriptions.Item label="关联订单">
            <Space wrap>
              {detail.relatedOrder && <RelatedLink order={detail.relatedOrder} prefix="改版自" />}
              {detail.relatedFrom.map((related) => (
                <RelatedLink key={related.id} order={related} prefix="改版" />
              ))}
            </Space>
          </Descriptions.Item>
        )}
      </Descriptions>

      <Tabs
        activeKey={tab}
        onChange={setTab}
        style={{ marginTop: 16 }}
        items={[
          {
            key: 'stages',
            label: '进度与审核',
            children: (
              <>
                <Steps
                  size="small"
                  current={Math.max(0, selectedStageNo - 1)}
                  onChange={(index) => setSelectedSeq(detail.stages[index]?.seq ?? null)}
                  items={detail.stages.map((stage, index) => ({
                    title: `${index + 1}. ${stage.name}`,
                    subTitle: STAGE_STATUS_LABEL[stage.status],
                    status: stepStatus(stage.status),
                    description: stage.plannedDate ?? '未排期',
                  }))}
                />
                {stagesQuery.isLoading && <Spin style={{ display: 'block', margin: '40px auto' }} />}
                {selectedStage && (
                  // key：切换环节时重建面板，输入内容和没提交的截图不带到别的环节
                  <StagePanel
                    key={selectedStage.stage.id}
                    detail={selectedStage}
                    stageNo={selectedStageNo}
                    onChanged={invalidate}
                  />
                )}
              </>
            ),
          },
          {
            key: 'files',
            label: '文件',
            children: filesQuery.isLoading ? (
              <Spin style={{ display: 'block', margin: '40px auto' }} />
            ) : (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <Card
                  size="small"
                  title="订单资料"
                  extra={
                    has('file:upload') && (
                      <FileUploader
                        compact
                        orderId={orderId}
                        category="input"
                        buttonText="上传资料"
                        onUploaded={invalidate}
                      />
                    )
                  }
                >
                  <FileTable
                    {...fileTableProps}
                    files={allFiles.filter((file) => file.stageSeq === null)}
                    emptyText="暂无订单资料"
                  />
                </Card>
                {detail.stages.map((stage, index) => (
                  <Card
                    key={stage.seq}
                    size="small"
                    title={`${index + 1}. ${stage.name}`}
                    extra={
                      has('file:upload') && (
                        <FileUploader
                          compact
                          orderId={orderId}
                          category="deliverable"
                          stageSeq={stage.seq}
                          buttonText="上传交付物"
                          onUploaded={invalidate}
                        />
                      )
                    }
                  >
                    <FileTable
                      {...fileTableProps}
                      files={allFiles.filter((file) => file.stageSeq === stage.seq)}
                      emptyText="暂无文件"
                    />
                  </Card>
                ))}
              </Space>
            ),
          },
          {
            key: 'timeline',
            label: '时间轴',
            children: timelineQuery.isLoading ? (
              <Spin />
            ) : (
              <Timeline
                style={{ marginTop: 24 }}
                items={(timelineQuery.data?.items ?? []).map((item) => ({
                  key: item.id,
                  color: item.toStatus === 'rework' || item.toStatus === 'cancelled' ? 'red' : 'blue',
                  children: (
                    <>
                      <Space wrap>
                        <span>{formatDateTime(item.createdAt)}</span>
                        <Tag>{ACTION_LABEL[item.action] ?? item.action}</Tag>
                        {item.stageSeq && stageNoOf(item.stageSeq) > 0 && (
                          <span>环节 {stageNoOf(item.stageSeq)}</span>
                        )}
                        <span>{item.operatorName ?? '—'}</span>
                      </Space>
                      {item.remark && <div style={{ color: '#666' }}>{item.remark}</div>}
                    </>
                  ),
                }))}
              />
            ),
          },
          {
            key: 'changes',
            label: `变更${detail.openChangeCount > 0 ? `（${detail.openChangeCount}）` : ''}`,
            children: (
              <Space direction="vertical" size={16} style={{ width: '100%' }}>
                {canChange && <Button onClick={openChange}>登记变更</Button>}
                {changes.length === 0 ? (
                  <Empty description="暂无变更" />
                ) : (
                  changes.map((change) => (
                    <Card
                      key={change.id}
                      size="small"
                      title={
                        <Space wrap>
                          <span>变更 #{change.seq}</span>
                          <Tag>{CHANGE_TYPE_LABEL[change.type]}</Tag>
                          <Tag color={change.open ? 'orange' : 'success'}>
                            {change.open ? '返工未完成' : '已完成'}
                          </Tag>
                        </Space>
                      }
                      extra={`${change.createdByName ?? '—'} · ${formatDateTime(change.createdAt)}`}
                    >
                      <div style={{ whiteSpace: 'pre-wrap' }}>{change.description}</div>
                      <div style={{ marginTop: 8 }}>
                        影响环节：
                        {change.stages.length > 0
                          ? change.stages
                              .map(
                                (stage) =>
                                  `${stageNoOf(stage.seq)}. ${stage.name}（${STAGE_STATUS_LABEL[stage.status]}）`,
                              )
                              .join('、')
                          : '不重开环节'}
                      </div>
                      <div>
                        交期：{change.previousPromisedDate ?? '未填'} →{' '}
                        {change.newPromisedDate ?? '未更新'}
                      </div>
                      {change.attachments.length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          <AttachmentList files={change.attachments} />
                        </div>
                      )}
                    </Card>
                  ))
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="派单"
        open={assignOpen}
        onCancel={() => setAssignOpen(false)}
        onOk={submitAssign}
        confirmLoading={assign.isPending}
        okText="确认派单"
        width={760}
      >
        <Form form={assignForm} layout="vertical">
          <Form.Item
            name="designerId"
            label="设计师"
            rules={[{ required: true, message: '请选择设计师' }]}
            extra={
              designerOptions.length === 0
                ? '还没有设计师，请先到"用户"里新建一个设计师角色账号'
                : undefined
            }
          >
            <Select
              showSearch
              optionFilterProp="label"
              loading={usersQuery.isLoading}
              options={designerOptions}
              placeholder="选择设计师"
            />
          </Form.Item>
          <Space size={16}>
            <Form.Item
              name="pmOwnerId"
              label="负责人"
              rules={[{ required: true, message: '请选择负责人' }]}
            >
              <Select style={{ width: 250 }} options={userOptions(['admin'])} />
            </Form.Item>
            <Form.Item
              name="reviewerId"
              label="审核人"
              rules={[{ required: true, message: '请选择审核人' }]}
            >
              <Select style={{ width: 250 }} options={userOptions(['reviewer', 'admin'])} />
            </Form.Item>
          </Space>
          <Form.Item label="各环节计划日期与审核人（日期留空则按模板工期自动排，审核人留空则同默认）">
            <Space wrap size={16}>
              {detail.stages.map((stage, index) => (
                <Space key={stage.seq} direction="vertical" size={4}>
                  <Form.Item
                    name={['plannedDates', String(stage.seq)]}
                    label={`${index + 1}. ${stage.name}`}
                    style={{ marginBottom: 4 }}
                  >
                    <DatePicker />
                  </Form.Item>
                  <Form.Item
                    name={['stageReviewers', String(stage.seq)]}
                    style={{ marginBottom: 8 }}
                  >
                    <Select
                      allowClear
                      placeholder="审核人：同默认"
                      style={{ width: 180 }}
                      options={userOptions(['reviewer', 'admin'])}
                    />
                  </Form.Item>
                </Space>
              ))}
            </Space>
          </Form.Item>
          <Form.Item
            name="routingNeedsCustomerConfirm"
            label="布线完成需要客户确认"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={reasonAction === 'suspend' ? '挂起订单' : '取消订单'}
        open={reasonAction !== null}
        onCancel={() => setReasonAction(null)}
        onOk={submitReason}
        confirmLoading={busy}
        okText={reasonAction === 'suspend' ? '确认挂起' : '确认取消'}
        okButtonProps={{ danger: reasonAction === 'cancel' }}
      >
        <Form form={reasonForm} layout="vertical">
          <Form.Item name="reason" label="原因" rules={[{ required: true, message: '请填写原因' }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="登记变更"
        open={changeOpen}
        onCancel={cancelChange}
        onOk={submitChange}
        confirmLoading={changeMutation.isPending}
        okText="确认登记"
        width={640}
      >
        <Form form={changeForm} layout="vertical">
          <Form.Item
            name="type"
            label="变更类型"
            rules={[{ required: true, message: '请选择变更类型' }]}
          >
            <Select
              placeholder="选择类型"
              options={[
                { value: 'schematic', label: '原理图变更' },
                { value: 'requirement', label: '需求变更' },
                { value: 'other', label: '其他' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="description"
            label="变更说明"
            rules={[{ required: true, message: '请填写变更说明' }]}
            extra="设计师看得到这段说明，不要写客户信息"
          >
            <Input.TextArea rows={4} placeholder="如：原理图升版 B，U3 换成 QFN-48" />
          </Form.Item>
          <Form.Item label="附件（选填）" extra="新的原理图、新的要求文件">
            <FileUploader
              compact
              orderId={orderId}
              category="attachment"
              buttonText="上传附件"
              onUploaded={() => void queryClient.invalidateQueries({ queryKey: ['order-files', orderId] })}
              onUploadedFiles={(files) => setChangeAttachments((list) => [...list, ...files])}
            />
            {changeAttachments.length > 0 && (
              <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                {changeAttachments.map((file) => (
                  <li key={file.id}>{file.originalName}</li>
                ))}
              </ul>
            )}
          </Form.Item>
          <Form.Item
            name="stageSeqs"
            label="需要重开的环节"
            extra="只能选已完成、已跳过、待客户确认的环节。重开后回到整改中，并自动挂一条对设计师可见的意见"
          >
            <Checkbox.Group
              options={detail.stages.map((stage, index) => ({
                value: stage.seq,
                label: `${index + 1}. ${stage.name}（${STAGE_STATUS_LABEL[stage.status]}）`,
                disabled: !REOPENABLE_STATUSES.includes(stage.status),
              }))}
            />
          </Form.Item>
          <Form.Item
            name="newPromisedDate"
            label="新交期（选填）"
            extra="不填表示沿用原交期；填了会写回订单"
          >
            <DatePicker disabledDate={(date) => date.isBefore(dayjs().startOf('day'))} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
