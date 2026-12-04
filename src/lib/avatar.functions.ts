import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function requireActiveMember(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<void> {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", userId)
    .maybeSingle();

  if (error || !profile || !profile.is_active) {
    throw new Error("Your active MatchQA account is required to update your profile picture.");
  }
}

export const getUserAvatars = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireActiveMember(context.supabase, context.userId);
    const { listUserAvatarsRecord } = await import("@/lib/avatar.server");
    return listUserAvatarsRecord();
  });

export const uploadMyAvatar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => {
    const obj = (raw ?? {}) as { dataUrl?: unknown };
    if (typeof obj.dataUrl !== "string" || !obj.dataUrl.trim()) {
      throw new Error("Choose an image file to upload.");
    }
    return { dataUrl: obj.dataUrl };
  })
  .handler(async ({ data, context }) => {
    await requireActiveMember(context.supabase, context.userId);
    const { saveUserAvatarRecord } = await import("@/lib/avatar.server");
    return saveUserAvatarRecord(context.userId, data.dataUrl);
  });

export const removeMyAvatar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireActiveMember(context.supabase, context.userId);
    const { removeUserAvatarRecord } = await import("@/lib/avatar.server");
    return removeUserAvatarRecord(context.userId);
  });
