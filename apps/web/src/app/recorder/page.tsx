"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
} from "lucide-react"

import { Button } from "@my-better-t-app/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@my-better-t-app/ui/components/card"
import { LiveWaveform } from "@/components/ui/live-waveform"
import { useRecorder, type WavChunk } from "@/hooks/use-recorder"
import { useUploadQueue } from "@/hooks/use-upload-queue"
import { getRecordingTranscriptions, retryFailedTranscriptions, type TranscriptionStats } from "@/lib/api"

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 10)
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${ms}`
}

function formatDuration(seconds: number): string {
  return `${seconds.toFixed(1)}s`
}

function ChunkRow({ chunk, index }: { chunk: WavChunk; index: number }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)

  const toggle = () => {
    const el = audioRef.current
    if (!el) return
    if (playing) {
      el.pause()
      el.currentTime = 0
      setPlaying(false)
    } else {
      el.play()
      setPlaying(true)
    }
  }

  const download = () => {
    const a = document.createElement("a")
    a.href = chunk.url
    a.download = `chunk-${index + 1}.wav`
    a.click()
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-sm border border-border/50 bg-muted/30 px-3 py-2">
      <audio
        ref={audioRef}
        src={chunk.url}
        onEnded={() => setPlaying(false)}
        preload="none"
      />
      <span className="text-xs font-medium text-muted-foreground tabular-nums">
        #{index + 1}
      </span>
      <span className="text-xs tabular-nums">{formatDuration(chunk.duration)}</span>
      <span className="text-[10px] text-muted-foreground">16kHz PCM</span>
      <div className="ml-auto flex gap-1">
        <Button variant="ghost" size="icon-xs" onClick={toggle} aria-label={playing ? "Stop playback" : "Play chunk"}>
          {playing ? <Square className="size-3" /> : <Play className="size-3" />}
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={download} aria-label="Download chunk">
          <Download className="size-3" />
        </Button>
      </div>
    </div>
  )
}

function TranscriptionSection({ recordingId, isRecording }: { recordingId: string | null; isRecording: boolean }) {
  const [transcriptionStats, setTranscriptionStats] = useState<TranscriptionStats | null>(null)
  const [fullTranscription, setFullTranscription] = useState<string>("")
  const [isPolling, setIsPolling] = useState(false)
  const [totalChunks, setTotalChunks] = useState(0)
  const [isRetrying, setIsRetrying] = useState(false)
  const [retryTick, setRetryTick] = useState(0)

  const handleRetry = async () => {
    if (!recordingId) return
    setIsRetrying(true)
    try {
      await retryFailedTranscriptions(recordingId)
      // Bump tick to re-trigger polling effect
      setRetryTick((t) => t + 1)
    } catch (err) {
      console.error("Failed to retry transcriptions:", err)
    } finally {
      setIsRetrying(false)
    }
  }

  // Reset state when recording ID changes (new session)
  useEffect(() => {
    setTranscriptionStats(null)
    setFullTranscription("")
    setIsPolling(false)
    setTotalChunks(0)
  }, [recordingId])

  // Polling effect — runs only when NOT recording and recordingId exists
  useEffect(() => {
    if (!recordingId || isRecording) {
      return
    }

    let cancelled = false

    const pollTranscriptions = async () => {
      if (cancelled) return

      try {
        const result = await getRecordingTranscriptions(recordingId)
        if (cancelled) return

        setTranscriptionStats(result.stats)
        setFullTranscription(result.fullText)
        setTotalChunks(result.stats.total)

        // Check if all chunks are either completed or failed
        const finished = result.stats.completed + result.stats.failed
        if (finished >= result.stats.total && result.stats.total > 0) {
          setIsPolling(false)
          return
        }

        // Continue polling every 3 seconds
        if (!cancelled) {
          setTimeout(pollTranscriptions, 3000)
        }
      } catch (err) {
        console.error("Failed to poll transcriptions:", err)
        if (!cancelled) {
          setTimeout(pollTranscriptions, 5000)
        }
      }
    }

    setIsPolling(true)
    // Start polling after a brief delay to let uploads finish
    const timer = setTimeout(pollTranscriptions, 1500)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [recordingId, isRecording, retryTick])

  if (!recordingId) return null

  // Show "Recording in progress" message while recording
  if (isRecording) {
    return (
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Transcription</CardTitle>
          <CardDescription>Transcription will start when you stop recording</CardDescription>
        </CardHeader>
        <CardContent className="py-6 text-center text-sm text-muted-foreground">
          <div className="flex items-center justify-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            Recording in progress...
          </div>
        </CardContent>
      </Card>
    )
  }

  // Show waiting message after stopping but before transcription stats are available
  if (!transcriptionStats || transcriptionStats.total === 0) {
    return (
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Transcription</CardTitle>
          <CardDescription>Processing uploaded chunks...</CardDescription>
        </CardHeader>
        <CardContent className="py-6 text-center text-sm text-muted-foreground">
          <div className="flex items-center justify-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            Waiting for chunks to upload and transcribe...
          </div>
        </CardContent>
      </Card>
    )
  }

  const hasTranscription = transcriptionStats.completed > 0 || transcriptionStats.processing > 0

  if (!hasTranscription) return null

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {isPolling ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <CheckCircle2 className="size-4 text-green-500" />
          )}
          Transcription
        </CardTitle>
        <CardDescription>
          {transcriptionStats.completed}/{totalChunks} chunks transcribed
          {transcriptionStats.processing > 0 && ` · ${transcriptionStats.processing} processing`}
          {transcriptionStats.pending > 0 && ` · ${transcriptionStats.pending} pending`}
          {transcriptionStats.failed > 0 && ` · ${transcriptionStats.failed} failed`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full bg-blue-500 transition-all duration-300"
            style={{ 
              width: `${totalChunks > 0 ? ((transcriptionStats.completed + transcriptionStats.failed) / totalChunks) * 100 : 0}%` 
            }}
          />
        </div>

        {/* Retry button for stuck transcriptions */}
        {(transcriptionStats.pending > 0 || transcriptionStats.failed > 0) && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleRetry}
            disabled={isRetrying}
            className="gap-2"
          >
            {isRetrying ? (
              <>
                <Loader2 className="size-3 animate-spin" />
                Retrying...
              </>
            ) : (
              <>
                <RefreshCw className="size-3" />
                Retry {transcriptionStats.pending + transcriptionStats.failed} pending/failed
              </>
            )}
          </Button>
        )}

        {fullTranscription && (
          <div className="rounded-lg border bg-muted/20 p-4">
            <h3 className="mb-2 text-sm font-semibold">Transcription Result:</h3>
            <div className="max-h-64 overflow-y-auto">
              <p className="text-sm leading-relaxed whitespace-pre-wrap">{fullTranscription}</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default function RecorderPage() {
  const [deviceId] = useState<string | undefined>()
  const { status, start, stop, pause, resume, chunks, elapsed, stream, clearChunks, recordingId } =
    useRecorder({ chunkDuration: 5, deviceId })

  const isRecording = status === "recording"
  const isPaused = status === "paused"
  const isActive = isRecording || isPaused

  const handlePrimary = useCallback(() => {
    if (isActive) {
      stop()
    } else {
      start()
    }
  }, [isActive, stop, start])

  return (
    <div className="container mx-auto flex max-w-lg flex-col items-center gap-6 px-4 py-8">
      {/* Mic Recording */}
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Mic Recorder</CardTitle>
          <CardDescription>
            16 kHz / 16-bit PCM WAV — chunked every 5s · OPFS buffered
            {recordingId && (
              <span className="ml-1 text-[10px] text-muted-foreground">
                ID: {recordingId.slice(0, 8)}…
              </span>
            )}
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-6">
          {/* Waveform */}
          <div className="overflow-hidden rounded-sm border border-border/50 bg-muted/20 text-foreground">
            <LiveWaveform
              active={isRecording}
              processing={isPaused}
              stream={stream}
              height={80}
              barWidth={3}
              barGap={1}
              barRadius={2}
              sensitivity={1.8}
              smoothingTimeConstant={0.85}
              fadeEdges
              fadeWidth={32}
              mode="static"
            />
          </div>

          {/* Timer */}
          <div className="text-center font-mono text-3xl tabular-nums tracking-tight">
            {formatTime(elapsed)}
          </div>

          {/* Controls */}
          <div className="flex items-center justify-center gap-3">
            <Button
              size="lg"
              variant={isActive ? "destructive" : "default"}
              className="gap-2 px-5"
              onClick={handlePrimary}
              disabled={status === "requesting"}
            >
              {isActive ? (
                <>
                  <Square className="size-4" />
                  Stop
                </>
              ) : (
                <>
                  <Mic className="size-4" />
                  {status === "requesting" ? "Requesting..." : "Record"}
                </>
              )}
            </Button>

            {isActive && (
              <Button
                size="lg"
                variant="outline"
                className="gap-2"
                onClick={isPaused ? resume : pause}
              >
                {isPaused ? (
                  <>
                    <Play className="size-4" />
                    Resume
                  </>
                ) : (
                  <>
                    <Pause className="size-4" />
                    Pause
                  </>
                )}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Transcription */}
      <TranscriptionSection recordingId={recordingId} isRecording={isRecording} />

      {/* Recorded Chunks */}
      {chunks.length > 0 && (
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Recorded Chunks</CardTitle>
            <CardDescription>{chunks.length} chunks captured locally</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {chunks.map((chunk, i) => (
              <ChunkRow key={chunk.id} chunk={chunk} index={i} />
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 gap-1.5 self-end text-destructive"
              onClick={clearChunks}
            >
              <Trash2 className="size-3" />
              Clear all
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
