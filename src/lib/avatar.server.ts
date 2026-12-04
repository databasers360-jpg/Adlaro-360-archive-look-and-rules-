import fs from "node:fs";
import path from "node:path";
import { isSafeStoredAvatarDataUrl, validateAndNormalizeAvatarDataUrl } from "@/lib/avatar-rules";

interface AvatarStoreData {
  avatars: Record<string, string>;
}

type GlobalWithAvatars = typeof globalThis & {
  __matchqaUserAvatars?: AvatarStoreData;
};

const DATA_FILE = path.resolve(process.cwd(), ".data", "user-avatars.json");
const BACKUP_FILE = path.resolve(process.cwd(), ".data", "backups", "user-avatars.previous.json");

function shouldPersistToDisk(): boolean {
  return (
    typeof process !== "undefined" &&
    process.env["VITEST"] !== "true" &&
    process.env["NODE_ENV"] !== "test"
  );
}

function writeAtomic(filePath: string, content: string): void {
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

function parseAvatarFile(filePath: string): AvatarStoreData | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<AvatarStoreData>;
    const avatars: Record<string, string> = {};
    if (parsed.avatars && typeof parsed.avatars === "object") {
      for (const [userId, url] of Object.entries(parsed.avatars)) {
        if (typeof userId === "string" && userId.trim() && isSafeStoredAvatarDataUrl(url)) {
          avatars[userId] = url;
        }
      }
    }
    return { avatars };
  } catch {
    return null;
  }
}

function readDiskStore(): AvatarStoreData | null {
  if (!shouldPersistToDisk()) return null;
  const primary = parseAvatarFile(DATA_FILE);
  if (primary) return primary;
  const backup = parseAvatarFile(BACKUP_FILE);
  if (backup) {
    try {
      writeAtomic(DATA_FILE, JSON.stringify(backup, null, 2));
    } catch {
      // ignore repair error
    }
    return backup;
  }
  return null;
}

function persistStore(store: AvatarStoreData): void {
  if (!shouldPersistToDisk()) return;
  try {
    if (fs.existsSync(DATA_FILE)) {
      const existing = parseAvatarFile(DATA_FILE);
      if (existing && Object.keys(existing.avatars).length > 0) {
        writeAtomic(BACKUP_FILE, JSON.stringify(existing, null, 2));
      }
    }
    writeAtomic(DATA_FILE, JSON.stringify(store, null, 2));
  } catch {
    // Keep serving from in-memory store if filesystem persistence is unavailable.
  }
}

function getStore(): AvatarStoreData {
  const g = globalThis as GlobalWithAvatars;
  if (!g.__matchqaUserAvatars) {
    g.__matchqaUserAvatars = readDiskStore() ?? { avatars: {} };
  }
  return g.__matchqaUserAvatars;
}

export function __resetAvatarsForTests(): void {
  const g = globalThis as GlobalWithAvatars;
  g.__matchqaUserAvatars = { avatars: {} };
}

export function listUserAvatarsRecord(): Record<string, string> {
  const store = getStore();
  return { ...store.avatars };
}

export function saveUserAvatarRecord(userId: string, rawDataUrl: string): Record<string, string> {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) {
    throw new Error("Authenticated user ID is required.");
  }
  const safeUrl = validateAndNormalizeAvatarDataUrl(rawDataUrl);
  const store = getStore();
  store.avatars[normalizedUserId] = safeUrl;
  persistStore(store);
  return { ...store.avatars };
}

export function removeUserAvatarRecord(userId: string): Record<string, string> {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) {
    throw new Error("Authenticated user ID is required.");
  }
  const store = getStore();
  delete store.avatars[normalizedUserId];
  persistStore(store);
  return { ...store.avatars };
}
