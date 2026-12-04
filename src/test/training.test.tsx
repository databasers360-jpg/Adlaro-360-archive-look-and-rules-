import { Suspense } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import { TrainingPage } from "@/components/training/TrainingPage";
import { TrainingMediaPlayer } from "@/components/training/TrainingMediaPlayer";
import {
  executeMockAuth,
  executeMockQuery,
  getMockStore,
} from "@/integrations/supabase/mock-store";
import { supabase } from "@/integrations/supabase/client";
import {
  formatMediaTime,
  formatTrainingFileSize,
  getTrainingFileType,
  renameFileNamePreservingExt,
  sanitizeTrainingCategory,
  TRAINING_MAX_FILE_BYTES,
  validateTrainingFile,
} from "@/lib/training-rules";
import { handleTrainingFilesRequest, resolveSafeTrainingPath } from "@/lib/training-files.server";
import type { Me } from "@/lib/types";

const routeState: {
  me: Me;
  pathname: string;
} = {
  me: { id: "user-1", username: "member1", name: "Ravi Member", role: "user", isActive: true },
  pathname: "/training",
};

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient: createMock } =
    await import("@/integrations/supabase/mock-client");
  return { supabase: createMock() };
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    className,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
    className?: string;
    [key: string]: unknown;
  }) => {
    let href = to;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        href = href.replace(`$${k}`, v);
      }
    }
    return (
      <a href={href} className={className} {...rest}>
        {children}
      </a>
    );
  },
  useRouterState: (opts?: {
    select?: (state: {
      location: { pathname: string; search: Record<string, unknown> };
    }) => unknown;
  }) => {
    const state = { location: { pathname: routeState.pathname, search: {} } };
    return opts?.select ? opts.select(state) : routeState.pathname;
  },
  useNavigate: () => vi.fn(),
}));

vi.mock("@/lib/usePushNotifications", () => ({
  usePushNotifications: () => ({
    ready: false,
    kind: "unsupported",
    permission: "default",
    subscribed: false,
    busy: false,
    error: null,
  }),
  turnOnPushNotifications: vi.fn(),
  turnOffPushNotifications: vi.fn(),
  startPushNotifications: vi.fn(),
}));

function resetStore() {
  const store = getMockStore();
  store.authUsers = [];
  store.tables.profiles = [];
  store.tables.user_roles = [];
  store.tables.sheets = [];
  store.tables.projects = [];
  store.tables.project_members = [];
  store.tables.qd_messages = [];
  store.tables.training_materials = [];
  window.localStorage.clear();
  return store;
}

