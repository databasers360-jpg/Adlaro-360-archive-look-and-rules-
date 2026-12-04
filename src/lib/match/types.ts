export interface ProductAttributes {
  url: string;
  retrievable: boolean;
  fetchError?: string | undefined;
  name?: string | undefined;
  brand?: string | undefined;
  model?: string | undefined;
  upc?: string | undefined;
  retailerSku?: string | undefined;
  type?: string | undefined;
  capacity?: string | undefined;
  color?: string | undefined;
  material?: string | undefined;
  wheels?: string | undefined;
  pack?: string | undefined;
  size?: string | undefined;
  gender?: string | undefined;
  key_specs?: string | undefined;
  images?: string[] | undefined;
}

export type Verdict = "Correct" | "Wrong" | "Not Verified";

export interface MatchResult {
  verdict: Verdict;
  reason: string;
  attributes: { url1: ProductAttributes; url2: ProductAttributes } | null;
  matchMethod?: "url" | "title" | undefined;
  feedback?: string | undefined;
}
