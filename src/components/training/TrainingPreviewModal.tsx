import { useEffect, useState } from "react";
import { Download, ExternalLink, FileSpreadsheet, FileText, X } from "lucide-react";
import { getTrainingFileUrl, type TrainingMaterial } from "@/lib/training";
import { formatTrainingFileSize, TRAINING_TYPE_LABELS } from "@/lib/training-rules";
import { TrainingMediaPlayer } from "@/components/training/TrainingMediaPlayer";

interface ParsedSheet {
  name: string;
  rows: string[][];
  truncatedRows: boolean;
}

const MAX_PREVIEW_ROWS = 400;
const MAX_PREVIEW_COLS = 40;

interface XlsxWorkbook {
  SheetNames: string[];
  Sheets: Record<string, unknown>;
}

interface XlsxGlobal {
  read: (data: ArrayBuffer, opts: { type: "array" }) => XlsxWorkbook;
  utils: {
    sheet_to_json: (
      sheet: unknown,
      opts: { header: 1; defval: string; blankrows: boolean },
    ) => unknown[][];
  };
}

function parseCsvFallback(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else if (ch !== "\r") {
      currentCell += ch;
    }
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }
  return rows;
}

function parseSpreadsheetBuffer(buffer: ArrayBuffer, ext: string): ParsedSheet[] {
  const xlsx = (window as unknown as { XLSX?: XlsxGlobal }).XLSX;
  if (xlsx) {
    const workbook = xlsx.read(buffer, { type: "array" });
    return workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      const rawRows = xlsx.utils.sheet_to_json(sheet, {
        header: 1,
        defval: "",
        blankrows: false,
      });
      const truncatedRows = rawRows.length > MAX_PREVIEW_ROWS;
      const rows = rawRows
        .slice(0, MAX_PREVIEW_ROWS)
        .map((row) => row.slice(0, MAX_PREVIEW_COLS).map((cell) => String(cell ?? "")));
      return { name, rows, truncatedRows };
    });
  }

  if (ext === "csv") {
    const text = new TextDecoder().decode(buffer);
    const parsed = parseCsvFallback(text);
    const truncatedRows = parsed.length > MAX_PREVIEW_ROWS;
    return [
      {
        name: "Sheet1",
        rows: parsed.slice(0, MAX_PREVIEW_ROWS).map((r) => r.slice(0, MAX_PREVIEW_COLS)),
        truncatedRows,
      },
    ];
  }

  throw new Error(
    "Spreadsheet preview engine is still loading. Download the file to view it in Excel.",
  );
}

