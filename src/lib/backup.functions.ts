import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { BackupSnapshotInfo } from "@/integrations/supabase/mock-store";

export interface ArchiveItemSummary {
  id: string;
  archivedAt: string;
  recoveredAt: string | null;
  reason: "deleted" | "replaced";
  entityType: string;
  table: string;
  label: string;
}

export interface ProtectionStatusResponse {
  mode: "local" | "supabase";
  persistenceEnabled: boolean;
  autoCleanupDisabled: boolean;
  snapshots: BackupSnapshotInfo[];
  archive: ArchiveItemSummary[];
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

async function requireAdminActor(context: { supabase: SupabaseClient<Database>; userId: string }) {
  const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error || !isAdmin) {
    throw new Error("Only administrators can manage workspace backups and recovery.");
  }
}

function isExternalSupabaseConfigured(): boolean {
  return Boolean(
    typeof process !== "undefined" &&
    process.env["SUPABASE_URL"] &&
    process.env["SUPABASE_PUBLISHABLE_KEY"] &&
    process.env["SUPABASE_SERVICE_ROLE_KEY"],
  );
}

export const getDataProtectionStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ProtectionStatusResponse> => {
    await requireAdminActor(context);
    if (isExternalSupabaseConfigured()) {
      return {
        mode: "supabase",
        persistenceEnabled: true,
        autoCleanupDisabled: true,
        snapshots: [],
        archive: [],
        summary: {
          users: 0,
          messages: 0,
          projects: 0,
          sheets: 0,
          trainingMaterials: 0,
          screenshotLogs: 0,
          files: 0,
          archivedCount: 0,
          snapshotCount: 0,
        },
      };
    }
    const { getDataProtectionStatusServer } = await import("@/integrations/supabase/mock-store");
    const status = getDataProtectionStatusServer();
    return {
      mode: "local",
      persistenceEnabled: status.persistenceEnabled,
      autoCleanupDisabled: status.autoCleanupDisabled,
      snapshots: status.snapshots,
      archive: status.archive.map((entry) => ({
        id: entry.id,
        archivedAt: entry.archivedAt,
        recoveredAt: entry.recoveredAt ?? null,
        reason: entry.reason,
        entityType: entry.entityType,
        table: entry.table,
        label: entry.label,
      })),
      summary: status.summary,
    };
  });

export const createBackupNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        reason: z.string().max(32).optional(),
      })
      .optional()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdminActor(context);
    if (isExternalSupabaseConfigured()) {
      throw new Error("Database backups are managed directly by your PostgreSQL/Supabase project.");
    }
    const { createBackupSnapshotServer } = await import("@/integrations/supabase/mock-store");
    const snapshot = createBackupSnapshotServer(data?.reason ?? "manual");
    if (!snapshot) {
      throw new Error("Could not create a backup snapshot.");
    }
    return { ok: true, snapshot };
  });

export const recoverDeletedRecord = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        archiveId: z.string().min(1).max(120),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdminActor(context);
    if (isExternalSupabaseConfigured()) {
      throw new Error("Point-in-time recovery is managed in your Supabase project.");
    }
    const { restoreArchiveEntryServer } = await import("@/integrations/supabase/mock-store");
    const { restoreArchivedTrainingFiles } = await import("@/lib/training-files.server");
    const result = restoreArchiveEntryServer(data.archiveId);
    if (result.trainingFilesToRestore.length > 0) {
      await restoreArchivedTrainingFiles(result.trainingFilesToRestore);
    }
    return {
      ok: true,
      label: result.label,
      table: result.table,
    };
  });

export const restoreBackupSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        snapshotId: z.string().min(1).max(120),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdminActor(context);
    if (isExternalSupabaseConfigured()) {
      throw new Error("Point-in-time recovery is managed in your Supabase project.");
    }
    const { restoreBackupSnapshotServer } = await import("@/integrations/supabase/mock-store");
    const result = restoreBackupSnapshotServer(data.snapshotId);
    return {
      ok: true,
      restoredId: result.restoredId,
      safetySnapshotId: result.safetySnapshotId,
    };
  });
