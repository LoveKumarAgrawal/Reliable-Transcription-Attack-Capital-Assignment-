# Reliable Recording Chunking Pipeline

A reliable audio chunking pipeline that ensures recording data stays accurate in all cases — no data loss, no silent failures. Focused on English language audio with high-fidelity 16kHz/16-bit PCM capture.

## How It Works

```
Client (Browser)
    │
    ├── 1. Record via mic OR upload an audio file
    ├── 2. Chunk audio into 5-second WAV segments (16kHz / 16-bit PCM)
    ├── 3. Store each chunk in OPFS (Origin Private File System) — durable buffer
    ├── 4. Upload chunks to MinIO (S3-compatible) storage bucket
    ├── 5. On success → write acknowledgment (ack) to PostgreSQL
    ├── 6. Transcribe each chunk via OpenAI Whisper API
    │
    ├── Recovery: if DB has ack but chunk is missing from bucket
    │   └── Re-send from OPFS → bucket
    │
    └── Transcription retry: if transcription fails
        └── Retry up to 3 times with exponential backoff
```

**Main objective:** In all cases, the recording data stays accurate. OPFS acts as the durable client-side buffer — chunks are only cleared from OPFS after **both** the bucket and DB are confirmed in sync. **Every chunk is reliably transcribed** with automatic retry on failure.

### Reliability Guarantees

1. **No data loss** — Chunks are persisted to OPFS *before* any network call. Tab crashes, network drops, or server errors won't lose audio data.
2. **Idempotent uploads** — If a chunk is already acknowledged, the server skips re-processing and returns the existing record.
3. **Verified acknowledgment** — The server uploads to S3, then verifies the object exists in the bucket, then writes the ack to the DB. The ack is only written if the bucket confirms receipt.
4. **Retry with exponential backoff** — Failed uploads are retried up to 5 times with exponential backoff (1s, 2s, 4s, 8s, 16s).
5. **Reconciliation** — Server-side reconciliation checks every acknowledged chunk exists in the bucket. Missing chunks are flagged for re-upload from OPFS.
6. **Guaranteed transcription** — Every acknowledged chunk is transcribed via OpenAI Whisper API. Failed transcriptions are retried up to 3 times. Non-retryable errors (invalid audio, auth issues) are marked as failed permanently.

### Flow Details

1. **Client-side chunking** — Audio is captured at 16kHz/16-bit mono PCM and split into 5-second WAV chunks in real time (mic recording) or offline (file upload).
2. **OPFS storage** — Each chunk is persisted to the Origin Private File System before any network call, so nothing is lost if the tab closes or the network drops.
3. **Bucket upload** — Chunks are uploaded to MinIO (local S3-compatible store) via multipart form data.
4. **Verified DB acknowledgment** — Once the bucket confirms receipt (via HeadObject verification), an ack record is written to PostgreSQL via Drizzle ORM.
5. **Reconciliation** — If the DB shows an ack but the chunk is missing from the bucket (e.g. bucket purge, replication lag), the server marks the chunk as pending and the client re-uploads from OPFS.

## Tech Stack

- **Next.js** — Frontend (App Router)
- **Hono** — Backend API server
- **Bun** — Runtime
- **Drizzle ORM + PostgreSQL** — Database (Docker)
- **MinIO** — S3-compatible object storage (Docker)
- **OpenAI Whisper API** — Speech-to-text transcription (English optimized)
- **OPFS** — Origin Private File System (browser-native durable storage)
- **TailwindCSS + shadcn/ui** — UI
- **Turborepo** — Monorepo build system

## Prerequisites

