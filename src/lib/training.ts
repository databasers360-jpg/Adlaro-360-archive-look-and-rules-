import { useEffect } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  getTrainingFileExt,
  getTrainingFileType,
  renameFileNamePreservingExt,
  resolveTrainingMimeType,
  sanitizeTrainingCategory,
  sanitizeTrainingFileName,
  stripFileExtension,
  TRAINING_CHUNK_SIZE,
  validateTrainingFile,
  type TrainingFileType,
} from "@/lib/training-rules";

export interface TrainingMaterial {
  id: string;
  title: string;
  file_name: string;
  file_ext: string;
  file_type: TrainingFileType;
  mime_type: string;
  file_size: number;
  category: string;
  description: string;
  storage_bucket: string;
  storage_path: string;
  uploaded_by: string | null;
  uploaded_by_username: string;
  created_at: string;
  updated_at: string;
}

export type UploadProgressCallback = (
  loadedBytes: number,
  totalBytes: number,
  percent: number,
) => void;

const TRAINING_UPDATED_EVENT = "matchqa:training-updated";
const TRAINING_CHANNEL_NAME = "matchqa-training";

function isServerStorageMode(): boolean {
  const forcedMock = import.meta.env["VITE_FORCE_MOCK_SUPABASE"] === "true";
  const supabaseUrl = import.meta.env["VITE_SUPABASE_URL"];
  return forcedMock || !supabaseUrl;
}

async function getAccessToken(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new Error("Your session has expired. Please sign in again.");
  }
  return token;
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string; message?: string };
    return data.error || data.message || fallback;
  } catch {
    return fallback;
  }
}

export function notifyTrainingUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TRAINING_UPDATED_EVENT));
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const bc = new BroadcastChannel(TRAINING_CHANNEL_NAME);
      bc.postMessage({ type: "updated" });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }
  }
}

export const trainingMaterialsQuery = () =>
  queryOptions({
    queryKey: ["training-materials"],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<TrainingMaterial[]> => {
      const { data, error } = await supabase
        .from("training_materials")
        .select(
          "id, title, file_name, file_ext, file_type, mime_type, file_size, category, description, storage_bucket, storage_path, uploaded_by, uploaded_by_username, created_at, updated_at",
        )
        .order("created_at", { ascending: false });
      if (error) throw new Error("Could not load training materials.");
      return (data ?? []).map((row) => ({
        ...row,
        file_type: row.file_type as TrainingFileType,
      }));
    },
  });

