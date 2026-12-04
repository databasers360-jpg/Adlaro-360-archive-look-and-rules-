import { useCallback, useRef, useState } from "react";
import { runProductMatch } from "@/lib/match.functions";
import {
  applyStatusStylesToWorksheet,
  buildMatchedCsv,
  buildMatchedSheetMatrix,
  buildSummarySheetMatrix,
  parseCsvToMatrix,
  parseLandscapeProductSheet,
  type ComparisonPair,
  type ExportResultEntry,
  type ExportSummaryInfo,
  type ParsedLandscapeSheet,
} from "@/lib/match/excel-landscape";
import { formatMatchPresentation } from "@/lib/match/feedback";
import { resolveWebsiteLabel } from "@/lib/match/website";
import { verdictClass, verdictDisplayLabel } from "@/lib/verdict";
import type { MatchResult, Project, ProductAttributes, Verdict } from "@/lib/types";

async function matchProducts(
  projectId: string,
  url1: string,
  url2: string,
  title1?: string,
  title2?: string,
): Promise<MatchResult> {
  try {
    const result = await runProductMatch({
      data: {
        projectId,
        url1,
        url2,
        ...(title1 ? { title1 } : {}),
        ...(title2 ? { title2 } : {}),
      },
    });
    const verdict = (["Correct", "Wrong", "Not Verified"] as const).includes(result.verdict)
      ? result.verdict
      : "Not Verified";
    return {
      verdict,
      reason: result.reason || "",
      attributes: result.attributes || null,
      matchMethod: result.matchMethod,
      feedback: result.feedback,
    };
  } catch (e) {
    return {
      verdict: "Not Verified",
      reason:
        "Could not reach the matching service: " +
        (e instanceof Error ? e.message : "network error"),
      attributes: null,
    };
  }
}

