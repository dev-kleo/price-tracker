import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createFailedRetry, FAILED_RETRY_KEY } from "../assets/failed-retry.js";

const source = readFileSync(new URL("../assets/background.js", import.meta.url), "utf8");
function section(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}

test("Ozon refusal stops this request, next check renders, no-tabs and cooldown win", async () => {
  const session = {}, health = {}, calls = [];
  let strict = false;
  const blocked = () => Object.assign(new Error("blocked"), { code: "blocked" });
  const read = vm.runInNewContext(section("async function readProduct(", "async function UN(") + "readProduct", {
    marketplace: () => "ozon", matchesProduct: () => true, renderAdapters: { ozon: {} },
    chrome: { storage: { local: { get: async () => ({ health }) },
      session: { get: async () => session, set: async data => Object.assign(session, data) } } },
    w: Error, checkBlocked: blocked, backgroundOnly: async () => strict,
    allowCheckingTab: async () => assert.equal(strict, false),
    fetchProduct: async () => { calls.push("http"); throw blocked(); },
    withCheckingTab: async () => calls.push("tab"),
  });
  await assert.rejects(read({}), /blocked/);
  assert.deepEqual(calls, ["http"]);
  await read({});
  strict = true;
  await assert.rejects(read({}), /blocked/);
  strict = false;
  health.ozon = { retryAt: Date.now() + 60000 };
  await assert.rejects(read({}), /blocked/);
  assert.deepEqual(calls, ["http", "tab", "http"]);
});

test("stock and price messages can arrive while a subresource is still loading", async () => {
  const snapshot = { availability: "available", price: { value: 120 } };
  const verify = vm.runInNewContext(section("async function verifyRendered(", "let offscreenOpening") + "verifyRendered", {
    chrome: { tabs: { get: async () => ({ status: "loading", url: "https://www.wildberries.ru/catalog/1415895532/detail.aspx" }),
      sendMessage: async () => snapshot } },
    CAPTCHA_URL: /captcha/, matchesProduct: () => true, trackedIdentity: () => true, timeout: p => p,
    _: () => assert.fail("unnecessary wait"),
  });
  assert.equal(await verify(1, () => {}, {}, { host: /wildberries/, accepts: Boolean }), snapshot);
});

test("stop during retry persists skipped count and lets active work finish", async () => {
  const db = {};
  globalThis.chrome = { storage: { local: { get: async () => db, set: async data => Object.assign(db, data) } },
    alarms: { get: async () => true, clear: async () => true } };
  const seen = [];
  const started = Promise.withResolvers(), resume = Promise.withResolvers(), finished = Promise.withResolvers();
  let lock = Promise.resolve();
  const worker = createFailedRetry({
    products: async () => [1,2,3].map(id => ({ id, trackingStatus: "error" })),
    reference: ({ id }) => ({ id }), serialize: fn => lock = lock.then(fn),
    queue: async (items, run) => { for (const item of items) await run(item); finished.resolve(); },
    check: async ({ id }) => { seen.push(id); started.resolve(); await resume.promise; return "checked"; },
    onError: error => assert.fail(error.message),
  });
  await worker.start();
  await started.promise;
  await worker.stop();
  await worker.stop();
  assert.deepEqual(db[FAILED_RETRY_KEY].pending, []);
  resume.resolve();
  await finished.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, [1]);
  const { running, checked, skipped } = db[FAILED_RETRY_KEY];
  assert.deepEqual([running, checked, skipped], [false, 1, 2]);
  delete globalThis.chrome;
});

