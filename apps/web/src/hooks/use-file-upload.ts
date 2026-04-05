import { useCallback, useState } from "react"

import { createRecording, finalizeRecording, getRecordingTranscriptions } from "@/lib/api"
import { uploadQueue } from "@/lib/upload-queue"
import type { TranscriptionStats } from "@/lib/api"

const CHUNK_DURATION_S = 5
const SAMPLE_RATE = 16000

export type FileUploadStatus = "idle" | "processing" | "uploading" | "transcribing" | "done" | "error"

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, "data")
  view.setUint32(40, samples.length * 2, true)

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }

  return new Blob([buffer], { type: "audio/wav" })
}

export function useFileUpload() {
  const [status, setStatus] = useState<FileUploadStatus>("idle")
  const [progress, setProgress] = useState(0)
  const [totalChunks, setTotalChunks] = useState(0)
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [transcriptionStats, setTranscriptionStats] = useState<TranscriptionStats | null>(null)
  const [fullTranscription, setFullTranscription] = useState<string>("")

  const pollForTranscriptions = useCallback(async (recId: string, expectedChunks: number) => {
    const maxAttempts = 60 // Poll for up to 5 minutes (60 * 5 seconds)
    let attempts = 0

    while (attempts < maxAttempts) {
      try {
        const result = await getRecordingTranscriptions(recId)
        setTranscriptionStats(result.stats)
        setFullTranscription(result.fullText)

        // Check if all chunks are either completed or failed
        const finished = result.stats.completed + result.stats.failed
        if (finished >= expectedChunks) {
          return
        }

        // Wait 5 seconds before next poll
        await new Promise((resolve) => {
          setTimeout(resolve, 5000)
        })
        attempts++
      } catch (err) {
        console.error("Failed to poll transcriptions:", err)
        // Continue polling despite errors
        await new Promise((resolve) => {
          setTimeout(resolve, 5000)
        })
        attempts++
      }
    }
  }, [])

  const processFile = useCallback(async (file: File) => {
    setStatus("processing")
    setError(null)
    setProgress(0)

    try {
      // Decode audio file to raw PCM
      const arrayBuffer = await file.arrayBuffer()
      const audioCtx = new OfflineAudioContext(1, 1, SAMPLE_RATE)
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)

      // Resample to 16kHz mono
      const offlineCtx = new OfflineAudioContext(
        1,
        Math.ceil(audioBuffer.duration * SAMPLE_RATE),
        SAMPLE_RATE,
      )
      const source = offlineCtx.createBufferSource()
      source.buffer = audioBuffer
      source.connect(offlineCtx.destination)
      source.start()
      const rendered = await offlineCtx.startRendering()
      const samples = rendered.getChannelData(0)

      // Split into chunks
      const samplesPerChunk = SAMPLE_RATE * CHUNK_DURATION_S
      const numChunks = Math.ceil(samples.length / samplesPerChunk)
      setTotalChunks(numChunks)

      // Create recording session
      const recording = await createRecording("upload", file.name)
      setRecordingId(recording.id)

      setStatus("uploading")

      // Enqueue each chunk
      for (let i = 0; i < numChunks; i++) {
        const start = i * samplesPerChunk
        const end = Math.min(start + samplesPerChunk, samples.length)
        const chunkSamples = samples.slice(start, end)
        const blob = encodeWav(chunkSamples, SAMPLE_RATE)
        const durationMs = Math.round((chunkSamples.length / SAMPLE_RATE) * 1000)

        await uploadQueue.enqueue(recording.id, i, blob, durationMs)
        setProgress(i + 1)
      }

      // Finalize
      await finalizeRecording(recording.id, numChunks)
      
      // Start polling for transcriptions
      setStatus("transcribing")
      await pollForTranscriptions(recording.id, numChunks)
      
      setStatus("done")
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to process audio file"
      setError(message)
      setStatus("error")
    }
  }, [])

  const reset = useCallback(() => {
    setStatus("idle")
    setProgress(0)
    setTotalChunks(0)
    setRecordingId(null)
    setError(null)
    setTranscriptionStats(null)
    setFullTranscription("")
  }, [])

  return {
    status,
    progress,
    totalChunks,
    recordingId,
    error,
    transcriptionStats,
    fullTranscription,
    processFile,
    reset,
  }
}
