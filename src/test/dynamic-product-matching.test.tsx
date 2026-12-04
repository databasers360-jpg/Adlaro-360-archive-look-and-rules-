import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  buildMatchedCsv,
  buildMatchedSheetMatrix,
  buildSummarySheetMatrix,
  parseLandscapeProductSheet,
} from "@/lib/match/excel-landscape";
import {
  buildMatchFeedback,
  formatMatchPresentation,
  formatShortWrongReason,
} from "@/lib/match/feedback";
import { matchProducts } from "@/lib/match/match";

function htmlProductPage(opts: {
  name: string;
  brand: string;
  model?: string;
  upc?: string;
  color?: string;
  capacity?: string;
}) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: opts.name,
    brand: { "@type": "Brand", name: opts.brand },
    mpn: opts.model,
    gtin13: opts.upc,
    color: opts.color,
  };
  return `<!doctype html><html><head>
    <title>${opts.name}</title>
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  </head><body>
    <h1>${opts.name}</h1>
    <div>Specifications: Brand: ${opts.brand}${opts.model ? `, Model: ${opts.model}` : ""}${opts.color ? `, Color: ${opts.color}` : ""}${opts.capacity ? `, Capacity: ${opts.capacity}` : ""}</div>
  </body></html>`;
}

describe("Dynamic Landscape Excel Seed-to-Cluster parsing", () => {
  it("detects URL + adjacent Title in columns C and D with upper Seed and lower Cluster sections", () => {
    const sheet: unknown[][] = [
      ["", "", "", ""],
      ["", "Category", "Seed URL", "Seed Product Title", "Notes"],
      [
        "",
        "Storage",
        "https://seed.example.com/p/101",
        "Rubbermaid Brute 32 gal Gray Trash Can",
        "Keep",
      ],
      ["", "", "", "", ""],
      ["", "Category", "Cluster URL", "Cluster Product Title", "Notes"],
      [
        "",
        "Storage",
        "https://cluster.example.com/p/201",
        "Rubbermaid Brute 32 Gallon Grey Trash Can",
        "Cand 1",
      ],
      ["", "Storage", "", "Rubbermaid Brute 44 Gallon Blue Trash Can", "Cand 2 - no URL"],
      [
        "",
        "Storage",
        "https://cluster.example.com/p/203",
        "Rubbermaid Brute 32 gal Gray Trash Can",
        "Cand 3",
      ],
    ];

    const parsed = parseLandscapeProductSheet(sheet);
    expect(parsed).not.toBeNull();
    expect(parsed?.layout).toBe("landscape-sections");
    expect(parsed?.seedCount).toBe(1);
    expect(parsed?.clusterCount).toBe(3);
    expect(parsed?.rows).toHaveLength(3);

    expect(parsed?.rows[0]).toMatchObject({
      r: 5,
      cdUrl: "https://seed.example.com/p/101",
      cdTitle: "Rubbermaid Brute 32 gal Gray Trash Can",
      clusterUrl: "https://cluster.example.com/p/201",
      clusterTitle: "Rubbermaid Brute 32 Gallon Grey Trash Can",
    });
    expect(parsed?.rows[1]).toMatchObject({
      r: 6,
      cdUrl: "https://seed.example.com/p/101",
      cdTitle: "Rubbermaid Brute 32 gal Gray Trash Can",
      clusterUrl: "",
      clusterTitle: "Rubbermaid Brute 44 Gallon Blue Trash Can",
    });
    expect(parsed?.rows[2]).toMatchObject({
      r: 7,
      clusterUrl: "https://cluster.example.com/p/203",
    });

    const csv = buildMatchedCsv(parsed!, ["Correct", "Wrong — Capacity differs", "Correct"]);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(sheet.length);
    // Original structure & data columns preserved intact
    expect(lines[1]).toContain('"Category","Seed URL","Seed Product Title","Notes","Match Result"');
    expect(lines[2]).toContain('"Storage","https://seed.example.com/p/101"');
    expect(lines[5]).toContain('"Cand 1","Correct"');
    expect(lines[6]).toContain('"Cand 2 - no URL","Wrong — Capacity differs"');
    expect(lines[7]).toContain('"Cand 3","Correct"');
  });

  it("handles different column positions per section, Title-before-URL, and multiple Seed/Cluster blocks", () => {
    const sheet: unknown[][] = [
      ["Weekly QA Batch"],
      ["SEED"],
      ["Group", "Product Title", "Product URL"],
      ["G1", "Sony WH-1000XM5 Headphones Black", "https://seed.example.com/xm5"],
      ["CLUSTER"],
      ["", "Group", "URL", "Title"],
      ["", "G1", "https://cluster.example.com/xm5-a", "Sony WH-1000XM5 Black"],
      ["", "G1", "https://cluster.example.com/xm5-b", "Sony WH-1000XM4 Black"],
      ["SEED"],
      ["Product URL", "Product Title"],
      ["https://seed.example.com/chair", "Ergonomic Mesh Office Chair"],
      ["CLUSTER"],
      ["", "", "URL", "Title"],
      ["", "", "https://cluster.example.com/chair-1", "Ergonomic Mesh Office Chair"],
    ];

    const parsed = parseLandscapeProductSheet(sheet);
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(3);
    // Group 1 comparisons only match Group 1 Cluster rows (never Group 2)
    expect(parsed?.rows[0]).toMatchObject({
      cdUrl: "https://seed.example.com/xm5",
      cdTitle: "Sony WH-1000XM5 Headphones Black",
      clusterUrl: "https://cluster.example.com/xm5-a",
      clusterTitle: "Sony WH-1000XM5 Black",
    });
    expect(parsed?.rows[1]).toMatchObject({
      cdUrl: "https://seed.example.com/xm5",
      clusterUrl: "https://cluster.example.com/xm5-b",
      clusterTitle: "Sony WH-1000XM4 Black",
    });
    // Group 2 Seed shifted to col A/B and Cluster shifted to col C/D
    expect(parsed?.rows[2]).toMatchObject({
      cdUrl: "https://seed.example.com/chair",
      cdTitle: "Ergonomic Mesh Office Chair",
      clusterUrl: "https://cluster.example.com/chair-1",
      clusterTitle: "Ergonomic Mesh Office Chair",
    });
  });

  it("supports unlabeled upper Seed and lower Cluster blocks without fixed row numbers or headers", () => {
    const sheet: unknown[][] = [
      ["", "https://seed.example.com/bottle", "Hydro Flask 32 oz Stainless Bottle Black"],
      ["", "", ""],
      ["", "https://cluster.example.com/b1", "Hydro Flask 32 oz Stainless Bottle Black"],
      ["", "https://cluster.example.com/b2", "Hydro Flask 40 oz Stainless Bottle White"],
      ["", "N/A", "Hydro Flask 32 oz Stainless Bottle Black"],
    ];

    const parsed = parseLandscapeProductSheet(sheet);
    expect(parsed).not.toBeNull();
    expect(parsed?.seedCount).toBe(1);
    expect(parsed?.clusterCount).toBe(3);
    expect(parsed?.rows).toHaveLength(3);
    expect(parsed?.rows[2]).toMatchObject({
      cdUrl: "https://seed.example.com/bottle",
      clusterUrl: "",
      clusterTitle: "Hydro Flask 32 oz Stainless Bottle Black",
    });
  });

  it("preserves legacy CD URL and Cluster URL spreadsheets at any column position and detects adjacent titles", () => {
    const sheet: unknown[][] = [
      ["ID", "CD URL", "CD Title", "Cluster URL", "Cluster Title", "Reviewer"],
      [
        "10",
        "https://seed.example.com/1",
        "Acme Stapler Black",
        "https://cluster.example.com/1",
        "Acme Stapler Black",
        "Priya",
      ],
      ["11", "https://seed.example.com/2", "Acme Paper Cutter", "", "Acme Paper Cutter", "Ravi"],
    ];

    const parsed = parseLandscapeProductSheet(sheet);
    expect(parsed?.layout).toBe("side-by-side");
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[1]).toMatchObject({
      cdUrl: "https://seed.example.com/2",
      cdTitle: "Acme Paper Cutter",
      clusterUrl: "",
      clusterTitle: "Acme Paper Cutter",
    });

    const csv = buildMatchedCsv(parsed!, ["Correct", "Correct"]);
    expect(csv.split("\n")[1]).toContain('"10","https://seed.example.com/1","Acme Stapler Black"');
    expect(csv.split("\n")[1]).toContain('"Priya","Correct"');
  });

  it("links multi-seed upper rows to corresponding lower cluster rows by Group ID without duplicates", () => {
    const sheet: unknown[][] = [
      ["Seed Products"],
      ["Group ID", "URL", "Title"],
      ["A1", "https://seed.example.com/a1", "Item Alpha 12 oz"],
      ["B2", "https://seed.example.com/b2", "Item Beta 24 oz"],
      ["Cluster Products"],
      ["Group ID", "URL", "Title"],
      ["A1", "https://cluster.example.com/a1-c1", "Item Alpha 12 oz"],
      ["A1", "https://cluster.example.com/a1-c2", "Item Alpha 16 oz"],
      ["B2", "https://cluster.example.com/b2-c1", "Item Beta 24 oz"],
    ];

    const parsed = parseLandscapeProductSheet(sheet);
    expect(parsed?.rows).toHaveLength(3);
    expect(parsed?.rows.map((r) => [r.cdUrl, r.clusterUrl])).toEqual([
      ["https://seed.example.com/a1", "https://cluster.example.com/a1-c1"],
      ["https://seed.example.com/a1", "https://cluster.example.com/a1-c2"],
      ["https://seed.example.com/b2", "https://cluster.example.com/b2-c1"],
    ]);
  });

  it("detects Reference Product URL vs Matched Product URL and Reference Product Title vs Matched Product Title in both interleaved and vertical layouts", () => {
    const sideBySideSheet: unknown[][] = [
      [
        "Reference Product URL",
        "Matched Product URL",
        "Reference Product Title",
        "Matched Product Title",
      ],
      [
        "https://seed.example.com/r1",
        "https://cluster.example.com/m1",
        "Logitech MX Master 3S Mouse",
        "Logitech MX Master 3S Wireless Mouse",
      ],
      [
        "https://seed.example.com/r2",
        "",
        "Bose QuietComfort Headphones",
        "Bose QuietComfort Headphones",
      ],
    ];

    const parsedSide = parseLandscapeProductSheet(sideBySideSheet);
    expect(parsedSide?.layout).toBe("side-by-side");
    expect(parsedSide?.rows).toHaveLength(2);
    expect(parsedSide?.rows[0]).toMatchObject({
      cdUrl: "https://seed.example.com/r1",
      clusterUrl: "https://cluster.example.com/m1",
      cdTitle: "Logitech MX Master 3S Mouse",
      clusterTitle: "Logitech MX Master 3S Wireless Mouse",
    });
    expect(parsedSide?.rows[1]).toMatchObject({
      cdUrl: "https://seed.example.com/r2",
      clusterUrl: "",
      cdTitle: "Bose QuietComfort Headphones",
      clusterTitle: "Bose QuietComfort Headphones",
    });

    const verticalSheet: unknown[][] = [
      ["", "Reference Product URL", "Reference Product Title"],
      ["", "https://seed.example.com/ref-1", "Rubbermaid 32 gal Trash Can"],
      ["", "", ""],
      ["", "Matched Product URL", "Matched Product Title"],
      ["", "https://cluster.example.com/m-1", "Rubbermaid 32 gal Trash Can"],
      ["", "", "Rubbermaid 44 gal Trash Can"],
    ];

    const parsedVert = parseLandscapeProductSheet(verticalSheet);
    expect(parsedVert?.layout).toBe("landscape-sections");
    expect(parsedVert?.rows).toHaveLength(2);
    expect(parsedVert?.rows[1]).toMatchObject({
      cdUrl: "https://seed.example.com/ref-1",
      cdTitle: "Rubbermaid 32 gal Trash Can",
      clusterUrl: "",
      clusterTitle: "Rubbermaid 44 gal Trash Can",
    });
  });
});

