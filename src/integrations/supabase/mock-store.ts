import type { Database } from "./types";

export type TableName = keyof Database["public"]["Tables"];
export type Row = Record<string, unknown>;

export interface MockAuthUser {
  id: string;
  email: string;
  password: string;
  username: string;
  user_metadata?: Record<string, unknown>;
  created_at: string;
}

export interface StoredFile {
  bucket: string;
  path: string;
  contentType: string;
  base64: string;
}

export interface MockStore {
  authUsers: MockAuthUser[];
  tables: Record<TableName, Row[]>;
  files: Map<string, StoredFile>;
}

export interface ArchiveEntry {
  id: string;
  archivedAt: string;
  recoveredAt?: string;
  actorUserId: string;
  reason: "deleted" | "replaced";
  entityType: string;
  table: TableName | "user_account" | "storage_file";
  label: string;
  rows: Partial<Record<TableName, Row[]>>;
  authUsers?: MockAuthUser[];
  files?: StoredFile[];
  trainingFiles?: string[];
}

export interface BackupSnapshotInfo {
  id: string;
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  reason: string;
  counts: {
    users: number;
    messages: number;
    projects: number;
    sheets: number;
    trainingMaterials: number;
    screenshotLogs: number;
    files: number;
  };
}

export interface DataProtectionStatus {
  persistenceEnabled: boolean;
  autoCleanupDisabled: true;
  snapshots: BackupSnapshotInfo[];
  archive: ArchiveEntry[];
  summary: {
    users: number;
    messages: number;
    projects: number;
    sheets: number;
    trainingMaterials: number;
    screenshotLogs: number;
    files: number;
    archivedCount: number;
    snapshotCount: number;
  };
}

export type FilterOp =
  | { type: "eq"; column: string; value: unknown }
  | { type: "neq"; column: string; value: unknown }
  | { type: "in"; column: string; values: unknown[] }
  | { type: "is"; column: string; value: unknown }
  | { type: "not"; column: string; op: string; value: unknown }
  | { type: "ilike"; column: string; pattern: string };

export interface QueryOp {
  kind: "query";
  table: TableName;
  action: "select" | "insert" | "update" | "upsert" | "delete";
  columns?: string;
  selectOptions?: { count?: "exact"; head?: boolean };
  payload?: Row | Row[];
  upsertOptions?: { onConflict?: string; ignoreDuplicates?: boolean };
  filters: FilterOp[];
  orderBy?: { column: string; ascending: boolean }[];
  limitCount?: number;
  rangeBounds?: { from: number; to: number };
  singleMode?: "single" | "maybeSingle";
  returnSelect?: string;
  actorUserId?: string;
  isAdmin?: boolean;
}

export interface RpcOp {
  kind: "rpc";
  fn: string;
  args?: Record<string, unknown>;
  actorUserId?: string;
}

export interface AuthOp {
  kind: "auth";
  action:
    | "signInWithPassword"
    | "getUser"
    | "updateUser"
    | "adminCreateUser"
    | "adminUpdateUserById"
    | "adminDeleteUser";
  email?: string;
  password?: string;
  userId?: string;
  username?: string;
  token?: string;
  data?: Record<string, unknown>;
}

export interface StorageOp {
  kind: "storage";
  action: "upload" | "remove" | "createSignedUrl";
  bucket: string;
  path?: string;
  paths?: string[];
  contentType?: string;
  base64?: string;
}

export type MockOperation = QueryOp | RpcOp | AuthOp | StorageOp;

export interface MockResponse<T = unknown> {
  data: T;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

const STORE_KEY = "__matchqaMockStoreV1";
const MTIME_KEY = "__matchqaMockStoreMtimeV1";
const LAST_SNAPSHOT_AT_KEY = "__matchqaMockLastSnapshotAtV1";
const TEST_DATA_DIR_KEY = "__matchqaTestDataDirV1";

const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const MAX_SNAPSHOT_FILES = 50;
const MAX_ARCHIVE_ENTRIES = 1000;
const MAX_REMOVED_FILES_INDEX = 500;

type SerializedStore = {
  authUsers?: MockAuthUser[];
  tables?: Partial<Record<TableName, Row[]>>;
  files?: [string, StoredFile][];
};

function createEmptyStore(): MockStore {
  return {
    authUsers: [],
    tables: {
      match_logs: [],
      monthly_summaries: [],
      profiles: [],
      project_members: [],
      projects: [],
      push_message_deliveries: [],
      push_subscriptions: [],
      qd_action_permissions: [],
      qd_chat_logo: [],
      qd_messages: [],
      qd_reactions: [],
      qd_saved_items: [],
      qd_screenshot_logs: [],
      qd_verification_events: [],
      qd_verifications: [],
      sheets: [],
      training_materials: [],
      user_roles: [],
    },
    files: new Map(),
  };
}

export function __setMockDataDirForTests(dir: string | null): void {
  const g = globalThis as Record<string, unknown>;
  g[TEST_DATA_DIR_KEY] = dir;
  delete g[STORE_KEY];
  delete g[MTIME_KEY];
  delete g[LAST_SNAPSHOT_AT_KEY];
}

function getTestDataDir(): string | null {
  const g = globalThis as Record<string, unknown>;
  return typeof g[TEST_DATA_DIR_KEY] === "string" ? (g[TEST_DATA_DIR_KEY] as string) : null;
}

function canUseDiskStore(): boolean {
  if (typeof process === "undefined") return false;
  if (getTestDataDir() !== null) return true;
  return typeof window === "undefined" && !process.env["VITEST"];
}

function baseDataDir(): string {
  const testDir = getTestDataDir();
  if (testDir) return testDir;
  return `${process.cwd()}/.data`;
}

function diskStorePath(): string {
  return `${baseDataDir()}/mock-store.json`;
}

function backupsDir(): string {
  return `${baseDataDir()}/backups`;
}

function snapshotsDir(): string {
  return `${backupsDir()}/snapshots`;
}

function previousBackupPath(): string {
  return `${backupsDir()}/mock-store.previous.json`;
}

function archiveFilePath(): string {
  return `${backupsDir()}/archive.json`;
}

function removedFilesPath(): string {
  return `${backupsDir()}/removed-files.json`;
}

function getNodeModule<T>(name: string): T | null {
  if (typeof process === "undefined") return null;
  const getter = (process as unknown as { getBuiltinModule?: (id: string) => unknown })
    .getBuiltinModule;
  if (typeof getter !== "function") return null;
  return (getter(name) as T | undefined) ?? null;
}

function writeFileAtomicSync(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
  filePath: string,
  content: string,
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function hydrateStoreFromParsed(parsed: SerializedStore): MockStore | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const base = createEmptyStore();
  if (Array.isArray(parsed.authUsers)) base.authUsers = parsed.authUsers;
  if (parsed.tables && typeof parsed.tables === "object") {
    for (const key of Object.keys(base.tables) as TableName[]) {
      if (Array.isArray(parsed.tables[key])) base.tables[key] = parsed.tables[key]!;
    }
  }
  if (Array.isArray(parsed.files)) {
    base.files = new Map(parsed.files);
  }
  return base;
}

function parseStoreJsonFile(
  fs: typeof import("node:fs"),
  targetPath: string,
): { store: MockStore; raw: string } | null {
  try {
    if (!fs.existsSync(targetPath)) return null;
    const raw = fs.readFileSync(targetPath, "utf8");
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as SerializedStore;
    const store = hydrateStoreFromParsed(parsed);
    if (!store) return null;
    return { store, raw };
  } catch {
    return null;
  }
}

function serializeStore(store: MockStore): string {
  return JSON.stringify({
    authUsers: store.authUsers,
    tables: store.tables,
    files: [...store.files.entries()],
  });
}

function storeHasAnyData(store: MockStore): boolean {
  if (store.authUsers.length > 0 || store.files.size > 0) return true;
  return Object.values(store.tables).some((rows) => rows.length > 0);
}

function countStoreEntities(store: MockStore): BackupSnapshotInfo["counts"] {
  return {
    users: store.authUsers.length,
    messages: store.tables.qd_messages.length,
    projects: store.tables.projects.length,
    sheets: store.tables.sheets.length,
    trainingMaterials: store.tables.training_materials.length,
    screenshotLogs: store.tables.qd_screenshot_logs.length,
    files: store.files.size,
  };
}

function sanitizeSnapshotReason(reason: string): string {
  const clean = reason
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return clean || "auto";
}

function listSnapshotFilesSorted(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
): string[] {
  const dir = snapshotsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.includes(".tmp."))
    .sort()
    .reverse()
    .map((f) => path.join(dir, f));
}

