import {
  customType, pgTable, text, timestamp, integer, boolean, jsonb, primaryKey, uniqueIndex, index, bigint, bigserial, check,
} from "drizzle-orm/pg-core";
import type { Work } from "@/lib/receipt";
import type { AdapterAccountType } from "next-auth/adapters";
import { relations, sql } from "drizzle-orm";
import type { DeckChart, DeckData, DeckValue } from "@webdeck/deck";
import type { SheetCells } from "@/lib/extract/sheets";
import type { DocDefaults, Level } from "@/lib/slides/types";
import type { DeckKind } from "@/lib/kinds";
import type { Limited } from "@/lib/account-limits";
import type { Plan } from "@/lib/charging";
import type { Answers } from "@/lib/pages/survey";
import { spaceNameNow } from "../author"; // relative: drizzle-kit loads this file
import { packMessage, storedMessage, type Message } from "../i18n/errors"; // relative: drizzle-kit loads this file

/** Why something failed: a code with its parameters in a text column, so it is read in the reader's language. */
const failure = customType<{ data: Message; driverData: string }>({ dataType: () => "text", toDriver: packMessage, fromDriver: storedMessage });

/** The name of a space. Read here, so that no screen shows the product's former name where a space has none of its own. */
const spaceName = customType<{ data: string; driverData: string }>({ dataType: () => "text", fromDriver: spaceNameNow });

// ---------- Auth.js tables ----------
export const users = pgTable("users", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),
  /** scrypt hash for email + password login; null when the account only uses magic links */
  passwordHash: text("password_hash"),
  /** goes up with every password change; a sign-in made at another version is over (currentUser). null counts as 0 */
  sessionVersion: integer("session_version"),
  /** interface language chosen on the account page; a device's own `lang` cookie still wins */
  lang: text("lang").$type<"en" | "zh">(),
  /** what the account pays for: its markup is in lib/charging */
  plan: text("plan").$type<Plan>().notNull().default("free"),
  /** a month's spending above this, in micros, sends one mail; null: none is asked for */
  monthlyAlertMicros: bigint("monthly_alert_micros", { mode: "number" }),
  /** a sign-in email change waiting for the new address to confirm it (lib/account.ts) */
  pendingEmail: text("pending_email"),
  pendingEmailHash: text("pending_email_hash").unique(),
  pendingEmailExpires: timestamp("pending_email_expires", { mode: "date" }),
  /** when a site admin suspended this account; null when active */
  suspendedAt: timestamp("suspended_at", { mode: "date" }),
  suspendedReason: text("suspended_reason"),
  suspendedBy: text("suspended_by"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [
  check("users_plan", sql`${t.plan} in ('free', 'paid')`),
  index("users_suspended_at").on(t.suspendedAt).where(sql`${t.suspendedAt} is not null`),
]);

export const accounts = pgTable("accounts", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").$type<AdapterAccountType>().notNull(),
  provider: text("provider").notNull(),
  providerAccountId: text("provider_account_id").notNull(),
  refresh_token: text("refresh_token"),
  access_token: text("access_token"),
  expires_at: integer("expires_at"),
  token_type: text("token_type"),
  scope: text("scope"),
  id_token: text("id_token"),
  session_state: text("session_state"),
}, (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })]);

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable("verification_tokens", {
  identifier: text("identifier").notNull(),
  token: text("token").notNull(),
  expires: timestamp("expires", { mode: "date" }).notNull(),
}, (t) => [primaryKey({ columns: [t.identifier, t.token] })]);

// ---------- Tenancy ----------
export type Brand = { companyName?: string; primary?: string; secondary?: string; logoUrl?: string; whatsapp?: string };
export type OrgSettings = { repeatNotifyMinutes?: number; defaultTheme?: string; docDefaults?: DocDefaults;
  /** The user this org is the personal space of: it has no company, and its name is that user's. Gone once a company is filled in. */
  personalOf?: string };

