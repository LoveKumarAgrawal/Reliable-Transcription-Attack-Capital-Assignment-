import { env } from "@my-better-t-app/env/server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";

import { chunksRouter } from "./routes/chunks";
import { recordingsRouter } from "./routes/recordings";
import { transcriptionRouter } from "./routes/transcriptions";

const app = new Hono();

app.use(logger());
app.use(
  "/*",
  cors({
    origin: env.CORS_ORIGIN,
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  }),
);

app.get("/", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.get("/health", (c) => {
  return c.json({ status: "healthy" });
});

// API routes
app.route("/api/recordings", recordingsRouter);
app.route("/api/chunks", chunksRouter);
app.route("/api/transcriptions", transcriptionRouter);

export default app;
