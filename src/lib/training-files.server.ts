import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { createMockSupabaseClient } from "@/integrations/supabase/mock-client";
import { decodeMockJwt, getMockStore } from "@/integrations/supabase/mock-store";
import {
  getTrainingFileType,
  resolveTrainingMimeType,
  sanitizeTrainingFileName,
  TRAINING_CHUNK_SIZE,
  TRAINING_MAX_FILE_BYTES,
} from "@/lib/training-rules";

const TRAINING_FILES_DIR = path.resolve(process.cwd(), ".data", "training-files");
const TRAINING_ARCHIVE_DIR = path.resolve(TRAINING_FILES_DIR, ".archive");
const MAX_CHUNK_BYTES = 16 * 1024 * 1024;
const PENDING_UPLOAD_TTL_MS = 60 * 60 * 1000;
const SIGNED_URL_TTL_MS = 60 * 60 * 1000;

interface PendingUpload {
  uploadId: string;
  storagePath: string;
  tempPath: string;
  expectedSize: number;
  receivedBytes: number;
  userId: string;
  mimeType: string;
  createdAt: number;
}

type GlobalWithTraining = typeof globalThis & {
  __matchqaTrainingPendingUploads?: Map<string, PendingUpload>;
  __matchqaTrainingSigningSecret?: Buffer;
};

function getPendingUploads(): Map<string, PendingUpload> {
  const g = globalThis as GlobalWithTraining;
  if (!g.__matchqaTrainingPendingUploads) {
    g.__matchqaTrainingPendingUploads = new Map();
  }
  return g.__matchqaTrainingPendingUploads;
}

function getSigningSecret(): Buffer {
  const envSecret = process.env["TRAINING_SIGNING_SECRET"]?.trim();
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret).digest();
  }
  const g = globalThis as GlobalWithTraining;
  if (!g.__matchqaTrainingSigningSecret) {
    g.__matchqaTrainingSigningSecret = crypto.randomBytes(32);
  }
  return g.__matchqaTrainingSigningSecret;
}

function cleanupExpiredPendingUploads(): void {
  const pending = getPendingUploads();
  const now = Date.now();
  for (const [id, entry] of pending) {
    if (now - entry.createdAt > PENDING_UPLOAD_TTL_MS) {
      pending.delete(id);
      void fsp.rm(entry.tempPath, { force: true }).catch(() => undefined);
    }
  }
}

export function resolveSafeTrainingPath(storagePath: string): string {
  const clean = storagePath.trim();
  if (
    !clean ||
    clean.includes("/") ||
    clean.includes("\\") ||
    clean.includes("..") ||
    !/^[A-Za-z0-9._-]+$/.test(clean)
  ) {
    throw new Error("Invalid storage path.");
  }
  const resolved = path.resolve(TRAINING_FILES_DIR, clean);
  if (!resolved.startsWith(TRAINING_FILES_DIR + path.sep)) {
    throw new Error("Invalid storage path.");
  }
  return resolved;
}

export function resolveSafeTrainingArchivePath(storagePath: string): string {
  const clean = storagePath.trim();
  if (
    !clean ||
    clean.includes("/") ||
    clean.includes("\\") ||
    clean.includes("..") ||
    !/^[A-Za-z0-9._-]+$/.test(clean)
  ) {
    throw new Error("Invalid archive storage path.");
  }
  const resolved = path.resolve(TRAINING_ARCHIVE_DIR, clean);
  if (!resolved.startsWith(TRAINING_ARCHIVE_DIR + path.sep)) {
    throw new Error("Invalid archive storage path.");
  }
  return resolved;
}

export async function restoreArchivedTrainingFiles(storagePaths: string[]): Promise<void> {
  await fsp.mkdir(TRAINING_FILES_DIR, { recursive: true });
  for (const storagePath of storagePaths) {
    try {
      const activePath = resolveSafeTrainingPath(storagePath);
      const archivePath = resolveSafeTrainingArchivePath(storagePath);
      if (fs.existsSync(activePath)) continue;
      if (fs.existsSync(archivePath)) {
        await fsp.copyFile(archivePath, activePath);
      }
    } catch {
      // skip invalid or missing archive entry
    }
  }
}

function resolveTempUploadPath(uploadId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
    throw new Error("Invalid upload ID.");
  }
  const resolved = path.resolve(TRAINING_FILES_DIR, `.tmp-${uploadId}`);
  if (!resolved.startsWith(TRAINING_FILES_DIR + path.sep)) {
    throw new Error("Invalid upload path.");
  }
  return resolved;
}

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

