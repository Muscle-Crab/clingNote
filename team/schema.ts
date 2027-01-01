/**
 * ClingNote Team — Firestore document types.
 *
 * New collections live under the `bot*` / nested `botWorkspaces` namespace so
 * they stay separate from personal ClingNote data (`weeklyRoutines`, `users`,
 * streaks, pals, community, and so on).
 *
 * Clients never write these documents. Human members read workspace data
 * through security rules. Bots never receive Firebase credentials; they act
 * through the Netlify server, which stores only hashed tokens.
 *
 * Timestamps are Firestore Timestamp values on the wire. Callers may also see
 * millisecond numbers inside the claim module after normalization.
 */

export type TeamTimestamp = {
  seconds: number;
  nanoseconds: number;
  toMillis?: () => number;
};

export type WorkspaceStatus = 'active' | 'paused' | 'archived';
export type MemberType = 'human' | 'bot';
export type HumanRole = 'owner' | 'admin' | 'member' | 'viewer';
export type BotRole = 'worker' | 'reviewer' | 'viewer';
export type MemberStatus = 'pending' | 'active' | 'disabled';
export type TicketStatus = 'backlog' | 'ready' | 'in_progress' | 'in_review' | 'done' | 'canceled';
export type TicketPriority = 'urgent' | 'high' | 'normal' | 'low';
export type TicketLabel = 'feature' | 'bug' | 'docs' | 'chore' | 'security' | 'personal';
export type TicketKind = 'code' | 'noncode';
export type BotLiveState = 'idle' | 'waking' | 'working' | 'blocked' | 'offline' | 'paused';
export type LeaseKind = 'work' | 'review';
export type LeaseStatus = 'active' | 'released' | 'expired' | 'revoked';
export type OutboxChannel = 'urgent' | 'digest' | 'inbox';
export type OutboxStatus = 'pending' | 'held_for_digest' | 'sent' | 'failed' | 'canceled';
export type MergeApprovalPolicy = 'risky-only' | 'always' | 'never';
export type NotificationMode = 'digest-plus-urgent' | 'immediate';

export type BotScope =
  | 'workspace:read'
  | 'tickets:read'
  | 'tickets:write'
  | 'tickets:claim'
  | 'prs:read'
  | 'prs:write'
  | 'reviews:write'
  | 'messages:read'
  | 'messages:write'
  | 'attachments:write'
  | 'events:read'
  | 'personal:suggest';

export interface RiskyMergePolicy {
  migrations: boolean;
  securityRules: boolean;
  auth: boolean;
  payments: boolean;
  deployConfig: boolean;
  deletions: boolean;
  maxChangedLines: number;
  maxChangedFiles: number;
  /** If the server cannot classify a diff, require a human OK. */
  unknownRequiresHuman: boolean;
}

export interface WorkspaceNotificationSettings {
  mode: NotificationMode;
  startAlerts: boolean;
  completeAlerts: boolean;
  digestHourLocal: number;
  timeZone: string;
}

export interface WorkspaceSettings {
  reviewWipLimit: number;
  leaseMinutes: number;
  leaseMinMinutes: number;
  leaseMaxMinutes: number;
  maxLeaseMinutes: number;
  heartbeatMinIntervalSec: number;
  mergeApproval: MergeApprovalPolicy;
  riskyMerge: RiskyMergePolicy;
  notifications: WorkspaceNotificationSettings;
  urgentUnclaimedMinutes: number;
  maxActiveTicketsPerBot: 1;
  balanceByAccount: boolean;
}

export interface BotWorkspace {
  name: string;
  ownerUid: string;
  status: WorkspaceStatus;
  settings: WorkspaceSettings;
  reviewCount: number;
  reviewWipLimit: number;
  notificationSettings: WorkspaceNotificationSettings;
  pilot: {
    bots: string[];
    repository: string | null;
  };
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
  version: number;
}

