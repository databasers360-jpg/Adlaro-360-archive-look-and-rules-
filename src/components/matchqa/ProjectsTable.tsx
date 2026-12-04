import { Link } from "@tanstack/react-router";
import type { Project, TeamMember } from "@/lib/types";

export function ProjectsTable({
  projects,
  team,
  onEdit,
  onDelete,
}: {
  projects: Project[];
  team: TeamMember[];
  onEdit: (p: Project) => void;
  onDelete: (p: Project) => void;
}) {
  if (projects.length === 0) {
    return (
      <div className="empty-state">
        <div className="big">No projects yet</div>Create one to define matching instructions and
        assign your team.
      </div>
    );
  }
  return (
    <table>
      <thead>
        <tr>
          <th>Project</th>
          <th>Website / account</th>
          <th>Team</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {projects.map((p) => {
          const n = team.filter((u) => u.projectIds.includes(p.id)).length;
          return (
            <tr key={p.id}>
              <td>
                <strong>{p.name}</strong>
              </td>
              <td className="mono muted">{p.website || "—"}</td>
              <td>{n} assigned</td>
              <td>
                <div className="row-actions">
                  <Link className="icon-btn" to="/projects/$projectId" params={{ projectId: p.id }}>
                    Open
                  </Link>
                  <button className="icon-btn" onClick={() => onEdit(p)}>
                    Edit
                  </button>
                  <button className="icon-btn" onClick={() => onDelete(p)}>
                    Delete
                  </button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
