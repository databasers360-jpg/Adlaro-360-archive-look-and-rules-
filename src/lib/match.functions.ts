import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { matchProducts } from "@/lib/match/match";
import type { MatchResult } from "@/lib/match/types";

type MatchInput = {
  projectId: string;
  url1: string;
  url2: string;
  title1?: string;
  title2?: string;
};

export const runProductMatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown): MatchInput => {
    const value = (input ?? {}) as Partial<Record<keyof MatchInput, unknown>>;
    const text = (v: unknown, max = 4000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    return {
      projectId: text(value.projectId, 200),
      url1: text(value.url1),
      url2: text(value.url2),
      title1: text(value.title1, 1000),
      title2: text(value.title2, 1000),
    };
  })
  .handler(async ({ data, context }): Promise<MatchResult> => {
    const hasSide1 = Boolean(data.url1 || data.title1);
    const hasSide2 = Boolean(data.url2 || data.title2);
    if (!hasSide1 || !hasSide2) {
      return {
        verdict: "Not Verified",
        reason: "Both Reference and Matched products must provide a URL or Product Title.",
        attributes: null,
      };
    }
    // RLS only returns projects the signed-in person is assigned to (or all, for admins).
    const { data: project } = await context.supabase
      .from("projects")
      .select("id, name, instructions")
      .eq("id", data.projectId)
      .maybeSingle();
    if (!project) {
      return {
        verdict: "Not Verified",
        reason: "You don't have access to this project.",
        attributes: null,
      };
    }

    let result: MatchResult;
    try {
      result = await matchProducts(project.instructions, data.url1, data.url2, {
        title1: data.title1,
        title2: data.title2,
      });
    } catch (err) {
      result = {
        verdict: "Not Verified",
        reason:
          "The matching service encountered an unexpected error: " +
          (err instanceof Error ? err.message : "unknown error"),
        attributes: null,
      };
    }

    const storedAttributes =
      result.attributes || result.feedback || result.matchMethod
        ? JSON.parse(
            JSON.stringify({
              ...(result.attributes ?? {}),
              ...(result.matchMethod ? { matchMethod: result.matchMethod } : {}),
              ...(result.feedback ? { feedback: result.feedback } : {}),
            }),
          )
        : null;

    await context.supabase.from("match_logs").insert({
      project_id: project.id,
      project_name: project.name,
      user_id: context.userId,
      url1: data.url1 || data.title1 || "",
      url2: data.url2 || data.title2 || "",
      verdict: result.verdict,
      reason: result.reason,
      attributes: storedAttributes,
    });
    return result;
  });

export const checkMatchEngine = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => ({ ok: true, service: "match-product" }));
