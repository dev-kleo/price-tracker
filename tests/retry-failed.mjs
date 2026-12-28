import fs from "node:fs";
import path from "node:path";
import { launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup } from "./toolbar-popup.mjs";

const { check, finish } = reporter("retry-failed");
const env = await launch({ grantAe: true, screenInfo: "{1280x900}", visibleScrollbars: true });
const baseUrl = `chrome-extension://${env.extId}/popup.html`;
const evidence = process.env.F01_EVIDENCE;
const key = "failedProductRetry";
const button = ".retry-failed-button", progress = ".retry-failed-status";
const errors = '.seg-item[data-id="errors"]';
const rows = ".row.product";
const rpc = env.rpc;
const sync = (options) => env.rpcPage.evaluate((data) => chrome.storage.sync.set(data), options);
const read = () => env.rpcPage.evaluate(async (key) => (await chrome.storage.local.get(key))[key], key);
const product = (id) => rpc("GET_PRODUCT", { ozonProductId: id });
const history = (id) => rpc("GET_HISTORY", { productId: id });
const refresh = (id) => rpc("REFRESH_PRODUCT", { id });
const retry = () => rpc("RETRY_FAILED_PRODUCTS");
const oz = SITES.ozon.productId, ym = SITES.ym.productId, wb = SITES.wb.productId, ae = SITES.ae.productId;
const totalProcessed = (batch) => ["checked", "errors", "rendering", "skipped", "limited", "interrupted"]
  .reduce((n, key) => n + batch[key], 0);
const checkpoint = (n) => until(read, (b) => b && !b.running && totalProcessed(b) === n, `completed batch of ${n}`, 85000);
const liveTabs = () => env.rpcPage.evaluate(() => chrome.tabs.query({}));
const managed = (tabs) => tabs.filter((tab) => [tab.url, tab.pendingUrl].some((url) => url?.includes("#price-tracker-check=")));

async function until(get, test, label, timeout = 12000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(50);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
}
function make(site, trackingStatus = "error", options = {}) {
  const { url, productId } = SITES[site];
  const currentPrice = { ozon: 1000, ym: 1755, wb: 1024, ae: 182 }[site];
  return { id: productId, ozonProductId: productId, title: `Retry fixture ${site}`, url, canonicalUrl: url,
    trackingStatus, availability: "available", currentPrice, lowestPrice: currentPrice, highestPrice: currentPrice,
    currency: "RUB", historyPriceKind: "unknown", createdAt: Date.now() - 1728e5, lastCheckedAt: Date.now(),
    lastSuccessfulCheckAt: Date.now() - 864e5, ...options };
}
function extra(site, id, options = {}) {
  const original = SITES[site];
  const url = original.url.replace(original.productId.replace(/^ym:/, ""), id.replace(/^ym:/, ""));
  return make(site, "error", { id, ozonProductId: id, url, canonicalUrl: url, ...options });
}
async function seed(items) {
  await rpc("GET_STATUS");
  for (const p of await rpc("GET_PRODUCTS")) await rpc("UNTRACK_PRODUCT", { id: p.id });
  const result = await rpc("IMPORT_DATA", { data: { products: items, history: items.map((item) => ({
    id: `old:${item.id}`, productId: item.id, price: item.currentPrice, timestamp: item.lastSuccessfulCheckAt, priceKind: "unknown",
  })) } });
  if (result.products !== items.length) throw new Error(JSON.stringify(result));
}
const gate = () => {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  return { wait, release };
};
async function capture(popup, name) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  const { data } = await popup.send("Page.captureScreenshot");
  fs.writeFileSync(path.join(evidence, name + ".png"), Buffer.from(data, "base64"));
}
async function toolbar(tab) {
  const popup = await actionPopup(env, tab);
  await until(() => popup.box(errors), Boolean, "Errors segment");
  return popup;
}
const popupErrors = (popup) => popup.evaluate(`document.querySelector('${errors}').ariaSelected === "true"`);
const popupText = (popup) => popup.evaluate(`document.querySelector('${progress}').textContent`);
const priceEvents = () => env.rpcPage.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("ozon-price-tracker");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction("notificationEvents").objectStore("notificationEvents").getAll();
      request.onsuccess = () => resolve(request.result.filter((e) => e.type === "price"));
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
});

