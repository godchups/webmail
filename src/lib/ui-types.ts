/** Tipe respons API yang dipakai bersama komponen UI. */

export interface MeData {
  user: {
    id: string;
    name: string;
    email: string;
    role: "admin" | "user";
    storageQuotaBytes: number;
  };
  storage: { usedBytes: number; totalEmails: number; quotaBytes: number };
  counts: {
    inbox: number;
    inboxTotal: number;
    starred: number;
    archive: number;
    archiveUnread: number;
    trash: number;
    labels: Record<string, number>;
  };
  labels: LabelRow[];
}

export interface LabelRow {
  id: string;
  userId: string;
  name: string;
  color: string;
  createdAt?: string;
}

export interface EmailListItem {
  id: string;
  threadId: string | null;
  subject: string;
  fromName: string;
  fromAddr: string;
  snippet: string;
  receivedAt: string;
  seen: boolean;
  starred: boolean;
  archived: boolean;
  trashed: boolean;
  hasAttachments: boolean;
  addressId: string | null;
  labelIds: string[];
}

export interface EmailListResponse {
  items: EmailListItem[];
  nextCursor: { receivedAt: string; id: string } | null;
  counts?: Record<string, unknown>;
}

export interface AttachmentRow {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  isInline: boolean;
  contentId: string | null;
}

export interface EmailDetail {
  id: string;
  threadId: string | null;
  subject: string;
  fromName: string;
  fromAddr: string;
  toAddrs: unknown;
  ccAddrs: unknown;
  replyTo: string | null;
  messageId: string | null;
  inReplyTo: string | null;
  receivedAt: string;
  seen: boolean;
  starred: boolean;
  archived: boolean;
  trashed: boolean;
  textBody: string | null;
  htmlBody: string | null;
  rawSize: number;
  auth: { spf: string | null; dkim: string | null; dmarc: string | null };
  address: string;
  headers: Array<{ name: string; value: string }>;
  attachments: AttachmentRow[];
  labels: Array<{ id: string; name: string; color: string }>;
}

export interface NewEmailEvent {
  emailId: string;
  subject: string;
  fromName: string;
  fromAddr: string;
  snippet: string;
  receivedAt: string;
}

export interface RuleRow {
  id: string;
  userId: string;
  name: string;
  field: "from" | "subject";
  pattern: string;
  action: "label" | "archive" | "trash";
  labelId: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface MyAddressesResponse {
  addresses: Array<{
    id: string;
    address: string;
    displayName: string | null;
    domainActive: boolean;
    emailCount: number;
  }>;
  claimable: Array<{ id: string; address: string; requested: boolean }>;
  claims: Array<{ id: string; status: string; address: string; createdAt: string; reviewedAt: string | null }>;
}
