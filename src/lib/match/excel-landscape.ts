import { doesRecordMatchWebsite, parseWebsiteIdentity, resolveWebsiteLabel } from "./website";

export interface ComparisonPair {
  /** Zero-based row index in the original sheet where the result should be written. */
  r: number;
  seedRowIndex: number;
  clusterRowIndex: number;
  cdUrl: string;
  clusterUrl: string;
  cdTitle: string;
  clusterTitle: string;
  accountId?: string | undefined;
  seedWebsite?: string | undefined;
  competitorWebsite?: string | undefined;
  existingFeedback?: string | undefined;
}

export interface ParsedLandscapeSheet {
  layout: "landscape-sections" | "side-by-side";
  sheetName?: string | undefined;
  headers: string[];
  rawRows: string[][];
  maxCols: number;
  headerRowIndex: number;
  rows: ComparisonPair[];
  seedCount: number;
  clusterCount: number;
}

export interface ExportResultEntry {
  accountId?: string | undefined;
  seedWebsite?: string | undefined;
  seedTitle?: string | undefined;
  seedUrl?: string | undefined;
  competitorWebsite?: string | undefined;
  competitorTitle?: string | undefined;
  competitorUrl?: string | undefined;
  verdict?: "Correct" | "Wrong" | "Not Verified" | "Pending" | undefined;
  resultLabel: string;
  shortReason?: string | undefined;
  methodLabel: string;
  matchingReason: string;
  feedback: string;
}

export interface ExportSummaryInfo {
  projectName?: string | undefined;
  projectWebsite?: string | undefined;
  totalProcessed: number;
  correctMatches: number;
  wrongMatches: number;
  unverifiedProducts: number;
  correctPct: number;
  wrongPct: number;
  unverifiedPct: number;
  qualityPct: number;
}

interface ProductRecord {
  rowIndex: number;
  url: string;
  title: string;
  groupKey: string;
  accountId: string;
  website: string;
  feedback: string;
}

interface SectionColumns {
  urlCol: number;
  titleCol: number;
  groupCol: number;
  accountCol: number;
  websiteCol: number;
  feedbackCol: number;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

export function isUrlCell(raw: unknown): boolean {
  const s = cellText(raw);
  if (!s) return false;
  if (/^https?:\/\/[^\s/$.?#].\S*$/i.test(s)) {
    try {
      const parsed = new URL(s);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }
  if (/^www\.[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(s)) {
    return true;
  }
  return false;
}

export function normalizeUrlCell(raw: unknown): string {
  const s = cellText(raw);
  if (!s || isMissingUrlPlaceholder(s)) return "";
  if (/^www\.[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(s)) {
    return `https://${s}`;
  }
  return isUrlCell(s) ? s : "";
}

function isMissingUrlPlaceholder(s: string): boolean {
  return /^(?:-|—|n\/?a|none|null|unavailable|missing|no\s*url|not\s*available)$/i.test(s.trim());
}

function isBlankRow(row: string[]): boolean {
  return row.every((c) => c === "");
}

function isSeedSectionMarker(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return /^(?:(?:seed|reference|ref)(?:\s+(?:products?|items?|urls?|titles?|list|records?|section|data))?|cd\s+products?)\s*:?$/.test(
    lower,
  );
}

function isClusterSectionMarker(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower || lower === "match result") return false;
  return /^(?:(?:cluster|matched|candidate|comparison|competitor)(?:\s+(?:products?|items?|urls?|titles?|list|records?|section|data))?)\s*:?$/.test(
    lower,
  );
}

function isSeedUrlHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("title") || lower.includes("name")) return false;
  return (
    lower === "cd url" ||
    lower === "seed url" ||
    lower === "seed product url" ||
    lower === "reference url" ||
    lower === "reference product url" ||
    lower === "url 1" ||
    lower === "product url 1" ||
    lower === "product 1 url" ||
    lower === "side 1 url" ||
    lower === "url a" ||
    /\b(?:cd|seed|reference|ref|source|base|original)\s*(?:product\s*)?(?:url|link)\b/i.test(lower)
  );
}

function isClusterUrlHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("title") || lower.includes("name")) return false;
  return (
    lower === "cluster url" ||
    lower === "cluster product url" ||
    lower === "competitor url" ||
    lower === "competitor product url" ||
    lower === "opposite url" ||
    lower === "matched url" ||
    lower === "matched product url" ||
    lower === "comparison url" ||
    lower === "candidate url" ||
    lower === "url 2" ||
    lower === "product url 2" ||
    lower === "product 2 url" ||
    lower === "side 2 url" ||
    lower === "url b" ||
    /\b(?:cluster|competitor|matched|match|comparison|compare|candidate|target|opposite)\s*(?:product\s*)?(?:url|link)\b/i.test(
      lower,
    )
  );
}

function isGenericUrlHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("title") || lower.includes("name")) return false;
  return /^(?:(?:product|item|side|retailer|store)?\s*(?:[12ab]\s*)?(?:url|link|href)|(?:web|page)\s*url)$/i.test(
    lower,
  );
}

function isAnyUrlHeader(text: string): boolean {
  return isSeedUrlHeader(text) || isClusterUrlHeader(text) || isGenericUrlHeader(text);
}

function isSeedTitleHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("url") || lower.includes("link") || lower.includes("href")) return false;
  return (
    /\b(?:cd|seed|reference|ref|source|base|original)\s*(?:product\s*|item\s*)?(?:title|name)\b/i.test(
      lower,
    ) || /^(?:product\s*)?(?:title|name)\s*(?:1|a)$/i.test(lower)
  );
}

function isClusterTitleHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("url") || lower.includes("link") || lower.includes("href")) return false;
  return (
    /\b(?:cluster|competitor|matched|match|comparison|compare|candidate|target|opposite)\s*(?:product\s*|item\s*)?(?:title|name)\b/i.test(
      lower,
    ) || /^(?:product\s*)?(?:title|name)\s*(?:2|b)$/i.test(lower)
  );
}

function isTitleHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("url") || lower.includes("link") || lower.includes("href")) return false;
  return (
    isSeedTitleHeader(lower) ||
    isClusterTitleHeader(lower) ||
    /\b(?:seed|cluster|competitor|cd|product|item|reference|ref|matched|match|candidate|comparison|side\s*[12ab]?)?\s*(?:product\s*)?(?:title|name)(?:\s*[12ab])?\b/i.test(
      lower,
    ) ||
    lower === "description"
  );
}

function isAccountHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /^(?:account(?:\s*id|\s*number|\s*code|\s*no\.?|\s*#)?|acct(?:\s*id)?|client(?:\s*id)?|customer(?:\s*id)?)$/i.test(
    lower,
  );
}

function isSeedWebsiteHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower || lower.includes("url") || lower.includes("title") || lower.includes("name")) {
    return false;
  }
  return (
    /\b(?:seed|reference|ref|cd|source|base|primary|side\s*1)\s*(?:website|web\s*site|site|retailer|store|vendor|merchant|domain)\b/i.test(
      lower,
    ) || /^(?:website|web\s*site|site|retailer|store)\s*(?:1|a)$/i.test(lower)
  );
}

function isClusterWebsiteHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower || lower.includes("url") || lower.includes("title") || lower.includes("name")) {
    return false;
  }
  return (
    /\b(?:cluster|competitor|comp|matched|match|target|candidate|comparison|opposite|side\s*2)\s*(?:website|web\s*site|site|retailer|store|vendor|merchant|domain)\b/i.test(
      lower,
    ) || /^(?:website|web\s*site|site|retailer|store)\s*(?:2|b)$/i.test(lower)
  );
}

function isGenericWebsiteHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower || lower.includes("url") || lower.includes("title") || lower.includes("name")) {
    return false;
  }
  return /^(?:website|web\s*site|site|retailer|store|vendor|merchant|channel|marketplace|platform|source\s*(?:website|site|retailer))(?:\s*name)?$/i.test(
    lower,
  );
}

function isAnyWebsiteHeader(text: string): boolean {
  return isSeedWebsiteHeader(text) || isClusterWebsiteHeader(text) || isGenericWebsiteHeader(text);
}

function isGroupHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /^(?:group|group\s*id|seed\s*id|cluster\s*id|pair\s*id|set\s*id|batch|id|ref|reference\s*id)$/i.test(
    lower,
  );
}

function isRoleHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /^(?:section|role|type|record\s*type|kind|bucket)$/i.test(lower);
}

function isFeedbackHeader(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /^(?:(?:qa|review|reviewer|match|product)?\s*feedback|comments?|reviewer\s*notes?)$/i.test(
    lower,
  );
}