function writeSnapshotFile(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
  store: MockStore,
  reason: string,
  payload?: string,
): BackupSnapshotInfo | null {
  try {
    const dir = snapshotsDir();
    fs.mkdirSync(dir, { recursive: true });
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const safeReason = sanitizeSnapshotReason(reason);
    const id = `${stamp}--${safeReason}`;
    const fileName = `${id}.json`;
    const targetPath = path.join(dir, fileName);
    const json = payload ?? serializeStore(store);
    writeFileAtomicSync(fs, path, targetPath, json);

    const g = globalThis as Record<string, unknown>;
    g[LAST_SNAPSHOT_AT_KEY] = now.getTime();

    const files = listSnapshotFilesSorted(fs, path);
    if (files.length > MAX_SNAPSHOT_FILES) {
      for (const oldFile of files.slice(MAX_SNAPSHOT_FILES)) {
        try {
          fs.unlinkSync(oldFile);
        } catch {
          // ignore pruning error
        }
      }
    }

    return {
      id,
      fileName,
      createdAt: now.toISOString(),
      sizeBytes: Buffer.byteLength(json, "utf8"),
      reason: safeReason,
      counts: countStoreEntities(store),
    };
  } catch {
    return null;
  }
}

function maybeWriteAutoSnapshot(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
  store: MockStore,
  reason: string,
  force = false,
): void {
  if (!storeHasAnyData(store)) return;
  const g = globalThis as Record<string, unknown>;
  const lastAt =
    typeof g[LAST_SNAPSHOT_AT_KEY] === "number" ? (g[LAST_SNAPSHOT_AT_KEY] as number) : 0;
  const now = Date.now();
  if (
    force ||
    now - lastAt >= AUTO_SNAPSHOT_INTERVAL_MS ||
    listSnapshotFilesSorted(fs, path).length === 0
  ) {
    writeSnapshotFile(fs, path, store, reason);
  }
}

function recoverStoreFromBackups(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
  primaryPath: string,
): MockStore | null {
  if (fs.existsSync(primaryPath)) {
    try {
      const corruptPath = `${backupsDir()}/corrupt-mock-store-${Date.now()}.json`;
      fs.mkdirSync(path.dirname(corruptPath), { recursive: true });
      fs.copyFileSync(primaryPath, corruptPath);
    } catch {
      // ignore corrupt preservation failure
    }
  }

  const candidates = [previousBackupPath(), ...listSnapshotFilesSorted(fs, path)];
  for (const candidate of candidates) {
    const parsed = parseStoreJsonFile(fs, candidate);
    if (parsed) {
      try {
        writeFileAtomicSync(fs, path, primaryPath, parsed.raw);
        const stat = fs.statSync(primaryPath);
        const g = globalThis as Record<string, unknown>;
        g[MTIME_KEY] = stat.mtimeMs;
      } catch {
        // serve recovered store even if primary repair write fails
      }
      return parsed.store;
    }
  }
  return null;
}

function loadDiskStore(): MockStore | null {
  if (!canUseDiskStore()) return null;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    const path = getNodeModule<typeof import("node:path")>("node:path");
    if (!fs || !path) return null;
    const filePath = diskStorePath();
    if (!fs.existsSync(filePath)) {
      return recoverStoreFromBackups(fs, path, filePath);
    }
    const parsed = parseStoreJsonFile(fs, filePath);
    if (!parsed) {
      return recoverStoreFromBackups(fs, path, filePath);
    }
    const stat = fs.statSync(filePath);
    const g = globalThis as Record<string, unknown>;
    g[MTIME_KEY] = stat.mtimeMs;
    maybeWriteAutoSnapshot(fs, path, parsed.store, "startup", false);
    return parsed.store;
  } catch {
    return null;
  }
}

function persistMockStore(
  store: MockStore,
  options?: { snapshotReason?: string; forceSnapshot?: boolean },
): void {
  if (!canUseDiskStore()) return;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    const path = getNodeModule<typeof import("node:path")>("node:path");
    if (!fs || !path) return;
    const filePath = diskStorePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    if (fs.existsSync(filePath)) {
      const existing = parseStoreJsonFile(fs, filePath);
      if (existing && storeHasAnyData(existing.store)) {
        writeFileAtomicSync(fs, path, previousBackupPath(), existing.raw);
      }
    }

    const payload = serializeStore(store);
    writeFileAtomicSync(fs, path, filePath, payload);
    const stat = fs.statSync(filePath);
    const g = globalThis as Record<string, unknown>;
    g[MTIME_KEY] = stat.mtimeMs;

    maybeWriteAutoSnapshot(
      fs,
      path,
      store,
      options?.snapshotReason ?? "auto",
      Boolean(options?.forceSnapshot),
    );
  } catch {
    // ignore disk write failure
  }
}

function loadArchiveEntries(fs: typeof import("node:fs"), filePath: string): ArchiveEntry[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ArchiveEntry[]) : [];
  } catch {
    return [];
  }
}

function appendArchiveEntry(entry: ArchiveEntry): void {
  if (!canUseDiskStore()) return;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    const path = getNodeModule<typeof import("node:path")>("node:path");
    if (!fs || !path) return;
    const filePath = archiveFilePath();
    const list = loadArchiveEntries(fs, filePath);
    list.unshift(entry);
    if (list.length > MAX_ARCHIVE_ENTRIES) list.length = MAX_ARCHIVE_ENTRIES;
    writeFileAtomicSync(fs, path, filePath, JSON.stringify(list, null, 2));
  } catch {
    // ignore archive error
  }
}

function loadRemovedFilesMap(fs: typeof import("node:fs")): Record<string, StoredFile> {
  try {
    const filePath = removedFilesPath();
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredFile>;
  } catch {
    return {};
  }
}

function archiveRemovedStorageFile(stored: StoredFile): void {
  if (!canUseDiskStore()) return;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    const path = getNodeModule<typeof import("node:path")>("node:path");
    if (!fs || !path) return;
    const map = loadRemovedFilesMap(fs);
    const key = `${stored.bucket}:${stored.path}`;
    map[key] = stored;
    const keys = Object.keys(map);
    if (keys.length > MAX_REMOVED_FILES_INDEX) {
      for (const oldKey of keys.slice(0, keys.length - MAX_REMOVED_FILES_INDEX)) {
        delete map[oldKey];
      }
    }
    writeFileAtomicSync(fs, path, removedFilesPath(), JSON.stringify(map));
  } catch {
    // ignore removed-file archive error
  }
}

function findStoredOrArchivedFile(
  store: MockStore,
  bucket: string,
  filePath: string,
): StoredFile | null {
  const key = `${bucket}:${filePath}`;
  const active = store.files.get(key);
  if (active) return active;
  if (!canUseDiskStore()) return null;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    if (!fs) return null;
    const map = loadRemovedFilesMap(fs);
    return map[key] ?? null;
  } catch {
    return null;
  }
}

export function getMockStore(): MockStore {
  const g = globalThis as Record<string, unknown>;
  if (canUseDiskStore()) {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    const filePath = diskStorePath();
    if (fs && fs.existsSync(filePath)) {
      try {
        const mtimeMs = fs.statSync(filePath).mtimeMs;
        const loadedMtime = typeof g[MTIME_KEY] === "number" ? (g[MTIME_KEY] as number) : -1;
        if (!g[STORE_KEY] || mtimeMs > loadedMtime) {
          const reloaded = loadDiskStore();
          if (reloaded) g[STORE_KEY] = reloaded;
        }
      } catch {
        // ignore stat error
      }
    }
  }
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = loadDiskStore() ?? createEmptyStore();
  }
  return g[STORE_KEY] as MockStore;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): string {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return new TextDecoder().decode(fromBase64(padded));
}

