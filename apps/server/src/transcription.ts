import { env } from "@my-better-t-app/env/server";
import OpenAI, { toFile } from "openai";

const openai = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
});

export interface TranscriptionResult {
  text: string;
  language?: string;
  duration?: number;
}

/**
 * Transcribe audio using OpenAI Whisper API.
 * 
 * Reliability features:
 * - Accepts audio blob/buffer directly
 * - Returns structured result with language detection
 * - Throws errors for retry handling
 */
export async function transcribeAudio(
  audioBuffer: Uint8Array | Buffer,
  filename: string,
): Promise<TranscriptionResult> {
  try {
    // Convert buffer to uploadable file using OpenAI's helper
    const file = await toFile(Buffer.from(audioBuffer), filename, {
      type: "audio/wav",
    });

    const transcription = await openai.audio.transcriptions.create({
      file,
      model: "whisper-1",
      language: "en", // Focus on English as specified
      response_format: "verbose_json", // Get detailed response with timing
    });

    return {
      text: transcription.text,
      language: transcription.language,
      duration: transcription.duration,
    };
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`Whisper API error: ${error.message}`);
    }
    throw new Error("Unknown transcription error");
  }
}

/**
 * Check if a transcription error is retryable.
 * 
 * Non-retryable errors:
 * - Invalid audio format
 * - File too large
 * - Invalid API key
 * 
 * Retryable errors:
 * - Rate limits
 * - Network errors
 * - Server errors (5xx)
 */
export function isRetryableError(error: Error): boolean {
  const message = error.message.toLowerCase();
  
  // Non-retryable
  if (message.includes("invalid") || 
      message.includes("format") ||
      message.includes("api key") ||
      message.includes("authentication")) {
    return false;
  }
  
  // Retryable
  if (message.includes("rate limit") ||
      message.includes("timeout") ||
      message.includes("network") ||
      message.includes("5")) {
    return true;
  }
  
  // Default to retryable for unknown errors
  return true;
}