export const orgs = pgTable("orgs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: spaceName("name").notNull(),
  slug: text("slug").notNull().unique(),
  brand: jsonb("brand").$type<Brand>().notNull().default({}),
  settings: jsonb("settings").$type<OrgSettings>().notNull().default({}),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export const members = pgTable("members", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").$type<"admin" | "rep">().notNull().default("rep"),
  title: text("title"),
  whatsapp: text("whatsapp"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [uniqueIndex("members_org_user").on(t.orgId, t.userId)]);

export const invites = pgTable("invites", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role").$type<"admin" | "rep">().notNull().default("rep"),
  token: text("token").notNull().unique(),
  acceptedAt: timestamp("accepted_at", { mode: "date" }),
  /** null for one made by the code before this column; see inviteEnds */
  expiresAt: timestamp("expires_at", { mode: "date" }),
  /** Whoever has the link can use it. Set by the migration alone, for what was open then; null asks for the invited address. */
  anyEmail: boolean("any_email"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

/** Wrong passwords (lib/password-tries): how many since `window_start`, for one door and one network. The key is a digest and names neither. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { mode: "date" }).notNull(),
  count: integer("count").notNull(),
});

/** How much of a limit someone has used since `window_start` (lib/account-limits), over all their keys and spaces. */
export const accountUsage = pgTable("account_usage", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<Limited>().notNull(),
  windowStart: timestamp("window_start", { mode: "date" }).notNull(),
  count: integer("count").notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.kind] })]);

/** Prepaid money, in millionths of a US dollar. Written only by post_to_ledger() in the database (lib/ledger). */
export const balances = pgTable("balances", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /** whose money it is; an account that has money cannot be deleted */
  userId: text("user_id").notNull().unique().references(() => users.id),
  micros: bigint("micros", { mode: "number" }).notNull().default(0),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

/** Every change of a balance. A trigger refuses to change or delete a row; a mistake is put right with another row. */
export const ledger = pgTable("ledger", {
  /** in the order things happened to one balance */
  id: bigserial("id", { mode: "number" }).primaryKey(),
  balanceId: bigint("balance_id", { mode: "number" }).notNull().references(() => balances.id),
  kind: text("kind").$type<"topup" | "charge" | "refund" | "adjustment">().notNull(),
  /** above zero adds to the balance, below zero takes from it */
  micros: bigint("micros", { mode: "number" }).notNull(),
  balanceAfter: bigint("balance_after", { mode: "number" }).notNull(),
  /** names what happened, so that it is recorded once */
  key: text("key").notNull().unique(),
  reason: text("reason").notNull(),
  /** the message that asked for the turn a charge or refund is for (`turn` in the input of its generations), or the payment of a top-up */
  ref: text("ref"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [
  index("ledger_balance").on(t.balanceId, t.id),
  check("ledger_sign", sql`case ${t.kind} when 'topup' then ${t.micros} > 0 when 'refund' then ${t.micros} > 0 when 'charge' then ${t.micros} < 0 when 'adjustment' then ${t.micros} <> 0 else false end`),
  check("ledger_named", sql`${t.key} <> '' and ${t.reason} <> '' and (${t.kind} = 'adjustment' or coalesce(${t.ref}, '') <> '')`),
]);

export type SiteAdminAction = "suspend" | "restore";

/** Immutable audit log of site-admin account actions. Triggers refuse UPDATE, DELETE, and TRUNCATE. */
export const siteAdminLogs = pgTable("site_admin_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorUserId: text("actor_user_id").notNull(),
  actorEmail: text("actor_email").notNull(),
  action: text("action").$type<SiteAdminAction>().notNull(),
  targetUserId: text("target_user_id").notNull(),
  targetEmail: text("target_email"),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [
  index("site_admin_logs_created").on(t.createdAt, t.id),
  index("site_admin_logs_target").on(t.targetUserId, t.id),
  check("site_admin_logs_action", sql`${t.action} in ('suspend', 'restore')`),
  check("site_admin_logs_reason", sql`btrim(${t.reason}) <> ''`),
]);

export type ChannelConfig = { webhook?: string; email?: string };
/** What an account was told by mail, by a name for the occasion, so that nothing is said twice (lib/account-alerts.ts). */
export const accountAlerts = pgTable("account_alerts", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.key] })]);

