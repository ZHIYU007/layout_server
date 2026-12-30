import { DeleteOutlined, UndoOutlined } from '@ant-design/icons';
import { App, Button, Input, Popconfirm, Result, Space, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { orderApi, type TrashListQuery } from '../api';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth';
import { formatDateTime, TABLE_LOCALE } from '../format';
import type { TrashItem } from '../types';

/** 回收站：已取消的订单。可以恢复回取消前的状态，也可以彻底删除 */
export default function TrashPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { has } = useAuth();
  const { message } = App.useApp();

  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const canView = has('order:cancel');
  const query: TrashListQuery = { keyword: keyword || undefined, page, pageSize };
  const { data, isLoading } = useQuery({
    queryKey: ['orders-trash', query],
    queryFn: () => orderApi.trash(query),
    enabled: canView,
  });

  const refresh = (id: number) => {
    void queryClient.invalidateQueries({ queryKey: ['orders-trash'] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    void queryClient.invalidateQueries({ queryKey: ['order', id] });
  };

  const restore = useMutation({
    mutationFn: (id: number) => orderApi.restore(id),
    onSuccess: (_result, id) => {
      refresh(id);
      message.success('订单已恢复');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const purge = useMutation({
    mutationFn: (id: number) => orderApi.purge(id),
    onSuccess: (_result, id) => {
      refresh(id);
      message.success('订单已彻底删除');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  if (!canView) {
    return <Result status="403" title="没有权限" subTitle="只有能取消订单的用户可以查看回收站" />;
  }

  const canPurge = has('order:purge');

  const columns: ColumnsType<TrashItem> = [
    {
      title: '订单号',
      dataIndex: 'orderNo',
      width: 170,
      fixed: 'left',
      render: (value: string, row) => (
        <a className="clickable" onClick={() => navigate(`/orders/${row.id}`)}>
          {value}
        </a>
      ),
    },
    {
      title: '项目 / 板卡',
      key: 'board',
      width: 190,
      ellipsis: true,
      render: (_value, row) => `${row.projectName} / ${row.boardName}`,
    },
    { title: '客户', dataIndex: 'customerName', width: 130, ellipsis: true },
    {
      title: '取消原因',
      dataIndex: 'cancelReason',
      width: 230,
      ellipsis: true,
      render: (value: string | null) => value ?? '—',
    },
    { title: '取消人', dataIndex: 'cancelledByName', width: 90, render: (value) => value ?? '—' },
    {
      title: '取消时间',
      dataIndex: 'cancelledAt',
      width: 150,
      render: (value: string) => formatDateTime(value),
    },
    {
      title: '操作',
      key: 'actions',
      width: canPurge ? 180 : 100,
      fixed: 'right',
      render: (_value, row) => (
        <Space size={4}>
          <Popconfirm
            title="恢复这张订单？"
            description="订单回到取消前的状态，环节记录原样保留"
            okText="恢复"
            cancelText="取消"
            onConfirm={() => restore.mutate(row.id)}
          >
            <Button
              type="link"
              size="small"
              icon={<UndoOutlined />}
              loading={restore.isPending && restore.variables === row.id}
            >
              恢复
            </Button>
          </Popconfirm>
          {canPurge && (
            <Popconfirm
              title="彻底删除这张订单？"
              description="订单、环节记录和文件都会删除，无法找回"
              okText="彻底删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => purge.mutate(row.id)}
            >
              <Button
                type="link"
                size="small"
                danger
                icon={<DeleteOutlined />}
                loading={purge.isPending && purge.variables === row.id}
              >
                彻底删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">回收站</h2>
      </div>
      <p style={{ color: '#666', marginTop: 0 }}>
        已取消的订单在这里，不在订单列表里。可以恢复回取消前的状态，也可以彻底删除。
      </p>

      <div className="filter-bar">
        <Input.Search
          allowClear
          placeholder="订单号 / 项目 / 板卡 / 客户"
          style={{ width: 260 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={(value) => {
            setKeyword(value);
            setPage(1);
          }}
        />
      </div>

      <Table<TrashItem>
        rowKey="id"
        loading={isLoading}
        columns={columns}
        dataSource={data?.items ?? []}
        locale={TABLE_LOCALE}
        scroll={{ x: 1140 }}
        pagination={{
          current: page,
          pageSize,
          total: data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
      />
    </>
  );
}
