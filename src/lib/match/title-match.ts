import { compareProducts } from "./compare";
import {
  findCapacity,
  findColor,
  findGender,
  findMaterial,
  findModel,
  findPack,
  findSize,
  findUpc,
  findWheels,
} from "./extract-attributes";
import { resolveFieldModes } from "./instruction-rules";
import type { PageMeta } from "./page-parse";
import type { MatchResult, ProductAttributes } from "./types";

const EMPTY_META: PageMeta = { values: {}, images: [] };

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "for",
  "with",
  "of",
  "in",
  "on",
  "to",
  "by",
  "from",
  "pack",
  "count",
  "ct",
  "commercial",
  "heavy",
  "duty",
  "heavyduty",
  "new",
  "original",
  "official",
  "genuine",
  "authentic",
  "premium",
  "classic",
  "edition",
  "series",
  "version",
]);

const GENERIC_TITLE_TOKENS = new Set([
  "product",
  "products",
  "item",
  "items",
  "generic",
  "sample",
  "test",
  "untitled",
  "unknown",
  "na",
  "none",
  "null",
  "tbd",
  "pending",
  "unavailable",
  "error",
]);

const PLACEHOLDER_TITLE_RE =
  /^(?:n\/?a|none|null|unknown|tbd|pending|generic(?:\s+product)?|sample(?:\s+product)?|test(?:\s+product)?|product(?:\s+\d+)?|item(?:\s+\d+)?|untitled|not\s*available|unavailable|access\s*denied|forbidden|just\s*a\s*moment.*|page\s*not\s*found|404|403|error)$/i;

function normalizeToken(token: string): string {
  if (token === "grey") return "gray";
  if (token === "blk") return "black";
  if (token === "wht") return "white";
  if (token === "sil") return "silver";
  if (token === "gallon" || token === "gallons" || token === "gals") return "gal";
  if (token === "ounce" || token === "ounces") return "oz";
  if (token === "quart" || token === "quarts") return "qt";
  if (token === "liter" || token === "liters" || token === "litre" || token === "litres") {
    return "l";
  }
  if (token === "pound" || token === "pounds" || token === "lbs") return "lb";
  if (token === "inches" || token === "inch") return "in";
  if (token === "foot" || token === "feet") return "ft";
  if (token === "pk") return "pack";
  if (token === "ct") return "count";
  if (token === "container" || token === "bin") return "can";
  return token;
}

function normalizeWords(text: string): string {
  // Collapse hyphens inside alphanumeric codes (e.g. WH-1000XM5 -> WH1000XM5)
  const dehyphenatedCodes = text.replace(
    /\b([A-Za-z0-9]+)-([A-Za-z0-9]+)\b/g,
    (full, left, right) => (/\d/.test(left + right) ? `${left}${right}` : full),
  );
  // Split glued quantity units (e.g. 32gal -> 32 gal, 16oz -> 16 oz)
  const splitUnits = dehyphenatedCodes.replace(
    /\b(\d+(?:\.\d+)?)(gallons?|gals?|ounces?|oz|quarts?|qt|liters?|litres?|lbs?|pounds?|inch|inches|pk|pack|ct)\b/gi,
    "$1 $2",
  );
  return splitUnits
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function meaningfulTokens(text: string): Set<string> {
  return new Set(
    normalizeWords(text)
      .split(" ")
      .filter(Boolean)
      .map(normalizeToken)
      .filter((w) => (w.length > 1 || /^\d$/.test(w)) && !STOP_WORDS.has(w)),
  );
}

export function isDescriptiveProductTitle(title: string, attrs?: ProductAttributes): boolean {
  const clean = title.trim();
  if (clean.length < 3) return false;
  if (PLACEHOLDER_TITLE_RE.test(clean)) return false;

  const specific = [...meaningfulTokens(clean)].filter((w) => !GENERIC_TITLE_TOKENS.has(w));
  if (specific.length >= 2) return true;
  if (
    specific.length >= 1 &&
    Boolean(attrs?.model || attrs?.upc || attrs?.capacity || attrs?.size)
  ) {
    return true;
  }
  return false;
}

function tokenStats(
  a: string,
  b: string,
): { jaccard: number; containment: number; shared: number } {
  const t1 = meaningfulTokens(a);
  const t2 = meaningfulTokens(b);
  if (t1.size === 0 || t2.size === 0) return { jaccard: 0, containment: 0, shared: 0 };
  let shared = 0;
  for (const w of t1) if (t2.has(w)) shared++;
  const union = t1.size + t2.size - shared;
  const minSize = Math.min(t1.size, t2.size);
  return {
    jaccard: union === 0 ? 0 : shared / union,
    containment: minSize === 0 ? 0 : shared / minSize,
    shared,
  };
}

function extractStorageSpec(text: string): string | undefined {
  const m = /\b(\d+(?:\.\d+)?)\s*(gb|tb|mb)\b/i.exec(text);
  return m ? `${m[1]}${(m[2] ?? "").toUpperCase()}` : undefined;
}

function extractStandaloneNumbers(text: string): Set<string> {
  const nums = new Set<string>();
  const tokens = normalizeWords(text).split(" ");
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i] ?? "";
    if (!/^\d+(?:\.\d+)?$/.test(tok)) continue;
    const next = normalizeToken(tokens[i + 1] ?? "");
    // Capacity units are already handled accurately with unit conversion in compareProducts
    if (["gal", "oz", "qt", "l", "ml", "lb", "in", "ft", "pack", "count"].includes(next)) {
      continue;
    }
    nums.add(tok);
  }
  return nums;
}