try {
  await sync({ language: "en", theme: "light", sharedHistory: false, useFetch: true, globalPause: false,
    notificationsEnabled: true, digestMode: true, dropPercent: 1, notifyLow: true });
  await env.rpcPage.evaluate(() => chrome.alarms.clear("ozon-price-check"));
  // The due failed Ozon product shares a real scheduled check and a manual one with the retry.
  await seed([make("ozon", "error", { createdAt: undefined, lastCheckedAt: undefined }),
    make("ym", "error", { status: "unavailable", availability: "unavailable" }),
    make("wb", "paused"), make("ae", "active")]);

  const cdpTab = await env.ctx.newPage();
  const cdp = await env.ctx.newCDPSession(cdpTab);
  const pagesCreated = [];
  cdp.on("Target.targetCreated", ({ targetInfo }) => { if (targetInfo.type === "page") pagesCreated.push(targetInfo.targetId); });
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  await sleep(200);
  let popup = await toolbar(cdpTab);
  await until(() => popup.evaluate(`document.documentElement.lang === "en" && document.querySelectorAll("${rows}").length === 4`), Boolean, "four seeded rows");
  check("the real toolbar popup hides the retry action outside Errors", popup.views[0]?.contextType === "POPUP" &&
    await popup.evaluate("document.querySelector('.retry-failed').hidden"));
  await popup.click(errors);
  await until(() => popupErrors(popup), Boolean, "toolbar Errors");
  check("one eligible product is shown in Errors in a mixed collection", await popup.evaluate(`
    document.querySelector("${button}").innerText === "Retry failed products (1)" &&
    document.querySelectorAll("${rows}").length === 1`));

  const held = gate();
  let requestsAt = env.requests.length;
  let targetsAt = pagesCreated.length;
  env.serving.ozon = () => held.wait;
  await popup.click(button);
  await until(() => env.requests.slice(requestsAt), (r) => r.length === 1, "retry fetch started");
  await popup.evaluate(`document.querySelector("${button}").click(); document.querySelector("${button}").click(); true`);
  check("rapid clicks and a second interface cannot submit another batch", (await retry()).started === false &&
    await popup.evaluate(`document.querySelector("${button}").getAttribute("aria-disabled") === "true"`));
  const manual = refresh(oz);
  await env.rpcPage.evaluate(() => chrome.alarms.create("ozon-price-check", { when: Date.now() + 120 }));
  await until(() => rpc("GET_STATUS"), (s) => s.running, "scheduled check joined");
  check("a held request shows zero completed in the real popup", (await popupText(popup)) === "Processed 0 of 1");
  await capture(popup, "during");
  await popup.close();
  popup = await toolbar(cdpTab);
  await popup.click(errors);
  await until(() => popupErrors(popup), Boolean, "reopened Errors");
  const restored = await until(() => popupText(popup), (text) => text === "Processed 0 of 1", "restored retry progress");
  check("a reopened toolbar popup reads the worker's existing progress", restored === "Processed 0 of 1");
  const sizeGrip = await popup.box(".resize-height");
  const x = sizeGrip.x + sizeGrip.width / 2, y = sizeGrip.y + sizeGrip.height / 2;
  const initialHeight = await popup.evaluate("innerHeight");
  await popup.mouse("mousePressed", x, y, true);
  await popup.mouse("mouseMoved", x, y - 100, true);
  await popup.mouse("mouseReleased", x, y - 100, false);
  check("the active retry works in a vertically resized toolbar popup",
    await until(() => popup.evaluate("innerHeight"), (h) => h < initialHeight, "popup shrank") < initialHeight &&
    await popupText(popup) === "Processed 0 of 1");

  held.release("b03-900");
  await manual;
  let done = await checkpoint(1);
  await until(() => rpc("GET_STATUS"), (s) => !s.running, "scheduled check ended");
  await until(() => popup.evaluate(`document.querySelectorAll("${rows}").length`), (n) => n === 0, "recovered row removed");
  check("an older product shares one real request across retry, scheduled and manual paths, with no tab creation",
    env.requests.slice(requestsAt).length === 1 && pagesCreated.length === targetsAt &&
    env.requests.at(-1).site === "ozon" && !env.requests.at(-1).document);
  check("successful recovery removes the row and hides retry in the empty Errors category",
    done.checked === 1 && done.errors === 0 && await popup.evaluate(`document.querySelector("${button}").hidden`) &&
    (await popupText(popup)).includes("Checked 1"));
  check("recovery adds one price point and one combined price event",
    (await history(oz)).map((h) => h.price).join(",") === "1000,900" &&
    (await priceEvents()).filter((e) => e.productId === oz).length === 1);
  check("the healthy, paused and out-of-stock rows retain their existing state",
    (await product(ae)).trackingStatus === "active" && (await product(wb)).trackingStatus === "paused" &&
    (await product(ym)).status === "unavailable");
  await capture(popup, "result");
  await popup.close();

  // An empty category after the completed batch stays non-actionable in a full browser tab.
  await sync({ globalPause: true, language: "ru", theme: "dark" });
  const full = await env.ctx.newPage();
  await full.goto(baseUrl + "?tab=1");
  await full.locator(rows).first().waitFor();
  await full.locator(errors).click();
  check("the empty Errors view has no active retry in Russian dark tab mode",
    !await full.locator(button).isVisible() && await full.locator("html").getAttribute("data-theme") === "dark");
  await full.close();

  // Mix explicit CAPTCHA, failed HTTP, and a marketplace that requires rendering.
  const networkId = "ym:5090882999";
  await seed([make("ym"), extra("ym", networkId), make("wb"), make("ae", "active")]);
  await sync({ language: "ru" });
  const slowNetwork = gate();
  env.serving.ym = ({ url }) => url.includes("5090882999") ? slowNetwork.wait : "captcha";
  const ru = await env.ctx.newPage();
  await ru.goto(baseUrl + "?tab=1");
  await ru.locator(rows).first().waitFor();
  await ru.locator(errors).click();
  await ru.getByRole("button", { name: "Повторить проверку (3)" }).waitFor();
  await ru.locator(".search-input").fill("Retry fixture wb");
  await until(() => ru.locator(rows).count(), (n) => n === 1, "search narrows Errors");
  check("Russian full-tab action is keyboard accessible, shows the category count and works in dark mode",
    await ru.locator("body").evaluate((body) => body.classList.contains("tab")) &&
    await ru.locator("html").getAttribute("data-theme") === "dark");
  requestsAt = env.requests.length;
  targetsAt = pagesCreated.length;
  await ru.locator(button).focus();
  await ru.keyboard.press("Enter");
  await until(read, (b) => b?.running && b.total === 3, "keyboard started batch");
  await ru.getByText(/^Обработано [12] из 3$/).waitFor({ timeout: 7000 });
  check("progress advances while a separate marketplace request is still in flight", (await read()).running);
  slowNetwork.release("http500");
  done = await checkpoint(3);
  await ru.getByText("Нужна вкладка для проверки (1)", { exact: false }).waitFor();
  check("retry includes failed products hidden by search and reports each actual result",
    done.errors === 2 && done.rendering === 1 && done.checked === 0 &&
    (await product(ym)).lastErrorCode === "blocked" && (await product(networkId)).lastErrorCode === "temporary_check_failure" &&
    (await product(wb)).lastErrorCode === "rendering_required" && pagesCreated.length === targetsAt &&
    env.requests.slice(requestsAt).length === 2);
  await ru.locator(".search-input").fill("");
  await until(() => ru.locator(rows).count(), (n) => n === 3, "all errors after clearing search");
  check("failed retries keep all three error rows and every last verified price",
    await ru.locator(rows).count() === 3 &&
    (await history(ym)).length === 1 && (await history(networkId)).length === 1 && (await history(wb)).length === 1);
  await ru.close();
  const darkPopup = await toolbar(cdpTab);
  await darkPopup.click(errors);
  await until(() => darkPopup.evaluate('document.documentElement.dataset.theme === "dark" && document.documentElement.lang === "ru"'),
    Boolean, "dark Russian toolbar popup");
  await sleep(350);
  await capture(darkPopup, "dark-popup");
  await darkPopup.close();

  // When tabs are permitted, verify actual Chrome creation, selection and cleanup for both render-only marketplaces.
  await seed([make("wb"), make("ae")]);
  await sync({ useFetch: false, language: "en" });
  const render = gate();
  env.serving.wb = () => render.wait.then(() => "available");
  env.serving.ae = () => render.wait.then(() => "variant");
  const active = await cdpTab.bringToFront().then(() => env.rpcPage.evaluate(async () => {
    const win = await chrome.windows.getLastFocused();
    return { win: win.id, tab: (await chrome.tabs.query({ windowId: win.id, active: true }))[0]?.id };
  }));
  await retry();
  const extraction = await until(liveTabs, (tabs) => managed(tabs).length === 2, "two real rendered retry tabs").then(managed);
  const during = await env.rpcPage.evaluate(async () => {
    const win = await chrome.windows.getLastFocused();
    return { win: win.id, tab: (await chrome.tabs.query({ windowId: win.id, active: true }))[0]?.id };
  });
  render.release();
  done = await checkpoint(2);
  check("when permitted, Wildberries and AliExpress recover through two inactive managed tabs and preserve focus",
    extraction.every((t) => !t.active) && active.win === during.win && active.tab === during.tab && done.checked === 2 &&
    managed(await liveTabs()).length === 0);

  await seed([make("ozon")]);
  env.serving.ozon = "b02-foreign-price";
  await retry(); done = await checkpoint(1);
  check("persistent extraction failure remains an error after the rendered fallback and preserves history",
    done.errors === 1 && (await product(oz)).trackingStatus === "error" &&
    (await history(oz)).map((h) => h.price).join(",") === "1000" && managed(await liveTabs()).length === 0);

  // The first two slots are held while subsequent products are deleted, paused, or recover from page evidence.
  const ids = ["6200010", "6200011", "6200012", "6200013", "6200014"];
  await seed(ids.map((id) => extra("ozon", id)));
  await sync({ useFetch: true });
  const queueGate = gate();
  env.serving.ozon = () => queueGate.wait;
  requestsAt = env.requests.length;
  const wrongPricesStart = (await priceEvents()).length;
  await retry();
  await until(() => env.requests.slice(requestsAt), (requests) => requests.length === 2, "two occupied slots");
  await rpc("UNTRACK_PRODUCT", { id: ids[2] });
  await rpc("PAUSE_PRODUCT", { id: ids[3], paused: true });
  const recoveredUrl = `https://www.ozon.ru/product/${ids[4]}/`;
  await rpc("PAGE_OBSERVATION", { snapshot: { ozonProductId: ids[4], canonicalUrl: recoveredUrl, url: recoveredUrl,
    title: "Recovered outside retry", availability: "available", price: { value: 1000, source: "semantic-dom" } } });
  check("two in-flight checks leave the completed count at zero",
    (await read()).active.length === 2 && totalProcessed(await read()) === 0);
  queueGate.release("http500");
  done = await checkpoint(5);
  check("deleted, paused and independently recovered products are skipped before transport",
    done.errors === 2 && done.skipped === 3 && env.requests.slice(requestsAt).length === 2 &&
    (await priceEvents()).length === wrongPricesStart);

  // A concurrent Check all still reaches unrelated eligible products through the same shared bulk slots.
  await seed([make("ozon"), make("ym", "active")]);
  const allGate = gate();
  env.serving.ozon = () => allGate.wait;
  env.serving.ym = "b02-base-up";
  requestsAt = env.requests.length;
  await retry();
  await until(() => env.requests.slice(requestsAt), (requests) => requests.some((r) => r.site === "ozon"), "overlapping retry");
  await rpc("REFRESH_ALL");
  await until(() => env.requests.slice(requestsAt), (requests) => requests.some((r) => r.site === "ym"), "healthy row checked by Check all");
  allGate.release("b03-900");
  done = await checkpoint(1);
  await until(() => rpc("GET_STATUS"), (s) => !s.running, "Check all ended");
  check("Check all and retry share the in-flight product while Check all still verifies an unrelated healthy row",
    done.checked === 1 && env.requests.slice(requestsAt).filter((r) => r.site === "ozon").length === 1 &&
    env.requests.slice(requestsAt).filter((r) => r.site === "ym").length === 1,
    { done, requests: env.requests.slice(requestsAt) });

  await seed([make("ym")]);
  // Keep the first corroborating shortage from a prior check while simulating a later tracking error.
  await env.rpcPage.evaluate(async (id) => {
    const db = await new Promise((resolve) => {
      const request = indexedDB.open("ozon-price-tracker");
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction("products", "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore("products");
      const get = store.get(id);
      get.onsuccess = () => store.put({ ...get.result, unavailableChecks: 1 });
    });
    db.close();
  }, ym);
  env.serving.ym = "soldout-recommendations";
  await retry(); done = await checkpoint(1);
  check("a confirmed shortage counts as checked and preserves the verified price and history",
    done.checked === 1 && done.errors === 0 && (await product(ym)).status === "unavailable" &&
    (await product(ym)).currentPrice === 1755 && (await history(ym)).length === 1);

  const recoveryIds = ["6200100", "6200101", "6200102"];
  await seed(recoveryIds.map((id) => extra("ozon", id)));
  const interrupted = gate();
  env.serving.ozon = () => interrupted.wait;
  requestsAt = env.requests.length;
  await retry();
  await until(() => env.requests.slice(requestsAt), (requests) => requests.length === 2, "in-flight checks before worker stop");
  const workerId = async () => (await cdp.send("Target.getTargets")).targetInfos.find((target) =>
    target.type === "service_worker" && target.url.endsWith("/assets/background.js"))?.targetId;
  const worker = await workerId();
  await cdp.send("Target.closeTarget", { targetId: worker });
  await until(workerId, (id) => id !== worker, "worker closed");
  env.serving.ozon = "http500";
  await until(() => rpc("GET_STATUS").catch(() => null), Boolean, "new worker awakened");
  interrupted.release("http500");
  done = await checkpoint(3);
  check("worker restart counts two interrupted checks and resumes only the unstarted product",
    done.interrupted === 2 && done.errors === 1 && env.requests.slice(requestsAt).length === 3 &&
    new Set(env.requests.slice(requestsAt).map((r) => r.url)).size === 3);

  // HTTP 429 closes the current attempt and holds subsequent retry batches until Retry-After.
  await seed(Array.from({ length: 18 }, (_, i) => extra("ozon", String(6200200 + i))));
  env.serving.ozon = "http429";
  requestsAt = env.requests.length;
  await retry();
  done = await checkpoint(18);
  const tries = env.requests.length - requestsAt;
  check("large collections respect the two-worker cap and skip the marketplace after HTTP 429",
    tries >= 1 && tries <= 2 && done.errors === tries && done.limited === 18 - tries, { tries, done });
  requestsAt = env.requests.length;
  await retry();
  done = await checkpoint(18);
  check("a repeated batch during Retry-After makes zero requests", done.limited === 18 && env.requests.length === requestsAt);
} catch (error) {
  check("all retry scenarios completed", false, error.stack);
} finally {
  await env.close();
  if (finish()) process.exitCode = 1;
}
