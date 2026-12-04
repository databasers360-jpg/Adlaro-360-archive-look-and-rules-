import { useMemo, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  LayoutGrid,
  Music,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import type { Me } from "@/lib/types";
import {
  getTrainingFileUrl,
  trainingMaterialsQuery,
  useLiveTrainingMaterials,
  type TrainingMaterial,
} from "@/lib/training";
import {
  formatTrainingFileSize,
  TRAINING_TYPE_LABELS,
  type TrainingFileType,
} from "@/lib/training-rules";
import { useShell } from "@/components/matchqa/shell-context";
import { TrainingPreviewModal } from "@/components/training/TrainingPreviewModal";
import {
  DeleteTrainingModal,
  EditTrainingModal,
  ReplaceTrainingModal,
  UploadTrainingModal,
} from "@/components/training/TrainingModals";

type TypeFilter = "all" | TrainingFileType;
type SortMode = "newest" | "oldest" | "name" | "size";
type ViewMode = "folders" | "grid";

const TYPE_FILTER_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All Types" },
  { value: "video", label: "Videos" },
  { value: "audio", label: "Audio" },
  { value: "pdf", label: "PDF" },
  { value: "excel", label: "Excel / CSV" },
  { value: "document", label: "Documents" },
];

function FileTypeIcon({ type }: { type: TrainingFileType }) {
  switch (type) {
    case "video":
      return <Film size={18} />;
    case "audio":
      return <Music size={18} />;
    case "excel":
      return <FileSpreadsheet size={18} />;
    default:
      return <FileText size={18} />;
  }
}

function formatUploadDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function TrainingPage({ me }: { me: Me }) {
  useLiveTrainingMaterials();
  const { showToast } = useShell();
  const { data: materials } = useSuspenseQuery(trainingMaterialsQuery());
  const isAdmin = me.role === "admin";

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [viewMode, setViewMode] = useState<ViewMode>("folders");
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewing, setPreviewing] = useState<TrainingMaterial | null>(null);
  const [editing, setEditing] = useState<TrainingMaterial | null>(null);
  const [replacing, setReplacing] = useState<TrainingMaterial | null>(null);
  const [deleting, setDeleting] = useState<TrainingMaterial | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of materials) {
      set.add(item.category || "General");
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [materials]);

  const stats = useMemo(() => {
    let mediaCount = 0;
    let docCount = 0;
    for (const item of materials) {
      if (item.file_type === "video" || item.file_type === "audio") {
        mediaCount += 1;
      } else {
        docCount += 1;
      }
    }
    return {
      total: materials.length,
      mediaCount,
      docCount,
      folderCount: categories.length,
    };
  }, [materials, categories.length]);

  const filteredMaterials = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = materials.filter((item) => {
      if (typeFilter !== "all" && item.file_type !== typeFilter) return false;
      if (categoryFilter !== "All" && (item.category || "General") !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.file_name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.uploaded_by_username.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortMode === "name") return a.title.localeCompare(b.title);
      if (sortMode === "size") return b.file_size - a.file_size;
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      return sortMode === "oldest" ? ta - tb : tb - ta;
    });
    return sorted;
  }, [materials, search, typeFilter, categoryFilter, sortMode]);

  const groupedFolders = useMemo(() => {
    const map = new Map<string, TrainingMaterial[]>();
    for (const item of filteredMaterials) {
      const cat = item.category || "General";
      const existing = map.get(cat);
      if (existing) {
        existing.push(item);
      } else {
        map.set(cat, [item]);
      }
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredMaterials]);

  const handleDownload = async (material: TrainingMaterial) => {
    setDownloadingId(material.id);
    try {
      const signedUrl = await getTrainingFileUrl(material, { download: true });
      const anchor = document.createElement("a");
      anchor.href = signedUrl;
      anchor.download = material.file_name;
      anchor.rel = "noopener noreferrer";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      showToast(`Downloading ${material.file_name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not download file.");
    } finally {
      setDownloadingId(null);
    }
  };

  const toggleFolder = (folder: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [folder]: !prev[folder] }));
  };

  const renderMaterialCard = (item: TrainingMaterial) => {
    const isMedia = item.file_type === "video" || item.file_type === "audio";
    return (
      <article key={item.id} className="tr-card">
        <div className="tr-card-top">
          <div className={`tr-card-icon tr-type-${item.file_type}`} aria-hidden="true">
            <FileTypeIcon type={item.file_type} />
          </div>
          <div className="tr-card-badges">
            <span className={`tr-type-badge tr-type-${item.file_type}`}>
              {item.file_ext.toUpperCase()}
            </span>
            <span className="tr-folder-chip">{item.category || "General"}</span>
          </div>
        </div>

        <div className="tr-card-body">
          <h3 className="tr-card-title" title={item.title}>
            {item.title}
          </h3>
          <div className="tr-card-filename" title={item.file_name}>
            {item.file_name}
          </div>
          {item.description && <p className="tr-card-desc">{item.description}</p>}
        </div>

        <dl className="tr-card-meta">
          <div>
            <dt>Type</dt>
            <dd>{TRAINING_TYPE_LABELS[item.file_type]}</dd>
          </div>
          <div>
            <dt>Size</dt>
            <dd className="mono">{formatTrainingFileSize(item.file_size)}</dd>
          </div>
          <div>
            <dt>Uploaded</dt>
            <dd>{formatUploadDate(item.created_at)}</dd>
          </div>
          <div>
            <dt>By</dt>
            <dd>{item.uploaded_by_username}</dd>
          </div>
        </dl>

        <div className="tr-card-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setPreviewing(item)}
          >
            {isMedia ? <Play size={13} fill="currentColor" /> : <Eye size={14} />}
            {isMedia ? "Play" : "Preview"}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={downloadingId === item.id}
            onClick={() => void handleDownload(item)}
          >
            <Download size={14} />
            {downloadingId === item.id ? "Preparing…" : "Download"}
          </button>

          {isAdmin && (
            <div className="tr-admin-actions">
              <button
                type="button"
                className="icon-btn"
                title="Rename or move folder"
                aria-label={`Rename ${item.title}`}
                onClick={() => setEditing(item)}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Replace file"
                aria-label={`Replace ${item.title}`}
                onClick={() => setReplacing(item)}
              >
                <RefreshCw size={13} />
              </button>
              <button
                type="button"
                className="icon-btn tr-icon-danger"
                title="Delete material"
                aria-label={`Delete ${item.title}`}
                onClick={() => setDeleting(item)}
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="tr-page">
      <div className="page-head">
        <div>
          <h1>Training Library</h1>
          <p>
            Onboarding videos, audio recordings, SOP PDFs, spreadsheets, and reference guides for
            the team.
          </p>
        </div>

        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={() => setUploadOpen(true)}>
            <Plus size={16} />
            Upload Training Material
          </button>
        )}
      </div>

      <div className="stat-row">
        <div className="stat-card">
          <div className="num">{stats.total}</div>
          <div className="lbl">Total Materials</div>
        </div>
        <div className="stat-card">
          <div className="num">{stats.mediaCount}</div>
          <div className="lbl">Videos &amp; Audio</div>
        </div>
        <div className="stat-card">
          <div className="num">{stats.docCount}</div>
          <div className="lbl">Docs, PDFs &amp; Sheets</div>
        </div>
        <div className="stat-card">
          <div className="num">{stats.folderCount}</div>
          <div className="lbl">Categories / Folders</div>
        </div>
      </div>

      <div className="tr-toolbar">
        <div className="tr-search-wrap">
          <Search size={15} className="tr-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="tr-search-input"
            placeholder="Search by title, file name, folder, or uploader…"
            aria-label="Search training materials"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="tr-toolbar-selects">
          <select
            className="tr-select"
            aria-label="Filter by folder"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="All">All folders ({materials.length})</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            className="tr-select"
            aria-label="Sort training materials"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="name">Name (A–Z)</option>
            <option value="size">Largest first</option>
          </select>

          <div className="tr-view-toggle" role="group" aria-label="Library layout">
            <button
              type="button"
              className={`tr-view-btn ${viewMode === "folders" ? "active" : ""}`}
              onClick={() => setViewMode("folders")}
              title="Organize by folders"
            >
              <Folder size={14} />
              <span>Folders</span>
            </button>
            <button
              type="button"
              className={`tr-view-btn ${viewMode === "grid" ? "active" : ""}`}
              onClick={() => setViewMode("grid")}
              title="Flat grid"
            >
              <LayoutGrid size={14} />
              <span>All Files</span>
            </button>
          </div>
        </div>
      </div>

      <div className="tr-filter-bar" role="group" aria-label="Filter by file type">
        {TYPE_FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`tr-filter-chip ${typeFilter === opt.value ? "active" : ""}`}
            onClick={() => setTypeFilter(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {materials.length === 0 ? (
        <div className="card empty-state">
          <div className="big">No training materials yet</div>
          <p>
            {isAdmin
              ? "Upload videos, audio lessons, PDFs, spreadsheets, or documents to build the team library."
              : "Administrators have not uploaded any training materials yet. Check back soon."}
          </p>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 14 }}
              onClick={() => setUploadOpen(true)}
            >
              <Plus size={15} />
              Upload First Material
            </button>
          )}
        </div>
      ) : filteredMaterials.length === 0 ? (
        <div className="card empty-state">
          <div className="big">No matching materials</div>
          <p>Try clearing your search or choosing another file type or folder.</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ marginTop: 12 }}
            onClick={() => {
              setSearch("");
              setTypeFilter("all");
              setCategoryFilter("All");
            }}
          >
            Reset Filters
          </button>
        </div>
      ) : viewMode === "folders" ? (
        <div className="tr-folders-stack">
          {groupedFolders.map(([folderName, folderItems]) => {
            const isCollapsed = Boolean(collapsedFolders[folderName]);
            return (
              <section key={folderName} className="tr-folder-section">
                <button
                  type="button"
                  className="tr-folder-head"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleFolder(folderName)}
                >
                  <span className="tr-folder-title">
                    {isCollapsed ? <Folder size={17} /> : <FolderOpen size={17} />}
                    <span>{folderName}</span>
                  </span>
                  <span className="tr-folder-count">
                    {folderItems.length} {folderItems.length === 1 ? "item" : "items"}
                  </span>
                </button>
                {!isCollapsed && (
                  <div className="tr-grid">{folderItems.map(renderMaterialCard)}</div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="tr-grid">{filteredMaterials.map(renderMaterialCard)}</div>
      )}

      {previewing && (
        <TrainingPreviewModal
          material={previewing}
          onClose={() => setPreviewing(null)}
          onDownload={handleDownload}
        />
      )}

      {uploadOpen && isAdmin && (
        <UploadTrainingModal
          me={me}
          existingCategories={categories}
          defaultCategory={categoryFilter !== "All" ? categoryFilter : undefined}
          onClose={() => setUploadOpen(false)}
          onUploaded={(created) => {
            setUploadOpen(false);
            showToast(`Uploaded "${created.title}"`);
          }}
        />
      )}

      {editing && isAdmin && (
        <EditTrainingModal
          material={editing}
          existingCategories={categories}
          onClose={() => setEditing(null)}
          onSaved={(nextTitle) => {
            setEditing(null);
            showToast(`Updated "${nextTitle}"`);
          }}
        />
      )}

      {replacing && isAdmin && (
        <ReplaceTrainingModal
          material={replacing}
          onClose={() => setReplacing(null)}
          onReplaced={(fileName) => {
            setReplacing(null);
            showToast(`Replaced with ${fileName}`);
          }}
        />
      )}

      {deleting && isAdmin && (
        <DeleteTrainingModal
          material={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={(title) => {
            setDeleting(null);
            if (previewing?.id === deleting.id) setPreviewing(null);
            showToast(`Deleted "${title}"`);
          }}
        />
      )}
    </div>
  );
}