export function createMockJwt(user: { id: string; email: string; username: string }): string {
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      username: user.username,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
    }),
  );
  return `${header}.${payload}.mock-signature`;
}

export function decodeMockJwt(
  token: string,
): { sub: string; email?: string; username?: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(parts[1])) as {
      sub?: unknown;
      email?: unknown;
      username?: unknown;
    };
    if (typeof parsed.sub !== "string" || !parsed.sub) return null;
    const result: { sub: string; email?: string; username?: string } = { sub: parsed.sub };
    if (typeof parsed.email === "string") result.email = parsed.email;
    if (typeof parsed.username === "string") result.username = parsed.username;
    return result;
  } catch {
    return null;
  }
}

function istDateKey(isoDate?: string): string {
  const date = isoDate ? new Date(isoDate) : new Date();
  try {
    return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function ilikeToRegex(pattern: string): RegExp {
  let regex = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? "";
    if (ch === "\\" && i + 1 < pattern.length) {
      const next = pattern[++i] ?? "";
      regex += next.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (ch === "%") {
      regex += ".*";
    } else if (ch === "_") {
      regex += ".";
    } else {
      regex += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  regex += "$";
  return new RegExp(regex, "is");
}

function matchesFilter(row: Row, filter: FilterOp): boolean {
  const val = row[filter.column];
  switch (filter.type) {
    case "eq":
      return val === filter.value;
    case "neq":
      return val !== filter.value;
    case "in":
      return filter.values.includes(val);
    case "is":
      return (val ?? null) === (filter.value ?? null);
    case "not":
      if (filter.op === "is") return (val ?? null) !== (filter.value ?? null);
      if (filter.op === "eq") return val !== filter.value;
      return true;
    case "ilike": {
      if (typeof val !== "string") return false;
      return ilikeToRegex(filter.pattern).test(val);
    }
  }
}

function applyFilters(rows: Row[], filters: FilterOp[]): Row[] {
  if (filters.length === 0) return rows;
  return rows.filter((row) => filters.every((f) => matchesFilter(row, f)));
}

function applyOrdering(rows: Row[], orderBy: { column: string; ascending: boolean }[]): Row[] {
  if (orderBy.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const { column, ascending } of orderBy) {
      const av = a[column];
      const bv = b[column];
      if (av === bv) continue;
      if (av == null) return ascending ? -1 : 1;
      if (bv == null) return ascending ? 1 : -1;
      const cmp = String(av).localeCompare(String(bv));
      if (cmp !== 0) return ascending ? cmp : -cmp;
    }
    return 0;
  });
}

function isUserActive(store: MockStore, userId: unknown): boolean {
  if (typeof userId !== "string" || !userId) return false;
  const profile = store.tables.profiles.find((p) => p["id"] === userId);
  if (!profile) return true;
  return profile["is_active"] !== false;
}

function hasRole(store: MockStore, userId: unknown, role: string): boolean {
  if (typeof userId !== "string" || !isUserActive(store, userId)) return false;
  return store.tables.user_roles.some((r) => r["user_id"] === userId && r["role"] === role);
}

function isTeamMember(store: MockStore, userId: unknown): boolean {
  if (typeof userId !== "string" || !isUserActive(store, userId)) return false;
  return store.tables.user_roles.some((r) => r["user_id"] === userId);
}

function isUserAdmin(store: MockStore, userId: string): boolean {
  return hasRole(store, userId, "admin");
}

function usernameForId(store: MockStore, userId: unknown): string {
  if (typeof userId !== "string") return "";
  const profile = store.tables.profiles.find((p) => p["id"] === userId);
  return typeof profile?.["username"] === "string" ? profile["username"] : "";
}

function displayNameForId(store: MockStore, userId: unknown): string {
  if (typeof userId !== "string") return "";
  const profile = store.tables.profiles.find((p) => p["id"] === userId);
  const fullName = typeof profile?.["full_name"] === "string" ? profile["full_name"].trim() : "";
  if (fullName) return fullName;
  return typeof profile?.["username"] === "string" ? profile["username"] : "";
}

function projectRowsWithJoin(
  store: MockStore,
  table: TableName,
  rows: Row[],
  selectStr?: string,
): Row[] {
  const cloned = rows.map((r) => ({ ...r }));
  if (table === "qd_messages" && selectStr && selectStr.includes("qd_reactions")) {
    for (const msg of cloned) {
      msg["qd_reactions"] = store.tables.qd_reactions
        .filter((r) => r["message_id"] === msg["id"])
        .map((r) => ({ username: r["username"], emoji: r["emoji"] }));
    }
  }
  return cloned;
}

function applyVisibilityFilter(store: MockStore, op: QueryOp, rows: Row[]): Row[] {
  if (!op.actorUserId || op.isAdmin || isUserAdmin(store, op.actorUserId)) return rows;
  if (op.table === "projects") {
    const memberProjectIds = new Set(
      store.tables.project_members
        .filter((m) => m["user_id"] === op.actorUserId)
        .map((m) => m["project_id"]),
    );
    return rows.filter((p) => memberProjectIds.has(p["id"]));
  }
  return rows;
}

function finalizeRows(
  store: MockStore,
  op: QueryOp,
  rows: Row[],
  selectStr?: string,
): MockResponse {
  if (op.selectOptions?.head) {
    return { data: null, error: null, count: rows.length };
  }
  const out = projectRowsWithJoin(store, op.table, rows, selectStr);
  if (op.singleMode === "single") {
    if (out.length === 0) {
      return { data: null, error: { message: "Row not found", code: "PGRST116" } };
    }
    return { data: out[0], error: null, count: op.selectOptions?.count ? rows.length : null };
  }
  if (op.singleMode === "maybeSingle") {
    return {
      data: out[0] ?? null,
      error: null,
      count: op.selectOptions?.count ? rows.length : null,
    };
  }
  return { data: out, error: null, count: op.selectOptions?.count ? rows.length : null };
}

function prepareInsertRow(
  store: MockStore,
  table: TableName,
  input: Row,
): { row?: Row; error?: string } {
  const now = new Date().toISOString();
  const row: Row = { ...input };

  if (
    table !== "qd_verifications" &&
    table !== "qd_action_permissions" &&
    table !== "project_members" &&
    table !== "push_message_deliveries"
  ) {
    if (!row["id"]) row["id"] = crypto.randomUUID();
  }
  if (!row["created_at"] && table !== "qd_chat_logo" && table !== "qd_verifications") {
    row["created_at"] = now;
  }
  if (
    table === "sheets" ||
    table === "push_subscriptions" ||
    table === "monthly_summaries" ||
    table === "training_materials"
  ) {
    if (!row["updated_at"]) row["updated_at"] = now;
  }

  if (table === "projects") {
    row["website"] = row["website"] ?? "";
    row["instructions"] = row["instructions"] ?? "";
  }
  if (table === "sheets") {
    row["description"] = row["description"] ?? "";
  }
  if (table === "training_materials") {
    row["category"] = row["category"] ?? "General";
    row["description"] = row["description"] ?? "";
    row["storage_bucket"] = row["storage_bucket"] ?? "training-materials";
    row["uploaded_by_username"] =
      displayNameForId(store, row["uploaded_by"]) ||
      (typeof row["uploaded_by_username"] === "string" ? row["uploaded_by_username"] : "");
  }
  if (table === "monthly_summaries") {
    row["total_production"] = row["total_production"] ?? 0;
    row["completed_production"] = row["completed_production"] ?? 0;
    row["production_target"] = row["production_target"] ?? 0;
    row["qc_total_checked"] = row["qc_total_checked"] ?? 0;
    row["qc_correct_match"] = row["qc_correct_match"] ?? 0;
    row["qc_wrong_match"] = row["qc_wrong_match"] ?? 0;
    row["qc_skip_count"] = row["qc_skip_count"] ?? 0;
    row["qc_errors"] = row["qc_errors"] ?? 0;
    row["daily_production"] = Array.isArray(row["daily_production"]) ? row["daily_production"] : [];
    row["user_metrics"] = Array.isArray(row["user_metrics"]) ? row["user_metrics"] : [];
    row["notes"] = row["notes"] ?? "";
    row["sheet_url"] = row["sheet_url"] ?? "";
    row["updated_by_username"] = row["updated_by_username"] ?? "";
  }
  if (table === "qd_messages") {
    const authorUsername =
      usernameForId(store, row["author_id"]) ||
      (typeof row["author_username"] === "string" ? row["author_username"] : "");
    row["author_username"] = authorUsername;
    row["body"] = row["body"] ?? "";
    if (row["reply_to"]) {
      const parent = store.tables.qd_messages.find((m) => m["id"] === row["reply_to"]);
      if (!parent) {
        return { error: "The message you replied to no longer exists." };
      }
      if (parent["reply_to"]) {
        row["reply_to"] = parent["reply_to"];
      }
    } else {
      row["reply_to"] = null;
    }
  }
  if (table === "qd_reactions" || table === "qd_saved_items") {
    row["username"] =
      usernameForId(store, row["user_id"]) ||
      (typeof row["username"] === "string" ? row["username"] : "");
  }
  return { row };
}

function handleAfterInsert(store: MockStore, table: TableName, row: Row) {
  if (table === "qd_messages") {
    const path = row["attachment_path"];
    const type = row["attachment_type"];
    if (typeof path === "string" && path && typeof type === "string" && type.startsWith("image/")) {
      const createdAt =
        typeof row["created_at"] === "string" ? row["created_at"] : new Date().toISOString();
      store.tables.qd_screenshot_logs.push({
        id: crypto.randomUUID(),
        message_id: row["id"],
        author_id: row["author_id"] ?? null,
        author_username: row["author_username"] ?? "",
        attachment_name: row["attachment_name"] ?? "image",
        attachment_path: path,
        attachment_type: type,
        upload_date: istDateKey(createdAt),
        created_at: createdAt,
      });
    }
  }
}

function hasUserScopedFilter(op: QueryOp): boolean {
  if (!op.actorUserId) return false;
  return op.filters.some(
    (f) => f.type === "eq" && f.column === "user_id" && f.value === op.actorUserId,
  );
}

function buildArchiveLabel(table: TableName, rows: Row[]): string {
  const first = rows[0] ?? {};
  const countSuffix = rows.length > 1 ? ` (+${rows.length - 1} more)` : "";
  switch (table) {
    case "projects":
      return `${String(first["name"] ?? "Project")}${countSuffix}`;
    case "sheets":
      return `${String(first["name"] ?? "Sheet")}${countSuffix}`;
    case "training_materials":
      return `${String(first["title"] ?? first["file_name"] ?? "Training item")}${countSuffix}`;
    case "qd_messages": {
      const preview = String(first["body"] || first["attachment_name"] || "Query message").slice(
        0,
        60,
      );
      const author = String(first["author_username"] || "user");
      return `@${author}: ${preview}${countSuffix}`;
    }
    case "qd_screenshot_logs":
      return `${String(first["upload_date"] ?? "")} screenshots (${rows.length})`;
    case "monthly_summaries":
      return `Monthly summary ${String(first["month"] ?? "")}${countSuffix}`;
    case "qd_chat_logo":
      return "Query Chat logo";
    case "match_logs":
      return `Match log (${rows.length})`;
    case "push_subscriptions":
      return `Notification subscription (${rows.length})`;
    default:
      return `${table} (${rows.length})`;
  }
}

const ARCHIVED_TABLES = new Set<TableName>([
  "projects",
  "sheets",
  "qd_messages",
  "qd_screenshot_logs",
  "training_materials",
  "monthly_summaries",
  "match_logs",
  "qd_chat_logo",
  "push_subscriptions",
]);

function cloneRows(rows: Row[]): Row[] {
  return rows.map((r) => JSON.parse(JSON.stringify(r)) as Row);
}

export function executeMockQuery(op: QueryOp): MockResponse {
  const store = getMockStore();
  const tableRows = store.tables[op.table];
  if (!tableRows) {
    return { data: null, error: { message: `Unknown table: ${op.table}` } };
  }

  if (op.action === "select") {
    const member = isTeamMember(store, op.actorUserId);
    if (!op.isAdmin && !member) {
      if (op.table === "profiles" && op.actorUserId) {
        const own = tableRows.filter((p) => p["id"] === op.actorUserId);
        return finalizeRows(store, op, applyFilters(own, op.filters), op.columns);
      }
      if (op.table === "user_roles" && op.actorUserId) {
        const own = tableRows.filter((r) => r["user_id"] === op.actorUserId);
        return finalizeRows(store, op, applyFilters(own, op.filters), op.columns);
      }
      return { data: null, error: { message: "permission denied", code: "42501" } };
    }
    let matched = applyVisibilityFilter(store, op, tableRows);
    matched = applyFilters(matched, op.filters);
    const totalCount = matched.length;
    matched = applyOrdering(matched, op.orderBy ?? []);
    if (op.rangeBounds) {
      matched = matched.slice(op.rangeBounds.from, op.rangeBounds.to + 1);
    } else if (typeof op.limitCount === "number") {
      matched = matched.slice(0, op.limitCount);
    }
    const res = finalizeRows(store, op, matched, op.columns);
    if (op.selectOptions?.count) res.count = totalCount;
    return res;
  }

  if (!op.isAdmin) {
    const actorIsAdmin = Boolean(op.actorUserId && isUserAdmin(store, op.actorUserId));
    const adminTables: TableName[] = [
      "profiles",
      "user_roles",
      "qd_action_permissions",
      "qd_verifications",
      "qd_verification_events",
      "projects",
      "project_members",
      "sheets",
      "qd_chat_logo",
      "qd_screenshot_logs",
      "monthly_summaries",
      "training_materials",
    ];
    if (adminTables.includes(op.table)) {
      const canWriteAdminManagedTable =
        (op.table === "projects" ||
          op.table === "sheets" ||
          op.table === "qd_chat_logo" ||
          op.table === "project_members" ||
          op.table === "qd_screenshot_logs" ||
          op.table === "qd_action_permissions" ||
          op.table === "monthly_summaries" ||
          op.table === "training_materials") &&
        actorIsAdmin;
      if (!canWriteAdminManagedTable) {
        return {
          data: null,
          error: { message: `permission denied for table ${op.table}`, code: "42501" },
        };
      }
    }

    // Permanent data protection: regular users can never delete or overwrite protected records.
    if (op.action === "delete") {
      const allowSelfToggle =
        (op.table === "qd_reactions" || op.table === "qd_saved_items") &&
        isTeamMember(store, op.actorUserId) &&
        hasUserScopedFilter(op);
      if (!actorIsAdmin && !allowSelfToggle) {
        return {
          data: null,
          error: { message: `Only administrators can delete ${op.table} records.`, code: "42501" },
        };
      }
    }

    if (
      op.action === "update" &&
      (op.table === "qd_messages" ||
        op.table === "match_logs" ||
        op.table === "push_message_deliveries") &&
      !actorIsAdmin
    ) {
      return {
        data: null,
        error: { message: `permission denied for table ${op.table}`, code: "42501" },
      };
    }

    if (
      (op.table === "push_subscriptions" || op.table === "push_message_deliveries") &&
      !actorIsAdmin
    ) {
      return {
        data: null,
        error: { message: `permission denied for table ${op.table}`, code: "42501" },
      };
    }

    if (
      (op.table === "qd_messages" ||
        op.table === "qd_reactions" ||
        op.table === "qd_saved_items" ||
        op.table === "match_logs") &&
      !isTeamMember(store, op.actorUserId)
    ) {
      return {
        data: null,
        error: { message: `permission denied for table ${op.table}`, code: "42501" },
      };
    }
  }

  if (op.action === "insert") {
    const inputs = Array.isArray(op.payload) ? op.payload : op.payload ? [op.payload] : [];
    const inserted: Row[] = [];
    for (const item of inputs) {
      if (op.table === "push_message_deliveries") {
        if (tableRows.some((r) => r["message_id"] === item["message_id"])) {
          return {
            data: null,
            error: { message: "duplicate key value violates unique constraint", code: "23505" },
          };
        }
      }
      const prepared = prepareInsertRow(store, op.table, item);
      if (prepared.error || !prepared.row) {
        return { data: null, error: { message: prepared.error ?? "Insert failed" } };
      }
      tableRows.push(prepared.row);
      handleAfterInsert(store, op.table, prepared.row);
      inserted.push(prepared.row);
    }
    persistMockStore(store, { snapshotReason: `insert-${op.table}` });
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, inserted, op.returnSelect);
    }
    return { data: inserted, error: null };
  }

  if (op.action === "upsert") {
    const inputs = Array.isArray(op.payload) ? op.payload : op.payload ? [op.payload] : [];
    const conflictCols = (op.upsertOptions?.onConflict ?? "id")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const affected: Row[] = [];
    for (const item of inputs) {
      const idx = tableRows.findIndex((existing) =>
        conflictCols.every((col) => existing[col] === item[col]),
      );
      if (idx >= 0) {
        if (!op.upsertOptions?.ignoreDuplicates) {
          const previous = tableRows[idx]!;
          if (
            op.table === "qd_chat_logo" &&
            typeof previous["storage_path"] === "string" &&
            typeof item["storage_path"] === "string" &&
            previous["storage_path"] !== item["storage_path"]
          ) {
            const prevLogo = findStoredOrArchivedFile(
              store,
              "query-desk-files",
              previous["storage_path"],
            );
            appendArchiveEntry({
              id: crypto.randomUUID(),
              archivedAt: new Date().toISOString(),
              actorUserId: op.actorUserId ?? "admin",
              reason: "replaced",
              entityType: "qd_chat_logo",
              table: "qd_chat_logo",
              label: "Replaced Query Chat logo",
              rows: { qd_chat_logo: cloneRows([previous]) },
              ...(prevLogo ? { files: [prevLogo] } : {}),
            });
          }
          tableRows[idx] = { ...previous, ...item };
          if (
            op.table === "sheets" ||
            op.table === "push_subscriptions" ||
            op.table === "monthly_summaries" ||
            op.table === "training_materials"
          ) {
            tableRows[idx]!["updated_at"] = new Date().toISOString();
          }
        }
        affected.push(tableRows[idx]!);
      } else {
        const prepared = prepareInsertRow(store, op.table, item);
        if (prepared.error || !prepared.row) {
          return { data: null, error: { message: prepared.error ?? "Upsert failed" } };
        }
        tableRows.push(prepared.row);
        handleAfterInsert(store, op.table, prepared.row);
        affected.push(prepared.row);
      }
    }
    persistMockStore(store, { snapshotReason: `upsert-${op.table}` });
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, affected, op.returnSelect);
    }
    return { data: affected, error: null };
  }

  if (op.action === "update") {
    const patch = (Array.isArray(op.payload) ? op.payload[0] : op.payload) ?? {};
    const matched = applyFilters(tableRows, op.filters);
    const now = new Date().toISOString();
    for (const row of matched) {
      if (
        op.table === "training_materials" &&
        typeof row["storage_path"] === "string" &&
        typeof patch["storage_path"] === "string" &&
        row["storage_path"] !== patch["storage_path"]
      ) {
        const oldStoragePath = row["storage_path"];
        const oldBucket = String(row["storage_bucket"] ?? "training-materials");
        const oldStored = findStoredOrArchivedFile(store, oldBucket, oldStoragePath);
        appendArchiveEntry({
          id: crypto.randomUUID(),
          archivedAt: now,
          actorUserId: op.actorUserId ?? "admin",
          reason: "replaced",
          entityType: "training_materials",
          table: "training_materials",
          label: `Replaced training: ${String(row["title"] ?? row["file_name"] ?? oldStoragePath)}`,
          rows: { training_materials: cloneRows([row]) },
          ...(oldStored ? { files: [oldStored] } : {}),
          ...(oldBucket === "training-files" ? { trainingFiles: [oldStoragePath] } : {}),
        });
      }
      Object.assign(row, patch);
      if (
        op.table === "sheets" ||
        op.table === "push_subscriptions" ||
        op.table === "monthly_summaries" ||
        op.table === "training_materials"
      ) {
        row["updated_at"] = now;
      }
    }
    persistMockStore(store, { snapshotReason: `update-${op.table}` });
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, matched, op.returnSelect);
    }
    return { data: matched, error: null };
  }

  if (op.action === "delete") {
    const matched = applyFilters(tableRows, op.filters);
    const shouldArchive = matched.length > 0 && ARCHIVED_TABLES.has(op.table);

    let archiveEntry: ArchiveEntry | null = null;
    if (shouldArchive) {
      const archivedRows: Partial<Record<TableName, Row[]>> = {
        [op.table]: cloneRows(matched),
      };
      const attachedFiles: StoredFile[] = [];
      const trainingFiles: string[] = [];

      if (op.table === "qd_messages") {
        const deletedIds = new Set(matched.map((m) => m["id"]));
        archivedRows.qd_reactions = cloneRows(
          store.tables.qd_reactions.filter((r) => deletedIds.has(r["message_id"])),
        );
        archivedRows.qd_saved_items = cloneRows(
          store.tables.qd_saved_items.filter((s) => deletedIds.has(s["message_id"])),
        );
        archivedRows.qd_verifications = cloneRows(
          store.tables.qd_verifications.filter((v) => deletedIds.has(v["screenshot_id"])),
        );
        archivedRows.qd_verification_events = cloneRows(
          store.tables.qd_verification_events.filter((v) => deletedIds.has(v["screenshot_id"])),
        );
        for (const msg of matched) {
          const attPath = msg["attachment_path"];
          if (typeof attPath === "string" && attPath) {
            const file = findStoredOrArchivedFile(store, "query-desk-files", attPath);
            if (file) attachedFiles.push(file);
          }
        }
      } else if (op.table === "projects") {
        const deletedIds = new Set(matched.map((p) => p["id"]));
        archivedRows.project_members = cloneRows(
          store.tables.project_members.filter((m) => deletedIds.has(m["project_id"])),
        );
      } else if (op.table === "qd_chat_logo") {
        for (const row of matched) {
          const logoPath = row["storage_path"];
          if (typeof logoPath === "string" && logoPath) {
            const file = findStoredOrArchivedFile(store, "query-desk-files", logoPath);
            if (file) attachedFiles.push(file);
          }
        }
      } else if (op.table === "training_materials") {
        for (const row of matched) {
          const tPath = row["storage_path"];
          const tBucket = String(row["storage_bucket"] ?? "training-materials");
          if (typeof tPath === "string" && tPath) {
            const file = findStoredOrArchivedFile(store, tBucket, tPath);
            if (file) attachedFiles.push(file);
            if (tBucket === "training-files") trainingFiles.push(tPath);
          }
        }
      }

      archiveEntry = {
        id: crypto.randomUUID(),
        archivedAt: new Date().toISOString(),
        actorUserId: op.actorUserId ?? "admin",
        reason: "deleted",
        entityType: op.table,
        table: op.table,
        label: buildArchiveLabel(op.table, matched),
        rows: archivedRows,
        ...(attachedFiles.length > 0 ? { files: attachedFiles } : {}),
        ...(trainingFiles.length > 0 ? { trainingFiles } : {}),
      };
    }

    const matchedSet = new Set(matched);
    store.tables[op.table] = tableRows.filter((r) => !matchedSet.has(r));

    if (op.table === "qd_messages" && matched.length > 0) {
      const deletedIds = new Set(matched.map((m) => m["id"]));
      for (const log of store.tables.qd_screenshot_logs) {
        if (deletedIds.has(log["message_id"])) {
          log["message_id"] = null;
        }
      }
      store.tables.qd_reactions = store.tables.qd_reactions.filter(
        (r) => !deletedIds.has(r["message_id"]),
      );
      store.tables.qd_saved_items = store.tables.qd_saved_items.filter(
        (s) => !deletedIds.has(s["message_id"]),
      );
      store.tables.qd_verifications = store.tables.qd_verifications.filter(
        (v) => !deletedIds.has(v["screenshot_id"]),
      );
      store.tables.qd_verification_events = store.tables.qd_verification_events.filter(
        (v) => !deletedIds.has(v["screenshot_id"]),
      );
      store.tables.push_message_deliveries = store.tables.push_message_deliveries.filter(
        (d) => !deletedIds.has(d["message_id"]),
      );
    }

    if (op.table === "projects" && matched.length > 0) {
      const deletedIds = new Set(matched.map((p) => p["id"]));
      store.tables.project_members = store.tables.project_members.filter(
        (m) => !deletedIds.has(m["project_id"]),
      );
    }

    if (archiveEntry) {
      appendArchiveEntry(archiveEntry);
    }

    persistMockStore(store, {
      snapshotReason: matched.length > 0 ? `pre-delete-${op.table}` : `delete-${op.table}`,
      forceSnapshot: matched.length > 0 && ARCHIVED_TABLES.has(op.table),
    });
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, matched, op.returnSelect);
    }
    return { data: matched, error: null };
  }

  return { data: null, error: { message: "Unsupported query action" } };
}

