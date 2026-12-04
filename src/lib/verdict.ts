import type { MatchResult } from "@/lib/types";

export function verdictClass(v: string): string {
  if (v === "Correct") return "correct";
  if (v === "Wrong") return "wrong";
  return "notverified";
}

export function verdictDisplayLabel(result: MatchResult): string {
  if (result.verdict === "Wrong") return "Wrong" + (result.reason ? " — " + result.reason : " —");
  if (result.verdict === "Correct") return "Correct";
  return "Not Verified";
}