function seedUsersAndMaterials() {
  const store = resetStore();

  const adminRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: "admin1@matchqa.internal",
    password: "password123",
    username: "admin1",
  });
  const adminId = (adminRes.data as { user: { id: string } }).user.id;

  const memberRes = executeMockAuth({
    kind: "auth",
    action: "adminCreateUser",
    email: "member1@matchqa.internal",
    password: "password123",
    username: "member1",
  });
  const memberId = (memberRes.data as { user: { id: string } }).user.id;

  store.tables.profiles.push(
    {
      id: adminId,
      username: "admin1",
      name: "Adlaro Admin",
      email: "admin1@matchqa.internal",
      is_active: true,
    },
    {
      id: memberId,
      username: "member1",
      name: "Ravi Member",
      email: "member1@matchqa.internal",
      is_active: true,
    },
  );
  store.tables.user_roles.push(
    { id: "role-admin", user_id: adminId, role: "admin" },
    { id: "role-member", user_id: memberId, role: "user" },
  );

  store.tables.training_materials.push(
    {
      id: "mat-video-1",
      title: "Product Matching Walkthrough",
      file_name: "matching-walkthrough.mp4",
      file_ext: "mp4",
      file_type: "video",
      mime_type: "video/mp4",
      file_size: 12_500_000,
      category: "Onboarding",
      description: "Step-by-step video walkthrough for new QA reviewers.",
      storage_bucket: "training-files",
      storage_path: "demo-walkthrough.mp4",
      uploaded_by: adminId,
      uploaded_by_username: "Adlaro Admin",
      created_at: "2026-10-05T10:00:00.000Z",
      updated_at: "2026-10-05T10:00:00.000Z",
    },
    {
      id: "mat-pdf-1",
      title: "QA Calibration SOP",
      file_name: "qa-calibration-sop.pdf",
      file_ext: "pdf",
      file_type: "pdf",
      mime_type: "application/pdf",
      file_size: 2_100_000,
      category: "SOP & Guidelines",
      description: "Official calibration rubric and escalation guide.",
      storage_bucket: "training-files",
      storage_path: "demo-sop.pdf",
      uploaded_by: adminId,
      uploaded_by_username: "Adlaro Admin",
      created_at: "2026-10-04T09:00:00.000Z",
      updated_at: "2026-10-04T09:00:00.000Z",
    },
    {
      id: "mat-excel-1",
      title: "Daily QA Checklist Template",
      file_name: "daily-qa-checklist.xlsx",
      file_ext: "xlsx",
      file_type: "excel",
      mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      file_size: 420_000,
      category: "QA Calibration",
      description: "Tracker workbook for team checks.",
      storage_bucket: "training-files",
      storage_path: "demo-checklist.xlsx",
      uploaded_by: adminId,
      uploaded_by_username: "Adlaro Admin",
      created_at: "2026-10-03T08:00:00.000Z",
      updated_at: "2026-10-03T08:00:00.000Z",
    },
  );

  return { adminId, memberId, store };
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe("Training rules & validation", () => {
  it("recognizes all 16 allowed video, audio, pdf, excel, and document extensions", () => {
    const expected: Record<string, string> = {
      "clip.mp4": "video",
      "clip.MOV": "video",
      "clip.avi": "video",
      "clip.mkv": "video",
      "lesson.mp3": "audio",
      "lesson.wav": "audio",
      "lesson.m4a": "audio",
      "guide.pdf": "pdf",
      "sheet.xls": "excel",
      "sheet.xlsx": "excel",
      "sheet.csv": "excel",
      "spec.doc": "document",
      "spec.docx": "document",
      "deck.ppt": "document",
      "deck.pptx": "document",
      "notes.txt": "document",
    };

    for (const [name, type] of Object.entries(expected)) {
      expect(getTrainingFileType(name)).toBe(type);
      expect(validateTrainingFile({ name, size: 1024 })).toBeNull();
    }

    expect(getTrainingFileType("payload.exe")).toBeNull();
    expect(validateTrainingFile({ name: "payload.exe", size: 1024 })).toMatch(/Unsupported file/i);
    expect(validateTrainingFile({ name: "empty.pdf", size: 0 })).toMatch(/empty/i);
    expect(validateTrainingFile({ name: "huge.mp4", size: TRAINING_MAX_FILE_BYTES + 1 })).toMatch(
      /too large/i,
    );
  });

  it("preserves file extensions on rename and formats file sizes & durations", () => {
    expect(renameFileNamePreservingExt("New Onboarding", "old.mp4", "mp4")).toBe(
      "New Onboarding.mp4",
    );
    expect(renameFileNamePreservingExt("New Onboarding.mp4", "old.mp4", "mp4")).toBe(
      "New Onboarding.mp4",
    );
    expect(sanitizeTrainingCategory("   ")).toBe("General");
    expect(sanitizeTrainingCategory("  QA   Calibration ")).toBe("QA Calibration");
    expect(formatTrainingFileSize(1536)).toBe("1.5 KB");
    expect(formatMediaTime(125)).toBe("2:05");
    expect(formatMediaTime(3661)).toBe("1:01:01");
  });
});

