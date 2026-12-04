import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  MAX_PINNED_HEADER_LENGTH,
  MAX_PINNED_NOTE_LENGTH,
  type PinnedQueryItem,
} from "@/lib/query-pins-rules";

const headerField = z
  .string()
  .max(MAX_PINNED_HEADER_LENGTH * 2)
  .optional()
  .default("");

const pinMessageSchema = z.object({
  messageId: z.string().uuid("Invalid message ID."),
  header: headerField,
});

const noteSchema = z.object({
  body: z
    .string()
    .min(1, "Write a note to pin.")
    .max(MAX_PINNED_NOTE_LENGTH, `Pinned notes can be up to ${MAX_PINNED_NOTE_LENGTH} characters.`),
  header: headerField,
});

const updateHeaderSchema = z.object({
  messageId: z.string().uuid("Invalid message ID."),
  header: z.string().max(MAX_PINNED_HEADER_LENGTH * 2),
});

const messageIdSchema = z.object({
  messageId: z.string().uuid("Invalid message ID."),
});

export const fetchPinnedQueryItemsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PinnedQueryItem[]> => {
    const [{ supabaseAdmin }, { listPinnedQueryItemsServer }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/query-pins.server"),
    ]);
    return listPinnedQueryItemsServer(supabaseAdmin, context.userId);
  });

export const pinQueryMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => pinMessageSchema.parse(input))
  .handler(async ({ data, context }): Promise<PinnedQueryItem[]> => {
    const [{ supabaseAdmin }, { pinQueryMessageServer }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/query-pins.server"),
    ]);
    return pinQueryMessageServer(supabaseAdmin, context.userId, data.messageId, data.header);
  });

export const addPinnedQueryNoteFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => noteSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ items: PinnedQueryItem[]; messageId: string }> => {
    const [{ supabaseAdmin }, { addPinnedQueryNoteServer }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/query-pins.server"),
    ]);
    return addPinnedQueryNoteServer(supabaseAdmin, context.userId, data.body, data.header);
  });

export const updatePinnedQueryHeaderFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => updateHeaderSchema.parse(input))
  .handler(async ({ data, context }): Promise<PinnedQueryItem[]> => {
    const [{ supabaseAdmin }, { updatePinnedQueryHeaderServer }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/query-pins.server"),
    ]);
    return updatePinnedQueryHeaderServer(
      supabaseAdmin,
      context.userId,
      data.messageId,
      data.header,
    );
  });

export const unpinQueryMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => messageIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<PinnedQueryItem[]> => {
    const [{ supabaseAdmin }, { unpinQueryMessageServer }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("@/lib/query-pins.server"),
    ]);
    return unpinQueryMessageServer(supabaseAdmin, context.userId, data.messageId);
  });
