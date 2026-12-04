import type { MatchResult, ProductAttributes, Verdict } from "./types";

export interface MatchPresentation {
  verdict: Verdict;
  verdictDisplay: "Correct Match" | "Wrong Match" | "Unverified";
  method: "url" | "title";
  methodLabel: "URL-based comparison" | "Title-based fallback";
  matchingReason: string;
  shortWrongReason: string;
  shortReason: string;
  feedback: string;
}

function inferMethod(result: MatchResult, hasBothUrls?: boolean): "url" | "title" {
  if (result.matchMethod === "title" || result.matchMethod === "url") {
    return result.matchMethod;
  }
  const lower = (result.reason || "").toLowerCase();
  if (
    lower.includes("title comparison") ||
    lower.includes("title-based") ||
    lower.includes("fell back to title") ||
    lower.includes("product titles match")
  ) {
    return "title";
  }
  if (hasBothUrls === false && lower.includes("title")) {
    return "title";
  }
  return "url";
}

function formatVerdictDisplay(verdict: Verdict): MatchPresentation["verdictDisplay"] {
  if (verdict === "Correct") return "Correct Match";
  if (verdict === "Wrong") return "Wrong Match";
  return "Unverified";
}

function collectAgreedEvidence(attrs: MatchResult["attributes"]): string[] {
  if (!attrs?.url1 || !attrs?.url2) return [];
  const pairs: Array<[string, string | undefined, string | undefined]> = [
    ["Brand", attrs.url1.brand, attrs.url2.brand],
    ["Model", attrs.url1.model, attrs.url2.model],
    ["UPC", attrs.url1.upc, attrs.url2.upc],
    ["Capacity", attrs.url1.capacity, attrs.url2.capacity],
    ["Color", attrs.url1.color, attrs.url2.color],
    ["Material", attrs.url1.material, attrs.url2.material],
  ];
  const matched: string[] = [];
  for (const [label, v1, v2] of pairs) {
    if (!v1 || !v2) continue;
    if (v1.trim().toLowerCase() === v2.trim().toLowerCase()) {
      matched.push(`${label}: ${v1.trim()}`);
    }
  }
  return matched;
}

function collectDifferingAttributes(attrs: MatchResult["attributes"]): string[] {
  if (!attrs?.url1 || !attrs?.url2) return [];
  const fields: Array<[string, string | undefined, string | undefined]> = [
    ["Product Type", attrs.url1.type, attrs.url2.type],
    ["Brand", attrs.url1.brand, attrs.url2.brand],
    ["Model", attrs.url1.model, attrs.url2.model],
    ["UPC", attrs.url1.upc, attrs.url2.upc],
    ["Capacity", attrs.url1.capacity, attrs.url2.capacity],
    ["Color", attrs.url1.color, attrs.url2.color],
    ["Material", attrs.url1.material, attrs.url2.material],
    ["Pack", attrs.url1.pack, attrs.url2.pack],
    ["Size", attrs.url1.size, attrs.url2.size],
    ["Wheels", attrs.url1.wheels, attrs.url2.wheels],
  ];
  const diffs: string[] = [];
  for (const [label, v1, v2] of fields) {
    if (!v1 || !v2) continue;
    if (v1.trim().toLowerCase() !== v2.trim().toLowerCase()) {
      diffs.push(`${label} (${v1.trim()} vs ${v2.trim()})`);
    }
  }
  return diffs;
}

function unretrievableSideHint(a1?: ProductAttributes, a2?: ProductAttributes): string {
  if (!a1 && !a2) return "Source URL is unavailable or could not be opened";
  if (a1 && !a1.retrievable && a2 && !a2.retrievable) {
    return "Neither Reference nor Matched product page could be opened";
  }
  if (a1 && !a1.retrievable) return "Reference product page could not be accessed";
  if (a2 && !a2.retrievable) return "Matched product page could not be accessed";
  return "Source pages did not expose enough matching identifiers";
}