function AttributesTable({ attributes }: { attributes: MatchResult["attributes"] }) {
  if (!attributes || !attributes.url1 || !attributes.url2) return null;
  const fields: [keyof ProductAttributes, string][] = [
    ["type", "Type"],
    ["name", "Name"],
    ["brand", "Brand"],
    ["model", "Mfr Model"],
    ["upc", "UPC/GTIN"],
    ["retailerSku", "Retailer SKU"],
    ["capacity", "Capacity"],
    ["color", "Color"],
    ["material", "Material"],
    ["wheels", "Wheels"],
    ["pack", "Pack"],
    ["size", "Size"],
    ["gender", "Gender/Age"],
    ["key_specs", "Key specs"],
  ];
  return (
    <table style={{ marginTop: "14px" }}>
      <thead>
        <tr>
          <th></th>
          <th>URL 1</th>
          <th>URL 2</th>
        </tr>
      </thead>
      <tbody>
        {fields.map(([key, label]) => {
          const v1 = String(attributes.url1[key] ?? "—");
          const v2 = String(attributes.url2[key] ?? "—");
          const differs = v1.toLowerCase() !== v2.toLowerCase() && v1 !== "—" && v2 !== "—";
          const style = differs ? { color: "var(--bad)" } : {};
          return (
            <tr key={key}>
              <td className="muted">{label}</td>
              <td className="mono" style={style}>
                {v1}
              </td>
              <td className="mono" style={style}>
                {v2}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function VerdictBox({ result, loading }: { result: MatchResult | null; loading: boolean }) {
  if (loading) {
    return (
      <div className="verdict-box show">
        <div style={{ color: "var(--text-dim)", fontSize: "13.5px" }}>
          Researching both listings and checking against this project's matching instructions…
        </div>
      </div>
    );
  }
  if (!result) return null;
  const icon =
    result.verdict === "Correct" ? "\u2713" : result.verdict === "Wrong" ? "\u2715" : "?";
  return (
    <div className={`verdict-box show ${verdictClass(result.verdict)}`}>
      <div className="verdict-label">
        {icon} {verdictDisplayLabel(result)}
      </div>
      {result.verdict !== "Wrong" && result.reason && (
        <div className="verdict-reason">{result.reason}</div>
      )}
      <AttributesTable attributes={result.attributes} />
      <div className="verdict-meta">Compared just now</div>
    </div>
  );
}

export function SingleMatch({
  project,
  showToast,
}: {
  project: Project;
  showToast: (m: string) => void;
}) {
  const [url1, setUrl1] = useState("");
  const [url2, setUrl2] = useState("");
  const [result, setResult] = useState<MatchResult | null>(null);
  const [loading, setLoading] = useState(false);

  const handleCompare = async () => {
    if (!url1.trim() || !url2.trim()) {
      showToast("Enter both URLs.");
      return;
    }
    setLoading(true);
    setResult(null);
    setResult(await matchProducts(project.id, url1.trim(), url2.trim()));
    setLoading(false);
  };

  return (
    <div className="card">
      <div className="url-row">
        <div className="field" style={{ marginBottom: 0 }}>
          <label>URL 1 (reference)</label>
          <input
            type="text"
            value={url1}
            onChange={(e) => setUrl1(e.target.value)}
            placeholder="https://…"
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>URL 2 (comparison)</label>
          <input
            type="text"
            value={url2}
            onChange={(e) => setUrl2(e.target.value)}
            placeholder="https://…"
          />
        </div>
        <button className="btn btn-primary" onClick={handleCompare} disabled={loading}>
          {loading ? (
            <>
              <span className="spin"></span> Comparing…
            </>
          ) : (
            "Compare"
          )}
        </button>
      </div>
      <VerdictBox result={result} loading={loading} />
    </div>
  );
}

interface BulkRowResult {
  verdict: Verdict;
  verdictDisplay: "Correct Match" | "Wrong Match" | "Unverified";
  method: "url" | "title";
  methodLabel: "URL-based comparison" | "Title-based fallback";
  matchingReason: string;
  shortWrongReason: string;
  shortReason: string;
  feedback: string;
}

type ResultStatusFilter = "all" | "Correct" | "Wrong" | "Not Verified";

interface BulkState {
  rows: ComparisonPair[];
  parsedSheet: ParsedLandscapeSheet;
  index: number;
  paused: boolean;
  cancelled: boolean;
  running: boolean;
  projectId: string;
  counts: Record<string, number>;
  fileBaseName: string;
  resultData: (string | null)[];
  detailedResults: (BulkRowResult | null)[];
  headers: string[];
}

type SheetLib = {
  read: (
    d: ArrayBuffer | string,
    o: { type: string },
  ) => { SheetNames: string[]; Sheets: Record<string, unknown> };
  utils: {
    sheet_to_json: (s: unknown, o: { header: number }) => unknown[][];
    aoa_to_sheet?: (data: unknown[][]) => Record<string, unknown>;
    book_new?: () => { SheetNames: string[]; Sheets: Record<string, unknown> };
    book_append_sheet?: (wb: unknown, ws: Record<string, unknown>, name: string) => void;
  };
  write?: (wb: unknown, opts: { bookType: string; type: string }) => ArrayBuffer | Uint8Array;
};

async function getSheetLib(): Promise<SheetLib | null> {
  const existing = (window as unknown as { XLSX?: SheetLib }).XLSX;
  if (existing) return existing;
  try {
    const mod = await import("xlsx-js-style");
    return ((mod as { default?: unknown }).default ?? mod) as SheetLib;
  } catch {
    return null;
  }
}

/* Dynamically detects Competitor Sheets (Excel or CSV) using Project Website, Landscape Seed-to-Cluster sections, or CD URL / Cluster URL columns. */
async function parseSheetHeaderAndRows(
  data: ArrayBuffer,
  fileName: string,
  projectWebsite: string,
): Promise<ParsedLandscapeSheet | null> {
  const isCsv = /\.(csv|tsv)$/i.test(fileName);
  if (isCsv) {
    const text = new TextDecoder("utf-8").decode(new Uint8Array(data));
    const csvRows = parseCsvToMatrix(text);
    if (csvRows.length > 0) {
      const parsedCsv = parseLandscapeProductSheet(csvRows, projectWebsite);
      if (parsedCsv) {
        return {
          ...parsedCsv,
          sheetName: fileName.replace(/\.[^.]+$/, "").slice(0, 31) || "Results",
        };
      }
    }
  }

  const XLSX = await getSheetLib();
  if (!XLSX) return null;
  const wb = XLSX.read(data, { type: "array" });
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const json = XLSX.utils.sheet_to_json(sheet, { header: 1 });
    const parsed = parseLandscapeProductSheet(json, projectWebsite);
    if (parsed) return { ...parsed, sheetName };
  }
  return null;
}

function isSafeHttpHref(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export function BulkMatch({ project }: { project: Project }) {
  const [fileInfo, setFileInfo] = useState<{ name: string; rows: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [bulkState, setBulkState] = useState<BulkState | null>(null);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState("0 / 0 rows");
  const [progressStatus, setProgressStatus] = useState("Idle");
  const [showDownload, setShowDownload] = useState(false);
  const [showStart, setShowStart] = useState(true);
  const [showPause, setShowPause] = useState(false);
  const [showResume, setShowResume] = useState(false);
  const [showCancelBtn, setShowCancelBtn] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ResultStatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const dragRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bulkStateRef = useRef<BulkState | null>(null);

  bulkStateRef.current = bulkState;

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const parsed = await parseSheetHeaderAndRows(
          e.target?.result as ArrayBuffer,
          file.name,
          project.website,
        );
        if (!parsed || parsed.rows.length === 0) {
          setFileError(
            project.website
              ? `Could not detect Seed products matching "${project.website}" paired with Competitor products (or "Reference/CD URL" and "Matched/Cluster URL" columns). Check the file and try again.`
              : 'Could not detect Seed and Competitor product columns (or "CD URL" and "Cluster URL" columns). Check the file and try again.',
          );
          setFileInfo(null);
          setShowControls(false);
          return;
        }
        setBulkState({
          rows: parsed.rows,
          parsedSheet: parsed,
          index: 0,
          paused: false,
          cancelled: false,
          running: false,
          projectId: project.id,
          counts: { Correct: 0, Wrong: 0, "Not Verified": 0 },
          fileBaseName: file.name.replace(/\.[^.]+$/, ""),
          resultData: new Array(parsed.rows.length).fill(null),
          detailedResults: new Array(parsed.rows.length).fill(null),
          headers: parsed.headers,
        });
        setFileInfo({ name: file.name, rows: parsed.rows.length });
        setFileError(null);
        setShowControls(true);
        setShowStart(true);
        setShowPause(false);
        setShowResume(false);
        setShowCancelBtn(false);
        setShowDownload(false);
        setStatusFilter("all");
        setSearchQuery("");
        setProgress(0);
        setProgressText("0 / " + parsed.rows.length + " rows");
        setProgressStatus("Idle");
      } catch (err) {
        setFileError(
          "Could not read this file: " + (err instanceof Error ? err.message : "unknown error"),
        );
        setFileInfo(null);
        setShowControls(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const runBulk = useCallback(async () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.running = true;
    s.paused = false;
    setShowStart(false);
    setShowPause(true);
    setShowResume(false);
    setShowCancelBtn(true);
    setProgressStatus("Running");

    while (s.index < s.rows.length && !s.paused && !s.cancelled) {
      const row = s.rows[s.index];
      if (!row) break;
      setProgressStatus("Comparing row " + (s.index + 1) + "…");
      const hasBothUrls = Boolean(row.cdUrl && row.clusterUrl);
      const hasSide1 = Boolean(row.cdUrl || row.cdTitle);
      const hasSide2 = Boolean(row.clusterUrl || row.clusterTitle);
      const result: MatchResult =
        !hasSide1 || !hasSide2
          ? {
              verdict: "Not Verified",
              reason: "Missing product URL and Product Title in one of the columns.",
              attributes: null,
            }
          : await matchProducts(
              s.projectId,
              row.cdUrl,
              row.clusterUrl,
              row.cdTitle,
              row.clusterTitle,
            );
      const presentation = formatMatchPresentation(result, {
        hasBothUrls,
        existingFeedback: row.existingFeedback,
      });
      s.resultData[s.index] = verdictDisplayLabel(result);
      s.detailedResults[s.index] = {
        verdict: presentation.verdict,
        verdictDisplay: presentation.verdictDisplay,
        method: presentation.method,
        methodLabel: presentation.methodLabel,
        matchingReason: presentation.matchingReason,
        shortWrongReason: presentation.shortWrongReason,
        shortReason: presentation.shortReason,
        feedback: presentation.feedback,
      };
      s.counts[result.verdict] = (s.counts[result.verdict] || 0) + 1;
      s.index++;
      setProgress(s.rows.length ? Math.round((s.index / s.rows.length) * 100) : 0);
      setProgressText(`${s.index} / ${s.rows.length} rows`);
      setBulkState({ ...s });
    }
    s.running = false;

    if (s.index >= s.rows.length) {
      setShowPause(false);
      setShowCancelBtn(false);
      setShowDownload(true);
      setProgressStatus("Done");
    } else if (s.index > 0) {
      setShowDownload(true);
    }
  }, []);

  const handlePause = () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.paused = true;
    setShowPause(false);
    setShowResume(true);
    if (s.index > 0) setShowDownload(true);
    setProgressStatus("Paused");
  };

  const handleResume = () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.paused = false;
    setShowPause(true);
    setShowResume(false);
    void runBulk();
  };

  const handleCancel = () => {
    const s = bulkStateRef.current;
    if (!s) return;
    s.cancelled = true;
    if (s.index > 0) setShowDownload(true);
    setProgressStatus("Cancelled");
  };

  const handleDownload = async () => {
    const s = bulkStateRef.current;
    if (!s) return;
    const entries: ExportResultEntry[] = s.rows.map((row, idx) => {
      const detail = s.detailedResults[idx];
      const seedWebsite = row.seedWebsite || resolveWebsiteLabel("", row.cdUrl, project.website);
      const competitorWebsite = row.competitorWebsite || resolveWebsiteLabel("", row.clusterUrl);
      if (detail) {
        return {
          accountId: row.accountId || "",
          seedWebsite: seedWebsite || "",
          seedTitle: row.cdTitle || "",
          seedUrl: row.cdUrl || "",
          competitorWebsite: competitorWebsite || "",
          competitorTitle: row.clusterTitle || "",
          competitorUrl: row.clusterUrl || "",
          verdict: detail.verdict,
          resultLabel: detail.verdictDisplay,
          shortReason: detail.shortReason,
          methodLabel: detail.methodLabel,
          matchingReason: detail.matchingReason,
          feedback: detail.feedback,
        };
      }
      return {
        accountId: row.accountId || "",
        seedWebsite: seedWebsite || "",
        seedTitle: row.cdTitle || "",
        seedUrl: row.cdUrl || "",
        competitorWebsite: competitorWebsite || "",
        competitorTitle: row.clusterTitle || "",
        competitorUrl: row.clusterUrl || "",
        verdict: "Pending",
        resultLabel: "Pending",
        shortReason: "",
        methodLabel: "—",
        matchingReason: "Not processed yet.",
        feedback: row.existingFeedback
          ? `Pending processing. | Sheet note: ${row.existingFeedback}`
          : "Pending processing.",
      };
    });

    const processed = s.detailedResults.filter(Boolean).length;
    const cCount = s.counts["Correct"] || 0;
    const wCount = s.counts["Wrong"] || 0;
    const uCount = s.counts["Not Verified"] || 0;
    const cPct = pct(cCount, processed);
    const wPct = pct(wCount, processed);
    const uPct = pct(uCount, processed);

    const summaryInfo: ExportSummaryInfo = {
      projectName: project.name,
      projectWebsite: project.website,
      totalProcessed: processed,
      correctMatches: cCount,
      wrongMatches: wCount,
      unverifiedProducts: uCount,
      correctPct: cPct,
      wrongPct: wPct,
      unverifiedPct: uPct,
      qualityPct: cPct,
    };

    const XLSX = await getSheetLib();
    let blob: Blob;
    let fileName: string;

    if (
      XLSX?.utils?.aoa_to_sheet &&
      XLSX?.utils?.book_new &&
      XLSX?.utils?.book_append_sheet &&
      XLSX?.write
    ) {
      const matrix = buildMatchedSheetMatrix(s.parsedSheet, entries);
      const ws = XLSX.utils.aoa_to_sheet(matrix);
      applyStatusStylesToWorksheet(ws, matrix, s.parsedSheet.headerRowIndex);
      const wb = XLSX.utils.book_new();
      const resultsSheetName = (s.parsedSheet.sheetName || "Results").slice(0, 31);
      XLSX.utils.book_append_sheet(wb, ws, resultsSheetName);

      const summaryMatrix = buildSummarySheetMatrix(summaryInfo);
      const summaryWs = XLSX.utils.aoa_to_sheet(summaryMatrix);
      XLSX.utils.book_append_sheet(
        wb,
        summaryWs,
        resultsSheetName.toLowerCase() === "summary" ? "Matching Summary" : "Summary",
      );

      const buffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      blob = new Blob([buffer as BlobPart], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      fileName = s.fileBaseName + " - matched.xlsx";
    } else {
      const csv = buildMatchedCsv(s.parsedSheet, entries, summaryInfo);
      blob = new Blob([csv], { type: "text/csv" });
      fileName = s.fileBaseName + " - matched.csv";
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const counts = bulkState?.counts || { Correct: 0, Wrong: 0, "Not Verified": 0 };
  const processedCount = bulkState ? bulkState.detailedResults.filter(Boolean).length : 0;
  const correctCount = counts["Correct"] || 0;
  const wrongCount = counts["Wrong"] || 0;
  const notVerifiedCount = counts["Not Verified"] || 0;
  const correctPct = pct(correctCount, processedCount);
  const wrongPct = pct(wrongCount, processedCount);
  const unverifiedPct = pct(notVerifiedCount, processedCount);
  const qualityPct = correctPct;

  const processedRows = bulkState
    ? bulkState.rows
        .map((pair, idx) => ({ pair, idx, entry: bulkState.detailedResults[idx] }))
        .filter((item): item is { pair: ComparisonPair; idx: number; entry: BulkRowResult } =>
          Boolean(item.entry),
        )
    : [];

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredRows = processedRows.filter(({ pair, entry }) => {
    if (statusFilter !== "all" && entry.verdict !== statusFilter) return false;
    if (!normalizedQuery) return true;
    const seedWeb = pair.seedWebsite || resolveWebsiteLabel("", pair.cdUrl, project.website) || "";
    const compWeb = pair.competitorWebsite || resolveWebsiteLabel("", pair.clusterUrl) || "";
    const haystack = [
      pair.accountId,
      seedWeb,
      pair.cdTitle,
      pair.cdUrl,
      compWeb,
      pair.clusterTitle,
      pair.clusterUrl,
      entry.shortReason,
      entry.methodLabel,
      entry.feedback,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  return (
    <div className="card">
      <div
        className="dropzone"
        ref={dragRef}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          dragRef.current?.classList.add("drag");
        }}
        onDragLeave={() => dragRef.current?.classList.remove("drag")}
        onDrop={(e) => {
          e.preventDefault();
          dragRef.current?.classList.remove("drag");
          const file = e.dataTransfer.files[0];
          if (file) handleFile(file);
        }}
      >
        <div className="big">
          Drop a Competitor or QC Sheet (Excel / CSV) here, or click to upload
        </div>
        <div className="small">
          Supports .xlsx, .xls, and .csv files. Detects Seed products from{" "}
          {project.website ? `Project Website (${project.website})` : "the Seed section"} paired
          with opposite-side Competitor products per account/group, as well as Landscape Seed &amp;
          Cluster sheets.
        </div>
        <input
          type="file"
          ref={fileInputRef}
          accept=".xlsx,.xls,.csv"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />
      </div>
      <div style={{ marginTop: "12px", fontSize: "13px", color: "var(--text-dim)" }}>
        {fileInfo && (
          <span>
            <strong>{fileInfo.name}</strong> — {fileInfo.rows} rows detected
            {project.website ? ` (Seed website: ${project.website})` : ""}. Results include Matching
            Status, Matching Reason, and Feedback.
          </span>
        )}
        {fileError && <span style={{ color: "var(--bad)" }}>{fileError}</span>}
      </div>
      {showControls && (
        <div style={{ marginTop: "16px" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {showStart && (
              <button className="btn btn-primary" onClick={() => void runBulk()}>
                Start matching
              </button>
            )}
            {showPause && (
              <button className="btn btn-ghost" onClick={handlePause}>
                Pause
              </button>
            )}
            {showResume && (
              <button className="btn btn-ghost" onClick={handleResume}>
                Resume
              </button>
            )}
            {showCancelBtn && (
              <button className="btn btn-danger" onClick={handleCancel}>
                Cancel
              </button>
            )}
            {showDownload && (
              <button className="btn btn-ghost" onClick={() => void handleDownload()}>
                Download Results
              </button>
            )}
          </div>
          <div className="progress-wrap" style={{ display: "block" }}>
            <div className="progress-bar-bg">
              <div className="progress-bar-fill" style={{ width: progress + "%" }}></div>
            </div>
            <div className="progress-meta">
              <span>{progressText}</span>
              <span>{progressStatus}</span>
            </div>
          </div>
          {bulkState !== null && (
            <div className="bulk-summary" style={{ display: "flex" }}>
              <div className="chip">
                <span className="swatch" style={{ background: "var(--good)" }}></span>
                <span>
                  {correctCount} Correct ({correctPct}%)
                </span>
              </div>
              <div className="chip">
                <span className="swatch" style={{ background: "var(--bad)" }}></span>
                <span>
                  {wrongCount} Wrong ({wrongPct}%)
                </span>
              </div>
              <div className="chip">
                <span className="swatch" style={{ background: "var(--warn)" }}></span>
                <span>
                  {notVerifiedCount} Unverified ({unverifiedPct}%)
                </span>
              </div>
            </div>
          )}
          {bulkState !== null && processedCount > 0 && (
            <div className="bulk-results-section" aria-label="Matching summary and results">
              <div className="bulk-results-head">
                <h3>Matching Summary &amp; Results</h3>
                {project.website && (
                  <span className="muted" style={{ fontSize: "12.5px" }}>
                    Seed Website: <strong>{project.website}</strong>
                  </span>
                )}
              </div>
              <div className="stat-row bulk-stat-grid" style={{ marginBottom: "16px" }}>
                <div className="stat-card">
                  <div className="num">{processedCount}</div>
                  <div className="lbl">Total Products Processed</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--good)" }}>
                    {correctCount}
                  </div>
                  <div className="lbl">Correct Matches</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--bad)" }}>
                    {wrongCount}
                  </div>
                  <div className="lbl">Wrong Matches</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--warn)" }}>
                    {notVerifiedCount}
                  </div>
                  <div className="lbl">Unverified Products</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--good)" }}>
                    {correctPct}%
                  </div>
                  <div className="lbl">Correct Match Percentage</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--bad)" }}>
                    {wrongPct}%
                  </div>
                  <div className="lbl">Wrong Match Percentage</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--warn)" }}>
                    {unverifiedPct}%
                  </div>
                  <div className="lbl">Unverified Percentage</div>
                </div>
                <div className="stat-card">
                  <div className="num" style={{ color: "var(--accent)" }}>
                    {qualityPct}%
                  </div>
                  <div className="lbl">Overall Matching Quality Percentage</div>
                </div>
              </div>
              <div className="bulk-filter-bar" role="region" aria-label="Results table filters">
                <div
                  className="bulk-filter-tabs"
                  role="group"
                  aria-label="Filter by matching status"
                >
                  <button
                    type="button"
                    className={`bulk-filter-tab${statusFilter === "all" ? " active" : ""}`}
                    onClick={() => setStatusFilter("all")}
                  >
                    All ({processedCount})
                  </button>
                  <button
                    type="button"
                    className={`bulk-filter-tab good${statusFilter === "Correct" ? " active" : ""}`}
                    onClick={() => setStatusFilter("Correct")}
                  >
                    CORRECT MATCH ({correctCount})
                  </button>
                  <button
                    type="button"
                    className={`bulk-filter-tab bad${statusFilter === "Wrong" ? " active" : ""}`}
                    onClick={() => setStatusFilter("Wrong")}
                  >
                    WRONG MATCH ({wrongCount})
                  </button>
                  <button
                    type="button"
                    className={`bulk-filter-tab warn${statusFilter === "Not Verified" ? " active" : ""}`}
                    onClick={() => setStatusFilter("Not Verified")}
                  >
                    UNABLE TO VERIFY ({notVerifiedCount})
                  </button>
                </div>
                <div className="bulk-filter-right">
                  <input
                    type="search"
                    className="bulk-filter-search"
                    aria-label="Filter matching results"
                    placeholder="Filter by Account ID, website, title, URL, or reason…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  <span className="muted" style={{ fontSize: "12px", whiteSpace: "nowrap" }}>
                    Showing {filteredRows.length} of {processedCount}
                  </span>
                  {(statusFilter !== "all" || searchQuery !== "") && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setStatusFilter("all");
                        setSearchQuery("");
                      }}
                    >
                      Clear filter
                    </button>
                  )}
                </div>
              </div>
              <div
                className="bulk-results-wrap"
                role="region"
                aria-label="Processed matching table"
              >
                <table className="bulk-results-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Account ID</th>
                      <th>Seed Website</th>
                      <th>Seed Product Title</th>
                      <th>Seed Product URL</th>
                      <th>Competitor Website</th>
                      <th>Competitor Product Title</th>
                      <th>Competitor Product URL</th>
                      <th className="bulk-th-correct">CORRECT MATCH</th>
                      <th className="bulk-th-wrong">WRONG MATCH</th>
                      <th className="bulk-th-unable">UNABLE TO VERIFY</th>
                      <th>Reason</th>
                      <th>Comparison Method</th>
                      <th>Feedback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={14}
                          className="muted"
                          style={{ textAlign: "center", padding: "24px" }}
                        >
                          No results match the selected filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map(({ pair, idx, entry }) => {
                        const seedWeb =
                          pair.seedWebsite || resolveWebsiteLabel("", pair.cdUrl, project.website);
                        const compWeb =
                          pair.competitorWebsite || resolveWebsiteLabel("", pair.clusterUrl);
                        return (
                          <tr key={`${pair.seedRowIndex}-${pair.clusterRowIndex}-${idx}`}>
                            <td className="mono muted">{idx + 1}</td>
                            <td className="mono muted" style={{ whiteSpace: "nowrap" }}>
                              {pair.accountId || "—"}
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>{seedWeb || "—"}</td>
                            <td className="bulk-product-cell">
                              <div className="bulk-product-title">{pair.cdTitle || "—"}</div>
                            </td>
                            <td className="bulk-product-cell">
                              {pair.cdUrl ? (
                                isSafeHttpHref(pair.cdUrl) ? (
                                  <a
                                    href={pair.cdUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="bulk-product-url"
                                  >
                                    {pair.cdUrl}
                                  </a>
                                ) : (
                                  <span className="bulk-product-url">{pair.cdUrl}</span>
                                )
                              ) : (
                                <span className="muted" style={{ fontSize: "12px" }}>
                                  No URL
                                </span>
                              )}
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>{compWeb || "—"}</td>
                            <td className="bulk-product-cell">
                              <div className="bulk-product-title">{pair.clusterTitle || "—"}</div>
                            </td>
                            <td className="bulk-product-cell">
                              {pair.clusterUrl ? (
                                isSafeHttpHref(pair.clusterUrl) ? (
                                  <a
                                    href={pair.clusterUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="bulk-product-url"
                                  >
                                    {pair.clusterUrl}
                                  </a>
                                ) : (
                                  <span className="bulk-product-url">{pair.clusterUrl}</span>
                                )
                              ) : (
                                <span className="muted" style={{ fontSize: "12px" }}>
                                  No URL
                                </span>
                              )}
                            </td>
                            <td
                              className={`bulk-status-col${entry.verdict === "Correct" ? " bulk-td-correct" : ""}`}
                            >
                              {entry.verdict === "Correct" ? (
                                <span className="pill pill-active pill-status">CORRECT MATCH</span>
                              ) : null}
                            </td>
                            <td
                              className={`bulk-status-col${entry.verdict === "Wrong" ? " bulk-td-wrong" : ""}`}
                            >
                              {entry.verdict === "Wrong" ? (
                                <span className="pill pill-inactive pill-status">WRONG MATCH</span>
                              ) : null}
                            </td>
                            <td
                              className={`bulk-status-col${entry.verdict === "Not Verified" ? " bulk-td-unable" : ""}`}
                            >
                              {entry.verdict === "Not Verified" ? (
                                <span className="pill pill-warn pill-status">UNABLE TO VERIFY</span>
                              ) : null}
                            </td>
                            <td className="bulk-reason-cell">
                              {entry.verdict === "Wrong" || entry.verdict === "Not Verified"
                                ? entry.shortReason
                                : ""}
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              <span className="pill pill-user">{entry.methodLabel}</span>
                            </td>
                            <td className="bulk-feedback-cell">{entry.feedback}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function RulesView({ project, onEdit }: { project: Project; onEdit: (() => void) | null }) {
  return (
    <div className="card">
      <h2 style={{ fontSize: "14.5px", margin: "0 0 12px" }}>Matching instructions</h2>
      <div
        style={{
          whiteSpace: "pre-wrap",
          fontSize: "13.5px",
          lineHeight: 1.6,
          color: "var(--text-dim)",
        }}
      >
        {project.instructions || "No instructions set for this project yet."}
      </div>
      {onEdit && (
        <div style={{ marginTop: "16px" }}>
          <button className="btn btn-ghost btn-sm" onClick={onEdit}>
            Edit in Projects
          </button>
        </div>
      )}
    </div>
  );
}
