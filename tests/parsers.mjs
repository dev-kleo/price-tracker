// Availability detection by the REAL content scripts, running on saved pages. Only genuine sold-out / removed pages may report
// "unavailable"; an empty or failed page must report nothing (the background turns that into an error, never "unavailable").
import { launch, reporter, SITES } from "./lib.mjs";

const { check, finish } = reporter("parsers");
const env = await launch();

// expected: kind "snapshot" (valid price snapshot), "unavailable" (positive signal, reason), "none" (nothing to report)
const CASES = {
  ozon: {
    available: { kind: "snapshot", price: 1499, availability: "available" },
    "soldout-ld": { kind: "unavailable", reason: "out_of_stock" },
    "soldout-ld-withprice": { kind: "snapshot", availability: "unavailable" },
    "soldout-widget": { kind: "unavailable", reason: "out_of_stock" },
    "soldout-text": { kind: "unavailable", reason: "out_of_stock" },
    removed: { kind: "unavailable", reason: "removed" },
    failed: { kind: "none" },
    "b02-foreign-price": { kind: "none" },
  },
  wb: {
    "owned-legacy": { kind: "snapshot", price: 1024, availability: "available" },
    available: { kind: "snapshot", price: 1024, availability: "available" },
    soldout: { kind: "unavailable", reason: "out_of_stock" },
    removed: { kind: "unavailable", reason: "removed" },
    failed: { kind: "none" },
    "b02-foreign-price": { kind: "none" },
  },
  ym: {
    "soldout-temporary": { kind: "unavailable", reason: "out_of_stock" },
    available: { kind: "snapshot", price: 127, availability: "available" },
    pay: { kind: "snapshot", price: 127, availability: "available" },
    "soldout-ld": { kind: "unavailable", reason: "out_of_stock" },
    "soldout-text": { kind: "unavailable", reason: "out_of_stock" },
    "soldout-recommendations": { kind: "unavailable", reason: "out_of_stock" },
    sellers: { kind: "snapshot", price: 149, availability: "available" },
    "other-variant": { kind: "unavailable", reason: "out_of_stock" },
    "state-soldout": { kind: "unavailable", reason: "out_of_stock" },
    "state-instock": { kind: "snapshot", price: 115, availability: "available" },
    captcha: { kind: "blocked" },
    incomplete: { kind: "none" },
    "unknown-with-recommendations": { kind: "none" },
    "foreign-metadata": { kind: "none" },
    "selected-variant": { kind: "unavailable", reason: "out_of_stock", query: "?sku=7001" },
    "selected-available": { kind: "snapshot", price: 128, availability: "available", query: "?sku=7001" },
    "b02-fake-up": { kind: "none" },
    "b02-fake-down": { kind: "none" },
    "b02-stale-price": { kind: "none" },
    "b02-malformed": { kind: "none" },
    "b02-payment-details": { kind: "snapshot", price: 1555, availability: "available", badge: "pay", old: 5513 },
    "b02-offer": { kind: "snapshot", price: 1755, availability: "available", query: "?offerid=original-seller" },
    "b02-variant": { kind: "snapshot", price: 1755, availability: "available", query: "?sku=7001" },
    removed: { kind: "unavailable", reason: "removed" },
    failed: { kind: "none" },
  },
};

try {
  for (const [site, cases] of Object.entries(CASES)) {
    for (const [fixture, want] of Object.entries(cases)) {
      env.serving[site] = fixture;
      const page = await env.ctx.newPage();
      await page.goto(SITES[site].url + (want.query ?? ""), { waitUntil: "load" });
      const got = await env.snapshotOf(site);
      let ok, shown;
      if (want.kind === "snapshot") {
        ok = !!got?.price && (want.price === undefined || got.price.value === want.price) && got.availability === want.availability && got.ozonProductId === SITES[site].productId;
        shown = got && { id: got.ozonProductId, price: got.price?.value, availability: got.availability };
      } else if (want.kind === "unavailable") {
        ok = got?.unavailable === true && got.reason === want.reason && got.ozonProductId === SITES[site].productId && !got.price;
        shown = got;
      } else if (want.kind === "blocked") {
        ok = got?.blocked === true && !got.unavailable && !got.price;
        shown = got;
      } else {
        ok = got === null || got === undefined;
        shown = got;
      }
      if (want.query) ok &&= got.canonicalUrl === SITES[site].url + want.query;
      if (want.badge) ok &&= got.priceBadge === want.badge && got.regularPrice === want.old;
      check(`${site}/${fixture}: ${want.kind}${want.reason ? ` (${want.reason})` : want.availability ? ` (${want.availability})` : ""}`, ok, shown);
      await page.close();
    }
  }
  // Simulate a WB route change while the previous card is still rendered.
  env.serving.wb = "available";
  const wb = await env.ctx.newPage();
  await wb.goto(SITES.wb.url);
  const initial = await env.snapshotOf("wb");
  await wb.evaluate(() => {
    history.pushState({}, "", "/catalog/99999999/detail.aspx");
    document.body.append(document.createElement("span"));
  });
  const stale = await env.snapshotOf("wb");
  await wb.evaluate(() => { document.title = "Кружка 99999999 купить за 1 120 ₽"; });
  const partial = await env.snapshotOf("wb");
  check("WB route and title cannot relabel a previous price", initial?.price?.value === 1024 &&
    stale == null && partial == null, { initial, stale, partial });
  await wb.evaluate(() => {
    document.querySelector('[class*="productHeader"] h2').textContent = "Новая кружка";
    document.querySelector('[class*="priceBlockFinalPrice"]').textContent = "1 120 ₽";
  });
  const fresh = await env.snapshotOf("wb");
  check("WB accepts the new card and excludes its stale wallet quote",
    fresh?.ozonProductId === "wb:99999999" && fresh.price?.value === 1120 && fresh.walletPrice == null, fresh);
  await wb.close();
} finally {
  await env.close();
}
process.exit(finish() ? 1 : 0);
