import {
  boolean,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const recordingSourceEnum = pgEnum("recording_source", ["mic", "upload"]);

export const recordings = pgTable("recordings", {
  id: uuid("id").defaultRandom().primaryKey(),
  source: recordingSourceEnum("source").notNull(),
  filename: varchar("filename", { length: 512 }),
  totalChunks: integer("total_chunks").default(0).notNull(),
  completedChunks: integer("completed_chunks").default(0).notNull(),
  isFinalized: boolean("is_finalized").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const chunkStatusEnum = pgEnum("chunk_status", [
  "pending",
  "uploaded",
  "acknowledged",
  "failed",
]);

export const chunks = pgTable("chunks", {
  id: uuid("id").defaultRandom().primaryKey(),
  recordingId: uuid("recording_id")
    .references(() => recordings.id, { onDelete: "cascade" })
    .notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  bucketKey: varchar("bucket_key", { length: 1024 }).notNull(),
  status: chunkStatusEnum("status").default("pending").notNull(),
  sizeBytes: integer("size_bytes").default(0).notNull(),
  durationMs: integer("duration_ms").default(0).notNull(),
  checksum: varchar("checksum", { length: 128 }),
  uploadedAt: timestamp("uploaded_at"),
  acknowledgedAt: timestamp("acknowledged_at"),
  retryCount: integer("retry_count").default(0).notNull(),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const transcriptionStatusEnum = pgEnum("transcription_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const transcriptions = pgTable("transcriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  chunkId: uuid("chunk_id")
    .references(() => chunks.id, { onDelete: "cascade" })
    .notNull()
    .unique(),
  recordingId: uuid("recording_id")
    .references(() => recordings.id, { onDelete: "cascade" })
    .notNull(),
  status: transcriptionStatusEnum("status").default("pending").notNull(),
  text: text("text"),
  language: varchar("language", { length: 10 }),
  confidence: integer("confidence"),
  durationMs: integer("duration_ms"),
  retryCount: integer("retry_count").default(0).notNull(),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