- **Node.js** ≥ 18 (with npm)
- **Bun** — Install from [bun.sh](https://bun.sh)
- **Docker** & **Docker Compose** — For PostgreSQL and MinIO

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Start Docker Services (PostgreSQL + MinIO)

```bash
npm run db:start
```

This starts:
- **PostgreSQL** on `localhost:5432` (user: `postgres`, password: `password`, db: `my-better-t-app`)
- **MinIO** on `localhost:9000` (API) and `localhost:9001` (console UI)
  - Credentials: `minioadmin` / `minioadmin`
  - Auto-creates the `audio-chunks` bucket

### 3. Configure Environment Variables

Copy the example env files:

```bash
cp apps/server/.env.example apps/server/.env
cp apps/web/.env.example apps/web/.env
```

Default values work out of the box with the Docker setup. The `.env` files are already pre-configured:

**`apps/server/.env`:**
```env
DATABASE_URL=postgresql://postgres:password@localhost:5432/my-better-t-app
CORS_ORIGIN=http://localhost:3001
NODE_ENV=development
S3_ENDPOINT=localhost
S3_PORT=9000
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadmin
S3_BUCKET=audio-chunks
S3_USE_SSL=false
OPENAI_API_KEY=your-openai-api-key-here
```

⚠️ **Important**: Replace `your-openai-api-key-here` with your actual OpenAI API key from [platform.openai.com](https://platform.openai.com/api-keys)

**`apps/web/.env`:**
```env
NEXT_PUBLIC_SERVER_URL=http://localhost:3000
```

### 4. Push Database Schema

```bash
npm run db:push
```

This creates the `recordings` and `chunks` tables in PostgreSQL via Drizzle ORM.

### 5. Run Development Servers

```bash
npm run dev
```

- **Web app**: [http://localhost:3001](http://localhost:3001)
- **API server**: [http://localhost:3000](http://localhost:3000)
- **MinIO Console**: [http://localhost:9001](http://localhost:9001) (minioadmin / minioadmin)

## Usage

### Recording via Microphone

1. Go to [http://localhost:3001/recorder](http://localhost:3001/recorder)
2. Click the **Record** button (🎤) — grants mic permission
3. Audio is captured at 16kHz and chunked every 5 seconds
4. Each chunk is:
   - Saved to OPFS (browser-side durable buffer)
   - Uploaded to MinIO bucket
   - Acknowledged in PostgreSQL
5. Click **Stop** to finish — the last partial chunk is flushed and uploaded
6. The **Upload Pipeline** card shows real-time status of each chunk

### Uploading an Audio File

1. Go to [http://localhost:3001/recorder](http://localhost:3001/recorder)
2. Click **Choose audio file** — supports .wav, .mp3, .ogg, .webm
3. The file is decoded, resampled to 16kHz mono, chunked into 5-second segments
4. All chunks are queued for OPFS storage + upload with the same reliability pipeline

## API Endpoints

### Recordings
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/recordings` | Create a new recording session |
| `GET` | `/api/recordings` | List all recordings |
| `GET` | `/api/recordings/:id` | Get recording with its chunks |
| `POST` | `/api/recordings/:id/finalize` | Mark recording as complete |
| `POST` | `/api/recordings/:id/reconcile` | Check & repair bucket/DB consistency |

### Chunks
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/chunks/upload` | Upload a chunk (multipart form) |
| `GET` | `/api/chunks/status/:recordingId/:chunkIndex` | Get chunk status |
| `GET` | `/api/chunks/pending/:recordingId` | Get pending/failed chunks |

### Transcriptions
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/transcriptions/process/:chunkId` | Transcribe a specific chunk (Whisper API) |
| `GET` | `/api/transcriptions/status/:chunkId` | Get transcription status for a chunk |
| `GET` | `/api/transcriptions/recording/:recordingId` | Get all transcriptions for a recording (ordered) |
| `POST` | `/api/transcriptions/recording/:recordingId/process-all` | Queue all chunks for transcription |
| `POST` | `/api/transcriptions/recording/:recordingId/retry` | Retry all failed transcriptions |

## Database Schema

### `recordings` table
| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `source` | ENUM | `mic` or `upload` |
| `filename` | VARCHAR | Original filename (uploads only) |
| `total_chunks` | INT | Expected chunk count |
| `completed_chunks` | INT | Acknowledged chunk count |
| `is_finalized` | BOOL | Whether recording is complete |
| `created_at` | TIMESTAMP | Creation time |

### `chunks` table
| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `recording_id` | UUID | FK → recordings |
| `chunk_index` | INT | Sequence number (0-based) |
| `bucket_key` | VARCHAR | S3 object key |
| `status` | ENUM | `pending`, `uploaded`, `acknowledged`, `failed` |
| `size_bytes` | INT | Chunk file size |
| `duration_ms` | INT | Audio duration in ms |
| `checksum` | VARCHAR | Optional integrity hash |
| `retry_count` | INT | Number of upload retries |
| `error_message` | TEXT | Last error message |

### `transcriptions` table
| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `chunk_id` | UUID | FK → chunks (unique) |
| `recording_id` | UUID | FK → recordings |
| `status` | ENUM | `pending`, `processing`, `completed`, `failed` |
| `text` | TEXT | Transcribed text (Whisper output) |
| `language` | VARCHAR | Detected language code |
| `confidence` | INT | Confidence score (if available) |
| `duration_ms` | INT | Audio duration from Whisper |
| `retry_count` | INT | Number of transcription retries |
| `error_message` | TEXT | Last error message |
| `started_at` | TIMESTAMP | When transcription started |
| `completed_at` | TIMESTAMP | When transcription completed |

## Load Testing

Target: **300,000 requests** to validate the chunking pipeline under heavy load.

### Setup

Use a load testing tool like [k6](https://k6.io), [autocannon](https://github.com/mcollina/autocannon), or [artillery](https://artillery.io) to simulate concurrent chunk uploads.

Example with **k6**:

```js
import http from "k6/http";
import { check } from "k6";

export const options = {
  scenarios: {
    chunk_uploads: {
      executor: "constant-arrival-rate",
      rate: 5000,           // 5,000 req/s
      timeUnit: "1s",
      duration: "1m",       // → 300K requests in 60s
      preAllocatedVUs: 500,
      maxVUs: 1000,
    },
  },
};

export default function () {
  const payload = JSON.stringify({
    chunkId: `chunk-${__VU}-${__ITER}`,
    data: "x".repeat(1024), // 1KB dummy chunk
  });

  const res = http.post("http://localhost:3000/api/chunks/upload", payload, {
    headers: { "Content-Type": "application/json" },
  });

  check(res, {
    "status 200": (r) => r.status === 200,
  });
}
```

Run:

```bash
k6 run load-test.js
```

### What to Validate

- **No data loss** — every ack in the DB has a matching chunk in the bucket
- **OPFS recovery** — chunks survive client disconnects and can be re-uploaded
- **Throughput** — server handles sustained 5K req/s without dropping chunks
- **Consistency** — reconciliation catches and repairs any bucket/DB mismatches after the run

## Project Structure

```
├── apps/
│   ├── web/                    # Frontend (Next.js)
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── page.tsx            # Home page
│   │   │   │   └── recorder/page.tsx   # Recorder page (mic + file upload)
│   │   │   ├── hooks/
│   │   │   │   ├── use-recorder.ts     # Mic recording + chunking + OPFS + upload
│   │   │   │   ├── use-file-upload.ts  # Audio file upload + chunking
│   │   │   │   └── use-upload-queue.ts # Reactive upload queue status
│   │   │   └── lib/
│   │   │       ├── api.ts              # Server API client
│   │   │       ├── opfs.ts             # OPFS storage layer
│   │   │       └── upload-queue.ts     # Upload queue with retry logic
│   │   └── .env.example
│   └── server/                 # Backend API (Hono)
│       ├── src/
│       │   ├── index.ts                # Main Hono app + route wiring
│       │   ├── s3.ts                   # S3/MinIO client
│       │   └── routes/
│       │       ├── recordings.ts       # Recording CRUD + reconciliation
│       │       └── chunks.ts           # Chunk upload + ack + status
│       └── .env.example
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── db/          # Drizzle ORM schema, Docker Compose (Postgres + MinIO)
│   ├── env/         # Type-safe environment config (@t3-oss/env)
│   └── config/      # Shared TypeScript config
```

## Available Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start all apps in development mode |
| `npm run build` | Build all apps |
| `npm run dev:web` | Start only the web app |
| `npm run dev:server` | Start only the server |
| `npm run check-types` | TypeScript type checking |
| `npm run db:start` | Start Docker services (Postgres + MinIO) |
| `npm run db:stop` | Stop Docker services |
| `npm run db:down` | Stop and remove Docker containers + volumes |
| `npm run db:push` | Push schema changes to database |
| `npm run db:generate` | Generate database client/types |
| `npm run db:migrate` | Run database migrations |
| `npm run db:studio` | Open Drizzle Studio UI |

## Stopping Services

```bash
# Stop containers (keeps data)
npm run db:stop

# Stop and remove containers + volumes (clean slate)
npm run db:down
```
