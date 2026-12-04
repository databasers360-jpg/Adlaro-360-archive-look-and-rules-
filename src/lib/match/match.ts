import { compareProducts } from "./compare";
import { extractProductAttributes } from "./extract-attributes";
import { buildMatchFeedback } from "./feedback";
import { fetchProductPage } from "./fetch-page";
import { compareProductTitles } from "./title-match";
import type { MatchResult, ProductAttributes } from "./types";

export interface MatchProductOptions {
  title1?: string | undefined;
  title2?: string | undefined;
}

function unretrievablePlaceholder(url: string, title?: string): ProductAttributes {
  return {
    url,
    retrievable: false,
    fetchError: url ? "Could not retrieve the product page" : "URL unavailable",
    name: title?.trim() || undefined,
  };
}

function withFeedback(result: MatchResult, hasBothUrls: boolean): MatchResult {
  return {
    ...result,
    feedback: result.feedback || buildMatchFeedback(result, { hasBothUrls }),
  };
}

export async function matchProducts(
  instructions: string,
  url1: string,
  url2: string,
  options?: MatchProductOptions,
): Promise<MatchResult> {
  const cleanUrl1 = url1.trim();
  const cleanUrl2 = url2.trim();
  const title1 = options?.title1?.trim() ?? "";
  const title2 = options?.title2?.trim() ?? "";
  const hasTitlePair = Boolean(title1 && title2);
  const hasBothUrls = Boolean(cleanUrl1 && cleanUrl2);

  // PRIORITY 1: URL-BASED MATCHING (Always attempted first whenever URLs are present)
  if (hasBothUrls) {
    const [page1, page2] = await Promise.all([
      fetchProductPage(cleanUrl1),
      fetchProductPage(cleanUrl2),
    ]);
    const attr1 = extractProductAttributes(cleanUrl1, page1);
    const attr2 = extractProductAttributes(cleanUrl2, page2);
    const attributes = { url1: attr1, url2: attr2 };

    if (attr1.retrievable && attr2.retrievable) {
      const urlComparison = compareProducts(attr1, attr2, instructions);
      if (urlComparison.verdict !== "Not Verified") {
        return withFeedback({ ...urlComparison, attributes, matchMethod: "url" }, true);
      }
      const resolvedTitle1 = title1 || attr1.name || "";
      const resolvedTitle2 = title2 || attr2.name || "";
      if (hasTitlePair || (resolvedTitle1 && resolvedTitle2)) {
        return withFeedback(
          compareProductTitles(
            resolvedTitle1,
            resolvedTitle2,
            instructions,
            cleanUrl1,
            cleanUrl2,
            attributes,
            "URL details were insufficient to verify; fell back to title comparison.",
          ),
          true,
        );
      }
      return withFeedback({ ...urlComparison, attributes, matchMethod: "url" }, true);
    }

    // One or both URLs could not be accessed/parsed -> use available URL name + Excel titles independently
    const resolvedTitle1 = title1 || (attr1.retrievable ? (attr1.name ?? "") : "");
    const resolvedTitle2 = title2 || (attr2.retrievable ? (attr2.name ?? "") : "");
    if (resolvedTitle1 && resolvedTitle2) {
      const fallbackReason =
        !attr1.retrievable && !attr2.retrievable
          ? "URLs could not be accessed; fell back to title comparison."
          : attr1.retrievable
            ? "Second URL could not be accessed; fell back to title comparison."
            : "First URL could not be accessed; fell back to title comparison.";
      return withFeedback(
        compareProductTitles(
          resolvedTitle1,
          resolvedTitle2,
          instructions,
          cleanUrl1,
          cleanUrl2,
          attributes,
          fallbackReason,
        ),
        true,
      );
    }

    if (!attr1.retrievable && !attr2.retrievable) {
      return withFeedback(
        {
          verdict: "Not Verified",
          reason:
            "Neither product page could be opened and product titles are unavailable. The URLs may be invalid, require a login, or the sites may be blocking automated access.",
          attributes,
          matchMethod: "url",
        },
        true,
      );
    }

    const which = attr1.retrievable ? "second" : "first";
    const missingUrl = attr1.retrievable ? cleanUrl2 : cleanUrl1;
    return withFeedback(
      {
        verdict: "Not Verified",
        reason: `The ${which} product page (${missingUrl}) could not be opened and no fallback product title is available for comparison.`,
        attributes,
        matchMethod: "url",
      },
      true,
    );
  }

  // One or both URLs unavailable -> fetch any single available URL first, then fall back to Priority 2 Titles
  if (cleanUrl1 || cleanUrl2 || hasTitlePair) {
    const [page1, page2] = await Promise.all([
      cleanUrl1 ? fetchProductPage(cleanUrl1) : Promise.resolve(null),
      cleanUrl2 ? fetchProductPage(cleanUrl2) : Promise.resolve(null),
    ]);
    const attr1 = cleanUrl1
      ? extractProductAttributes(cleanUrl1, page1)
      : unretrievablePlaceholder("", title1);
    const attr2 = cleanUrl2
      ? extractProductAttributes(cleanUrl2, page2)
      : unretrievablePlaceholder("", title2);

    const resolvedTitle1 = title1 || (attr1.retrievable ? (attr1.name ?? "") : "");
    const resolvedTitle2 = title2 || (attr2.retrievable ? (attr2.name ?? "") : "");

    if (resolvedTitle1 && resolvedTitle2) {
      return withFeedback(
        compareProductTitles(
          resolvedTitle1,
          resolvedTitle2,
          instructions,
          cleanUrl1,
          cleanUrl2,
          { url1: attr1, url2: attr2 },
          "URL unavailable; fell back to title comparison.",
        ),
        false,
      );
    }
  }

  return withFeedback(
    {
      verdict: "Not Verified",
      reason: "Missing product URL and Product Title in one of the columns.",
      attributes: null,
      matchMethod: "url",
    },
    false,
  );
}
