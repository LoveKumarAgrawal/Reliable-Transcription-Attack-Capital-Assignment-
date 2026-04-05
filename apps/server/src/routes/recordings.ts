import { db } from "@my-better-t-app/db";
import { chunks, recordings } from "@my-better-t-app/db/schema";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";

import { existsInS3, uploadToS3 } from "../s3";

const recordingsRouter = new Hono();

// Create a new recording session
recordingsRouter.post("/", async (c) => {
  const body = await c.req.json<{ source: "mic" | "upload"; filename?: string }>();

  const [recording] = await db
    .insert(recordings)
    .values({
      source: body.source,
      filename: body.filename,
    })
    .returning();

  return c.json({ recording });
});

// Get a single recording with its chunks
recordingsRouter.get("/:id", async (c) => {
  const id = c.req.param("id");

  const recording = await db.query.recordings.findFirst({
    where: eq(recordings.id, id),
  });

  if (!recording) {
    return c.json({ error: "Recording not found" }, 404);
  }

  const recordingChunks = await db.query.chunks.findMany({
    where: eq(chunks.recordingId, id),
    orderBy: (ch, { asc }) => [asc(ch.chunkIndex)],
  });

  return c.json({ recording, chunks: recordingChunks });
});

// Finalize a recording (mark as complete)
recordingsRouter.post("/:id/finalize", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ totalChunks: number }>();

  const [updated] = await db
    .update(recordings)
    .set({
      totalChunks: body.totalChunks,
      isFinalized: true,
      updatedAt: new Date(),
    })
    .where(eq(recordings.id, id))
    .returning();

  if (!updated) {
    return c.json({ error: "Recording not found" }, 404);
  }

  return c.json({ recording: updated });
});

// List all recordings
recordingsRouter.get("/", async (c) => {
  const allRecordings = await db.query.recordings.findMany({
    orderBy: (r, { desc }) => [desc(r.createdAt)],
  });

  return c.json({ recordings: allRecordings });
});

// Reconcile: check all acknowledged chunks actually exist in S3
recordingsRouter.post("/:id/reconcile", async (c) => {
  const id = c.req.param("id");

  const ackedChunks = await db.query.chunks.findMany({
    where: and(eq(chunks.recordingId, id), eq(chunks.status, "acknowledged")),
  });

  const missing: string[] = [];

  for (const chunk of ackedChunks) {
    const exists = await existsInS3(chunk.bucketKey);
    if (!exists) {
      missing.push(chunk.id);
      // Mark as pending so the client can re-upload from OPFS
      await db
        .update(chunks)
        .set({ status: "pending", errorMessage: "Missing from bucket — needs re-upload" })
        .where(eq(chunks.id, chunk.id));
    }
  }

  return c.json({
    totalChecked: ackedChunks.length,
    missingCount: missing.length,
    missingChunkIds: missing,
  });
});

export { recordingsRouter };
