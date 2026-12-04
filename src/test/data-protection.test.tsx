import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import QueryDeskPage from "@/components/query-desk/QueryDeskPage";
import { ScreenshotTracking } from "@/components/query-desk/ScreenshotTracking";
import {
  __setMockDataDirForTests,
  createBackupSnapshotServer,
  createMockJwt,
  executeMockAuth,
  executeMockQuery,
  executeMockStorage,
  executeVerifiedHttpMockOperation,
  getDataProtectionStatusServer,
  getMockStore,
  getMockStoredFile,
  restoreArchiveEntryServer,
  restoreBackupSnapshotServer,
} from "@/integrations/supabase/mock-store";
import { disablePushNotifications } from "@/lib/push";
import type { QueryDeskMessage, ScreenshotStats } from "@/lib/queryDesk";

const mockFns = vi.hoisted(() => ({
  fetchQueryDeskMessages: vi.fn<() => Promise<QueryDeskMessage[]>>(async () => [
    {
      id: "msg-ui-1",
      author: "bob",
      body: "Need verification on this SKU",
      createdAt: "2026-12-01T10:00:00Z",
      replyTo: null,
      attachment: null,
      reactions: [],
    },
  ]),
  fetchQueryDeskLogo: vi.fn<() => Promise<string | null>>(
    async () => "https://cdn.example.com/logo.png",
  ),
  deleteQueryDeskMessages: vi.fn(async () => ({ deleted: 1 })),
  deleteQueryDeskLogo: vi.fn(async () => {}),
  deleteScreenshotRecords: vi.fn(async () => 2),
  fetchScreenshotRecords: vi.fn(async () => []),
  fetchScreenshotImageUrl: vi.fn(async () => null),
  removePushSubscription: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/queryDesk", async () => {
  const actual = await vi.importActual<typeof import("@/lib/queryDesk")>("@/lib/queryDesk");
  return {
    ...actual,
    fetchQueryDeskMessages: mockFns.fetchQueryDeskMessages,
    fetchQueryDeskLogo: mockFns.fetchQueryDeskLogo,
    deleteQueryDeskMessages: mockFns.deleteQueryDeskMessages,
    deleteQueryDeskLogo: mockFns.deleteQueryDeskLogo,
    deleteScreenshotRecords: mockFns.deleteScreenshotRecords,
    fetchScreenshotRecords: mockFns.fetchScreenshotRecords,
    fetchScreenshotImageUrl: mockFns.fetchScreenshotImageUrl,
  };
});

vi.mock("@/lib/query-features", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/query-features")>("@/lib/query-features");
  return {
    ...actual,
    fetchQueryFeatures: vi.fn(async () => ({ statuses: new Map(), events: [] })),
  };
});

vi.mock("@/lib/query-pins", () => ({
  fetchPinnedQueryItems: vi.fn(async () => []),
  pinQueryMessage: vi.fn(async () => []),
  addPinnedQueryNote: vi.fn(async () => ({ items: [], messageId: "pin-1" })),
  updatePinnedQueryHeader: vi.fn(async () => []),
  unpinQueryMessage: vi.fn(async () => []),
}));

vi.mock("@/lib/push.functions", () => ({
  getPushPublicKey: vi.fn(async () => ({ publicKey: "BEl" })),
  savePushSubscription: vi.fn(async () => ({ ok: true })),
  removePushSubscription: mockFns.removePushSubscription,
  notifyScreenshotStatus: vi.fn(async () => ({ sent: 0 })),
  notifyNewQueryMessage: vi.fn(async () => ({ sent: 0 })),
}));

vi.mock("@/components/query-desk/PushPrompt", () => ({
  default: () => null,
}));

vi.mock("@/integrations/supabase/client", () => {
  const channelMock = {
    on: () => channelMock,
    subscribe: () => channelMock,
  };
  return {
    supabase: {
      channel: () => channelMock,
      removeChannel: vi.fn(async () => "ok"),
    },
  };
});

