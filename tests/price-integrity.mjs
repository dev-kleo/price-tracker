// Issue #1 in the real extension, including both background transports and IndexedDB.
import { launch, reporter, SITES, sleep } from "./lib.mjs";

const { check, finish } = reporter("price-integrity");
const env = await launch();
const { url, productId } = SITES.ym;
const refresh = (fixture) => {
  env.serving.ym = fixture;
  return env.rpc("REFRESH_PRODUCT", { id: productId });
};
const product = () => env.rpc("GET_PRODUCT", { ozonProductId: productId });
const history = () => env.rpc("GET_HISTORY", { productId, since: 0 });
const insights = () => env.rpc("GET_INSIGHTS");
const digest = () => env.sw.evaluate(async () => (await chrome.storage.local.get("digest")).digest ?? []);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const verifiedFields = (p) => ({
  currentPrice: p.currentPrice, lowestPrice: p.lowestPrice, highestPrice: p.highestPrice, previousPrice: p.previousPrice,
  lastSuccessfulCheckAt: p.lastSuccessfulCheckAt, lastVerifiedAt: p.lastVerifiedAt,
  status: p.status, availability: p.availability, unavailableSince: p.unavailableSince,
});
const saved = async () => ({ product: verifiedFields(await product()), history: await history(), insights: await insights() });
async function open(fixture) {
  env.serving.ym = fixture;
  const page = await env.ctx.newPage();
  await page.goto(url);
  return page;
}

try {
  await env.setSync({ useFetch: false, sharedHistory: false, language: "ru", notificationsEnabled: true,
    digestMode: true, dropPercent: 1, notifyStock: true, notifyLow: true });
  const page = await open("b02-base-up");
  const baseline = await env.snapshotOf("ym");
  const [first, second] = await Promise.all([
    env.rpc("YM_TRACK", { snapshot: baseline }), env.rpc("YM_TRACK", { snapshot: baseline }),
  ]);
  await page.close();
  check("concurrent first tracks preserve a single verified 1,755 RUB history point",
    first.currentPrice === 1755 && second.currentPrice === 1755 && (await history()).length === 1);
  await env.rpc("SET_TARGET", { id: productId, targetPrice: 600 });
  await env.setSync({ sharedHistory: true });
  const start = await saved();

  const fakeUp = await refresh("b02-fake-up");
  check("recommendation price 1,755 -> 5,513 is rejected by fetch and tab fallback",
    !!fakeUp.error && same(await saved(), start), fakeUp);

  const observed = await open("b02-real-down");
  const candidate = await env.snapshotOf("ym");
  await env.rpc("YM_OBSERVATION", { snapshot: candidate });
  await env.rpc("YM_OBSERVATION", { snapshot: candidate });
  await observed.close();
  await sleep(350);
  check("repeat observations from the same page cannot confirm a large discount",
    (await product()).pendingPrice?.value === 540 && same(await saved(), start), await product());
  check("unverified page prices neither queue alerts nor reach shared history",
    (await digest()).length === 0 && env.api.posts.length === 0, { digest: await digest(), posts: env.api.posts });
  const unconfirmed = await refresh((request) => request.document ? "b02-base-up" : "b02-real-up");
  check("fetch and fresh-tab disagreement leaves price, extrema, history and savings unchanged",
    unconfirmed.currentPrice === 1755 && (await product()).pendingPrice?.value === 5513 &&
    same(await saved(), start), unconfirmed);

  const n = env.requests.length;
  env.serving.ym = "b02-real-up";
  const checks = await Promise.all(Array.from({ length: 4 }, () => env.rpc("REFRESH_PRODUCT", { id: productId })));
  const evidence = env.requests.slice(n).filter((request) => request.site === "ym");
  let p = await product();
  check("concurrent refreshes share one fetch and one independent tab verification",
    checks.every((value) => value.currentPrice === 5513) &&
    evidence.length === 2 && !evidence[0].document && evidence[1].document, { checks, evidence });
  check("the genuine increase updates the extrema and adds exactly one history point",
    p.currentPrice === 5513 && p.lowestPrice === 1755 && p.highestPrice === 5513 &&
    p.pendingPrice === undefined && (await history()).length === 2, p);

  // Recreate the second issue baseline, then reject the other recommendation price.
  await refresh("b02-base-down");
  p = await product();
  check("fresh evidence also confirms a decrease from 5,513 to 2,535 RUB", p.currentPrice === 2535, p);
  const beforeFakeDown = await saved();
  const priorDigest = await digest();
  const fakeDown = await refresh("b02-fake-down");
  check("recommendation price 2,535 -> 540 leaves charts, extrema and savings intact",
    !!fakeDown.error && same(await saved(), beforeFakeDown) && same(await digest(), priorDigest), fakeDown);

  await refresh("soldout-recommendations");
  await refresh("soldout-recommendations");
  const out = await saved();
  check("B01 confirms the shortage while preserving all verified prices",
    out.product.status === "unavailable" && same(out.history, beforeFakeDown.history) &&
    out.product.currentPrice === 2535, out);
  const beforeBlocked = await digest();
  await refresh((request) => request.document ? "captcha" : "b02-real-down");
  check("CAPTCHA during secondary verification preserves B01 stock state, extrema and history",
    same(await saved(), out) && same(await digest(), beforeBlocked) &&
    (await product()).pendingPrice?.value === 540, await product());

  await refresh("b02-real-down");
  p = await product();
  const restored = await history();
  check("a confirmed 2,535 -> 540 discount restores normal tracking and records one point",
    p.status === "active" && p.trackingStatus === "active" && p.currentPrice === 540 &&
    p.lowestPrice === 540 && p.highestPrice === 5513 && restored.length === out.history.length + 1 &&
    same(restored.filter((point) => point.price !== 540), out.history), p);
  check("confirmed discount brings the verified savings and alert back",
    (await insights()).summary.totalDrop === 1755 - 540 &&
    (await digest()).slice(beforeBlocked.length).some(({ title }) => title.startsWith("Цена снизилась")), await digest());
} finally {
  await env.close();
}
process.exit(finish() ? 1 : 0);
