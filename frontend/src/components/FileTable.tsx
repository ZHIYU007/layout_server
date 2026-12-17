import { App, Popconfirm, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { fileApi } from '../api';
import { errorMessage } from '../api/client';
import { FILE_CATEGORY_LABEL, formatDateTime, formatSize, isPreviewable } from '../format';
import type { FileCategory, FileItem } from '../types';

interface Props {
  files: FileItem[];
  /** 显示类别和轮次列，订单文件页用 */
  showCategory?: boolean;
  /** 当前用户是否有删除权限 */
  canDelete?: boolean;
  currentUserId?: number;
  isAdmin?: boolean;
  onChanged?: () => void;
  emptyText?: string;
}

export default function FileTable({
  files,
  showCategory,
  canDelete,
  currentUserId,
  isAdmin,
  onChanged,
  emptyText,
}: Props) {
  const { message } = App.useApp();

  const remove = async (file: FileItem) => {
    try {
      await fileApi.remove(file.id);
      message.success('文件已删除');
      onChanged?.();
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

  // 只有自己上传、还没随提交或审核记录归档的文件可以删
  const canRemove = (file: FileItem) =>
    !!canDelete &&
    file.submissionId === null &&
    file.findingId === null &&
    file.reviewId === null &&
    file.changeId === null &&
    (isAdmin || file.uploadedBy === currentUserId);

  const columns: ColumnsType<FileItem> = [
    {
      title: '文件名',
      dataIndex: 'originalName',
      render: (value: string, row) => (
        <a
          href={fileApi.url(row.id, isPreviewable(row) ? 'preview' : 'download')}
          target="_blank"
          rel="noreferrer"
        >
          {value}
        </a>
      ),
    },
    ...(showCategory
      ? ([
          {
            title: '类别',
            dataIndex: 'category',
            width: 90,
            render: (value: FileCategory) => <Tag>{FILE_CATEGORY_LABEL[value]}</Tag>,
          },
          {
            title: '轮次',
            dataIndex: 'round',
            width: 80,
            render: (value: number | null, row) => {
              // 附件和凭证不属于任何一轮提交
              if (row.category === 'attachment' || row.category === 'evidence') return '—';
              return value === null ? '未提交' : `第 ${value} 轮`;
            },
          },
        ] as ColumnsType<FileItem>)
      : []),
    {
      title: '版本',
      dataIndex: 'version',
      width: 100,
      render: (value: number, row) => (
        <Space size={4}>
          <span>v{value}</span>
          {!row.isLatest && <Tag>旧版本</Tag>}
        </Space>
      ),
    },
    {
      title: '大小',
      dataIndex: 'fileSize',
      width: 90,
      render: (value: number) => formatSize(value),
    },
    { title: '上传人', dataIndex: 'uploadedByName', width: 90, render: (value) => value ?? '—' },
    {
      title: '上传时间',
      dataIndex: 'uploadedAt',
      width: 150,
      render: (value: string) => formatDateTime(value),
    },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      render: (_value, row) => (
        <Space>
          {isPreviewable(row) && (
            <a href={fileApi.url(row.id, 'preview')} target="_blank" rel="noreferrer">
              预览
            </a>
          )}
          <a href={fileApi.url(row.id, 'download')}>下载</a>
          {canRemove(row) && (
            <Popconfirm
              title="删除这个文件？"
              description="删除后进入回收站，管理员可以恢复"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => void remove(row)}
            >
              <a className="clickable" style={{ color: '#ff4d4f' }}>
                删除
              </a>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <Table<FileItem>
      rowKey="id"
      size="small"
      columns={columns}
      dataSource={files}
      pagination={false}
      locale={{ emptyText: emptyText ?? '暂无文件' }}
    />
  );
}
