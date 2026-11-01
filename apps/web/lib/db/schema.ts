import {
  pgTable, text, timestamp, integer, boolean, jsonb, primaryKey, uniqueIndex, index, bigserial,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";
import { relations, sql } from "drizzle-orm";

// ---------- Auth.js tables ----------
export const users = pgTable("users", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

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
export type Brand = { companyName?: string; primary?: string; secondary?: string; logoUrl?: string; website?: string; whatsapp?: string };
export type OrgSettings = { repeatNotifyMinutes?: number; defaultLang?: string; defaultTheme?: "vault" | "light" | "dark" };

export const orgs = pgTable("orgs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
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
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export type ChannelConfig = { webhook?: string; email?: string };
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
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("decks_org").on(t.orgId), index("decks_owner").on(t.ownerId)]);

export const deckVersions = pgTable("deck_versions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  markdown: text("markdown").notNull(),
  html: text("html").notNull(),
  slides: integer("slides").notNull().default(0),
  slideTitles: jsonb("slide_titles").$type<string[]>().notNull().default([]),
  note: text("note"),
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
  error: text("error"),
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