export const notifyChannels = pgTable("notify_channels", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }), // null = whole org
  type: text("type").$type<"email" | "wecom" | "dingtalk">().notNull(),
  config: jsonb("config").$type<ChannelConfig>().notNull().default({}),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

// ---------- Decks ----------
export const decks = pgTable("decks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  ownerId: text("owner_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  customerName: text("customer_name"),
  customerCountry: text("customer_country"),
  lang: text("lang").notNull().default("en"),
  theme: text("theme").notNull().default("vault"),
  markdown: text("markdown").notNull().default(""),
  currentVersionId: text("current_version_id"),
  status: text("status").$type<"draft" | "published" | "revoked">().notNull().default("draft"),
  kind: text("kind").$type<DeckKind>().notNull().default("slides"),
  /** one AI turn at a time, see lib/pages/lock.ts */
  lockedBy: text("locked_by").references(() => users.id),
  lockedUntil: timestamp("locked_until", { mode: "date" }),
  departmentId: text("department_id").references(() => departments.id),
  period: text("period"),
  submittedAt: timestamp("submitted_at", { mode: "date" }),
  visibility: text("visibility").$type<"inherit" | "private" | "org">().notNull().default("inherit"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("decks_org").on(t.orgId), index("decks_owner").on(t.ownerId)]);

/**
 * The names given automatically, the only ones that may change on their own (lib/project-name.ts). A project without a row,
 * or whose title is another one by now, was named by a person. Apart from `decks` because every read of that table lists its
 * columns: with a new one there, the site would fail wherever the code runs before the migration.
 */
export const autoTitles = pgTable("auto_titles", {
  deckId: text("deck_id").primaryKey().references(() => decks.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
});

/** Per-user open and edit timestamps for project list sorting ("My projects" and "Shared with me"). */
export const deckActivity = pgTable("deck_activity", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  lastOpenedAt: timestamp("last_opened_at", { mode: "date" }),
  lastEditedAt: timestamp("last_edited_at", { mode: "date" }),
}, (t) => [primaryKey({ columns: [t.userId, t.deckId] })]);

export const deckVersions = pgTable("deck_versions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  markdown: text("markdown").notNull(),
  html: text("html").notNull(),
  slides: integer("slides").notNull().default(0),
  slideTitles: jsonb("slide_titles").$type<string[]>().notNull().default([]),
  note: text("note"),
  data: jsonb("data").$type<DeckData>(),
  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [uniqueIndex("deck_versions_deck_version").on(t.deckId, t.version)]);

export const publications = pgTable("publications", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().unique().references(() => decks.id, { onDelete: "cascade" }),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  versionId: text("version_id").notNull().references(() => deckVersions.id),
  version: integer("version").notNull(),
  passwordHash: text("password_hash"),
  expiresAt: timestamp("expires_at", { mode: "date" }),
  requireEmail: boolean("require_email").notNull().default(false),
  revokedAt: timestamp("revoked_at", { mode: "date" }),
  publishedAt: timestamp("published_at", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
});

// ---------- Tracking ----------
export const visitors = pgTable("visitors", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  publicationId: text("publication_id").notNull().references(() => publications.id, { onDelete: "cascade" }),
  vid: text("vid").notNull(), // client-generated device id
  email: text("email"),
  country: text("country"),
  city: text("city"),
  device: text("device"),
  ua: text("ua"),
  lang: text("lang"),
  visits: integer("visits").notNull().default(0),
  firstSeenAt: timestamp("first_seen_at", { mode: "date" }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [uniqueIndex("visitors_pub_vid").on(t.publicationId, t.vid)]);

export const visits = pgTable("visits", {
  id: text("id").primaryKey(), // client sid
  visitorId: text("visitor_id").notNull().references(() => visitors.id, { onDelete: "cascade" }),
  publicationId: text("publication_id").notNull().references(() => publications.id, { onDelete: "cascade" }),
  version: integer("version"),
  source: text("source"),
  lang: text("lang"),
  deckLang: text("deck_lang"),
  mode: text("mode"),
  country: text("country"),
  city: text("city"),
  device: text("device"),
  maxScroll: integer("max_scroll").notNull().default(0),
  totalDwellMs: integer("total_dwell_ms").notNull().default(0),
  startedAt: timestamp("started_at", { mode: "date" }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("visits_pub_started").on(t.publicationId, t.startedAt)]);

export const events = pgTable("events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  visitId: text("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
  publicationId: text("publication_id").notNull(),
  type: text("type").notNull(), // open | enter | leave | click | close
  slide: integer("slide"),
  dwellMs: integer("dwell_ms"),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  ts: timestamp("ts", { mode: "date" }).notNull(),
}, (t) => [index("events_pub_ts").on(t.publicationId, t.ts), index("events_visit").on(t.visitId)]);

export const notifications = pgTable("notifications", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull(),
  publicationId: text("publication_id").notNull(),
  visitorId: text("visitor_id"),
  visitId: text("visit_id"),
  kind: text("kind").notNull(), // first_open | repeat_open | click
  channel: text("channel").notNull(),
  target: text("target"),
  status: text("status").$type<"sent" | "failed" | "skipped">().notNull(),
  error: text("error"), // why it was not sent, one of lib/alert-reasons.ts; the record under "谁看了" shows it
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("notifications_pub_created").on(t.publicationId, t.createdAt)]);