function isHeaderLikeRow(row: string[]): boolean {
  let hits = 0;
  for (const cell of row) {
    if (!cell) continue;
    if (isUrlCell(cell)) return false;
    if (
      isAnyUrlHeader(cell) ||
      isTitleHeader(cell) ||
      isGroupHeader(cell) ||
      isRoleHeader(cell) ||
      isAccountHeader(cell) ||
      isAnyWebsiteHeader(cell) ||
      isFeedbackHeader(cell)
    ) {
      hits++;
    }
  }
  return hits >= 1;
}

function classifyBannerRow(row: string[]): "seed" | "cluster" | null {
  const nonEmpty = row.filter(Boolean);
  if (nonEmpty.length === 0) return null;
  if (row.some((c) => isUrlCell(c))) return null;

  let hasSeedMarker = false;
  let hasClusterMarker = false;
  let hasHeaderCol = false;

  for (const cell of nonEmpty) {
    if (isSeedSectionMarker(cell) || isSeedUrlHeader(cell)) hasSeedMarker = true;
    if (isClusterSectionMarker(cell) || isClusterUrlHeader(cell)) hasClusterMarker = true;
    if (isAnyUrlHeader(cell) || isTitleHeader(cell)) hasHeaderCol = true;
  }

  if (hasSeedMarker && !hasClusterMarker) return "seed";
  if (hasClusterMarker && !hasSeedMarker) return "cluster";
  if (nonEmpty.length <= 2 && !hasHeaderCol) {
    const joined = nonEmpty.join(" ").toLowerCase();
    if (joined !== "match result") {
      if (/\b(?:seed|reference)\b/.test(joined) && !/\b(?:cluster|matched)\b/.test(joined)) {
        return "seed";
      }
      if (
        /\b(?:cluster|matched|competitor)\b/.test(joined) &&
        !/\b(?:seed|reference)\b/.test(joined)
      ) {
        return "cluster";
      }
    }
  }
  return null;
}

function isLikelyDescriptiveText(cell: string): boolean {
  if (!cell || isUrlCell(cell) || isMissingUrlPlaceholder(cell)) return false;
  if (isSeedSectionMarker(cell) || isClusterSectionMarker(cell)) return false;
  if (/^[\d.,\s$%-]+$/.test(cell)) return false;
  return /[a-z]{2,}/i.test(cell);
}

function scoreTitleColumnCandidate(
  rows: string[][],
  col: number,
  headerRow: string[] | null,
  excludedCols: Set<number>,
): number {
  if (col < 0 || excludedCols.has(col)) return -1;
  const header = headerRow?.[col] ?? "";
  if (
    header &&
    (isAnyUrlHeader(header) ||
      isGroupHeader(header) ||
      isRoleHeader(header) ||
      isAccountHeader(header) ||
      isAnyWebsiteHeader(header) ||
      isFeedbackHeader(header))
  ) {
    return -1;
  }
  let score = 0;
  if (header && isTitleHeader(header)) score += 100;
  let textHits = 0;
  let totalLen = 0;
  let urlHits = 0;
  for (const row of rows) {
    const val = row[col] ?? "";
    if (!val) continue;
    if (isUrlCell(val)) {
      urlHits++;
      continue;
    }
    if (isLikelyDescriptiveText(val)) {
      textHits++;
      totalLen += val.length;
    }
  }
  if (urlHits > textHits) return -1;
  score += textHits * 10 + Math.min(totalLen / Math.max(textHits, 1), 40) * 0.25;
  return textHits > 0 || (header && isTitleHeader(header)) ? score : 0;
}

function detectAdjacentTitleColumn(
  rows: string[][],
  urlCol: number,
  headerRow: string[] | null,
  maxCols: number,
  excludedCols: Set<number> = new Set(),
): number {
  if (urlCol < 0) return -1;
  const right = urlCol + 1 < maxCols ? urlCol + 1 : -1;
  const left = urlCol - 1 >= 0 ? urlCol - 1 : -1;

  const rightScore =
    right >= 0 ? scoreTitleColumnCandidate(rows, right, headerRow, excludedCols) : -1;
  const leftScore = left >= 0 ? scoreTitleColumnCandidate(rows, left, headerRow, excludedCols) : -1;

  if (rightScore <= 0 && leftScore <= 0) {
    if (right >= 0 && !excludedCols.has(right)) return right;
    if (left >= 0 && !excludedCols.has(left)) return left;
    return -1;
  }
  return rightScore >= leftScore ? right : left;
}

function findNamedTitleColumn(
  header: string[],
  urlCol: number,
  matcher: (cell: string) => boolean,
  excludedCols: Set<number>,
): number {
  const candidates: number[] = [];
  header.forEach((cell, c) => {
    if (!excludedCols.has(c) && matcher(cell)) candidates.push(c);
  });
  if (candidates.length === 0) return -1;
  candidates.sort((a, b) => Math.abs(a - urlCol) - Math.abs(b - urlCol));
  return candidates[0]!;
}

function findNearestWebsiteColumn(
  header: string[],
  anchorCol: number,
  preferredMatcher: (cell: string) => boolean,
  excludedCols: Set<number>,
): number {
  const preferred: number[] = [];
  header.forEach((cell, c) => {
    if (!excludedCols.has(c) && preferredMatcher(cell)) preferred.push(c);
  });
  if (preferred.length > 0) {
    if (anchorCol >= 0) {
      preferred.sort((a, b) => Math.abs(a - anchorCol) - Math.abs(b - anchorCol));
    }
    return preferred[0]!;
  }
  return -1;
}

interface SideMapping {
  urlCol: number;
  titleCol: number;
  websiteCol: number;
}

