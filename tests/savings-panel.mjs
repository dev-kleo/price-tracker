import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXT, launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup } from "./toolbar-popup.mjs";

const { check, finish } = reporter("savings-panel");
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-savings-"));
const extDir = path.join(testDir, "extension");
const userDataDir = path.join(testDir, "profile");
const skip = new Set([".git", "tests", "docs", "node_modules", "results"]);
fs.cpSync(EXT, extDir, { recursive: true, filter: (src) => !skip.has(path.relative(EXT, src).split(path.sep)[0]) });
const options = { reuse: { extDir, userDataDir }, nativeViewport: true, visibleScrollbars: true, screenInfo: "{1280x900}" };
const key = "showSavingsPanel";
const label = "Show 30-day savings";
const saved = ".screen.root .card.saved", toggle = ".screen.settings .savings-setting input";
let env;

const app = () => `chrome-extension://${env.extId}/popup.html`;
const read = () => env.rpcPage.evaluate(async (key) => (await chrome.storage.sync.get(key))[key], key);
const set = (value) => env.rpcPage.evaluate(([key, value]) => chrome.storage.sync.set({ [key]: value }), [key, value]);
const setSize = (w, h) => env.rpcPage.evaluate(([w, h]) => chrome.storage.local.set({ popupSize: { w, h } }), [w, h]);
const insights = () => env.rpc("GET_INSIGHTS");
const ozon = SITES.ozon.productId;
const history = () => env.rpc("GET_HISTORY", { productId: ozon });
async function until(get, test, description, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(40);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${description}`);
}
const popupState = (popup, visible) => until(() => popup.evaluate(`!!document.querySelector("${saved}")`),
  (found) => found === visible, `toolbar savings ${visible ? "shown" : "hidden"}`);
const cardState = (tab, visible) => tab.locator(saved).waitFor({ state: visible ? "attached" : "detached" });
const amount = (tab, value) => until(() => tab.locator(`${saved} .saved-total`).textContent(),
  (text) => text.replace(/\D/g, "") === String(value), `savings amount ${value}`);
async function newList({ probe = false } = {}) {
  const tab = await env.ctx.newPage();
  if (probe) await tab.addInitScript(() => {
    window.testRequests = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (message, ...options) => {
      window.testRequests.push(message.type);
      return send(message, ...options);
    };
  });
  await tab.goto(app() + "?tab=1");
  await tab.locator(".row.product").first().waitFor();
  return tab;
}
async function openSettings(tab) {
  await tab.locator(".screen.root .topbar .round").first().click();
  await tab.locator(".menu-item").last().click();
  await tab.locator(toggle).waitFor();
}
const waitChecked = (tab, checked) => until(() => tab.locator(toggle).isChecked(), (actual) => actual === checked, "synchronized switch");
const settledSettings = (popup) => until(() => popup.box(".screen.settings"), (r) => r?.x === 0, "Settings slide completed");
const actualGeometry = (popup) => popup.evaluate(`(() => {
  const root = document.querySelector(".stage .screen:last-child");
  const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect();
  const first = rect(".row.product"), bottom = rect(".tabbar")?.top, scroll = root.querySelector(".scroll");
  return { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, first: first?.top,
    fits: scroll.scrollWidth <= scroll.clientWidth + 1,
    rows: [...document.querySelectorAll(".row.product")].filter((r) =>
      r.getBoundingClientRect().bottom <= bottom && r.getBoundingClientRect().top >= 0).length,
    hasCard: !!document.querySelector("${saved}"), theme: document.documentElement.dataset.theme };
})()`);
async function prepare() { env = await launch(options); }

try {
  await prepare();
  await env.setSync({ language: "en", theme: "light", globalPause: true, sharedHistory: false, notificationsEnabled: false, dropPercent: 7 });
  const now = Date.now(), age = now - 45 * 864e5;
  const products = Array.from({ length: 11 }, (_, i) => {
    const id = i === 0 ? ozon : String(7412000 + i);
    const url = i === 0 ? SITES.ozon.url : `https://www.ozon.ru/product/${id}/`;
    const currentPrice = 1000 - 20 * i;
    return { id, ozonProductId: id, title: `Savings product ${i + 1}`, url, canonicalUrl: url,
      folderId: i === 0 ? "fixture" : null, currentPrice, lowestPrice: currentPrice, highestPrice: i === 0 ? 1200 : currentPrice,
      targetPrice: i === 0 ? 850 : undefined, availability: "available", trackingStatus: "active", currency: "RUB",
      createdAt: age, updatedAt: now - i, lastCheckedAt: now, lastSuccessfulCheckAt: now };
  });
  const imported = await env.rpc("IMPORT_DATA", { data: {
    products, folders: [{ id: "fixture", name: "Savings fixtures", createdAt: age }],
    history: products.map((p, index) => ({ id: `old:${p.id}`, productId: p.id, price: index === 0 ? 1200 : p.currentPrice,
      timestamp: age, source: "page", priceKind: "unknown" })),
  } });
  if (imported.products !== products.length) throw Error(JSON.stringify(imported));

  const list = await newList({ probe: true });
  const settings = await newList();
  await openSettings(settings);
  const switchRole = settings.getByRole("switch", { name: label, exact: true });
  check("existing synced profiles without the new key keep the panel and have a checked English switch",
    await read() === undefined && await switchRole.isChecked() && (await amount(list, 200)).includes("200") &&
    await settings.locator(".savings-setting").evaluate((row) => row.closest(".group").previousElementSibling.textContent === "Appearance"));
  const before = await env.rpc("EXPORT_DATA");
  const baseline = await insights();
  const watched = await list.evaluate(() => {
    window.originalList = document.querySelector(".list-host");
    window.originalSearch = document.querySelector(".search-input");
    return { rpc: window.testRequests.length, url: location.href };
  });

  // Exercise an actual Chrome popup window, with the direct extension document using B04's tab layout.
  const controller = await env.ctx.newPage();
  const toolbarWindow = await env.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id);
  const standaloneUrl = app() + "?standalone-savings=1";
  const win = await env.sw.evaluate((url) => chrome.windows.create({ url, type: "popup", width: 540, height: 630 }), standaloneUrl);
  const standalone = await until(() => env.ctx.pages().find((tab) => tab.url() === standaloneUrl), Boolean, "standalone window");
  await cardState(standalone, true);
  check("a Chrome standalone extension window shows default savings using its own viewport",
    win.type === "popup" && await standalone.evaluate(() => document.body.classList.contains("tab") &&
      !document.querySelector(".resize-handle") && document.querySelector("#root").clientHeight === innerHeight));

  await setSize(420, 480);
  let popup = await actionPopup(env, controller, toolbarWindow);
  await popupState(popup, true);
  const original = await actualGeometry(popup);
  const requestsAt = env.requests.length;
  await popup.click(".screen.root .topbar .round");
  await popup.click(".menu-item:last-child");
  await settledSettings(popup);
  await popup.evaluate(`document.querySelector("${toggle}").scrollIntoView({ block: "center" })`);
  check("the actual toolbar Settings uses a native, checked switch for the preference",
    popup.views[0]?.contextType === "POPUP" &&
    await popup.evaluate(`document.querySelector("${toggle}").checked && document.querySelector("${toggle}").getAttribute("role") === "switch"`));
  await popup.click(toggle);
  await popupState(popup, false);
  await until(read, (v) => v === false, "saved off preference");
  await Promise.all([cardState(list, false), cardState(standalone, false), waitChecked(settings, false)]);
  check("turning off the real toolbar switch synchronizes the open tab, standalone window and Settings switch",
    await popup.evaluate(`!document.querySelector("${toggle}").checked`) && !await switchRole.isChecked());
  const liveView = await list.evaluate(() => ({ same: window.originalList === document.querySelector(".list-host") &&
    window.originalSearch === document.querySelector(".search-input"), url: location.href, rpc: window.testRequests.length }));
  check("hiding the panel removes only its DOM and sends no RPC or marketplace request",
    liveView.same && liveView.url === watched.url && liveView.rpc === watched.rpc && env.requests.length === requestsAt, liveView);

  const back = await popup.box(".screen.settings .back"), width = (await popup.box(".screen.settings")).width;
  const start = back.right + 32, y = back.y + back.height / 2;
  await popup.touch("touchStart", start, y);
  for (let i = 1; i <= 24; i++) await popup.touch("touchMove", start + (width - start - 8) * i / 24, y);
  await popup.touch("touchEnd");
  await until(() => popup.box(".screen.settings"), (r) => !r, "toolbar swipe-back");
  const reclaimed = await actualGeometry(popup);
  check("swipe-back shows reclaimed space at identical popup dimensions, with no overflow or placeholder",
    reclaimed.w === original.w && reclaimed.h === original.h && !reclaimed.hasCard && reclaimed.fits &&
    original.first - reclaimed.first > 120 && reclaimed.rows > original.rows, { original, reclaimed });
  const grip = await popup.box(".resize-height");
  const gx = grip.x + grip.width / 2, gy = grip.y + grip.height / 2;
  await popup.mouse("mousePressed", gx, gy, true);
  await popup.mouse("mouseMoved", gx, gy - 48, true);
  await popup.mouse("mouseReleased", gx, gy - 48, false);
  const resized = await until(() => actualGeometry(popup), (m) => m.h < reclaimed.h, "native resized popup");
  check("resizing preserves hidden panel and the visible product list", !resized.hasCard && resized.rows > 0 && resized.fits, resized);
  await popup.close();
  popup = await actionPopup(env, controller, toolbarWindow);
  await until(() => popup.box(".row.product"), Boolean, "reopened toolbar product list");
  await popupState(popup, false);
  check("closing and reopening the toolbar restores the hidden panel", !await popup.evaluate(`!!document.querySelector("${saved}")`));
  await popup.close();
  const reopened = await newList();
  await cardState(reopened, false);
  check("opening another full extension tab restores the hidden panel", !await reopened.locator(saved).count());
  await reopened.close();

  // A native keyboard activation in a separate tab restores cards in the same live list and window.
  await switchRole.focus();
  await settings.keyboard.press("Space");
  await until(read, (v) => v === true, "saved on preference");
  await Promise.all([cardState(list, true), cardState(standalone, true)]);
  check("keyboard activation restores the amount and original product placement without navigation",
    await switchRole.isChecked() && (await amount(list, 200)).includes("200") &&
    await list.evaluate(() => window.originalList === document.querySelector(".list-host")));
  const exported = await env.rpc("EXPORT_DATA");
  const payload = (data) => JSON.stringify([data.products, data.history, data.folders]);
  check("visibility toggles preserve products, history, target and worker savings calculation",
    payload(before) === payload(exported) && JSON.stringify((await insights()).summary) === JSON.stringify(baseline.summary) &&
    env.requests.length === requestsAt && await env.rpcPage.evaluate(async () => (await chrome.storage.sync.get("dropPercent")).dropPercent) === 7);

  await switchRole.focus();
  await settings.keyboard.press("Space");
  await until(read, (v) => v === false, "hidden ahead of check");
  await cardState(list, false);
  env.serving.ozon = "b03-900";
  const fresh = await env.rpc("REFRESH_PRODUCT", { id: ozon });
  const savedHistory = await history();
  check("a real marketplace check updates verified price history while the card stays hidden",
    fresh.currentPrice === 900 && fresh.folderId === "fixture" && fresh.targetPrice === 850 &&
    savedHistory.map((h) => h.price).join() === "1200,900" &&
    (await insights()).summary.drop30Total === 300 && !await list.locator(saved).count());
  await switchRole.focus();
  await settings.keyboard.press("Space");
  await amount(list, 300);
  await amount(standalone, 300);
  check("restoring savings reads the latest calculation without refreshing marketplace products",
    env.requests.slice(requestsAt).length === 1 && await list.evaluate(() => window.originalList === document.querySelector(".list-host")));

  await switchRole.focus();
  await settings.keyboard.press("Space");
  await until(read, (v) => v === false, "hidden for theme and language");
  await settings.locator(".settings [data-id=dark]").click();
  await settings.locator(".settings [data-id=ru]").click();
  const ru = settings.getByRole("switch", { name: "Показывать экономию за 30 дней" });
  await ru.waitFor();
  check("switch is localized and retains the hidden preference across in-app theme and language changes",
    !await ru.isChecked() && await settings.locator("html").getAttribute("data-theme") === "dark" && await read() === false);
  await settings.locator(".settings [data-id=en]").click();
  await set("false");
  await Promise.all([cardState(list, true), waitChecked(settings, true)]);
  check("malformed string preferences fall back to shown and are not rewritten on read", await read() === "false");
  await set(false);
  await cardState(list, false);
  await env.rpcPage.evaluate((key) => chrome.storage.sync.remove(key), key);
  await Promise.all([cardState(list, true), waitChecked(settings, true)]);
  check("a removed preference immediately falls back to shown on open views", await read() === undefined);

  await set(false);
  check("product backups exclude appearance settings and older imports leave this preference alone",
    !("settings" in exported) && !(key in exported) &&
    !(await env.rpc("IMPORT_DATA", { data: { app: exported.app, version: 2, products: [], history: [] } })).error &&
    await read() === false);

  await controller.goto("chrome://settings/appearance");
  const zoom = controller.locator("select").filter({ has: controller.getByRole("option", { name: "125%", exact: true }) });
  for (const [percent, w, h] of [[80, 340, 400], [100, 800, 600], [125, 340, 400]]) {
    await setSize(w, h);
    await zoom.selectOption({ label: `${percent}%` });
    popup = await actionPopup(env, controller, toolbarWindow);
    const geometry = await until(() => actualGeometry(popup), (m) => m.w === w && m.h === h && !!m.first &&
      Math.abs(m.dpr - percent / 100) < 0.02, "actual toolbar geometry and zoom");
    await set(true);
    await popupState(popup, true);
    const withCard = await actualGeometry(popup);
    await set(false);
    await popupState(popup, false);
    check(`real toolbar at ${percent}% and ${w}×${h} supports both panel states in dark mode`,
      !geometry.hasCard && geometry.fits && geometry.theme === "dark" && withCard.w === w && withCard.h === h &&
      withCard.fits && withCard.first > geometry.first, { geometry, withCard });
    await popup.close();
  }

  await env.close({ keep: true });
  env = null;
  await prepare();
  const restarted = await newList();
  check("full browser restart restores the hidden preference", await read() === false && !await restarted.locator(saved).count());

  const manage = await env.ctx.newPage();
  await manage.goto("chrome://extensions/");
  const devMode = manage.getByRole("switch", { name: "Developer mode" });
  if (await devMode.getAttribute("aria-checked") === "false") await devMode.click();
  const oldWorker = env.sw;
  await env.rpcPage.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
  const nextWorker = (previous) => until(() => env.ctx.serviceWorkers().find((w) => w !== previous && w.url() === previous.url()),
    Boolean, "reloaded worker");
  const reloadedWorker = await nextWorker(oldWorker);
  const reloaded = await newList();
  check("extension reload restores the preference and the tracked list",
    !await reloaded.locator(saved).count() && await reloaded.locator(".row.product").count() === products.length);

  const manifestPath = path.join(extDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const upgradedVersion = manifest.version + ".1";
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: upgradedVersion }));
  await reloaded.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
  const updatedWorker = await nextWorker(reloadedWorker);
  await until(() => updatedWorker.evaluate(async () => (await chrome.storage.local.get("previousVersion")).previousVersion),
    (version) => version === manifest.version, "Chrome update event");
  const upgraded = await newList();
  const upgradedData = await upgraded.evaluate(async ([pref, id]) => {
    const [settings, history, insights] = await Promise.all([
      chrome.storage.sync.get(pref), chrome.runtime.sendMessage({ type: "GET_HISTORY", productId: id }),
      chrome.runtime.sendMessage({ type: "GET_INSIGHTS" }),
    ]);
    return { version: chrome.runtime.getManifest().version, visible: settings[pref],
      prices: history.map((point) => point.price), savings: insights.summary.drop30Total };
  }, [key, ozon]);
  check("a version update of the same unpacked extension retains the preference and verified history",
    upgradedData.version === upgradedVersion && upgradedData.visible === false && !await upgraded.locator(saved).count() &&
    upgradedData.prices.join() === "1200,900" && upgradedData.savings === 300, upgradedData);
} catch (error) {
  check("all savings preference scenarios completed", false, error.stack);
} finally {
  if (env) await env.close();
  fs.rmSync(testDir, { recursive: true, force: true });
  if (finish()) process.exitCode = 1;
}