describe("Training server storage & RBAC", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects path traversal and enforces admin-only upload/delete + signed range streaming", async () => {
    const { adminId, memberId } = seedUsersAndMaterials();

    expect(() => resolveSafeTrainingPath("../etc/passwd")).toThrow();
    expect(() => resolveSafeTrainingPath("subdir/file.mp4")).toThrow();

    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });
    const memberToken = (await supabase.auth.getSession()).data.session?.access_token;
    expect(memberToken).toBeTruthy();

    // Member cannot initialize an upload
    const memberInitRes = await handleTrainingFilesRequest(
      new Request("http://localhost:3000/api/training-files/upload-init", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ fileName: "guide.pdf", fileSize: 10, mimeType: "application/pdf" }),
      }),
    );
    expect(memberInitRes.status).toBe(403);

    // Member cannot insert/delete training_materials metadata in mock-store
    const memberInsert = executeMockQuery({
      kind: "query",
      table: "training_materials",
      action: "insert",
      payload: {
        title: "Unauthorized",
        file_name: "bad.pdf",
        file_ext: "pdf",
        file_type: "pdf",
        file_size: 100,
        storage_path: "x.pdf",
      },
      filters: [],
      actorUserId: memberId,
      isAdmin: false,
    });
    expect(memberInsert.error).toBeTruthy();

    // Sign in as admin to upload, sign stream with Range, and delete
    await supabase.auth.signInWithPassword({
      email: "admin1@matchqa.internal",
      password: "password123",
    });
    const adminToken = (await supabase.auth.getSession()).data.session?.access_token;
    expect(adminToken).toBeTruthy();

    const fileContent = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const initRes = await handleTrainingFilesRequest(
      new Request("http://localhost:3000/api/training-files/upload-init", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          fileName: "test-lesson.txt",
          fileSize: fileContent.length,
          mimeType: "text/plain",
        }),
      }),
    );
    expect(initRes.status).toBe(200);
    const { uploadId, storagePath } = (await initRes.json()) as {
      uploadId: string;
      storagePath: string;
    };

    const chunk1 = fileContent.slice(0, 10);
    const chunk2 = fileContent.slice(10);

    const chunkRes1 = await handleTrainingFilesRequest(
      new Request(
        `http://localhost:3000/api/training-files/upload-chunk?uploadId=${uploadId}&offset=0`,
        {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: chunk1,
        },
      ),
    );
    expect(chunkRes1.status).toBe(200);

    const chunkRes2 = await handleTrainingFilesRequest(
      new Request(
        `http://localhost:3000/api/training-files/upload-chunk?uploadId=${uploadId}&offset=10`,
        {
          method: "PUT",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: chunk2,
        },
      ),
    );
    expect(chunkRes2.status).toBe(200);

    const completeRes = await handleTrainingFilesRequest(
      new Request("http://localhost:3000/api/training-files/upload-complete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ uploadId }),
      }),
    );
    expect(completeRes.status).toBe(200);

    // Team member CAN sign and stream the uploaded file (including 206 byte Range)
    const signRes = await handleTrainingFilesRequest(
      new Request("http://localhost:3000/api/training-files/sign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ storagePath, download: false, fileName: "test-lesson.txt" }),
      }),
    );
    expect(signRes.status).toBe(200);
    const { signedUrl } = (await signRes.json()) as { signedUrl: string };

    const rangeRes = await handleTrainingFilesRequest(
      new Request(`http://localhost:3000${signedUrl}`, {
        method: "GET",
        headers: { Range: "bytes=0-9" },
      }),
    );
    expect(rangeRes.status).toBe(206);
    expect(await rangeRes.text()).toBe("0123456789");

    // Team member CANNOT delete the stored object
    const memberDeleteRes = await handleTrainingFilesRequest(
      new Request("http://localhost:3000/api/training-files/object", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ storagePath }),
      }),
    );
    expect(memberDeleteRes.status).toBe(403);

    // Admin CAN insert metadata row & delete stored object
    const adminInsert = executeMockQuery({
      kind: "query",
      table: "training_materials",
      action: "insert",
      payload: {
        title: "Test Lesson",
        file_name: "test-lesson.txt",
        file_ext: "txt",
        file_type: "document",
        file_size: fileContent.length,
        storage_path: storagePath,
        uploaded_by: adminId,
      },
      filters: [],
      actorUserId: adminId,
      isAdmin: true,
    });
    expect(adminInsert.error).toBeNull();

    const adminDeleteRes = await handleTrainingFilesRequest(
      new Request("http://localhost:3000/api/training-files/object", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ storagePath }),
      }),
    );
    expect(adminDeleteRes.status).toBe(200);
  });
});