// ---------- relations (for db.query) ----------
export const orgsRelations = relations(orgs, ({ many }) => ({ members: many(members), decks: many(decks) }));
export const membersRelations = relations(members, ({ one }) => ({ org: one(orgs, { fields: [members.orgId], references: [orgs.id] }), user: one(users, { fields: [members.userId], references: [users.id] }) }));
export const decksRelations = relations(decks, ({ one, many }) => ({
  org: one(orgs, { fields: [decks.orgId], references: [orgs.id] }),
  owner: one(users, { fields: [decks.ownerId], references: [users.id] }),
  publication: one(publications, { fields: [decks.id], references: [publications.deckId] }),
  versions: many(deckVersions),
}));
export const deckVersionsRelations = relations(deckVersions, ({ one }) => ({ deck: one(decks, { fields: [deckVersions.deckId], references: [decks.id] }) }));
export const publicationsRelations = relations(publications, ({ one, many }) => ({ deck: one(decks, { fields: [publications.deckId], references: [decks.id] }), visits: many(visits) }));
export const visitsRelations = relations(visits, ({ one, many }) => ({ visitor: one(visitors, { fields: [visits.visitorId], references: [visitors.id] }), publication: one(publications, { fields: [visits.publicationId], references: [publications.id] }), events: many(events) }));
export const eventsRelations = relations(events, ({ one }) => ({ visit: one(visits, { fields: [events.visitId], references: [visits.id] }) }));

export const nowSql = sql`now()`;

// ---------- Knowledge base (M3) ----------
export type FileKind = "pdf" | "xlsx" | "csv" | "pptx" | "docx" | "url" | "image" | "text";
export type PageText = { page: number; text: string; label?: string };

export const knowledgeFiles = pgTable("knowledge_files", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind").$type<FileKind>().notNull(),
  mime: text("mime"),
  size: integer("size").notNull().default(0),
  storageKey: text("storage_key"),          // key in object storage (or blobs table)
  sourceUrl: text("source_url"),            // for kind = url
  pages: jsonb("pages").$type<PageText[]>().notNull().default([]),
  pageCount: integer("page_count").notNull().default(0),
  purpose: text("purpose").$type<"knowledge" | "report">().notNull().default("knowledge"), // kind-audit:ok
  sheets: jsonb("sheets").$type<SheetCells[]>(),
  status: text("status").$type<"uploaded" | "extracting" | "ready" | "failed">().notNull().default("uploaded"),
  error: failure("error"),
  cardsExtracted: integer("cards_extracted").notNull().default(0),
  uploadedBy: text("uploaded_by").references(() => users.id),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("knowledge_files_org").on(t.orgId)]);

