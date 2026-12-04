import type { ProductAttributes, Verdict } from "./types";
import { resolveFieldModes, type RuleField, type RuleMode } from "./instruction-rules";

export interface Comparison {
  verdict: Verdict;
  reason: string;
}

type CheckResult = "agreed" | "conflict" | "skipped";

interface Ctx {
  modes: Record<RuleField, RuleMode>;
  agreed: string[];
  blockers: string[];
  notes: string[];
  identifierMatch: boolean;
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const containsEither = (x: string, y: string) => x === y || x.includes(y) || y.includes(x);
const canonicalColor = (s: string) => s.toLowerCase().replace("grey", "gray").trim();
const GENERIC_TYPE_WORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "office",
  "supplies",
  "products",
  "product",
  "accessories",
  "home",
]);
const sharesTypeWord = (x: string, y: string) => {
  const left = new Set(
    words(x)
      .split(" ")
      .filter((w) => w.length > 2 && !GENERIC_TYPE_WORDS.has(w)),
  );
  return words(y)
    .split(" ")
    .some((w) => left.has(w));
};

const CAPACITY_FACTORS: Array<[RegExp, number]> = [
  [/^gal(lons?)?$/, 3785.41],
  [/^ml$/, 1],
  [/^(l|liters?)$/, 1000],
  [/^(oz|ounces?)$/, 29.5735],
  [/^(qt|quarts?)$/, 946.353],
];

function normalizeCapacity(s: string): string {
  const m =
    /(\d+(?:\.\d+)?)\s*(gallons?|gal|oz|ounces?|liters?|l|ml|quarts?|qt|pounds?|lbs?)\b/i.exec(s);
  if (!m) return compact(s);
  const value = parseFloat(m[1] ?? "");
  const unit = (m[2] ?? "").toLowerCase();
  const factor = CAPACITY_FACTORS.find(([re]) => re.test(unit))?.[1];
  if (!factor) return `${value} ${unit}`;
  return `${Math.round((value * factor) / 10) * 10} ml`;
}

const NON_DESCRIPTIVE_NAME_TOKENS = new Set([
  "product",
  "item",
  "generic",
  "sample",
  "test",
  "untitled",
  "unknown",
  "na",
  "none",
]);

function normalizeNameWord(w: string): string {
  if (w === "grey") return "gray";
  if (w === "gallon" || w === "gallons" || w === "gals") return "gal";
  if (w === "ounce" || w === "ounces") return "oz";
  if (w === "quart" || w === "quarts") return "qt";
  if (w === "liter" || w === "liters" || w === "litre" || w === "litres") return "l";
  if (w === "pound" || w === "pounds" || w === "lbs") return "lb";
  return w;
}

function nameTokens(name: string): Set<string> {
  return new Set(
    words(name)
      .split(" ")
      .map(normalizeNameWord)
      .filter((w) => w.length > 1),
  );
}

function isDescriptiveName(name?: string): boolean {
  if (!name) return false;
  const specific = [...nameTokens(name)].filter((w) => !NON_DESCRIPTIVE_NAME_TOKENS.has(w));
  return specific.length >= 2;
}

function nameStats(
  a?: string,
  b?: string,
): { jaccard: number; containment: number; shared: number } {
  if (!a || !b) return { jaccard: 0, containment: 0, shared: 0 };
  const t1 = nameTokens(a);
  const t2 = nameTokens(b);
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

function recordConflict(ctx: Ctx, field: RuleField, detail: string) {
  const mode = ctx.modes[field];
  if (mode === "exact") ctx.blockers.push(detail);
  else if (mode === "similar") ctx.notes.push(detail);
}

function checkField(
  ctx: Ctx,
  field: RuleField,
  label: string,
  left: string | undefined,
  right: string | undefined,
  same: (x: string, y: string) => boolean,
  isIdentifier = false,
): CheckResult {
  if (!left || !right || ctx.modes[field] === "ignore") return "skipped";
  if (same(left, right)) {
    ctx.agreed.push(`${label} "${left}" matches "${right}"`);
    if (isIdentifier) ctx.identifierMatch = true;
    return "agreed";
  }
  recordConflict(ctx, field, `${label} differs (URL 1: "${left}", URL 2: "${right}")`);
  return "conflict";
}

function extractStandaloneEditionNumbers(name?: string): Set<string> {
  if (!name) return new Set();
  const splitUnits = name.replace(
    /\b(\d+(?:\.\d+)?)(gallons?|gals?|ounces?|oz|quarts?|qt|liters?|litres?|lbs?|pounds?|inch|inches|pk|pack|ct|gb|tb|mb)\b/gi,
    "$1 $2",
  );
  const tokens = words(splitUnits).split(" ").map(normalizeNameWord);
  const nums = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i] ?? "";
    if (!/^\d+(?:\.\d+)?$/.test(tok)) continue;
    const next = tokens[i + 1] ?? "";
    if (
      [
        "gal",
        "oz",
        "qt",
        "l",
        "ml",
        "lb",
        "in",
        "inch",
        "inches",
        "ft",
        "pack",
        "count",
        "gb",
        "tb",
        "mb",
      ].includes(next)
    ) {
      continue;
    }
    nums.add(tok);
  }
  return nums;
}

