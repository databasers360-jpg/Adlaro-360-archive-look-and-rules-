import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { ProjectModal } from "@/components/matchqa/Modals";
import { useShell } from "@/components/matchqa/shell-context";
import { deleteProject, saveProject } from "@/lib/matchqa-data";
import type { Project } from "@/lib/types";

/** Shared create/edit/delete project flow for admin screens. */
export function useProjectEditor() {
  const queryClient = useQueryClient();
  const { showToast } = useShell();
  const [editing, setEditing] = useState<{ project: Project | null } | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
      queryClient.invalidateQueries({ queryKey: ["team"] }),
    ]);

  const handleSave = async (name: string, website: string, instructions: string) => {
    if (!name) {
      showToast("Project name is required.");
      return;
    }
    try {
      await saveProject(editing?.project?.id ?? null, { name, website, instructions });
      await refresh();
      setEditing(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not save the project.");
    }
  };

  const handleDelete = (project: Project) => {
    setDeletingProject(project);
  };

  const confirmDelete = async () => {
    if (!deletingProject || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await deleteProject(deletingProject.id);
      await refresh();
      setDeletingProject(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not delete the project.");
    } finally {
      setDeletingBusy(false);
    }
  };

  const modal = (
    <>
      {editing && (
        <ProjectModal
          key={editing.project?.id ?? "new"}
          project={editing.project}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}
      <ConfirmDeleteModal
        open={!!deletingProject}
        title="Delete project"
        message={
          deletingProject
            ? `Delete project "${deletingProject.name}"? It will be archived for Admin recovery in Settings.`
            : ""
        }
        confirmLabel="Delete project"
        busy={deletingBusy}
        onConfirm={confirmDelete}
        onCancel={() => setDeletingProject(null)}
      />
    </>
  );

  return { openEditor: (project: Project | null) => setEditing({ project }), handleDelete, modal };
}
