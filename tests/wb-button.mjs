import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../assets/wb-content.js", import.meta.url), "utf8");
async function setup(delay = 0) {
  let now = 0, seq = 0, mutation, host, price = "1 024 ₽";
  const timers = new Map(), messages = [];
  let receive, ownerId;
  let quote = { get textContent() { return price; },
    closest: sel => ownerId && sel.startsWith("[data-nm-id]") ? { dataset: { nmId: ownerId } } : null,
    getClientRects: () => [{}] };
  const heading = { textContent: "Чайник", closest: () => null, contains: () => true,
    querySelectorAll: selector => selector.includes("FinalPrice") && price ?
      [quote] : [] };
  const doc = {
    title: "Чайник", body: {}, documentElement: { append: el => { host = el; } },
    createTreeWalker: () => ({ nextNode: () => null }),
    querySelector: sel => sel.includes("productHeader") ? heading : null,
    querySelectorAll: () => [], getElementById: () => host,
    createElement: () => ({ style: {}, setAttribute() {}, remove() { host = null; },
      attachShadow() { return { append: btn => { this.btn = btn; } }; } }),
  };
  const location = new URL("https://www.wildberries.ru/catalog/1415895532/detail.aspx");
  const window = { addEventListener() {}, setTimeout(fn, delay) {
    timers.set(++seq, { fn, at: now + delay }); return seq;
  }};
  vm.runInNewContext(source, {
    document: doc, location, window, URL, NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: () => ({ textDecorationLine: "" }), clearTimeout: id => timers.delete(id),
    MutationObserver: class { constructor(cb) { mutation = cb; } observe() {} },
    chrome: { storage: { sync: { get: async () => ({ language: "en" }) }, onChanged: { addListener() {} } },
      runtime: { onMessage: { addListener(cb) { receive = cb; } }, sendMessage: async msg => { messages.push(msg);
        if (delay && msg.type === "GET_PRODUCT") await new Promise(resolve => window.setTimeout(resolve, delay)); } } },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  return { messages, location, doc,
    replaceQuote() { quote = { ...quote }; mutation([]); },
    setOwner(id) { ownerId = id; mutation([]); },
    read() { let result; receive({ type: "GET_WB_SNAPSHOT" }, {}, value => { result = value; }); return result; },
    button: () => host?.btn, setPrice(value) { price = value; mutation([]); },
    async advance(ms, busy = false) {
      for (let i = 0; i < ms; i += 100) {
        now += 100;
        if (busy) mutation([]);
        for (const [id, timer] of timers) if (timer.at <= now) {
          timers.delete(id); timer.fn(); await flush();
        }
      }
    } };
}

test("continuous page churn cannot starve the WB button", async () => {
  const page = await setup();
  await page.advance(3000, true);
  assert.match(page.button()?.textContent ?? "", /Track price/);
  assert.equal(page.messages.filter(m => m.type === "WB_OBSERVATION").length, 1);
});

test("click revalidates the live quote instead of saving the original one", async () => {
  const page = await setup();
  await page.advance(800);
  page.setPrice("1 120 ₽");
  await page.button().onclick();
  assert.equal(page.messages.find(m => m.type === "WB_TRACK")?.snapshot.price.value, 1120);
});

test("a stale button cannot track the previous product after navigation", async () => {
  const page = await setup();
  await page.advance(800);
  page.location.pathname = "/catalog/99999999/detail.aspx";
  await page.button().onclick();
  assert.ok(!page.messages.some(m => m.type === "WB_TRACK"));
});

test("late price leaves a visible control but no unverified tracking", async () => {
  const page = await setup();
  page.setPrice(null);
  await page.advance(800);
  assert.match(page.button()?.textContent ?? "", /Track price/);
  await page.button().onclick();
  assert.ok(!page.messages.some(m => m.type === "WB_TRACK" || m.type === "WB_OBSERVATION"));
  page.setPrice("1 120 ₽");
  await page.advance(800);
  await page.button().onclick();
  assert.equal(page.messages.find(m => m.type === "WB_TRACK").snapshot.price.value, 1120);
});

test("slow product lookup cannot be starved by newer requests", async () => {
  const page = await setup(900);
  await page.advance(3000, true);
  assert.match(page.button()?.textContent ?? "", /Track price/);
});

test("navigation never assigns a previous quote to the next card, even before the observer runs", async () => {
  const page = await setup();
  await page.advance(800);
  page.location.pathname = "/catalog/99999999/detail.aspx";
  assert.equal(page.read(), null);
  await page.advance(900, true);
  await page.button()?.onclick();
  assert.ok(!page.messages.some(m => m.snapshot?.ozonProductId === "wb:99999999"));
  page.doc.title = "Чайник 99999999 купить в интернет-магазине Wildberries";
  assert.equal(page.read(), null, "title alone must not relabel old price");
  page.setOwner("99999999");
  page.setPrice("1 120 ₽");
  await page.advance(800);
  assert.equal(page.read()?.price.value, 1120);
  await page.button().onclick();
  assert.equal(page.messages.find(m => m.type === "WB_TRACK")?.snapshot.price.value, 1120);
});

test("reject a conflicting WB title even on a fresh page", async () => {
  const page = await setup();
  page.doc.title = "Чайник 99999999 купить за 1 024 ₽";
  assert.equal(page.read(), null);
  await page.advance(800);
  assert.ok(!page.messages.some(m => m.snapshot));
});

test("a fresh price node on a confirmed next product may have the same price", async () => {
  const page = await setup();
  await page.advance(800);
  page.location.pathname = "/catalog/99999999/detail.aspx";
  page.doc.title = "Кружка 99999999 купить за 1 024 ₽";
  assert.equal(page.read(), null);
  page.replaceQuote();
  await page.advance(800);
  assert.equal(page.read()?.price.value, 1024);
  assert.equal(page.read()?.ozonProductId, "wb:99999999");
});

test("old sold-out text cannot mark a newly opened product unavailable", async () => {
  const page = await setup();
  const label = { textContent: "Нет в наличии", closest: () => null };
  page.setPrice(null);
  page.doc.createTreeWalker = () => ({ nextNode: () => ({ nodeValue: label.textContent, parentElement: label }) });
  await page.advance(800);
  assert.equal(page.read()?.reason, "out_of_stock");
  page.location.pathname = "/catalog/99999999/detail.aspx";
  page.doc.title = "Кружка 99999999 купить за 1 024 ₽";
  await page.advance(800, true);
  assert.equal(page.read(), null);
  assert.ok(!page.messages.some(m => m.type === "PAGE_UNAVAILABLE" && m.ozonProductId === "wb:99999999"));
});
