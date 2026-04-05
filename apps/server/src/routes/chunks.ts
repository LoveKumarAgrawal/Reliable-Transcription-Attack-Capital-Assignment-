import { db } from "@my-better-t-app/db";
import { chunks, recordings, transcriptions } from "@my-better-t-app/db/schema";
import { and, count, eq } from "drizzle-orm";
import { Hono } from "hono";

import { existsInS3, uploadToS3 } from "../s3";
import { isRetryableError, transcribeAudio } from "../transcription";
import { getFromS3 } from "../s3";

const chunksRouter = new Hono();

/**
 * Trigger transcription for a chunk asynchronously.
 * This doesn't block the upload response.
 */
async function triggerTranscription(chunkId: string): Promise<void> {
  const chunk = await db.query.chunks.findFirst({
    where: eq(chunks.id, chunkId),
  });

  if (!chunk) {
    throw new Error("Chunk not found");
  }

  // Check if transcription already exists
  let transcription = await db.query.transcriptions.findFirst({
    where: eq(transcriptions.chunkId, chunkId),
  });

  // If already completed, skip
  if (transcription?.status === "completed") {
    return;
  }

  // Create transcription record if doesn't exist
  if (!transcription) {
    [transcription] = await db
      .insert(transcriptions)
      .values({
        chunkId,
        recordingId: chunk.recordingId,
        status: "pending",
      })
      .returning();
    
    if (!transcription) {
      throw new Error("Failed to create transcription record");
    }
  }

  // Process the transcription
  try {
    await db
      .update(transcriptions)
      .set({
        status: "processing",
        startedAt: new Date(),
      })
      .where(eq(transcriptions.id, transcription.id));

    const audioBuffer = await getFromS3(chunk.bucketKey);
    if (!audioBuffer) {
      throw new Error("Chunk not found in S3 bucket");
    }

    // Check if chunk is too short for Whisper (< 0.1 seconds = 100ms)
    if (chunk.durationMs && chunk.durationMs < 100) {
      // Mark as completed with empty text - too short to transcribe
      await db
        .update(transcriptions)
        .set({
          status: "completed",
          text: "",
          language: "en",
          durationMs: chunk.durationMs,
          completedAt: new Date(),
          errorMessage: "Chunk too short for transcription (< 0.1s)",
        })
        .where(eq(transcriptions.id, transcription.id));
      return;
    }

    const result = await transcribeAudio(
      audioBuffer,
      `${chunk.recordingId}_${chunk.chunkIndex}.wav`,
    );

    await db
      .update(transcriptions)
      .set({
        status: "completed",
        text: result.text,
        language: result.language,
        durationMs: result.duration ? Math.round(result.duration * 1000) : null,
        completedAt: new Date(),
        errorMessage: null,
      })
      .where(eq(transcriptions.id, transcription.id));
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    const retryable = error instanceof Error && isRetryableError(error);

    await db
      .update(transcriptions)
      .set({
        status: retryable ? "pending" : "failed",
        retryCount: transcription.retryCount + 1,
        errorMessage,
      })
      .where(eq(transcriptions.id, transcription.id));

    // Log but don't throw - we don't want to block chunk uploads
    console.error(`Transcription failed for chunk ${chunkId}:`, errorMessage);
  }
}

async function updateCompletedCount(recordingId: string): Promise<void> {
  const [result] = await db
    .select({ value: count() })
    .from(chunks)
    .where(and(eq(chunks.recordingId, recordingId), eq(chunks.status, "acknowledged")));

  await db
    .update(recordings)
    .set({
      completedChunks: result?.value ?? 0,
      updatedAt: new Date(),
    })
    .where(eq(recordings.id, recordingId));
}

