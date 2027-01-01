// Real worker, Chrome tabs and offscreen documents against saved marketplace pages.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extensionWithAliExpress, launch, reporter, SITES, sleep } from "./lib.mjs";

const { check, finish } = reporter("background-checking");
const extDir = extensionWithAliExpress(), userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-checking-"));
const background = path.join(extDir, "assets/background.js");
const probe = path.join(extDir, "assets/checking-test-probe.js");
fs.writeFileSync(probe, `
  async function record(kind, fields = {}) {
    await chrome.storage.local.set({ ["b06-probe:" + crypto.randomUUID()]: { kind, ...fields } });
  }
  for (const [area, operation] of [["tabs", "create"], ["tabs", "remove"], ["windows", "create"],
    ["offscreen", "createDocument"], ["offscreen", "closeDocument"]]) {
    const actual = chrome[area][operation].bind(chrome[area]);
    chrome[area][operation] = async (...args) => {
      const result = await actual(...args);
      await record(area + "." + operation, { args, id: result?.id, active: result?.active });
      return result;
    };
  }
`);
fs.writeFileSync(background, 'import "./checking-test-probe.js";\n' + fs.readFileSync(background, "utf8"));

let env, page, cdp;
const mode = (useFetch, other = {}) => page.evaluate((settings) => chrome.storage.sync.set(settings), { useFetch, ...other });
const rpc = (type, options = {}) => page.evaluate((msg) => chrome.runtime.sendMessage(msg), { type, ...options });
const id = (site) => SITES[site].productId;
const refresh = (site) => rpc("REFRESH_PRODUCT", { id: id(site) });
const product = (site) => rpc("GET_PRODUCT", { ozonProductId: id(site) });
const history = (site) => rpc("GET_HISTORY", { productId: id(site) });
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const getLog = () => page.evaluate(async () => Object.entries(await chrome.storage.local.get(null))
  .flatMap(([key, value]) => key.startsWith("b06-probe:") ? [value] : []));
const count = async (kind) => (await getLog()).filter((row) => row.kind === kind).length;
const noTabsSince = async (before) => await count("tabs.create") === before && await count("windows.create") === 0;
const workerId = async () => (await cdp.send("Target.getTargets")).targetInfos.find((target) =>
  target.type === "service_worker" && target.url === `chrome-extension://${env.extId}/assets/background.js`)?.targetId;
const browserTabs = () => page.evaluate(() => chrome.tabs.query({}));
const managed = (tabs) => tabs.filter((tab) => tab.url?.includes("#price-tracker-check=") || tab.pendingUrl?.includes("#price-tracker-check="));

async function until(get, test, label, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(50);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
}
async function rpcPage() {
  const rpcTab = await env.ctx.newPage();
  await rpcTab.goto(`chrome-extension://${env.extId}/check-tab.html`);
  return rpcTab;
}
async function openBrowser() {
  env = await launch({ reuse: { extDir, userDataDir } });
  page = await rpcPage();
  const controller = await env.ctx.newPage();
  cdp = await env.ctx.newCDPSession(controller);
}
function defaultFixtures() {
  env.serving.ozon = "b03-900";
  env.serving.ym = "b02-base-up";
  env.serving.wb = "available";
  env.serving.ae = "variant";
}
async function due(site) {
  await page.evaluate(async (wanted) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("ozon-price-tracker");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("products", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore("products").openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          cursor.update({ ...cursor.value, lastCheckedAt: cursor.key === wanted ? 1 : Date.now(),
            lastError: cursor.key === wanted ? undefined : cursor.value.lastError,
            lastErrorCode: cursor.key === wanted ? undefined : cursor.value.lastErrorCode,
            errorStreak: 0 });
          cursor.continue();
        };
      });
    } finally { db.close(); }
  }, id(site));
}
async function runAlarm(site, expectRenderedTab = false) {
  await due(site);
  const priorTabs = await count("tabs.create");
  await page.evaluate(() => chrome.alarms.create("ozon-price-check", { when: Date.now() + 120 }));
  if (expectRenderedTab) {
    await until(() => count("tabs.create"), (n) => n > priorTabs, `scheduled ${site} rendering tab`, 45000);
  } else {
    await until(() => product(site), (p) => p?.lastCheckedAt > 1, `scheduled ${site} refresh`, 45000);
  }
  await until(() => rpc("GET_STATUS"), (s) => !s.running, "scheduled run to finish", 45000);
}
async function bulk() {
  await rpc("REFRESH_ALL");
  await until(() => rpc("GET_STATUS"), (s) => !s.running, "bulk run to finish", 35000);
}
const settingsPage = async (lang, text) => {
  await page.evaluate((language) => chrome.storage.sync.set({ language }), lang);
  const panel = await env.ctx.newPage();
  await panel.goto(`chrome-extension://${env.extId}/popup.html?tab=1`);
  await panel.locator(".row.product").first().waitFor();
  await panel.locator(".topbar .round").first().click();
  await panel.locator(".menu-item").last().click();
  const label = panel.getByRole("switch", { name: new RegExp(text) });
  await label.waitFor();
  return { panel, label };
};

