// Real extension worker and IndexedDB. Only the Chrome notification API is instrumented in a temporary test copy.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extensionWithAliExpress, launch, reporter, SITES, sleep } from "./lib.mjs";

const { check, finish } = reporter("notifications");
const extDir = extensionWithAliExpress();
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-alerts-"));
const background = path.join(extDir, "assets/background.js");
const original = fs.readFileSync(background, "utf8");
const { productId, url } = SITES.ozon;
const otherId = "7654321", otherUrl = url.replace(productId, otherId);
const settings = { useFetch: true, dropPercent: 1, notifyLow: true, notifyStock: true, digestMode: false,
  notificationsEnabled: true, alertLowDays: 7, alertBelowHighPct: 5 };

let env, page, worker;
const rpc = (type, payload = {}) => page.evaluate((message) => chrome.runtime.sendMessage(message), { type, ...payload });
const storage = (namespace, value) => page.evaluate(([area, fields]) => chrome.storage[area].set(fields), [namespace, value]);
const local = (key) => page.evaluate((key) => chrome.storage.local.get(key), key);
const refresh = (id = productId) => rpc("REFRESH_PRODUCT", { id });
const product = (id = productId) => rpc("GET_PRODUCT", { ozonProductId: id });
const history = (id = productId) => rpc("GET_HISTORY", { productId: id, since: 0 });
const alarms = (name) => page.evaluate((name) => chrome.alarms.create(name, { when: Date.now() + 120 }), name);
const calls = async () => Object.entries(await local(null)).filter(([key]) => key.startsWith("b03-call:")).map(([, value]) => value);
const events = () => page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("ozon-price-tracker");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  if (!db.objectStoreNames.contains("notificationEvents")) {
    db.close();
    return [];
  }
  const result = await new Promise((resolve, reject) => {
    const get = db.transaction("notificationEvents").objectStore("notificationEvents").getAll();
    get.onsuccess = () => resolve(get.result);
    get.onerror = () => reject(get.error);
  });
  db.close();
  return result;
});

async function until(get, test, label, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(50);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
}
const matching = async (id, type) => (await events()).filter((event) => event.productId === id && event.type === type);
const setOzon = (main, other = 1000) => {
  env.serving.ozon = ({ url }) => url.includes(otherId) ? `b03-other-${other}` : `b03-${main}`;
};
const checkout = async (site, url = SITES[site].url) => {
  const tab = await env.ctx.newPage();
  await tab.goto(url);
  const tabId = await worker.evaluate(async (url) =>
    (await chrome.tabs.query({})).filter((tab) => tab.url === url).at(-1)?.id, url);
  const snapshot = await until(() => worker.evaluate(([id, type]) =>
    chrome.tabs.sendMessage(id, { type }).catch(() => null), [tabId, SITES[site].snapshotMsg]), Boolean, `${site} snapshot`);
  return { tab, snapshot };
};
async function track(site, url) {
  const { tab, snapshot } = await checkout(site, url);
  const result = await rpc(SITES[site].trackMsg, { snapshot });
  await tab.close();
  return result;
}