test("stopping Check all with 177 products drains two active checks and allows a new batch", async () => {
  const rows = Array.from({ length: 177 }, (_, id) => ({ id }));
  const seen = [];
  const active = Promise.withResolvers(), resume = Promise.withResolvers();
  const worker = vm.runInNewContext(section("const BATCH_CONCURRENCY", "async function retryFailedProduct") +
    section("let RUN = 0;", "async function Q(") + "({ J, stop: () => { stopRequested = true; } })", {
    RD: Promise.resolve(), DS: {}, DAYMS: 86400000, PR: async () => {},
    chrome: { runtime: { sendMessage: async () => {} }, storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) } } },
    checks: new Map(), p: async () => rows, T: async id => rows[id], _: async () => {},
    x: async ({ id }) => { seen.push(id); if (seen.length === 2) active.resolve(); await resume.promise; },
  });
  const first = worker.J(true);
  await active.promise;
  worker.stop();
  resume.resolve();
  await first;
  assert.deepEqual(seen, [0, 1]);
  rows.length = 1;
  await worker.J(true);
  assert.deepEqual(seen, [0, 1, 0]);
});

test("an idle popup sees a scheduled batch start and finish without rebuilding on every poll", async () => {
  const ui = readFileSync(new URL("../assets/popup.js", import.meta.url), "utf8");
  const state = { refreshingAll: false };
  let listener, poll, reloads = 0, renders = 0;
  const button = { hidden: true }, label = { textContent: "" };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const active = Promise.withResolvers(), resume = Promise.withResolvers();
  const chrome = {
    runtime: { onMessage: { addListener: fn => { listener = fn; } },
      sendMessage: async msg => listener(msg) },
    storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) } },
  };
  const worker = vm.runInNewContext(section("const BATCH_CONCURRENCY", "async function retryFailedProduct") +
    section("let RUN = 0;", "async function Q(") + "({ J, status: () => ({running: RUN > 0}) })", {
    chrome, RD: Promise.resolve(), DS: {}, DAYMS: 86400000, PR: async () => {},
    checks: new Map(), p: async () => [{ id: 1 }], T: async id => ({ id }), _: async () => {},
    x: async () => { active.resolve(); await resume.promise; },
  });
  const sync = vm.runInNewContext(ui.slice(ui.indexOf("chrome.runtime.onMessage.addListener"), ui.indexOf("async function saveSettings")) +
    ui.slice(ui.indexOf("function updateStopButton()"), ui.indexOf("const SHARE_MIN_PRODUCTS")) + "syncBatchStatus", {
    rootScreen: { content: { querySelector: selector => selector === ".stop-checks" ? button : label } },
    t: () => ({ checkingAll: "Checking" }),
    chrome, state, clearTimeout: () => { poll = null; }, setTimeout: fn => { poll = fn; },
    send: async () => worker.status(), reload: async () => { reloads++; }, renderRoot: () => { renders++; },
  });
  await sync();
  assert.ok(!poll);
  const batch = worker.J(false);
  await active.promise;
  await tick();
  assert.equal(state.refreshingAll, true);
  await poll();
  await poll();
  assert.equal(renders, 0);
  assert.equal(button.hidden, false);
  assert.equal(label.textContent, "Checking");
  resume.resolve();
  await batch;
  await tick();
  assert.equal(state.refreshingAll, false);
  assert.equal(reloads, 1);
  assert.ok(!poll);
});

test("tab swipes start at the viewport or panel edge, never in the middle or on controls", () => {
  const ui = readFileSync(new URL("../assets/popup.js", import.meta.url), "utf8");
  const source = ui.slice(ui.indexOf("function canSwipeBack"), ui.indexOf("function pop("));
  const root = { id: "root", closest: () => null };
  const screen = { el: { getBoundingClientRect: () => ({ left: 230 }) }, scroll: { offsetWidth: 736, clientWidth: 736 } };
  const testStart = vm.runInNewContext(source + ";canSwipeBack", {
    IN_TAB: true, document: { getElementById: () => root }, stack: [screen], NO_SWIPE: "button", layer: { childElementCount: 0 },
  });
  const start = (clientX, target = root) => testStart(screen, { clientX, target, pointerType: "touch" });
  assert.equal(start(2), true);
  assert.equal(start(120), false);
  assert.equal(start(233, { closest: () => null }), true);
  assert.equal(start(340, { closest: () => null }), false);
  assert.equal(start(233, { closest: () => ({}) }), false);
  assert.match(source, /drag\(IN_TAB \? document.getElementById\("root"\) : s.el/);
});