try {
  await openBrowser();
  defaultFixtures();
  await page.evaluate(() => chrome.storage.sync.set({
    useFetch: true, globalPause: true, sharedHistory: false, language: "en", notificationsEnabled: true, digestMode: true,
  }));
  const prices = { ozon: 1000, ym: 1755, wb: 1024, ae: 182 };
  const now = Date.now();
  const products = Object.entries(prices).map(([site, currentPrice]) => ({
    id: id(site), ozonProductId: id(site), title: `B06 ${site}`, url: SITES[site].url, canonicalUrl: SITES[site].url,
    currentPrice, lowestPrice: currentPrice, highestPrice: currentPrice, availability: "available", trackingStatus: "active",
    historyPriceKind: "unknown", lastCheckedAt: now, lastSuccessfulCheckAt: now, createdAt: now,
  }));
  const imported = await rpc("IMPORT_DATA", { data: { products, history: products.map((p) => ({
    id: `initial-${p.id}`, productId: p.id, price: p.currentPrice, timestamp: now - 864e5, priceKind: "unknown",
  })) } });
  if (imported.products !== products.length) throw new Error(JSON.stringify(imported));

  const initialTabs = await count("tabs.create");
  const ozone = await refresh("ozon");
  const ym = await refresh("ym");
  check("strict manual checks parse Ozon and Yandex HTTP responses in a real offscreen document",
    ozone.currentPrice === 900 && ym.currentPrice === 1755 && await count("offscreen.createDocument") > 0 &&
    env.requests.length === 2 && env.requests.every((r) => !r.document) && await noTabsSince(initialTabs),
    { ozone, ym, requests: env.requests });
  const context = page.evaluate(() => chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] }));
  check("Chrome reports a live offscreen parser", (await context).length === 1);
  await until(() => count("offscreen.closeDocument"), (n) => n > 0, "idle parser to close");
  check("unused offscreen document is released", (await page.evaluate(() =>
    chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))).length === 0);

  const firstWbHistory = await history("wb");
  const wb = await refresh("wb"), ae = await refresh("ae");
  check("strict manual checks disclose Wildberries and AliExpress rendering requirements without opening tabs",
    wb.errorCode === "rendering_required" && ae.errorCode === "rendering_required" &&
    (await product("wb")).currentPrice === 1024 && (await product("ae")).currentPrice === 182 &&
    equal(await history("wb"), firstWbHistory) && await noTabsSince(initialTabs), { wb, ae });

  const baseHistory = await history("ym");
  for (const [fixture, expected] of [["captcha", "blocked"], ["captcha-redirect", "blocked"], ["http429", "blocked"],
    ["abort", "temporary_check_failure"], ["http500", "temporary_check_failure"], ["incomplete", "rendering_required"]]) {
    env.serving.ym = fixture;
    const result = await refresh("ym");
    const saved = await product("ym");
    check(`strict Yandex ${fixture} preserves verified stock, price and history`, result.errorCode === expected &&
      saved.availability === "available" && saved.currentPrice === 1755 &&
      equal(await history("ym"), baseHistory) && await noTabsSince(initialTabs), { result, saved });
    if (fixture === "http429") {
      const before = env.requests.length;
      const limited = await refresh("ym");
      check("manual checks honor Retry-After without another request", limited.errorCode === "blocked" &&
        env.requests.length === before && await noTabsSince(initialTabs));
      // Expire only this simulated cooldown before the independent network-error scenarios.
      await page.evaluate(async () => {
        const { health } = await chrome.storage.local.get("health");
        health.ym.retryAt = Date.now() - 1;
        await chrome.storage.local.set({ health });
      });
    }
  }

  let sequence = 0;
  env.serving.ym = () => ++sequence === 1 ? "b02-real-up" : "b02-base-up";
  await refresh("ym");
  check("two independent strict HTTP observations that disagree preserve history and verified price", sequence === 2 &&
    (await product("ym")).pendingPrice?.value === 5513 && (await product("ym")).currentPrice === 1755 &&
    equal(await history("ym"), baseHistory) && await noTabsSince(initialTabs));
  sequence = 0;
  env.serving.ym = () => ++sequence === 1 ? "b02-real-up" : "incomplete";
  const unverified = await refresh("ym");
  check("strict suspicious price that requires rendering remains pending", unverified.errorCode === "rendering_required" &&
    (await product("ym")).pendingPrice?.value === 5513 && (await product("ym")).currentPrice === 1755 &&
    equal(await history("ym"), baseHistory) && await noTabsSince(initialTabs), unverified);
  const start = env.requests.length;
  env.serving.ym = "b02-real-up";
  await Promise.all(Array.from({ length: 4 }, () => refresh("ym")));
  const confirmations = env.requests.slice(start);
  check("concurrent strict checks share two fresh no-tab requests and record one independently matching price",
    confirmations.length === 2 && confirmations.every((entry) => !entry.document) &&
    (await product("ym")).currentPrice === 5513 && (await history("ym")).length === baseHistory.length + 1 &&
    await noTabsSince(initialTabs), confirmations);

  env.serving.ym = "soldout-recommendations";
  await refresh("ym"); await refresh("ym");
  check("strict HTTP checks retain the verified price when explicit shortage is confirmed", (await product("ym")).status === "unavailable" &&
    (await product("ym")).currentPrice === 5513 && (await history("ym")).length === baseHistory.length + 1 &&
    await noTabsSince(initialTabs));
  env.serving.ym = "b02-base-up";
  await refresh("ym");
  check("strict HTTP restock resumes tracking after independent verification", (await product("ym")).status === "active" &&
    (await product("ym")).currentPrice === 1755 && (await history("ym")).length === baseHistory.length + 2 &&
    await noTabsSince(initialTabs));

  await mode(true, { globalPause: false });
  await runAlarm("wb");
  check("real scheduled checks respect strict mode", (await product("wb")).lastErrorCode === "rendering_required" &&
    await noTabsSince(initialTabs));
  await mode(true, { globalPause: true });
  await bulk();
  check("forced checks of all products respect strict mode", (await product("ae")).lastErrorCode === "rendering_required" &&
    await noTabsSince(initialTabs));

  const en = await settingsPage("en", "Never open tabs for checks");
  check("English settings exposes the saved strict mode and describes the alternative",
    await en.label.isChecked() && await en.panel.getByText("Off by default. Automatic checks use inactive tabs when needed. Turning this on prevents Wildberries and AliExpress checks and may limit Ozon and Yandex Market.").isVisible());
  await en.label.uncheck();
  await until(() => page.evaluate(async () => (await chrome.storage.sync.get("useFetch")).useFetch), (v) => v === false, "mode toggle persistence");
  await en.panel.close();
  const ru = await settingsPage("ru", "Запретить вкладки для проверок");
  check("Russian settings exposes the saved tab-permitted mode and describes both modes", !await ru.label.isChecked() &&
    await ru.panel.getByText("По умолчанию выключено. При необходимости открываются неактивные вкладки. Если включить, проверки Wildberries и AliExpress не будут работать, а проверки Ozon и Яндекс Маркета могут быть ограничены.").isVisible());
  await ru.panel.close();

  // Keep a real marketplace tab open and focused. The check must own a different, inactive tab.
  const userTab = await env.ctx.newPage();
  await userTab.goto(SITES.wb.url);
  await userTab.bringToFront();
  const focus = () => page.evaluate(async () => {
    const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    const [active] = await chrome.tabs.query({ active: true, windowId: win.id });
    return { windowId: win.id, activeId: active?.id, url: active?.url, focused: win.focused };
  });
  const before = await focus();
  const beforeAllowed = await count("tabs.create");
  let allowLoad;
  const delayed = new Promise((resolve) => { allowLoad = resolve; });
  env.serving.wb = () => delayed.then(() => "available");
  const manual = refresh("wb");
  const [created] = await until(browserTabs, (tabs) => managed(tabs).length === 1, "inactive extraction tab").then(managed);
  const focusDuring = await focus();
  allowLoad();
  const fromTab = await manual;
  const recorded = (await getLog()).find((row) => row.kind === "tabs.create" && row.id === created.id);
  check("tab-permitted manual check creates an actual inactive tab and preserves window and tab focus",
    created.active === false && recorded?.args[0].active === false && recorded.active === false &&
    before.activeId !== created.id && equal(before, focusDuring) && equal(before, await focus()) &&
    before.url === SITES.wb.url && fromTab.currentPrice === 1024 && await count("tabs.create") === beforeAllowed + 1,
    { created, before, focusDuring, fromTab });
  check("successful extraction closes only its owned tab", !(await browserTabs()).some((tab) => tab.id === created.id) &&
    !userTab.isClosed() && await count("windows.create") === 0);

  await userTab.goto("about:blank");
  defaultFixtures();
  await mode(false, { globalPause: false });
  const priorScheduled = await count("tabs.create");
  // Hold a real scheduled request until an already-open idle view sees Stop.
  const watcher = await env.ctx.newPage();
  await watcher.goto(`chrome-extension://${env.extId}/popup.html?tab=1`);
  await watcher.locator(".row.product").first().waitFor();
  const stop = watcher.locator(".stop-checks");
  check("idle view hides Stop", await stop.isHidden());
  let releaseRequest;
  const response = new Promise(resolve => { releaseRequest = resolve; });
  env.serving.wb = () => response;
  const requestStart = env.requests.length;
  const scheduled = runAlarm("wb", true);
  try {
    await stop.waitFor({ state: "visible", timeout: 10000 });
    await until(() => env.requests.slice(requestStart).some(r => r.site === "wb" && r.document), Boolean, "active scheduled request");
    await stop.click();
  } finally {
    releaseRequest("available");
    await scheduled;
    defaultFixtures();
  }
  await stop.waitFor({ state: "hidden" });
  check("idle view detects alarm and clears Stop after drain", !(await rpc("GET_STATUS")).running);
  await watcher.close();
  await userTab.bringToFront();
  const scheduledProduct = await product("wb");
  const scheduledCreates = await count("tabs.create");
  check("real scheduled checks can render when tabs are permitted", scheduledProduct.trackingStatus === "active" &&
    scheduledCreates === priorScheduled + 1, { scheduledProduct, scheduledCreates, priorScheduled });
  await mode(false, { globalPause: true });
  const priorBulk = await count("tabs.create");
  await bulk();
  check("tab-permitted bulk checks render Wildberries and AliExpress and keep using HTTP for Ozon and Yandex",
    (await product("ae")).trackingStatus === "active" && (await product("wb")).trackingStatus === "active" &&
    await count("tabs.create") === priorBulk + 2 &&
    managed(await browserTabs()).length === 0, { created: (await count("tabs.create")) - priorBulk, ae: await product("ae") });

  env.serving.ae = "blocked";
  const bad = await refresh("ae");
  check("explicit anti-bot error closes the extraction tab and preserves available stock",
    bad.errorCode === "blocked" && managed(await browserTabs()).length === 0 && (await product("ae")).availability === "available", bad);

  let finishTimeout;
  const timeoutGate = new Promise((resolve) => { finishTimeout = resolve; });
  env.serving.wb = () => timeoutGate;
  const started = Date.now();
  const timed = await refresh("wb");
  finishTimeout("available");
  check("a timed-out navigation is bounded and closes its real tab", timed.errorCode === "price_not_found" &&
    Date.now() - started < 26000 && managed(await browserTabs()).length === 0 && !userTab.isClosed(), timed);

  // Hold three products until two distinct tabs have been created. The third must wait for a slot.
  await rpc("IMPORT_DATA", { data: { products: [{
    ...products.find((p) => p.id === id("wb")), id: "wb:1515895532", ozonProductId: "wb:1515895532",
    url: SITES.wb.url.replace("1415895532", "1515895532"), canonicalUrl: SITES.wb.url.replace("1415895532", "1515895532"),
  }], history: [] } });
  let releaseAll;
  const hold = new Promise((resolve) => { releaseAll = resolve; });
  env.serving.wb = () => hold.then(() => "available");
  env.serving.ae = () => hold.then(() => "variant");
  const parallel = Promise.all([refresh("wb"), refresh("ae"), rpc("REFRESH_PRODUCT", { id: "wb:1515895532" })]);
  await until(browserTabs, (tabs) => managed(tabs).length === 2, "two occupied extraction slots");
  await sleep(300);
  const used = managed(await browserTabs()).length;
  releaseAll();
  await parallel;
  check("concurrent manual checks share the two-tab cap and release all slots", used === 2 &&
    managed(await browserTabs()).length === 0 && !userTab.isClosed(), used);

  let finishInterrupted;
  const interruptedGate = new Promise((resolve) => { finishInterrupted = resolve; });
  env.serving.wb = () => interruptedGate;
  const interrupted = refresh("wb").catch(() => null);
  const [orphan] = await until(browserTabs, (tabs) => managed(tabs).length === 1, "leased tab before worker interruption").then(managed);
  const worker = await workerId();
  await cdp.send("Target.closeTarget", { targetId: worker });
  await until(workerId, (w) => w !== worker, "worker termination");
  await until(() => rpc("GET_STATUS").catch(() => null), Boolean, "worker to recover");
  finishInterrupted("available");
  await interrupted;
  check("worker recovery reclaims the interrupted Chrome tab and leaves the user tab alone",
    !(await browserTabs()).some((tab) => tab.id === orphan.id) && !userTab.isClosed() &&
    (await product("wb")).currentPrice === 1024);

  let releaseSelected;
  const selectedGate = new Promise((resolve) => { releaseSelected = resolve; });
  env.serving.wb = () => selectedGate;
  const selectedCheck = refresh("wb");
  const [selected] = await until(browserTabs, (tabs) => managed(tabs).length === 1, "tab ready to select").then(managed);
  await page.evaluate((id) => chrome.tabs.update(id, { active: true }), selected.id);
  await until(() => page.evaluate(async () => (await chrome.storage.local.getKeys()).some((key) => key.startsWith("priceCheckTab:"))),
    (leased) => !leased, "extension to give up ownership of the selected tab");
  releaseSelected("available");
  await selectedCheck;
  check("selecting a checking tab cancels the extraction lease and leaves the selected page open",
    (await browserTabs()).some((tab) => tab.id === selected.id && tab.active));
  await page.evaluate((id) => chrome.tabs.remove(id), selected.id);

  const manage = await env.ctx.newPage();
  await manage.goto("chrome://extensions/");
  const devMode = manage.getByRole("switch", { name: "Developer mode" });
  if (await devMode.getAttribute("aria-checked") === "false") await devMode.click();
  let releaseReloaded;
  const reloadedGate = new Promise((resolve) => { releaseReloaded = resolve; });
  env.serving.wb = () => reloadedGate;
  const reloadedCheck = refresh("wb").catch(() => null);
  const [reloadedTab] = await until(browserTabs, (tabs) => managed(tabs).length === 1, "owned tab before extension reload").then(managed);
  const oldWorker = await workerId();
  await page.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
  await until(workerId, (w) => w && w !== oldWorker, "extension to reload");
  page = await rpcPage();
  await until(browserTabs, (tabs) => tabs.every((tab) => tab.id !== reloadedTab.id), "reloaded extension to reclaim its tab");
  releaseReloaded("available");
  await reloadedCheck;
  check("extension reload reclaims a marked Chrome tab", !(await browserTabs()).some((tab) => tab.id === reloadedTab.id) && !userTab.isClosed());
  check("the selected tab-permitted mode survives an extension reload", await page.evaluate(async () =>
    (await chrome.storage.sync.get("useFetch")).useFetch) === false);
  await mode(true);
  await env.close({ keep: true });
  env = null;
  await openBrowser();
  const tabsAtRestart = await count("tabs.create");
  const afterRestart = await refresh("wb");
  check("strict mode survives a browser restart and still refuses to create a tab", await page.evaluate(async () =>
    (await chrome.storage.sync.get("useFetch")).useFetch) === true &&
    afterRestart.errorCode === "rendering_required" && await noTabsSince(tabsAtRestart), afterRestart);
} catch (error) {
  check("all background checking scenarios completed", false, error.stack);
} finally {
  if (env) await env.close();
  if (finish()) process.exitCode = 1;
}
