/**
 * OPFS (Origin Private File System) storage layer.
 *
 * Provides a durable client-side buffer for audio chunks.
 * Chunks are persisted to OPFS *before* any network call,
 * ensuring nothing is lost if the tab closes or network drops.
 * Chunks are only cleared after bucket + DB are confirmed in sync.
 */

const ROOT_DIR_NAME = "audio-chunks";

async function getRootDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(ROOT_DIR_NAME, { create: true });
}

async function getRecordingDir(recordingId: string): Promise<FileSystemDirectoryHandle> {
  const root = await getRootDir();
  return root.getDirectoryHandle(recordingId, { create: true });
}

/** Save a chunk blob to OPFS. Must be called before upload. */
export async function saveChunkToOPFS(
  recordingId: string,
  chunkIndex: number,
  blob: Blob,
): Promise<void> {
  try {
    if (!isOPFSAvailable()) {
      throw new Error("OPFS is not available in this browser");
    }
    
    const dir = await getRecordingDir(recordingId);
    const filename = `${String(chunkIndex).padStart(6, "0")}.wav`;
    const fileHandle = await dir.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    
    console.log(`✓ Saved chunk ${chunkIndex} to OPFS (${(blob.size / 1024).toFixed(2)} KB)`);
  } catch (error) {
    console.error(`✗ Failed to save chunk ${chunkIndex} to OPFS:`, error);
    throw error;
  }
}

/** Read a chunk from OPFS. Used for re-upload during reconciliation. */
export async function readChunkFromOPFS(
  recordingId: string,
  chunkIndex: number,
): Promise<Blob | null> {
  try {
    const dir = await getRecordingDir(recordingId);
    const filename = `${String(chunkIndex).padStart(6, "0")}.wav`;
    const fileHandle = await dir.getFileHandle(filename);
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

/** Remove a single chunk after it's confirmed in both bucket and DB. */
export async function removeChunkFromOPFS(
  recordingId: string,
  chunkIndex: number,
): Promise<void> {
  try {
    const dir = await getRecordingDir(recordingId);
    const filename = `${String(chunkIndex).padStart(6, "0")}.wav`;
    await dir.removeEntry(filename);
  } catch {
    // File may already be removed — ignore
  }
}

/** Remove all chunks for a recording. */
export async function clearRecordingFromOPFS(recordingId: string): Promise<void> {
  try {
    const root = await getRootDir();
    await root.removeEntry(recordingId, { recursive: true });
  } catch {
    // Directory may not exist — ignore
  }
}

/** List all chunk indices stored in OPFS for a recording. */
export async function listOPFSChunks(recordingId: string): Promise<number[]> {
  try {
    const dir = await getRecordingDir(recordingId);
    const indices: number[] = [];
    for await (const name of (dir as unknown as AsyncIterable<string>)) {
      if (typeof name === "string" && name.endsWith(".wav")) {
        indices.push(Number.parseInt(name.replace(".wav", ""), 10));
      }
    }
    return indices.sort((a, b) => a - b);
  } catch {
    return [];
  }
}

/** Check if OPFS is available in this browser. */
export function isOPFSAvailable(): boolean {
  return typeof navigator !== "undefined" && "storage" in navigator && "getDirectory" in navigator.storage;
}