function uploadChunkWithProgress(
  url: string,
  chunk: Blob,
  token: string,
  baseLoaded: number,
  totalSize: number,
  onProgress?: UploadProgressCallback,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");

    xhr.upload.onprogress = (evt) => {
      if (!onProgress) return;
      const loadedInChunk = evt.lengthComputable ? evt.loaded : 0;
      const totalLoaded = Math.min(totalSize, baseLoaded + loadedInChunk);
      const pct = Math.min(99, Math.round((totalLoaded / totalSize) * 100));
      onProgress(totalLoaded, totalSize, pct);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      try {
        const parsed = JSON.parse(xhr.responseText) as { error?: string };
        reject(new Error(parsed.error || `Upload failed (${xhr.status}).`));
      } catch {
        reject(new Error(`Upload failed (${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error while uploading training file."));
    xhr.onabort = () => reject(new Error("Upload was cancelled."));
    xhr.send(chunk);
  });
}

async function uploadToServerStorage(
  file: File,
  token: string,
  onProgress?: UploadProgressCallback,
): Promise<{ storageBucket: string; storagePath: string }> {
  const mimeType = resolveTrainingMimeType(file.name, file.type);
  const initRes = await fetch("/api/training-files/upload-init", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      fileName: file.name,
      fileSize: file.size,
      mimeType,
    }),
  });
  if (!initRes.ok) {
    throw new Error(await parseErrorResponse(initRes, "Could not start file upload."));
  }

  const initData = (await initRes.json()) as {
    uploadId: string;
    storagePath: string;
    chunkSize?: number;
  };
  const chunkSize = initData.chunkSize || TRAINING_CHUNK_SIZE;

  onProgress?.(0, file.size, 0);

  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + chunkSize);
    const chunk = file.slice(offset, end);
    const chunkUrl = `/api/training-files/upload-chunk?uploadId=${encodeURIComponent(initData.uploadId)}&offset=${offset}`;
    await uploadChunkWithProgress(chunkUrl, chunk, token, offset, file.size, onProgress);
    offset = end;
    const pct = Math.min(99, Math.round((offset / file.size) * 100));
    onProgress?.(offset, file.size, pct);
  }

  const completeRes = await fetch("/api/training-files/upload-complete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ uploadId: initData.uploadId }),
  });
  if (!completeRes.ok) {
    throw new Error(await parseErrorResponse(completeRes, "Could not finalize file upload."));
  }

  onProgress?.(file.size, file.size, 100);
  return {
    storageBucket: "training-files",
    storagePath: initData.storagePath,
  };
}

function uploadToSupabaseWithXhr(
  file: File,
  storagePath: string,
  token: string,
  onProgress?: UploadProgressCallback,
): Promise<void> {
  const supabaseUrl = import.meta.env["VITE_SUPABASE_URL"];
  const supabaseKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!supabaseUrl || !supabaseKey) {
    return Promise.reject(new Error("Storage service is not configured."));
  }
  const encodedPath = storagePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const endpoint = `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/training-materials/${encodedPath}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpoint, true);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", supabaseKey);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("Content-Type", resolveTrainingMimeType(file.name, file.type));

    xhr.upload.onprogress = (evt) => {
      if (!onProgress) return;
      const total = evt.lengthComputable ? evt.total : file.size;
      const pct = total > 0 ? Math.min(99, Math.round((evt.loaded / total) * 100)) : 0;
      onProgress(evt.loaded, total, pct);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(file.size, file.size, 100);
        resolve();
        return;
      }
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        reject(new Error(parsed.message || parsed.error || `Upload failed (${xhr.status}).`));
      } catch {
        reject(new Error(`Upload failed (${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error while uploading training file."));
    xhr.onabort = () => reject(new Error("Upload was cancelled."));
    xhr.send(file);
  });
}

export async function uploadTrainingFile(
  file: File,
  onProgress?: UploadProgressCallback,
): Promise<{ storageBucket: string; storagePath: string }> {
  const validationError = validateTrainingFile(file);
  if (validationError) {
    throw new Error(validationError);
  }
  const token = await getAccessToken();

  if (isServerStorageMode()) {
    return uploadToServerStorage(file, token, onProgress);
  }

  const uniqueName = `${crypto.randomUUID()}-${sanitizeTrainingFileName(file.name)}`;
  await uploadToSupabaseWithXhr(file, uniqueName, token, onProgress);
  return {
    storageBucket: "training-materials",
    storagePath: uniqueName,
  };
}

async function deleteStorageObject(storagePath: string, storageBucket?: string): Promise<void> {
  if (!storagePath) return;
  if (isServerStorageMode() || storageBucket === "training-files") {
    const token = await getAccessToken();
    const res = await fetch("/api/training-files/object", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ storagePath }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorResponse(res, "Could not delete stored file."));
    }
    return;
  }

  const bucket = storageBucket || "training-materials";
  const { error } = await supabase.storage.from(bucket).remove([storagePath]);
  if (error) throw new Error(error.message || "Could not delete stored file.");
}

export async function getTrainingFileUrl(
  material: Pick<TrainingMaterial, "storage_path" | "storage_bucket" | "file_name">,
  options?: { download?: boolean },
): Promise<string> {
  if (isServerStorageMode() || material.storage_bucket === "training-files") {
    const token = await getAccessToken();
    const res = await fetch("/api/training-files/sign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        storagePath: material.storage_path,
        download: Boolean(options?.download),
        fileName: material.file_name,
      }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorResponse(res, "Could not open training file."));
    }
    const data = (await res.json()) as { signedUrl?: string };
    if (!data.signedUrl) {
      throw new Error("Could not generate a file access link.");
    }
    return data.signedUrl;
  }

  const bucket = material.storage_bucket || "training-materials";
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(
      material.storage_path,
      3600,
      options?.download ? { download: material.file_name } : undefined,
    );
  if (error || !data?.signedUrl) {
    throw new Error("Could not generate a file access link.");
  }
  return data.signedUrl;
}

export async function createTrainingMaterial(
  input: {
    file: File;
    title: string;
    category: string;
    description: string;
    uploadedBy: string;
    uploadedByUsername: string;
  },
  onProgress?: UploadProgressCallback,
): Promise<TrainingMaterial> {
  const fileType = getTrainingFileType(input.file.name);
  const fileExt = getTrainingFileExt(input.file.name);
  if (!fileType || !fileExt) {
    throw new Error("Unsupported file format.");
  }

  const uploaded = await uploadTrainingFile(input.file, onProgress);
  const cleanTitle = input.title.trim() || stripFileExtension(input.file.name);
  const cleanCategory = sanitizeTrainingCategory(input.category);

  const { data, error } = await supabase
    .from("training_materials")
    .insert({
      title: cleanTitle,
      file_name: input.file.name,
      file_ext: fileExt,
      file_type: fileType,
      mime_type: resolveTrainingMimeType(input.file.name, input.file.type),
      file_size: input.file.size,
      category: cleanCategory,
      description: input.description.trim(),
      storage_bucket: uploaded.storageBucket,
      storage_path: uploaded.storagePath,
      uploaded_by: input.uploadedBy,
      uploaded_by_username: input.uploadedByUsername,
    })
    .select(
      "id, title, file_name, file_ext, file_type, mime_type, file_size, category, description, storage_bucket, storage_path, uploaded_by, uploaded_by_username, created_at, updated_at",
    )
    .single();

  if (error || !data) {
    await deleteStorageObject(uploaded.storagePath, uploaded.storageBucket).catch(() => undefined);
    throw new Error(error?.message || "Could not save training material metadata.");
  }

  notifyTrainingUpdated();
  return {
    ...data,
    file_type: data.file_type as TrainingFileType,
  };
}

export async function renameTrainingMaterial(
  material: TrainingMaterial,
  updates: { title: string; category: string; description: string },
): Promise<void> {
  const cleanTitle = updates.title.trim();
  if (!cleanTitle) {
    throw new Error("Title cannot be empty.");
  }
  const nextFileName = renameFileNamePreservingExt(
    cleanTitle,
    material.file_name,
    material.file_ext,
  );
  const cleanCategory = sanitizeTrainingCategory(updates.category);

  const { error } = await supabase
    .from("training_materials")
    .update({
      title: cleanTitle,
      file_name: nextFileName,
      category: cleanCategory,
      description: updates.description.trim(),
    })
    .eq("id", material.id);

  if (error) {
    throw new Error("Could not update training material details.");
  }
  notifyTrainingUpdated();
}

export async function replaceTrainingMaterial(
  material: TrainingMaterial,
  file: File,
  onProgress?: UploadProgressCallback,
): Promise<void> {
  const fileType = getTrainingFileType(file.name);
  const fileExt = getTrainingFileExt(file.name);
  if (!fileType || !fileExt) {
    throw new Error("Unsupported file format.");
  }

  const uploaded = await uploadTrainingFile(file, onProgress);

  const { error } = await supabase
    .from("training_materials")
    .update({
      file_name: file.name,
      file_ext: fileExt,
      file_type: fileType,
      mime_type: resolveTrainingMimeType(file.name, file.type),
      file_size: file.size,
      storage_bucket: uploaded.storageBucket,
      storage_path: uploaded.storagePath,
    })
    .eq("id", material.id);

  if (error) {
    await deleteStorageObject(uploaded.storagePath, uploaded.storageBucket).catch(() => undefined);
    throw new Error("Could not replace the training material.");
  }

  notifyTrainingUpdated();
}

export async function deleteTrainingMaterial(material: TrainingMaterial): Promise<void> {
  const { error } = await supabase.from("training_materials").delete().eq("id", material.id);
  if (error) {
    throw new Error("Could not delete this training material.");
  }
  await deleteStorageObject(material.storage_path, material.storage_bucket).catch(() => undefined);
  notifyTrainingUpdated();
}

export function useLiveTrainingMaterials() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["training-materials"] });
    };

    const channel = supabase
      .channel(`training-materials-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "training_materials" },
        refresh,
      )
      .subscribe();

    if (typeof window !== "undefined") {
      window.addEventListener(TRAINING_UPDATED_EVENT, refresh);
    }

    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        refresh();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(TRAINING_CHANNEL_NAME);
        bc.addEventListener("message", refresh);
      } catch {
        bc = null;
      }
    }

    return () => {
      void supabase.removeChannel(channel);
      if (typeof window !== "undefined") {
        window.removeEventListener(TRAINING_UPDATED_EVENT, refresh);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (bc) {
        bc.removeEventListener("message", refresh);
        bc.close();
      }
    };
  }, [queryClient]);
}
