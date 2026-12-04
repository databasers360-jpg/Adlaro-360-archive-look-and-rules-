import { useMemo, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Folder, Pencil, Plus, Trash2 } from "lucide-react";
import { BulkMatch, RulesView, SingleMatch } from "@/components/matchqa/Matching";
import { useShell } from "@/components/matchqa/shell-context";
import { useProjectEditor } from "@/components/matchqa/useProjectEditor";
import { projectsQuery } from "@/lib/matchqa-data";
import type { Me } from "@/lib/types";

type AiCheckTab = "bulk" | "single" | "rules";

export function AiCheckPage({ me }: { me: Me }) {
  const { data: projects } = useSuspenseQuery(projectsQuery());
  const { showToast } = useShell();
  const { openEditor, handleDelete, modal } = useProjectEditor();

  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<AiCheckTab>("bulk");

  const effectiveProject = useMemo(() => {
    if (projects.length === 0) return null;
    return projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
  }, [projects, selectedProjectId]);

  const isAdmin = me.role === "admin";

  return (
    <>
      <div className="page-head">
        <div>
          <h1>AI Check</h1>
          <p>
            Select any project below to run bulk Excel/CSV matching, single URL checks, or update
            matching rules.
          </p>
        </div>

        <div className="ai-qc-toolbar-right">
          {projects.length > 0 && effectiveProject && (
            <label className="ai-qc-project-select">
              <span>Project</span>
              <select
                aria-label="Select project for AI Check"
                value={effectiveProject.id}
                onChange={(e) => setSelectedProjectId(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.website ? ` (${p.website})` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => openEditor(null)}
            >
              <Plus size={14} aria-hidden="true" />
              <span>New project</span>
            </button>
          )}
        </div>
      </div>

      {projects.length === 0 || !effectiveProject ? (
        <div className="card empty-state">
          <div className="big">No projects available</div>
          {isAdmin ? (
            <>
              <p style={{ marginBottom: 12 }}>
                Create your first project to start running AI Check matching.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openEditor(null)}
              >
                + Create project
              </button>
            </>
          ) : (
            "Ask your administrator to assign a project to run AI Check."
          )}
        </div>
      ) : (
        <>
          <div className="ai-check-projects" role="tablist" aria-label="Projects">
            {projects.map((project) => {
              const active = project.id === effectiveProject.id;
              return (
                <button
                  key={project.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`ai-check-project-tab ${active ? "active" : ""}`}
                  onClick={() => setSelectedProjectId(project.id)}
                >
                  <Folder size={15} aria-hidden="true" />
                  <span className="ai-check-project-name">{project.name}</span>
                  {project.website && (
                    <span className="ai-check-project-site mono">{project.website}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="ai-check-active-bar">
            <div className="ai-check-active-meta">
              <strong>{effectiveProject.name}</strong>
              {effectiveProject.website && <span className="mono">{effectiveProject.website}</span>}
            </div>
            {isAdmin && (
              <div className="ai-check-active-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => openEditor(effectiveProject)}
                >
                  <Pencil size={13} aria-hidden="true" />
                  <span>Edit project</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm danger"
                  onClick={() => handleDelete(effectiveProject)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>

          <div className="tabs" role="tablist" aria-label="AI Check modes">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "bulk"}
              className={`tab ${activeTab === "bulk" ? "active" : ""}`}
              style={{ background: "transparent", borderTop: 0, borderLeft: 0, borderRight: 0 }}
              onClick={() => setActiveTab("bulk")}
            >
              Bulk QC match (Excel / CSV)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "single"}
              className={`tab ${activeTab === "single" ? "active" : ""}`}
              style={{ background: "transparent", borderTop: 0, borderLeft: 0, borderRight: 0 }}
              onClick={() => setActiveTab("single")}
            >
              Single URL check
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "rules"}
              className={`tab ${activeTab === "rules" ? "active" : ""}`}
              style={{ background: "transparent", borderTop: 0, borderLeft: 0, borderRight: 0 }}
              onClick={() => setActiveTab("rules")}
            >
              Matching instructions
            </button>
          </div>

          {activeTab === "bulk" && (
            <BulkMatch key={effectiveProject.id} project={effectiveProject} />
          )}
          {activeTab === "single" && (
            <SingleMatch
              key={effectiveProject.id}
              project={effectiveProject}
              showToast={showToast}
            />
          )}
          {activeTab === "rules" && (
            <RulesView
              project={effectiveProject}
              onEdit={isAdmin ? () => openEditor(effectiveProject) : null}
            />
          )}
        </>
      )}

      {modal}
    </>
  );
}