function detectGenericSideBySide(
  rawRows: string[][],
  maxCols: number,
  projectWebsite?: string,
): ParsedLandscapeSheet | null {
  const projectWebId = parseWebsiteIdentity(projectWebsite);

  for (let hIdx = 0; hIdx < Math.min(rawRows.length, 20); hIdx++) {
    const header = rawRows[hIdx] ?? [];
    const urlCols: number[] = [];
    const titleCols: number[] = [];
    const websiteCols: number[] = [];

    header.forEach((cell, c) => {
      if (isAnyUrlHeader(cell)) urlCols.push(c);
      else if (isTitleHeader(cell)) titleCols.push(c);
      else if (isAnyWebsiteHeader(cell)) websiteCols.push(c);
    });

    // Need either >= 2 URL columns OR >= 2 Title/Website product sides
    const hasTwoUrlSides = urlCols.length >= 2;
    const hasTwoTitleSides = titleCols.length >= 2;
    if (!hasTwoUrlSides && !hasTwoTitleSides) continue;

    const dataRows = rawRows.slice(hIdx + 1);
    const accountCol = header.findIndex((cell) => isAccountHeader(cell));
    const feedbackCol = header.findIndex((cell) => isFeedbackHeader(cell));

    const side1UrlCol = urlCols[0] ?? -1;
    const side2UrlCol = urlCols[1] ?? -1;

    const excludedBase = new Set<number>([
      ...urlCols,
      ...websiteCols,
      ...(accountCol >= 0 ? [accountCol] : []),
      ...(feedbackCol >= 0 ? [feedbackCol] : []),
    ]);

    let side1TitleCol =
      titleCols.length >= 2
        ? titleCols[0]!
        : side1UrlCol >= 0
          ? detectAdjacentTitleColumn(dataRows, side1UrlCol, header, maxCols, excludedBase)
          : (titleCols[0] ?? -1);

    const excludedForSide2 = new Set<number>([
      ...excludedBase,
      ...(side1TitleCol >= 0 ? [side1TitleCol] : []),
    ]);

    let side2TitleCol =
      titleCols.length >= 2
        ? titleCols[1]!
        : side2UrlCol >= 0
          ? detectAdjacentTitleColumn(dataRows, side2UrlCol, header, maxCols, excludedForSide2)
          : -1;

    // Pair titles nearest to each URL if multiple exist in arbitrary order
    if (hasTwoUrlSides && hasTwoTitleSides) {
      side1TitleCol = titleCols.reduce(
        (best, c) =>
          best === -1 || Math.abs(c - side1UrlCol) < Math.abs(best - side1UrlCol) ? c : best,
        -1,
      );
      side2TitleCol = titleCols
        .filter((c) => c !== side1TitleCol)
        .reduce(
          (best, c) =>
            best === -1 || Math.abs(c - side2UrlCol) < Math.abs(best - side2UrlCol) ? c : best,
          -1,
        );
    }

    const side1Anchor = side1UrlCol >= 0 ? side1UrlCol : side1TitleCol;
    const side2Anchor = side2UrlCol >= 0 ? side2UrlCol : side2TitleCol;

    let side1WebsiteCol = -1;
    let side2WebsiteCol = -1;
    if (websiteCols.length >= 2) {
      side1WebsiteCol = websiteCols.reduce(
        (best, c) =>
          best === -1 || Math.abs(c - side1Anchor) < Math.abs(best - side1Anchor) ? c : best,
        -1,
      );
      side2WebsiteCol = websiteCols
        .filter((c) => c !== side1WebsiteCol)
        .reduce(
          (best, c) =>
            best === -1 || Math.abs(c - side2Anchor) < Math.abs(best - side2Anchor) ? c : best,
          -1,
        );
    } else if (websiteCols.length === 1) {
      const onlyW = websiteCols[0]!;
      if (Math.abs(onlyW - side1Anchor) <= Math.abs(onlyW - side2Anchor)) {
        side1WebsiteCol = onlyW;
      } else {
        side2WebsiteCol = onlyW;
      }
    }

    const side1: SideMapping = {
      urlCol: side1UrlCol,
      titleCol: side1TitleCol,
      websiteCol: side1WebsiteCol,
    };
    const side2: SideMapping = {
      urlCol: side2UrlCol,
      titleCol: side2TitleCol,
      websiteCol: side2WebsiteCol,
    };

    interface CandidateRow {
      r: number;
      accountId: string;
      existingFeedback: string;
      s1Url: string;
      s1Title: string;
      s1Web: string;
      s2Url: string;
      s2Title: string;
      s2Web: string;
      s1Matches: boolean;
      s2Matches: boolean;
    }

    const candidates: CandidateRow[] = [];
    for (let r = hIdx + 1; r < rawRows.length; r++) {
      const row = rawRows[r] ?? [];
      if (isBlankRow(row)) continue;

      const s1Url = side1.urlCol >= 0 ? normalizeUrlCell(row[side1.urlCol]) : "";
      const s2Url = side2.urlCol >= 0 ? normalizeUrlCell(row[side2.urlCol]) : "";
      const s1Title = side1.titleCol >= 0 ? cellText(row[side1.titleCol]) : "";
      const s2Title = side2.titleCol >= 0 ? cellText(row[side2.titleCol]) : "";
      const s1WebRaw = side1.websiteCol >= 0 ? cellText(row[side1.websiteCol]) : "";
      const s2WebRaw = side2.websiteCol >= 0 ? cellText(row[side2.websiteCol]) : "";

      if (!s1Url && !s2Url && !s1Title && !s2Title) continue;

      const accountId = accountCol >= 0 ? cellText(row[accountCol]) : "";
      const existingFeedback = feedbackCol >= 0 ? cellText(row[feedbackCol]) : "";

      const s1Matches = projectWebId
        ? doesRecordMatchWebsite(projectWebsite, s1WebRaw, s1Url)
        : false;
      const s2Matches = projectWebId
        ? doesRecordMatchWebsite(projectWebsite, s2WebRaw, s2Url)
        : false;

      candidates.push({
        r,
        accountId,
        existingFeedback,
        s1Url,
        s1Title,
        s1Web: s1WebRaw,
        s2Url,
        s2Title,
        s2Web: s2WebRaw,
        s1Matches,
        s2Matches,
      });
    }

    if (candidates.length === 0) continue;

    const anyWebsiteMatchedProject = candidates.some((c) => c.s1Matches || c.s2Matches);
    const anyExplicitRetailerData = candidates.some(
      (c) => Boolean(c.s1Web || c.s2Web) || (Boolean(c.s1Url) && Boolean(c.s2Url)),
    );

    const pairs: ComparisonPair[] = [];
    for (const c of candidates) {
      let seedIsFirst = true;

      if (projectWebId) {
        if (c.s1Matches && !c.s2Matches) {
          seedIsFirst = true;
        } else if (c.s2Matches && !c.s1Matches) {
          seedIsFirst = false;
        } else if (c.s1Matches && c.s2Matches) {
          seedIsFirst = true;
        } else if (anyWebsiteMatchedProject) {
          // Rows in the same Competitor Sheet that do not contain the Project's Seed website are excluded
          continue;
        } else if (c.s1Web || c.s2Web) {
          // Sheet explicitly names websites (e.g. Walmart vs Target) and none match the Project Website
          continue;
        } else if (anyExplicitRetailerData && projectWebId.domain) {
          // If URLs are from unrelated known domains when projectWebsite is a specific retailer, skip non-matching rows
          const u1Id = parseWebsiteIdentity(c.s1Url);
          const u2Id = parseWebsiteIdentity(c.s2Url);
          if ((u1Id || u2Id) && c.s1Web === "" && c.s2Web === "") {
            // Keep generic sheets with no explicit website columns when zero rows matched projectWebsite
            seedIsFirst = true;
          }
        }
      }

      const cdUrl = seedIsFirst ? c.s1Url : c.s2Url;
      const cdTitle = seedIsFirst ? c.s1Title : c.s2Title;
      const cdWebRaw = seedIsFirst ? c.s1Web : c.s2Web;
      const clusterUrl = seedIsFirst ? c.s2Url : c.s1Url;
      const clusterTitle = seedIsFirst ? c.s2Title : c.s1Title;
      const clusterWebRaw = seedIsFirst ? c.s2Web : c.s1Web;

      const seedWebsite = resolveWebsiteLabel(cdWebRaw, cdUrl, projectWebsite);
      const competitorWebsite = resolveWebsiteLabel(clusterWebRaw, clusterUrl);

      pairs.push({
        r: c.r,
        seedRowIndex: c.r,
        clusterRowIndex: c.r,
        cdUrl,
        clusterUrl,
        cdTitle,
        clusterTitle,
        ...(c.accountId ? { accountId: c.accountId } : {}),
        ...(seedWebsite ? { seedWebsite } : {}),
        ...(competitorWebsite ? { competitorWebsite } : {}),
        ...(c.existingFeedback ? { existingFeedback: c.existingFeedback } : {}),
      });
    }

    return {
      layout: "side-by-side",
      headers: header,
      rawRows,
      maxCols,
      headerRowIndex: hIdx,
      rows: pairs,
      seedCount: pairs.length,
      clusterCount: pairs.length,
    };
  }

  return null;
}