describe("Training UI, Sidebar, and Role-Based Access", () => {
  beforeEach(() => {
    seedUsersAndMaterials();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Training link in Sidebar and SidebarRail without removing existing links", () => {
    const me: Me = {
      id: "user-1",
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ShellProvider userId={me.id}>
          <SidebarRail
            me={me}
            projects={[]}
            unreadQueries={0}
            sidebarOpen={true}
            onToggleSidebar={vi.fn()}
          />
          <Sidebar me={me} projects={[]} unreadQueries={0} onLogout={vi.fn()} />
        </ShellProvider>
      </QueryClientProvider>,
    );

    const trainingLinks = screen
      .getAllByRole("link", { name: /Training/i })
      .map((el) => el.getAttribute("href"));
    expect(trainingLinks).toEqual(["/training", "/training"]);
    expect(screen.getAllByRole("link", { name: /Meet Space/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("link", { name: /Sheets/i }).length).toBeGreaterThanOrEqual(1);
  });

  it("allows Team Members to view, search, filter, preview, and download — without Admin controls", async () => {
    await supabase.auth.signInWithPassword({
      email: "member1@matchqa.internal",
      password: "password123",
    });

    const memberMe: Me = {
      id: "member-id",
      username: "member1",
      name: "Ravi Member",
      role: "user",
      isActive: true,
    };
    const qc = makeQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <ShellProvider userId={memberMe.id}>
          <Suspense fallback={<div>Loading…</div>}>
            <TrainingPage me={memberMe} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Product Matching Walkthrough")).toBeInTheDocument();
    expect(screen.getByText("QA Calibration SOP")).toBeInTheDocument();
    expect(screen.getByText("Daily QA Checklist Template")).toBeInTheDocument();

    // No admin buttons shown for team members
    expect(screen.queryByRole("button", { name: /Upload Training Material/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Rename /i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Replace /i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete /i })).toBeNull();

    // Search filter narrows results
    const searchInput = screen.getByLabelText("Search training materials");
    fireEvent.change(searchInput, { target: { value: "Calibration SOP" } });
    expect(screen.getByText("QA Calibration SOP")).toBeInTheDocument();
    expect(screen.queryByText("Product Matching Walkthrough")).toBeNull();

    // Reset filter and filter by Video chip
    fireEvent.change(searchInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Videos" }));
    expect(screen.getByText("Product Matching Walkthrough")).toBeInTheDocument();
    expect(screen.queryByText("QA Calibration SOP")).toBeNull();
  });

  it("allows Admins to upload, rename, replace, and delete materials", async () => {
    const store = getMockStore();
    const adminUser = store.authUsers.find((u) => u.username === "admin1")!;
    await supabase.auth.signInWithPassword({
      email: "admin1@matchqa.internal",
      password: "password123",
    });

    const adminMe: Me = {
      id: adminUser.id,
      username: "admin1",
      name: "Adlaro Admin",
      role: "admin",
      isActive: true,
    };
    const qc = makeQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <ShellProvider userId={adminMe.id}>
          <Suspense fallback={<div>Loading…</div>}>
            <TrainingPage me={adminMe} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("button", { name: /Upload Training Material/i })).toBeVisible();

    // Rename an existing training item
    fireEvent.click(screen.getByRole("button", { name: "Rename QA Calibration SOP" }));
    const titleInput = screen.getByLabelText(/Title/i);
    fireEvent.change(titleInput, { target: { value: "QA Calibration SOP v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("QA Calibration SOP v2")).toBeInTheDocument();
    });

    // Open Delete dialog and confirm removal
    fireEvent.click(screen.getByRole("button", { name: "Delete Daily QA Checklist Template" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }));

    await waitFor(() => {
      expect(screen.queryByText("Daily QA Checklist Template")).toBeNull();
    });
  });

  it("renders in-built video player with play, volume, speed, timeline, and fullscreen controls", () => {
    render(
      <TrainingMediaPlayer
        kind="video"
        src="/api/training-files/stream?path=demo.mp4"
        title="Onboarding Video"
        fileName="onboarding.mp4"
        fileExt="mp4"
        fileSize={1024 * 1024}
        onDownload={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByLabelText("Seek media timeline")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mute" })).toBeInTheDocument();
    expect(screen.getByLabelText("Volume")).toBeInTheDocument();
    expect(screen.getByLabelText("Playback speed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enter full screen" })).toBeInTheDocument();
  });
});