/** Raw bytes for environments without S3-compatible storage (local dev). */
export const blobs = pgTable("blobs", {
  key: text("key").primaryKey(),
  mime: text("mime"),
  data: text("data").notNull(), // base64
  size: integer("size").notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export type CardSource = { fileId: string; fileName?: string; page?: number; quote?: string };
export type CardField<T = string> = { value: T; source?: CardSource };
export type CardSpecs = Record<string, CardField>;

export const productCards = pgTable("product_cards", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  fileId: text("file_id").references(() => knowledgeFiles.id, { onDelete: "set null" }),
  model: text("model").notNull(),                 // SKU / model number
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  specs: jsonb("specs").$type<CardSpecs>().notNull().default({}),
  priceRange: jsonb("price_range").$type<CardField>(),
  moq: jsonb("moq").$type<CardField>(),
  certs: jsonb("certs").$type<CardField<string[]>>(),
  leadTime: jsonb("lead_time").$type<CardField>(),
  packing: jsonb("packing").$type<CardField>(),
  images: jsonb("images").$type<string[]>().notNull().default([]),
  sources: jsonb("sources").$type<CardSource[]>().notNull().default([]),
  approved: boolean("approved").notNull().default(false),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { mode: "date" }),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("product_cards_org").on(t.orgId), index("product_cards_file").on(t.fileId)]);

export const glossary = pgTable("glossary", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  term: text("term").notNull(),
  translations: jsonb("translations").$type<Record<string, string>>().notNull().default({}), // lang → fixed rendering; empty = keep as-is
  note: text("note"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [uniqueIndex("glossary_org_term").on(t.orgId, t.term)]);

// ---------- Multi-language (M3) ----------
export const deckTranslations = pgTable("deck_translations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  lang: text("lang").notNull(),
  markdown: text("markdown").notNull(),
  sourceMarkdown: text("source_markdown"), // the text it was made from; null when that is not known
  sourceVersionId: text("source_version_id"), // SOURCE_KEPT, or what versions of the site before source_markdown wrote
  stale: boolean("stale").notNull().default(false), // read only by versions of the site before source_markdown
  provider: text("provider"),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [uniqueIndex("deck_translations_deck_lang").on(t.deckId, t.lang)]);

/** Published HTML per language, snapshotted at publish time. */
export const publicationLangs = pgTable("publication_langs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  publicationId: text("publication_id").notNull().references(() => publications.id, { onDelete: "cascade" }),
  lang: text("lang").notNull(),
  html: text("html").notNull(),
  version: integer("version").notNull(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [uniqueIndex("publication_langs_pub_lang").on(t.publicationId, t.lang)]);

/** AI generation runs (brief, selected cards, result) for auditability. */
export const generations = pgTable("generations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull(),
  deckId: text("deck_id"),
  userId: text("user_id"),
  kind: text("kind").$type<"generate" | "revise" | "translate" | "extract" | "shortlist" | "report" | "page" | "image">().notNull(), // kind-audit:ok
  input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
  model: text("model"),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  /** of the input tokens: read from the provider's cache, and stored in it. null when the provider did not say */
  cacheReadTokens: integer("cache_read_tokens"),
  cacheWriteTokens: integer("cache_write_tokens"),
  /** what the provider charged for the run, in millionths of a US dollar; null when it did not say */
  costMicros: integer("cost_micros"),
  durationMs: integer("duration_ms"),
  status: text("status").$type<"ok" | "failed">().notNull(),
  error: failure("error"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("generations_org_created").on(t.orgId, t.createdAt)]);

// ---------- Report studio ----------
export const departments = pgTable("departments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  cadence: text("cadence").$type<"weekly" | "monthly" | "quarterly">().notNull().default("weekly"),
  sortOrder: integer("sort_order").notNull().default(0),
  archivedAt: timestamp("archived_at", { mode: "date" }),
}, (t) => [index("departments_org").on(t.orgId)]);

export const departmentMembers = pgTable("department_members", {
  departmentId: text("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").$type<"lead" | "member">().notNull().default("member"),
}, (t) => [primaryKey({ columns: [t.departmentId, t.userId] })]);

export const spaceSettings = pgTable("space_settings", {
  departmentId: text("department_id").primaryKey().references(() => departments.id, { onDelete: "cascade" }),
  defaultMemberLevel: text("default_member_level").$type<Level>().notNull().default("view"),
  allowExternalShare: boolean("allow_external_share").notNull().default(true),
  allowDownload: boolean("allow_download").notNull().default(true),
  watermark: boolean("watermark").notNull().default(false),
});

export const deckPermissions = pgTable("deck_permissions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  principalKind: text("principal_kind").$type<"user" | "department" | "role">().notNull(),
  principalId: text("principal_id").notNull(),
  level: text("level").$type<Level>().notNull(),
}, (t) => [index("deck_permissions_deck").on(t.deckId), uniqueIndex("deck_permissions_principal").on(t.deckId, t.principalKind, t.principalId)]);