export function compareProducts(
  a1: ProductAttributes,
  a2: ProductAttributes,
  instructions: string,
): Comparison {
  const ctx: Ctx = {
    modes: resolveFieldModes(instructions),
    agreed: [],
    blockers: [],
    notes: [],
    identifierMatch: false,
  };

  checkField(ctx, "type", "Product type", a1.type, a2.type, sharesTypeWord);
  checkField(
    ctx,
    "model",
    "Manufacturer model",
    a1.model,
    a2.model,
    (x, y) => compact(x) === compact(y),
    true,
  );
  checkField(ctx, "upc", "UPC", a1.upc, a2.upc, (x, y) => compact(x) === compact(y), true);
  const brand = checkField(ctx, "brand", "Brand", a1.brand, a2.brand, (x, y) =>
    containsEither(words(x), words(y)),
  );
  checkField(
    ctx,
    "capacity",
    "Capacity",
    a1.capacity,
    a2.capacity,
    (x, y) => normalizeCapacity(x) === normalizeCapacity(y),
  );
  checkField(
    ctx,
    "color",
    "Color",
    a1.color,
    a2.color,
    (x, y) => canonicalColor(x) === canonicalColor(y),
  );
  checkField(ctx, "material", "Material", a1.material, a2.material, (x, y) =>
    containsEither(words(x), words(y)),
  );
  checkField(ctx, "wheels", "Wheels", a1.wheels, a2.wheels, (x, y) => words(x) === words(y));
  checkField(ctx, "pack", "Pack", a1.pack, a2.pack, (x, y) => words(x) === words(y));
  checkField(ctx, "size", "Size", a1.size, a2.size, (x, y) => words(x) === words(y));

  const wheeledInName = (n?: string) => /\bwheeled\b/i.test(n ?? "");
  if (a1.name && a2.name && wheeledInName(a1.name) !== wheeledInName(a2.name)) {
    const side = wheeledInName(a1.name) ? "URL 1" : "URL 2";
    recordConflict(
      ctx,
      "wheels",
      `Wheels configuration differs (the product name of ${side} says "Wheeled" and the other does not)`,
    );
  }

  // Check conflicting standalone edition/version numbers (e.g. iPhone 15 vs iPhone 14) before name matching
  let hasNumberConflict = false;
  if (!ctx.identifierMatch && ctx.modes.model !== "ignore" && ctx.modes.size !== "ignore") {
    const nums1 = extractStandaloneEditionNumbers(a1.name);
    const nums2 = extractStandaloneEditionNumbers(a2.name);
    if (nums1.size > 0 && nums2.size > 0) {
      const onlyIn1 = [...nums1].filter((n) => !nums2.has(n));
      const onlyIn2 = [...nums2].filter((n) => !nums1.has(n));
      if (onlyIn1.length > 0 && onlyIn2.length > 0) {
        hasNumberConflict = true;
        recordConflict(
          ctx,
          "model",
          `Model/edition numbers differ (URL 1: "${onlyIn1.join(", ")}", URL 2: "${onlyIn2.join(", ")}")`,
        );
      }
    }
  }

  const brandInTitle = (value: string | undefined, name: string | undefined) =>
    Boolean(value && name && words(name).includes(words(value)));
  const brandAgrees =
    brand === "agreed" ||
    (!a1.brand && brandInTitle(a2.brand, a1.name)) ||
    (!a2.brand && brandInTitle(a1.brand, a2.name));
  const { jaccard: sim, containment, shared } = nameStats(a1.name, a2.name);
  const descriptiveNames = isDescriptiveName(a1.name) && isDescriptiveName(a2.name);

  if (brandAgrees && ctx.modes.brand !== "ignore" && sim >= 0.5 && !hasNumberConflict) {
    ctx.identifierMatch = true;
  } else if (
    ctx.blockers.length === 0 &&
    !hasNumberConflict &&
    descriptiveNames &&
    (sim >= 0.72 ||
      (containment >= 0.78 && shared >= 3) ||
      (ctx.agreed.length >= 2 && sim >= 0.45) ||
      (brand === "agreed" && ctx.agreed.length >= 1 && sim >= 0.4))
  ) {
    ctx.agreed.push(`Product titles match closely ("${a1.name}" vs "${a2.name}")`);
    ctx.identifierMatch = true;
  }

  if (!ctx.identifierMatch && descriptiveNames && sim < 0.25 && containment < 0.5) {
    recordConflict(
      ctx,
      "type",
      `Product titles describe different items (URL 1: "${a1.name}", URL 2: "${a2.name}")`,
    );
  } else if (!ctx.identifierMatch && a1.name && a2.name && sim < 0.1) {
    recordConflict(
      ctx,
      "type",
      `Product titles describe different items (URL 1: "${a1.name}", URL 2: "${a2.name}")`,
    );
  }

  const evidence = ctx.agreed.length > 0 ? ctx.agreed.join("; ") : "no attributes could be matched";
  const notes =
    ctx.notes.length > 0
      ? ` Similar differences allowed by the matching instructions: ${ctx.notes.join("; ")}.`
      : "";

  if (ctx.blockers.length > 0) {
    return {
      verdict: "Wrong",
      reason: `Different products. ${ctx.blockers.join("; ")}. Evidence checked: ${evidence}.${notes}`,
    };
  }
  if (ctx.identifierMatch) {
    return {
      verdict: "Correct",
      reason: `Same product. Evidence: ${evidence}.${notes}`,
    };
  }
  return {
    verdict: "Not Verified",
    reason: `Not enough product detail to confirm the products are the same. No shared model number, UPC, or brand with a matching title was found. Evidence checked: ${evidence}.${notes}`,
  };
}
