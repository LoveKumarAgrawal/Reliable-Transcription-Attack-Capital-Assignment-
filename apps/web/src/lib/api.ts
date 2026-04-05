import { env } from "@my-better-t-app/env/web";

const BASE_URL = env.NEXT_PUBLIC_SERVER_URL;

export interface Recording {
  id: string;
  source: "mic" | "upload";
  filename: string | null;
  totalChunks: number;
  completedChunks: number;
  isFinalized: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChunkRecord {
  id: string;
  recordingId: string;
  chunkIndex: number;
  bucketKey: string;
  status: "pending" | "uploaded" | "acknowledged" | "failed";
  sizeBytes: number;
  durationMs: number;
  checksum: string | null;
  uploadedAt: string | null;
  acknowledgedAt: string | null;
  retryCount: number;
  errorMessage: string | null;
  createdAt: string;
}

/** Create a new recording session on the server. */
export async function createRecording(
  source: "mic" | "upload",
  filename?: string,
): Promise<Recording> {
  const res = await fetch(`${BASE_URL}/api/recordings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, filename }),
  });

  if (!res.ok) {
    throw new Error(`Failed to create recording: ${res.status}`);
  }

  const data = (await res.json()) as { recording: Recording };
  return data.recording;
}

/** Upload a chunk to the server (S3 + DB ack). */
export async function uploadChunk(
  recordingId: string,
  chunkIndex: number,
  blob: Blob,
  durationMs: number,
  checksum?: string,
): Promise<{ chunk: ChunkRecord; alreadyExists?: boolean }> {
  const formData = new FormData();
  formData.append("recordingId", recordingId);
  formData.append("chunkIndex", String(chunkIndex));
  formData.append("chunk", blob, `${String(chunkIndex).padStart(6, "0")}.wav`);
  formData.append("durationMs", String(durationMs));

  if (checksum) {
    formData.append("checksum", checksum);
  }

  const res = await fetch(`${BASE_URL}/api/chunks/upload`, {
    method: "POST",
    body: formData,
  });

  if (!res.ok) {
    const error = (await res.json()) as { error: string };
    throw new Error(error.error || `Upload failed: ${res.status}`);
  }

  return res.json() as Promise<{ chunk: ChunkRecord; alreadyExists?: boolean }>;
}

/** Finalize a recording — tell the server how many chunks total. */
export async function finalizeRecording(
  recordingId: string,
  totalChunks: number,
): Promise<Recording> {
  const res = await fetch(`${BASE_URL}/api/recordings/${recordingId}/finalize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ totalChunks }),
  });

  if (!res.ok) {
    throw new Error(`Failed to finalize recording: ${res.status}`);
  }

  const data = (await res.json()) as { recording: Recording };
  return data.recording;
}

/** Get pending/failed chunks that need re-upload. */
export async function getPendingChunks(
  recordingId: string,
): Promise<{ pending: ChunkRecord[]; failed: ChunkRecord[] }> {
  const res = await fetch(`${BASE_URL}/api/chunks/pending/${recordingId}`);

  if (!res.ok) {
    throw new Error(`Failed to get pending chunks: ${res.status}`);
  }

  return res.json() as Promise<{ pending: ChunkRecord[]; failed: ChunkRecord[] }>;
}

/** Trigger server-side reconciliation. */
export async function reconcileRecording(
  recordingId: string,
): Promise<{ totalChecked: number; missingCount: number; missingChunkIds: string[] }> {
  const res = await fetch(`${BASE_URL}/api/recordings/${recordingId}/reconcile`, {
    method: "POST",
  });

  if (!res.ok) {
    throw new Error(`Reconciliation failed: ${res.status}`);
  }

  return res.json() as Promise<{
    totalChecked: number;
    missingCount: number;
    missingChunkIds: string[];
  }>;
}

/** Get recording details with chunks. */
export async function getRecording(
  recordingId: string,
): Promise<{ recording: Recording; chunks: ChunkRecord[] }> {
  const res = await fetch(`${BASE_URL}/api/recordings/${recordingId}`);

  if (!res.ok) {
    throw new Error(`Failed to get recording: ${res.status}`);
  }

  return res.json() as Promise<{ recording: Recording; chunks: ChunkRecord[] }>;
}

export interface Transcription {
  id: string;
  chunkId: string;
  recordingId: string;
  status: "pending" | "processing" | "completed" | "failed";
  text: string | null;
  language: string | null;
  durationMs: number | null;
  retryCount: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface TranscriptionStats {
  total: number;
  completed: number;
  pending: number;
  processing: number;
  failed: number;
}

/** Get all transcriptions for a recording with combined full text. */
export async function getRecordingTranscriptions(
  recordingId: string,
): Promise<{
  transcriptions: { chunkIndex: number; transcription: Transcription }[];
  fullText: string;
  stats: TranscriptionStats;
}> {
  const res = await fetch(`${BASE_URL}/api/transcriptions/recording/${recordingId}`);

  if (!res.ok) {
    throw new Error(`Failed to get transcriptions: ${res.status}`);
  }

  return res.json() as Promise<{
    transcriptions: { chunkIndex: number; transcription: Transcription }[];
    fullText: string;
    stats: TranscriptionStats;
  }>;
}

/** Manually trigger transcription for a specific chunk. */
export async function triggerTranscription(
  chunkId: string,
): Promise<{ transcription: Transcription; message: string }> {
  const res = await fetch(`${BASE_URL}/api/transcriptions/process/${chunkId}`, {
    method: "POST",
  });

  if (!res.ok) {
    const error = (await res.json()) as { error: string };
    throw new Error(error.error || `Transcription failed: ${res.status}`);
  }

  return res.json() as Promise<{ transcription: Transcription; message: string }>;
}

/** Retry all failed transcriptions for a recording. */
export async function retryFailedTranscriptions(
  recordingId: string,
): Promise<{ retriggered: number }> {
  const res = await fetch(`${BASE_URL}/api/transcriptions/recording/${recordingId}/retry`, {
    method: "POST",
  });

  if (!res.ok) {
    throw new Error(`Failed to retry transcriptions: ${res.status}`);
  }

  return res.json() as Promise<{ retriggered: number }>;
}