function detectSideBySideSheet(
  rawRows: string[][],
  maxCols: number,
  projectWebsite?: string,
): ParsedLandscapeSheet | null {
  for (let hIdx = 0; hIdx < Math.min(rawRows.length, 20); hIdx++) {
    const header = rawRows[hIdx] ?? [];
    const seedUrlCols: number[] = [];
    const clusterUrlCols: number[] = [];

    header.forEach((cell, c) => {
      if (isSeedUrlHeader(cell)) seedUrlCols.push(c);
      else if (isClusterUrlHeader(cell)) clusterUrlCols.push(c);
    });

    if (seedUrlCols.length === 0 || clusterUrlCols.length === 0) continue;

    const dataRows = rawRows.slice(hIdx + 1);
    const seedUrlCol = seedUrlCols[0]!;
    const accountCol = header.findIndex((cell) => isAccountHeader(cell));
    const feedbackCol = header.findIndex((cell) => isFeedbackHeader(cell));
    const clusterTitleColsAll = new Set<number>();
    header.forEach((cell, c) => {
      if (isClusterTitleHeader(cell)) clusterTitleColsAll.add(c);
    });
    const websiteColsAll = new Set<number>();
    header.forEach((cell, c) => {
      if (isAnyWebsiteHeader(cell)) websiteColsAll.add(c);
    });

    const excludedForSeed = new Set<number>([
      ...clusterUrlCols,
      seedUrlCol,
      ...clusterTitleColsAll,
      ...websiteColsAll,
      ...(accountCol >= 0 ? [accountCol] : []),
      ...(feedbackCol >= 0 ? [feedbackCol] : []),
    ]);
    const explicitSeedTitle = findNamedTitleColumn(
      header,
      seedUrlCol,
      isSeedTitleHeader,
      excludedForSeed,
    );
    const seedTitleCol =
      explicitSeedTitle >= 0
        ? explicitSeedTitle
        : detectAdjacentTitleColumn(dataRows, seedUrlCol, header, maxCols, excludedForSeed);

    const seedWebsiteCol = findNearestWebsiteColumn(
      header,
      seedUrlCol,
      (cell) => isSeedWebsiteHeader(cell) || isGenericWebsiteHeader(cell),
      new Set([...clusterUrlCols, ...(feedbackCol >= 0 ? [feedbackCol] : [])]),
    );

    const clusterMappings = clusterUrlCols.map((cUrlCol) => {
      const excluded = new Set<number>([
        seedUrlCol,
        ...(seedTitleCol >= 0 ? [seedTitleCol] : []),
        ...clusterUrlCols,
        ...websiteColsAll,
        ...(accountCol >= 0 ? [accountCol] : []),
        ...(feedbackCol >= 0 ? [feedbackCol] : []),
      ]);
      const explicitClusterTitle = findNamedTitleColumn(
        header,
        cUrlCol,
        isClusterTitleHeader,
        excluded,
      );
      const cTitleCol =
        explicitClusterTitle >= 0
          ? explicitClusterTitle
          : detectAdjacentTitleColumn(dataRows, cUrlCol, header, maxCols, excluded);

      const cWebsiteCol = findNearestWebsiteColumn(
        header,
        cUrlCol,
        (cell) => isClusterWebsiteHeader(cell) || isGenericWebsiteHeader(cell),
        new Set([
          seedUrlCol,
          ...(seedWebsiteCol >= 0 ? [seedWebsiteCol] : []),
          ...(feedbackCol >= 0 ? [feedbackCol] : []),
        ]),
      );

      return { urlCol: cUrlCol, titleCol: cTitleCol, websiteCol: cWebsiteCol };
    });

    interface RawSidePair {
      r: number;
      accountId: string;
      existingFeedback: string;
      s1Url: string;
      s1Title: string;
      s1Web: string;
      s2Url: string;
      s2Title: string;
      s2Web: string;
      s1Matches: boolean;
      s2Matches: boolean;
    }

    const candidates: RawSidePair[] = [];
    const seen = new Set<string>();
    const projectWebId = parseWebsiteIdentity(projectWebsite);

    for (let r = hIdx + 1; r < rawRows.length; r++) {
      const row = rawRows[r] ?? [];
      if (isBlankRow(row)) continue;
      const s1Url = normalizeUrlCell(row[seedUrlCol]);
      const rawS1Url = cellText(row[seedUrlCol]);
      const s1Title = seedTitleCol >= 0 ? cellText(row[seedTitleCol]) : "";
      const s1WebRaw = seedWebsiteCol >= 0 ? cellText(row[seedWebsiteCol]) : "";
      const accountId = accountCol >= 0 ? cellText(row[accountCol]) : "";
      const existingFeedback = feedbackCol >= 0 ? cellText(row[feedbackCol]) : "";

      for (const mapping of clusterMappings) {
        const s2Url = normalizeUrlCell(row[mapping.urlCol]);
        const rawS2Url = cellText(row[mapping.urlCol]);
        const s2Title = mapping.titleCol >= 0 ? cellText(row[mapping.titleCol]) : "";
        const s2WebRaw = mapping.websiteCol >= 0 ? cellText(row[mapping.websiteCol]) : "";
        if (!rawS1Url && !rawS2Url && !s1Title && !s2Title) continue;

        const key = `${r}::${mapping.urlCol}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const s1Matches = projectWebId
          ? doesRecordMatchWebsite(projectWebsite, s1WebRaw, s1Url)
          : false;
        const s2Matches = projectWebId
          ? doesRecordMatchWebsite(projectWebsite, s2WebRaw, s2Url)
          : false;

        candidates.push({
          r,
          accountId,
          existingFeedback,
          s1Url,
          s1Title,
          s1Web: s1WebRaw,
          s2Url,
          s2Title,
          s2Web: s2WebRaw,
          s1Matches,
          s2Matches,
        });
      }
    }

    if (candidates.length === 0) continue;

    const anyWebsiteMatchedProject = candidates.some((c) => c.s1Matches || c.s2Matches);
    const pairs: ComparisonPair[] = [];

    for (const c of candidates) {
      let flipToProjectSeed = false;
      if (projectWebId) {
        if (c.s1Matches) {
          flipToProjectSeed = false;
        } else if (c.s2Matches) {
          flipToProjectSeed = true;
        } else if (anyWebsiteMatchedProject || c.s1Web || c.s2Web) {
          continue;
        }
      }

      const cdUrl = flipToProjectSeed ? c.s2Url : c.s1Url;
      const cdTitle = flipToProjectSeed ? c.s2Title : c.s1Title;
      const cdWebRaw = flipToProjectSeed ? c.s2Web : c.s1Web;
      const clusterUrl = flipToProjectSeed ? c.s1Url : c.s2Url;
      const clusterTitle = flipToProjectSeed ? c.s1Title : c.s2Title;
      const clusterWebRaw = flipToProjectSeed ? c.s1Web : c.s2Web;

      const seedWebsite = resolveWebsiteLabel(cdWebRaw, cdUrl, projectWebsite);
      const competitorWebsite = resolveWebsiteLabel(clusterWebRaw, clusterUrl);

      pairs.push({
        r: c.r,
        seedRowIndex: c.r,
        clusterRowIndex: c.r,
        cdUrl,
        clusterUrl,
        cdTitle,
        clusterTitle,
        ...(c.accountId ? { accountId: c.accountId } : {}),
        ...(seedWebsite ? { seedWebsite } : {}),
        ...(competitorWebsite ? { competitorWebsite } : {}),
        ...(c.existingFeedback ? { existingFeedback: c.existingFeedback } : {}),
      });
    }

    return {
      layout: "side-by-side",
      headers: header,
      rawRows,
      maxCols,
      headerRowIndex: hIdx,
      rows: pairs,
      seedCount: pairs.length,
      clusterCount: pairs.length,
    };
  }

  return detectGenericSideBySide(rawRows, maxCols, projectWebsite);
}

function detectSectionColumns(
  rows: string[][],
  headerRow: string[] | null,
  maxCols: number,
): SectionColumns {
  let urlCol = -1;
  let titleCol = -1;
  let groupCol = -1;
  let accountCol = -1;
  let websiteCol = -1;
  let feedbackCol = -1;

  if (headerRow) {
    headerRow.forEach((cell, c) => {
      if (urlCol === -1 && isAnyUrlHeader(cell)) urlCol = c;
      if (accountCol === -1 && isAccountHeader(cell)) accountCol = c;
      if (websiteCol === -1 && isAnyWebsiteHeader(cell)) websiteCol = c;
      if (groupCol === -1 && isGroupHeader(cell)) groupCol = c;
      if (feedbackCol === -1 && isFeedbackHeader(cell)) feedbackCol = c;
    });
  }

  if (urlCol === -1) {
    let bestUrlCount = 0;
    for (let c = 0; c < maxCols; c++) {
      let count = 0;
      for (const row of rows) {
        if (isUrlCell(row[c])) count++;
      }
      if (count > bestUrlCount) {
        bestUrlCount = count;
        urlCol = c;
      }
    }
  }

  const excluded = new Set<number>();
  if (urlCol >= 0) excluded.add(urlCol);
  if (groupCol >= 0) excluded.add(groupCol);
  if (accountCol >= 0) excluded.add(accountCol);
  if (websiteCol >= 0) excluded.add(websiteCol);
  if (feedbackCol >= 0) excluded.add(feedbackCol);

  if (urlCol >= 0) {
    titleCol = detectAdjacentTitleColumn(rows, urlCol, headerRow, maxCols, excluded);
  } else if (headerRow) {
    headerRow.forEach((cell, c) => {
      if (titleCol === -1 && isTitleHeader(cell) && !excluded.has(c)) {
        titleCol = c;
      }
    });
  }

  if (titleCol === -1) {
    let bestScore = 0;
    for (let c = 0; c < maxCols; c++) {
      const s = scoreTitleColumnCandidate(rows, c, headerRow, excluded);
      if (s > bestScore) {
        bestScore = s;
        titleCol = c;
      }
    }
  }

  return { urlCol, titleCol, groupCol, accountCol, websiteCol, feedbackCol };
}

function extractRecordFromRow(
  row: string[],
  rowIndex: number,
  cols: SectionColumns,
  maxCols: number,
): ProductRecord | null {
  if (isBlankRow(row)) return null;

  let url = cols.urlCol >= 0 ? normalizeUrlCell(row[cols.urlCol]) : "";
  const rawUrlText = cols.urlCol >= 0 ? cellText(row[cols.urlCol]) : "";
  let title = cols.titleCol >= 0 ? cellText(row[cols.titleCol]) : "";

  if (!url && !title) {
    for (let c = 0; c < maxCols; c++) {
      if (isUrlCell(row[c])) {
        url = normalizeUrlCell(row[c]);
        const adjCol = detectAdjacentTitleColumn([row], c, null, maxCols, new Set([c]));
        if (adjCol >= 0) title = cellText(row[adjCol]);
        break;
      }
    }
  } else if (!url && rawUrlText && !isMissingUrlPlaceholder(rawUrlText)) {
    for (let c = 0; c < maxCols; c++) {
      if (c === cols.titleCol) continue;
      if (isUrlCell(row[c])) {
        url = normalizeUrlCell(row[c]);
        if (!title) {
          const adjCol = detectAdjacentTitleColumn([row], c, null, maxCols, new Set([c]));
          if (adjCol >= 0) title = cellText(row[adjCol]);
        }
        break;
      }
    }
  }

  if (!url && !title) return null;
  const accountId = cols.accountCol >= 0 ? cellText(row[cols.accountCol]) : "";
  const groupKey = cols.groupCol >= 0 ? cellText(row[cols.groupCol]).toLowerCase() : "";
  const website = cols.websiteCol >= 0 ? cellText(row[cols.websiteCol]) : "";
  const feedback = cols.feedbackCol >= 0 ? cellText(row[cols.feedbackCol]) : "";
  return { rowIndex, url, title, groupKey, accountId, website, feedback };
}

interface RawGroup {
  seedHeader: string[] | null;
  seedHeaderIndex: number;
  seedRows: Array<{ rowIndex: number; cells: string[] }>;
  clusterHeader: string[] | null;
  clusterHeaderIndex: number;
  clusterRows: Array<{ rowIndex: number; cells: string[] }>;
}

/**
 * Handles row-per-product Competitor Sheets (e.g. Account ID | Website | Product Title | Product URL | Group ID)
 * where records belonging to `projectWebsite` become Seed products and opposite-side records in the same
 * account/group become Competitor products.
 */
function parseWebsiteGroupedCompetitorSheet(
  rawRows: string[][],
  maxCols: number,
  projectWebsite?: string,
): ParsedLandscapeSheet | null {
  const projectWebId = parseWebsiteIdentity(projectWebsite);
  if (!projectWebId) return null;

  let headerIdx = -1;
  for (let r = 0; r < Math.min(rawRows.length, 15); r++) {
    const row = rawRows[r] ?? [];
    if (isBlankRow(row) || row.some((c) => isUrlCell(c))) break;
    if (isHeaderLikeRow(row)) {
      headerIdx = r;
      break;
    }
  }

  const headerRow = headerIdx >= 0 ? (rawRows[headerIdx] ?? null) : null;
  const dataRowSlice = rawRows.slice(headerIdx + 1);
  if (dataRowSlice.length < 2) return null;

  const cols = detectSectionColumns(dataRowSlice, headerRow, maxCols);
  if (cols.websiteCol === -1 && cols.urlCol === -1) return null;

  const records = dataRowSlice
    .map((cells, i) => extractRecordFromRow(cells, headerIdx + 1 + i, cols, maxCols))
    .filter((rec): rec is ProductRecord => rec !== null);

  if (records.length < 2) return null;

  const hasSeedMatch = records.some((rec) =>
    doesRecordMatchWebsite(projectWebsite, rec.website, rec.url),
  );
  if (!hasSeedMatch) return null;

  // Group records strictly by (accountId, groupKey), or by accountId, or by blank-row/sequential blocks
  const groupsMap = new Map<string, ProductRecord[]>();
  const hasExplicitGroup = records.some((r) => Boolean(r.groupKey));
  const hasExplicitAccount = records.some((r) => Boolean(r.accountId));

  if (hasExplicitGroup) {
    for (const rec of records) {
      const key = `${rec.accountId.toLowerCase()}::${rec.groupKey || "_default"}`;
      const bucket = groupsMap.get(key) ?? [];
      bucket.push(rec);
      groupsMap.set(key, bucket);
    }
  } else if (hasExplicitAccount) {
    for (const rec of records) {
      const key = rec.accountId.toLowerCase() || "_default";
      const bucket = groupsMap.get(key) ?? [];
      bucket.push(rec);
      groupsMap.set(key, bucket);
    }
  } else {
    // No explicit Account ID or Group ID: separate by blank rows if >= 2 blocks exist, else 1 group
    let blockIdx = 0;
    let inBlock = false;
    for (let r = headerIdx + 1; r < rawRows.length; r++) {
      const row = rawRows[r] ?? [];
      if (isBlankRow(row)) {
        if (inBlock) {
          blockIdx++;
          inBlock = false;
        }
        continue;
      }
      const rec = extractRecordFromRow(row, r, cols, maxCols);
      if (!rec) continue;
      inBlock = true;
      const key = `block_${blockIdx}`;
      const bucket = groupsMap.get(key) ?? [];
      bucket.push(rec);
      groupsMap.set(key, bucket);
    }
  }

  const allPairs: ComparisonPair[] = [];
  const seenPairs = new Set<string>();
  let totalSeeds = 0;
  let totalClusters = 0;

  for (const bucket of groupsMap.values()) {
    const seeds = bucket.filter((rec) =>
      doesRecordMatchWebsite(projectWebsite, rec.website, rec.url),
    );
    const competitors = bucket.filter(
      (rec) => !doesRecordMatchWebsite(projectWebsite, rec.website, rec.url),
    );
    if (seeds.length === 0 || competitors.length === 0) continue;

    // If an Account bucket has multiple Seeds and multiple Competitors (e.g. Amazon A + Walmart A + Amazon B + Target B under same Account ID)
    // pair each Seed with the Competitors that follow it (up to the next Seed) when interleaved, else 1-to-1 / Cartesian within small block.
    const isInterleavedSequential =
      !hasExplicitGroup &&
      seeds.length > 1 &&
      competitors.length >= seeds.length &&
      bucket.some(
        (rec, idx) =>
          idx > 0 &&
          doesRecordMatchWebsite(projectWebsite, rec.website, rec.url) &&
          !doesRecordMatchWebsite(projectWebsite, bucket[idx - 1]?.website, bucket[idx - 1]?.url),
      );

    if (isInterleavedSequential) {
      let currentSeed: ProductRecord | null = null;
      const pendingComps: ProductRecord[] = [];
      for (const rec of bucket) {
        const isSeed = doesRecordMatchWebsite(projectWebsite, rec.website, rec.url);
        if (isSeed) {
          if (currentSeed && pendingComps.length > 0) {
            totalSeeds++;
            totalClusters += pendingComps.length;
            allPairs.push(
              ...buildGroupComparisons([currentSeed], pendingComps, seenPairs, projectWebsite),
            );
            pendingComps.length = 0;
          }
          currentSeed = rec;
        } else if (currentSeed) {
          pendingComps.push(rec);
        }
      }
      if (currentSeed && pendingComps.length > 0) {
        totalSeeds++;
        totalClusters += pendingComps.length;
        allPairs.push(
          ...buildGroupComparisons([currentSeed], pendingComps, seenPairs, projectWebsite),
        );
      }
    } else {
      totalSeeds += seeds.length;
      totalClusters += competitors.length;
      allPairs.push(...buildGroupComparisons(seeds, competitors, seenPairs, projectWebsite));
    }
  }

  if (allPairs.length === 0) return null;

  return {
    layout: "landscape-sections",
    headers: headerRow ?? rawRows[0] ?? [],
    rawRows,
    maxCols,
    headerRowIndex: headerIdx >= 0 ? headerIdx : 0,
    rows: allPairs,
    seedCount: totalSeeds,
    clusterCount: totalClusters,
  };
}

function parseExplicitMarkerGroups(rawRows: string[][]): RawGroup[] | null {
  let sawSeed = false;
  let sawCluster = false;
  for (const row of rawRows) {
    const marker = classifyBannerRow(row);
    if (marker === "seed") sawSeed = true;
    if (marker === "cluster") sawCluster = true;
  }
  if (!sawSeed && !sawCluster) return null;

  const groups: RawGroup[] = [];
  let currentGroup: RawGroup = {
    seedHeader: null,
    seedHeaderIndex: -1,
    seedRows: [],
    clusterHeader: null,
    clusterHeaderIndex: -1,
    clusterRows: [],
  };
  let activeSection: "seed" | "cluster" | null = null;

  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r] ?? [];
    if (isBlankRow(row)) continue;

    const marker = classifyBannerRow(row);
    if (marker === "seed") {
      if (
        activeSection === "cluster" &&
        (currentGroup.seedRows.length > 0 || currentGroup.clusterRows.length > 0)
      ) {
        groups.push(currentGroup);
        currentGroup = {
          seedHeader: null,
          seedHeaderIndex: -1,
          seedRows: [],
          clusterHeader: null,
          clusterHeaderIndex: -1,
          clusterRows: [],
        };
      }
      activeSection = "seed";
      if (isHeaderLikeRow(row)) {
        currentGroup.seedHeader = row;
        currentGroup.seedHeaderIndex = r;
      }
      continue;
    }

    if (marker === "cluster") {
      activeSection = "cluster";
      if (isHeaderLikeRow(row)) {
        currentGroup.clusterHeader = row;
        currentGroup.clusterHeaderIndex = r;
      }
      continue;
    }

    if (activeSection === "seed") {
      if (isHeaderLikeRow(row) && currentGroup.seedRows.length === 0) {
        currentGroup.seedHeader = row;
        currentGroup.seedHeaderIndex = r;
      } else {
        currentGroup.seedRows.push({ rowIndex: r, cells: row });
      }
    } else if (activeSection === "cluster") {
      if (isHeaderLikeRow(row) && currentGroup.clusterRows.length === 0) {
        currentGroup.clusterHeader = row;
        currentGroup.clusterHeaderIndex = r;
      } else {
        currentGroup.clusterRows.push({ rowIndex: r, cells: row });
      }
    } else if (!sawSeed) {
      if (isHeaderLikeRow(row) && currentGroup.seedRows.length === 0) {
        currentGroup.seedHeader = row;
        currentGroup.seedHeaderIndex = r;
      } else {
        currentGroup.seedRows.push({ rowIndex: r, cells: row });
      }
    }
  }

  if (currentGroup.seedRows.length > 0 || currentGroup.clusterRows.length > 0) {
    groups.push(currentGroup);
  }
  return groups;
}

function parseRoleColumnGroups(rawRows: string[][]): RawGroup[] | null {
  let headerIdx = -1;
  let roleCol = -1;

  for (let r = 0; r < Math.min(rawRows.length, 15); r++) {
    const row = rawRows[r] ?? [];
    const foundCol = row.findIndex((c) => isRoleHeader(c));
    if (foundCol !== -1) {
      headerIdx = r;
      roleCol = foundCol;
      break;
    }
  }

  if (roleCol === -1) {
    const maxCols = rawRows.reduce((m, row) => Math.max(m, row.length), 0);
    for (let c = 0; c < maxCols; c++) {
      let seedHits = 0;
      let clusterHits = 0;
      for (const row of rawRows) {
        const v = (row[c] ?? "").toLowerCase();
        const hasOtherData = row.some((cell, idx) => idx !== c && cell !== "");
        if (!hasOtherData) continue;
        if (v === "seed") seedHits++;
        else if (v === "cluster" || v === "competitor") clusterHits++;
      }
      if (seedHits >= 1 && clusterHits >= 1) {
        roleCol = c;
        break;
      }
    }
  }

  if (roleCol === -1) return null;

  const headerRow = headerIdx >= 0 ? (rawRows[headerIdx] ?? null) : null;
  const group: RawGroup = {
    seedHeader: headerRow,
    seedHeaderIndex: headerIdx,
    seedRows: [],
    clusterHeader: headerRow,
    clusterHeaderIndex: headerIdx,
    clusterRows: [],
  };

  for (let r = headerIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r] ?? [];
    if (isBlankRow(row)) continue;
    if (isHeaderLikeRow(row) && group.seedRows.length === 0 && group.clusterRows.length === 0) {
      group.seedHeader = row;
      group.seedHeaderIndex = r;
      group.clusterHeader = row;
      group.clusterHeaderIndex = r;
      continue;
    }
    const roleVal = (row[roleCol] ?? "").trim().toLowerCase();
    const hasOtherData = row.some((cell, idx) => idx !== roleCol && cell !== "");
    if (!hasOtherData) continue;
    if (roleVal.startsWith("seed")) {
      group.seedRows.push({ rowIndex: r, cells: row });
    } else if (roleVal.startsWith("cluster") || roleVal.startsWith("competitor")) {
      group.clusterRows.push({ rowIndex: r, cells: row });
    }
  }

  return group.seedRows.length > 0 && group.clusterRows.length > 0 ? [group] : null;
}

function parseUnlabeledVerticalBlocks(rawRows: string[][]): RawGroup[] | null {
  interface Block {
    header: string[] | null;
    headerIndex: number;
    rows: Array<{ rowIndex: number; cells: string[] }>;
  }

  const blocks: Block[] = [];
  let current = null as Block | null;

  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r] ?? [];
    if (isBlankRow(row)) {
      if (current && (current.rows.length > 0 || current.header)) {
        blocks.push(current);
        current = null;
      }
      continue;
    }
    if (isHeaderLikeRow(row)) {
      if (current && current.rows.length > 0) {
        blocks.push(current);
        current = { header: row, headerIndex: r, rows: [] };
      } else {
        current = { header: row, headerIndex: r, rows: current ? current.rows : [] };
      }
      continue;
    }
    if (!current) current = { header: null, headerIndex: -1, rows: [] };
    current.rows.push({ rowIndex: r, cells: row });
  }
  if (current && current.rows.length > 0) {
    blocks.push(current);
  }

  const productBlocks = blocks.filter(
    (b) =>
      b.rows.some((r) => r.cells.some((c) => isUrlCell(c))) ||
      (b.header !== null && b.rows.length > 0) ||
      b.rows.some((r) => r.cells.filter((c) => isLikelyDescriptiveText(c)).length >= 1),
  );

  if (productBlocks.length >= 2) {
    const seedBlock = productBlocks[0]!;
    const clusterBlockWithHeader = productBlocks.slice(1).find((b) => b.header !== null);
    return [
      {
        seedHeader: seedBlock.header,
        seedHeaderIndex: seedBlock.headerIndex,
        seedRows: seedBlock.rows,
        clusterHeader: clusterBlockWithHeader?.header ?? seedBlock.header,
        clusterHeaderIndex: clusterBlockWithHeader?.headerIndex ?? seedBlock.headerIndex,
        clusterRows: productBlocks.slice(1).flatMap((b) => b.rows),
      },
    ];
  }

  if (productBlocks.length === 1 && productBlocks[0]!.rows.length >= 2) {
    const only = productBlocks[0]!;
    return [
      {
        seedHeader: only.header,
        seedHeaderIndex: only.headerIndex,
        seedRows: [only.rows[0]!],
        clusterHeader: only.header,
        clusterHeaderIndex: only.headerIndex,
        clusterRows: only.rows.slice(1),
      },
    ];
  }

  return null;
}

function buildGroupComparisons(
  seeds: ProductRecord[],
  clusters: ProductRecord[],
  seenPairs: Set<string>,
  projectWebsite?: string,
): ComparisonPair[] {
  const pairs: ComparisonPair[] = [];
  if (seeds.length === 0 || clusters.length === 0) return pairs;

  const seedKeys = new Set(seeds.map((s) => s.groupKey).filter(Boolean));
  const clusterKeys = new Set(clusters.map((c) => c.groupKey).filter(Boolean));
  const useGroupKeys =
    seeds.length > 1 &&
    seedKeys.size > 0 &&
    clusterKeys.size > 0 &&
    [...seedKeys].some((k) => clusterKeys.has(k));

  const seedAccounts = new Set(seeds.map((s) => s.accountId.toLowerCase()).filter(Boolean));
  const clusterAccounts = new Set(clusters.map((c) => c.accountId.toLowerCase()).filter(Boolean));
  const useAccountKeys =
    seedAccounts.size > 0 &&
    clusterAccounts.size > 0 &&
    [...seedAccounts].some((a) => clusterAccounts.has(a));

  for (const seed of seeds) {
    for (const cluster of clusters) {
      if (seed.rowIndex === cluster.rowIndex) continue;
      if (
        useAccountKeys &&
        seed.accountId &&
        cluster.accountId &&
        seed.accountId.toLowerCase() !== cluster.accountId.toLowerCase()
      ) {
        continue;
      }
      if (useGroupKeys && seed.groupKey && cluster.groupKey && seed.groupKey !== cluster.groupKey) {
        continue;
      }
      const pairKey = `${seed.rowIndex}->${cluster.rowIndex}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const combinedFeedback = [seed.feedback, cluster.feedback].filter(Boolean).join(" | ");
      const accountId = seed.accountId || cluster.accountId;
      const seedWebsite = resolveWebsiteLabel(seed.website, seed.url, projectWebsite);
      const competitorWebsite = resolveWebsiteLabel(cluster.website, cluster.url);

      pairs.push({
        r: cluster.rowIndex,
        seedRowIndex: seed.rowIndex,
        clusterRowIndex: cluster.rowIndex,
        cdUrl: seed.url,
        clusterUrl: cluster.url,
        cdTitle: seed.title,
        clusterTitle: cluster.title,
        ...(accountId ? { accountId } : {}),
        ...(seedWebsite ? { seedWebsite } : {}),
        ...(competitorWebsite ? { competitorWebsite } : {}),
        ...(combinedFeedback ? { existingFeedback: combinedFeedback } : {}),
      });
    }
  }

  return pairs;
}

export function parseLandscapeProductSheet(
  inputRows: unknown[][],
  projectWebsite?: string,
): ParsedLandscapeSheet | null {
  if (!inputRows || inputRows.length === 0) return null;

  const maxCols = inputRows.reduce((m, row) => Math.max(m, (row ?? []).length), 0);
  if (maxCols === 0) return null;

  const rawRows: string[][] = inputRows.map((row) => {
    const normalized = new Array<string>(maxCols).fill("");
    for (let c = 0; c < maxCols; c++) {
      normalized[c] = cellText((row ?? [])[c]);
    }
    return normalized;
  });

  // 1. Side-by-side sheets (Reference/Matched, CD/Cluster, or Website-identified Competitor Sheets)
  const sideBySide = detectSideBySideSheet(rawRows, maxCols, projectWebsite);
  if (sideBySide && sideBySide.rows.length > 0) {
    return sideBySide;
  }

  // 2. Role column or Explicit Seed/Cluster banner sections
  const roleOrExplicitGroups = parseRoleColumnGroups(rawRows) ?? parseExplicitMarkerGroups(rawRows);
  if (!roleOrExplicitGroups || roleOrExplicitGroups.length === 0) {
    // 3. Website-grouped vertical Competitor Sheets (e.g. Account ID | Website | Product Title | Product URL)
    const websiteGrouped = parseWebsiteGroupedCompetitorSheet(rawRows, maxCols, projectWebsite);
    if (websiteGrouped && websiteGrouped.rows.length > 0) {
      return websiteGrouped;
    }
  }

  const groups = roleOrExplicitGroups ?? parseUnlabeledVerticalBlocks(rawRows);

  if (!groups || groups.length === 0) {
    return sideBySide;
  }

  const allPairs: ComparisonPair[] = [];
  const seenPairs = new Set<string>();
  let totalSeeds = 0;
  let totalClusters = 0;

  for (const group of groups) {
    const seedCols = detectSectionColumns(
      group.seedRows.map((r) => r.cells),
      group.seedHeader,
      maxCols,
    );
    const clusterCols = detectSectionColumns(
      group.clusterRows.map((r) => r.cells),
      group.clusterHeader ?? group.seedHeader,
      maxCols,
    );

    const seeds = group.seedRows
      .map((r) => extractRecordFromRow(r.cells, r.rowIndex, seedCols, maxCols))
      .filter((x): x is ProductRecord => x !== null);
    const clusters = group.clusterRows
      .map((r) => extractRecordFromRow(r.cells, r.rowIndex, clusterCols, maxCols))
      .filter((x): x is ProductRecord => x !== null);

    totalSeeds += seeds.length;
    totalClusters += clusters.length;
    allPairs.push(...buildGroupComparisons(seeds, clusters, seenPairs, projectWebsite));
  }

  if (allPairs.length === 0) return null;

  const firstHeaderGroup = groups.find((g) => g.seedHeader) ?? groups.find((g) => g.clusterHeader);
  const firstHeader =
    firstHeaderGroup?.seedHeader ?? firstHeaderGroup?.clusterHeader ?? rawRows[0] ?? [];
  const detectedHeaderIdx =
    firstHeaderGroup?.seedHeaderIndex !== undefined && firstHeaderGroup.seedHeaderIndex >= 0
      ? firstHeaderGroup.seedHeaderIndex
      : firstHeaderGroup?.clusterHeaderIndex !== undefined &&
          firstHeaderGroup.clusterHeaderIndex >= 0
        ? firstHeaderGroup.clusterHeaderIndex
        : 0;

  return {
    layout: "landscape-sections",
    headers: firstHeader,
    rawRows,
    maxCols,
    headerRowIndex: detectedHeaderIdx,
    rows: allPairs,
    seedCount: totalSeeds,
    clusterCount: totalClusters,
  };
}

/**
 * Parses CSV (or TSV) text into a 2D cell matrix, supporting RFC-4180 quoted fields and escaped quotes.
 */
export function parseCsvToMatrix(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, "");
  if (!clean.trim()) return [];

  const firstLine = clean.split(/\r?\n/)[0] ?? "";
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const delimiter = tabCount > commaCount ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") i++;
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell !== ""));
}

