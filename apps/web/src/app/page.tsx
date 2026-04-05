"use client";

import { CheckCircle2, Database, HardDrive, Mic, Shield, Upload } from "lucide-react";
import Link from "next/link";

import { Button } from "@my-better-t-app/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@my-better-t-app/ui/components/card";

export default function Home() {
  return (
    <div className="container mx-auto max-w-2xl px-4 py-8">
      <div className="flex flex-col gap-6">
        {/* Hero */}
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight">
            Reliable Recording Pipeline
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Record or upload audio — every chunk is durably stored, uploaded, and verified.
            No data loss, no silent failures.
          </p>
        </div>

        {/* CTA */}
        <div className="flex justify-center gap-3">
          <Link href="/recorder">
            <Button size="lg" className="gap-2">
              <Mic className="size-4" />
              Record Audio
            </Button>
          </Link>
          <Link href="/upload">
            <Button size="lg" variant="outline" className="gap-2">
              <Upload className="size-4" />
              Upload File
            </Button>
          </Link>
        </div>

        {/* How it works */}
        <Card>
          <CardHeader>
            <CardTitle>How It Works</CardTitle>
            <CardDescription>A 4-step reliability pipeline</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex items-start gap-3">
              <Mic className="mt-0.5 size-4 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-medium">1. Record & Chunk</p>
                <p className="text-xs text-muted-foreground">
                  Audio is captured at 16kHz/16-bit PCM and split into 5-second WAV chunks in real time.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <HardDrive className="mt-0.5 size-4 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-medium">2. OPFS Buffer</p>
                <p className="text-xs text-muted-foreground">
                  Each chunk is persisted to the Origin Private File System before any network call — survives tab closes and network drops.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Database className="mt-0.5 size-4 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-medium">3. Upload & Acknowledge</p>
                <p className="text-xs text-muted-foreground">
                  Chunks upload to the S3 bucket (MinIO). Only after bucket confirms receipt, an ack is written to PostgreSQL.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Shield className="mt-0.5 size-4 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-medium">4. Reconciliation</p>
                <p className="text-xs text-muted-foreground">
                  If DB has an ack but the chunk is missing from the bucket, the client re-uploads from OPFS to restore consistency.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Features */}
        <div className="grid grid-cols-2 gap-3">
          <Card>
            <CardContent className="flex items-center gap-2 pt-4">
              <CheckCircle2 className="size-4 text-green-500" />
              <span className="text-xs">Retry with exponential backoff</span>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center gap-2 pt-4">
              <CheckCircle2 className="size-4 text-green-500" />
              <span className="text-xs">Idempotent chunk uploads</span>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center gap-2 pt-4">
              <CheckCircle2 className="size-4 text-green-500" />
              <span className="text-xs">S3-verified acknowledgment</span>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center gap-2 pt-4">
              <CheckCircle2 className="size-4 text-green-500" />
              <span className="text-xs">OPFS durable buffer</span>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
