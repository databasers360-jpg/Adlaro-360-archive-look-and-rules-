import { Suspense } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { AiCheckPage } from "@/components/matchqa/AiCheckPage";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { TopChromeTabBar } from "@/components/matchqa/TopChromeTabBar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import * as matchFunctions from "@/lib/match.functions";
import { routeTree } from "@/routeTree.gen";
import type { Me, Project } from "@/lib/types";

const mockProjectsState: { list: Project[] } = {
  list: [
    {
      id: "proj-amazon",
      name: "Amazon Hardware",
      website: "https://www.amazon.com/",
      instructions: "Match exact model number, brand, and pack count.",
    },
    {
      id: "proj-staples",
      name: "Staples Office",
      website: "https://www.staples.com/",
      instructions: "Ignore minor color variations unless SKU differs.",
    },
  ],
};

vi.mock("@/lib/matchqa-data", async () => {
  const actual = await vi.importActual<typeof import("@/lib/matchqa-data")>("@/lib/matchqa-data");
  return {
    ...actual,
    projectsQuery: () => ({
      queryKey: ["projects"],
      queryFn: async () => mockProjectsState.list,
    }),
  };
});

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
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
    useRouterState: ({
      select,
    }: {
      select?: (s: { location: { pathname: string } }) => unknown;
    }) => (select ? select({ location: { pathname: "/ai-check" } }) : "/ai-check"),
  };
});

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

const ADMIN_ME: Me = {
  id: "admin-1",
  username: "admin1",
  name: "Admin Lead",
  role: "admin",
  isActive: true,
};

const MEMBER_ME: Me = {
  id: "user-1",
  username: "member1",
  name: "Ravi Member",
  role: "user",
  isActive: true,
};

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockProjectsState.list = [
    {
      id: "proj-amazon",
      name: "Amazon Hardware",
      website: "https://www.amazon.com/",
      instructions: "Match exact model number, brand, and pack count.",
    },
    {
      id: "proj-staples",
      name: "Staples Office",
      website: "https://www.staples.com/",
      instructions: "Ignore minor color variations unless SKU differs.",
    },
  ];
});

describe("AI Check webpage", () => {
  it("registers /ai-check in the application router", () => {
    const router = createRouter({ routeTree, context: { queryClient: makeQueryClient() } });
    const matches = router.matchRoutes("/ai-check");
    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
    expect(matches.at(-1)?.routeId).toBe("/_authenticated/_shell/ai-check");
  });

  it("renders AI Check navigation link in Sidebar and SidebarRail", () => {
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ShellProvider userId={ADMIN_ME.id}>
          <SidebarRail
            me={ADMIN_ME}
            projects={mockProjectsState.list}
            unreadQueries={0}
            sidebarOpen={true}
            onToggleSidebar={vi.fn()}
          />
          <Sidebar
            me={ADMIN_ME}
            projects={mockProjectsState.list}
            unreadQueries={0}
            onLogout={vi.fn()}
          />
        </ShellProvider>
      </QueryClientProvider>,
    );

    const aiCheckLinks = screen.getAllByRole("link", { name: /AI Check/i });
    expect(aiCheckLinks.map((el) => el.getAttribute("href"))).toEqual(["/ai-check", "/ai-check"]);
    aiCheckLinks.forEach((link) => {
      expect(link.textContent).not.toContain("\u2728");
      expect(link.querySelector("svg")).not.toBeNull();
    });
    expect(screen.getAllByRole("link", { name: /Sheets/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("link", { name: /Training/i }).length).toBeGreaterThanOrEqual(1);

    // Separate project folders must not appear in Sidebar or SidebarRail
    expect(screen.queryByText("Pinned · Matching QA")).not.toBeInTheDocument();
    expect(screen.queryByText("Unpinned · Matching QA")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Amazon Hardware/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Staples Office/i })).not.toBeInTheDocument();
  });

  it("does not display an AI QC SHEET tab in TopChromeTabBar", () => {
    render(<TopChromeTabBar sheets={[]} activeSheetId={null} isSheetsRoute={true} />);
    expect(screen.queryByText("AI QC SHEET")).not.toBeInTheDocument();
    expect(screen.getByText("No Google sheets yet")).toBeInTheDocument();
  });

  it("shows all projects in AI Check, switches projects via tabs/dropdown, and runs Single URL check", async () => {
    const matchSpy = vi.spyOn(matchFunctions, "runProductMatch").mockResolvedValue({
      verdict: "Correct",
      reason: "Brand and model match across URLs.",
      matchMethod: "url",
      feedback: "Confirmed matching product specifications.",
      attributes: {
        url1: {
          url: "https://amazon.com/dp/B001",
          retrievable: true,
          name: "DeWalt Drill",
          brand: "DeWalt",
        },
        url2: {
          url: "https://staples.com/p/123",
          retrievable: true,
          name: "DeWalt Drill",
          brand: "DeWalt",
        },
      },
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ShellProvider userId={ADMIN_ME.id}>
          <Suspense fallback={<div>Loading…</div>}>
            <AiCheckPage me={ADMIN_ME} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "AI Check" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Bulk QC match (Excel / CSV)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Admin controls are available directly on AI Check
    expect(screen.getByRole("button", { name: "New project" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit project" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();

    // Switch project using the unified project folder tab inside AI Check
    const staplesTab = screen.getByRole("tab", { name: /Staples Office/i });
    fireEvent.click(staplesTab);
    expect(staplesTab).toHaveAttribute("aria-selected", "true");
    expect((screen.getByLabelText("Select project for AI Check") as HTMLSelectElement).value).toBe(
      "proj-staples",
    );

    // View Matching instructions for selected project
    fireEvent.click(screen.getByRole("tab", { name: "Matching instructions" }));
    expect(
      await screen.findByText("Ignore minor color variations unless SKU differs."),
    ).toBeInTheDocument();

    // Switch to Single URL check and run comparison
    fireEvent.click(screen.getByRole("tab", { name: "Single URL check" }));
    const inputs = await screen.findAllByPlaceholderText("https://…");
    fireEvent.change(inputs[0]!, { target: { value: "https://amazon.com/dp/B001" } });
    fireEvent.change(inputs[1]!, { target: { value: "https://staples.com/p/123" } });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));

    await waitFor(() => {
      expect(matchSpy).toHaveBeenCalledWith({
        data: {
          projectId: "proj-staples",
          url1: "https://amazon.com/dp/B001",
          url2: "https://staples.com/p/123",
          title1: undefined,
          title2: undefined,
        },
      });
    });
    expect(await screen.findByText(/Correct/i)).toBeInTheDocument();
  });

  it("hides admin project edit/delete controls from regular team members and shows empty guidance when no projects exist", async () => {
    const qc1 = makeQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <ShellProvider userId={MEMBER_ME.id}>
          <Suspense fallback={<div>Loading…</div>}>
            <AiCheckPage me={MEMBER_ME} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "AI Check" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    unmount();

    mockProjectsState.list = [];
    const qc2 = makeQueryClient();
    render(
      <QueryClientProvider client={qc2}>
        <ShellProvider userId={MEMBER_ME.id}>
          <Suspense fallback={<div>Loading…</div>}>
            <AiCheckPage me={MEMBER_ME} />
          </Suspense>
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("No projects available")).toBeInTheDocument();
    expect(
      screen.getByText("Ask your administrator to assign a project to run AI Check."),
    ).toBeInTheDocument();
  });
});