function extractStandaloneModelCode(title: string): string | undefined {
  const tokens = title.split(/[\s,/()]+/);
  for (const raw of tokens) {
    const clean = raw.replace(/[^A-Za-z0-9-]/g, "");
    if (clean.length < 3 || clean.length > 20) continue;
    // Require both letters and digits, and exclude measurement/spec tokens like 12oz, 64GB, 1080p
    if (!/[a-z]/i.test(clean) || !/\d/.test(clean)) continue;
    if (
      /^\d+(?:oz|ml|gal|qt|lb|lbs|ct|pk|pack|gen|st|nd|rd|th|gb|tb|mb|kb|mhz|ghz|mah|wh|w|v|a|mm|cm|in|ft|p|i|k)$/i.test(
        clean,
      )
    ) {
      continue;
    }
    return clean;
  }
  return undefined;
}

export function extractAttributesFromTitle(title: string, url: string): ProductAttributes {
  const cleanTitle = title.trim();
  const model =
    findModel(cleanTitle, EMPTY_META, cleanTitle) ?? extractStandaloneModelCode(cleanTitle);
  return {
    url,
    retrievable: Boolean(cleanTitle),
    name: cleanTitle || undefined,
    model,
    upc: findUpc(cleanTitle, EMPTY_META),
    capacity: findCapacity(cleanTitle, cleanTitle),
    color: findColor(cleanTitle, cleanTitle, EMPTY_META),
    material: findMaterial(cleanTitle, cleanTitle, EMPTY_META),
    wheels: findWheels(cleanTitle, cleanTitle),
    pack: findPack(cleanTitle, cleanTitle),
    size: findSize(cleanTitle) ?? extractStorageSpec(cleanTitle),
    gender: findGender(cleanTitle, undefined),
  };
}

function combineAttributesForEval(
  urlAttr: ProductAttributes | undefined,
  titleAttr: ProductAttributes,
): ProductAttributes {
  if (!urlAttr?.retrievable) return titleAttr;
  return {
    ...urlAttr,
    name: urlAttr.name || titleAttr.name,
    model: urlAttr.model || titleAttr.model,
    upc: urlAttr.upc || titleAttr.upc,
    capacity: urlAttr.capacity || titleAttr.capacity,
    color: urlAttr.color || titleAttr.color,
    material: urlAttr.material || titleAttr.material,
    wheels: urlAttr.wheels || titleAttr.wheels,
    pack: urlAttr.pack || titleAttr.pack,
    size: urlAttr.size || titleAttr.size,
    gender: urlAttr.gender || titleAttr.gender,
  };
}