describe("URL-first matching priority with Title-based fallback", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("uses Priority 1 URL comparison first and never falls back to Title when URLs conflict or confirm", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("seed-conflict")) {
        return new Response(
          htmlProductPage({
            name: "Brute Trash Can 32 Gallon Gray",
            brand: "Rubbermaid",
            model: "FG263200",
            color: "Gray",
            capacity: "32 gal",
          }),
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url.includes("cluster-conflict")) {
        return new Response(
          htmlProductPage({
            name: "Brute Trash Can 44 Gallon Blue",
            brand: "Rubbermaid",
            model: "FG264360",
            color: "Blue",
            capacity: "44 gal",
          }),
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response(
        htmlProductPage({
          name: "Brute Trash Can 32 Gallon Gray",
          brand: "Rubbermaid",
          model: "FG263200",
          color: "Gray",
          capacity: "32 gal",
        }),
        { status: 200, headers: { "content-type": "text/html" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Even if Excel titles look identical, source URL mismatch MUST win
    const conflict = await matchProducts(
      "",
      "https://seed.example.com/seed-conflict",
      "https://cluster.example.com/cluster-conflict",
      {
        title1: "Rubbermaid Brute Trash Can",
        title2: "Rubbermaid Brute Trash Can",
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(conflict.matchMethod).toBe("url");
    expect(conflict.verdict).toBe("Wrong");

    fetchMock.mockClear();
    // When URLs confirm a match, URL comparison wins immediately even with sparse titles
    const match = await matchProducts(
      "",
      "https://seed.example.com/seed-ok",
      "https://cluster.example.com/cluster-ok",
      {
        title1: "Brute Can",
        title2: "Trash Bin",
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(match.matchMethod).toBe("url");
    expect(match.verdict).toBe("Correct");
  });

  it("attempts URL fetch first and falls back to Title matching when URL is inaccessible or insufficient", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("blocked")) {
        return new Response("Forbidden", { status: 403, headers: { "content-type": "text/html" } });
      }
      // Minimal HTML with insufficient attributes (no brand/model/upc -> Not Verified by URL)
      return new Response(
        `<!doctype html><html><head><meta property="og:type" content="product" /><title>Generic Product</title></head><body><h1>Generic Product</h1></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // 1) URL inaccessible (403) -> attempts URL fetch first, then falls back to Title comparison
    const blockedFallback = await matchProducts(
      "",
      "https://seed.example.com/ok",
      "https://cluster.example.com/blocked",
      {
        title1: "Sony WH-1000XM5 Wireless Headphones Black",
        title2: "Sony WH-1000XM5 Wireless Headphones Black",
      },
    );
    expect(fetchMock).toHaveBeenCalled();
    expect(blockedFallback.matchMethod).toBe("title");
    expect(blockedFallback.verdict).toBe("Correct");

    // 2) URL accessible but insufficient detail -> falls back to Title comparison & respects project rules
    fetchMock.mockClear();
    const insufficientFallback = await matchProducts(
      "Ignore color",
      "https://seed.example.com/sparse-1",
      "https://cluster.example.com/sparse-2",
      {
        title1: "Sony WH-1000XM5 Headphones Black",
        title2: "Sony WH-1000XM5 Headphones Silver",
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(insufficientFallback.matchMethod).toBe("title");
    expect(insufficientFallback.verdict).toBe("Correct");

    // Without "Ignore color", title comparison catches color conflict
    const strictColor = await matchProducts("", "", "https://cluster.example.com/blocked", {
      title1: "Sony WH-1000XM5 Headphones Black",
      title2: "Sony WH-1000XM5 Headphones Silver",
    });
    expect(strictColor.matchMethod).toBe("title");
    expect(strictColor.verdict).toBe("Wrong");
  });

  it("classifies real-world matching/non-matching URLs, single-URL failures, Title fallback pairs, and reserves Unverified only for insufficient evidence", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("blocked") || url.includes("cloudflare")) {
        if (url.includes("cloudflare")) {
          return new Response(
            `<!doctype html><html><head><title>Just a moment...</title></head><body>Checking your browser before accessing</body></html>`,
            { status: 200, headers: { "content-type": "text/html" } },
          );
        }
        return new Response("Forbidden", { status: 403, headers: { "content-type": "text/html" } });
      }
      if (url.includes("rich-no-mpn-1")) {
        return new Response(
          `<!doctype html><html><head><meta property="og:type" content="product" /><title>Logitech MX Master 3S Mouse</title></head><body><h1>Logitech MX Master 3S Mouse</h1><div>$99.99 Add to Cart</div></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url.includes("rich-no-mpn-2")) {
        return new Response(
          `<!doctype html><html><head><meta property="og:type" content="product" /><title>Logitech MX Master 3S Wireless Ergonomic Bluetooth Mouse</title></head><body><h1>Logitech MX Master 3S Wireless Ergonomic Bluetooth Mouse</h1><div>$99.99 In Stock</div></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url.includes("single-ok-brute")) {
        return new Response(
          htmlProductPage({
            name: "Rubbermaid Brute 32 Gallon Trash Can Gray",
            brand: "Rubbermaid",
            model: "FG263200",
            color: "Gray",
            capacity: "32 gal",
          }),
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response("Not found", { status: 404, headers: { "content-type": "text/html" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // 1. Products with matching accessible URLs even without explicit MPN/UPC meta -> Correct Match (URL)
    const noMpnUrlMatch = await matchProducts(
      "",
      "https://seed.example.com/rich-no-mpn-1",
      "https://cluster.example.com/rich-no-mpn-2",
    );
    expect(noMpnUrlMatch.verdict).toBe("Correct");
    expect(noMpnUrlMatch.matchMethod).toBe("url");

    // 2. One URL succeeds + one URL is blocked (even without title1 in Excel!) -> uses working URL title/attrs + Title 2 -> Correct Match
    const oneUrlFailedMatch = await matchProducts(
      "",
      "https://seed.example.com/single-ok-brute",
      "https://cluster.example.com/blocked",
      {
        title2: "Rubbermaid Brute 32 Gal Grey Trash Container FG263200",
      },
    );
    expect(oneUrlFailedMatch.verdict).toBe("Correct");
    expect(oneUrlFailedMatch.matchMethod).toBe("title");

    // 3. Inaccessible URLs (403 / Cloudflare) with matching descriptive titles (varying abbreviations & fluff) -> Correct Match
    const inaccessibleMatchingTitles = await matchProducts(
      "",
      "https://seed.example.com/blocked",
      "https://cluster.example.com/cloudflare",
      {
        title1: "Rubbermaid Commercial Brute Heavy-Duty 32 Gallon Round Trash Can, Gray",
        title2: "Rubbermaid Brute 32 Gal Grey Trash Container",
      },
    );
    expect(inaccessibleMatchingTitles.verdict).toBe("Correct");
    expect(inaccessibleMatchingTitles.matchMethod).toBe("title");

    // 4. Inaccessible URLs with different titles -> Wrong Match (tool type mismatch AND numeric edition mismatch)
    const inaccessibleDiffTool = await matchProducts(
      "",
      "https://seed.example.com/blocked",
      "https://cluster.example.com/cloudflare",
      {
        title1: "DeWalt Cordless Drill Driver Kit",
        title2: "DeWalt Cordless Impact Wrench Kit",
      },
    );
    expect(inaccessibleDiffTool.verdict).toBe("Wrong");
    expect(inaccessibleDiffTool.matchMethod).toBe("title");

    const inaccessibleDiffEdition = await matchProducts(
      "",
      "https://seed.example.com/blocked",
      "https://cluster.example.com/blocked",
      {
        title1: "Apple iPhone 15 Pro 256GB Titanium",
        title2: "Apple iPhone 14 Pro 256GB Titanium",
      },
    );
    expect(inaccessibleDiffEdition.verdict).toBe("Wrong");
    expect(inaccessibleDiffEdition.matchMethod).toBe("title");

    // 5. Insufficient URL AND insufficient Title info (generic placeholder / blank / single vague word) -> Unverified
    const insufficientBoth = await matchProducts(
      "",
      "https://seed.example.com/blocked",
      "https://cluster.example.com/cloudflare",
      {
        title1: "Generic Product",
        title2: "Item 101",
      },
    );
    expect(insufficientBoth.verdict).toBe("Not Verified");

    const missingTitleAndFailedUrl = await matchProducts(
      "",
      "https://seed.example.com/blocked",
      "https://cluster.example.com/blocked",
    );
    expect(missingTitleAndFailedUrl.verdict).toBe("Not Verified");
  });
});

describe("Match reason formatting, Feedback generation, and Excel matrix export", () => {
  it("generates clear Matching Reason and non-blank Feedback for URL, Title-fallback, Wrong, and Not Verified verdicts", () => {
    const urlCorrect = formatMatchPresentation(
      {
        verdict: "Correct",
        reason: "Brand and model confirmed on both pages.",
        matchMethod: "url",
        attributes: {
          url1: {
            url: "https://seed.example.com/1",
            name: "Brute 32 gal",
            brand: "Rubbermaid",
            model: "FG263200",
            retrievable: true,
          },
          url2: {
            url: "https://cluster.example.com/1",
            name: "Brute 32 gal",
            brand: "Rubbermaid",
            model: "FG263200",
            retrievable: true,
          },
        },
      },
      { hasBothUrls: true, existingFeedback: "Initial reviewer note" },
    );
    expect(urlCorrect.verdictDisplay).toBe("Correct Match");
    expect(urlCorrect.methodLabel).toBe("URL-based comparison");
    expect(urlCorrect.matchingReason).toContain("URL-based comparison");
    expect(urlCorrect.matchingReason).toContain("Brand and model confirmed");
    expect(urlCorrect.shortWrongReason).toBe("");
    expect(urlCorrect.feedback).toContain("Confirmed match via source pages");
    expect(urlCorrect.feedback).toContain("Sheet note: Initial reviewer note");

    const titleFallbackWrong = formatMatchPresentation(
      {
        verdict: "Wrong",
        reason:
          'Fell back to Title comparison. Different products. Capacity differs (URL 1: "32 gal", URL 2: "44 gal"). Evidence checked: Brand "Rubbermaid" matches "Rubbermaid".',
        matchMethod: "title",
        attributes: {
          url1: {
            url: "",
            name: "Brute 32 gal",
            capacity: "32 gal",
            retrievable: false,
          },
          url2: {
            url: "",
            name: "Brute 44 gal",
            capacity: "44 gal",
            retrievable: false,
          },
        },
      },
      { hasBothUrls: false },
    );
    expect(titleFallbackWrong.verdictDisplay).toBe("Wrong Match");
    expect(titleFallbackWrong.methodLabel).toBe("Title-based fallback");
    expect(titleFallbackWrong.matchingReason).toContain("Title-based fallback");
    expect(titleFallbackWrong.shortWrongReason).toBe('Capacity differs ("32 gal" vs "44 gal").');
    expect(titleFallbackWrong.feedback).toContain("Mismatch flagged (Title fallback)");
    expect(titleFallbackWrong.feedback).toContain("Capacity (32 gal vs 44 gal)");

    expect(
      formatShortWrongReason({
        verdict: "Not Verified",
        reason: "Insufficient product detail.",
        attributes: null,
      }),
    ).toBe("");

    const unable = buildMatchFeedback(
      {
        verdict: "Not Verified",
        reason: "Missing URL in one of the columns.",
        attributes: null,
      },
      { hasBothUrls: false },
    );
    expect(unable.trim().length).toBeGreaterThan(0);
    expect(unable).toContain("Unverified");

    const unablePres = formatMatchPresentation(
      {
        verdict: "Not Verified",
        reason: "Could not access product page and product title is too short.",
        matchMethod: "title",
        attributes: null,
      },
      { hasBothUrls: false },
    );
    expect(unablePres.shortReason).toBe(
      "Could not access product page and product title is too short.",
    );
  });

  it("appends same-row CORRECT MATCH, WRONG MATCH, UNABLE TO VERIFY, Reason, Comparison Method, and Feedback in buildMatchedSheetMatrix while preserving original structure", () => {
    const sheet: unknown[][] = [
      ["Category", "Seed URL", "Seed Product Title", "Reviewer Feedback"],
      ["Storage", "https://seed.example.com/1", "Rubbermaid Brute 32 gal", "Check size"],
      ["", "", "", ""],
      ["Category", "Cluster URL", "Cluster Product Title", "Reviewer Feedback"],
      ["Storage", "https://cluster.example.com/c1", "Rubbermaid Brute 32 gal", "Looks good"],
      ["Storage", "", "Rubbermaid Brute 44 gal", ""],
    ];

    const parsed = parseLandscapeProductSheet(sheet)!;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.existingFeedback).toBe("Check size | Looks good");

    const entries = parsed.rows.map((pair, i) => {
      const pres = formatMatchPresentation(
        i === 0
          ? {
              verdict: "Correct",
              reason: "Model FG263200 matched.",
              matchMethod: "url",
              attributes: null,
            }
          : {
              verdict: "Wrong",
              reason: "Capacity differs (32 gal vs 44 gal).",
              matchMethod: "title",
              attributes: null,
            },
        {
          hasBothUrls: Boolean(pair.cdUrl && pair.clusterUrl),
          existingFeedback: pair.existingFeedback,
        },
      );
      return {
        verdict: pres.verdict,
        resultLabel: pres.verdictDisplay,
        shortReason: pres.shortReason,
        methodLabel: pres.methodLabel,
        matchingReason: pres.matchingReason,
        feedback: pres.feedback,
      };
    });

    const matrix = buildMatchedSheetMatrix(parsed, entries);
    const headerRow = matrix[parsed.headerRowIndex]!;
    const correctCol = headerRow.indexOf("CORRECT MATCH");
    const wrongCol = headerRow.indexOf("WRONG MATCH");
    const unableCol = headerRow.indexOf("UNABLE TO VERIFY");
    const reasonCol = headerRow.indexOf("Reason");
    const methodCol = headerRow.indexOf("Comparison Method");
    const feedbackCol = headerRow.indexOf("Feedback");
    expect(correctCol).toBeGreaterThan(-1);
    expect(wrongCol).toBe(correctCol + 1);
    expect(unableCol).toBe(wrongCol + 1);
    expect(reasonCol).toBe(unableCol + 1);
    expect(methodCol).toBe(reasonCol + 1);
    expect(feedbackCol).toBe(methodCol + 1);
    expect(headerRow.slice(0, 4)).toEqual([
      "Category",
      "Seed URL",
      "Seed Product Title",
      "Reviewer Feedback",
    ]);

    expect(matrix[4]![correctCol]).toBe("CORRECT MATCH");
    expect(matrix[4]![wrongCol]).toBe("");
    expect(matrix[4]![unableCol]).toBe("");
    expect(matrix[4]![reasonCol]).toBe("");
    expect(matrix[4]![methodCol]).toContain("URL-based comparison");
    expect(matrix[4]![feedbackCol]).toContain("Sheet note: Check size | Looks good");

    expect(matrix[5]![correctCol]).toBe("");
    expect(matrix[5]![wrongCol]).toBe("WRONG MATCH");
    expect(matrix[5]![unableCol]).toBe("");
    expect(matrix[5]![reasonCol]).toBe("Capacity differs (32 gal vs 44 gal).");
    expect(matrix[5]![methodCol]).toContain("Title-based fallback");
    expect(matrix[5]![feedbackCol]).toContain("Mismatch flagged");

    const summaryMatrix = buildSummarySheetMatrix({
      projectName: "QA Project",
      projectWebsite: "https://www.amazon.com/",
      totalProcessed: 4,
      correctMatches: 2,
      wrongMatches: 1,
      unverifiedProducts: 1,
      correctPct: 50,
      wrongPct: 25,
      unverifiedPct: 25,
      qualityPct: 50,
    });
    expect(summaryMatrix).toContainEqual(["Total Products Processed", "4"]);
    expect(summaryMatrix).toContainEqual(["Overall Matching Quality Percentage", "50%"]);
  });
});

describe("BulkMatch UI integration with dynamic Landscape Excel uploads", () => {
  it("displays 8-metric summary dashboard, 11-column results table with Matching Reason & Feedback, and downloads XLSX with Summary sheet", async () => {
    const sheetRows: unknown[][] = [
      [
        "",
        "Reference Product URL",
        "Reference Product Title",
        "Matched Product URL",
        "Matched Product Title",
        "Feedback",
      ],
      [
        "1",
        "https://seed.example.com/p1",
        "Acme Bottle 16 oz Blue",
        "https://cluster.example.com/c1",
        "Acme Bottle 16 oz Blue",
        "Check color",
      ],
      [
        "2",
        "https://seed.example.com/p2",
        "Acme Bottle 16 oz Blue",
        "https://cluster.example.com/c2",
        "Acme Bottle 32 oz Red",
        "",
      ],
      [
        "3",
        "https://seed.example.com/p3",
        "Acme Bottle 16 oz Blue",
        "",
        "Acme Bottle 16 oz Blue",
        "",
      ],
      [
        "4",
        "https://seed.example.com/p4",
        "Acme Bottle 16 oz Blue",
        "",
        "",
        "Missing matched side",
      ],
    ];

    const capturedSheets: Record<string, unknown[][]> = {};
    const capturedWorksheets: Record<string, Record<string, unknown>> = {};
    const sheetQueue: unknown[][][] = [];

    (window as unknown as { XLSX?: unknown }).XLSX = {
      read: () => ({ SheetNames: ["QA Sheet"], Sheets: { "QA Sheet": {} } }),
      utils: {
        sheet_to_json: () => sheetRows,
        aoa_to_sheet: (data: unknown[][]) => {
          sheetQueue.push(data);
          return { data };
        },
        book_new: () => ({ SheetNames: [], Sheets: {} }),
        book_append_sheet: (
          _wb: unknown,
          ws: Record<string, unknown> & { data: unknown[][] },
          name: string,
        ) => {
          capturedSheets[name] = ws.data;
          capturedWorksheets[name] = ws;
        },
      },
      write: () => new Uint8Array([80, 75, 3, 4]).buffer,
    };

    const matchSpy = vi.fn(
      async ({
        data,
      }: {
        data: { projectId: string; url1: string; url2: string; title1?: string; title2?: string };
      }) => {
        if (data.url1.endsWith("/p1") && data.url2.endsWith("/c1")) {
          return {
            verdict: "Correct" as const,
            matchMethod: "url" as const,
            reason: "Brand and capacity confirmed on source pages.",
            attributes: null,
          };
        }
        if (data.url1.endsWith("/p2") && data.url2.endsWith("/c2")) {
          return {
            verdict: "Wrong" as const,
            matchMethod: "url" as const,
            reason: "Capacity differs (16 oz vs 32 oz).",
            attributes: null,
          };
        }
        return {
          verdict: "Correct" as const,
          matchMethod: "title" as const,
          reason: "Matched using product titles after URL fallback.",
          attributes: null,
        };
      },
    );

    vi.doMock("@/lib/match.functions", () => ({
      runProductMatch: matchSpy,
    }));

    let downloadedName = "";
    const origBlob = globalThis.Blob;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origCreateElement = document.createElement.bind(document);
    globalThis.Blob = class MockBlob {
      constructor(
        public parts: BlobPart[],
        public options?: BlobPropertyBag,
      ) {}
    } as unknown as typeof Blob;
    URL.createObjectURL = vi.fn(() => "blob:mock-xlsx");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {
          downloadedName = (el as HTMLAnchorElement).download;
        });
      }
      return el;
    });

    vi.resetModules();
    const { BulkMatch } = await import("@/components/matchqa/Matching");
    const { container } = render(
      <BulkMatch
        project={{
          id: "proj-1",
          name: "Test Project",
          website: "https://example.com",
          instructions: "Exact match",
        }}
      />,
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = {
      name: "landscape-cluster.xlsx",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as unknown as File;

    const origFileReader = globalThis.FileReader;
    class MockFileReader {
      onload: ((ev: ProgressEvent<FileReader>) => void) | null = null;
      readAsArrayBuffer() {
        this.onload?.({
          target: { result: new ArrayBuffer(8) },
        } as unknown as ProgressEvent<FileReader>);
      }
    }
    globalThis.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    expect(await screen.findByText(/landscape-cluster\.xlsx/i)).toBeInTheDocument();
    expect(screen.getByText(/4 rows detected/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Download Results/i })).toBeInTheDocument();
    });

    // Summary Dashboard counts & percentages (2 Correct = 50%, 1 Wrong = 25%, 1 Unverified = 25%, Quality = 50%)
    const dashboard = screen.getByLabelText("Matching summary and results");
    expect(within(dashboard).getByText("Total Products Processed")).toBeInTheDocument();
    expect(within(dashboard).getByText("Correct Matches")).toBeInTheDocument();
    expect(within(dashboard).getByText("Wrong Matches")).toBeInTheDocument();
    expect(within(dashboard).getByText("Unverified Products")).toBeInTheDocument();
    expect(within(dashboard).getByText("Correct Match Percentage")).toBeInTheDocument();
    expect(within(dashboard).getByText("Wrong Match Percentage")).toBeInTheDocument();
    expect(within(dashboard).getByText("Unverified Percentage")).toBeInTheDocument();
    expect(within(dashboard).getByText("Overall Matching Quality Percentage")).toBeInTheDocument();
    expect(within(dashboard).getAllByText("50%").length).toBeGreaterThanOrEqual(2);
    expect(within(dashboard).getAllByText("25%").length).toBeGreaterThanOrEqual(2);

    // Scrollable results table inside the tool: separate Correct Match, Wrong Match, Unable to Verify, and Reason columns
    const tableRegion = screen.getByRole("region", { name: "Processed matching table" });
    const headers = Array.from(tableRegion.querySelectorAll("thead th")).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual([
      "#",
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
    ]);
    const uiCorrectIdx = headers.indexOf("CORRECT MATCH");
    const uiWrongIdx = headers.indexOf("WRONG MATCH");
    const uiUnableIdx = headers.indexOf("UNABLE TO VERIFY");
    const uiReasonIdx = headers.indexOf("Reason");
    const uiFeedbackIdx = headers.indexOf("Feedback");
    expect(uiWrongIdx).toBe(uiCorrectIdx + 1);
    expect(uiUnableIdx).toBe(uiWrongIdx + 1);
    expect(uiReasonIdx).toBe(uiUnableIdx + 1);

    const bodyRows = Array.from(tableRegion.querySelectorAll("tbody tr"));
    expect(bodyRows).toHaveLength(4);
    for (const tr of bodyRows) {
      const cells = Array.from(tr.querySelectorAll("td"));
      expect(cells[uiFeedbackIdx]?.textContent?.trim()).not.toBe("");
    }

    // Row 0: CORRECT MATCH (green) -> only CORRECT MATCH populated; WRONG MATCH, UNABLE TO VERIFY, and Reason blank
    const row0Cells = Array.from(bodyRows[0]!.querySelectorAll("td"));
    expect(row0Cells[uiCorrectIdx]?.textContent?.trim()).toBe("CORRECT MATCH");
    expect(row0Cells[uiCorrectIdx]?.querySelector(".pill-active")).not.toBeNull();
    expect(row0Cells[uiWrongIdx]?.textContent?.trim()).toBe("");
    expect(row0Cells[uiUnableIdx]?.textContent?.trim()).toBe("");
    expect(row0Cells[uiReasonIdx]?.textContent?.trim()).toBe("");
    expect(bodyRows[0]?.textContent).toContain("URL-based comparison");
    expect(bodyRows[0]?.textContent).toContain("Sheet note: Check color");

    // Row 1: WRONG MATCH (red) -> only WRONG MATCH populated + short specific Reason; other status columns blank
    const row1Cells = Array.from(bodyRows[1]!.querySelectorAll("td"));
    expect(row1Cells[uiCorrectIdx]?.textContent?.trim()).toBe("");
    expect(row1Cells[uiWrongIdx]?.textContent?.trim()).toBe("WRONG MATCH");
    expect(row1Cells[uiWrongIdx]?.querySelector(".pill-inactive")).not.toBeNull();
    expect(row1Cells[uiUnableIdx]?.textContent?.trim()).toBe("");
    expect(row1Cells[uiReasonIdx]?.textContent?.trim()).toBe("Capacity differs (16 oz vs 32 oz).");

    // Row 2: CORRECT MATCH via Title-based fallback -> blank Reason
    const row2Cells = Array.from(bodyRows[2]!.querySelectorAll("td"));
    expect(row2Cells[uiCorrectIdx]?.textContent?.trim()).toBe("CORRECT MATCH");
    expect(row2Cells[uiWrongIdx]?.textContent?.trim()).toBe("");
    expect(row2Cells[uiUnableIdx]?.textContent?.trim()).toBe("");
    expect(row2Cells[uiReasonIdx]?.textContent?.trim()).toBe("");
    expect(bodyRows[2]?.textContent).toContain("Title-based fallback");

    // Row 3: UNABLE TO VERIFY (yellow) -> only UNABLE TO VERIFY populated + short reason
    const row3Cells = Array.from(bodyRows[3]!.querySelectorAll("td"));
    expect(row3Cells[uiCorrectIdx]?.textContent?.trim()).toBe("");
    expect(row3Cells[uiWrongIdx]?.textContent?.trim()).toBe("");
    expect(row3Cells[uiUnableIdx]?.textContent?.trim()).toBe("UNABLE TO VERIFY");
    expect(row3Cells[uiUnableIdx]?.querySelector(".pill-warn")).not.toBeNull();
    expect(row3Cells[uiReasonIdx]?.textContent?.trim()).toBe(
      "Missing product URL and Product Title in one of the columns.",
    );

    // Filter controls: filter by CORRECT MATCH, WRONG MATCH, UNABLE TO VERIFY, and text search
    const filterBar = screen.getByRole("region", { name: "Results table filters" });
    fireEvent.click(within(filterBar).getByRole("button", { name: /WRONG MATCH \(1\)/i }));
    expect(tableRegion.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(within(filterBar).getByText("Showing 1 of 4")).toBeInTheDocument();

    fireEvent.click(within(filterBar).getByRole("button", { name: /UNABLE TO VERIFY \(1\)/i }));
    expect(tableRegion.querySelectorAll("tbody tr")).toHaveLength(1);

    fireEvent.click(within(filterBar).getByRole("button", { name: /CORRECT MATCH \(2\)/i }));
    expect(tableRegion.querySelectorAll("tbody tr")).toHaveLength(2);

    fireEvent.change(within(filterBar).getByLabelText("Filter matching results"), {
      target: { value: "Check color" },
    });
    expect(tableRegion.querySelectorAll("tbody tr")).toHaveLength(1);

    fireEvent.click(within(filterBar).getByRole("button", { name: "Clear filter" }));
    expect(tableRegion.querySelectorAll("tbody tr")).toHaveLength(4);

    // Download Excel (.xlsx) results with main sheet, Summary sheet, same-row columns, and Green/Red/Yellow cell colors
    fireEvent.click(screen.getByRole("button", { name: /Download Results/i }));
    await waitFor(() => {
      expect(capturedSheets["QA Sheet"]?.length).toBe(sheetRows.length);
    });
    expect(downloadedName).toBe("landscape-cluster - matched.xlsx");
    expect(capturedSheets["Summary"]).toBeDefined();
    expect(capturedSheets["Summary"]).toContainEqual(["Total Products Processed", "4"]);
    expect(capturedSheets["Summary"]).toContainEqual(["Correct Match Percentage", "50%"]);
    expect(capturedSheets["Summary"]).toContainEqual([
      "Overall Matching Quality Percentage",
      "50%",
    ]);

    const capturedExportMatrix = capturedSheets["QA Sheet"]!;
    const exportedHeaders = capturedExportMatrix[0] as string[];
    const xlCorrectIdx = exportedHeaders.indexOf("CORRECT MATCH");
    const xlWrongIdx = exportedHeaders.indexOf("WRONG MATCH");
    const xlUnableIdx = exportedHeaders.indexOf("UNABLE TO VERIFY");
    const xlReasonIdx = exportedHeaders.indexOf("Reason");
    const xlFeedbackIdx = exportedHeaders.lastIndexOf("Feedback");
    expect(xlCorrectIdx).toBeGreaterThan(-1);
    expect(xlWrongIdx).toBe(xlCorrectIdx + 1);
    expect(xlUnableIdx).toBe(xlWrongIdx + 1);
    expect(xlReasonIdx).toBe(xlUnableIdx + 1);
    expect(exportedHeaders.slice(0, 6)).toEqual(sheetRows[0]);
    expect(exportedHeaders.slice(6)).toEqual([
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
    ]);
    expect(capturedExportMatrix[1]?.[xlCorrectIdx]).toBe("CORRECT MATCH");
    expect(capturedExportMatrix[1]?.[xlFeedbackIdx]).toContain("Sheet note: Check color");
    expect(capturedExportMatrix[2]?.[xlWrongIdx]).toBe("WRONG MATCH");
    expect(String(capturedExportMatrix[2]?.[xlReasonIdx])).toContain("Capacity differs");
    expect(capturedExportMatrix[3]?.[xlCorrectIdx]).toBe("CORRECT MATCH");
    expect(capturedExportMatrix[4]?.[xlUnableIdx]).toBe("UNABLE TO VERIFY");
    expect(String(capturedExportMatrix[4]?.[xlReasonIdx])).toContain(
      "Missing product URL and Product Title",
    );

    // Verify Excel cell colors (Green, Red, Yellow) on the exported worksheet
    const qaWs = capturedWorksheets["QA Sheet"]!;
    const toA1 = (r: number, c: number) => `${String.fromCharCode(65 + c)}${r + 1}`;
    const row1CorrectStyle = qaWs[toA1(1, xlCorrectIdx)] as {
      s?: { fill?: { fgColor?: { rgb?: string } } };
    };
    const row2WrongStyle = qaWs[toA1(2, xlWrongIdx)] as {
      s?: { fill?: { fgColor?: { rgb?: string } } };
    };
    const row4UnableStyle = qaWs[toA1(4, xlUnableIdx)] as {
      s?: { fill?: { fgColor?: { rgb?: string } } };
    };
    expect(row1CorrectStyle?.s?.fill?.fgColor?.rgb).toBe("DCFCE7");
    expect(row2WrongStyle?.s?.fill?.fgColor?.rgb).toBe("FEE2E2");
    expect(row4UnableStyle?.s?.fill?.fgColor?.rgb).toBe("FEF9C3");

    globalThis.FileReader = origFileReader;
    globalThis.Blob = origBlob;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/match.functions");
  });

  it("falls back cleanly to CSV download with summary percentages when SheetJS write helpers are absent", async () => {
    const sheetRows: unknown[][] = [
      ["", "Seed URL", "Seed Title"],
      ["", "https://seed.example.com/p1", "Acme Bottle 16 oz Blue"],
      ["", "", ""],
      ["", "Cluster URL", "Cluster Title"],
      ["", "https://cluster.example.com/c1", "Acme Bottle 16 oz Blue"],
    ];

    (window as unknown as { XLSX?: unknown }).XLSX = {
      read: () => ({ SheetNames: ["Sheet1"], Sheets: { Sheet1: {} } }),
      utils: { sheet_to_json: () => sheetRows },
    };

    const matchSpy = vi.fn(async () => ({
      verdict: "Correct" as const,
      matchMethod: "url" as const,
      reason: "Matched via URL.",
      attributes: null,
    }));

    vi.doMock("@/lib/match.functions", () => ({
      runProductMatch: matchSpy,
    }));

    let capturedCsv = "";
    const origBlob = globalThis.Blob;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    globalThis.Blob = class MockBlob {
      constructor(parts: BlobPart[]) {
        capturedCsv = parts.map((p) => String(p)).join("");
      }
    } as unknown as typeof Blob;
    URL.createObjectURL = vi.fn(() => "blob:mock-csv");
    URL.revokeObjectURL = vi.fn();

    vi.resetModules();
    const { BulkMatch } = await import("@/components/matchqa/Matching");
    const { container } = render(
      <BulkMatch
        project={{
          id: "proj-1",
          name: "Test Project",
          website: "https://example.com",
          instructions: "Exact match",
        }}
      />,
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = {
      name: "fallback-csv.xlsx",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as unknown as File;

    const origFileReader = globalThis.FileReader;
    class MockFileReader {
      onload: ((ev: ProgressEvent<FileReader>) => void) | null = null;
      readAsArrayBuffer() {
        this.onload?.({
          target: { result: new ArrayBuffer(8) },
        } as unknown as ProgressEvent<FileReader>);
      }
    }
    globalThis.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(fileInput, { target: { files: [fakeFile] } });
    expect(await screen.findByText(/1 rows detected/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Download Results/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Download Results/i }));
    await waitFor(() => {
      expect(capturedCsv).not.toBe("");
    });

    expect(capturedCsv).toContain(
      '"CORRECT MATCH","WRONG MATCH","UNABLE TO VERIFY","Reason","Comparison Method","Feedback"',
    );
    expect(capturedCsv).toContain("CORRECT MATCH");
    expect(capturedCsv).toContain(
      "Confirmed match from source product pages. Approved as Correct Match.",
    );
    expect(capturedCsv).toContain('"Summary Metric","Value"');
    expect(capturedCsv).toContain('"Overall Matching Quality Percentage","100%"');

    globalThis.FileReader = origFileReader;
    globalThis.Blob = origBlob;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.doUnmock("@/lib/match.functions");
  });
});

describe("AI Check CSV upload workflow", () => {
  it("integrates existing BulkMatch inside AI Check and processes uploaded QC CSV files using project rules", async () => {
    delete (window as unknown as { XLSX?: unknown }).XLSX;

    const csvContent = [
      "Reference Product URL,Reference Product Title,Matched Product URL,Matched Product Title",
      "https://www.amazon.com/dp/B001,Acme Bottle 16 oz,https://www.walmart.com/ip/1,Acme Bottle 16 oz",
      "https://www.amazon.com/dp/B002,Acme Bottle 16 oz,https://www.walmart.com/ip/2,Acme Bottle 32 oz",
    ].join("\n");
    const csvBuffer = new TextEncoder().encode(csvContent).buffer;

    const origFileReader = globalThis.FileReader;
    class CsvMockFileReader {
      onload: ((ev: ProgressEvent<FileReader>) => void) | null = null;
      readAsArrayBuffer() {
        this.onload?.({
          target: { result: csvBuffer },
        } as unknown as ProgressEvent<FileReader>);
      }
    }
    globalThis.FileReader = CsvMockFileReader as unknown as typeof FileReader;

    const matchSpy = vi.fn(
      async ({
        data,
      }: {
        data: { projectId: string; url1: string; url2: string; title1?: string; title2?: string };
      }) => {
        if (data.url1.endsWith("B001")) {
          return {
            verdict: "Correct" as const,
            matchMethod: "url" as const,
            reason: "Brand and size confirmed.",
            attributes: null,
          };
        }
        return {
          verdict: "Wrong" as const,
          matchMethod: "url" as const,
          reason: "Capacity differs (16 oz vs 32 oz).",
          attributes: null,
        };
      },
    );

    vi.doMock("@/lib/match.functions", () => ({
      runProductMatch: matchSpy,
    }));
    vi.doMock("@tanstack/react-router", () => ({
      Link: ({
        children,
        to,
        className,
      }: {
        children: React.ReactNode;
        to: string;
        className?: string;
      }) => (
        <a href={to} className={className}>
          {children}
        </a>
      ),
      useNavigate: () => vi.fn(),
    }));

    vi.resetModules();
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { ShellProvider } = await import("@/components/matchqa/shell-context");
    const { AiCheckPage } = await import("@/components/matchqa/AiCheckPage");

    const qcClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcClient.setQueryData(["sheets"], []);
    qcClient.setQueryData(
      ["projects"],
      [
        {
          id: "proj-ai-qc",
          name: "Amazon QC Project",
          website: "https://www.amazon.com/",
          instructions: "Exact match required",
        },
      ],
    );

    const { container } = render(
      <QueryClientProvider client={qcClient}>
        <ShellProvider userId="qc-user-1">
          <AiCheckPage
            me={{
              id: "qc-user-1",
              username: "qc1",
              name: "Priya QC",
              role: "qc",
              isActive: true,
            }}
          />
        </ShellProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "AI Check" })).toBeInTheDocument();
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput.getAttribute("accept")).toContain(".csv");

    fireEvent.change(fileInput, {
      target: {
        files: [{ name: "qc-check.csv" } as unknown as File],
      },
    });

    expect(await screen.findByText(/qc-check\.csv/i)).toBeInTheDocument();
    expect(screen.getByText(/2 rows detected/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Download Results/i })).toBeInTheDocument();
    });

    const tableRegion = screen.getByRole("region", { name: "Processed matching table" });
    expect(
      within(tableRegion).getByText("CORRECT MATCH", { selector: "span" }),
    ).toBeInTheDocument();
    expect(within(tableRegion).getByText("WRONG MATCH", { selector: "span" })).toBeInTheDocument();
    expect(within(tableRegion).getByText("Capacity differs (16 oz vs 32 oz).")).toBeInTheDocument();

    globalThis.FileReader = origFileReader;
    vi.doUnmock("@/lib/match.functions");
    vi.doUnmock("@tanstack/react-router");
  });
});

describe("Website-Based Seed Identification & Competitor Comparison", () => {
  it("identifies Seed products using Project Website (even in flipped columns) and filters out non-project rows", () => {
    const sheet: unknown[][] = [
      [
        "Account ID",
        "Website 1",
        "Product Title 1",
        "Product URL 1",
        "Website 2",
        "Product Title 2",
        "Product URL 2",
      ],
      [
        "ACC-101",
        "Amazon",
        "Sony WH-1000XM5 Wireless Headphones Black",
        "https://www.amazon.com/dp/B09XS7JWHH",
        "Walmart",
        "Sony WH-1000XM5 Wireless Headphones Black",
        "https://www.walmart.com/ip/sony-xm5/12345",
      ],
      [
        "ACC-102",
        "Target",
        "Dyson V15 Detect Cordless Vacuum",
        "https://www.target.com/p/dyson-v15/-/A-111",
        "Amazon",
        "Dyson V15 Detect Plus Cordless Vacuum",
        "https://www.amazon.com/dp/B09ABC1234",
      ],
      [
        "ACC-103",
        "https://www.amazon.com/",
        "KitchenAid Artisan 5 Qt Stand Mixer",
        "https://amzn.to/3kitchen",
        "Best Buy",
        "KitchenAid 7 Qt Bowl-Lift Mixer",
        "https://www.bestbuy.com/site/kitchenaid/555.p",
      ],
      [
        "ACC-104",
        "Walmart",
        "Rubbermaid 32 gal Trash Can",
        "https://www.walmart.com/ip/brute-32/999",
        "Best Buy",
        "Rubbermaid 44 gal Trash Can",
        "https://www.bestbuy.com/site/brute-44/888.p",
      ],
    ];

    // With Amazon as Project Website, only rows containing Amazon are selected; ACC-102 flips Amazon into Seed.
    const amazonParsed = parseLandscapeProductSheet(sheet, "https://www.amazon.com/")!;
    expect(amazonParsed.rows).toHaveLength(3);
    expect(amazonParsed.rows[0]).toMatchObject({
      accountId: "ACC-101",
      seedWebsite: "Amazon",
      cdTitle: "Sony WH-1000XM5 Wireless Headphones Black",
      cdUrl: "https://www.amazon.com/dp/B09XS7JWHH",
      competitorWebsite: "Walmart",
      clusterTitle: "Sony WH-1000XM5 Wireless Headphones Black",
      clusterUrl: "https://www.walmart.com/ip/sony-xm5/12345",
    });
    expect(amazonParsed.rows[1]).toMatchObject({
      accountId: "ACC-102",
      seedWebsite: "Amazon",
      cdTitle: "Dyson V15 Detect Plus Cordless Vacuum",
      cdUrl: "https://www.amazon.com/dp/B09ABC1234",
      competitorWebsite: "Target",
      clusterTitle: "Dyson V15 Detect Cordless Vacuum",
      clusterUrl: "https://www.target.com/p/dyson-v15/-/A-111",
    });
    expect(amazonParsed.rows[2]).toMatchObject({
      accountId: "ACC-103",
      seedWebsite: "Amazon",
      competitorWebsite: "Best Buy",
    });

    // Switching Project Website to Walmart picks ACC-101 (flipped to Walmart Seed -> Amazon Comp) and ACC-104 (Walmart -> Best Buy)
    const walmartParsed = parseLandscapeProductSheet(sheet, "walmart.com")!;
    expect(walmartParsed.rows).toHaveLength(2);
    expect(walmartParsed.rows[0]).toMatchObject({
      accountId: "ACC-101",
      seedWebsite: "Walmart",
      competitorWebsite: "Amazon",
    });
    expect(walmartParsed.rows[1]).toMatchObject({
      accountId: "ACC-104",
      seedWebsite: "Walmart",
      competitorWebsite: "Best Buy",
    });
  });

  it("pairs vertical Competitor Sheets by Account ID without cross-pairing unrelated accounts", () => {
    const sheet: unknown[][] = [
      ["Account ID", "Website", "Product Title", "Product URL"],
      [
        "ACC-101",
        "Amazon",
        "Apple AirPods Pro 2nd Generation",
        "https://www.amazon.com/dp/B0CHWRXH8B",
      ],
      [
        "ACC-101",
        "Walmart",
        "Apple AirPods Pro (2nd Gen)",
        "https://www.walmart.com/ip/airpods-pro-2/101",
      ],
      [
        "ACC-101",
        "Target",
        "Apple AirPods 3rd Generation",
        "https://www.target.com/p/airpods-3/-/A-202",
      ],
      [
        "ACC-102",
        "Best Buy",
        "Samsung Galaxy Tab S9 128GB",
        "https://www.bestbuy.com/site/tab-s9/303.p",
      ],
      [
        "ACC-102",
        "Amazon",
        "Samsung Galaxy Tab S9 128GB Graphite",
        "https://www.amazon.com/dp/B0C4B76K1V",
      ],
      [
        "ACC-103",
        "Walmart",
        "Unpaired Only Walmart Product",
        "https://www.walmart.com/ip/only-walmart/404",
      ],
    ];

    const parsed = parseLandscapeProductSheet(sheet, "https://www.amazon.com/")!;
    expect(parsed.rows).toHaveLength(3);

    // ACC-101 Amazon Seed pairs ONLY with ACC-101 Walmart & Target Competitors
    expect(parsed.rows[0]).toMatchObject({
      accountId: "ACC-101",
      seedWebsite: "Amazon",
      competitorWebsite: "Walmart",
      cdTitle: "Apple AirPods Pro 2nd Generation",
      clusterTitle: "Apple AirPods Pro (2nd Gen)",
    });
    expect(parsed.rows[1]).toMatchObject({
      accountId: "ACC-101",
      seedWebsite: "Amazon",
      competitorWebsite: "Target",
      cdTitle: "Apple AirPods Pro 2nd Generation",
      clusterTitle: "Apple AirPods 3rd Generation",
    });
    // ACC-102 Amazon Seed pairs ONLY with ACC-102 Best Buy (and never ACC-101 or ACC-103)
    expect(parsed.rows[2]).toMatchObject({
      accountId: "ACC-102",
      seedWebsite: "Amazon",
      competitorWebsite: "Best Buy",
      cdTitle: "Samsung Galaxy Tab S9 128GB Graphite",
      clusterTitle: "Samsung Galaxy Tab S9 128GB",
    });
  });

  it("displays Website-based results, Feedback right after Matching Reason, accurate unverified-excluded quality %, and exports Summary sheet", async () => {
    const sheetRows: unknown[][] = [
      ["Account ID", "Website", "Product Title", "Product URL"],
      [
        "ACC-1",
        "Amazon",
        "Bose QuietComfort Ultra Headphones",
        "https://www.amazon.com/dp/B0CCZ26B5V",
      ],
      [
        "ACC-1",
        "Best Buy",
        "Bose QuietComfort Ultra Wireless",
        "https://www.bestbuy.com/site/bose-qc/1.p",
      ],
      ["ACC-2", "Amazon", "Apple iPhone 15 Pro 256GB", "https://www.amazon.com/dp/B0CM5JV269"],
      ["ACC-2", "Walmart", "Apple iPhone 14 Pro 256GB", ""],
      ["ACC-3", "Amazon", "Generic Item", "https://www.amazon.com/dp/B000000001"],
      ["ACC-3", "Target", "Item 22", "https://www.target.com/p/item-22/-/A-1"],
    ];

    const capturedSheets: Record<string, unknown[][]> = {};
    (window as unknown as { XLSX?: unknown }).XLSX = {
      read: () => ({ SheetNames: ["Competitor Sheet"], Sheets: { "Competitor Sheet": {} } }),
      utils: {
        sheet_to_json: () => sheetRows,
        aoa_to_sheet: (data: unknown[][]) => ({ data }),
        book_new: () => ({ SheetNames: [], Sheets: {} }),
        book_append_sheet: (_wb: unknown, ws: { data: unknown[][] }, name: string) => {
          capturedSheets[name] = ws.data;
        },
      },
      write: () => new Uint8Array([80, 75, 3, 4]).buffer,
    };

    const matchSpy = vi.fn(
      async ({
        data,
      }: {
        data: { projectId: string; url1: string; url2: string; title1?: string; title2?: string };
      }) => {
        // Ensure Project Website URL ("https://www.amazon.com/") is NEVER passed as a product URL
        expect(data.url1).not.toBe("https://www.amazon.com/");
        if (data.url1.includes("B0CCZ26B5V")) {
          return {
            verdict: "Correct" as const,
            matchMethod: "url" as const,
            reason: "Brand and model confirmed from Amazon and Best Buy pages.",
            attributes: null,
          };
        }
        if (data.url1.includes("B0CM5JV269")) {
          return {
            verdict: "Wrong" as const,
            matchMethod: "title" as const,
            reason: "Edition differs (iPhone 15 vs iPhone 14).",
            attributes: null,
          };
        }
        return {
          verdict: "Not Verified" as const,
          matchMethod: "title" as const,
          reason: "Insufficient product information from URLs and titles.",
          attributes: null,
        };
      },
    );

    vi.doMock("@/lib/match.functions", () => ({
      runProductMatch: matchSpy,
    }));

    const origBlob = globalThis.Blob;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origCreateElement = document.createElement.bind(document);
    globalThis.Blob = class MockBlob {
      constructor(
        public parts: BlobPart[],
        public options?: BlobPropertyBag,
      ) {}
    } as unknown as typeof Blob;
    URL.createObjectURL = vi.fn(() => "blob:mock-xlsx-web");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {});
      }
      return el;
    });

    vi.resetModules();
    const { BulkMatch } = await import("@/components/matchqa/Matching");
    const { container } = render(
      <BulkMatch
        project={{
          id: "proj-amazon",
          name: "Amazon Competitor QA",
          website: "https://www.amazon.com/",
          instructions: "Verify exact product matches",
        }}
      />,
    );

    const origFileReader = globalThis.FileReader;
    class MockFileReader {
      onload: ((ev: ProgressEvent<FileReader>) => void) | null = null;
      readAsArrayBuffer() {
        this.onload?.({
          target: { result: new ArrayBuffer(8) },
        } as unknown as ProgressEvent<FileReader>);
      }
    }
    globalThis.FileReader = MockFileReader as unknown as typeof FileReader;

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          {
            name: "amazon-competitors.xlsx",
            arrayBuffer: async () => new ArrayBuffer(8),
          } as unknown as File,
        ],
      },
    });

    expect(await screen.findByText(/3 rows detected/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Download Results/i })).toBeInTheDocument();
    });

    // 1 Correct, 1 Wrong, 1 Unverified out of 3 -> 33.3% each; Unverified is NOT counted as Correct
    const dashboard = screen.getByLabelText("Matching summary and results");
    expect(within(dashboard).getByText("Seed Website:")).toBeInTheDocument();
    expect(within(dashboard).getAllByText("33.3%").length).toBe(4);

    const tableRegion = screen.getByRole("region", { name: "Processed matching table" });
    const rows = Array.from(tableRegion.querySelectorAll("tbody tr"));
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("ACC-1");
    expect(rows[0]?.textContent).toContain("Amazon");
    expect(rows[0]?.textContent).toContain("Best Buy");
    expect(rows[0]?.textContent).toContain("CORRECT MATCH");
    expect(rows[1]?.textContent).toContain("ACC-2");
    expect(rows[1]?.textContent).toContain("Walmart");
    expect(rows[1]?.textContent).toContain("WRONG MATCH");
    expect(rows[1]?.textContent).toContain("Edition differs (iPhone 15 vs iPhone 14).");
    expect(rows[2]?.textContent).toContain("ACC-3");
    expect(rows[2]?.textContent).toContain("Target");
    expect(rows[2]?.textContent).toContain("UNABLE TO VERIFY");
    expect(rows[2]?.textContent).toContain(
      "Insufficient product information from URLs and titles.",
    );

    // Download Workbook and inspect Summary + Competitor Sheet columns
    fireEvent.click(screen.getByRole("button", { name: /Download Results/i }));
    await waitFor(() => {
      expect(capturedSheets["Competitor Sheet"]).toBeDefined();
    });
    expect(capturedSheets["Summary"]).toContainEqual([
      "Project Website",
      "https://www.amazon.com/",
    ]);
    expect(capturedSheets["Summary"]).toContainEqual(["Correct Match Percentage", "33.3%"]);
    expect(capturedSheets["Summary"]).toContainEqual([
      "Overall Matching Quality Percentage",
      "33.3%",
    ]);

    globalThis.FileReader = origFileReader;
    globalThis.Blob = origBlob;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/match.functions");
  });
});
