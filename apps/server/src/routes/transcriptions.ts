import { db } from "@my-better-t-app/db";
import { chunks, transcriptions } from "@my-better-t-app/db/schema";
import { and, eq, or } from "drizzle-orm";
import { Hono } from "hono";

import { getFromS3 } from "../s3";
import { isRetryableError, transcribeAudio } from "../transcription";

const transcriptionRouter = new Hono();

const MAX_RETRIES = 3;

/**
 * Process a single chunk for transcription.
 * Called automatically when a chunk is acknowledged, or manually for retries.
 */
transcriptionRouter.post("/process/:chunkId", async (c) => {
  const chunkId = c.req.param("chunkId");

  // Get the chunk
  const chunk = await db.query.chunks.findFirst({
    where: eq(chunks.id, chunkId),
  });

  if (!chunk) {
    return c.json({ error: "Chunk not found" }, 404);
  }

  if (chunk.status !== "acknowledged") {
    return c.json({ error: "Chunk not acknowledged yet" }, 400);
  }

  // Check if transcription already exists
  let transcription = await db.query.transcriptions.findFirst({
    where: eq(transcriptions.chunkId, chunkId),
  });

  // If already completed, return existing
  if (transcription?.status === "completed") {
    return c.json({
      transcription,
      message: "Already transcribed",
    });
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
  }

  // At this point transcription is guaranteed to exist
  if (!transcription) {
    return c.json({ error: "Failed to create transcription record" }, 500);
  }

  // Check retry limit
  if (transcription.retryCount >= MAX_RETRIES) {
    return c.json({
      error: `Max retries (${MAX_RETRIES}) exceeded`,
      transcription,
    }, 429);
  }

  try {
    // Mark as processing
    await db
      .update(transcriptions)
      .set({
        status: "processing",
        startedAt: new Date(),
      })
      .where(eq(transcriptions.id, transcription.id));

    // Get audio from S3
    const audioBuffer = await getFromS3(chunk.bucketKey);
    if (!audioBuffer) {
      throw new Error("Chunk not found in S3 bucket");
    }

    // Check if chunk is too short for Whisper (< 0.1 seconds = 100ms)
    if (chunk.durationMs && chunk.durationMs < 100) {
      // Mark as completed with empty text - too short to transcribe
      const [updated] = await db
        .update(transcriptions)
        .set({
          status: "completed",
          text: "",
          language: "en",
          durationMs: chunk.durationMs,
          completedAt: new Date(),
          errorMessage: "Chunk too short for transcription (< 0.1s)",
        })
        .where(eq(transcriptions.id, transcription.id))
        .returning();

      return c.json({
        transcription: updated,
        message: "Chunk too short, marked as completed",
      });
    }

    // Transcribe using Whisper
    const result = await transcribeAudio(
      audioBuffer,
      `${chunk.recordingId}_${chunk.chunkIndex}.wav`,
    );

    // Update with success
    const [updated] = await db
      .update(transcriptions)
      .set({
        status: "completed",
        text: result.text,
        language: result.language,
        durationMs: result.duration ? Math.round(result.duration * 1000) : null,
        completedAt: new Date(),
        errorMessage: null,
      })
      .where(eq(transcriptions.id, transcription.id))
      .returning();

    return c.json({
      transcription: updated,
      message: "Transcription completed",
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    
    // If audio is too short, mark as completed with empty text instead of retrying
    if (errorMessage.toLowerCase().includes("too short")) {
      const [updated] = await db
        .update(transcriptions)
        .set({
          status: "completed",
          text: "",
          completedAt: new Date(),
          errorMessage: "Chunk too short for transcription",
        })
        .where(eq(transcriptions.id, transcription.id))
        .returning();
      
      return c.json({
        transcription: updated,
        message: "Chunk too short, marked as completed",
      });
    }

    const retryable = error instanceof Error && isRetryableError(error);

    await db
      .update(transcriptions)
      .set({
        status: retryable ? "pending" : "failed",
        retryCount: transcription.retryCount + 1,
        errorMessage,
      })
      .where(eq(transcriptions.id, transcription.id));

    return c.json(
      {
        error: errorMessage,
        retryable,
        retryCount: transcription.retryCount + 1,
      },
      500,
    );
  }
});

/**
 * Get transcription status for a chunk.
 */
transcriptionRouter.get("/status/:chunkId", async (c) => {
  const chunkId = c.req.param("chunkId");

  const transcription = await db.query.transcriptions.findFirst({
    where: eq(transcriptions.chunkId, chunkId),
  });

  if (!transcription) {
    return c.json({ status: "not_started" });
  }

  return c.json({ transcription });
});

/**
 * Get all transcriptions for a recording, ordered by chunk index.
 */
transcriptionRouter.get("/recording/:recordingId", async (c) => {
  const recordingId = c.req.param("recordingId");

  const results = await db
    .select({
      chunkIndex: chunks.chunkIndex,
      transcription: transcriptions,
    })
    .from(transcriptions)
    .innerJoin(chunks, eq(transcriptions.chunkId, chunks.id))
    .where(eq(transcriptions.recordingId, recordingId))
    .orderBy(chunks.chunkIndex);

  // Combine all completed transcriptions in order
  const fullText = results
    .filter((r) => r.transcription.status === "completed" && r.transcription.text)
    .map((r) => r.transcription.text)
    .join(" ");

  const stats = {
    total: results.length,
    completed: results.filter((r) => r.transcription.status === "completed").length,
    pending: results.filter((r) => r.transcription.status === "pending").length,
    processing: results.filter((r) => r.transcription.status === "processing").length,
    failed: results.filter((r) => r.transcription.status === "failed").length,
  };

  return c.json({
    transcriptions: results,
    fullText,
    stats,
  });
});

/**
 * Retry all failed/pending transcriptions for a recording.
 * This will re-trigger stuck transcriptions.
 */
transcriptionRouter.post("/recording/:recordingId/retry", async (c) => {
  const recordingId = c.req.param("recordingId");

  // Find all failed AND stuck pending transcriptions
  const toRetry = await db.query.transcriptions.findMany({
    where: and(
      eq(transcriptions.recordingId, recordingId),
      or(
        eq(transcriptions.status, "failed"),
        eq(transcriptions.status, "pending")
      )
    ),
  });

  let retriggered = 0;

  // Trigger each one asynchronously
  for (const trans of toRetry) {
    // Reset to pending first
    await db
      .update(transcriptions)
      .set({
        status: "pending",
        errorMessage: null,
      })
      .where(eq(transcriptions.id, trans.id));

    // Trigger processing in background
    void processTranscription(trans.chunkId).catch((err) => {
      console.error(`Failed to process transcription ${trans.id}:`, err);
    });
    
    retriggered++;
  }

  return c.json({
    message: `Retriggered ${retriggered} transcriptions`,
    retriggered,
  });
});

/**
 * Helper function to process a transcription (extracted for reuse).
 */
async function processTranscription(chunkId: string): Promise<void> {
  const chunk = await db.query.chunks.findFirst({
    where: eq(chunks.id, chunkId),
  });

  if (!chunk) {
    throw new Error("Chunk not found");
  }

  let transcription = await db.query.transcriptions.findFirst({
    where: eq(transcriptions.chunkId, chunkId),
  });

  if (!transcription) {
    [transcription] = await db
      .insert(transcriptions)
      .values({
        chunkId,
        recordingId: chunk.recordingId,
        status: "pending",
      })
      .returning();
  }

  if (!transcription) {
    throw new Error("Failed to create transcription");
  }

  // Skip if already completed
  if (transcription.status === "completed") {
    return;
  }

  // Check retry limit
  if (transcription.retryCount >= 3) {
    return;
  }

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
    
    // If audio is too short, mark as completed with empty text instead of retrying
    if (errorMessage.toLowerCase().includes("too short")) {
      await db
        .update(transcriptions)
        .set({
          status: "completed",
          text: "",
          completedAt: new Date(),
          errorMessage: "Chunk too short for transcription",
        })
        .where(eq(transcriptions.id, transcription.id));
      return; // Don't throw - this is a successful completion
    }

    const retryable = error instanceof Error && isRetryableError(error);

    await db
      .update(transcriptions)
      .set({
        status: retryable ? "pending" : "failed",
        retryCount: transcription.retryCount + 1,
        errorMessage,
      })
      .where(eq(transcriptions.id, transcription.id));

    throw error;
  }
}

/**
 * Process all pending transcriptions for a recording.
 * This is the main "kick off transcription" endpoint.
 */
transcriptionRouter.post("/recording/:recordingId/process-all", async (c) => {
  const recordingId = c.req.param("recordingId");

  // Get all acknowledged chunks for this recording
  const acknowledgedChunks = await db.query.chunks.findMany({
    where: and(eq(chunks.recordingId, recordingId), eq(chunks.status, "acknowledged")),
    orderBy: (ch, { asc }) => [asc(ch.chunkIndex)],
  });

  if (acknowledgedChunks.length === 0) {
    return c.json({ error: "No acknowledged chunks found" }, 404);
  }

  // Create transcription records for any chunks that don't have them
  for (const chunk of acknowledgedChunks) {
    const existing = await db.query.transcriptions.findFirst({
      where: eq(transcriptions.chunkId, chunk.id),
    });

    if (!existing) {
      await db.insert(transcriptions).values({
        chunkId: chunk.id,
        recordingId: chunk.recordingId,
        status: "pending",
      });
    }
  }

  return c.json({
    message: `Queued ${acknowledgedChunks.length} chunks for transcription`,
    totalChunks: acknowledgedChunks.length,
  });
});

export { transcriptionRouter };
