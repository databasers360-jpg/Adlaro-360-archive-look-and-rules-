import type { FetchedPage } from "./fetch-page";
import { decodeEntities, extractPageMeta, htmlToText, type PageMeta } from "./page-parse";
import type { ProductAttributes } from "./types";

const GENERIC_WORDS = new Set([
  "number",
  "model",
  "item",
  "part",
  "manufacturer",
  "mfr",
  "code",
  "sku",
  "id",
  "product",
  "brand",
  "type",
  "category",
  "description",
  "specifications",
  "specification",
  "specs",
  "details",
  "none",
  "na",
  "n/a",
  "yes",
  "no",
  "true",
  "false",
  "unknown",
]);

const MODEL_LABEL =
  /(?:Manufacturer\s*(?:#|Part(?:\s*Number)?)|Mfr\.?\s*#?|Model\s*(?:#|No\.?|Number)|MPN)\s*[:#]?\s*([A-Z0-9][A-Z0-9.-]{2,20})/gi;

const COLOR_WORDS = [
  "gray",
  "grey",
  "black",
  "blue",
  "red",
  "green",
  "white",
  "yellow",
  "brown",
  "orange",
  "beige",
  "clear",
  "silver",
  "gold",
  "navy",
];

const MATERIAL_WORDS = [
  "stainless steel",
  "polyethylene",
  "polypropylene",
  "aluminum",
  "plastic",
  "resin",
  "rubber",
  "steel",
  "wood",
  "metal",
  "polymer",
];

const KEY_SPECS_LENGTH = 500;

function isValidModelNumber(s: string): boolean {
  if (s.length < 3 || s.length > 25) return false;
  if (GENERIC_WORDS.has(s.toLowerCase())) return false;
  return /\d/.test(s) && /^[A-Z0-9][A-Z0-9.-]+$/i.test(s);
}

export function findModel(text: string, meta: PageMeta, name: string): string | undefined {
  for (const m of text.matchAll(MODEL_LABEL)) {
    if (m[1] && isValidModelNumber(m[1])) return m[1];
  }
  const mpn = meta.values["product:mpn"];
  if (mpn && isValidModelNumber(mpn) && mpn !== meta.values["product:gtin"]) return mpn;
  const paren = /\(([A-Z0-9][A-Z0-9-]{3,20})\)/i.exec(name)?.[1];
  if (paren && isValidModelNumber(paren)) return paren;
  return undefined;
}

function findRetailerSku(text: string, url: string, meta: PageMeta): string | undefined {
  const itemId = /Item\s*(?:#|No\.?|Number)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,20})/i.exec(text)?.[1];
  return (
    meta.values["product:sku"] ||
    /product_(\d+)/i.exec(url)?.[1] ||
    /\/Product\/Detail\/([A-Z]-\d+)/i.exec(url)?.[1] ||
    (itemId && /\d/.test(itemId) ? itemId : undefined)
  );
}

export function findUpc(text: string, meta: PageMeta): string | undefined {
  return meta.values["product:gtin"] || /(?:UPC|GTIN|EAN)\s*[:#]?\s*(\d{8,14})/i.exec(text)?.[1];
}

function findSpecSection(text: string): string {
  const lower = text.toLowerCase();
  const anchors = [
    "specification",
    "product detail",
    "technical detail",
    "item detail",
    "product overview",
    "dimensions",
  ];
  let idx = -1;
  for (const anchor of anchors) {
    const found = lower.indexOf(anchor);
    if (found >= 0 && (idx === -1 || found < idx)) {
      idx = found;
    }
  }
  return idx >= 0 ? text.substring(idx, idx + KEY_SPECS_LENGTH).trim() : "";
}

function findLabeledBrand(text: string): string | undefined {
  const match =
    /\b(?:Brand|Manufacturer)\s*[:#]\s*([A-Za-z0-9][A-Za-z0-9 &.'-]{1,40}?)(?=\s*(?:,|;|\||Model|Mfr|UPC|GTIN|SKU|Item|Color|Colour|Material|Capacity|Size|$))/i.exec(
      text,
    );
  const candidate = match?.[1]?.trim();
  if (!candidate || GENERIC_WORDS.has(candidate.toLowerCase())) return undefined;
  return candidate;
}

function isBotOrErrorPage(name: string, text: string): boolean {
  const sample = `${name} ${text.slice(0, 400)}`.toLowerCase();
  return /\b(?:access denied|just a moment|attention required|robot or human|captcha|are you a human|page not found|404 not found|403 forbidden|enable cookies|browser check)\b/.test(
    sample,
  );
}

export function findColor(name: string, keySpecs: string, meta: PageMeta): string | undefined {
  if (meta.values["product:color"]) return meta.values["product:color"];
  const labeled = /Colou?r\s*[:#]?\s*([A-Za-z]+)/i.exec(keySpecs)?.[1];
  if (labeled) return labeled;
  const fromName = COLOR_WORDS.find((c) => new RegExp(`\\b${c}\\b`, "i").test(name));
  return fromName ? fromName.charAt(0).toUpperCase() + fromName.slice(1) : undefined;
}

export function findMaterial(name: string, keySpecs: string, meta: PageMeta): string | undefined {
  if (meta.values["product:material"]) return meta.values["product:material"];
  const labeled = /Material\s*[:#]?\s*([A-Za-z]+(?:\s[A-Za-z]+){0,2})/i.exec(keySpecs)?.[1];
  if (labeled) return labeled;
  const fromName = MATERIAL_WORDS.find((m) => new RegExp(`\\b${m}\\b`, "i").test(name));
  return fromName ? fromName.charAt(0).toUpperCase() + fromName.slice(1) : undefined;
}

export function findCapacity(name: string, keySpecs: string): string | undefined {
  const unit = "(gallons?|gal|oz|ounces?|liters?|l|ml|quarts?|qt|pounds?|lbs?)";
  const fromName = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}\\b`, "i").exec(name);
  if (fromName) return `${fromName[1]} ${fromName[2]}`;
  const labeled = new RegExp(
    `(?:Capacity|Volume)\\s*[:#]?\\s*(\\d+(?:\\.\\d+)?)\\s*${unit}`,
    "i",
  ).exec(keySpecs);
  return labeled ? `${labeled[1]} ${labeled[2]}` : undefined;
}

export function findWheels(name: string, keySpecs: string): string | undefined {
  const sources = `${name} ${keySpecs}`;
  if (/\bnon-?wheeled\b|\bno wheels\b/i.test(sources)) return "Non-wheeled";
  if (/\bwheeled\b|\bwheels?\b/i.test(sources)) return "Wheeled";
  return undefined;
}

export function findPack(name: string, keySpecs: string): string | undefined {
  const source = `${name} ${keySpecs}`.toLowerCase();
  const m = /(\d+)\s*-?\s*pack\b/.exec(source) ?? /pack\s*of\s*(\d+)/.exec(source);
  return m ? m[0] : undefined;
}

export function findSize(keySpecs: string): string | undefined {
  return /(?:Size(?:\s*\([^)]*\))?|Net Wt)\s*[:#]?\s*([0-9.]+\s*(?:oz|fl oz|ml|L|g|kg|lb|lbs|ct|count|sheets|rolls|pack))/i.exec(
    keySpecs,
  )?.[1];
}

export function findGender(name: string, type: string | undefined): string | undefined {
  const source = `${name} ${type ?? ""}`.toLowerCase();
  if (/\bwomen'?s?\b/.test(source)) return "Women's";
  if (/\bmen'?s?\b/.test(source)) return "Men's";
  if (/\bboys?\b/.test(source)) return "Boys'";
  if (/\bgirls?\b/.test(source)) return "Girls'";
  if (/\bunisex\b/.test(source)) return "Unisex";
  if (/\b(?:kids?|children)\b/.test(source)) return "Kids";
  return undefined;
}

function findImages(meta: PageMeta, finalUrl: string): string[] {
  const candidates = [meta.values["og:image"], meta.values["twitter:image"], ...meta.images];
  const resolved = candidates.flatMap((c) => {
    if (!c) return [];
    try {
      return [new URL(c, finalUrl).href];
    } catch {
      return [];
    }
  });
  return [...new Set(resolved)].slice(0, 3);
}

function cleanName(raw: string | undefined): string {
  return decodeEntities(raw ?? "")
    .split("|")[0]!
    .replace(/\s+/g, " ")
    .trim();
}

export function extractProductAttributes(url: string, page: FetchedPage | null): ProductAttributes {
  if (!page) {
    return { url, retrievable: false, fetchError: "Could not retrieve the product page" };
  }
  const { html, finalUrl } = page;
  const meta = extractPageMeta(html);
  const text = htmlToText(html);
  const name = cleanName(
    meta.values["product:name"] || meta.values["og:title"] || meta.values["title"],
  );
  if (
    !meta.values["product:name"] &&
    !meta.values["product:mpn"] &&
    !meta.values["product:gtin"] &&
    isBotOrErrorPage(name, text)
  ) {
    return {
      url: finalUrl,
      retrievable: false,
      fetchError: "The page returned an access check or error page",
    };
  }

  const keySpecs = findSpecSection(text);
  const type = meta.values["product:category"] || meta.values["breadcrumb:category"];
  const brand =
    meta.values["product:brand"] || meta.values["brand"] || findLabeledBrand(keySpecs || text);
  const model = findModel(text, meta, name);
  const upc = findUpc(text, meta);
  const retailerSku = findRetailerSku(text, finalUrl, meta);
  const hasCommercialPageSignal =
    Boolean(name) && /\$\s*\d+(?:\.\d{2})?|\badd to cart\b|\bin stock\b/i.test(text);

  const hasProductData = Boolean(
    meta.values["product:name"] ||
    meta.values["product:brand"] ||
    meta.values["product:mpn"] ||
    meta.values["product:sku"] ||
    meta.values["product:gtin"] ||
    meta.values["og:type"]?.toLowerCase() === "product" ||
    keySpecs ||
    (name && (brand || model || upc || retailerSku || hasCommercialPageSignal)),
  );
  if (!hasProductData) {
    return {
      url: finalUrl,
      retrievable: false,
      fetchError: "The page opened but contained no product details",
    };
  }

  return {
    url: finalUrl,
    retrievable: true,
    name: name || undefined,
    brand,
    model,
    upc,
    retailerSku,
    type,
    capacity: findCapacity(name, keySpecs),
    color: findColor(name, keySpecs, meta),
    material: findMaterial(name, keySpecs, meta),
    wheels: findWheels(name, keySpecs),
    pack: findPack(name, keySpecs),
    size: findSize(keySpecs),
    gender: findGender(name, type),
    key_specs: keySpecs || undefined,
    images: findImages(meta, finalUrl),
  };
}
