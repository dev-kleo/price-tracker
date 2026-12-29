// Exercise the actual MV3 toolbar popup through Chrome's popup DevTools target.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXT, launch, reporter, SITES } from "./lib.mjs";
import { actionPopup, until } from "./toolbar-popup.mjs";

const { check, finish } = reporter("popup-resize");
const evidence = process.env.B05_EVIDENCE;
if (evidence) fs.mkdirSync(evidence, { recursive: true });

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-resize-"));
const extDir = path.join(testDir, "extension");
const userDataDir = path.join(testDir, "profile");
const skip = new Set([".git", "tests", "docs", "node_modules"]);
fs.cpSync(EXT, extDir, { recursive: true, filter: (src) => !skip.has(path.relative(EXT, src).split(path.sep)[0]) });

const widthHandle = ".resize-width", heightHandle = ".resize-height";
const windowOptions = { visibleScrollbars: true, nativeViewport: true, reuse: { extDir, userDataDir } };
const bigScreen = "{1280x900}";
const urlFor = (id) => `chrome-extension://${id}/popup.html`;
let env, tab, popup;
const local = () => env.rpcPage.evaluate(async () => (await chrome.storage.local.get("popupSize")).popupSize);
const open = async () => {
  popup = await actionPopup(env, tab);
  await until(() => popup.box(heightHandle), Boolean, "resize handles");
  return popup;
};
const dimensions = () => popup.evaluate(`(() => {
  const size = getComputedStyle(document.documentElement);
  const root = document.querySelector("#root");
  const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect();
  const nav = rect(".stage .screen:last-child.root") ? rect(".tabbar") : rect(".stage .screen:last-child .navbar");
  const app = rect(".app");
  const handles = [...document.querySelectorAll(".resize-handle")];
  const view = [innerWidth, innerHeight];
  const overflowing = [...document.querySelectorAll(".stage .screen:last-child :is(.scroll, .content)")]
    .filter((el) => el.scrollWidth > el.clientWidth + 1)
    .map((el) => [el.className, el.scrollWidth, el.clientWidth]);
  return { requested: [parseFloat(size.getPropertyValue("--w")), parseFloat(size.getPropertyValue("--h"))],
    actual: [root.clientWidth, root.clientHeight], view, screen: [screen.availWidth, screen.availHeight],
    dpr: devicePixelRatio, theme: document.documentElement.dataset.theme,
    navVisible: !nav || nav.width === 0 || (nav.bottom <= app.bottom && nav.right <= app.right),
    handlesClear: handles.every((handle) => {
      const r = handle.getBoundingClientRect();
      return r.right <= view[0] && r.bottom <= view[1] && (r.left >= app.right || r.top >= app.bottom);
    }),
    singleScroll: document.documentElement.clientWidth === innerWidth && document.documentElement.clientHeight === innerHeight && !overflowing.length,
    overflowing,
    aria: [Number(document.querySelector(".resize-width").getAttribute("aria-valuenow")),
      Number(document.querySelector(".resize-height").getAttribute("aria-valuenow"))] };
})()`);
const equals = (tuple, w, h) => tuple[0] === w && tuple[1] === h;
const layout = (d) => d.navVisible && d.handlesClear && d.singleScroll && equals(d.aria, ...d.actual);
const size = (w, h) => until(dimensions, (d) => equals(d.requested, w, h) && equals(d.aria, ...d.actual), `request for ${w} × ${h}`);
const saved = (w, h) => until(local, (s) => s?.w === w && s?.h === h, `saved ${w} × ${h}`);
const photo = async (name) => {
  if (!evidence) return;
  const { data } = await popup.send("Page.captureScreenshot");
  fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(data, "base64"));
};
const drag = async (selector, dx, dy, steps = 1) => {
  const { x, y, width, height } = await popup.box(selector);
  const from = [Math.round(x + width / 2), Math.round(y + height / 2)];
  const to = [from[0] + dx, from[1] + dy];
  await popup.mouse("mouseMoved", ...from, false);
  await popup.mouse("mousePressed", ...from, true);
  for (let n = 1; n <= steps; n++) {
    const point = [from[0] + Math.round(dx * n / steps), from[1] + Math.round(dy * n / steps)];
    await popup.mouse("mouseMoved", ...point, true);
    if (steps > 1) await until(dimensions, (d) => d.actual[1] > point[1], "Chrome to render the dragged edge");
  }
  const during = await dimensions();
  await popup.mouse("mouseReleased", ...to, false);
  return during;
};
const key = async (selector, key, keyCode) => {
  await popup.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  for (const type of ["keyDown", "keyUp"]) {
    await popup.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: keyCode });
  }
};
const prepare = async (screenInfo = bigScreen) => {
  env = await launch({ ...windowOptions, screenInfo });
  tab = await env.ctx.newPage();
};
const settings = async () => {
  await popup.click(".topbar .round");
  await popup.click(".menu-item:last-child");
  await until(() => popup.box(".settings"), (b) => b?.x === 0, "settings transition");
};
const scrollIntoView = (selector) => popup.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`);

try {
  await prepare();
  await env.setSync({ language: "en", theme: "light", sharedHistory: false, globalPause: true });
  const now = Date.now();
  const products = Array.from({ length: 60 }, (_, i) => {
    const id = i === 0 ? SITES.ozon.productId : String(7300000 + i);
    return { id, ozonProductId: id, store: "ozon", title: `Resize fixture ${i + 1}`,
      url: `https://www.ozon.ru/product/${id}/`, canonicalUrl: `https://www.ozon.ru/product/${id}/`,
      currentPrice: 1499, lowestPrice: 1350,
      highestPrice: 1700, historyPriceKind: "unknown", trackingStatus: "active", availability: "available",
      currency: "RUB", createdAt: now - 864e5 * (i + 1), lastCheckedAt: now, lastSuccessfulCheckAt: now };
  });
  const history = [1700, 1350, 1499].map((price, i) => ({
    id: `resize-point-${i}`, productId: SITES.ozon.productId, price, timestamp: now - (3 - i) * 864e5, priceKind: "unknown",
  }));
  const imported = await env.rpc("IMPORT_DATA", { data: { products, history } });
  if (imported.products !== products.length) throw new Error(`Fixture import failed: ${JSON.stringify(imported)}`);
  await open();
  await until(() => popup.box(".row.product"), Boolean, "products");
  let d = await size(420, 600);
  check("actual toolbar popup renders its default on a large screen", popup.views[0]?.contextType === "POPUP" &&
    equals(d.actual, 420, 600) && layout(d), d);
  await photo("after-large-default");

  let during = await drag(heightHandle, 0, -72);
  d = await size(420, 528);
  check("height drag changes its request before release and leaves width fixed", equals(during.requested, 420, 528) &&
    equals(d.actual, 420, 528) && !!await saved(420, 528), { during, d });
  during = await drag(widthHandle, -54, 0);
  d = await size(366, 528);
  check("width drag leaves height fixed", equals(during.requested, 366, 528) &&
    equals(d.actual, 366, 528) && !!await saved(366, 528), { during, d });

  await key(widthHandle, "ArrowRight", 39);
  await key(heightHandle, "ArrowDown", 40);
  d = await size(376, 538);
  check("the labelled keyboard controls grow width and height independently", equals(d.actual, 376, 538) &&
    await popup.evaluate(`document.querySelector("${widthHandle}").ariaLabel === "Resize popup width" &&
      document.querySelector("${heightHandle}").ariaLabel === "Resize popup height"`), d);
  await drag(".grip.right", -21, -32);
  d = await size(355, 506);
  check("existing corner can resize both dimensions diagonally", equals(d.actual, 355, 506) && layout(d), d);
  await drag(heightHandle, 0, 38, 13);
  d = await size(355, 544);
  check("the height grip can also grow the actual toolbar popup", equals(d.actual, 355, 544), d);

  await key(widthHandle, "End", 35);
  await key(heightHandle, "End", 35);
  d = await size(800, 600);
  console.log("Large screen at max", JSON.stringify(d));
  check("largest requested dimensions render at Chrome's 800 × 600 cap on a larger screen",
    equals(d.actual, 800, 600) && layout(d), d);
  await key(widthHandle, "ArrowRight", 39);
  await key(heightHandle, "ArrowDown", 40);
  check("input clamps above the maximum", equals((await dimensions()).requested, 800, 600));
  await key(widthHandle, "Home", 36);
  await key(heightHandle, "Home", 36);
  await key(widthHandle, "ArrowLeft", 37);
  await key(heightHandle, "ArrowUp", 38);
  d = await size(340, 400);
  check("input clamps below the minimum with navigation visible", equals(d.actual, 340, 400) && layout(d), d);
  await saved(340, 400);

  const firstProduct = `.row.product[data-id="${SITES.ozon.productId}"]`;
  const list = await popup.evaluate(`(() => {
    const scroll = document.querySelector(".screen.root .scroll");
    return { count: document.querySelectorAll(".row.product").length, height: scroll.clientHeight, content: scroll.scrollHeight };
  })()`);
  await popup.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 150, y: 240, deltaX: 0, deltaY: 10000 });
  const last = await until(() => popup.box(`.row.product[data-id="${products.at(-1).id}"]`),
    (b) => b?.bottom < d.actual[1] - 30, "last product in the scrollable list");
  check("60 products fit at minimum width and scroll through the last card", list.count === products.length &&
    list.content > list.height && last.top >= 0 && last.right <= d.actual[0], { list, last });
  await scrollIntoView(firstProduct);
  await popup.click(firstProduct);
  await until(() => popup.box(".detail .chart-host svg"), (b) => b?.width > 0, "price history chart");
  const chart = () => popup.evaluate(`(() => {
    const host = document.querySelector(".detail .chart-host"), svg = host.querySelector("svg");
    return { host: host.clientWidth, width: svg.viewBox.baseVal.width, height: svg.viewBox.baseVal.height };
  })()`);
  const narrow = await chart();
  await key(widthHandle, "ArrowRight", 39);
  const wide = await until(chart, (c) => c.width > narrow.width && c.width === c.host, "chart redraw");
  check("detail chart redraws to the new width while keeping its height", narrow.width === narrow.host &&
    wide.height === narrow.height, { narrow, wide });
  await photo("after-product-chart");
  // The chart can resize while the detail screen is still sliding in. A CDP
  // click uses fixed coordinates, so wait until Back stops moving first.
  await until(() => popup.evaluate(`document.querySelector(".detail")?.style.transform`),
    (transform) => transform === "", "detail entrance to finish");
  const rootTransform = await popup.evaluate(`getComputedStyle(document.querySelector(".screen.root")).transform`);
  await popup.click(".detail .back");
  await until(() => popup.evaluate(`getComputedStyle(document.querySelector(".screen.root")).transform`),
    (transform) => transform !== rootTransform, "back transition to start");
  await until(() => popup.box(".detail"), (b) => !b, "closed detail", 15000);

  await popup.click(".tabbar .tab:last-child");
  const alertToggle = ".screen.root [role=switch]";
  await until(() => popup.box(alertToggle), Boolean, "notification controls");
  await scrollIntoView(alertToggle);
  const alertRect = await popup.box(alertToggle);
  const checked = await popup.evaluate(`document.querySelector('${alertToggle}').checked`);
  await popup.click(alertToggle);
  check("notification controls are visible and interactive after resizing", alertRect.top >= 0 &&
    alertRect.bottom <= d.actual[1] && await popup.evaluate(`document.querySelector('${alertToggle}').checked`) !== checked, alertRect);
  await popup.click(".tabbar .tab:first-child");
  await settings();

  for (const theme of ["dark", "light"]) {
    const button = `.settings [data-id=${theme}]`;
    await scrollIntoView(button);
    await popup.click(button);
    d = await until(dimensions, (m) => m.theme === theme, `${theme} theme`);
    check(`${theme} theme preserves the visible and saved size`, equals(d.actual, 350, 400) &&
      layout(d) && !!await saved(350, 400), d);
    await photo(`after-${theme}-settings`);
  }
  await scrollIntoView(".settings [data-id=ru]");
  await popup.click(".settings [data-id=ru]");
  check("handles relabel immediately in Russian", await popup.evaluate(`document.querySelector("${heightHandle}").ariaLabel === "Изменить высоту окна"`));

  await key(heightHandle, "ArrowDown", 40);
  await saved(350, 410);
  const handle = await popup.box(".grip.left");
  const x = handle.x + handle.width / 2, y = handle.y + 2;
  await popup.touch("touchStart", x, y);
  await popup.touch("touchMove", x + 3, y - 18);
  const preview = await size(347, 400);
  check("a resize grip moves the popup while Settings stays stationary and has no press-scale", preview.actual[1] === 400 &&
    await popup.evaluate(`document.querySelector(".settings").getBoundingClientRect().x === 0 &&
      getComputedStyle(document.querySelector(".grip.left")).transform === "none" && !document.querySelector(".pressed")`), preview);
  await popup.touch("touchCancel");
  d = await size(350, 410);
  check("pointer cancellation restores the prior size and keeps the stored preference", equals(d.actual, 350, 410) &&
    (await local()).h === 410, d);

  await popup.close();
  await open();
  d = await size(350, 410);
  check("popup reopens at the saved size", equals(d.actual, 350, 410), d);
  await popup.close();
  await env.rpcPage.evaluate(() => chrome.storage.local.set({ popupSize: { w: 487 } }));
  await open();
  d = await size(487, 600);
  check("legacy width-only prefs preserve width and use the default height", equals(d.actual, 487, 600), d);
  await popup.close();
  await env.rpcPage.evaluate(() => chrome.storage.local.set({ popupSize: { w: "wide", h: 465.4 } }));
  await open();
  d = await size(420, 465);
  check("a malformed width falls back without discarding the valid height", equals(d.actual, 420, 465), d);
  await popup.close();
  await env.rpcPage.evaluate(() => chrome.storage.local.set({ popupSize: { w: 9000, h: -1 } }));
  await open();
  d = await size(800, 600);
  check("oversized positive prefs are capped and invalid heights default", equals(d.actual, 800, 600), d);
  const resetHandle = await popup.box(heightHandle);
  const resetPoint = [resetHandle.x + resetHandle.width / 2, resetHandle.y + resetHandle.height / 2];
  for (const count of [1, 2]) {
    await popup.mouse("mousePressed", ...resetPoint, true, count);
    await popup.mouse("mouseReleased", ...resetPoint, false, count);
  }
  d = await size(420, 600);
  check("double-click restores both defaults and persists them", equals(d.actual, 420, 600) && !!await saved(420, 600), d);
  await popup.close();
  await env.rpcPage.evaluate(() => chrome.storage.local.set({ popupSize: { w: 480, h: 545 } }));

  const full = urlFor(env.extId);
  await tab.goto(full);
  await tab.setViewportSize({ width: 900, height: 700 });
  await tab.locator(".app").waitFor();
  const tabLayout = () => ({ tab: document.body.classList.contains("tab"), handles: document.querySelectorAll(".resize-handle").length,
    height: document.querySelector("#root").clientHeight, viewport: innerHeight, w: document.documentElement.style.getPropertyValue("--w") });
  let m = await tab.evaluate(tabLayout);
  check("full tab layout follows the viewport and has no resize handles", m.tab && !m.handles && !m.w && m.height === 700, m);
  const standaloneUrl = full + "?resize-standalone";
  const standalone = await env.sw.evaluate((url) => chrome.windows.create({ url, type: "popup", width: 550, height: 640 }), standaloneUrl);
  const windowPage = await until(() => env.ctx.pages().find((page) => page.url() === standaloneUrl), Boolean, "standalone extension window");
  await windowPage.locator(".app").waitFor();
  m = await windowPage.evaluate(tabLayout);
  const bounds = await env.sw.evaluate((id) => chrome.windows.update(id, { width: 510, height: 510 }), standalone.id);
  const resized = await until(() => windowPage.evaluate(tabLayout), (info) => info.height !== m.height, "native standalone resize");
  check("standalone window keeps its viewport sizing independent of the toolbar preference", standalone.type === "popup" &&
    bounds.height === 510 && m.tab && !m.handles && !m.w && m.height === m.viewport &&
    resized.height === resized.viewport, { m, bounds: [bounds.width, bounds.height], resized });
  await env.sw.evaluate((id) => chrome.windows.remove(id), standalone.id);

  const manage = await env.ctx.newPage();
  await manage.goto("chrome://extensions/");
  const devMode = manage.getByRole("switch", { name: "Developer mode" });
  if (await devMode.getAttribute("aria-checked") !== "true") await devMode.click();
  const oldWorker = env.sw;
  await env.rpcPage.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
  env.sw = await until(() => env.ctx.serviceWorkers().find((w) => w !== oldWorker && w.url() === oldWorker.url()),
    Boolean, "reloaded extension worker");
  env.rpcPage = await env.ctx.newPage();
  await env.rpcPage.goto(`chrome-extension://${env.extId}/offscreen.html`);
  tab = await env.ctx.newPage();
  await open();
  d = await size(480, 545);
  check("extension reload restores the saved dimensions and products", equals(d.actual, 480, 545) &&
    !!await until(() => popup.box(".row.product"), Boolean, "products after reload"), d);

  await env.close({ keep: true });
  env = null;
  await prepare();
  await open();
  d = await size(480, 545);
  check("browser restart restores the saved dimensions", equals(d.actual, 480, 545), d);

  await env.close({ keep: true });
  env = null;
  const manifestPath = path.join(extDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const oldVersion = manifest.version;
  manifest.version += ".1";
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  await prepare();
  const version = await env.sw.evaluate(() => chrome.runtime.getManifest().version);
  await open();
  d = await size(480, 545);
  check("a version update of the same unpacked extension retains popup preferences", version === oldVersion + ".1" &&
    equals(d.actual, 480, 545), { version, d });
  await popup.close();

  await tab.goto("chrome://settings/appearance");
  const zoom = tab.locator("select").filter({ has: tab.getByRole("option", { name: "125%", exact: true }) });
  for (const [percent, factor, width, height] of [[80, 0.8, 800, 600], [125, 1.25, 640, 480], [100, 1, 800, 600]]) {
    await zoom.selectOption({ label: `${percent}%` });
    await env.rpcPage.evaluate(() => chrome.storage.local.set({ popupSize: { w: 800, h: 600 } }));
    await open();
    d = await size(800, 600);
    console.log(`Chrome default zoom ${percent}%`, JSON.stringify(d));
    check(`actual popup at Chrome's ${percent}% default zoom keeps navigation and handles visible`,
      Math.abs(d.dpr - factor) < 0.02 && equals(d.actual, width, height) && layout(d), d);
    await popup.close();
  }

  await env.close({ keep: true });
  env = null;
  await prepare("{800x600}");
  const cdp = await env.ctx.newCDPSession(tab);
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { width: 650, height: 525 } });
  await env.rpcPage.evaluate(() => chrome.storage.local.set({ popupSize: { w: 420, h: 600 } }));
  await open();
  d = await until(dimensions, (info) => info.actual[1] < 600 && layout(info), "screen-clamped popup");
  console.log("Small window at default", JSON.stringify(d));
  check("Chrome can grant less height than requested while navigation and handles remain visible",
    equals(d.requested, 420, 600) && d.actual[1] < d.requested[1] && layout(d), d);
  await photo("after-small-window");
  await drag(heightHandle, 0, -60);
  const shrunk = await size(420, d.actual[1] - 60);
  check("height drag starts from the rendered edge when Chrome has clipped the request",
    equals(shrunk.actual, 420, d.actual[1] - 60) && layout(shrunk), { d, shrunk });
  await photo("after-vertical-drag");
} finally {
  try { await env?.close(); } finally { fs.rmSync(testDir, { recursive: true, force: true }); }
  if (finish()) process.exitCode = 1;
}