export function compareProductTitles(
  title1: string,
  title2: string,
  instructions: string,
  url1: string,
  url2: string,
  existingAttrs: { url1: ProductAttributes; url2: ProductAttributes } | null,
  fallbackReasonPrefix: string,
): MatchResult {
  const tAttr1 = extractAttributesFromTitle(title1, url1);
  const tAttr2 = extractAttributesFromTitle(title2, url2);

  const evalAttr1 = combineAttributesForEval(existingAttrs?.url1, tAttr1);
  const evalAttr2 = combineAttributesForEval(existingAttrs?.url2, tAttr2);
  const mergedAttrs = { url1: evalAttr1, url2: evalAttr2 };

  if (
    !isDescriptiveProductTitle(title1, evalAttr1) ||
    !isDescriptiveProductTitle(title2, evalAttr2)
  ) {
    return {
      verdict: "Not Verified",
      reason:
        `${fallbackReasonPrefix} Insufficient product title information to make a reliable comparison.`.trim(),
      attributes: mergedAttrs,
      matchMethod: "title",
    };
  }

  const ruleComparison = compareProducts(evalAttr1, evalAttr2, instructions);
  if (ruleComparison.verdict === "Wrong" || ruleComparison.verdict === "Correct") {
    return {
      verdict: ruleComparison.verdict,
      reason: `${fallbackReasonPrefix} ${ruleComparison.reason}`.trim(),
      attributes: mergedAttrs,
      matchMethod: "title",
    };
  }

  const modes = resolveFieldModes(instructions);
  const n1 = normalizeWords(title1);
  const n2 = normalizeWords(title2);
  const { jaccard, containment, shared } = tokenStats(title1, title2);

  // Check conflicting edition / generation / standalone model numbers (e.g. iPhone 15 vs iPhone 14)
  if (modes.model !== "ignore" && modes.size !== "ignore") {
    const nums1 = extractStandaloneNumbers(title1);
    const nums2 = extractStandaloneNumbers(title2);
    if (nums1.size > 0 && nums2.size > 0) {
      const onlyIn1 = [...nums1].filter((n) => !nums2.has(n));
      const onlyIn2 = [...nums2].filter((n) => !nums1.has(n));
      if (onlyIn1.length > 0 && onlyIn2.length > 0) {
        return {
          verdict: "Wrong",
          reason:
            `${fallbackReasonPrefix} Different products. Edition/model numbers differ (${onlyIn1.join(", ")} vs ${onlyIn2.join(", ")}) between "${title1.trim()}" and "${title2.trim()}".`.trim(),
          attributes: mergedAttrs,
          matchMethod: "title",
        };
      }
    }
  }

  if (n1 && n1 === n2) {
    return {
      verdict: "Correct",
      reason: `${fallbackReasonPrefix} Exact product title match ("${title1.trim()}").`.trim(),
      attributes: mergedAttrs,
      matchMethod: "title",
    };
  }

  if (
    jaccard >= 0.65 ||
    (containment >= 0.78 && shared >= 3) ||
    (containment >= 0.85 && shared >= 2)
  ) {
    const pct = Math.round(Math.max(jaccard, containment) * 100);
    return {
      verdict: "Correct",
      reason:
        `${fallbackReasonPrefix} Product titles match (${pct}% keyword match: "${title1.trim()}" vs "${title2.trim()}").`.trim(),
      attributes: mergedAttrs,
      matchMethod: "title",
    };
  }

  if (jaccard < 0.45 && containment < 0.65 && modes.type !== "ignore") {
    return {
      verdict: "Wrong",
      reason:
        `${fallbackReasonPrefix} Different products. Product titles describe different items ("${title1.trim()}" vs "${title2.trim()}").`.trim(),
      attributes: mergedAttrs,
      matchMethod: "title",
    };
  }

  return {
    verdict: "Not Verified",
    reason: `${fallbackReasonPrefix} ${ruleComparison.reason}`.trim(),
    attributes: mergedAttrs,
    matchMethod: "title",
  };
}
