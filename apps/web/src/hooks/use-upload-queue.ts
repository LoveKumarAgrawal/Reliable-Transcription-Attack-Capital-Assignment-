import { useCallback, useEffect, useState } from "react";

import { type QueuedChunk, uploadQueue } from "@/lib/upload-queue";

export function useUploadQueue() {
  const [chunks, setChunks] = useState<QueuedChunk[]>([]);

  useEffect(() => {
    return uploadQueue.subscribe(setChunks);
  }, []);

  const stats = uploadQueue.getStats();

  const retryFailed = useCallback(() => {
    uploadQueue.retryFailed();
  }, []);

  const clearCompleted = useCallback(() => {
    uploadQueue.clearCompleted();
  }, []);

  return {
    queuedChunks: chunks,
    stats,
    retryFailed,
    clearCompleted,
  };
}