export function executeMockRpc(op: RpcOp): MockResponse {
  const store = getMockStore();
  const args = op.args ?? {};

  switch (op.fn) {
    case "app_has_admin": {
      const hasAdmin = store.tables.user_roles.some((r) => r["role"] === "admin");
      return { data: hasAdmin, error: null };
    }
    case "has_role": {
      const userId = args["_user_id"];
      const role = String(args["_role"] ?? "");
      return { data: hasRole(store, userId, role), error: null };
    }
    case "is_team_member": {
      const userId = args["_user_id"];
      return { data: isTeamMember(store, userId), error: null };
    }
    case "is_project_member": {
      const userId = args["_user_id"];
      const projectId = args["_project_id"];
      const ok =
        isUserActive(store, userId) &&
        (isUserAdmin(store, String(userId)) ||
          store.tables.project_members.some(
            (m) => m["user_id"] === userId && m["project_id"] === projectId,
          ));
      return { data: ok, error: null };
    }
    case "qd_verify_screenshot": {
      const actorId = op.actorUserId;
      if (!actorId || !hasRole(store, actorId, "qc")) {
        return {
          data: null,
          error: { message: "Only active QC users can submit QC feedback.", code: "42501" },
        };
      }
      const screenshotId = String(args["p_screenshot_id"] ?? "");
      const choice = String(args["p_choice"] ?? "");
      if (choice !== "correct" && choice !== "wrong" && choice !== "skip") {
        return { data: null, error: { message: "Invalid screenshot action." } };
      }
      const requestId = String(args["p_request_id"] ?? crypto.randomUUID());
      const screenshot = store.tables.qd_messages.find((m) => m["id"] === screenshotId);
      if (
        !screenshot ||
        typeof screenshot["attachment_path"] !== "string" ||
        typeof screenshot["attachment_type"] !== "string" ||
        !screenshot["attachment_type"].startsWith("image/")
      ) {
        return { data: [], error: null };
      }
      const actorName = displayNameForId(store, actorId);
      if (!actorName) {
        return { data: null, error: { message: "Team member not found." } };
      }
      const now = new Date().toISOString();
      const existing = store.tables.qd_verifications.find(
        (v) => v["screenshot_id"] === screenshotId,
      );
      const duplicateRequest = store.tables.qd_verification_events.some(
        (e) => e["id"] === requestId,
      );
      if (existing && (existing["choice"] === choice || duplicateRequest)) {
        return {
          data: [
            {
              screenshot_id: screenshotId,
              choice: existing["choice"],
              actor_username: existing["actor_username"],
              event_id: existing["event_id"],
              updated_at: existing["updated_at"],
              changed: false,
            },
          ],
          error: null,
        };
      }
      const eventId = requestId;
      store.tables.qd_verification_events.push({
        id: eventId,
        screenshot_id: screenshotId,
        choice,
        actor_id: actorId,
        actor_username: actorName,
        screenshot_name:
          typeof screenshot["attachment_name"] === "string"
            ? screenshot["attachment_name"]
            : "screenshot",
        created_at: now,
        push_claimed_at: null,
      });
      if (existing) {
        existing["choice"] = choice;
        existing["actor_id"] = actorId;
        existing["actor_username"] = actorName;
        existing["event_id"] = eventId;
        existing["updated_at"] = now;
      } else {
        store.tables.qd_verifications.push({
          screenshot_id: screenshotId,
          choice,
          actor_id: actorId,
          actor_username: actorName,
          event_id: eventId,
          updated_at: now,
        });
      }
      persistMockStore(store, { snapshotReason: "verify-screenshot" });
      return {
        data: [
          {
            screenshot_id: screenshotId,
            choice,
            actor_username: actorName,
            event_id: eventId,
            updated_at: now,
            changed: true,
          },
        ],
        error: null,
      };
    }
    default:
      return { data: null, error: { message: `Unknown RPC: ${op.fn}` } };
  }
}

