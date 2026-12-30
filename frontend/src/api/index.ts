import type {
  AuthUser,
  Customer,
  FileCategory,
  FileItem,
  Finding,
  FindingVisibility,
  OrderChange,
  OrderDetail,
  OrderListItem,
  Paged,
  QueryValue,
  RoleItem,
  StageDetail,
  TimelineItem,
  TrashItem,
  UserItem,
} from '../types';
import { request, upload } from './client';

export const authApi = {
  login: (username: string, password: string) =>
    request<{ user: AuthUser }>('/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  me: () => request<{ user: AuthUser }>('/auth/me'),
  changePassword: (oldPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/auth/password', {
      method: 'PUT',
      body: { oldPassword, newPassword },
    }),
  /** 设计师填写自己的设计公司 */
  updateProfile: (designerCompany: string | null) =>
    request<{ ok: boolean }>('/auth/profile', {
      method: 'PUT',
      body: { designerCompany },
    }),
};

export interface OrderListQuery extends Record<string, QueryValue> {
  keyword?: string;
  status?: string;
  stage?: number;
  customerId?: number;
  overdue?: string;
  mine?: string;
  /** 只看有变更还没完成返工的订单 */
  changed?: string;
  page?: number;
  pageSize?: number;
}

export interface TrashListQuery extends Record<string, QueryValue> {
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface FindingInput {
  severity: 'critical' | 'major' | 'minor';
  content: string;
  visibility?: FindingVisibility;
  /** 事先上传的截图等附件 */
  attachmentFileIds?: number[];
}

export const orderApi = {
  list: (query: OrderListQuery) => request<Paged<OrderListItem>>('/orders', { query }),
  get: (id: number) => request<OrderDetail>(`/orders/${id}`),
  create: (body: object) =>
    request<OrderDetail>('/orders', { method: 'POST', body }),
  update: (id: number, body: object) =>
    request<OrderDetail>(`/orders/${id}`, { method: 'PUT', body }),
  submit: (id: number) => request<OrderDetail>(`/orders/${id}/submit`, { method: 'POST' }),
  assign: (id: number, body: object) =>
    request<OrderDetail & { warnings: string[] }>(`/orders/${id}/assign`, { method: 'POST', body }),
  suspend: (id: number, reason: string) =>
    request<OrderDetail>(`/orders/${id}/suspend`, { method: 'POST', body: { reason } }),
  resume: (id: number) => request<OrderDetail>(`/orders/${id}/resume`, { method: 'POST' }),
  cancel: (id: number, reason: string) =>
    request<OrderDetail>(`/orders/${id}/cancel`, { method: 'POST', body: { reason } }),
  /** 回收站：已取消的订单 */
  trash: (query: TrashListQuery) => request<Paged<TrashItem>>('/orders/trash', { query }),
  /** 从回收站恢复，回到取消前的状态 */
  restore: (id: number) => request<OrderDetail>(`/orders/${id}/restore`, { method: 'POST' }),
  /** 彻底删除回收站里的订单，文件和环节记录一并删除 */
  purge: (id: number) => request<{ ok: boolean }>(`/orders/${id}`, { method: 'DELETE' }),
  timeline: (id: number) => request<{ items: TimelineItem[] }>(`/orders/${id}/timeline`),
  stages: (id: number) => request<{ items: StageDetail[] }>(`/orders/${id}/stages`),
  changes: (id: number) => request<{ items: OrderChange[] }>(`/orders/${id}/changes`),
  createChange: (id: number, body: object) =>
    request<OrderDetail & { warnings: string[] }>(`/orders/${id}/changes`, {
      method: 'POST',
      body,
    }),

  startStage: (orderId: number, seq: number) =>
    request<OrderDetail>(`/orders/${orderId}/stages/${seq}/start`, { method: 'POST' }),
  skipStage: (orderId: number, seq: number, reason: string) =>
    request<OrderDetail>(`/orders/${orderId}/stages/${seq}/skip`, {
      method: 'POST',
      body: { reason },
    }),
  submitStage: (orderId: number, seq: number, body: object) =>
    request<OrderDetail>(`/orders/${orderId}/stages/${seq}/submit`, { method: 'POST', body }),
  reviewStage: (orderId: number, seq: number, body: object) =>
    request<OrderDetail>(`/orders/${orderId}/stages/${seq}/review`, { method: 'POST', body }),
  confirmStage: (orderId: number, seq: number, body: object) =>
    request<OrderDetail>(`/orders/${orderId}/stages/${seq}/confirm`, { method: 'POST', body }),

  createFinding: (stageId: number, body: FindingInput) =>
    request<{ finding: Finding }>(`/stages/${stageId}/findings`, { method: 'POST', body }),
  resolveFinding: (findingId: number, resolutionNote: string) =>
    request<{ finding: Finding }>(`/findings/${findingId}/resolve`, {
      method: 'PUT',
      body: { resolutionNote },
    }),
  closeFinding: (findingId: number) =>
    request<{ finding: Finding }>(`/findings/${findingId}/close`, { method: 'PUT' }),
};

export const fileApi = {
  list: (orderId: number) => request<{ items: FileItem[] }>(`/orders/${orderId}/files`),
  upload: (
    orderId: number,
    input: { category: FileCategory; stageSeq?: number; files: File[] },
  ) => {
    const form = new FormData();
    form.append('category', input.category);
    if (input.stageSeq !== undefined) form.append('stageSeq', String(input.stageSeq));
    for (const file of input.files) form.append('files', file, file.name);
    return upload<{ files: FileItem[] }>(`/orders/${orderId}/files`, form);
  },
  remove: (fileId: number) => request<{ ok: boolean }>(`/files/${fileId}`, { method: 'DELETE' }),
  /** 把关联订单（原订单）的一份最新文件复制到本订单，作为订单资料 */
  copy: (orderId: number, sourceOrderId: number, fileId: number) =>
    request<{ file: FileItem }>(`/orders/${orderId}/files/copy`, {
      method: 'POST',
      body: { sourceOrderId, fileId },
    }),
  /** 下载或预览地址。浏览器直接打开，登录 Cookie 自动携带 */
  url: (fileId: number, mode: 'download' | 'preview') => `/api/files/${fileId}/${mode}`,
};

export const customerApi = {
  list: (query: Record<string, QueryValue>) => request<Paged<Customer>>('/customers', { query }),
  create: (body: object) =>
    request<{ customer: Customer }>('/customers', { method: 'POST', body }),
  update: (id: number, body: object) =>
    request<{ customer: Customer }>(`/customers/${id}`, { method: 'PUT', body }),
};

export const userApi = {
  list: (query: Record<string, QueryValue> = {}) =>
    request<{ items: UserItem[] }>('/users', { query }),
  create: (body: object) =>
    request<{ id: number }>('/users', { method: 'POST', body }),
  update: (id: number, body: object) =>
    request<{ ok: boolean }>(`/users/${id}`, { method: 'PUT', body }),
};

export const roleApi = {
  list: () =>
    request<{ items: RoleItem[]; permissions: { id: number; code: string; name: string }[] }>(
      '/roles',
    ),
};