function resolveEntryStatus(
  entry: ExportResultEntry,
): "Correct" | "Wrong" | "Not Verified" | "Pending" {
  if (entry.verdict) return entry.verdict;
  const label = entry.resultLabel.trim().toLowerCase();
  if (label.includes("correct")) return "Correct";
  if (label.includes("wrong")) return "Wrong";
  if (label.includes("pending")) return "Pending";
  return "Not Verified";
}

function resolveEntryShortReason(
  entry: ExportResultEntry,
  status: "Correct" | "Wrong" | "Not Verified" | "Pending",
): string {
  if (status === "Correct" || status === "Pending") return "";
  if (entry.shortReason !== undefined) return entry.shortReason;
  const stripped = (entry.matchingReason || "")
    .replace(/^\[[^\]]+\]\s*(?:Correct Match|Wrong Match|Unverified)\s*—\s*/i, "")
    .trim();
  return stripped.length > 130 ? `${stripped.slice(0, 127).trimEnd()}…` : stripped;
}

/**
 * Builds a complete 2D sheet matrix preserving ALL original Excel/CSV rows and columns intact,
 * appending Seed & Competitor details, three separate same-row status columns
 * (CORRECT MATCH, WRONG MATCH, UNABLE TO VERIFY), short Reason (for Wrong Match & Unable to Verify),
 * Comparison Method, and Feedback.
 */