export interface RoleCard {
  projects: string[];
  ticketTypes: TicketKind[];
  labels: TicketLabel[];
  skills: string[];
  denyLabels: TicketLabel[];
  denyProjects: string[];
}

export interface WorkspaceMember {
  type: MemberType;
  uid: string | null;
  ownerUid: string;
  handle: string;
  displayName: string;
  icon: string | null;
  platform: string | null;
  accountId: string | null;
  role: HumanRole | BotRole;
  isLead: boolean;
  roleCard: RoleCard | null;
  projectGrants: string[];
  scopesCeiling: BotScope[];
  status: MemberStatus;
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
  version: number;
}

export interface BotUserWorkspaceRef {
  workspaceId: string;
  memberId: string;
  role: HumanRole;
  name: string;
  status: MemberStatus;
  updatedAt: TeamTimestamp;
}

export interface BotProject {
  key: string;
  name: string;
  counter: number;
  repositories: string[];
  targetBranch: string;
  mergePolicy: MergeApprovalPolicy;
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
  version: number;
}

export interface TicketAttempt {
  number: number;
  leaseId: string;
  botId: string;
  branch: string;
  baseCommit: string | null;
  startedAt: TeamTimestamp;
}

export interface BotTicket {
  projectId: string;
  key: string;
  kind: TicketKind;
  title: string;
  goal: string;
  acceptanceCriteria: string[];
  outOfScope: string;
  stopIf: string;
  repo: string;
  category: 'personal' | 'work';
  notes: string;
  targetBranch: string;
  proofRequired: string;
  priority: TicketPriority;
  labels: TicketLabel[];
  reporterId: string;
  assigneeBotId: string | null;
  preferredBotId: string | null;
  parentId: string | null;
  blockedByIds: string[];
  status: TicketStatus;
  blocked: boolean;
  blockedReason: string | null;
  changesRequested: boolean;
  interrupted: boolean;
  waitingForReviewSlot: boolean;
  reviewRound: number;
  currentPrId: string | null;
  requirementsVersion: number;
  attempt: TicketAttempt | null;
  failureCount: number;
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
  version: number;
}

export interface TicketHandoff {
  done: string;
  next: string;
  blockers: string;
  branch: string | null;
  prId: string | null;
  authorBotId: string;
  attempt: number;
  acknowledgedBy: string | null;
  createdAt: TeamTimestamp;
}

export interface BotStatus {
  workspaceId: string;
  botId: string;
  ownerUid: string;
  accountId: string;
  activeTicketId: string | null;
  activeReviewTicketId: string | null;
  leaseId: string | null;
  leaseKind: LeaseKind | null;
  leaseExpiresAt: TeamTimestamp | null;
  leaseMaxUntil: TeamTimestamp | null;
  lastHeartbeatAt: TeamTimestamp | null;
  lastProgressAt: TeamTimestamp | null;
  state: BotLiveState;
  paused: boolean;
  waking: boolean;
  updatedAt: TeamTimestamp;
  version: number;
}

export interface AccountPool {
  workspaceId: string;
  accountId: string;
  activeCount: number;
  idleBotCount: number;
  idleBotIds: string[];
  paused: boolean;
  dailyBudget: number | null;
  usageToday: number;
  usageDay: string | null;
  health: 'ok' | 'quiet' | 'budget' | 'paused';
  lastCheckInAt: TeamTimestamp | null;
  updatedAt: TeamTimestamp;
  version: number;
}

/** Public lease metadata. The fencing token lives only in botLeaseSecrets. */
export interface BotLease {
  workspaceId: string;
  leaseId: string;
  ticketId: string;
  botId: string;
  accountId: string;
  kind: LeaseKind;
  attempt: number;
  status: LeaseStatus;
  expiresAt: TeamTimestamp;
  maxUntil: TeamTimestamp;
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
  version: number;
}

export interface BotLeaseSecret {
  workspaceId: string;
  leaseId: string;
  ticketId: string;
  botId: string;
  attempt: number;
  fencingTokenHash: string;
  status: LeaseStatus;
  expiresAt: TeamTimestamp;
  maxUntil: TeamTimestamp;
  createdAt: TeamTimestamp;
}