// Upload a single chunk — the core reliability endpoint
chunksRouter.post("/upload", async (c) => {
  const formData = await c.req.formData();
  const recordingId = formData.get("recordingId") as string;
  const chunkIndex = Number(formData.get("chunkIndex"));
  const file = formData.get("chunk") as File;
  const checksum = formData.get("checksum") as string | null;
  const durationMs = Number(formData.get("durationMs") || 0);

  if (!recordingId || Number.isNaN(chunkIndex) || !file) {
    return c.json({ error: "Missing required fields: recordingId, chunkIndex, chunk" }, 400);
  }

  const bucketKey = `${recordingId}/${String(chunkIndex).padStart(6, "0")}.wav`;

  // Check for idempotency — if already acknowledged, skip
  const existing = await db.query.chunks.findFirst({
    where: and(eq(chunks.recordingId, recordingId), eq(chunks.chunkIndex, chunkIndex)),
  });

  if (existing?.status === "acknowledged") {
    return c.json({
      chunk: existing,
      message: "Already acknowledged",
      alreadyExists: true,
    });
  }

  const buffer = new Uint8Array(await file.arrayBuffer());

  try {
    // Step 1: Upload to S3 bucket
    await uploadToS3(bucketKey, buffer, "audio/wav");

    // Step 2: Verify the upload actually landed
    const verified = await existsInS3(bucketKey);
    if (!verified) {
      throw new Error("Upload verification failed — chunk not found in bucket after upload");
    }

    // Step 3: Write the ack to the database (only after bucket confirms)
    if (existing) {
      const [updated] = await db
        .update(chunks)
        .set({
          status: "acknowledged",
          sizeBytes: buffer.length,
          durationMs,
          checksum: checksum ?? undefined,
          uploadedAt: new Date(),
          acknowledgedAt: new Date(),
          errorMessage: null,
        })
        .where(eq(chunks.id, existing.id))
        .returning();

      // Update recording's completed chunk count
      await updateCompletedCount(recordingId);

      // Trigger transcription for re-uploaded chunk
      if (updated) {
        void triggerTranscription(updated.id).catch((err: unknown) => {
          const errorMsg = err instanceof Error ? err.message : "Unknown error";
          console.error(`Failed to trigger transcription for re-uploaded chunk ${updated.id}:`, errorMsg);
        });
      }

      return c.json({ chunk: updated, message: "Re-uploaded and acknowledged" });
    }

    const [inserted] = await db
      .insert(chunks)
      .values({
        recordingId,
        chunkIndex,
        bucketKey,
        status: "acknowledged",
        sizeBytes: buffer.length,
        durationMs,
        checksum: checksum ?? undefined,
        uploadedAt: new Date(),
        acknowledgedAt: new Date(),
      })
      .returning();

    // Update recording's completed chunk count
    await updateCompletedCount(recordingId);

    // Trigger transcription asynchronously (don't wait for it)
    if (inserted) {
      void triggerTranscription(inserted.id).catch((err: unknown) => {
        const errorMsg = err instanceof Error ? err.message : "Unknown error";
        console.error(`Failed to trigger transcription for chunk ${inserted.id}:`, errorMsg);
      });
    }

    return c.json({ chunk: inserted, message: "Uploaded and acknowledged" });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Unknown upload error";

    // Record the failure so we can retry
    if (existing) {
      await db
        .update(chunks)
        .set({
          status: "failed",
          retryCount: existing.retryCount + 1,
          errorMessage,
        })
        .where(eq(chunks.id, existing.id));
    } else {
      await db.insert(chunks).values({
        recordingId,
        chunkIndex,
        bucketKey,
        status: "failed",
        sizeBytes: buffer.length,
        durationMs,
        errorMessage,
      });
    }

    return c.json({ error: errorMessage }, 500);
  }
});

// Get status of a specific chunk
chunksRouter.get("/status/:recordingId/:chunkIndex", async (c) => {
  const recordingId = c.req.param("recordingId");
  const chunkIndex = Number(c.req.param("chunkIndex"));

  const chunk = await db.query.chunks.findFirst({
    where: and(eq(chunks.recordingId, recordingId), eq(chunks.chunkIndex, chunkIndex)),
  });

  if (!chunk) {
    return c.json({ status: "not_found" });
  }

  return c.json({ chunk });
});

// Get all pending/failed chunks for a recording (for client reconciliation)
chunksRouter.get("/pending/:recordingId", async (c) => {
  const recordingId = c.req.param("recordingId");

  const pendingChunks = await db.query.chunks.findMany({
    where: and(
      eq(chunks.recordingId, recordingId),
      eq(chunks.status, "pending"),
    ),
    orderBy: (ch, { asc }) => [asc(ch.chunkIndex)],
  });

  const failedChunks = await db.query.chunks.findMany({
    where: and(
      eq(chunks.recordingId, recordingId),
      eq(chunks.status, "failed"),
    ),
    orderBy: (ch, { asc }) => [asc(ch.chunkIndex)],
  });

  return c.json({ pending: pendingChunks, failed: failedChunks });
});

export { chunksRouter };
