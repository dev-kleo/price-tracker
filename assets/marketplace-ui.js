// Display-only identity resolution for tracked products, including legacy records.
export const MARKETPLACE_LABELS = { ozon: "OZ", wb: "WB", ym: "YM", ae: "AE" };

const storesByHost = new Map([
  ["ozon.ru", "ozon"], ["www.ozon.ru", "ozon"],
  ["wildberries.ru", "wb"], ["www.wildberries.ru", "wb"],
  ["market.yandex.ru", "ym"],
  ["aliexpress.ru", "ae"], ["www.aliexpress.ru", "ae"],
]);
const idsByStore = [
  ["wb", /^wb:\d{5,15}$/], ["ym", /^ym:\d{5,15}$/], ["ae", /^ae:\d{6,20}(?::\d{6,25})?$/],
];

export function marketplaceFromUrl(value) {
  if (typeof value !== "string" || !value.startsWith("https://")) return null;
  try {
    const url = new URL(value);
    if (url.port || url.username || url.password) return null;
    return storesByHost.get(url.hostname) ?? null;
  } catch {
    return null;
  }
}

function marketplaceFromId(value) {
  if (typeof value !== "string") return null;
  return idsByStore.find(([, pattern]) => pattern.test(value))?.[0] ?? null;
}

export function marketplaceOf(product) {
  const { store, id, ozonProductId, canonicalUrl, url } = product;
  if (store != null && store !== "" && (typeof store !== "string" || !Object.hasOwn(MARKETPLACE_LABELS, store))) return null;
  let found = store || null;
  for (const candidate of [
    marketplaceFromId(id), marketplaceFromId(ozonProductId),
    marketplaceFromUrl(canonicalUrl), marketplaceFromUrl(url),
  ]) {
    if (!candidate) continue;
    if (found && found !== candidate) return null;
    found = candidate;
  }
  if (found) return found;

  // Ozon was the only integration with an unprefixed ID. Use the legacy Ozon field
  // only when it matches the record ID and neither product URL is available.
  return !canonicalUrl && !url && id === ozonProductId && typeof id === "string" && /^\d{5,20}$/.test(id) ? "ozon" : null;
}
