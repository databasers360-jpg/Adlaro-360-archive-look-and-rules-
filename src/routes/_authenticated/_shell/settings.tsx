import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, DatabaseBackup, History, RefreshCw, ShieldCheck } from "lucide-react";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { useShell } from "@/components/matchqa/shell-context";
import type { BackupSnapshotInfo } from "@/integrations/supabase/mock-store";
import {
  createBackupNow,
  getDataProtectionStatus,
  recoverDeletedRecord,
  restoreBackupSnapshot,
  type ArchiveItemSummary,
  type ProtectionStatusResponse,
} from "@/lib/backup.functions";
import { checkMatchEngine } from "@/lib/match.functions";
import { appHead, requireAdminRoute } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/settings")({
  beforeLoad: requireAdminRoute,
  head: () => appHead("Settings", "Check the MatchQA matching engine."),
  component: SettingsAdmin,
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function SettingsAdmin() {
  const [status, setStatus] = useState("");
  const [statusColor, setStatusColor] = useState("");
  const queryClient = useQueryClient();
  const { showToast } = useShell();

  const [protection, setProtection] = useState<ProtectionStatusResponse | null>(null);
  const [loadingProtection, setLoadingProtection] = useState(true);
  const [protectionError, setProtectionError] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [recoverTarget, setRecoverTarget] = useState<ArchiveItemSummary | null>(null);
  const [snapshotTarget, setSnapshotTarget] = useState<BackupSnapshotInfo | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const loadProtection = useCallback(async () => {
    setLoadingProtection(true);
    setProtectionError("");
    try {
      const data = await getDataProtectionStatus();
      setProtection(data);
    } catch (e) {
      setProtectionError(
        e instanceof Error ? e.message : "Could not load backup and protection details.",
      );
    } finally {
      setLoadingProtection(false);
    }
  }, []);

  useEffect(() => {
    void loadProtection();
  }, [loadProtection]);

  const invalidateWorkspaceData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["team"] }),
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
      queryClient.invalidateQueries({ queryKey: ["sheets"] }),
      queryClient.invalidateQueries({ queryKey: ["training-materials"] }),
    ]);
  };

  const handleCreateBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      await createBackupNow({ data: { reason: "manual" } });
      await loadProtection();
      showToast("Backup snapshot created without affecting live data.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not create backup snapshot.");
    } finally {
      setBackupBusy(false);
    }
  };

  const handleConfirmRecoverItem = async () => {
    if (!recoverTarget || recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const res = await recoverDeletedRecord({ data: { archiveId: recoverTarget.id } });
      setRecoverTarget(null);
      await Promise.all([loadProtection(), invalidateWorkspaceData()]);
      showToast(`Recovered "${res.label}".`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not recover archived item.");
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleConfirmRestoreSnapshot = async () => {
    if (!snapshotTarget || recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      await restoreBackupSnapshot({ data: { snapshotId: snapshotTarget.id } });
      setSnapshotTarget(null);
      await Promise.all([loadProtection(), invalidateWorkspaceData()]);
      showToast("Backup snapshot restored. Previous state was saved as a safety backup.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not restore backup snapshot.");
    } finally {
      setRecoveryBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>
            The matching engine is built into this app and is always connected. Single Match and
            Excel Bulk Match both use the same engine.
          </p>
        </div>
      </div>
      <div className="card" style={{ maxWidth: 560 }}>
        <div className="field">
          <label>Matching backend</label>
          <input type="text" value="Built-in matching engine" disabled />
          <div className="field-hint">
            The product matching engine runs on the app's server. It fetches both product pages,
            extracts structured data (name, brand, UPC, model, size, etc.), and compares them
            against each project's matching instructions.
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button
            className="btn btn-primary"
            onClick={async () => {
              setStatus("Checking…");
              setStatusColor("var(--text-dim)");
              try {
                const data = await checkMatchEngine();
                if (data.ok) {
                  setStatus("Connected — matching engine is online and ready.");
                  setStatusColor("var(--good)");
                } else {
                  setStatus("Reached the service, but it didn't respond as expected.");
                  setStatusColor("var(--bad)");
                }
              } catch (e) {
                setStatus(
                  "Could not reach the matching service: " +
                    (e instanceof Error ? e.message : "network error"),
                );
                setStatusColor("var(--bad)");
              }
            }}
          >
            Test connection
          </button>
        </div>
        {status && (
          <div style={{ marginTop: "12px", fontSize: "13px", color: statusColor }}>{status}</div>
        )}
      </div>

      <div className="card" style={{ maxWidth: 920, marginTop: 20 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8, margin: 0, fontSize: 16 }}>
              <ShieldCheck size={18} aria-hidden="true" />
              Permanent Data Protection &amp; Recovery
            </h2>
            <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
              All workspace data stays saved permanently across restarts and logouts. Automatic
              cleanup and auto-deletion are disabled; only Admins can delete or recover records.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void loadProtection()}
              disabled={loadingProtection}
            >
              <RefreshCw size={14} aria-hidden="true" /> Refresh
            </button>
            {protection?.mode === "local" && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleCreateBackup()}
                disabled={backupBusy}
              >
                <DatabaseBackup size={14} aria-hidden="true" />{" "}
                {backupBusy ? "Creating…" : "Create backup now"}
              </button>
            )}
          </div>
        </div>

        {protectionError && (
          <div className="error-box" role="alert" style={{ marginBottom: 12 }}>
            {protectionError}
          </div>
        )}

        {loadingProtection && !protection ? (
          <div className="muted" style={{ fontSize: 13 }}>
            Loading data protection status…
          </div>
        ) : protection ? (
          <>
            <div className="stat-row" style={{ marginBottom: 18 }}>
              <div className="stat-card">
                <div className="num" style={{ color: "var(--good)" }}>
                  Protected
                </div>
                <div className="lbl">Permanent retention</div>
              </div>
              <div className="stat-card">
                <div className="num">{protection.summary.users}</div>
                <div className="lbl">Saved users</div>
              </div>
              <div className="stat-card">
                <div className="num">{protection.summary.messages}</div>
                <div className="lbl">Saved chat messages</div>
              </div>
              <div className="stat-card">
                <div className="num">{protection.summary.trainingMaterials}</div>
                <div className="lbl">Training files</div>
              </div>
              <div className="stat-card">
                <div className="num">{protection.summary.snapshotCount}</div>
                <div className="lbl">Backup snapshots</div>
              </div>
            </div>

            {protection.mode === "local" && (
              <>
                <div style={{ marginTop: 18 }}>
                  <h3
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 14,
                      marginBottom: 8,
                    }}
                  >
                    <ArchiveRestore size={15} aria-hidden="true" /> Deleted &amp; Replaced Archive (
                    {protection.archive.length})
                  </h3>
                  {protection.archive.length === 0 ? (
                    <div className="empty-state" style={{ padding: "16px 12px" }}>
                      No deleted or replaced items in the recovery vault yet.
                    </div>
                  ) : (
                    <div className="qd-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th>Type</th>
                            <th>Action</th>
                            <th>Archived</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {protection.archive.slice(0, 25).map((entry) => (
                            <tr key={entry.id}>
                              <td>
                                <strong>{entry.label}</strong>
                              </td>
                              <td className="mono">{entry.entityType}</td>
                              <td>
                                <span className="pill">{entry.reason}</span>
                              </td>
                              <td className="muted">{formatDateTime(entry.archivedAt)}</td>
                              <td>
                                <div className="row-actions">
                                  {entry.recoveredAt ? (
                                    <span className="pill pill-active">Recovered</span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      onClick={() => setRecoverTarget(entry)}
                                    >
                                      Recover
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 22 }}>
                  <h3
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 14,
                      marginBottom: 8,
                    }}
                  >
                    <History size={15} aria-hidden="true" /> Automatic &amp; Manual Backups (
                    {protection.snapshots.length})
                  </h3>
                  {protection.snapshots.length === 0 ? (
                    <div className="empty-state" style={{ padding: "16px 12px" }}>
                      No backup snapshots created yet.
                    </div>
                  ) : (
                    <div className="qd-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Created</th>
                            <th>Trigger</th>
                            <th>Contents</th>
                            <th>Size</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {protection.snapshots.slice(0, 15).map((snap) => (
                            <tr key={snap.id}>
                              <td>{formatDateTime(snap.createdAt)}</td>
                              <td className="mono">{snap.reason}</td>
                              <td className="muted" style={{ fontSize: 12 }}>
                                {snap.counts.users} users · {snap.counts.messages} msgs ·{" "}
                                {snap.counts.projects} projects · {snap.counts.sheets} sheets ·{" "}
                                {snap.counts.trainingMaterials} training
                              </td>
                              <td className="mono">{formatBytes(snap.sizeBytes)}</td>
                              <td>
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    onClick={() => setSnapshotTarget(snap)}
                                  >
                                    Restore
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        ) : null}
      </div>

      <ConfirmDeleteModal
        open={!!recoverTarget}
        title="Recover archived record"
        message={
          recoverTarget
            ? `Restore "${recoverTarget.label}" back into the live workspace? Existing records will not be overwritten.`
            : ""
        }
        confirmLabel="Recover item"
        variant="primary"
        busy={recoveryBusy}
        onConfirm={handleConfirmRecoverItem}
        onCancel={() => setRecoverTarget(null)}
      />

      <ConfirmDeleteModal
        open={!!snapshotTarget}
        title="Restore backup snapshot"
        message={
          snapshotTarget
            ? `Restore workspace state from the backup created on ${formatDateTime(snapshotTarget.createdAt)}? A safety backup of your current data will be saved automatically first.`
            : ""
        }
        confirmLabel="Restore backup"
        variant="primary"
        busy={recoveryBusy}
        onConfirm={handleConfirmRestoreSnapshot}
        onCancel={() => setSnapshotTarget(null)}
      />
    </>
  );
}
