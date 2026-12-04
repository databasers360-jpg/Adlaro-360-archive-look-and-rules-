export interface WebsiteIdentity {
  key: string;
  domain: string;
  label: string;
}

const KNOWN_RETAILER_LABELS: Record<string, string> = {
  amazon: "Amazon",
  walmart: "Walmart",
  target: "Target",
  bestbuy: "Best Buy",
  homedepot: "Home Depot",
  lowes: "Lowe's",
  staples: "Staples",
  costco: "Costco",
  ebay: "eBay",
  uline: "Uline",
  wayfair: "Wayfair",
  officedepot: "Office Depot",
  quill: "Quill",
  grainger: "Grainger",
  newegg: "Newegg",
  bhphotovideo: "B&H Photo",
  apple: "Apple",
  samsclub: "Sam's Club",
  macys: "Macy's",
  kohls: "Kohl's",
};

const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "com.au",
  "net.au",
  "co.in",
  "com.br",
  "com.mx",
  "co.jp",
  "co.nz",
  "co.za",
]);

const SUBDOMAIN_PREFIXES = new Set([
  "www",
  "m",
  "mobile",
  "shop",
  "store",
  "us",
  "en",
  "smile",
  "business",
]);

function titleCaseWord(s: string): string {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function extractDomainRoot(hostname: string): string {
  const parts = hostname.toLowerCase().split(".").filter(Boolean);
  while (parts.length > 2 && SUBDOMAIN_PREFIXES.has(parts[0] ?? "")) {
    parts.shift();
  }
  if (parts.length >= 3) {
    const tail2 = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (MULTI_PART_TLDS.has(tail2)) {
      return parts[parts.length - 3] ?? parts[0] ?? "";
    }
  }
  if (parts.length >= 2) {
    return parts[parts.length - 2] ?? parts[0] ?? "";
  }
  return parts[0] ?? "";
}

function prettyLabel(key: string, fallback: string): string {
  if (KNOWN_RETAILER_LABELS[key]) return KNOWN_RETAILER_LABELS[key]!;
  return fallback.trim() || titleCaseWord(key);
}

/**
 * Normalizes a project website URL or retailer name (e.g. "https://www.amazon.com/", "Amazon",
 * "walmart.com", "Best Buy") into a normalized identity without treating it as a single product URL.
 */
export function parseWebsiteIdentity(raw: string | undefined | null): WebsiteIdentity | null {
  const clean = (raw ?? "").trim();
  if (!clean) return null;

  // Handle URLs or domain-like inputs (e.g. "https://www.amazon.com/", "www.walmart.com", "target.com")
  const looksLikeDomainOrUrl =
    /^https?:\/\//i.test(clean) ||
    /^www\./i.test(clean) ||
    (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(clean) && !/\s/.test(clean));

  if (looksLikeDomainOrUrl) {
    const normalizedUrl = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    try {
      const parsed = new URL(normalizedUrl);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      const root = extractDomainRoot(host);
      const key = root.replace(/[^a-z0-9]/g, "");
      if (!key) return null;
      return {
        key,
        domain: host,
        label: prettyLabel(key, titleCaseWord(root)),
      };
    } catch {
      // Fall through to plain text retailer name parsing
    }
  }

  // Handle plain retailer names (e.g. "Amazon", "Best Buy", "The Home Depot")
  const key = clean
    .toLowerCase()
    .replace(/\b(?:the|inc|llc|corp|corporation|com|store|retail|marketplace)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
  if (!key) return null;

  return {
    key,
    domain: "",
    label: prettyLabel(key, clean),
  };
}

export function doesRecordMatchWebsite(
  projectWebsite: string | undefined | null,
  recordWebsite?: string | null,
  recordUrl?: string | null,
): boolean {
  const projectId = parseWebsiteIdentity(projectWebsite);
  if (!projectId) return false;

  const candidates = [parseWebsiteIdentity(recordWebsite), parseWebsiteIdentity(recordUrl)].filter(
    (x): x is WebsiteIdentity => x !== null,
  );

  for (const cand of candidates) {
    if (cand.key === projectId.key) return true;
    if (cand.domain && projectId.domain && cand.domain === projectId.domain) return true;
    if (
      cand.key.length >= 4 &&
      projectId.key.length >= 4 &&
      (cand.key.includes(projectId.key) || projectId.key.includes(cand.key))
    ) {
      return true;
    }
  }
  return false;
}

export function resolveWebsiteLabel(
  explicitWebsite?: string | null,
  productUrl?: string | null,
  fallbackWebsite?: string | null,
): string {
  const fromCell = parseWebsiteIdentity(explicitWebsite);
  if (fromCell) return fromCell.label;
  const fromUrl = parseWebsiteIdentity(productUrl);
  if (fromUrl) return fromUrl.label;
  const fromFallback = parseWebsiteIdentity(fallbackWebsite);
  if (fromFallback) return fromFallback.label;
  return "";
}