export function executeMockAuth(op: AuthOp): MockResponse {
  const store = getMockStore();
  switch (op.action) {
    case "signInWithPassword": {
      const email = (op.email ?? "").trim().toLowerCase();
      const password = op.password ?? "";
      const user = store.authUsers.find((u) => u.email === email && u.password === password);
      if (!user) {
        return {
          data: { user: null, session: null },
          error: { message: "Invalid login credentials" },
        };
      }
      if (!isUserActive(store, user.id)) {
        return {
          data: { user: null, session: null },
          error: { message: "Your account is inactive. Contact your administrator." },
        };
      }
      const accessToken = createMockJwt(user);
      const authUser = {
        id: user.id,
        email: user.email,
        user_metadata: { ...(user.user_metadata ?? {}), username: user.username },
        created_at: user.created_at,
      };
      return {
        data: {
          user: authUser,
          session: {
            access_token: accessToken,
            token_type: "bearer",
            expires_in: 604800,
            user: authUser,
          },
        },
        error: null,
      };
    }
    case "getUser": {
      const decoded = op.token ? decodeMockJwt(op.token) : null;
      const user = decoded ? store.authUsers.find((u) => u.id === decoded.sub) : undefined;
      if (!user) {
        return { data: { user: null }, error: { message: "Invalid token" } };
      }
      if (!isUserActive(store, user.id)) {
        return { data: { user: null }, error: { message: "Your account is inactive." } };
      }
      return {
        data: {
          user: {
            id: user.id,
            email: user.email,
            user_metadata: { ...(user.user_metadata ?? {}), username: user.username },
            created_at: user.created_at,
          },
        },
        error: null,
      };
    }
    case "updateUser": {
      const user = store.authUsers.find((u) => u.id === op.userId);
      if (!user) return { data: { user: null }, error: { message: "User not found" } };
      if (op.password) {
        if (op.password === user.password) {
          return {
            data: { user: null },
            error: { message: "New password should be different from the old password." },
          };
        }
        user.password = op.password;
      }
      if (op.data && typeof op.data === "object") {
        user.user_metadata = { ...(user.user_metadata ?? {}), ...op.data };
      }
      persistMockStore(store, { snapshotReason: "update-user" });
      return {
        data: {
          user: {
            id: user.id,
            email: user.email,
            user_metadata: { ...(user.user_metadata ?? {}), username: user.username },
            created_at: user.created_at,
          },
        },
        error: null,
      };
    }
    case "adminCreateUser": {
      const email = (op.email ?? "").trim().toLowerCase();
      if (store.authUsers.some((u) => u.email === email)) {
        return { data: { user: null }, error: { message: "User already registered" } };
      }
      const newUser: MockAuthUser = {
        id: crypto.randomUUID(),
        email,
        password: op.password ?? "",
        username: op.username ?? "",
        created_at: new Date().toISOString(),
      };
      store.authUsers.push(newUser);
      persistMockStore(store, { snapshotReason: "create-user", forceSnapshot: true });
      return {
        data: {
          user: {
            id: newUser.id,
            email: newUser.email,
            user_metadata: { username: newUser.username },
            created_at: newUser.created_at,
          },
        },
        error: null,
      };
    }
    case "adminUpdateUserById": {
      const user = store.authUsers.find((u) => u.id === op.userId);
      if (!user) return { data: { user: null }, error: { message: "User not found" } };
      if (op.password) user.password = op.password;
      persistMockStore(store, { snapshotReason: "admin-update-user" });
      return { data: { user }, error: null };
    }
    case "adminDeleteUser": {
      const idx = store.authUsers.findIndex((u) => u.id === op.userId);
      const removedUser = idx >= 0 ? store.authUsers[idx] : undefined;
      const removedProfiles = store.tables.profiles.filter((p) => p["id"] === op.userId);
      const removedRoles = store.tables.user_roles.filter((r) => r["user_id"] === op.userId);
      const removedMembers = store.tables.project_members.filter((m) => m["user_id"] === op.userId);
      const removedSubs = store.tables.push_subscriptions.filter((s) => s["user_id"] === op.userId);
      const removedPerms = store.tables.qd_action_permissions.filter(
        (p) => p["user_id"] === op.userId,
      );

      if (removedUser || removedProfiles.length > 0 || removedRoles.length > 0) {
        const profile = removedProfiles[0];
        const labelUsername =
          typeof profile?.["username"] === "string"
            ? profile["username"]
            : removedUser?.username || op.userId || "user";
        const labelFullName =
          typeof profile?.["full_name"] === "string" ? profile["full_name"].trim() : "";
        appendArchiveEntry({
          id: crypto.randomUUID(),
          archivedAt: new Date().toISOString(),
          actorUserId: "admin",
          reason: "deleted",
          entityType: "user_account",
          table: "user_account",
          label: labelFullName ? `${labelFullName} (@${labelUsername})` : `@${labelUsername}`,
          ...(removedUser ? { authUsers: [{ ...removedUser }] } : {}),
          rows: {
            profiles: cloneRows(removedProfiles),
            user_roles: cloneRows(removedRoles),
            project_members: cloneRows(removedMembers),
            push_subscriptions: cloneRows(removedSubs),
            qd_action_permissions: cloneRows(removedPerms),
          },
        });
      }

      if (idx >= 0) store.authUsers.splice(idx, 1);
      store.tables.profiles = store.tables.profiles.filter((p) => p["id"] !== op.userId);
      store.tables.user_roles = store.tables.user_roles.filter((r) => r["user_id"] !== op.userId);
      store.tables.project_members = store.tables.project_members.filter(
        (m) => m["user_id"] !== op.userId,
      );
      store.tables.push_subscriptions = store.tables.push_subscriptions.filter(
        (s) => s["user_id"] !== op.userId,
      );
      store.tables.qd_action_permissions = store.tables.qd_action_permissions.filter(
        (p) => p["user_id"] !== op.userId,
      );
      persistMockStore(store, { snapshotReason: "delete-user", forceSnapshot: true });
      return { data: { user: null }, error: null };
    }
  }
}