try {
  // The test transport gates startup until this profile has the previous schema and digest.
  fs.writeFileSync(path.join(extDir, "assets/b03-test-transport.js"), `
    globalThis.b03Initialization = new Promise((resolve) => {
      const initialized = (changes, area) => {
        if (area === "local" && changes.b03Seeded?.newValue) {
          chrome.storage.onChanged.removeListener(initialized);
          resolve();
        }
      };
      chrome.storage.onChanged.addListener(initialized);
      chrome.storage.local.get("b03Seeded").then(({ b03Seeded }) => {
        if (b03Seeded) initialized({ b03Seeded: { newValue: true } }, "local");
      });
    });
    const workerEpoch = crypto.randomUUID();
    void chrome.storage.local.set({ b03WorkerEpoch: workerEpoch });
    chrome.notifications.create = async (id, options) => {
      const { b03Mode } = await chrome.storage.local.get("b03Mode");
      await chrome.storage.local.set({ ["b03-call:" + crypto.randomUUID()]: { id, title: options.title, message: options.message, workerEpoch } });
      if (b03Mode === "reject") throw new Error("Injected notification transport failure");
      if (b03Mode === "pause") await new Promise(() => {});
      return id;
    };
  `);
  const gated = original.replace("const RD=E().catch(()=>{});", "const RD=globalThis.b03Initialization.then(E).catch(()=>{});");
  if (gated === original) throw new Error("Unable to gate the worker for the database upgrade test");
  fs.writeFileSync(background, 'import "./b03-test-transport.js";\n' + gated);
  env = await launch({ reuse: { extDir, userDataDir } });
  page = env.rpcPage;
  worker = env.sw;
  await storage("sync", settings);
  await storage("local", { digest: [{ title: "Старый дайджест", msg: "Существующая запись", at: Date.now() }] });
  await page.evaluate(async ({ productId, url }) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("ozon-price-tracker", 3);
      open.onupgradeneeded = () => {
        const db = open.result;
        const products = db.createObjectStore("products", { keyPath: "id" });
        products.createIndex("ozonProductId", "ozonProductId", { unique: true });
        products.createIndex("trackingStatus", "trackingStatus");
        const history = db.createObjectStore("priceHistory", { keyPath: "id" });
        history.createIndex("productId", "productId");
        history.createIndex("productTimestamp", ["productId", "timestamp"]);
        db.createObjectStore("metadata", { keyPath: "key" });
        db.createObjectStore("folders", { keyPath: "id" });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const now = Date.now();
    const tx = db.transaction(["products", "priceHistory", "folders"], "readwrite");
    tx.objectStore("products").add({
      id: productId, ozonProductId: productId, canonicalUrl: url, url, title: "Чайник",
      currentPrice: 1000, lowestPrice: 1000, highestPrice: 1000, currency: "RUB",
      availability: "available", trackingStatus: "active", historyPriceKind: "unknown",
      lastCheckedAt: now - 60 * 60e3, lastSuccessfulCheckAt: now - 60 * 60e3,
      createdAt: now - 10 * 864e5, folderId: "saved-folder",
    });
    tx.objectStore("priceHistory").add({
      id: "legacy-price", productId, price: 1000, timestamp: now - 60 * 60e3, source: "page", priceKind: "unknown",
    });
    tx.objectStore("folders").add({ id: "saved-folder", name: "Saved folder", createdAt: now });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    db.close();
  }, { productId, url });
  await storage("local", { b03Seeded: true });
  await rpc("GET_PRODUCTS");
  await until(events, (records) => records.some((item) => item.type === "legacy"), "legacy digest migration");
  check("v3 profile upgrade retains the tracked price, history, folder and digest",
    (await product()).currentPrice === 1000 && (await history())[0]?.id === "legacy-price" &&
    (await rpc("GET_FOLDERS"))[0]?.id === "saved-folder" &&
    (await local("digest")).digest[0]?.title === "Старый дайджест");

  await rpc("SET_TARGET", { id: productId, targetPrice: 950 });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  env.serving.ozon = ({ document }) => document ? "b03-900" : gate;
  const start = env.requests.length;
  await alarms("ozon-price-check");
  await until(() => env.requests.slice(start), (requests) => requests.some((entry) => !entry.document), "scheduled fetch");
  const manual = refresh();
  await rpc("REFRESH_ALL");
  await alarms("ozon-price-check");
  const firstTab = await checkout("ozon");
  const secondTab = await checkout("ozon");
  await Promise.all([firstTab, secondTab, firstTab].map(({ snapshot }) => rpc("PAGE_OBSERVATION", { snapshot })));
  await sleep(250);
  release("b03-900");
  await manual;
  await firstTab.tab.close();
  await secondTab.tab.close();
  const firstPrice = (await matching(productId, "price"))[0];
  const firstTarget = (await matching(productId, "target"))[0];
  check("scheduled checks, bulk/manual refresh and two content tabs share one transition",
    env.requests.slice(start).filter((entry) => entry.site === "ozon" && !entry.document).length === 1 &&
    (await history()).length === 2 && (await product()).currentPrice === 900 && !!firstPrice && !!firstTarget);
  check("overlapping Ozon price rules make one notice retaining all four configured reasons",
    firstPrice?.reasons?.map((reason) => reason.type).join(",") === "drop,lowest,period-low,below-high" &&
    (await calls()).filter((call) => call.id.endsWith(":price")).length === 1 &&
    (await calls()).find((call) => call.id === firstPrice?.id)?.message.includes("Минимальная цена за всё время"));
  check("target remains a distinct alert on the same committed price transition",
    firstPrice?.transitionId === firstTarget?.transitionId && (await calls()).length === 2);

  setOzon(900);
  await rpc("SET_TARGET", { id: productId, targetPrice: 950 });
  await Promise.all([refresh(), ...[1, 2, 3].map(() => rpc("PAGE_OBSERVATION", { snapshot: firstTab.snapshot }))]);
  check("replayed price and repeated save of the same target deliver nothing new",
    (await calls()).length === 2 && (await product()).targetAlertArmed === false);

  setOzon(800); await refresh();
  setOzon(1000); await refresh();
  setOzon(900); await refresh();
  const priceNotices = await matching(productId, "price");
  const targets = await matching(productId, "target");
  check("900 → 800 and a later 1,000 → 900 are genuine, separately keyed drops",
    priceNotices.length === 3 && new Set(priceNotices.map((event) => event.id)).size === 3 &&
    priceNotices.filter((event) => event.from === 1000 && event.to === 900).length === 2);
  check("recovering above the target re-arms a later crossing",
    targets.length === 2 && targets[0].transitionId !== targets[1].transitionId);

  await storage("local", { b03Mode: "reject" });
  setOzon(800);
  const failed = await refresh();
  const rejected = (await matching(productId, "price")).find((event) => event.state === "failed");
  await refresh();
  check("API rejection leaves a terminal record and verified price without a repeated submission",
    failed?.currentPrice === 800 && !!rejected && (await calls()).filter((call) => call.id === rejected?.id).length === 1);
  await storage("local", { b03Mode: "ok" });

  setOzon(1000); await refresh();
  await track("ozon", otherUrl);
  const beforeTogether = await calls();
  setOzon(900, 900);
  await Promise.all([refresh(), refresh(otherId)]);
  const together = (await calls()).filter((call) => !beforeTogether.some((old) => old.id === call.id) && call.id.endsWith(":price"));
  check("different products with the same simultaneous 1,000 → 900 change each notify",
    together.length === 2 && together.some((call) => call.id.startsWith(`${otherId}:`)) &&
    together.some((call) => call.id.startsWith(`${productId}:`)));

  await storage("sync", { digestMode: true });
  setOzon(800, 900); await refresh();
  const digest = (await local("digest")).digest;
  check("the digest view has the legacy row and one new row for the price event", digest.length === 2 && digest.every((row) => row.id));
  await alarms("ozon-digest");
  await until(events, (rows) => rows.some((event) => event.type === "digest-summary" && event.state === "delivered"), "digest delivery");
  await alarms("ozon-digest");
  await sleep(450);
  check("the digest batch and its consumed rows stay consistent under a repeated alarm",
    (await local("digest")).digest.length === 0 && (await events()).filter((event) => event.type === "digest-summary").length === 1 &&
    (await events()).filter((event) => event.state === "batched").length === 2 &&
    (await calls()).filter(({ id }) => id.startsWith("digest:")).length === 1);
  await storage("sync", { digestMode: false });

  await rpc("SET_TARGET", { id: productId });
  await storage("sync", { useFetch: false }); // This section checks independent rendered verification and tab-only marketplaces.
  setOzon(1000); await refresh();
  const beforeUnknown = (await calls()).length;
  env.serving.ozon = ({ document }) => document ? "b03-1000" : "b03-500";
  await refresh();
  check("an anomalous price that fails independent verification never queues an alert",
    (await product()).currentPrice === 1000 && (await product()).pendingPrice?.value === 500 && (await calls()).length === beforeUnknown);
  env.serving.ozon = "soldout-text";
  await refresh(); await refresh();
  const pointsBeforeStock = (await history()).length;
  check("unavailable checks do not produce price alerts", (await product()).status === "unavailable" && (await calls()).length === beforeUnknown);
  setOzon(1000); await refresh(); await refresh();
  check("restock at the same price gets one stock event without an extra price point",
    (await product()).status === "active" && (await matching(productId, "stock")).length === 1 &&
    (await history()).length === pointsBeforeStock);

  for (const [site, initial, cheaper, fixtureUrl] of [
    ["wb", "available", "cheaper", SITES.wb.url],
    ["ym", "available", "restocked", SITES.ym.url],
    ["ae", "variant", "b03-cheaper", SITES.ae.url],
  ]) {
    env.serving[site] = initial;
    const tracked = await track(site, fixtureUrl);
    env.serving[site] = cheaper;
    await refresh(tracked.id);
    await refresh(tracked.id);
    check(`${site} uses the shared deduplication path`, (await matching(tracked.id, "price")).length === 1);
  }

  // Interrupt delivery after the durable attempt mark, while another product has a pending committed event.
  setOzon(1000, 1000); await refresh(otherId);
  await storage("local", { b03Mode: "pause" });
  const cutoffIds = new Set((await events()).map(({ id }) => id));
  setOzon(900, 900);
  const interrupted = refresh().catch(() => null);
  const attempted = await until(events, (rows) => rows.some((row) => row.state === "attempted" && !cutoffIds.has(row.id)), "attempt mark");
  const interruptedEvent = attempted.find((row) => row.state === "attempted" && !cutoffIds.has(row.id));
  await until(calls, (rows) => rows.some((row) => row.id === interruptedEvent.id), "started Chrome call");
  const outstanding = refresh(otherId).catch(() => null);
  const pending = (await until(events, (rows) => rows.some((row) => row.state === "pending" && row.productId === otherId), "pending event"))
    .find((row) => row.state === "pending" && row.productId === otherId);
  await storage("local", { b03Mode: "ok" });
  const devtoolsPage = await env.ctx.newPage();
  const cdp = await env.ctx.newCDPSession(devtoolsPage);
  const activeTarget = async () => (await cdp.send("Target.getTargets")).targetInfos.find((target) =>
    target.type === "service_worker" && target.url === `chrome-extension://${env.extId}/assets/background.js`)?.targetId;
  const originalTarget = await activeTarget();
  const { b03WorkerEpoch: firstEpoch } = await local("b03WorkerEpoch");
  await cdp.send("Target.closeTarget", { targetId: originalTarget });
  await until(activeTarget, (target) => target !== originalTarget, "worker termination");
  await until(() => rpc("GET_STATUS").catch(() => null), Boolean, "worker wakeup");
  await Promise.all([interrupted, outstanding]);
  await until(events, (rows) => rows.some((row) => row.id === pending.id && row.state === "delivered"), "resumed pending delivery");
  check("worker restart delivers the pending event and never resubmits the interrupted attempt",
    (await calls()).filter((call) => call.id === pending.id && call.workerEpoch !== firstEpoch).length === 1 &&
    (await calls()).filter((call) => call.id === interruptedEvent.id).length === 1 &&
    (await events()).find((row) => row.id === interruptedEvent.id)?.state === "attempted");

  const beforeReload = (await calls()).length;
  const extensionsPage = await env.ctx.newPage();
  await extensionsPage.goto("chrome://extensions/");
  const developerMode = extensionsPage.getByRole("switch", { name: "Developer mode" });
  if (await developerMode.getAttribute("aria-checked") === "false") await developerMode.click();
  const restartedTarget = await activeTarget();
  const { b03WorkerEpoch: restartedEpoch } = await local("b03WorkerEpoch");
  await page.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
  await until(activeTarget, (target) => Boolean(target && target !== restartedTarget), "extension reload");
  page = await env.ctx.newPage();
  await page.goto(`chrome-extension://${env.extId}/offscreen.html`);
  await Promise.all([refresh(), refresh(otherId), rpc("PAGE_OBSERVATION", { snapshot: firstTab.snapshot })]);
  check("extension reload leaves alert identities persistent and price replays quiet",
    (await local("b03WorkerEpoch")).b03WorkerEpoch !== restartedEpoch &&
    (await calls()).length === beforeReload && (await events()).some((row) => row.id === firstPrice?.id));

  await page.evaluate(async (event) => {
    const { notificationQueue, NOTIFICATION_STORE } = await import(chrome.runtime.getURL("assets/notifications.js"));
    const request = (req) => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    const db = await request(indexedDB.open("ozon-price-tracker"));
    const queue = notificationQueue({ request, open: () => db });
    const tx = db.transaction(NOTIFICATION_STORE, "readwrite");
    const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    await Promise.all([done, queue.add(tx, [{ ...event, state: "pending" }])]);
    db.close();
  }, firstPrice);
  await alarms("ozon-digest");
  await sleep(450);
  check("re-registering an identical committed event cannot make it pending again",
    (await calls()).length === beforeReload && (await events()).find((row) => row.id === firstPrice?.id)?.state === "delivered");

  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("ozon-price-tracker");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction("notificationEvents", "readwrite");
    const store = tx.objectStore("notificationEvents");
    store.put({ id: "expired", state: "delivered", at: Date.now() - 31 * 864e5 });
    for (let i = 0; i < 1005; i++) store.put({ id: `cap-test:${i}`, state: "delivered", at: Date.now() - 864e5 });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    db.close();
  });
  await alarms("ozon-digest");
  const retained = await until(events, (rows) => rows.length <= 1000, "retention cleanup");
  check("cleanup expires old events and enforces the cap without disturbing products or recent identities",
    !retained.some((row) => row.id === "expired") && retained.some((row) => row.id === interruptedEvent.id) &&
    (await product()).currentPrice === 900 && (await history()).some((point) => point.id === "legacy-price"));

  const beforeBrowserRestart = (await calls()).length;
  await env.close({ keep: true });
  env = await launch({ reuse: { extDir, userDataDir } });
  page = env.rpcPage;
  setOzon(900, 900);
  await refresh();
  check("reopening Chrome keeps delivered, failed and interrupted identities without resending",
    (await calls()).length === beforeBrowserRestart &&
    (await events()).some((row) => row.id === rejected?.id && row.state === "failed") &&
    (await events()).some((row) => row.id === interruptedEvent.id && row.state === "attempted"));
} catch (error) {
  console.error(error);
  check("notification suite completed", false, String(error));
} finally {
  await env?.close();
}
process.exit(finish() ? 1 : 0);
