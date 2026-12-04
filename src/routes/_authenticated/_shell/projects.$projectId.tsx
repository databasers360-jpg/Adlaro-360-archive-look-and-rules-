import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { BulkMatch, RulesView, SingleMatch } from "@/components/matchqa/Matching";
import { useShell } from "@/components/matchqa/shell-context";
import { useProjectEditor } from "@/components/matchqa/useProjectEditor";
import { projectsQuery } from "@/lib/matchqa-data";
import { appHead } from "@/lib/route-guards";

type Tab = "single" | "bulk" | "rules";

export const Route = createFileRoute("/_authenticated/_shell/projects/$projectId")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } =>
    search["tab"] === "bulk" || search["tab"] === "rules" ? { tab: search["tab"] } : {},
  loader: ({ context }) => context.queryClient.ensureQueryData(projectsQuery()),
  head: () =>
    appHead(
      "Project",
      "Compare product listings for this project, one pair or a whole Excel sheet.",
    ),
  component: ProjectWorkspace,
});

function ProjectWorkspace() {
  const { projectId } = Route.useParams();
  const { tab = "single" } = Route.useSearch();
  const { me } = Route.useRouteContext();
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { showToast } = useShell();
  const { openEditor, modal } = useProjectEditor();
  const project = projects.find((p) => p.id === projectId);

  if (!project) return <div className="empty-state">Project not found.</div>;

  const tabs: [Tab, string][] = [
    ["single", "Single match"],
    ["bulk", "Excel bulk match"],
    ["rules", "Matching instructions"],
  ];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p className="mono">{project.website || "—"}</p>
        </div>
      </div>
      <div className="tabs">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            to="/projects/$projectId"
            params={{ projectId }}
            search={key === "single" ? {} : { tab: key }}
            className={`tab ${tab === key ? "active" : ""}`}
          >
            {label}
          </Link>
        ))}
      </div>
      {tab === "single" && <SingleMatch key={project.id} project={project} showToast={showToast} />}
      {tab === "bulk" && <BulkMatch key={project.id} project={project} />}
      {tab === "rules" && (
        <RulesView
          project={project}
          onEdit={me?.role === "admin" ? () => openEditor(project) : null}
        />
      )}
      {modal}
    </>
  );
}
