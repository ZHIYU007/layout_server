export interface AuthUser {
  id: number;
  username: string;
  realName: string;
  roles: string[];
  permissions: string[];
  mustChangePassword: boolean;
  /** 设计师自己填写的设计公司 */
  designerCompany: string | null;
}

/** 用户的数据范围，只用于界面提示；真正的过滤在后端 */
export type UserScope = 'all' | 'sales' | 'reviewer' | 'designer';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type OrderStatus =
  | 'draft'
  | 'pending_assign'
  | 'in_progress'
  | 'pending_accept'
  | 'completed'
  | 'suspended'
  | 'cancelled';

export type StageStatus =
  | 'not_started'
  | 'in_progress'
  | 'pending_review'
  | 'pending_confirm'
  | 'rework'
  | 'completed'
  | 'skipped';

export type OrderWarning = 'overdue' | 'due_soon' | 'ok' | 'none';
export type Severity = 'critical' | 'major' | 'minor';
export type FindingStatus = 'open' | 'resolved' | 'closed';
export type FindingVisibility = 'internal' | 'designer' | 'customer';

export interface Person {
  id: number;
  realName: string;
}

export interface Designer extends Person {
  designerCompany: string | null;
}

export interface OrderListItem {
  id: number;
  orderNo: string;
  projectName: string;
  boardName: string;
  status: OrderStatus;
  priority: 'normal' | 'urgent';
  promisedDate: string | null;
  orderAmountCents: number | null;
  currentStageSeq: number | null;
  /** 当前环节的显示序号（从 1 开始连续编号） */
  currentStageNo: number | null;
  stageName: string | null;
  stageStatus: StageStatus | null;
  /** 审核人和设计师看不到客户 */
  customerName: string | null;
  /** 设计师看不到销售 */
  salesOwnerName: string | null;
  pmOwnerName: string | null;
  designerName: string | null;
  designerCompany: string | null;
  /** 还没完成返工的变更数 */
  openChangeCount: number;
  createdAt: string;
  warning: OrderWarning;
}

/** 回收站里的订单：已取消 */
export interface TrashItem {
  id: number;
  orderNo: string;
  projectName: string;
  boardName: string;
  customerName: string | null;
  salesOwnerName: string | null;
  designerName: string | null;
  designerCompany: string | null;
  cancelReason: string | null;
  cancelledAt: string;
  cancelledByName: string | null;
  createdAt: string;
}

export interface Order {
  id: number;
  orderNo: string;
  customerId: number;
  contactId: number | null;
  projectName: string;
  boardName: string;
  layerCount: number | null;
  boardSize: string | null;
  componentCount: number | null;
  netCount: number | null;
  complexity: 'low' | 'medium' | 'high' | null;
  edaTool: string | null;
  designRequirements: string | null;
  stackupRequirements: string | null;
  priority: 'normal' | 'urgent';
  orderAmountCents: number | null;
  costAmountCents: number | null;
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  promisedDate: string | null;
  salesOwnerId: number;
  pmOwnerId: number | null;
  reviewerId: number | null;
  designerId: number | null;
  status: OrderStatus;
  currentStageSeq: number | null;
  resumeStatus: OrderStatus | null;
  suspendReason: string | null;
  cancelReason: string | null;
  routingNeedsCustomerConfirm: boolean;
  remark: string | null;
  createdAt: string;
}

export interface StageSummary {
  id: number;
  seq: number;
  code: string;
  name: string;
  status: StageStatus;
  round: number;
  customerConfirmMode: 'required' | 'optional' | 'on_issue' | 'none';
  plannedDate: string | null;
  reviewerId: number | null;
  startedAt: string | null;
  lastSubmittedAt: string | null;
  internalReviewedAt: string | null;
  customerConfirmedAt: string | null;
  completedAt: string | null;
  hasOpenIssues: boolean;
  issueNote: string | null;
  skipReason: string | null;
  deliverables: string[];
  checklist: string[];
}

export type ChangeType = 'schematic' | 'requirement' | 'other';

export interface OrderChangeStage {
  id: number;
  seq: number;
  name: string;
  status: StageStatus;
}

export interface OrderChange {
  id: number;
  seq: number;
  type: ChangeType;
  description: string;
  previousPromisedDate: string | null;
  newPromisedDate: string | null;
  createdByName: string | null;
  createdAt: string;
  stages: OrderChangeStage[];
  attachments: FileItem[];
  /** 受影响的环节还没全部再次完成 */
  open: boolean;
}

