import {
  App,
  Button,
  Card,
  Checkbox,
  Collapse,
  Descriptions,
  Form,
  Image,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { fileApi, orderApi } from '../../api';
import { errorMessage } from '../../api/client';
import { useAuth } from '../../auth';
import CommentInput from '../../components/CommentInput';
import FileTable from '../../components/FileTable';
import FileUploader from '../../components/FileUploader';
import {
  CHANNEL_LABEL,
  FINDING_STATUS_COLOR,
  FINDING_STATUS_LABEL,
  formatDateTime,
  isImageFile,
  REASON_LABEL,
  SEVERITY_COLOR,
  SEVERITY_LABEL,
  STAGE_STATUS_COLOR,
  STAGE_STATUS_LABEL,
  VISIBILITY_LABEL,
} from '../../format';
import type {
  FileItem,
  Finding,
  FindingStatus,
  FindingVisibility,
  Severity,
  StageDetail,
} from '../../types';

interface Props {
  detail: StageDetail;
  /** 环节的显示序号（从 1 开始连续编号），只用于标题 */
  stageNo: number;
  onChanged: () => void;
}

interface RejectForm {
  reasonCategory: string;
  designerNote: string;
  comment?: string;
}

interface ConfirmForm {
  decision: 'confirmed' | 'rejected';
  customerName: string;
  channel: string;
  comment?: string;
}

interface FindingForm {
  severity: Severity;
  content: string;
  visibility: FindingVisibility;
}

/** 退回时的一条意见，内容和截图都先放在本地，提交时一起送出 */
interface FindingDraft {
  severity: Severity;
  visibility: FindingVisibility;
  content: string;
  attachments: FileItem[];
}

const CONFIRM_MODE_LABEL: Record<string, string> = {
  required: '必须',
  optional: '按订单设置',
  on_issue: '有缺项时',
  none: '不需要',
};

const optionList = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** 意见的可见范围只提供这两档：对设计师可见、仅内部 */
const VISIBILITY_OPTIONS: Record<string, string> = {
  designer: VISIBILITY_LABEL.designer,
  internal: VISIBILITY_LABEL.internal,
};

const newDraft = (visibility: FindingVisibility): FindingDraft => ({
  severity: 'major',
  visibility,
  content: '',
  attachments: [],
});

const isUnbound = (file: FileItem) =>
  file.submissionId === null &&
  file.findingId === null &&
  file.reviewId === null &&
  file.changeId === null;

/** 取消编辑时，把已经上传但没用上的附件删掉 */
async function discard(files: FileItem[]) {
  for (const file of files) {
    if (isUnbound(file)) await fileApi.remove(file.id).catch(() => undefined);
  }
}

/** 截图附件：图片显示缩略图，其他类型给下载链接 */
export function AttachmentList({ files }: { files: FileItem[] }) {
  return (
    <Image.PreviewGroup>
      <Space wrap size={4}>
        {files.map((file) =>
          isImageFile(file) ? (
            <Image
              key={file.id}
              src={fileApi.url(file.id, 'preview')}
              alt={file.originalName}
              width={48}
              height={48}
              style={{ objectFit: 'cover' }}
            />
          ) : (
            <a key={file.id} href={fileApi.url(file.id, 'download')}>
              {file.originalName}
            </a>
          ),
        )}
      </Space>
    </Image.PreviewGroup>
  );
}

export default function StagePanel({ detail, stageNo, onChanged }: Props) {
  const { message } = App.useApp();
  const { user, has } = useAuth();
  const { stage, permissions, submissions, reviews, findings } = detail;
  const files = detail.files ?? [];
  const orderId = detail.order.id;
  const isAdmin = user?.roles.includes('admin') ?? false;
  const canUpload = has('file:upload');
  const canDelete = has('file:delete');

  const [submitNote, setSubmitNote] = useState('');
  const [hasOpenIssues, setHasOpenIssues] = useState(false);
  const [issueNote, setIssueNote] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewAttachments, setReviewAttachments] = useState<FileItem[]>([]);
  const [skipOpen, setSkipOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectFindings, setRejectFindings] = useState<FindingDraft[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [evidence, setEvidence] = useState<FileItem[]>([]);
  const [findingOpen, setFindingOpen] = useState(false);
  const [findingAttachments, setFindingAttachments] = useState<FileItem[]>([]);
  const [resolveTarget, setResolveTarget] = useState<Finding | null>(null);

  // 离开这个环节时，把审核说明里上传了但没用上的截图删掉
  const reviewAttachmentsRef = useRef(reviewAttachments);
  reviewAttachmentsRef.current = reviewAttachments;
  useEffect(
    () => () => {
      void discard(reviewAttachmentsRef.current);
    },
    [],
  );

  const [skipForm] = Form.useForm<{ reason: string }>();
  const [rejectForm] = Form.useForm<RejectForm>();
  const [confirmForm] = Form.useForm<ConfirmForm>();
  const [findingForm] = Form.useForm<FindingForm>();
  const [resolveForm] = Form.useForm<{ resolutionNote: string }>();
  const channel = Form.useWatch('channel', confirmForm);

  const run = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onSuccess: () => onChanged(),
    onError: (error) => message.error(errorMessage(error)),
  });
  const busy = run.isPending;

  // 还没随提交归档的文件；其中至少要有一份交付物才能提交
  const pendingFiles = files.filter(
    (file) =>
      file.submissionId === null &&
      (file.category === 'deliverable' || file.category === 'input' || file.category === 'other'),
  );
  const hasDeliverable = pendingFiles.some((file) => file.category === 'deliverable');

  const start = () =>
    run.mutate(() => orderApi.startStage(orderId, stage.seq), {
      onSuccess: () => message.success('已开始'),
    });

  const submit = () =>
    run.mutate(
      () =>
        orderApi.submitStage(orderId, stage.seq, {
          submitNote: submitNote || null,
          hasOpenIssues: stage.customerConfirmMode === 'on_issue' ? hasOpenIssues : undefined,
          issueNote: hasOpenIssues && issueNote ? issueNote : null,
        }),
      {
        onSuccess: () => {
          setSubmitNote('');
          setHasOpenIssues(false);
          setIssueNote('');
          message.success('已提交，等待审核');
        },
      },
    );

  const approve = () =>
    run.mutate(
      () =>
        orderApi.reviewStage(orderId, stage.seq, {
          decision: 'approved',
          comment: reviewComment || null,
          attachmentFileIds: reviewAttachments.map((file) => file.id),
        }),
      {
        onSuccess: () => {
          setReviewComment('');
          setReviewAttachments([]);
          message.success('审核通过');
        },
      },
    );

  const submitSkip = () => {
    skipForm
      .validateFields()
      .then((values) => {
        run.mutate(() => orderApi.skipStage(orderId, stage.seq, values.reason), {
          onSuccess: () => {
            setSkipOpen(false);
            skipForm.resetFields();
            message.success('已跳过');
          },
        });
      })
      .catch(() => undefined);
  };

  const openReject = () => {
    rejectForm.resetFields();
    // 退回是退回给设计师，意见默认对他可见
    setRejectFindings([newDraft('designer')]);
    setRejectOpen(true);
  };

  const cancelReject = () => {
    void discard(rejectFindings.flatMap((finding) => finding.attachments));
    setRejectFindings([]);
    setRejectOpen(false);
  };

  const updateDraft = (index: number, patch: Partial<FindingDraft>) => {
    setRejectFindings((list) =>
      list.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  };

  const submitReject = () => {
    rejectForm
      .validateFields()
      .then((values) => {
        if (rejectFindings.length === 0 || rejectFindings.some((item) => !item.content.trim())) {
          message.error('每条意见都要填写内容');
          return;
        }
        run.mutate(
          () =>
            orderApi.reviewStage(orderId, stage.seq, {
              decision: 'rejected',
              reasonCategory: values.reasonCategory,
              comment: values.comment || null,
              designerNote: values.designerNote,
              findings: rejectFindings.map((item) => ({
                severity: item.severity,
                content: item.content.trim(),
                visibility: item.visibility,
                attachmentFileIds: item.attachments.map((file) => file.id),
              })),
              attachmentFileIds: reviewAttachments.map((file) => file.id),
            }),
          {
            onSuccess: () => {
              setRejectOpen(false);
              rejectForm.resetFields();
              setRejectFindings([]);
              setReviewComment('');
              setReviewAttachments([]);
              message.success('已退回');
            },
          },
        );
      })
      .catch(() => undefined);
  };

  const openConfirm = () => {
    confirmForm.resetFields();
    confirmForm.setFieldsValue({ decision: 'confirmed', channel: 'email' });
    setEvidence([]);
    setConfirmOpen(true);
  };

  const cancelConfirm = () => {
    void discard(evidence);
    setEvidence([]);
    setConfirmOpen(false);
  };

  const submitConfirm = () => {
    confirmForm
      .validateFields()
      .then((values) => {
        if (values.decision === 'rejected' && !values.comment) {
          message.error('客户退回时必须填写原因');
          return;
        }
        const needsEvidence = values.channel === 'email' || values.channel === 'wechat';
        if (needsEvidence && evidence.length === 0) {
          message.error('邮件或微信确认需要上传确认凭证');
          return;
        }
        run.mutate(
          () =>
            orderApi.confirmStage(orderId, stage.seq, {
              ...values,
              comment: values.comment || null,
              evidenceFileId: evidence[0]?.id ?? null,
            }),
          {
            onSuccess: () => {
              setConfirmOpen(false);
              confirmForm.resetFields();
              setEvidence([]);
              message.success('已记录客户确认结果');
            },
          },
        );
      })
      .catch(() => undefined);
  };

  const openFinding = () => {
    findingForm.resetFields();
    // 审核人提的意见默认给设计师看；管理员自己记的默认仅内部
    findingForm.setFieldsValue({
      severity: 'minor',
      visibility: isAdmin ? 'internal' : 'designer',
    });
    setFindingAttachments([]);
    setFindingOpen(true);
  };

  const cancelFinding = () => {
    void discard(findingAttachments);
    setFindingAttachments([]);
    setFindingOpen(false);
  };

  const submitFinding = () => {
    findingForm
      .validateFields()
      .then((values) => {
        run.mutate(
          () =>
            orderApi.createFinding(stage.id, {
              ...values,
              attachmentFileIds: findingAttachments.map((file) => file.id),
            }),
          {
            onSuccess: () => {
              setFindingOpen(false);
              findingForm.resetFields();
              setFindingAttachments([]);
              message.success('意见已添加');
            },
          },
        );
      })
      .catch(() => undefined);
  };

  const submitResolve = () => {
    if (!resolveTarget) return;
    resolveForm
      .validateFields()
      .then((values) => {
        run.mutate(() => orderApi.resolveFinding(resolveTarget.id, values.resolutionNote), {
          onSuccess: () => {
            setResolveTarget(null);
            resolveForm.resetFields();
            message.success('整改说明已保存');
          },
        });
      })
      .catch(() => undefined);
  };

  const findingColumns: ColumnsType<Finding> = [
    {
      title: '严重程度',
      dataIndex: 'severity',
      width: 90,
      render: (value: Severity) => <Tag color={SEVERITY_COLOR[value]}>{SEVERITY_LABEL[value]}</Tag>,
    },
    { title: '意见', dataIndex: 'content' },
    {
      title: '可见范围',
      dataIndex: 'visibility',
      width: 110,
      render: (value: string) => <Tag>{VISIBILITY_LABEL[value] ?? value}</Tag>,
    },
    {
      title: '截图',
      key: 'attachments',
      width: 130,
      render: (_value, row) => {
        const attachments = files.filter((file) => file.findingId === row.id);
        if (attachments.length === 0) return '—';
        return <AttachmentList files={attachments} />;
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (value: FindingStatus) => (
        <Tag color={FINDING_STATUS_COLOR[value]}>{FINDING_STATUS_LABEL[value]}</Tag>
      ),
    },
    { title: '整改说明', dataIndex: 'resolutionNote', render: (value) => value ?? '—' },
    { title: '提出人', dataIndex: 'createdByName', width: 90, render: (value) => value ?? '—' },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      render: (_value, row) => (
        <Space>
          {permissions.canResolveFinding && row.status === 'open' && (
            <a
              className="clickable"
              onClick={() => {
                resolveForm.resetFields();
                setResolveTarget(row);
              }}
            >
              填写整改
            </a>
          )}
          {permissions.canCloseFinding && row.status !== 'closed' && (
            <a
              className="clickable"
              onClick={() =>
                run.mutate(() => orderApi.closeFinding(row.id), {
                  onSuccess: () => message.success('意见已关闭'),
                })
              }
            >
              关闭
            </a>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Card
      size="small"
      style={{ marginTop: 16 }}
      title={
        <Space>
          <span>
            {stageNo}. {stage.name}
          </span>
          <Tag color={STAGE_STATUS_COLOR[stage.status]}>{STAGE_STATUS_LABEL[stage.status]}</Tag>
          {stage.round > 0 && <Tag>第 {stage.round} 轮</Tag>}
        </Space>
      }
      extra={
        <Space>
          {permissions.canStart && (
            <Button type="primary" size="small" loading={busy} onClick={start}>
              开始
            </Button>
          )}
          {permissions.canSkip && (
            <Button
              size="small"
              onClick={() => {
                skipForm.resetFields();
                setSkipOpen(true);
              }}
            >
              跳过
            </Button>
          )}
          {permissions.canReview && (
            <>
              <Button type="primary" size="small" loading={busy} onClick={approve}>
                通过
              </Button>
              <Button danger size="small" onClick={openReject}>
                退回
              </Button>
            </>
          )}
          {permissions.canConfirm && (
            <Button type="primary" size="small" onClick={openConfirm}>
              代录客户确认
            </Button>
          )}
          {permissions.canCreateFinding && (
            <Button size="small" onClick={openFinding}>
              添加意见
            </Button>
          )}
        </Space>
      }
    >
      <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} bordered>
        <Descriptions.Item label="计划日期">{stage.plannedDate ?? '未排期'}</Descriptions.Item>
        <Descriptions.Item label="客户确认">
          {CONFIRM_MODE_LABEL[stage.customerConfirmMode] ?? stage.customerConfirmMode}
        </Descriptions.Item>
        <Descriptions.Item label="开始时间">{formatDateTime(stage.startedAt)}</Descriptions.Item>
        <Descriptions.Item label="最近提交">
          {formatDateTime(stage.lastSubmittedAt)}
        </Descriptions.Item>
        <Descriptions.Item label="内部审核">
          {formatDateTime(stage.internalReviewedAt)}
        </Descriptions.Item>
        <Descriptions.Item label="客户确认">
          {formatDateTime(stage.customerConfirmedAt)}
        </Descriptions.Item>
        {stage.skipReason && (
          <Descriptions.Item label="跳过原因" span={3}>
            {stage.skipReason}
          </Descriptions.Item>
        )}
        {stage.issueNote && (
          <Descriptions.Item label="缺项说明" span={3}>
            {stage.issueNote}
          </Descriptions.Item>
        )}
      </Descriptions>

      <Collapse
        size="small"
        style={{ marginTop: 12 }}
        items={[
          {
            key: 'deliverables',
            label: `必交交付物（${stage.deliverables.length}）`,
            children: (
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {stage.deliverables.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ),
          },
          {
            key: 'checklist',
            label: `审核检查项（${stage.checklist.length}）`,
            children: (
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {stage.checklist.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ),
          },
        ]}
      />

      {permissions.canSubmit && (
        <Card
          size="small"
          style={{ marginTop: 12 }}
          title={stage.status === 'rework' ? '重新提交' : '提交审核'}
        >
          {canUpload && (
            <>
              <FileUploader
                orderId={orderId}
                category="deliverable"
                stageSeq={stage.seq}
                onUploaded={onChanged}
                hint={`本环节交付物：${stage.deliverables.join('、')}。同名文件再次上传会成为新版本`}
              />
              <div style={{ marginTop: 8 }}>
                <FileUploader
                  compact
                  orderId={orderId}
                  category="input"
                  stageSeq={stage.seq}
                  buttonText="上传输入资料"
                  onUploaded={onChanged}
                />
              </div>
            </>
          )}
          <div style={{ marginTop: 8 }}>
            <FileTable
              files={pendingFiles}
              canDelete={canDelete}
              currentUserId={user?.id}
              isAdmin={isAdmin}
              onChanged={onChanged}
              emptyText="还没有上传文件"
            />
          </div>
          <Input.TextArea
            rows={2}
            style={{ marginTop: 8 }}
            placeholder="提交说明（选填）"
            value={submitNote}
            onChange={(event) => setSubmitNote(event.target.value)}
          />
          {stage.customerConfirmMode === 'on_issue' && (
            <div style={{ marginTop: 8 }}>
              <Checkbox
                checked={hasOpenIssues}
                onChange={(event) => setHasOpenIssues(event.target.checked)}
              >
                存在缺项，需要客户确认
              </Checkbox>
              {hasOpenIssues && (
                <Input
                  style={{ marginTop: 8 }}
                  placeholder="缺哪些资料"
                  value={issueNote}
                  onChange={(event) => setIssueNote(event.target.value)}
                />
              )}
            </div>
          )}
          <Space style={{ marginTop: 8 }}>
            <Button
              type="primary"
              loading={busy}
              disabled={!hasDeliverable}
              onClick={submit}
            >
              {stage.status === 'rework' ? '重新提交' : '提交审核'}
            </Button>
            {!hasDeliverable && <span style={{ color: '#999' }}>请先上传本环节的交付物</span>}
          </Space>
        </Card>
      )}

      {permissions.canReview && (
        <Card size="small" style={{ marginTop: 12 }} title="内部审核">
          <CommentInput
            orderId={orderId}
            stageSeq={stage.seq}
            value={reviewComment}
            onChange={setReviewComment}
            files={reviewAttachments}
            onFilesChange={setReviewAttachments}
            placeholder="审核说明（选填）。可直接粘贴截图；需要指出问题时点「退回」"
            rows={2}
          />
        </Card>
      )}

      <h4>提交记录</h4>
      {submissions.length === 0 ? (
        <p style={{ color: '#999' }}>暂无提交</p>
      ) : (
        submissions.map((submission) => {
          const attached = files.filter((file) => file.submissionId === submission.id);
          return (
            <div key={submission.id} style={{ marginBottom: 8 }}>
              <Space>
                <Tag>第 {submission.round} 轮</Tag>
                <span>{submission.submittedByName ?? '—'}</span>
                <span style={{ color: '#999' }}>{formatDateTime(submission.submittedAt)}</span>
              </Space>
              {submission.submitNote && <div style={{ marginTop: 4 }}>{submission.submitNote}</div>}
              {attached.length > 0 && (
                <div style={{ marginTop: 4 }}>
                  <span style={{ color: '#999' }}>文件：</span>
                  <Space wrap size={8}>
                    {attached.map((file) => (
                      <a
                        key={file.id}
                        href={fileApi.url(file.id, 'download')}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {file.originalName}
                        {file.version > 1 ? `（v${file.version}）` : ''}
                      </a>
                    ))}
                  </Space>
                </div>
              )}
            </div>
          );
        })
      )}

      <h4>审核与确认记录</h4>
      {reviews.length === 0 ? (
        <p style={{ color: '#999' }}>暂无记录</p>
      ) : (
        reviews.map((review) => {
          const evidenceFile = review.evidenceFileId
            ? files.find((file) => file.id === review.evidenceFileId)
            : undefined;
          // 审核说明的截图：绑在审核记录上，不属于任何一条意见，也不是确认凭证
          const attachments = files.filter(
            (file) =>
              file.reviewId === review.id &&
              file.findingId === null &&
              file.id !== review.evidenceFileId,
          );
          return (
            <div key={review.id} style={{ marginBottom: 8 }}>
              <Space wrap>
                <Tag color={review.reviewType === 'internal' ? 'blue' : 'green'}>
                  {review.reviewType === 'internal' ? '内部审核' : '客户确认'}
                </Tag>
                <Tag color={review.decision === 'approved' ? 'success' : 'error'}>
                  {review.decision === 'approved' ? '通过' : '退回'}
                </Tag>
                <span>{review.reviewerName}</span>
                {review.channel && (
                  <span>渠道：{CHANNEL_LABEL[review.channel] ?? review.channel}</span>
                )}
                {review.reasonCategory && (
                  <span>原因：{REASON_LABEL[review.reasonCategory] ?? review.reasonCategory}</span>
                )}
                <span style={{ color: '#999' }}>{formatDateTime(review.reviewedAt)}</span>
                {evidenceFile && (
                  <a
                    href={fileApi.url(evidenceFile.id, 'preview')}
                    target="_blank"
                    rel="noreferrer"
                  >
                    查看凭证
                  </a>
                )}
              </Space>
              {review.designerNote && (
                <div style={{ marginTop: 4 }}>
                  <span style={{ color: '#999' }}>给设计师的说明：</span>
                  {review.designerNote}
                </div>
              )}
              {review.comment && <div style={{ marginTop: 4 }}>{review.comment}</div>}
              {attachments.length > 0 && (
                <div style={{ marginTop: 4 }}>
                  <span style={{ color: '#999' }}>截图：</span>
                  <AttachmentList files={attachments} />
                </div>
              )}
            </div>
          );
        })
      )}

      <h4>审核意见</h4>
      <Table<Finding>
        rowKey="id"
        size="small"
        columns={findingColumns}
        dataSource={findings}
        pagination={false}
        locale={{ emptyText: '暂无审核意见' }}
      />

      <Modal
        title={`跳过环节 ${stageNo}`}
        open={skipOpen}
        onCancel={() => setSkipOpen(false)}
        onOk={submitSkip}
        confirmLoading={busy}
        okText="确认跳过"
      >
        <Form form={skipForm} layout="vertical">
          <Form.Item
            name="reason"
            label="跳过原因"
            rules={[{ required: true, message: '请填写跳过原因' }]}
          >
            <Input.TextArea rows={3} placeholder="如：客户已提供定稿原理图" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`退回环节 ${stageNo}`}
        open={rejectOpen}
        onCancel={cancelReject}
        onOk={submitReject}
        confirmLoading={busy}
        okText="退回"
        okButtonProps={{ danger: true }}
        width={680}
      >
        <Form form={rejectForm} name="reject" layout="vertical">
          <Form.Item
            name="reasonCategory"
            label="退回原因"
            rules={[{ required: true, message: '请选择退回原因' }]}
          >
            <Select options={optionList(REASON_LABEL)} placeholder="选择原因" />
          </Form.Item>
          <Form.Item
            name="designerNote"
            label="给设计师的说明"
            rules={[{ required: true, message: '请填写给设计师的说明' }]}
            extra="设计师只看得到这一句和下面的意见，看不到补充说明"
          >
            <Input.TextArea rows={2} placeholder="如：电源模块离接口太远，请移到板边" />
          </Form.Item>
          <div style={{ marginBottom: 8, fontWeight: 500 }}>审核意见</div>
          {rejectFindings.map((draft, index) => (
            <div
              key={index}
              style={{
                border: '1px solid #f0f0f0',
                borderRadius: 4,
                padding: 8,
                marginBottom: 8,
              }}
            >
              <Space align="start" style={{ display: 'flex' }}>
                <Select
                  style={{ width: 90 }}
                  value={draft.severity}
                  options={optionList(SEVERITY_LABEL)}
                  onChange={(value) => updateDraft(index, { severity: value })}
                />
                <Select
                  style={{ width: 130 }}
                  value={draft.visibility}
                  options={optionList(VISIBILITY_OPTIONS)}
                  onChange={(value) => updateDraft(index, { visibility: value })}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <CommentInput
                    orderId={orderId}
                    stageSeq={stage.seq}
                    value={draft.content}
                    onChange={(value) => updateDraft(index, { content: value })}
                    files={draft.attachments}
                    onFilesChange={(attachments) => updateDraft(index, { attachments })}
                    placeholder="意见内容"
                    rows={2}
                  />
                </div>
                {rejectFindings.length > 1 && (
                  <Button
                    type="text"
                    danger
                    onClick={() => {
                      void discard(draft.attachments);
                      setRejectFindings((list) => list.filter((_item, i) => i !== index));
                    }}
                  >
                    删除
                  </Button>
                )}
              </Space>
            </div>
          ))}
          <Button
            type="dashed"
            block
            onClick={() => setRejectFindings((list) => [...list, newDraft('designer')])}
          >
            添加一条意见
          </Button>
          <Form.Item name="comment" label="补充说明" style={{ marginTop: 12 }}>
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`代录客户确认 · 环节 ${stageNo}`}
        open={confirmOpen}
        onCancel={cancelConfirm}
        onOk={submitConfirm}
        confirmLoading={busy}
        okText="保存"
        width={560}
      >
        <Form form={confirmForm} name="confirm" layout="vertical">
          <Form.Item name="decision" label="客户结论" rules={[{ required: true }]}>
            <Radio.Group>
              <Radio value="confirmed">确认</Radio>
              <Radio value="rejected">退回</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item
            name="customerName"
            label="客户确认人"
            rules={[{ required: true, message: '请填写客户确认人姓名' }]}
          >
            <Input placeholder="如：张工" />
          </Form.Item>
          <Form.Item name="channel" label="确认渠道" rules={[{ required: true }]}>
            <Select options={optionList(CHANNEL_LABEL)} />
          </Form.Item>
          <Form.Item
            name="comment"
            label={
              channel === 'email' || channel === 'wechat'
                ? '说明（客户退回时必填；请粘贴确认截图作为凭证）'
                : '说明（客户退回时必填）'
            }
          >
            <CommentInput
              orderId={orderId}
              stageSeq={stage.seq}
              category="evidence"
              files={evidence}
              onFilesChange={setEvidence}
              maxFiles={1}
              rows={3}
            />
          </Form.Item>
          {(channel === 'email' || channel === 'wechat') && evidence.length === 0 && (
            <div style={{ color: '#cf1322', marginTop: -12 }}>邮件或微信确认需要上传确认凭证</div>
          )}
        </Form>
      </Modal>

      <Modal
        title="添加审核意见"
        open={findingOpen}
        onCancel={cancelFinding}
        onOk={submitFinding}
        confirmLoading={busy}
        okText="添加"
        width={560}
      >
        <Form form={findingForm} name="finding" layout="vertical">
          <Form.Item name="severity" label="严重程度" rules={[{ required: true }]}>
            <Select options={optionList(SEVERITY_LABEL)} />
          </Form.Item>
          <Form.Item name="visibility" label="可见范围" rules={[{ required: true }]}>
            <Select options={optionList(VISIBILITY_OPTIONS)} />
          </Form.Item>
          <Form.Item
            name="content"
            label="意见内容"
            rules={[{ required: true, message: '请填写意见内容' }]}
          >
            <CommentInput
              orderId={orderId}
              stageSeq={stage.seq}
              files={findingAttachments}
              onFilesChange={setFindingAttachments}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="填写整改说明"
        open={resolveTarget !== null}
        onCancel={() => setResolveTarget(null)}
        onOk={submitResolve}
        confirmLoading={busy}
        okText="保存"
      >
        {resolveTarget && (
          <p style={{ background: '#fafafa', padding: 8, borderRadius: 4 }}>
            {resolveTarget.content}
          </p>
        )}
        <Form form={resolveForm} layout="vertical">
          <Form.Item
            name="resolutionNote"
            label="整改说明"
            rules={[{ required: true, message: '请填写整改说明' }]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
