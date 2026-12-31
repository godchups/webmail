import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * Konfigurasi role memakai Better Auth `user.additionalFields`, sehingga kolom
 * role tinggal dideklarasikan di tabel user sesuai bentuk tabel Better Auth.
 */

const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

export const userRole = pgEnum("user_role", ["admin", "user"]);
export const addressClaimStatus = pgEnum("address_claim_status", [
  "pending",
  "approved",
  "rejected",
]);
export const jobType = pgEnum("job_type", ["ingest", "retention"]);
export const jobStatus = pgEnum("job_status", [
  "pending",
  "processing",
  "done",
  "failed",
]);
export const authResult = pgEnum("auth_result", [
  "pass",
  "fail",
  "softfail",
  "neutral",
  "none",
  "temperror",
  "permerror",
  "unknown",
]);

/* -------------------------------------------------------------------------- */
/*                                   Auth                                     */
/* -------------------------------------------------------------------------- */

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    role: userRole("role").notNull().default("user"),
    storageQuotaBytes: bigint("storage_quota_bytes", { mode: "number" })
      .notNull()
      .default(1024 * 1024 * 1024),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("user_role_idx").on(t.role)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* -------------------------------------------------------------------------- */
/*                              Domain & alamat                               */
/* -------------------------------------------------------------------------- */

export const domains = pgTable(
  "domains",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 253 }).notNull().unique(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("domains_name_idx").on(t.name)],
);

export const addresses = pgTable(
  "addresses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    localPart: varchar("local_part", { length: 64 }).notNull(),
    displayName: text("display_name"),
    /** NULL berarti alamat tidak terklaim (hanya admin yang bisa melihat emailnya). */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("addresses_domain_local_unique").on(t.domainId, t.localPart),
    index("addresses_user_idx").on(t.userId),
  ],
);

/** Permintaan klaim alamat oleh user; wajib disetujui admin. */
export const addressClaims = pgTable(
  "address_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    addressId: uuid("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: addressClaimStatus("status").notNull().default("pending"),
    note: text("note"),
    reviewedBy: text("reviewed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("address_claims_open_unique")
      .on(t.addressId, t.userId)
      .where(sql`${t.status} = 'pending'`),
    index("address_claims_status_idx").on(t.status),
  ],
);

/* -------------------------------------------------------------------------- */
/*                                Email data                                  */
/* -------------------------------------------------------------------------- */

export const threads = pgTable(
  "threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rootKey: text("root_key").notNull(),
    subjectNorm: text("subject_norm"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("threads_root_key_unique").on(t.rootKey)],
);