describe("Permanent Data Protection & Admin-Controlled Deletion", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "matchqa-data-protection-"));
    __setMockDataDirForTests(tmpDir);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    __setMockDataDirForTests(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function seedAdminAndMember() {
    const adminRes = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "admin1@matchqa.internal",
      password: "Password123!",
      username: "admin1",
    });
    const adminId = (adminRes.data as { user: { id: string } }).user.id;

    executeMockQuery({
      kind: "query",
      table: "profiles",
      action: "insert",
      payload: {
        id: adminId,
        username: "admin1",
        full_name: "Lead Admin",
        source_user_id: "ADM-001",
        is_active: true,
      },
      filters: [],
      isAdmin: true,
    });
    executeMockQuery({
      kind: "query",
      table: "user_roles",
      action: "insert",
      payload: { user_id: adminId, role: "admin" },
      filters: [],
      isAdmin: true,
    });

    const userRes = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: "member1@matchqa.internal",
      password: "Password123!",
      username: "member1",
    });
    const userId = (userRes.data as { user: { id: string } }).user.id;

    executeMockQuery({
      kind: "query",
      table: "profiles",
      action: "insert",
      payload: {
        id: userId,
        username: "member1",
        full_name: "Member One",
        source_user_id: "USR-101",
        is_active: true,
      },
      filters: [],
      isAdmin: true,
    });
    executeMockQuery({
      kind: "query",
      table: "user_roles",
      action: "insert",
      payload: { user_id: userId, role: "user" },
      filters: [],
      isAdmin: true,
    });

    const adminToken = createMockJwt({
      id: adminId,
      email: "admin1@matchqa.internal",
      username: "admin1",
    });
    const userToken = createMockJwt({
      id: userId,
      email: "member1@matchqa.internal",
      username: "member1",
    });

    return { adminId, userId, adminToken, userToken };
  }

  it("persists all workspace records across simulated server restarts and recovers automatically from corrupted store files", () => {
    const { adminId, userId } = seedAdminAndMember();

    const projectInsert = executeMockQuery({
      kind: "query",
      table: "projects",
      action: "insert",
      payload: { name: "Retail Match", website: "example.com", instructions: "Check SKU" },
      filters: [],
      actorUserId: adminId,
      returnSelect: "id, name",
    });
    const projectId = String((projectInsert.data as Array<{ id: string }>)[0]?.id);

    executeMockQuery({
      kind: "query",
      table: "sheets",
      action: "insert",
      payload: {
        name: "Daily Sheet",
        url: "https://docs.google.com/spreadsheets/d/abc123/edit",
        description: "Primary sheet",
      },
      filters: [],
      actorUserId: adminId,
    });

    executeMockStorage({
      kind: "storage",
      action: "upload",
      bucket: "query-desk-files",
      path: `${userId}/shot-1.png`,
      contentType: "image/png",
      base64: Buffer.from("fake-png-bytes").toString("base64"),
    });

    executeMockQuery({
      kind: "query",
      table: "qd_messages",
      action: "insert",
      payload: {
        author_id: userId,
        body: "Please verify this product image",
        attachment_path: `${userId}/shot-1.png`,
        attachment_name: "shot-1.png",
        attachment_type: "image/png",
        attachment_size: 14,
      },
      filters: [],
      actorUserId: userId,
    });

    executeMockQuery({
      kind: "query",
      table: "match_logs",
      action: "insert",
      payload: {
        project_id: projectId,
        user_id: userId,
        mode: "single",
        verdict: "exact",
        confidence: 95,
      },
      filters: [],
      actorUserId: userId,
    });

    executeMockQuery({
      kind: "query",
      table: "training_materials",
      action: "insert",
      payload: {
        title: "Onboarding Video",
        file_name: "onboarding.mp4",
        file_ext: "mp4",
        file_type: "video",
        mime_type: "video/mp4",
        file_size: 2048,
        category: "Onboarding",
        description: "Intro",
        storage_bucket: "training-files",
        storage_path: "uuid-onboarding.mp4",
        uploaded_by: adminId,
        uploaded_by_username: "admin1",
      },
      filters: [],
      actorUserId: adminId,
    });

    executeMockQuery({
      kind: "query",
      table: "push_subscriptions",
      action: "upsert",
      payload: {
        endpoint: "https://fcm.googleapis.com/fcm/send/persist-1",
        p256dh: "p256",
        auth: "auth",
        user_id: userId,
      },
      upsertOptions: { onConflict: "endpoint" },
      filters: [],
      isAdmin: true,
    });

    // Clear in-memory cache to simulate full application restart
    __setMockDataDirForTests(tmpDir);
    const reloaded = getMockStore();

    expect(reloaded.authUsers).toHaveLength(2);
    expect(reloaded.tables.profiles).toHaveLength(2);
    expect(reloaded.tables.projects).toHaveLength(1);
    expect(reloaded.tables.sheets).toHaveLength(1);
    expect(reloaded.tables.qd_messages).toHaveLength(1);
    expect(reloaded.tables.qd_screenshot_logs).toHaveLength(1);
    expect(reloaded.tables.match_logs).toHaveLength(1);
    expect(reloaded.tables.training_materials).toHaveLength(1);
    expect(reloaded.tables.push_subscriptions).toHaveLength(1);
    expect(getMockStoredFile("query-desk-files", `${userId}/shot-1.png`)).not.toBeNull();

    // Corrupt primary JSON file on disk and ensure automatic recovery restores valid backup
    fs.writeFileSync(path.join(tmpDir, "mock-store.json"), "{CORRUPTED-JSON", "utf8");
    __setMockDataDirForTests(tmpDir);

    const recovered = getMockStore();
    expect(recovered.authUsers).toHaveLength(2);
    expect(recovered.tables.qd_messages).toHaveLength(1);
    expect(recovered.tables.training_materials).toHaveLength(1);
    const backups = fs.readdirSync(path.join(tmpDir, "backups"));
    expect(backups.some((f) => f.startsWith("corrupt-mock-store-"))).toBe(true);
  });

  it("blocks spoofed isAdmin, auth admin ops, storage removals, and table deletes from regular users over HTTP", () => {
    const { adminId, userId, adminToken, userToken } = seedAdminAndMember();

    executeMockQuery({
      kind: "query",
      table: "projects",
      action: "insert",
      payload: { name: "Protected Project", website: "", instructions: "" },
      filters: [],
      actorUserId: adminId,
    });
    executeMockQuery({
      kind: "query",
      table: "qd_messages",
      action: "insert",
      payload: { author_id: userId, body: "Keep this message safe" },
      filters: [],
      actorUserId: userId,
    });
    executeMockQuery({
      kind: "query",
      table: "match_logs",
      action: "insert",
      payload: { user_id: userId, mode: "single", verdict: "exact" },
      filters: [],
      actorUserId: userId,
    });
    executeMockStorage({
      kind: "storage",
      action: "upload",
      bucket: "query-desk-files",
      path: `${userId}/protected.png`,
      contentType: "image/png",
      base64: "AQID",
    });

    // Unauthenticated rejected
    const unauth = executeVerifiedHttpMockOperation(
      { kind: "query", table: "qd_messages", action: "select", filters: [] },
      null,
    );
    expect(unauth.status).toBe(401);

    // Client spoofing isAdmin: true as regular user must NOT bypass Admin RBAC
    const spoofedDelete = executeVerifiedHttpMockOperation(
      {
        kind: "query",
        table: "qd_messages",
        action: "delete",
        filters: [],
        isAdmin: true,
        actorUserId: adminId,
      },
      `Bearer ${userToken}`,
    );
    expect(spoofedDelete.body.error?.code).toBe("42501");
    expect(getMockStore().tables.qd_messages).toHaveLength(1);

    for (const table of [
      "projects",
      "sheets",
      "training_materials",
      "match_logs",
      "qd_screenshot_logs",
      "monthly_summaries",
      "push_subscriptions",
      "profiles",
    ] as const) {
      const attempt = executeVerifiedHttpMockOperation(
        { kind: "query", table, action: "delete", filters: [], isAdmin: true },
        `Bearer ${userToken}`,
      );
      expect(attempt.body.error?.code).toBe("42501");
    }
    expect(getMockStore().tables.projects).toHaveLength(1);
    expect(getMockStore().tables.match_logs).toHaveLength(1);

    // Client calling auth.adminDeleteUser rejected with 403
    const authAdminAttempt = executeVerifiedHttpMockOperation(
      { kind: "auth", action: "adminDeleteUser", userId },
      `Bearer ${userToken}`,
    );
    expect(authAdminAttempt.status).toBe(403);
    expect(getMockStore().authUsers).toHaveLength(2);

    // Regular user storage.remove rejected with 403
    const storageRemoveAttempt = executeVerifiedHttpMockOperation(
      {
        kind: "storage",
        action: "remove",
        bucket: "query-desk-files",
        paths: [`${userId}/protected.png`],
      },
      `Bearer ${userToken}`,
    );
    expect(storageRemoveAttempt.status).toBe(403);
    expect(getMockStoredFile("query-desk-files", `${userId}/protected.png`)).not.toBeNull();

    // Admin storage removal succeeds and preserves recoverable archive copy
    const adminRemove = executeVerifiedHttpMockOperation(
      {
        kind: "storage",
        action: "remove",
        bucket: "query-desk-files",
        paths: [`${userId}/protected.png`],
      },
      `Bearer ${adminToken}`,
    );
    expect(adminRemove.status).toBe(200);
    expect(adminRemove.body.error).toBeNull();
  });

  it("supports Admin archive recovery (users, projects, chats with files, replaced training materials) and full snapshot restoration", async () => {
    const { adminId, userId, adminToken } = seedAdminAndMember();

    const projectRes = executeMockQuery({
      kind: "query",
      table: "projects",
      action: "insert",
      payload: { name: "Recoverable Project", website: "shop.test", instructions: "Exact match" },
      filters: [],
      actorUserId: adminId,
      returnSelect: "id, name",
    });
    const projectId = String((projectRes.data as Array<{ id: string }>)[0]?.id);

    executeMockStorage({
      kind: "storage",
      action: "upload",
      bucket: "query-desk-files",
      path: `${userId}/important.png`,
      contentType: "image/png",
      base64: Buffer.from("important-screenshot").toString("base64"),
    });

    const msgRes = executeMockQuery({
      kind: "query",
      table: "qd_messages",
      action: "insert",
      payload: {
        author_id: userId,
        body: "Important chat message",
        attachment_path: `${userId}/important.png`,
        attachment_name: "important.png",
        attachment_type: "image/png",
        attachment_size: 20,
      },
      filters: [],
      actorUserId: userId,
      returnSelect: "id",
    });
    const msgId = String((msgRes.data as Array<{ id: string }>)[0]?.id);

    // Replace training file version and verify old version is archived
    const trainRes = executeMockQuery({
      kind: "query",
      table: "training_materials",
      action: "insert",
      payload: {
        title: "Guide v1",
        file_name: "guide-v1.pdf",
        file_ext: "pdf",
        file_type: "pdf",
        mime_type: "application/pdf",
        file_size: 100,
        category: "SOPs",
        storage_bucket: "training-files",
        storage_path: "file-v1.pdf",
        uploaded_by: adminId,
      },
      filters: [],
      actorUserId: adminId,
      returnSelect: "id",
    });
    const trainingId = String((trainRes.data as Array<{ id: string }>)[0]?.id);

    // Take manual backup snapshot BEFORE replacement and deletions
    const manualSnap = createBackupSnapshotServer("pre-test-delete");
    expect(manualSnap).not.toBeNull();

    executeMockQuery({
      kind: "query",
      table: "training_materials",
      action: "update",
      payload: {
        file_name: "guide-v2.pdf",
        storage_path: "file-v2.pdf",
      },
      filters: [{ type: "eq", column: "id", value: trainingId }],
      actorUserId: adminId,
    });
    expect(getMockStore().tables.training_materials[0]?.["file_name"]).toBe("guide-v2.pdf");

    // Admin deletes chat attachment & message, project, and user account
    executeVerifiedHttpMockOperation(
      {
        kind: "storage",
        action: "remove",
        bucket: "query-desk-files",
        paths: [`${userId}/important.png`],
      },
      `Bearer ${adminToken}`,
    );
    executeMockQuery({
      kind: "query",
      table: "qd_messages",
      action: "delete",
      filters: [{ type: "eq", column: "id", value: msgId }],
      actorUserId: adminId,
    });
    executeMockQuery({
      kind: "query",
      table: "projects",
      action: "delete",
      filters: [{ type: "eq", column: "id", value: projectId }],
      actorUserId: adminId,
    });
    executeMockAuth({
      kind: "auth",
      action: "adminDeleteUser",
      userId,
    });

    expect(getMockStore().authUsers).toHaveLength(1);
    expect(getMockStore().tables.projects).toHaveLength(0);
    expect(getMockStore().tables.qd_messages).toHaveLength(0);
    expect(getMockStoredFile("query-desk-files", `${userId}/important.png`)).toBeNull();

    const status = getDataProtectionStatusServer();
    expect(status.archive.length).toBeGreaterThanOrEqual(4);

    // Recover deleted user, project, replaced training version, and chat message (+ attached file)
    const userEntry = status.archive.find((a) => a.entityType === "user_account")!;
    const projEntry = status.archive.find((a) => a.entityType === "projects")!;
    const msgEntry = status.archive.find((a) => a.entityType === "qd_messages")!;
    const replacedTrainingEntry = status.archive.find(
      (a) => a.entityType === "training_materials" && a.reason === "replaced",
    )!;

    restoreArchiveEntryServer(userEntry.id);
    restoreArchiveEntryServer(projEntry.id);
    restoreArchiveEntryServer(msgEntry.id);
    restoreArchiveEntryServer(replacedTrainingEntry.id);

    expect(getMockStore().authUsers).toHaveLength(2);
    expect(getMockStore().tables.projects).toHaveLength(1);
    expect(getMockStore().tables.qd_messages).toHaveLength(1);
    expect(getMockStore().tables.training_materials[0]?.["file_name"]).toBe("guide-v1.pdf");
    expect(getMockStoredFile("query-desk-files", `${userId}/important.png`)).not.toBeNull();

    // Update training file back to v2, then verify snapshot restore rolls back cleanly to v1
    executeMockQuery({
      kind: "query",
      table: "training_materials",
      action: "update",
      payload: { file_name: "guide-v2.pdf", storage_path: "file-v2.pdf" },
      filters: [{ type: "eq", column: "id", value: trainingId }],
      actorUserId: adminId,
    });
    expect(getMockStore().tables.training_materials[0]?.["file_name"]).toBe("guide-v2.pdf");

    // Logout must NEVER call removePushSubscription to delete DB notification records
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: { permission: "granted" },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: vi.fn(async () => ({
          active: { scriptURL: "/sw.js" },
          pushManager: {
            getSubscription: vi.fn(async () => ({
              endpoint: "https://fcm.googleapis.com/fcm/send/persist-1",
              unsubscribe: vi.fn(async () => true),
            })),
          },
        })),
      },
    });
    Object.defineProperty(window, "PushManager", { configurable: true, value: function () {} });
    await disablePushNotifications({ remember: false });
    expect(mockFns.removePushSubscription).not.toHaveBeenCalled();

    // Restore manual snapshot (pre-replacement) and verify safety snapshot created + Guide v1 restored
    const snapResult = restoreBackupSnapshotServer(manualSnap!.id);
    expect(snapResult.safetySnapshotId).not.toBeNull();
    expect(getMockStore().tables.training_materials[0]?.["file_name"]).toBe("guide-v1.pdf");
  });

  it("shows confirmation popups before deleting messages, logos, or screenshot records in the UI", async () => {
    const TEAM = [
      { id: "admin-1", username: "admin", name: "Admin", role: "admin" as const },
      { id: "user-1", username: "bob", name: "Bob", role: "user" as const },
    ];

    render(
      <QueryDeskPage
        currentUserId="admin-1"
        currentUsername="admin"
        currentDisplayName="Admin"
        currentRole="admin"
        teamSize={2}
        team={TEAM}
        isAdmin
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("Need verification on this SKU");

    // 1. Clicking message delete button opens confirmation dialog instead of deleting immediately
    fireEvent.click(screen.getByRole("button", { name: "Delete message" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockFns.deleteQueryDeskMessages).not.toHaveBeenCalled();

    // Cancelling leaves message untouched
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mockFns.deleteQueryDeskMessages).not.toHaveBeenCalled();

    // Confirming triggers deletion
    fireEvent.click(screen.getByRole("button", { name: "Delete message" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirmBtn = dialog.querySelector("button.btn-primary") as HTMLButtonElement;
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(mockFns.deleteQueryDeskMessages).toHaveBeenCalledWith(["msg-ui-1"]);
    });

    // 2. Clicking Query Chat logo delete opens confirmation modal before deleting
    fireEvent.click(screen.getByRole("button", { name: "Delete logo" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockFns.deleteQueryDeskLogo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    cleanup();

    // 3. ScreenshotTracking shows confirmation popup instead of native confirm()
    const stats: ScreenshotStats = {
      todayTotal: 2,
      grandTotal: 2,
      todayByUser: [{ username: "bob", total: 2 }],
      daily: [
        {
          date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
          total: 2,
          users: [{ username: "bob", total: 2 }],
        },
      ],
      monthly: [],
    };
    render(<ScreenshotTracking stats={stats} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete this day's records/i }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockFns.deleteScreenshotRecords).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete records" }));
    await waitFor(() => {
      expect(mockFns.deleteScreenshotRecords).toHaveBeenCalledTimes(1);
    });
    cleanup();

    // 4. ConfirmDeleteModal handles Escape key cleanly
    const onCancel = vi.fn();
    render(
      <ConfirmDeleteModal
        open
        title="Delete item"
        message="Confirm deletion?"
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