export function buildMatchedSheetMatrix(
  parsed: Pick<ParsedLandscapeSheet, "layout" | "rawRows" | "maxCols" | "headerRowIndex" | "rows">,
  entries: (ExportResultEntry | null)[],
): string[][] {
  const rowEntries = new Map<number, { entry: ExportResultEntry; pair: ComparisonPair }[]>();

  parsed.rows.forEach((pair, idx) => {
    const entry = entries[idx];
    if (!entry) return;
    const list = rowEntries.get(pair.r) ?? [];
    list.push({ entry, pair });
    rowEntries.set(pair.r, list);
  });

  const headerIdx = parsed.headerRowIndex >= 0 ? parsed.headerRowIndex : 0;

  return parsed.rawRows.map((origRow, r) => {
    const rowCopy = [...origRow];
    if (r === headerIdx && !rowEntries.has(r)) {
      rowCopy.push(
        "Account ID",
        "Seed Website",
        "Seed Product Title",
        "Seed Product URL",
        "Competitor Website",
        "Competitor Product Title",
        "Competitor Product URL",
        "CORRECT MATCH",
        "WRONG MATCH",
        "UNABLE TO VERIFY",
        "Reason",
        "Comparison Method",
        "Feedback",
      );
      return rowCopy;
    }
    const items = rowEntries.get(r);
    if (!items || items.length === 0) {
      rowCopy.push("", "", "", "", "", "", "", "", "", "", "", "", "");
      return rowCopy;
    }

    const prefixFor = (pair: ComparisonPair) =>
      parsed.layout === "landscape-sections" &&
      parsed.rows.filter((other) => other.r === pair.r).length > 1
        ? `Seed R${pair.seedRowIndex + 1}: `
        : "";

    const correctCells: string[] = [];
    const wrongCells: string[] = [];
    const unableCells: string[] = [];
    const shortReasonCells: string[] = [];

    for (const it of items) {
      const status = resolveEntryStatus(it.entry);
      const prefix = prefixFor(it.pair);
      if (status === "Correct") {
        correctCells.push(`${prefix}CORRECT MATCH`);
      } else if (status === "Wrong") {
        wrongCells.push(`${prefix}WRONG MATCH`);
        const rsn = resolveEntryShortReason(it.entry, status);
        if (rsn) shortReasonCells.push(`${prefix}${rsn}`);
      } else if (status === "Not Verified") {
        unableCells.push(`${prefix}UNABLE TO VERIFY`);
        const rsn = resolveEntryShortReason(it.entry, status);
        if (rsn) shortReasonCells.push(`${prefix}${rsn}`);
      }
    }

    rowCopy.push(
      items.map((it) => it.entry.accountId ?? it.pair.accountId ?? "").join(" | "),
      items.map((it) => it.entry.seedWebsite ?? it.pair.seedWebsite ?? "").join(" | "),
      items.map((it) => it.entry.seedTitle ?? it.pair.cdTitle ?? "").join(" | "),
      items.map((it) => it.entry.seedUrl ?? it.pair.cdUrl ?? "").join(" | "),
      items.map((it) => it.entry.competitorWebsite ?? it.pair.competitorWebsite ?? "").join(" | "),
      items.map((it) => it.entry.competitorTitle ?? it.pair.clusterTitle ?? "").join(" | "),
      items.map((it) => it.entry.competitorUrl ?? it.pair.clusterUrl ?? "").join(" | "),
      correctCells.join(" | "),
      wrongCells.join(" | "),
      unableCells.join(" | "),
      shortReasonCells.join(" | "),
      items.map((it) => `${prefixFor(it.pair)}${it.entry.methodLabel}`).join(" | "),
      items.map((it) => `${prefixFor(it.pair)}${it.entry.feedback}`).join(" | "),
    );
    return rowCopy;
  });
}