export function buildMatchFeedback(
  result: MatchResult,
  options?: {
    hasBothUrls?: boolean | undefined;
    existingFeedback?: string | undefined;
  },
): string {
  const method = inferMethod(result, options?.hasBothUrls);
  const baseFeedback = result.feedback?.trim();
  const existingNote = options?.existingFeedback?.trim();

  let generated = baseFeedback;
  if (!generated) {
    if (result.verdict === "Correct") {
      const evidence = collectAgreedEvidence(result.attributes);
      if (method === "url") {
        generated =
          evidence.length > 0
            ? `Confirmed match via source pages (${evidence.slice(0, 3).join(", ")}). Approved as Correct Match.`
            : "Confirmed match from source product pages. Approved as Correct Match.";
      } else {
        generated =
          evidence.length > 0
            ? `Confirmed match via Title-based fallback (${evidence.slice(0, 3).join(", ")}). Spot-check product URLs if needed.`
            : "Confirmed match via Title-based fallback after URL check could not verify. Spot-check product URLs if needed.";
      }
    } else if (result.verdict === "Wrong") {
      const diffs = collectDifferingAttributes(result.attributes);
      const detail =
        diffs.length > 0
          ? `Mismatch in ${diffs.slice(0, 3).join("; ")}.`
          : (result.reason || "Product specifications do not match.")
              .replace(/^Different products\.?\s*/i, "")
              .trim();
      generated = `Mismatch flagged (${method === "url" ? "URL comparison" : "Title fallback"}): ${detail} Review Matched Product against Reference Product.`;
    } else {
      const hint = unretrievableSideHint(result.attributes?.url1, result.attributes?.url2);
      generated = `Unverified — needs manual QA review: ${hint}. Neither URL comparison nor Title comparison had sufficient product information to verify.`;
    }
  }

  if (existingNote) {
    return `${generated} | Sheet note: ${existingNote}`;
  }
  return generated;
}

export function formatShortWrongReason(result: MatchResult): string {
  if (result.verdict !== "Wrong") return "";

  const diffs = collectDifferingAttributes(result.attributes);
  let cleaned = (result.reason || "").trim();

  // Strip verbose fallback / boilerplate prefixes and trailing evidence dumps
  cleaned = cleaned
    .replace(
      /^(?:Both URLs could not be verified[^.]*\.\s*|Only one URL[^.]*\.\s*|Fell back to Title comparison\.\s*)/i,
      "",
    )
    .replace(/^Different products\.?\s*/i, "")
    .replace(/\s*Evidence checked:[\s\S]*$/i, "")
    .replace(/\s*Similar differences allowed[\s\S]*$/i, "")
    .replace(/URL\s*1:\s*"([^"]+)",\s*URL\s*2:\s*"([^"]+)"/gi, '"$1" vs "$2"')
    .replace(/\s+/g, " ")
    .trim();

  // Trim verbose trailing `between "..." and "..."` clause when a clearer core reason exists
  const trimmedBetween = cleaned.replace(/\s+between\s+"[^"]+"\s+and\s+"[^"]+"\.?$/i, ".").trim();
  if (trimmedBetween.length >= 12) {
    cleaned = trimmedBetween;
  }

  if (cleaned && cleaned.length <= 130) {
    return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
  }

  if (diffs.length > 0) {
    return `${diffs.slice(0, 2).join("; ")} mismatch.`;
  }

  if (cleaned) {
    return `${cleaned.slice(0, 127).trimEnd()}…`;
  }

  return "Product specifications do not match.";
}

export function formatShortStatusReason(result: MatchResult): string {
  if (result.verdict === "Correct") return "";
  if (result.verdict === "Wrong") return formatShortWrongReason(result);

  const cleaned = (result.reason || "")
    .trim()
    .replace(/^(?:Unable to verify\.?\s*|Unverified\.?\s*|Could not verify\.?\s*)/i, "")
    .replace(/\s*Evidence checked:[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned && cleaned.length <= 130) {
    return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
  }

  const hint = unretrievableSideHint(result.attributes?.url1, result.attributes?.url2);
  if (cleaned) {
    return `${cleaned.slice(0, 127).trimEnd()}…`;
  }
  return /[.!?]$/.test(hint) ? hint : `${hint}.`;
}

export function formatMatchPresentation(
  result: MatchResult,
  options?: {
    hasBothUrls?: boolean | undefined;
    existingFeedback?: string | undefined;
  },
): MatchPresentation {
  const method = inferMethod(result, options?.hasBothUrls);
  const methodLabel: MatchPresentation["methodLabel"] =
    method === "title" ? "Title-based fallback" : "URL-based comparison";
  const verdictDisplay = formatVerdictDisplay(result.verdict);
  const rawReason = (result.reason || "").trim();

  const fallbackDefaultReason =
    result.verdict === "Correct"
      ? "Reference and Matched products share matching product details."
      : result.verdict === "Wrong"
        ? "Reference and Matched products differ in key product attributes."
        : "Not enough accessible product detail to confirm whether the items match.";

  const explanation = rawReason || fallbackDefaultReason;
  const matchingReason = `[${methodLabel}] ${verdictDisplay} — ${explanation}`;
  const shortWrongReason = formatShortWrongReason(result);
  const shortReason = formatShortStatusReason(result);
  const feedback = buildMatchFeedback(result, options);

  return {
    verdict: result.verdict,
    verdictDisplay,
    method,
    methodLabel,
    matchingReason,
    shortWrongReason,
    shortReason,
    feedback,
  };
}