export const emails = pgTable(
  "emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** sha256(raw || envelope.to) — kunci idempotensi. */
    dedupeHash: text("dedupe_hash").notNull().unique(),
    addressId: uuid("address_id").references(() => addresses.id, {
      onDelete: "set null",
    }),
    /**
     * Pemilik efektif email. Diisi saat ingest berdasarkan alamat (plus
     * addressing mengikuti pemilik local part dasar). Semua query email difilter
     * dengan kolom ini.
     */
    ownerUserId: text("owner_user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    envelopeFrom: text("envelope_from").notNull(),
    envelopeTo: text("envelope_to").notNull(),
    messageId: text("message_id"),
    inReplyTo: text("in_reply_to"),
    references: jsonb("references").$type<string[]>().notNull().default([]),
    threadId: uuid("thread_id").references(() => threads.id, {
      onDelete: "set null",
    }),
    subject: text("subject").notNull().default(""),
    fromName: text("from_name").notNull().default(""),
    fromAddr: text("from_addr").notNull().default(""),
    toAddrs: jsonb("to_addrs").$type<string[]>().notNull().default([]),
    ccAddrs: jsonb("cc_addrs").$type<string[]>().notNull().default([]),
    replyTo: text("reply_to"),
    textBody: text("text_body").notNull().default(""),
    htmlBody: text("html_body"),
    snippet: text("snippet").notNull().default(""),
    storageKey: text("storage_key").notNull(),
    rawSize: bigint("raw_size", { mode: "number" }).notNull(),
    attachmentSize: bigint("attachment_size", { mode: "number" })
      .notNull()
      .default(0),
    hasAttachments: boolean("has_attachments").notNull().default(false),
    spf: authResult("spf").notNull().default("unknown"),
    dkim: authResult("dkim").notNull().default("unknown"),
    dmarc: authResult("dmarc").notNull().default("unknown"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    parsedAt: timestamp("parsed_at", { withTimezone: true }).notNull().defaultNow(),
    seen: boolean("seen").notNull().default(false),
    starred: boolean("starred").notNull().default(false),
    archived: boolean("archived").notNull().default(false),
    trashedAt: timestamp("trashed_at", { withTimezone: true }),
    searchTsv: tsvector("search_tsv"),
  },
  (t) => [
    index("emails_owner_list_idx").on(
      t.ownerUserId,
      t.archived,
      t.trashedAt,
      t.receivedAt,
    ),
    index("emails_owner_received_idx").on(t.ownerUserId, t.receivedAt),
    index("emails_thread_idx").on(t.threadId, t.receivedAt),
    index("emails_address_idx").on(t.addressId),
    index("emails_message_id_idx").on(t.messageId),
    index("emails_unclaimed_idx")
      .on(t.receivedAt)
      .where(sql`${t.ownerUserId} IS NULL`),
    index("emails_search_idx").using("gin", t.searchTsv),
  ],
);

export const emailHeaders = pgTable(
  "email_headers",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    emailId: uuid("email_id")
      .notNull()
      .references(() => emails.id, { onDelete: "cascade" }),
    ord: integer("ord").notNull(),
    name: text("name").notNull(),
    value: text("value").notNull(),
  },
  (t) => [index("email_headers_email_idx").on(t.emailId, t.ord)],
);

export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    emailId: uuid("email_id")
      .notNull()
      .references(() => emails.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    storageKey: text("storage_key").notNull(),
    contentId: text("content_id"),
    isInline: boolean("is_inline").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("attachments_email_idx").on(t.emailId)],
);

/* -------------------------------------------------------------------------- */
/*                            Label, aturan, audit                            */
/* -------------------------------------------------------------------------- */

export const labels = pgTable(
  "labels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 64 }).notNull(),
    color: varchar("color", { length: 7 }).notNull().default("#64748b"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("labels_user_name_unique").on(t.userId, t.name)],
);

export const emailLabels = pgTable(
  "email_labels",
  {
    emailId: uuid("email_id")
      .notNull()
      .references(() => emails.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.emailId, t.labelId] }),
    index("email_labels_label_idx").on(t.labelId),
  ],
);

export const ruleAction = pgEnum("rule_action", ["label", "archive", "trash"]);
export const ruleField = pgEnum("rule_field", ["from", "subject"]);

export const rules = pgTable(
  "rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    field: ruleField("field").notNull(),
    pattern: text("pattern").notNull(),
    action: ruleAction("action").notNull(),
    labelId: uuid("label_id").references(() => labels.id, {
      onDelete: "cascade",
    }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("rules_user_idx").on(t.userId),
    check(
      "rules_label_action_check",
      sql`(${t.action} = 'label') = (${t.labelId} IS NOT NULL)`,
    ),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    actorId: text("actor_id").references(() => user.id, {
      onDelete: "set null",
    }),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("audit_logs_created_idx").on(t.createdAt)],
);

/* -------------------------------------------------------------------------- */
/*                        Antrean job, rate limit, invite                     */
/* -------------------------------------------------------------------------- */

export const emailJobs = pgTable(
  "email_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: jobType("type").notNull(),
    status: jobStatus("status").notNull().default("pending"),
    /** Untuk ingest: { emailId }. Tidak berisi isi email. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("email_jobs_queue_idx").on(t.status, t.runAt),
    index("email_jobs_email_idx").on(sql`(${t.payload} ->> 'emailId')`),
  ],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: varchar("key", { length: 255 }).primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    role: userRole("role").notNull().default("user"),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("invitations_email_idx").on(t.email)],
);

/** Pengaturan global yang bisa diubah admin (kuota default, retensi). */
export const settings = pgTable("settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
