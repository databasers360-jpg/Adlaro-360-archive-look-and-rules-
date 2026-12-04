export type TrainingFileType = "video" | "audio" | "pdf" | "excel" | "document";

export const TRAINING_MAX_FILE_BYTES = 500 * 1024 * 1024; // 500 MB
export const TRAINING_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks

export const DEFAULT_TRAINING_CATEGORIES = [
  "Onboarding",
  "SOP & Guidelines",
  "Matching Rules",
  "QA Calibration",
  "Product Walkthroughs",
  "General",
] as const;

const EXT_TO_TYPE: Record<string, TrainingFileType> = {
  mp4: "video",
  mov: "video",
  avi: "video",
  mkv: "video",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  pdf: "pdf",
  xls: "excel",
  xlsx: "excel",
  csv: "excel",
  doc: "document",
  docx: "document",
  ppt: "document",
  pptx: "document",
  txt: "document",
};

const EXT_TO_MIME: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  pdf: "application/pdf",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
};

export const TRAINING_ACCEPTED_EXTENSIONS = Object.keys(EXT_TO_TYPE).map((ext) => `.${ext}`);
export const TRAINING_FILE_ACCEPT = TRAINING_ACCEPTED_EXTENSIONS.join(",");

export const TRAINING_TYPE_LABELS: Record<TrainingFileType, string> = {
  video: "Video",
  audio: "Audio",
  pdf: "PDF Document",
  excel: "Excel / CSV",
  document: "Document",
};

export const TRAINING_SUPPORTED_FORMAT_GROUPS: {
  type: TrainingFileType;
  label: string;
  extensions: string[];
}[] = [
  { type: "video", label: "Videos", extensions: ["MP4", "MOV", "AVI", "MKV"] },
  { type: "audio", label: "Audio", extensions: ["MP3", "WAV", "M4A"] },
  { type: "pdf", label: "PDF Documents", extensions: ["PDF"] },
  { type: "excel", label: "Excel Files", extensions: ["XLS", "XLSX", "CSV"] },
  { type: "document", label: "Other Documents", extensions: ["DOC", "DOCX", "PPT", "PPTX", "TXT"] },
];

export function getTrainingFileExt(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1).toLowerCase();
}

export function getTrainingFileType(fileName: string): TrainingFileType | null {
  const ext = getTrainingFileExt(fileName);
  return EXT_TO_TYPE[ext] ?? null;
}

export function resolveTrainingMimeType(fileName: string, reportedMime?: string): string {
  const ext = getTrainingFileExt(fileName);
  if (ext && EXT_TO_MIME[ext]) {
    return EXT_TO_MIME[ext]!;
  }
  if (reportedMime && reportedMime !== "application/octet-stream") {
    return reportedMime;
  }
  return "application/octet-stream";
}

export function sanitizeTrainingFileName(name: string, fallback = "training-file"): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+/, "")
    .slice(0, 140);
  return cleaned || fallback;
}

export function sanitizeTrainingCategory(category: string): string {
  const trimmed = category.trim().replace(/\s+/g, " ").slice(0, 60);
  return trimmed || "General";
}

export function stripFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(0, idx) : base;
}

export function renameFileNamePreservingExt(
  nextTitle: string,
  currentFileName: string,
  ext: string,
): string {
  const cleanTitle = nextTitle.trim().slice(0, 140);
  if (!cleanTitle) return currentFileName;
  const cleanExt = ext.replace(/^\./, "").toLowerCase();
  if (!cleanExt) return cleanTitle;
  const suffix = `.${cleanExt}`;
  return cleanTitle.toLowerCase().endsWith(suffix) ? cleanTitle : `${cleanTitle}${suffix}`;
}

export function validateTrainingFile(file: {
  name: string;
  size: number;
  type?: string;
}): string | null {
  if (!file.name.trim()) {
    return "Select a valid file to upload.";
  }
  const type = getTrainingFileType(file.name);
  if (!type) {
    return "Unsupported file type. Allowed formats: MP4, MOV, AVI, MKV, MP3, WAV, M4A, PDF, XLS, XLSX, CSV, DOC, DOCX, PPT, PPTX, TXT.";
  }
  if (file.size <= 0) {
    return "This file appears to be empty.";
  }
  if (file.size > TRAINING_MAX_FILE_BYTES) {
    return `File is too large. Maximum supported size is ${formatTrainingFileSize(TRAINING_MAX_FILE_BYTES)}.`;
  }
  return null;
}

export function formatTrainingFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const formatted = idx === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return `${formatted} ${units[idx]}`;
}

export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${mins}:${pad(secs)}`;
}