interface TrainingActor {
  userId: string;
  isAdmin: boolean;
  isTeamMember: boolean;
}

async function authenticateTrainingRequest(request: Request): Promise<TrainingActor | null> {
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || token.split(".").length !== 3) return null;

  const SUPABASE_URL = typeof process !== "undefined" ? process.env["SUPABASE_URL"] : undefined;
  const SUPABASE_PUBLISHABLE_KEY =
    typeof process !== "undefined" ? process.env["SUPABASE_PUBLISHABLE_KEY"] : undefined;
  const SUPABASE_SERVICE_ROLE_KEY =
    typeof process !== "undefined" ? process.env["SUPABASE_SERVICE_ROLE_KEY"] : undefined;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    const decoded = decodeMockJwt(token);
    if (!decoded?.sub) return null;
    const mock = getMockStore();
    const user = mock.authUsers.find((u) => u.id === decoded.sub);
    if (!user) return null;
    const client = createMockSupabaseClient({ userId: decoded.sub });
    const [{ data: profile }, { data: isTeamMember }, { data: isAdmin }] = await Promise.all([
      client.from("profiles").select("is_active").eq("id", decoded.sub).maybeSingle(),
      client.rpc("is_team_member", { _user_id: decoded.sub }),
      client.rpc("has_role", { _user_id: decoded.sub, _role: "admin" }),
    ]);
    if (!profile || profile.is_active === false || !isTeamMember) return null;
    return {
      userId: decoded.sub,
      isAdmin: Boolean(isAdmin),
      isTeamMember: true,
    };
  }

  try {
    const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      global: {
        fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
        headers: { Authorization: `Bearer ${token}` },
      },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getClaims(token);
    const userId = data?.claims?.sub;
    if (error || !userId) return null;

    const [{ data: profile }, { data: isTeamMember }, { data: isAdmin }] = await Promise.all([
      supabase.from("profiles").select("is_active").eq("id", userId).maybeSingle(),
      supabase.rpc("is_team_member", { _user_id: userId }),
      supabase.rpc("has_role", { _user_id: userId, _role: "admin" }),
    ]);
    if (!profile || profile.is_active === false || !isTeamMember) return null;
    return {
      userId,
      isAdmin: Boolean(isAdmin),
      isTeamMember: true,
    };
  } catch {
    return null;
  }
}

function signStreamParams(storagePath: string, exp: number, dl: string, fileName: string): string {
  const payload = `${storagePath}\n${exp}\n${dl}\n${fileName}`;
  return crypto.createHmac("sha256", getSigningSecret()).update(payload).digest("base64url");
}