export interface HashedCredential {
  workspaceId: string;
  targetId: string;
  prefix: string;
  expiresAt: TeamTimestamp;
  revoked: boolean;
  createdAt: TeamTimestamp;
  createdByUid: string;
}

export interface BotInvite extends HashedCredential {
  email: string | null;
  role: HumanRole;
  usedAt: TeamTimestamp | null;
  usedByUid: string | null;
}

export interface BotPairing extends HashedCredential {
  botId: string;
  ownerUid: string;
  usedAt: TeamTimestamp | null;
}

export interface BotApiKey extends HashedCredential {
  botId: string;
  ownerUid: string;
  scopes: BotScope[];
  lastUsedAt: TeamTimestamp | null;
}

export interface BotWebhookSecret {
  workspaceId: string;
  botId: string;
  routineUrl: string;
  signingSecretHash: string;
  updatedAt: TeamTimestamp;
}

export interface BotIdempotencyRecord {
  callerId: string;
  workspaceId: string;
  key: string;
  payloadHash: string;
  action: string;
  result: Record<string, unknown>;
  createdAt: TeamTimestamp;
  expiresAt: TeamTimestamp;
}

export type OutboxEventType =
  | 'ticket.started'
  | 'ticket.completed'
  | 'ticket.released'
  | 'lease.expired'
  | 'lease.grace'
  | 'needs.owner'
  | 'review.waiting'
  | 'merge.risky'
  | 'urgent.unclaimed'
  | 'urgent.interrupted'
  | 'security'
  | 'member.removed'
  | 'pool.paused';

export interface BotOutboxRecord {
  eventId: string;
  workspaceId: string;
  channel: OutboxChannel;
  type: OutboxEventType;
  recipientUid: string | null;
  recipientBotId: string | null;
  ticketId: string | null;
  botId: string | null;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  digestDate: string | null;
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
}

export interface BotDigestBucket {
  workspaceId: string;
  recipientUid: string;
  digestDate: string;
  eventIds: string[];
  status: 'open' | 'sent';
  createdAt: TeamTimestamp;
  updatedAt: TeamTimestamp;
}

export const TEAM_COLLECTIONS = {
  workspaces: 'botWorkspaces',
  userWorkspaces: 'botUserWorkspaces',
  invites: 'botInvites',
  pairings: 'botPairings',
  apiKeys: 'botApiKeys',
  webhookSecrets: 'botWebhookSecrets',
  leaseSecrets: 'botLeaseSecrets',
  idempotency: 'botIdempotency',
  outbox: 'botOutbox',
  digests: 'botDigests',
} as const;

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  reviewWipLimit: 3,
  leaseMinutes: 45,
  leaseMinMinutes: 30,
  leaseMaxMinutes: 60,
  maxLeaseMinutes: 240,
  heartbeatMinIntervalSec: 300,
  mergeApproval: 'always',
  riskyMerge: {
    migrations: true,
    securityRules: true,
    auth: true,
    payments: true,
    deployConfig: true,
    deletions: true,
    maxChangedLines: 400,
    maxChangedFiles: 20,
    unknownRequiresHuman: true,
  },
  notifications: {
    mode: 'digest-plus-urgent',
    startAlerts: true,
    completeAlerts: true,
    digestHourLocal: 18,
    timeZone: 'America/New_York',
  },
  urgentUnclaimedMinutes: 15,
  maxActiveTicketsPerBot: 1,
  balanceByAccount: true,
};

export const PILOT_BOTS = ['Crabby'] as const;
export const DEV_BOTS = ['Nori', 'Ad', 'Ian'] as const;
export const SCOPE_PRESETS = ['work', 'review', 'work+review', 'viewer'] as const;
export const DEFAULT_PILOT_REPOSITORY = 'Muscle-Crab/clingNote';