export function executeMockStorage(op: StorageOp): MockResponse {
  const store = getMockStore();
  if (op.action === "upload" && op.path) {
    const key = `${op.bucket}:${op.path}`;
    store.files.set(key, {
      bucket: op.bucket,
      path: op.path,
      contentType: op.contentType || "application/octet-stream",
      base64: op.base64 ?? "",
    });
    persistMockStore(store, { snapshotReason: "storage-upload" });
    return { data: { path: op.path }, error: null };
  }
  if (op.action === "createSignedUrl" && op.path) {
    const key = `${op.bucket}:${op.path}`;
    if (!store.files.has(key)) {
      return { data: null, error: { message: "Object not found" } };
    }
    const url = `/__mock-supabase/file?bucket=${encodeURIComponent(op.bucket)}&path=${encodeURIComponent(op.path)}`;
    return { data: { signedUrl: url }, error: null };
  }
  if (op.action === "remove" && op.paths) {
    for (const filePath of op.paths) {
      const key = `${op.bucket}:${filePath}`;
      const existing = store.files.get(key);
      if (existing) {
        archiveRemovedStorageFile(existing);
        store.files.delete(key);
      }
    }
    persistMockStore(store, { snapshotReason: "storage-remove" });
    return { data: [], error: null };
  }
  return { data: null, error: { message: "Unsupported storage operation" } };
}

