import { useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { FolderPlus, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import type { Me } from "@/lib/types";
import {
  createTrainingMaterial,
  deleteTrainingMaterial,
  renameTrainingMaterial,
  replaceTrainingMaterial,
  type TrainingMaterial,
} from "@/lib/training";
import {
  DEFAULT_TRAINING_CATEGORIES,
  formatTrainingFileSize,
  sanitizeTrainingCategory,
  stripFileExtension,
  TRAINING_FILE_ACCEPT,
  TRAINING_MAX_FILE_BYTES,
  TRAINING_SUPPORTED_FORMAT_GROUPS,
  validateTrainingFile,
} from "@/lib/training-rules";

const NEW_CATEGORY_SENTINEL = "__new__";

function mergeCategoryOptions(existingCategories: string[], current?: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  const add = (value: string) => {
    const clean = sanitizeTrainingCategory(value);
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      list.push(clean);
    }
  };
  if (current) add(current);
  existingCategories.forEach(add);
  DEFAULT_TRAINING_CATEGORIES.forEach(add);
  return list;
}

export function UploadTrainingModal({
  me,
  existingCategories,
  defaultCategory,
  onClose,
  onUploaded,
}: {
  me: Me;
  existingCategories: string[];
  defaultCategory?: string | undefined;
  onClose: () => void;
  onUploaded: (material: TrainingMaterial) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const categoryOptions = useMemo(
    () => mergeCategoryOptions(existingCategories, defaultCategory),
    [existingCategories, defaultCategory],
  );

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [selectedCategory, setSelectedCategory] = useState(
    defaultCategory && defaultCategory !== "All"
      ? defaultCategory
      : categoryOptions[0] || "General",
  );
  const [customCategory, setCustomCategory] = useState("");
  const [description, setDescription] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{
    loaded: number;
    total: number;
    percent: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handlePickFile = (picked: File | null) => {
    setError(null);
    if (!picked) return;
    const invalid = validateTrainingFile(picked);
    if (invalid) {
      setError(invalid);
      setFile(null);
      return;
    }
    setFile(picked);
    setTitle((prev) => prev.trim() || stripFileExtension(picked.name));
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (busy) return;
    const dropped = e.dataTransfer.files?.[0] ?? null;
    handlePickFile(dropped);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError("Please select a training file to upload.");
      return;
    }
    const invalid = validateTrainingFile(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    const resolvedCategory =
      selectedCategory === NEW_CATEGORY_SENTINEL ? customCategory.trim() : selectedCategory;
    if (selectedCategory === NEW_CATEGORY_SENTINEL && !resolvedCategory) {
      setError("Enter a name for the new folder/category.");
      return;
    }

    setBusy(true);
    setProgress({ loaded: 0, total: file.size, percent: 0 });
    try {
      const created = await createTrainingMaterial(
        {
          file,
          title: title.trim() || stripFileExtension(file.name),
          category: resolvedCategory || "General",
          description,
          uploadedBy: me.id,
          uploadedByUsername: me.name || me.username,
        },
        (loaded, total, percent) => setProgress({ loaded, total, percent }),
      );
      onUploaded(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload training material.");
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop tr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tr-upload-title"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal tr-form-modal">
        <h2 id="tr-upload-title">Upload training material</h2>
        {error && <div className="error-box">{error}</div>}

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div
            className={`tr-dropzone ${dragActive ? "is-drag" : ""} ${file ? "has-file" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDrop}
            onClick={() => {
              if (!busy) fileInputRef.current?.click();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (!busy && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={TRAINING_FILE_ACCEPT}
              className="sr-only"
              disabled={busy}
              onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
            />
            <UploadCloud size={28} className="tr-dropzone-icon" />
            {file ? (
              <div className="tr-dropzone-selected">
                <strong>{file.name}</strong>
                <span>{formatTrainingFileSize(file.size)} · Click or drop to change file</span>
              </div>
            ) : (
              <div className="tr-dropzone-copy">
                <strong>Drag &amp; drop a file here, or click to browse</strong>
                <span>Max size {formatTrainingFileSize(TRAINING_MAX_FILE_BYTES)}</span>
              </div>
            )}
          </div>

          <div className="tr-format-hints">
            {TRAINING_SUPPORTED_FORMAT_GROUPS.map((group) => (
              <span key={group.type} className="tr-format-hint">
                <strong>{group.label}:</strong> {group.extensions.join(", ")}
              </span>
            ))}
          </div>

          <div className="field">
            <label htmlFor="tr-upload-name">Title</label>
            <input
              id="tr-upload-name"
              type="text"
              required
              disabled={busy}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Onboarding Matching Rules Walkthrough"
            />
          </div>

          <div className="field">
            <label htmlFor="tr-upload-category">Folder / Category</label>
            <select
              id="tr-upload-category"
              disabled={busy}
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
            >
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
              <option value={NEW_CATEGORY_SENTINEL}>+ Create new folder…</option>
            </select>
          </div>

          {selectedCategory === NEW_CATEGORY_SENTINEL && (
            <div className="field">
              <label htmlFor="tr-upload-new-category">
                <FolderPlus size={13} style={{ display: "inline", verticalAlign: "-2px" }} /> New
                folder name
              </label>
              <input
                id="tr-upload-new-category"
                type="text"
                required
                disabled={busy}
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="e.g. Compliance 2026"
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="tr-upload-desc">Description (optional)</label>
            <textarea
              id="tr-upload-desc"
              disabled={busy}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief notes about what team members will learn from this material"
            />
          </div>

          {progress && (
            <div className="tr-upload-progress" aria-live="polite">
              <div className="tr-upload-progress-head">
                <span>Uploading… {progress.percent}%</span>
                <span>
                  {formatTrainingFileSize(progress.loaded)} /{" "}
                  {formatTrainingFileSize(progress.total)}
                </span>
              </div>
              <div className="tr-progress-track">
                <div className="tr-progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !file}>
              {busy ? "Uploading…" : "Upload Material"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EditTrainingModal({
  material,
  existingCategories,
  onClose,
  onSaved,
}: {
  material: TrainingMaterial;
  existingCategories: string[];
  onClose: () => void;
  onSaved: (nextTitle: string) => void;
}) {
  const categoryOptions = useMemo(
    () => mergeCategoryOptions(existingCategories, material.category),
    [existingCategories, material.category],
  );

  const [title, setTitle] = useState(material.title);
  const [selectedCategory, setSelectedCategory] = useState(material.category);
  const [customCategory, setCustomCategory] = useState("");
  const [description, setDescription] = useState(material.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Title cannot be empty.");
      return;
    }
    const resolvedCategory =
      selectedCategory === NEW_CATEGORY_SENTINEL ? customCategory.trim() : selectedCategory;
    if (selectedCategory === NEW_CATEGORY_SENTINEL && !resolvedCategory) {
      setError("Enter a name for the new folder/category.");
      return;
    }

    setBusy(true);
    try {
      await renameTrainingMaterial(material, {
        title: cleanTitle,
        category: resolvedCategory || "General",
        description,
      });
      onSaved(cleanTitle);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update training material.");
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop tr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tr-edit-title"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal tr-form-modal">
        <h2 id="tr-edit-title">Rename &amp; organize material</h2>
        {error && <div className="error-box">{error}</div>}

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="field">
            <label htmlFor="tr-edit-name">
              Title (preserves .{material.file_ext.toUpperCase()})
            </label>
            <input
              id="tr-edit-name"
              type="text"
              required
              disabled={busy}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="tr-edit-category">Folder / Category</label>
            <select
              id="tr-edit-category"
              disabled={busy}
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
            >
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
              <option value={NEW_CATEGORY_SENTINEL}>+ Create new folder…</option>
            </select>
          </div>

          {selectedCategory === NEW_CATEGORY_SENTINEL && (
            <div className="field">
              <label htmlFor="tr-edit-new-category">New folder name</label>
              <input
                id="tr-edit-new-category"
                type="text"
                required
                disabled={busy}
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="Enter folder name"
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="tr-edit-desc">Description</label>
            <textarea
              id="tr-edit-desc"
              disabled={busy}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional summary for the team"
            />
          </div>

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ReplaceTrainingModal({
  material,
  onClose,
  onReplaced,
}: {
  material: TrainingMaterial;
  onClose: () => void;
  onReplaced: (fileName: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{
    loaded: number;
    total: number;
    percent: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handlePickFile = (picked: File | null) => {
    setError(null);
    if (!picked) return;
    const invalid = validateTrainingFile(picked);
    if (invalid) {
      setError(invalid);
      setFile(null);
      return;
    }
    setFile(picked);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError("Select a replacement file.");
      return;
    }
    setBusy(true);
    setProgress({ loaded: 0, total: file.size, percent: 0 });
    try {
      await replaceTrainingMaterial(material, file, (loaded, total, percent) =>
        setProgress({ loaded, total, percent }),
      );
      onReplaced(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not replace this file.");
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop tr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tr-replace-title"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal tr-form-modal">
        <h2 id="tr-replace-title">Replace training file</h2>
        <p className="tr-modal-note">
          Replacing <strong>{material.title}</strong> ({material.file_name},{" "}
          {formatTrainingFileSize(material.file_size)}). Its title and folder will stay intact.
        </p>

        {error && <div className="error-box">{error}</div>}

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div
            className={`tr-dropzone ${file ? "has-file" : ""}`}
            onClick={() => {
              if (!busy) fileInputRef.current?.click();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (!busy && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={TRAINING_FILE_ACCEPT}
              className="sr-only"
              disabled={busy}
              onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
            />
            <RefreshCw size={24} className="tr-dropzone-icon" />
            {file ? (
              <div className="tr-dropzone-selected">
                <strong>{file.name}</strong>
                <span>{formatTrainingFileSize(file.size)} · Ready to replace</span>
              </div>
            ) : (
              <div className="tr-dropzone-copy">
                <strong>Click to choose a new file</strong>
                <span>Supports video, audio, PDF, Excel, CSV, and documents</span>
              </div>
            )}
          </div>

          {progress && (
            <div className="tr-upload-progress" aria-live="polite">
              <div className="tr-upload-progress-head">
                <span>Uploading replacement… {progress.percent}%</span>
                <span>
                  {formatTrainingFileSize(progress.loaded)} /{" "}
                  {formatTrainingFileSize(progress.total)}
                </span>
              </div>
              <div className="tr-progress-track">
                <div className="tr-progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !file}>
              {busy ? "Replacing…" : "Replace File"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function DeleteTrainingModal({
  material,
  onClose,
  onDeleted,
}: {
  material: TrainingMaterial;
  onClose: () => void;
  onDeleted: (title: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setError(null);
    setBusy(true);
    try {
      await deleteTrainingMaterial(material);
      onDeleted(material.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this training material.");
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop tr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tr-delete-title"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal tr-form-modal">
        <h2 id="tr-delete-title">Delete training material</h2>
        {error && <div className="error-box">{error}</div>}
        <p className="tr-modal-note">
          Are you sure you want to permanently remove <strong>{material.title}</strong> (
          <span className="mono">{material.file_name}</span>)? Team members will no longer be able
          to access or download it.
        </p>

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            <Trash2 size={14} />
            {busy ? "Deleting…" : "Delete Permanently"}
          </button>
        </div>
      </div>
    </div>
  );
}