export interface RelatedOrder {
  id: number;
  orderNo: string;
  boardName: string;
  /** 当前用户能不能打开这张订单 */
  accessible: boolean;
}

export interface OrderDetail {
  order: Order;
  warning: OrderWarning;
  customer: { id: number; code: string; name: string; shortName: string | null } | null;
  contact: Contact | null;
  salesOwner: Person | null;
  pmOwner: Person | null;
  reviewer: Person | null;
  designer: Designer | null;
  stages: StageSummary[];
  /** 本订单改版自哪张订单 */
  relatedOrder: RelatedOrder | null;
  /** 哪些订单是本订单的改版 */
  relatedFrom: RelatedOrder[];
  /** 还没完成返工的变更数，以及其中没定新交期的数量 */
  openChangeCount: number;
  openChangeWithoutNewDate: number;
}

export interface Submission {
  id: number;
  round: number;
  submitNote: string | null;
  missingNote: string | null;
  submittedAt: string;
  submittedBy: number;
  submittedByName: string | null;
}

export interface Review {
  id: number;
  submissionId: number;
  reviewType: 'internal' | 'customer';
  decision: 'approved' | 'rejected';
  reviewerName: string | null;
  channel: string | null;
  reasonCategory: string | null;
  comment: string | null;
  /** 退回时给设计师的说明 */
  designerNote: string | null;
  evidenceFileId: number | null;
  reviewedAt: string;
}

export type FileCategory = 'input' | 'deliverable' | 'evidence' | 'attachment' | 'other';

export interface FileItem {
  id: number;
  orderId: number;
  orderStageId: number | null;
  submissionId: number | null;
  findingId: number | null;
  reviewId: number | null;
  changeId: number | null;
  category: FileCategory;
  originalName: string;
  fileExt: string | null;
  fileSize: number;
  sha256: string;
  version: number;
  isLatest: boolean;
  uploadedBy: number;
  uploadedByName: string | null;
  uploadedAt: string;
  stageSeq: number | null;
  stageName: string | null;
  round: number | null;
}

export interface Finding {
  id: number;
  submissionId: number | null;
  reviewId: number | null;
  severity: Severity;
  content: string;
  visibility: string;
  status: FindingStatus;
  resolutionNote: string | null;
  createdBy: number;
  createdByName: string | null;
  createdAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
}

export interface StagePermissions {
  canStart: boolean;
  canSkip: boolean;
  canSubmit: boolean;
  canReview: boolean;
  canConfirm: boolean;
  canCreateFinding: boolean;
  canResolveFinding: boolean;
  canCloseFinding: boolean;
}

export interface StageDetail {
  stage: StageSummary & { orderId: number };
  order: {
    id: number;
    orderNo: string;
    status: OrderStatus;
    currentStageSeq: number | null;
    routingNeedsCustomerConfirm: boolean;
  };
  submissions: Submission[];
  reviews: Review[];
  findings: Finding[];
  files: FileItem[];
  permissions: StagePermissions;
}

export interface TimelineItem {
  id: number;
  createdAt: string;
  action: string;
  fromStatus: string | null;
  toStatus: string;
  remark: string | null;
  stageSeq: number | null;
  stageName: string | null;
  operatorName: string | null;
}

export interface Customer {
  id: number;
  code: string;
  name: string;
  shortName: string | null;
  industry: string | null;
  level: 'A' | 'B' | 'C' | null;
  salesOwnerId: number;
  salesOwnerName: string | null;
  settlementTerms: string | null;
  ndaFlag: boolean;
  status: 'active' | 'inactive';
  remark: string | null;
  createdAt: string;
  orderCount: number;
}

export interface Contact {
  id: number;
  customerId: number;
  name: string;
  title: string | null;
  phone: string | null;
  email: string | null;
  wechat: string | null;
  isPrimary: boolean;
  remark: string | null;
}

export interface UserItem {
  id: number;
  username: string;
  realName: string;
  phone: string | null;
  email: string | null;
  status: 'active' | 'disabled';
  lastLoginAt: string | null;
  designerCompany: string | null;
  createdAt: string;
  roles: string[];
}

export interface RoleItem {
  id: number;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
}

export type QueryValue = string | number | boolean | undefined | null;