function encodeA1Cell(r: number, c: number): string {
  let col = "";
  let n = c;
  while (n >= 0) {
    col = String.fromCharCode((n % 26) + 65) + col;
    n = Math.floor(n / 26) - 1;
  }
  return `${col}${r + 1}`;
}

export interface ExcelCellStyle {
  fill?: { patternType?: string; fgColor: { rgb: string } };
  font?: { bold?: boolean; color?: { rgb: string } };
  alignment?: { horizontal?: string; vertical?: string; wrapText?: boolean };
  border?: Record<string, { style: string; color: { rgb: string } }>;
}

const THIN_BORDER = (rgb: string) => ({
  top: { style: "thin", color: { rgb } },
  bottom: { style: "thin", color: { rgb } },
  left: { style: "thin", color: { rgb } },
  right: { style: "thin", color: { rgb } },
});

export const EXCEL_STATUS_STYLES: Record<"correct" | "wrong" | "unable", ExcelCellStyle> = {
  correct: {
    fill: { patternType: "solid", fgColor: { rgb: "DCFCE7" } },
    font: { bold: true, color: { rgb: "15803D" } },
    alignment: { horizontal: "center", vertical: "center" },
    border: THIN_BORDER("86EFAC"),
  },
  wrong: {
    fill: { patternType: "solid", fgColor: { rgb: "FEE2E2" } },
    font: { bold: true, color: { rgb: "B91C1C" } },
    alignment: { horizontal: "center", vertical: "center" },
    border: THIN_BORDER("FCA5A5"),
  },
  unable: {
    fill: { patternType: "solid", fgColor: { rgb: "FEF9C3" } },
    font: { bold: true, color: { rgb: "A16207" } },
    alignment: { horizontal: "center", vertical: "center" },
    border: THIN_BORDER("FDE047"),
  },
};

