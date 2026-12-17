export interface AuthUser {
  id: number;
  username: string;
  realName: string;
  roles: string[];
  permissions: string[];
  mustChangePassword: boolean;
}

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

export interface Person {
  id: number;
  realName: string;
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
  stageName: string | null;
  stageStatus: StageStatus | null;
  customerId: number;
  customerName: string;
  salesOwnerName: string | null;
  pmOwnerName: string | null;
  vendorName: string | null;
  createdAt: string;
  warning: OrderWarning;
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
  vendorId: number | null;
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

export interface OrderDetail {
  order: Order;
  warning: OrderWarning;
  customer: { id: number; code: string; name: string; shortName: string | null } | null;
  contact: Contact | null;
  salesOwner: Person | null;
  pmOwner: Person | null;
  reviewer: Person | null;
  vendor: Vendor | null;
  stages: StageSummary[];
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
  reviewerName: string;
  channel: string | null;
  reasonCategory: string | null;
  comment: string | null;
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

export interface Vendor {
  id: number;
  code: string;
  name: string;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  capabilities: string | null;
  status: 'active' | 'inactive';
  remark: string | null;
  activeOrderCount: number;
}

export interface UserItem {
  id: number;
  username: string;
  realName: string;
  phone: string | null;
  email: string | null;
  status: 'active' | 'disabled';
  lastLoginAt: string | null;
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