export function executeMockOperation(op: MockOperation): MockResponse {
  switch (op.kind) {
    case "query":
      return executeMockQuery(op);
    case "rpc":
      return executeMockRpc(op);
    case "auth":
      return executeMockAuth(op);
    case "storage":
      return executeMockStorage(op);
  }
}

/**
 * Server-verified wrapper for HTTP `/__mock-supabase` requests.
 * Rejects spoofed `isAdmin`, spoofed `actorUserId`, client `auth.admin.*`, and non-admin deletes/removals.
 */
export function executeVerifiedHttpMockOperation(
  op: MockOperation,
  authHeader: string | null,
): { status: number; body: MockResponse } {
  const store = getMockStore();
  const rawAuth = authHeader ?? "";
  const token = rawAuth.startsWith("Bearer ") ? rawAuth.slice(7).trim() : "";
  const decoded = token ? decodeMockJwt(token) : null;
  const authUser = decoded ? store.authUsers.find((u) => u.id === decoded.sub) : undefined;
  const verifiedUserId = authUser && isUserActive(store, authUser.id) ? authUser.id : undefined;

  if (op.kind === "auth") {
    if (op.action === "signInWithPassword" || op.action === "getUser") {
      return { status: 200, body: executeMockAuth(op) };
    }
    if (op.action === "updateUser") {
      if (!verifiedUserId) {
        return {
          status: 401,
          body: { data: null, error: { message: "Authentication required.", code: "401" } },
        };
      }
      return { status: 200, body: executeMockAuth({ ...op, userId: verifiedUserId }) };
    }
    return {
      status: 403,
      body: {
        data: null,
        error: { message: "Administrator auth actions must run on the server.", code: "42501" },
      },
    };
  }

  if (op.kind === "rpc") {
    if (op.fn === "app_has_admin") {
      return { status: 200, body: executeMockRpc({ kind: "rpc", fn: "app_has_admin" }) };
    }
    if (!verifiedUserId) {
      return {
        status: 401,
        body: { data: null, error: { message: "Authentication required.", code: "401" } },
      };
    }
    return {
      status: 200,
      body: executeMockRpc({ ...op, actorUserId: verifiedUserId }),
    };
  }

  if (op.kind === "query") {
    if (!verifiedUserId) {
      return {
        status: 401,
        body: { data: null, error: { message: "Authentication required.", code: "42501" } },
      };
    }
    return {
      status: 200,
      body: executeMockQuery({
        ...op,
        actorUserId: verifiedUserId,
        isAdmin: false,
      }),
    };
  }

  if (op.kind === "storage") {
    if (!verifiedUserId || !isTeamMember(store, verifiedUserId)) {
      return {
        status: 403,
        body: {
          data: null,
          error: { message: "Only active team members can access workspace files.", code: "42501" },
        },
      };
    }
    if (op.action === "remove") {
      if (!isUserAdmin(store, verifiedUserId)) {
        return {
          status: 403,
          body: {
            data: null,
            error: { message: "Only administrators can delete stored files.", code: "42501" },
          },
        };
      }
      return { status: 200, body: executeMockStorage(op) };
    }
    if (
      op.action === "upload" &&
      (op.bucket === "training-materials" || op.path?.startsWith("logo/")) &&
      !isUserAdmin(store, verifiedUserId)
    ) {
      return {
        status: 403,
        body: {
          data: null,
          error: { message: "Only administrators can upload to this location.", code: "42501" },
        },
      };
    }
    return { status: 200, body: executeMockStorage(op) };
  }

  return {
    status: 400,
    body: { data: null, error: { message: "Unsupported mock operation" } },
  };
}

