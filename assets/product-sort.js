import { marketplaceOf } from "./marketplace-ui.js";

export const DEFAULT_FOLDER_SORT = "recent";
export const FOLDER_SORT_MODES = [DEFAULT_FOLDER_SORT, "nameAsc", "nameDesc", "priceAsc", "priceDesc", "decrease", "increase",
  "addedDesc", "addedAsc", "checkedDesc", "checkedAsc", "marketplace"];

export const byRecentUpdate = (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
export const validFolderSort = (mode) => FOLDER_SORT_MODES.includes(mode);

const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const positive = (value) => Number.isFinite(value) && value > 0 ? value : null;
const title = (p) => typeof p.title === "string" && p.title.trim() ? p.title.trim() : null;
const marketOrder = ["ae", "ozon", "wb", "ym"];
const marketRank = (p) => { const rank = marketOrder.indexOf(marketplaceOf(p)); return rank < 0 ? null : rank; };

function priceGroup(product) {
  const currency = product.currency ?? "RUB"; // Legacy records used the extension's RUB-only display without a currency field.
  const kind = product.historyPriceKind ?? "unknown";
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  if (kind !== "unknown" && kind !== "ozon_card") return null;
  return `${currency}:${product.priceBadge === "pay" ? "ym_pay" : kind}`;
}

export function hasMixedPriceGroups(products, mode) {
  if (!["priceAsc", "priceDesc", "increase", "decrease"].includes(mode)) return false;
  const groups = new Set(products.filter((p) => positive(p.currentPrice)).map(priceGroup).filter(Boolean));
  return groups.size > 1;
}

export function sortFolderProducts(products, mode, language, insightOf) {
  if (!validFolderSort(mode)) mode = DEFAULT_FOLDER_SORT;
  const byName = mode === "nameAsc" || mode === "nameDesc";
  const collator = byName ? new Intl.Collator(language, { numeric: true, sensitivity: "base" }) : null;
  const byPrice = mode === "priceAsc" || mode === "priceDesc";
  const byChange = mode === "decrease" || mode === "increase";
  const descending = [DEFAULT_FOLDER_SORT, "nameDesc", "priceDesc", "increase", "addedDesc", "checkedDesc"].includes(mode);

  function valueOf(product) {
    if (mode === DEFAULT_FOLDER_SORT) return positive(product.updatedAt);
    if (byName) return title(product);
    if (byPrice) return positive(product.currentPrice);
    if (byChange) {
      const { chg30, hasChangeReference } = insightOf(product) ?? {};
      const matchingDirection = mode === "decrease" ? chg30 < 0 : chg30 > 0;
      // Older Yandex price points do not identify a Pay quote separately from a regular quote.
      return product.priceBadge !== "pay" && positive(product.currentPrice) && hasChangeReference && Number.isFinite(chg30) && matchingDirection ? chg30 : null;
    }
    if (mode === "addedDesc" || mode === "addedAsc") return positive(product.createdAt);
    if (mode === "checkedDesc" || mode === "checkedAsc") return positive(product.lastSuccessfulCheckAt);
    return marketRank(product);
  }

  return products.map((product) => {
    const bucket = byPrice || byChange ? priceGroup(product) : "";
    return { product, bucket, value: bucket === null ? null : valueOf(product) };
  }).sort((a, b) => {
    if (a.value === null || b.value === null) {
      return Number(a.value === null) - Number(b.value === null) || compareText(a.product.id, b.product.id);
    }
    const value = typeof a.value === "string" ? collator.compare(a.value, b.value) : a.value - b.value;
    return compareText(a.bucket, b.bucket) || (descending ? -value : value) || compareText(a.product.id, b.product.id);
  }).map(({ product }) => product);
}