/**
 * Applies Green / Red / Yellow cell fill & font colors onto the exported SheetJS worksheet
 * for CORRECT MATCH, WRONG MATCH, and UNABLE TO VERIFY columns.
 */
export function applyStatusStylesToWorksheet(
  ws: Record<string, unknown>,
  matrix: string[][],
  headerRowIndex: number,
): void {
  const hIdx = headerRowIndex >= 0 ? headerRowIndex : 0;
  const header = matrix[hIdx] ?? [];
  const correctCol = header.indexOf("CORRECT MATCH");
  const wrongCol = header.indexOf("WRONG MATCH");
  const unableCol = header.indexOf("UNABLE TO VERIFY");
  const reasonCol = header.indexOf("Reason");

  const setCellStyle = (r: number, c: number, style: ExcelCellStyle) => {
    if (c < 0) return;
    const addr = encodeA1Cell(r, c);
    const existing = ws[addr] as Record<string, unknown> | undefined;
    if (existing && typeof existing === "object") {
      existing["s"] = style;
    } else {
      ws[addr] = { v: matrix[r]?.[c] ?? "", t: "s", s: style };
    }
  };

  setCellStyle(hIdx, correctCol, EXCEL_STATUS_STYLES.correct);
  setCellStyle(hIdx, wrongCol, EXCEL_STATUS_STYLES.wrong);
  setCellStyle(hIdx, unableCol, EXCEL_STATUS_STYLES.unable);
  if (reasonCol >= 0) {
    setCellStyle(hIdx, reasonCol, {
      font: { bold: true, color: { rgb: "1F2937" } },
      alignment: { horizontal: "left", vertical: "center" },
    });
  }

  for (let r = hIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    if (correctCol >= 0 && (row[correctCol] ?? "").trim() !== "") {
      setCellStyle(r, correctCol, EXCEL_STATUS_STYLES.correct);
    }
    if (wrongCol >= 0 && (row[wrongCol] ?? "").trim() !== "") {
      setCellStyle(r, wrongCol, EXCEL_STATUS_STYLES.wrong);
    }
    if (unableCol >= 0 && (row[unableCol] ?? "").trim() !== "") {
      setCellStyle(r, unableCol, EXCEL_STATUS_STYLES.unable);
    }
    if (reasonCol >= 0 && (row[reasonCol] ?? "").trim() !== "") {
      setCellStyle(r, reasonCol, {
        alignment: { horizontal: "left", vertical: "center", wrapText: true },
      });
    }
  }

  if (!ws["!cols"] && header.length > 0) {
    ws["!cols"] = header.map((h) => {
      if (h === "CORRECT MATCH" || h === "WRONG MATCH" || h === "UNABLE TO VERIFY") {
        return { wch: 20 };
      }
      if (h === "Reason" || h === "Feedback") return { wch: 36 };
      if (h.includes("URL")) return { wch: 34 };
      if (h.includes("Title")) return { wch: 30 };
      return { wch: 18 };
    });
  }
}

export function buildSummarySheetMatrix(summary: ExportSummaryInfo): string[][] {
  return [
    ["Summary Metric", "Value"],
    ["Project Name", summary.projectName || "—"],
    ["Project Website", summary.projectWebsite || "—"],
    ["Total Products Processed", String(summary.totalProcessed)],
    ["Correct Matches", String(summary.correctMatches)],
    ["Wrong Matches", String(summary.wrongMatches)],
    ["Unverified Products", String(summary.unverifiedProducts)],
    ["Correct Match Percentage", `${summary.correctPct}%`],
    ["Wrong Match Percentage", `${summary.wrongPct}%`],
    ["Unverified Percentage", `${summary.unverifiedPct}%`],
    ["Overall Matching Quality Percentage", `${summary.qualityPct}%`],
  ];
}

/**
 * Builds CSV output preserving ALL original Excel rows and columns intact,
 * appending Seed/Competitor details, Matching Status, Comparison Method, Matching Reason, Feedback, and optional Summary section.
 */
export function buildMatchedCsv(
  parsed: Pick<ParsedLandscapeSheet, "layout" | "rawRows" | "maxCols" | "headerRowIndex" | "rows">,
  resultData: (string | null)[] | (ExportResultEntry | null)[],
  summary?: ExportSummaryInfo,
): string {
  const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;

  const firstNonNull = resultData.find((item) => item !== null && item !== undefined);
  if (firstNonNull && typeof firstNonNull === "object") {
    const matrix = buildMatchedSheetMatrix(parsed, resultData as (ExportResultEntry | null)[]);
    if (summary) {
      matrix.push([]);
      matrix.push(...buildSummarySheetMatrix(summary));
    }
    return matrix.map((row) => row.map(quote).join(",")).join("\n");
  }

  const stringData = resultData as (string | null)[];
  const rowResults = new Map<number, string[]>();
  parsed.rows.forEach((pair, idx) => {
    const label = stringData[idx] ?? "";
    if (!label) return;
    const list = rowResults.get(pair.r) ?? [];
    list.push(
      parsed.layout === "landscape-sections" &&
        parsed.rows.filter((other) => other.r === pair.r).length > 1
        ? `Seed R${pair.seedRowIndex + 1}: ${label}`
        : label,
    );
    rowResults.set(pair.r, list);
  });

  const headerIdx = parsed.headerRowIndex >= 0 ? parsed.headerRowIndex : 0;

  return parsed.rawRows
    .map((origRow, r) => {
      const cells = origRow.map(quote);
      const extra =
        r === headerIdx && !rowResults.has(r)
          ? "Match Result"
          : (rowResults.get(r) ?? []).join(" | ");
      cells.push(quote(extra));
      return cells.join(",");
    })
    .join("\n");
}
