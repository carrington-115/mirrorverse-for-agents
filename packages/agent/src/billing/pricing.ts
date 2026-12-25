const MICROCENTS_PER_DOLLAR = 100 * 10_000;

// Published per-1M-token price in USD, input tokens only (no output/cache tiers).
const EMBEDDING_PRICING: Record<string, number> = {
  "text-embedding-3-small": 0.02,
  "text-embedding-3-large": 0.13,
};

const DEFAULT_EMBEDDING_PRICE = EMBEDDING_PRICING["text-embedding-3-small"];

export function getEmbeddingPricePerMillionTokens(model: string): number {
  return EMBEDDING_PRICING[model] ?? DEFAULT_EMBEDDING_PRICE;
}

export function tokensToCents(
  tokens: number,
  pricePerMillionDollars: number,
): { microcents: number } {
  if (tokens <= 0) return { microcents: 0 };
  const microcents = Math.round(
    (tokens * pricePerMillionDollars * MICROCENTS_PER_DOLLAR) / 1_000_000,
  );
  return { microcents };
}

export function microcentsToCents(microcents: number): number {
  return Math.round(microcents / 10_000);
}
