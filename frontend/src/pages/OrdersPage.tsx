import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Input, Select, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { orderApi, type OrderListQuery } from '../api';
import { useAuth } from '../auth';
import {
  ORDER_STATUS_COLOR,
  ORDER_STATUS_LABEL,
  STAGE_STATUS_COLOR,
  STAGE_STATUS_LABEL,
  TABLE_LOCALE,
  warningTag,
} from '../format';
import type { OrderListItem, OrderStatus, StageStatus } from '../types';

interface Filters {
  keyword: string;
  status?: OrderStatus;
  stage?: number;
  overdue: boolean;
  mine: boolean;
  changed: boolean;
  page: number;
  pageSize: number;
}

const INITIAL_FILTERS: Filters = {
  keyword: '',
  overdue: false,
  mine: false,
  changed: false,
  page: 1,
  pageSize: 20,
};

// 筛选按库里的环节序号（seq）提交，界面上显示的序号从 1 开始
const STAGE_OPTIONS = [
  { value: 2, label: '1. Layout 前数据确认' },
  { value: 3, label: '2. 布局完成确认' },
  { value: 4, label: '3. 布线完成确认' },
  { value: 5, label: '4. 最终交付审核' },
];

export default function OrdersPage() {
  const navigate = useNavigate();
  const { has, scope } = useAuth();
  const [filters, setFilters] = useState<Filters>(INITIAL_FILTERS);

  const query: OrderListQuery = {
    keyword: filters.keyword || undefined,
    status: filters.status,
    stage: filters.stage,
    overdue: filters.overdue ? 'true' : undefined,
    mine: filters.mine ? 'true' : undefined,
    changed: filters.changed ? 'true' : undefined,
    page: filters.page,
    pageSize: filters.pageSize,
  };
  const { data, isLoading } = useQuery({
    queryKey: ['orders', query],
    queryFn: () => orderApi.list(query),
  });

  const update = (patch: Partial<Filters>) =>
    setFilters((current) => ({ ...current, page: 1, ...patch }));

  // 能进回收站的人，列表里不显示已取消的订单，状态筛选里也不提供这一项
  const canTrash = has('order:cancel');

  const columns: ColumnsType<OrderListItem> = [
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
    // 审核人和设计师看不到客户
    ...(has('customer:view')
      ? ([
          { title: '客户', dataIndex: 'customerName', width: 150, ellipsis: true },
        ] as ColumnsType<OrderListItem>)
      : []),
    {
      title: '项目 / 板卡',
      key: 'board',
      width: 200,
      ellipsis: true,
      render: (_value, row) => `${row.projectName} / ${row.boardName}`,
    },
    {
      title: '当前环节',
      key: 'stage',
      width: 210,
      render: (_value, row) =>
        row.stageName && row.stageStatus ? (
          <Space size={4}>
            <span>
              {row.currentStageNo}. {row.stageName}
            </span>
            <Tag color={STAGE_STATUS_COLOR[row.stageStatus as StageStatus]}>
              {STAGE_STATUS_LABEL[row.stageStatus as StageStatus]}
            </Tag>
          </Space>
        ) : (
          <span style={{ color: '#999' }}>—</span>
        ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: OrderStatus) => (
        <Tag color={ORDER_STATUS_COLOR[value]}>{ORDER_STATUS_LABEL[value]}</Tag>
      ),
    },
    {
      title: '交期',
      dataIndex: 'promisedDate',
      width: 110,
      render: (value: string | null) => value ?? '—',
    },
    {
      title: '预警',
      key: 'warning',
      width: 110,
      render: (_value, row) => {
        const tag = warningTag(row.warning, row.promisedDate);
        return tag ? <Tag color={tag.color}>{tag.text}</Tag> : null;
      },
    },
    {
      title: '变更',
      key: 'change',
      width: 90,
      render: (_value, row) =>
        row.openChangeCount > 0 ? (
          <Tag color="orange">返工 {row.openChangeCount}</Tag>
        ) : (
          <span style={{ color: '#999' }}>—</span>
        ),
    },
    // 设计师只看自己的订单，不需要销售和设计师两列
    ...(scope !== 'designer'
      ? ([
          { title: '销售', dataIndex: 'salesOwnerName', width: 90, render: (value) => value ?? '—' },
          {
            title: '设计师',
            key: 'designer',
            width: 150,
            ellipsis: true,
            render: (_value, row) =>
              row.designerName
                ? `${row.designerName}${row.designerCompany ? `（${row.designerCompany}）` : ''}`
                : '—',
          },
        ] as ColumnsType<OrderListItem>)
      : []),
    {
      title: '加急',
      dataIndex: 'priority',
      width: 70,
      render: (value) => (value === 'urgent' ? <Tag color="red">加急</Tag> : null),
    },
  ];

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">订单</h2>
        <Space>
          {canTrash && (
            <Button icon={<DeleteOutlined />} onClick={() => navigate('/orders/trash')}>
              回收站
            </Button>
          )}
          {has('order:create') && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/orders/new')}>
              新建订单
            </Button>
          )}
        </Space>
      </div>

      <div className="filter-bar">
        <Input.Search
          allowClear
          placeholder={has('customer:view') ? '订单号 / 项目 / 板卡 / 客户' : '订单号 / 项目 / 板卡'}
          style={{ width: 260 }}
          value={filters.keyword}
          onChange={(event) => setFilters((current) => ({ ...current, keyword: event.target.value }))}
          onSearch={(value) => update({ keyword: value })}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={filters.status}
          onChange={(value) => update({ status: value })}
          options={Object.entries(ORDER_STATUS_LABEL)
            .filter(([value]) => !canTrash || value !== 'cancelled')
            .map(([value, label]) => ({ value, label }))}
        />
        <Select
          allowClear
          placeholder="当前环节"
          style={{ width: 210 }}
          value={filters.stage}
          onChange={(value) => update({ stage: value })}
          options={STAGE_OPTIONS}
        />
        <Checkbox
          checked={filters.overdue}
          onChange={(event) => update({ overdue: event.target.checked })}
        >
          仅看超期
        </Checkbox>
        <Checkbox checked={filters.mine} onChange={(event) => update({ mine: event.target.checked })}>
          仅看我的
        </Checkbox>
        <Checkbox
          checked={filters.changed}
          onChange={(event) => update({ changed: event.target.checked })}
        >
          有变更未完成
        </Checkbox>
        <Button onClick={() => setFilters(INITIAL_FILTERS)}>重置</Button>
      </div>

      <Table<OrderListItem>
        rowKey="id"
        loading={isLoading}
        columns={columns}
        dataSource={data?.items ?? []}
        locale={TABLE_LOCALE}
        scroll={{ x: 1350 }}
        pagination={{
          current: filters.page,
          pageSize: filters.pageSize,
          total: data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
          onChange: (page, pageSize) => setFilters((current) => ({ ...current, page, pageSize })),
        }}
      />
    </>
  );
}