export function TrainingPreviewModal({
  material,
  onClose,
  onDownload,
}: {
  material: TrainingMaterial;
  onClose: () => void;
  onDownload: (material: TrainingMaterial) => Promise<void> | void;
}) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  const isText = material.file_type === "document" && material.file_ext === "txt";
  const isOfficeDoc = material.file_type === "document" && material.file_ext !== "txt";

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSignedUrl(null);
    setTextPreview(null);
    setSheets([]);
    setActiveSheetIdx(0);

    async function loadPreview() {
      if (isOfficeDoc) {
        setLoading(false);
        return;
      }
      try {
        const url = await getTrainingFileUrl(material, { download: false });
        if (cancelled) return;
        setSignedUrl(url);

        if (isText) {
          const res = await fetch(url);
          if (!res.ok) throw new Error("Could not load text document.");
          const content = await res.text();
          if (cancelled) return;
          setTextPreview(
            content.length > 200_000
              ? `${content.slice(0, 200_000)}\n\n… (Preview truncated. Download the file to read the full document.)`
              : content,
          );
        } else if (material.file_type === "excel") {
          const res = await fetch(url);
          if (!res.ok) throw new Error("Could not load spreadsheet.");
          const buf = await res.arrayBuffer();
          if (cancelled) return;
          const parsed = parseSpreadsheetBuffer(buf, material.file_ext);
          setSheets(parsed);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load file preview.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPreview();
    return () => {
      cancelled = true;
    };
  }, [material, isOfficeDoc, isText]);

  const activeSheet = sheets[activeSheetIdx];
  const uploadDateLabel = new Date(material.created_at).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <div
      className="modal-backdrop tr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tr-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="tr-preview-modal">
        <div className="tr-preview-head">
          <div className="tr-preview-head-info">
            <div className="tr-preview-badges">
              <span className={`tr-type-badge tr-type-${material.file_type}`}>
                {material.file_ext.toUpperCase()}
              </span>
              <span className="tr-folder-chip">{material.category}</span>
              <span className="tr-meta-inline">{formatTrainingFileSize(material.file_size)}</span>
              <span className="tr-meta-inline">Uploaded {uploadDateLabel}</span>
              <span className="tr-meta-inline">By {material.uploaded_by_username}</span>
            </div>
            <h2 id="tr-preview-title">{material.title}</h2>
            <div className="tr-preview-filename">{material.file_name}</div>
          </div>

          <div className="tr-preview-head-actions">
            {signedUrl && material.file_type === "pdf" && (
              <a
                href={signedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm"
              >
                <ExternalLink size={14} />
                Open in tab
              </a>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void onDownload(material)}
            >
              <Download size={14} />
              Download
            </button>
            <button
              type="button"
              className="icon-btn tr-close-btn"
              onClick={onClose}
              aria-label="Close preview"
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {material.description && <div className="tr-preview-desc">{material.description}</div>}

        <div className="tr-preview-body">
          {loading ? (
            <div className="tr-preview-loading">Loading preview…</div>
          ) : error ? (
            <div className="tr-preview-fallback">
              <FileText size={34} />
              <h3>Preview unavailable</h3>
              <p>{error}</p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void onDownload(material)}
              >
                <Download size={14} />
                Download {material.file_ext.toUpperCase()}
              </button>
            </div>
          ) : material.file_type === "video" && signedUrl ? (
            <TrainingMediaPlayer
              kind="video"
              src={signedUrl}
              title={material.title}
              fileName={material.file_name}
              fileExt={material.file_ext}
              fileSize={material.file_size}
              onDownload={() => void onDownload(material)}
            />
          ) : material.file_type === "audio" && signedUrl ? (
            <TrainingMediaPlayer
              kind="audio"
              src={signedUrl}
              title={material.title}
              fileName={material.file_name}
              fileExt={material.file_ext}
              fileSize={material.file_size}
              onDownload={() => void onDownload(material)}
            />
          ) : material.file_type === "pdf" && signedUrl ? (
            <div className="tr-pdf-wrap">
              <iframe src={signedUrl} title={material.title} className="tr-pdf-frame" />
            </div>
          ) : material.file_type === "excel" ? (
            <div className="tr-sheet-wrap">
              {sheets.length > 1 && (
                <div className="tr-sheet-tabs" role="tablist" aria-label="Workbook sheets">
                  {sheets.map((sheet, idx) => (
                    <button
                      key={sheet.name}
                      type="button"
                      role="tab"
                      aria-selected={idx === activeSheetIdx}
                      className={`tr-sheet-tab ${idx === activeSheetIdx ? "active" : ""}`}
                      onClick={() => setActiveSheetIdx(idx)}
                    >
                      <FileSpreadsheet size={13} />
                      {sheet.name}
                    </button>
                  ))}
                </div>
              )}
              {activeSheet && activeSheet.rows.length > 0 ? (
                <>
                  {activeSheet.truncatedRows && (
                    <div className="tr-sheet-notice">
                      Showing the first {MAX_PREVIEW_ROWS} rows. Download the file to inspect the
                      full spreadsheet.
                    </div>
                  )}
                  <div className="tr-sheet-table-scroll">
                    <table className="tr-sheet-table">
                      <thead>
                        <tr>
                          <th className="tr-sheet-rownum">#</th>
                          {activeSheet.rows[0]!.map((cell, colIdx) => (
                            <th key={colIdx}>{cell || `Col ${colIdx + 1}`}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {activeSheet.rows.slice(1).map((row, rowIdx) => (
                          <tr key={rowIdx}>
                            <td className="tr-sheet-rownum">{rowIdx + 2}</td>
                            {activeSheet.rows[0]!.map((_, colIdx) => (
                              <td key={colIdx}>{row[colIdx] ?? ""}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="tr-preview-fallback">
                  <FileSpreadsheet size={32} />
                  <h3>Empty spreadsheet</h3>
                  <p>No tabular cells were found in this worksheet.</p>
                </div>
              )}
            </div>
          ) : isText && textPreview !== null ? (
            <pre className="tr-text-preview">{textPreview || "(Empty text file)"}</pre>
          ) : (
            <div className="tr-preview-fallback">
              <FileText size={36} />
              <h3>{TRAINING_TYPE_LABELS[material.file_type]}</h3>
              <p>
                <strong>.{material.file_ext.toUpperCase()}</strong> files open natively in their
                desktop application. Download this training file to view or present it.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void onDownload(material)}
              >
                <Download size={15} />
                Download {material.file_name}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
