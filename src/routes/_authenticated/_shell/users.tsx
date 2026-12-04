import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { UserModal, type UserModalValues } from "@/components/matchqa/Modals";
import { useShell } from "@/components/matchqa/shell-context";
import { projectsQuery, teamQuery } from "@/lib/matchqa-data";
import { appHead, requireAdminRoute } from "@/lib/route-guards";
import { createTeamMember, removeTeamMember, updateTeamMember } from "@/lib/team.functions";
import { canAddTeamMember, MAX_TEAM_MEMBERS, roleLabel } from "@/lib/team-rules";
import type { TeamMember } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/_shell/users")({
  beforeLoad: requireAdminRoute,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(projectsQuery()),
      context.queryClient.ensureQueryData(teamQuery()),
    ]),
  head: () => appHead("Users", "Manage MatchQA team members, roles and project access."),
  component: UsersAdmin,
});

function UsersAdmin() {
  const { me } = Route.useRouteContext();
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { showToast } = useShell();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ user: TeamMember | null } | null>(null);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const nonAdmins = team.filter((u) => u.role !== "admin");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["team"] });

  const handleSave = async (values: UserModalValues) => {
    try {
      if (editing?.user) {
        await updateTeamMember({
          data: {
            userId: editing.user.id,
            name: values.name || editing.user.username,
            sourceUserId: values.sourceUserId || editing.user.userCode,
            password: values.password,
            role: values.role,
            isActive: values.isActive,
            projectIds: values.projectIds,
          },
        });
      } else {
        if (!values.username) {
          showToast("Username is required.");
          return;
        }
        if (!values.password) {
          showToast("Password is required.");
          return;
        }
        if (values.role !== "admin" && !canAddTeamMember(nonAdmins.length)) {
          showToast(`You already have ${MAX_TEAM_MEMBERS} users.`);
          return;
        }
        await createTeamMember({
          data: {
            username: values.username,
            name: values.name || values.username,
            sourceUserId: values.sourceUserId,
            password: values.password,
            role: values.role,
            isActive: values.isActive,
            projectIds: values.projectIds,
          },
        });
      }
      await refresh();
      setEditing(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not save this user.");
    }
  };

  const handleToggleActive = async (user: TeamMember) => {
    try {
      await updateTeamMember({
        data: {
          userId: user.id,
          isActive: !user.isActive,
          projectIds: user.projectIds,
        },
      });
      await refresh();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not update account status.");
    }
  };

  const confirmRemove = async () => {
    if (!removing || removingBusy) return;
    setRemovingBusy(true);
    try {
      await removeTeamMember({ data: { userId: removing.id } });
      await refresh();
      setRemoving(null);
      showToast(`Removed @${removing.username}. Backup archived for Admin recovery.`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not remove this user.");
    } finally {
      setRemovingBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p>
            Create team members, assign Admin / QC / Team Member roles, and activate or deactivate
            accounts.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing({ user: null })}>
          + Add user
        </button>
      </div>
      <div className="card">
        {team.length === 0 ? (
          <div className="empty-state">
            <div className="big">No users yet</div>Add a user and assign their role and projects.
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>User ID</th>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Assigned projects</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {team.map((u) => {
                const projNames = u.projectIds
                  .map((id) => projects.find((p) => p.id === id)?.name)
                  .filter(Boolean);
                const isSelf = u.id === me?.id;
                const rolePillClass =
                  u.role === "admin" ? "pill-admin" : u.role === "qc" ? "pill-qc" : "pill-user";
                return (
                  <tr key={u.id}>
                    <td className="mono">{u.userCode}</td>
                    <td>
                      <strong>{u.name}</strong>
                      <div className="muted" style={{ fontSize: "12px" }}>
                        @{u.username}
                      </div>
                    </td>
                    <td>
                      <span className={`pill ${rolePillClass}`}>{roleLabel(u.role)}</span>
                    </td>
                    <td>
                      <span className={`pill ${u.isActive ? "pill-active" : "pill-inactive"}`}>
                        {u.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      {u.role === "admin" ? (
                        <span className="muted">All projects</span>
                      ) : projNames.length ? (
                        projNames.join(", ")
                      ) : (
                        <span className="muted">None</span>
                      )}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" onClick={() => setEditing({ user: u })}>
                          Edit
                        </button>
                        {!isSelf && (
                          <button className="icon-btn" onClick={() => void handleToggleActive(u)}>
                            {u.isActive ? "Deactivate" : "Activate"}
                          </button>
                        )}
                        {u.role !== "admin" && !isSelf && (
                          <button className="icon-btn" onClick={() => setRemoving(u)}>
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div style={{ marginTop: "14px", fontSize: "11.5px", color: "var(--text-faint)" }}>
        {nonAdmins.length} / {MAX_TEAM_MEMBERS} non-admin users used.
      </div>
      {editing && (
        <UserModal
          key={editing.user?.id ?? "new"}
          user={editing.user}
          projects={projects}
          isSelf={!!editing.user && editing.user.id === me?.id}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}
      <ConfirmDeleteModal
        open={!!removing}
        title="Remove team member"
        message={
          removing
            ? `Remove ${removing.name} (@${removing.username}) from active workspace users? A backup copy is preserved so an administrator can recover this account later from Settings.`
            : ""
        }
        confirmLabel="Remove user"
        busy={removingBusy}
        onConfirm={confirmRemove}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}
