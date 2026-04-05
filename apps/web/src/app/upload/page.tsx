"use client"

import { useCallback, useRef } from "react"
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Upload,
} from "lucide-react"

import { Button } from "@my-better-t-app/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@my-better-t-app/ui/components/card"
import { useFileUpload } from "@/hooks/use-file-upload"
import { useUploadQueue } from "@/hooks/use-upload-queue"

export default function UploadPage() {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { 
    status, 
    progress, 
    totalChunks, 
    error, 
    transcriptionStats,
    fullTranscription,
    processFile, 
    reset 
  } = useFileUpload()

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (file) {
        processFile(file)
      }
    },
    [processFile],
  )

  const handleClick = () => {
    if (status === "done" || status === "error") {
      reset()
    }
    fileInputRef.current?.click()
  }

  return (
    <div className="container mx-auto flex max-w-2xl flex-col items-center gap-6 px-4 py-8">
      <div className="w-full text-center">
        <h1 className="text-3xl font-bold tracking-tight">Upload Audio File</h1>
        <p className="mt-2 text-muted-foreground">
          Upload audio files for automatic transcription
        </p>
      </div>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>Select Audio File</CardTitle>
          <CardDescription>
            Upload a .wav, .mp3, .ogg, or .webm file — it will be chunked, uploaded, and transcribed automatically
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={handleFileChange}
            aria-label="Select audio file"
          />

          <Button
            variant="outline"
            size="lg"
            className="gap-2"
            onClick={handleClick}
            disabled={status === "processing" || status === "uploading" || status === "transcribing"}
          >
            {status === "processing" ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Processing audio...
              </>
            ) : status === "uploading" ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Chunking & uploading ({progress}/{totalChunks})
              </>
            ) : status === "transcribing" ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Transcribing ({transcriptionStats?.completed ?? 0}/{totalChunks})...
              </>
            ) : status === "done" ? (
              <>
                <CheckCircle2 className="size-4 text-green-500" />
                Upload another file
              </>
            ) : (
              <>
                <Upload className="size-4" />
                Choose audio file
              </>
            )}
          </Button>

          {status === "uploading" && totalChunks > 0 && (
            <div className="space-y-2">
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${(progress / totalChunks) * 100}%` }}
                />
              </div>
              <p className="text-center text-sm text-muted-foreground">
                Uploading chunk {progress} of {totalChunks}
              </p>
            </div>
          )}

          {status === "transcribing" && transcriptionStats && (
            <div className="space-y-2">
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-blue-500 transition-all duration-300"
                  style={{ 
                    width: `${((transcriptionStats.completed + transcriptionStats.failed) / totalChunks) * 100}%` 
                  }}
                />
              </div>
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Completed: {transcriptionStats.completed}</span>
                <span>Processing: {transcriptionStats.processing}</span>
                {transcriptionStats.failed > 0 && (
                  <span className="text-destructive">Failed: {transcriptionStats.failed}</span>
                )}
              </div>
            </div>
          )}

          {fullTranscription && status === "done" && (
            <div className="rounded-lg border bg-muted/20 p-6">
              <h3 className="mb-3 text-lg font-semibold">Transcription Result:</h3>
              <div className="max-h-96 overflow-y-auto">
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{fullTranscription}</p>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-sm border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
        </CardContent>
      </Card>

    </div>
  )
}
