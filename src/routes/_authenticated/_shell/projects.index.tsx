import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ProjectsTable } from "@/components/matchqa/ProjectsTable";
import { useProjectEditor } from "@/components/matchqa/useProjectEditor";
import { projectsQuery, teamQuery } from "@/lib/matchqa-data";
import { appHead, requireAdminRoute } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/projects/")({
  beforeLoad: requireAdminRoute,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(projectsQuery()),
      context.queryClient.ensureQueryData(teamQuery()),
    ]),
  head: () => appHead("Projects", "Manage MatchQA projects and their matching instructions."),
  component: ProjectsAdmin,
});

function ProjectsAdmin() {
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  const { openEditor, handleDelete, modal } = useProjectEditor();
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <p>
            Each project has its own matching instructions and e-commerce website or account. Single
            and bulk matching both use the same instructions.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => openEditor(null)}>
          + New project
        </button>
      </div>
      <div className="card">
        <ProjectsTable
          projects={projects}
          team={team}
          onEdit={openEditor}
          onDelete={handleDelete}
        />
      </div>
      {modal}
    </>
  );
}