/**
 * A member's access token for the Claude connector. Only the SHA-256 of the token is stored; `prefix` is its first
 * characters, enough to tell tokens apart in a list. It acts as that member of that org, and stops when they leave it.
 */
export const apiTokens = pgTable("api_tokens", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  orgId: text("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  hash: text("hash").notNull().unique(),
  prefix: text("prefix").notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { mode: "date" }),
  revokedAt: timestamp("revoked_at", { mode: "date" }),
}, (t) => [index("api_tokens_user").on(t.userId)]);

/**
 * An AI app that a member let in by signing in (lib/connect). It ends with the membership (cascade) and with the password it was
 * made under: at another `sessionVersion` it is over, as a sign-in is (currentUser).
 */
export const connections = pgTable("connections", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  memberId: text("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
  sessionVersion: integer("session_version").notNull(),
  /** the app's address, which is its name for itself, and what people call it */
  clientId: text("client_id").notNull(),
  app: text("app").notNull(),
  /** the address its tokens work at */
  resource: text("resource").notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { mode: "date" }),
}, (t) => [index("connections_member").on(t.memberId)]);

/** What a connection is recognised by. Only hashes: the secrets themselves are given to the app and kept nowhere. */
export const connectionSecrets = pgTable("connection_secrets", {
  hash: text("hash").primaryKey(),
  connectionId: text("connection_id").notNull().references(() => connections.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"code" | "access" | "refresh">().notNull(),
  expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
  usedAt: timestamp("used_at", { mode: "date" }),
  /** codes only: where the code was sent, and the PKCE challenge it was asked for with */
  redirectUri: text("redirect_uri"),
  challenge: text("challenge"),
}, (t) => [index("connection_secrets_connection").on(t.connectionId), index("connection_secrets_expires").on(t.expiresAt)]);

export const deckSources = pgTable("deck_sources", {
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  fileId: text("file_id").notNull().references(() => knowledgeFiles.id, { onDelete: "cascade" }),
  addedAt: timestamp("added_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.deckId, t.fileId] })]);

export const deckValues = pgTable("deck_values", {
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  data: jsonb("data").$type<DeckValue>().notNull(),
}, (t) => [primaryKey({ columns: [t.deckId, t.key] })]);

export const deckCharts = pgTable("deck_charts", {
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  data: jsonb("data").$type<DeckChart>().notNull(),
}, (t) => [primaryKey({ columns: [t.deckId, t.key] })]);

export const deckMessages = pgTable("deck_messages", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  attachments: jsonb("attachments").$type<string[]>().notNull().default([]),
  slideIndex: integer("slide_index"),
  /** assistant turns: notes from verification and merging, shown under the reply */
  notices: jsonb("notices").$type<string[]>(),
  /** user turns that were paid for: how much was read and written; what it took is in the ledger */
  work: jsonb("work").$type<Work>(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("deck_messages_deck_created").on(t.deckId, t.createdAt)]);

export const pageImages = pgTable("page_images", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orgId: text("org_id").notNull(),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  /** R2 object key */
  key: text("key").notNull(),
  mime: text("mime").notNull(),
  source: text("source").$type<"upload" | "ai">().notNull(),
  prompt: text("prompt"),
  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("page_images_org_created").on(t.orgId, t.createdAt), index("page_images_deck").on(t.deckId)]);

/** A reader's answers to a free page's questions; every submission is kept, the newest per name counts. */
export const pageResponses = pgTable("page_responses", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  /** the published version the reader answered */
  version: integer("version").notNull(),
  name: text("name").notNull(),
  answers: jsonb("answers").$type<Answers>().notNull(),
  ipHash: text("ip_hash").notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("page_responses_deck_created").on(t.deckId, t.createdAt)]);
