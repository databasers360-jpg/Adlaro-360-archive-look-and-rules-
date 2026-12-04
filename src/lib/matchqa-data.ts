import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Me, Project, Role, TeamMember } from "@/lib/types";

function resolveRole(roles: { role: Role }[]): Role {
  if (roles.some((r) => r.role === "admin")) return "admin";
  if (roles.some((r) => r.role === "qc")) return "qc";
  return "user";
}

function roleRank(role: Role): number {
  if (role === "admin") return 3;
  if (role === "qc") return 2;
  return 1;
}

export const meQuery = (userId: string) =>
  queryOptions({
    queryKey: ["me", userId],
    queryFn: async (): Promise<Me | null> => {
      const [{ data: profile }, { data: roles }] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, username, full_name, source_user_id, is_active")
          .eq("id", userId)
          .maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", userId),
      ]);
      if (!profile || !roles || roles.length === 0) return null;
      return {
        id: profile.id,
        username: profile.username,
        name: profile.full_name?.trim() || profile.username,
        role: resolveRole(roles),
        isActive: profile.is_active !== false,
      };
    },
  });

export const projectsQuery = () =>
  queryOptions({
    queryKey: ["projects"],
    queryFn: async (): Promise<Project[]> => {
      const { data, error } = await supabase
        .from("projects")
        .select("id, name, website, instructions")
        .order("created_at");
      if (error) throw new Error("Could not load projects.");
      return data ?? [];
    },
  });

export const teamQuery = () =>
  queryOptions({
    queryKey: ["team"],
    queryFn: async (): Promise<TeamMember[]> => {
      const [profiles, roles, members] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, username, full_name, source_user_id, is_active")
          .order("created_at"),
        supabase.from("user_roles").select("user_id, role"),
        supabase.from("project_members").select("project_id, user_id"),
      ]);
      if (profiles.error) throw new Error("Could not load the team.");
      const roleById = new Map<string, Role>();
      for (const r of roles.data ?? []) {
        const existing = roleById.get(r.user_id);
        if (!existing || roleRank(r.role) > roleRank(existing)) {
          roleById.set(r.user_id, r.role);
        }
      }
      return (profiles.data ?? [])
        .filter((p) => roleById.has(p.id))
        .map((p) => ({
          id: p.id,
          userCode: p.source_user_id?.trim() || p.id.slice(0, 8).toUpperCase(),
          name: p.full_name?.trim() || p.username,
          username: p.username,
          role: roleById.get(p.id) ?? "user",
          isActive: p.is_active !== false,
          projectIds: (members.data ?? [])
            .filter((m) => m.user_id === p.id)
            .map((m) => m.project_id),
        }));
    },
  });

export async function saveProject(
  id: string | null,
  values: { name: string; website: string; instructions: string },
): Promise<void> {
  const { error } = id
    ? await supabase.from("projects").update(values).eq("id", id)
    : await supabase.from("projects").insert(values);
  if (error) throw new Error("Could not save the project.");
}

export async function deleteProject(id: string): Promise<void> {
  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) throw new Error("Could not delete the project.");
}