function verifyStreamSignature(
  storagePath: string,
  exp: number,
  dl: string,
  fileName: string,
  sig: string,
): boolean {
  if (!sig || !Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = signStreamParams(storagePath, exp, dl, fileName);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

function parseByteRange(
  rangeHeader: string,
  totalSize: number,
): { start: number; end: number } | "unsatisfiable" | null {
  if (!rangeHeader.startsWith("bytes=")) return null;
  const spec = rangeHeader.slice("bytes=".length).split(",")[0]?.trim() ?? "";
  if (!spec) return null;
  const [rawStart, rawEnd] = spec.split("-");
  if (rawStart === undefined || rawEnd === undefined) return null;

  let start: number;
  let end: number;
  if (rawStart === "") {
    const suffixLen = Number(rawEnd);
    if (!Number.isInteger(suffixLen) || suffixLen <= 0) return "unsatisfiable";
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === "" ? totalSize - 1 : Number(rawEnd);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
      return "unsatisfiable";
    }
    if (start >= totalSize) return "unsatisfiable";
    end = Math.min(end, totalSize - 1);
  }
  return { start, end };
}

function encodeContentDisposition(disposition: "inline" | "attachment", fileName: string): string {
  const fallback = sanitizeTrainingFileName(fileName, "training-file");
  const encoded = encodeURIComponent(fileName).replace(/['()]/g, escape).replace(/\*/g, "%2A");
  return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export async function handleTrainingFilesRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (
    pathname === "/api/training-files/stream" &&
    (request.method === "GET" || request.method === "HEAD")
  ) {
    const storagePath = url.searchParams.get("path") ?? "";
    const exp = Number(url.searchParams.get("exp") ?? "0");
    const dl = url.searchParams.get("dl") === "1" ? "1" : "0";
    const fileName = url.searchParams.get("name") ?? storagePath;
    const sig = url.searchParams.get("sig") ?? "";

    if (!verifyStreamSignature(storagePath, exp, dl, fileName, sig)) {
      return new Response("Forbidden or expired file link", { status: 403 });
    }

    let resolvedPath: string;
    try {
      resolvedPath = resolveSafeTrainingPath(storagePath);
    } catch {
      return new Response("Not found", { status: 404 });
    }

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(resolvedPath);
      if (!stat.isFile()) return new Response("Not found", { status: 404 });
    } catch {
      return new Response("Not found", { status: 404 });
    }

    const mimeType = resolveTrainingMimeType(fileName || storagePath);
    const totalSize = stat.size;
    const headers = new Headers({
      "content-type": mimeType,
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
      "content-disposition": encodeContentDisposition(
        dl === "1" ? "attachment" : "inline",
        fileName || storagePath,
      ),
    });

    const rangeHeader = request.headers.get("range");
    if (rangeHeader && totalSize > 0) {
      const range = parseByteRange(rangeHeader, totalSize);
      if (range === "unsatisfiable") {
        headers.set("content-range", `bytes */${totalSize}`);
        return new Response(null, { status: 416, headers });
      }
      if (range) {
        const chunkLen = range.end - range.start + 1;
        headers.set("content-range", `bytes ${range.start}-${range.end}/${totalSize}`);
        headers.set("content-length", String(chunkLen));
        if (request.method === "HEAD") {
          return new Response(null, { status: 206, headers });
        }
        const nodeStream = fs.createReadStream(resolvedPath, {
          start: range.start,
          end: range.end,
        });
        const webStream = Readable.toWeb(nodeStream) as ReadableStream;
        return new Response(webStream, { status: 206, headers });
      }
    }

    headers.set("content-length", String(totalSize));
    if (request.method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    const nodeStream = fs.createReadStream(resolvedPath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    return new Response(webStream, { status: 200, headers });
  }

  const actor = await authenticateTrainingRequest(request);
  if (!actor) {
    return jsonError("Unauthorized: Please sign in again.", 401);
  }

  if (pathname === "/api/training-files/sign" && request.method === "POST") {
    if (!actor.isTeamMember) {
      return jsonError("Only active team members can access training materials.", 403);
    }
    let body: { storagePath?: string; download?: boolean; fileName?: string };
    try {
      body = (await request.json()) as {
        storagePath?: string;
        download?: boolean;
        fileName?: string;
      };
    } catch {
      return jsonError("Invalid request body.", 400);
    }
    const storagePath = typeof body.storagePath === "string" ? body.storagePath : "";
    let resolvedPath: string;
    try {
      resolvedPath = resolveSafeTrainingPath(storagePath);
    } catch {
      return jsonError("Invalid file path.", 400);
    }
    try {
      const stat = await fsp.stat(resolvedPath);
      if (!stat.isFile()) return jsonError("Training file not found.", 404);
    } catch {
      return jsonError("Training file not found.", 404);
    }

    const exp = Date.now() + SIGNED_URL_TTL_MS;
    const dl = body.download ? "1" : "0";
    const fileName =
      typeof body.fileName === "string" && body.fileName.trim()
        ? sanitizeTrainingFileName(body.fileName)
        : storagePath;
    const sig = signStreamParams(storagePath, exp, dl, fileName);
    const signedUrl =
      `/api/training-files/stream?path=${encodeURIComponent(storagePath)}` +
      `&exp=${exp}&dl=${dl}&name=${encodeURIComponent(fileName)}&sig=${encodeURIComponent(sig)}`;
    return Response.json({ signedUrl });
  }

  if (!actor.isAdmin) {
    return jsonError("Only administrators can upload, replace, or delete training materials.", 403);
  }

  if (pathname === "/api/training-files/upload-init" && request.method === "POST") {
    cleanupExpiredPendingUploads();
    let body: { fileName?: string; fileSize?: number; mimeType?: string };
    try {
      body = (await request.json()) as { fileName?: string; fileSize?: number; mimeType?: string };
    } catch {
      return jsonError("Invalid upload request.", 400);
    }

    const rawName = typeof body.fileName === "string" ? body.fileName.trim() : "";
    const fileSize = typeof body.fileSize === "number" ? body.fileSize : 0;
    if (!rawName || !getTrainingFileType(rawName)) {
      return jsonError(
        "Unsupported file type. Allowed formats: MP4, MOV, AVI, MKV, MP3, WAV, M4A, PDF, XLS, XLSX, CSV, DOC, DOCX, PPT, PPTX, TXT.",
        400,
      );
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > TRAINING_MAX_FILE_BYTES) {
      return jsonError("File size must be between 1 byte and 500 MB.", 400);
    }

    const uploadId = crypto.randomUUID();
    const safeName = sanitizeTrainingFileName(rawName);
    const storagePath = `${crypto.randomUUID()}-${safeName}`;
    const tempPath = resolveTempUploadPath(uploadId);

    await fsp.mkdir(TRAINING_FILES_DIR, { recursive: true });
    await fsp.writeFile(tempPath, Buffer.alloc(0));

    getPendingUploads().set(uploadId, {
      uploadId,
      storagePath,
      tempPath,
      expectedSize: fileSize,
      receivedBytes: 0,
      userId: actor.userId,
      mimeType: resolveTrainingMimeType(rawName, body.mimeType),
      createdAt: Date.now(),
    });

    return Response.json({ uploadId, storagePath, chunkSize: TRAINING_CHUNK_SIZE });
  }

  if (pathname === "/api/training-files/upload-chunk" && request.method === "PUT") {
    const uploadId = url.searchParams.get("uploadId") ?? "";
    const offset = Number(url.searchParams.get("offset") ?? "-1");
    const entry = getPendingUploads().get(uploadId);
    if (!entry || entry.userId !== actor.userId) {
      return jsonError("Upload session not found or expired.", 404);
    }
    if (!Number.isInteger(offset) || offset !== entry.receivedBytes) {
      return jsonError("Upload chunk offset mismatch.", 409);
    }

    const arrayBuf = await request.arrayBuffer();
    const chunk = Buffer.from(arrayBuf);
    if (chunk.length === 0 || chunk.length > MAX_CHUNK_BYTES) {
      return jsonError("Invalid upload chunk size.", 400);
    }
    if (entry.receivedBytes + chunk.length > entry.expectedSize) {
      return jsonError("Uploaded data exceeds declared file size.", 400);
    }

    await fsp.appendFile(entry.tempPath, chunk);
    entry.receivedBytes += chunk.length;
    return Response.json({ ok: true, receivedBytes: entry.receivedBytes });
  }

  if (pathname === "/api/training-files/upload-complete" && request.method === "POST") {
    let body: { uploadId?: string };
    try {
      body = (await request.json()) as { uploadId?: string };
    } catch {
      return jsonError("Invalid request body.", 400);
    }
    const uploadId = typeof body.uploadId === "string" ? body.uploadId : "";
    const entry = getPendingUploads().get(uploadId);
    if (!entry || entry.userId !== actor.userId) {
      return jsonError("Upload session not found or expired.", 404);
    }
    if (entry.receivedBytes !== entry.expectedSize) {
      return jsonError("Upload is incomplete. Please retry the upload.", 400);
    }

    const finalPath = resolveSafeTrainingPath(entry.storagePath);
    await fsp.rename(entry.tempPath, finalPath);
    getPendingUploads().delete(uploadId);
    return Response.json({ ok: true, storagePath: entry.storagePath, size: entry.expectedSize });
  }

  if (pathname === "/api/training-files/object" && request.method === "DELETE") {
    let body: { storagePath?: string };
    try {
      body = (await request.json()) as { storagePath?: string };
    } catch {
      return jsonError("Invalid request body.", 400);
    }
    const storagePath = typeof body.storagePath === "string" ? body.storagePath : "";
    let resolvedPath: string;
    let archivedPath: string;
    try {
      resolvedPath = resolveSafeTrainingPath(storagePath);
      archivedPath = resolveSafeTrainingArchivePath(storagePath);
    } catch {
      return jsonError("Invalid storage path.", 400);
    }
    if (fs.existsSync(resolvedPath)) {
      await fsp.mkdir(TRAINING_ARCHIVE_DIR, { recursive: true });
      await fsp.copyFile(resolvedPath, archivedPath);
      await fsp.rm(resolvedPath, { force: true });
    }
    return Response.json({ ok: true, archived: true });
  }

  return jsonError("Not found", 404);
}
