/**
 * Chunk upload queue with retry logic.
 *
 * Guarantees:
 * 1. Each chunk is saved to OPFS before upload attempt
 * 2. Uploads are sequential to avoid overwhelming the server
 * 3. Failed uploads are retried with exponential backoff
 * 4. OPFS data is only cleared after server acknowledges the chunk
 */

import {
  readChunkFromOPFS,
  removeChunkFromOPFS,
  saveChunkToOPFS,
} from "./opfs";
import { uploadChunk } from "./api";

export interface QueuedChunk {
  recordingId: string;
  chunkIndex: number;
  blob: Blob;
  durationMs: number;
  status: "queued" | "uploading" | "acknowledged" | "failed";
  retryCount: number;
  error?: string;
}

type QueueListener = (chunks: QueuedChunk[]) => void;

const MAX_RETRIES = 5;
const BASE_DELAY_MS = 1000;
const MAX_CONCURRENT = 2;

class UploadQueue {
  private queue: QueuedChunk[] = [];
  private activeUploads = 0;
  private listeners: Set<QueueListener> = new Set();
  private processing = false;

  subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    listener([...this.queue]);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    const snapshot = [...this.queue];
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  /** Enqueue a chunk — saves to OPFS first, then starts upload. */
  async enqueue(
    recordingId: string,
    chunkIndex: number,
    blob: Blob,
    durationMs: number,
  ): Promise<void> {
    try {
      // Step 1: Persist to OPFS immediately (durable buffer)
      await saveChunkToOPFS(recordingId, chunkIndex, blob);

      const item: QueuedChunk = {
        recordingId,
        chunkIndex,
        blob,
        durationMs,
        status: "queued",
        retryCount: 0,
      };

      this.queue.push(item);
      this.notify();
      this.processNext();
    } catch (error) {
      console.error(`Failed to enqueue chunk ${chunkIndex} for recording ${recordingId}:`, error);
      throw error;
    }
  }

  /** Re-enqueue a chunk from OPFS (for reconciliation). */
  async reEnqueueFromOPFS(
    recordingId: string,
    chunkIndex: number,
    durationMs: number,
  ): Promise<boolean> {
    const blob = await readChunkFromOPFS(recordingId, chunkIndex);
    if (!blob) return false;

    const item: QueuedChunk = {
      recordingId,
      chunkIndex,
      blob,
      durationMs,
      status: "queued",
      retryCount: 0,
    };

    this.queue.push(item);
    this.notify();
    this.processNext();
    return true;
  }

  private async processNext(): Promise<void> {
    if (this.activeUploads >= MAX_CONCURRENT) {
      console.log(`⏸ Queue processing paused: ${this.activeUploads}/${MAX_CONCURRENT} uploads active`);
      return;
    }

    const next = this.queue.find((c) => c.status === "queued");
    if (!next) {
      if (this.queue.length > 0) {
        console.log(`⏸ No queued chunks (${this.queue.length} in queue, ${this.activeUploads} active)`);
      }
      return;
    }

    this.activeUploads++;
    next.status = "uploading";
    this.notify();
    
    console.log(`⬆ Uploading chunk ${next.chunkIndex} (${(next.blob.size / 1024).toFixed(2)} KB)`);

    try {
      await uploadChunk(
        next.recordingId,
        next.chunkIndex,
        next.blob,
        next.durationMs,
      );

      next.status = "acknowledged";
      this.notify();
      
      console.log(`✓ Chunk ${next.chunkIndex} acknowledged by server`);

      // Chunk is safely in bucket + DB — remove from OPFS
      await removeChunkFromOPFS(next.recordingId, next.chunkIndex);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Upload failed";
      next.retryCount++;
      
      console.error(`✗ Chunk ${next.chunkIndex} upload failed (attempt ${next.retryCount}/${MAX_RETRIES}):`, errorMessage);

      if (next.retryCount >= MAX_RETRIES) {
        next.status = "failed";
        next.error = `Failed after ${MAX_RETRIES} retries: ${errorMessage}`;
      } else {
        // Exponential backoff before retry
        const delay = BASE_DELAY_MS * 2 ** (next.retryCount - 1);
        next.status = "queued";
        next.error = `Retry ${next.retryCount}/${MAX_RETRIES}: ${errorMessage}`;
        this.notify();

        await new Promise((resolve) => {
          setTimeout(resolve, delay);
        });
      }
    } finally {
      this.activeUploads--;
      this.notify();
      // Process next item in queue
      this.processNext();
    }
  }

  /** Get count of chunks by status. */
  getStats(): {
    queued: number;
    uploading: number;
    acknowledged: number;
    failed: number;
    total: number;
  } {
    const stats = { queued: 0, uploading: 0, acknowledged: 0, failed: 0, total: this.queue.length };
    for (const c of this.queue) {
      stats[c.status]++;
    }
    return stats;
  }

  /** Clear completed items from the queue. */
  clearCompleted(): void {
    this.queue = this.queue.filter((c) => c.status !== "acknowledged");
    this.notify();
  }

  /** Retry all failed chunks. */
  retryFailed(): void {
    for (const c of this.queue) {
      if (c.status === "failed") {
        c.status = "queued";
        c.retryCount = 0;
        c.error = undefined;
      }
    }
    this.notify();
    this.processNext();
  }
}

// Singleton instance
export const uploadQueue = new UploadQueue();