export function getMockStoredFile(
  bucket: string,
  path: string,
): { bytes: Uint8Array; contentType: string } | null {
  const file = getMockStore().files.get(`${bucket}:${path}`);
  if (!file) return null;
  return {
    bytes: fromBase64(file.base64),
    contentType: file.contentType,
  };
}

function readSnapshotInfos(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
): BackupSnapshotInfo[] {
  const files = listSnapshotFilesSorted(fs, path);
  const infos: BackupSnapshotInfo[] = [];
  for (const fullPath of files) {
    try {
      const stat = fs.statSync(fullPath);
      const parsed = parseStoreJsonFile(fs, fullPath);
      if (!parsed) continue;
      const base = path.basename(fullPath, ".json");
      const sep = base.indexOf("--");
      const reason = sep >= 0 ? base.slice(sep + 2) : "auto";
      infos.push({
        id: base,
        fileName: path.basename(fullPath),
        createdAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        reason,
        counts: countStoreEntities(parsed.store),
      });
    } catch {
      // skip unreadable snapshot
    }
  }
  return infos;
}

export function getDataProtectionStatusServer(): DataProtectionStatus {
  const store = getMockStore();
  const persistenceEnabled = canUseDiskStore();
  if (!persistenceEnabled) {
    return {
      persistenceEnabled: false,
      autoCleanupDisabled: true,
      snapshots: [],
      archive: [],
      summary: {
        ...countStoreEntities(store),
        archivedCount: 0,
        snapshotCount: 0,
      },
    };
  }
  const fs = getNodeModule<typeof import("node:fs")>("node:fs");
  const path = getNodeModule<typeof import("node:path")>("node:path");
  if (!fs || !path) {
    return {
      persistenceEnabled: false,
      autoCleanupDisabled: true,
      snapshots: [],
      archive: [],
      summary: {
        ...countStoreEntities(store),
        archivedCount: 0,
        snapshotCount: 0,
      },
    };
  }
  const snapshots = readSnapshotInfos(fs, path);
  const archive = loadArchiveEntries(fs, archiveFilePath());
  return {
    persistenceEnabled: true,
    autoCleanupDisabled: true,
    snapshots,
    archive,
    summary: {
      ...countStoreEntities(store),
      archivedCount: archive.filter((a) => !a.recoveredAt).length,
      snapshotCount: snapshots.length,
    },
  };
}

export function createBackupSnapshotServer(reason = "manual"): BackupSnapshotInfo | null {
  if (!canUseDiskStore()) return null;
  const fs = getNodeModule<typeof import("node:fs")>("node:fs");
  const path = getNodeModule<typeof import("node:path")>("node:path");
  if (!fs || !path) return null;
  const store = getMockStore();
  return writeSnapshotFile(fs, path, store, reason);
}

export function restoreArchiveEntryServer(archiveId: string): {
  label: string;
  table: string;
  trainingFilesToRestore: string[];
} {
  if (!canUseDiskStore()) {
    throw new Error("Persistent archive is only active when running with disk storage.");
  }
  const fs = getNodeModule<typeof import("node:fs")>("node:fs");
  const path = getNodeModule<typeof import("node:path")>("node:path");
  if (!fs || !path) throw new Error("Filesystem unavailable.");

  const filePath = archiveFilePath();
  const entries = loadArchiveEntries(fs, filePath);
  const entry = entries.find((e) => e.id === archiveId);
  if (!entry) throw new Error("Archived item could not be found.");

  const store = getMockStore();
  // Always save a pre-recovery snapshot without overwriting backups.
  writeSnapshotFile(fs, path, store, "pre-recover");

  if (Array.isArray(entry.authUsers)) {
    for (const u of entry.authUsers) {
      if (!store.authUsers.some((existing) => existing.id === u.id || existing.email === u.email)) {
        store.authUsers.push({ ...u });
      }
    }
  }

  for (const [tblKey, rows] of Object.entries(entry.rows)) {
    const tbl = tblKey as TableName;
    if (!Array.isArray(rows) || !store.tables[tbl]) continue;
    for (const row of rows) {
      const id = row["id"];
      const alreadyExists =
        id !== undefined && id !== null && store.tables[tbl].some((r) => r["id"] === id);
      if (tbl === "training_materials" && id && alreadyExists && entry.reason === "replaced") {
        // Recovering a replaced training material version creates a preserved copy if active row exists
        const idx = store.tables[tbl].findIndex((r) => r["id"] === id);
        if (idx >= 0) {
          store.tables[tbl][idx] = { ...row, updated_at: new Date().toISOString() };
        }
      } else if (tbl === "qd_chat_logo" && id && alreadyExists) {
        const idx = store.tables[tbl].findIndex((r) => r["id"] === id);
        if (idx >= 0) store.tables[tbl][idx] = { ...row };
      } else if (!alreadyExists) {
        store.tables[tbl].push({ ...row });
      }
    }
  }

  // Restore any direct stored files + check removed-files index
  const restoredPaths = new Set<string>();
  for (const f of entry.files ?? []) {
    store.files.set(`${f.bucket}:${f.path}`, f);
    restoredPaths.add(f.path);
  }
  const removedMap = loadRemovedFilesMap(fs);
  for (const msg of entry.rows.qd_messages ?? []) {
    const attPath = msg["attachment_path"];
    if (typeof attPath === "string" && attPath && !restoredPaths.has(attPath)) {
      const found = removedMap[`query-desk-files:${attPath}`];
      if (found) store.files.set(`${found.bucket}:${found.path}`, found);
    }
  }
  for (const logo of entry.rows.qd_chat_logo ?? []) {
    const sPath = logo["storage_path"];
    if (typeof sPath === "string" && sPath && !restoredPaths.has(sPath)) {
      const found = removedMap[`query-desk-files:${sPath}`];
      if (found) store.files.set(`${found.bucket}:${found.path}`, found);
    }
  }

  persistMockStore(store, { snapshotReason: "recover-item", forceSnapshot: true });

  entry.recoveredAt = new Date().toISOString();
  writeFileAtomicSync(fs, path, filePath, JSON.stringify(entries, null, 2));

  return {
    label: entry.label,
    table: entry.table,
    trainingFilesToRestore: entry.trainingFiles ?? [],
  };
}

export function restoreBackupSnapshotServer(snapshotId: string): {
  restoredId: string;
  safetySnapshotId: string | null;
} {
  if (!canUseDiskStore()) {
    throw new Error("Backup snapshots are only active when running with disk storage.");
  }
  const fs = getNodeModule<typeof import("node:fs")>("node:fs");
  const path = getNodeModule<typeof import("node:path")>("node:path");
  if (!fs || !path) throw new Error("Filesystem unavailable.");

  if (!/^[A-Za-z0-9._-]+$/.test(snapshotId)) {
    throw new Error("Invalid backup snapshot identifier.");
  }
  const dir = path.resolve(snapshotsDir());
  const target = path.resolve(dir, `${snapshotId}.json`);
  if (!target.startsWith(dir + path.sep)) {
    throw new Error("Invalid backup snapshot path.");
  }
  const parsed = parseStoreJsonFile(fs, target);
  if (!parsed) {
    throw new Error("Selected backup snapshot could not be read or is corrupted.");
  }

  const currentStore = getMockStore();
  const safety = writeSnapshotFile(fs, path, currentStore, "pre-restore");

  const g = globalThis as Record<string, unknown>;
  g[STORE_KEY] = parsed.store;
  persistMockStore(parsed.store, { snapshotReason: "restored", forceSnapshot: false });

  return {
    restoredId: snapshotId,
    safetySnapshotId: safety?.id ?? null,
  };
}
