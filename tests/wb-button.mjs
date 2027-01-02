import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../assets/wb-content.js", import.meta.url), "utf8");
async function setup(delay = 0) {
  let now = 0, seq = 0, mutation, host, price = "1 024 ₽";
  const timers = new Map(), messages = [];
  const heading = { textContent: "Чайник", closest: () => null, contains: () => true,
    querySelectorAll: selector => selector.includes("FinalPrice") && price ?
      [{ textContent: price, closest: () => null, getClientRects: () => [{}] }] : [] };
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
      runtime: { onMessage: { addListener() {} }, sendMessage: async msg => { messages.push(msg);
        if (delay && msg.type === "GET_PRODUCT") await new Promise(resolve => window.setTimeout(resolve, delay)); } } },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  return { messages, location, button: () => host?.btn, setPrice(value) { price = value; mutation([]); },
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
