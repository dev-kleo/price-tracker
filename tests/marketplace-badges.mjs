import fs from "node:fs";
import path from "node:path";
import { EXT, launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup } from "./toolbar-popup.mjs";

const { check, finish } = reporter("marketplace-badges");
const ids = Object.fromEntries(Object.entries(SITES).map(([store, site]) => [store, site.productId]));
const labels = { ozon: "OZ", wb: "WB", ym: "YM", ae: "AE" };
const folders = Array.from({ length: 6 }, (_, index) => ({
  id: `level-${index + 1}`, name: `Level ${index + 1}`, parentId: index ? `level-${index}` : null, createdAt: index + 1,
}));
const now = Date.now();
const evidence = process.env.F03_EVIDENCE;
const item = (id) => `.row.product[data-id="${id}"]`;
const badge = (id) => `${item(id)} .marketplace-badge`;
const appUrl = () => `chrome-extension://${env.extId}/popup.html`;
let env;

function product(store, number, overrides = {}) {
  const { url, productId } = SITES[store];
  return { id: productId, ozonProductId: productId, title: `Example ${store} product`, url, canonicalUrl: url,
    trackingStatus: "active", availability: "available", currentPrice: 1000, lowestPrice: 1000, highestPrice: 1000,
    currency: "RUB", historyPriceKind: "unknown", createdAt: now - number, updatedAt: now - number, lastCheckedAt: now,
    lastSuccessfulCheckAt: now, ...overrides };
}
function history(p) {
  return { id: `point-${p.id}`, productId: p.id, price: p.currentPrice, timestamp: now - 864e5, priceKind: "unknown" };
}
const mixed = [
  product("ozon", 1, { folderId: "level-1", imageUrl: "https://www.ozon.ru/test-thumbnail.png", targetPrice: 850 }),
  product("wb", 2, { store: "wb", folderId: "level-2", trackingStatus: "error", lastErrorCode: "rendering_required", targetPrice: 850 }),
  product("ym", 3, { store: "ym", folderId: "level-5", status: "unavailable", availability: "unavailable", targetPrice: 850 }),
  product("ae", 4, { store: "ae", folderId: "level-6", imageUrl: "https://aliexpress.ru/broken-thumbnail.png", targetPrice: 850 }),
];
const legacyOzon = "7500001", legacyWb = "wb:1515895532", urlOnly = "legacy-url-only", unknown = "7500002", conflict = "wb:1515895533";
const legacy = [
  product("ozon", 5, { id: legacyOzon, ozonProductId: legacyOzon, folderId: "level-3", url: undefined, canonicalUrl: undefined }),
  product("wb", 6, { id: legacyWb, ozonProductId: legacyWb, url: undefined, canonicalUrl: undefined }),
  product("ym", 7, { id: urlOnly, ozonProductId: urlOnly, folderId: "level-4", canonicalUrl: undefined, url: SITES.ym.url }),
  product("ozon", 8, { id: unknown, ozonProductId: unknown, title: "Ozon kettle on an unknown site",
    canonicalUrl: "https://www.ozon.ru.example.test/product/7500002/", url: "https://ozon.ru@example.test/product/7500002/",
    imageUrl: "https://www.ozon.ru/test-thumbnail.png" }),
  product("wb", 9, { id: conflict, ozonProductId: conflict, store: "wb", canonicalUrl: SITES.ozon.url }),
];
const expectedLevels = [
  [ids.ozon, "OZ"], [ids.wb, "WB"], [legacyOzon, "OZ"], [urlOnly, "YM"], [ids.ym, "YM"], [ids.ae, "AE"],
];

async function until(get, test, label, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(40);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
}
async function seedOldRecords(products) {
  await env.rpcPage.evaluate(async (products) => {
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
        for (const product of products) tx.objectStore("products").add(product);
      });
    } finally { db.close(); }
  }, products);
}
async function shot(popup, name) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  const image = await popup.send("Page.captureScreenshot");
  fs.writeFileSync(path.join(evidence, name + ".png"), Buffer.from(image.data, "base64"));
}
function ratio(bg, fg) {
  const lum = (value) => value.match(/[\d.]+/g).slice(0, 3).map((part) => +part / 255)
    .map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const a = lum(bg), b = lum(fg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const measure = `(() => [...document.querySelectorAll(".screen.root .product-thumb")].slice(0, 4)
  .map((thumb) => {
    const badge = thumb.querySelector(".marketplace-badge"), rect = thumb.getBoundingClientRect();
    const box = badge.getBoundingClientRect(), style = getComputedStyle(badge);
    const artwork = thumb.querySelector(".thumb-letter, .icon");
    return { label: badge.textContent, w: rect.width, h: rect.height, font: parseFloat(style.fontSize),
      bg: style.backgroundColor, fg: style.color, pointers: style.pointerEvents,
      corner: Math.abs(rect.right - box.right - 4) < 0.1 && Math.abs(box.top - rect.top - 4) < 0.1 &&
        box.width < rect.width * 0.6 && box.height < rect.height / 2,
      clear: !artwork || artwork.getBoundingClientRect().top >= box.bottom };
  }))()`;
const validGeometry = (items) => items.map((item) => item.label).join() === "OZ,WB,YM,AE" &&
  items.every((r) => Math.abs(r.w - 48) < 0.1 && Math.abs(r.h - 48) < 0.1 && r.font >= 11 &&
    r.corner && r.clear && r.pointers === "none" && ratio(r.bg, r.fg) >= 4.5);
const viewTab = async (target) => {
  const page = await env.ctx.newPage();
  await page.goto(target);
  return page;
};

try {
  env = await launch({ screenInfo: "{1280x900}", visibleScrollbars: true });
  env.imageFixtures.set("/test-thumbnail.png", fs.readFileSync(path.join(EXT, "icon48.png")));
  await env.setSync({ language: "en", theme: "light", globalPause: true, sharedHistory: false });
  await env.sw.evaluate(() => chrome.alarms.clear("ozon-price-check"));
  const result = await env.rpc("IMPORT_DATA", { data: { products: mixed, folders, history: mixed.map(history) } });
  if (result.products !== mixed.length) throw Error(JSON.stringify(result));
  await seedOldRecords(legacy);
  const initial = await env.rpc("EXPORT_DATA");
  const tab = await viewTab(appUrl() + "?tab=1");
  await tab.locator(badge(ids.ae)).waitFor();
  for (const [store, label] of Object.entries(labels)) {
    check(`${store} renders ${label} for an imported product`, await tab.locator(badge(ids[store])).textContent() === label);
  }
  check("legacy Ozon and Wildberries records with no store field or URLs use their stored IDs",
    await tab.locator(badge(legacyOzon)).textContent() === "OZ" && await tab.locator(badge(legacyWb)).textContent() === "WB");
  check("a record with no store or recognized ID uses the trusted product URL", await tab.locator(badge(urlOnly)).textContent() === "YM");
  check("spoofed URL hosts, the title, a marketplace image URL and conflicting metadata cannot create a badge",
    !await tab.locator(badge(unknown)).count() && !await tab.locator(badge(conflict)).count() &&
    (await tab.locator(item(unknown)).innerText()).includes("Unknown marketplace"));
  await until(() => tab.locator(`${item(ids.ozon)} img`).evaluate((img) => img.naturalWidth), (v) => v > 0, "test thumbnail");
  const brokenFallback = tab.locator(`${item(ids.ae)} .thumb-letter`);
  await brokenFallback.waitFor();
  const imageGeometry = await tab.evaluate(measure);
  check("working, absent and broken thumbnails all keep their dimensions and badges",
    (await tab.locator(`${item(ids.ozon)} img`).evaluate((img) => getComputedStyle(img).objectFit)) === "cover" &&
    await tab.locator(`${item(ids.ym)} .thumb-letter`).isVisible() && await brokenFallback.isVisible() &&
    env.imageRequests.some((request) => request.url === "/broken-thumbnail.png") &&
    validGeometry(imageGeometry), { imageGeometry, requests: env.imageRequests });
  const ozAccessible = await tab.locator(item(ids.ozon)).ariaSnapshot();
  const wbAccessible = await tab.locator(item(ids.wb)).ariaSnapshot();
  const ymAccessible = await tab.locator(item(ids.ym)).ariaSnapshot();
  check("full marketplace names are accessible without repeating the regular caption",
    (ozAccessible.match(/Ozon/g) ?? []).length === 1 && wbAccessible.includes("Wildberries") &&
    ymAccessible.includes("Yandex Market") && !ozAccessible.includes("OZ"),
    { ozAccessible, wbAccessible, ymAccessible });

  await tab.locator(".search-input").fill("Example ozon");
  await until(() => tab.locator(".row.product").count(), (n) => n === 2, "filtered products");
  check("search results still render marketplace badges", await tab.locator(badge(ids.ozon)).isVisible());
  await tab.locator(".search-input").press("ControlOrMeta+a");
  await tab.locator(".search-input").press("Backspace");
  await until(() => tab.locator(".row.product").count(), (n) => n === mixed.length + legacy.length, "cleared search");
  for (const [segment, id, label] of [["errors", ids.wb, "WB"], ["gone", ids.ym, "YM"]]) {
    await tab.locator(`.seg-item[data-id="${segment}"]`).click();
    check(`${segment} keeps the marketplace badge and its status treatment`, await tab.locator(badge(id)).textContent() === label &&
      await tab.locator(`${item(id)}${segment === "errors" ? ".err" : ".gone"}`).isVisible() &&
      (await tab.locator(badge(id)).evaluate((b) => getComputedStyle(b.closest(".thumb")).opacity)) === "1");
  }

  await tab.getByRole("tab", { name: "Alerts", exact: true }).click();
  check("Alerts target rows show all four badges and expose accessible full names",
    (await tab.locator(".row.product .marketplace-badge").allTextContents()).sort().join() === "AE,OZ,WB,YM" &&
    (await tab.locator(".row.product", { hasText: "Example ae product" }).ariaSnapshot()).includes("AliExpress"));
  const target = tab.getByRole("button", { name: /AliExpress.*Example ae product|Example ae product.*AliExpress/ });
  await target.focus();
  await tab.keyboard.press("Enter");
  await tab.locator(".screen.detail").waitFor();
  check("keyboard activation opens the target detail, where the full marketplace name is already present",
    await tab.locator(".detail .title2").textContent() === "Example ae product" &&
    await tab.getByRole("link", { name: "Open on AliExpress" }).getAttribute("href") === SITES.ae.url &&
    !await tab.locator(".detail .marketplace-badge").count());
  env.serving.ae = "failed";
  const siteTab = env.ctx.waitForEvent("page");
  await tab.getByRole("link", { name: "Open on AliExpress" }).click();
  const marketplacePage = await siteTab;
  await marketplacePage.waitForURL(SITES.ae.url);
  check("the detail link still opens the original marketplace SKU", marketplacePage.url() === SITES.ae.url);
  await marketplacePage.close();
  await tab.locator(".screen.detail .back").click();
  await tab.locator(".screen.detail").waitFor({ state: "detached" });

  await tab.getByRole("tab", { name: "Folders", exact: true }).click();
  await tab.locator('[data-folder-node="level-1"] > .folder-row').click();
  for (const [index, [id, label]] of expectedLevels.entries()) {
    const view = tab.locator(".screen.folder").last();
    check(`folder level ${index + 1} keeps its direct product badge`, await view.locator(badge(id)).textContent() === label &&
      await view.locator(".row.product .marketplace-badge").count() === 1);
    if (index < expectedLevels.length - 1) {
      await view.getByRole("button", { name: new RegExp(`^Level ${index + 2} `) }).click();
    }
  }
  await tab.locator(".screen.folder").last().getByRole("button", { name: "Folders", exact: true }).click();
  await tab.getByRole("tab", { name: "Products", exact: true }).click();
  await tab.locator('.seg-item[data-id="all"]').click();
  await tab.locator(".lang-btn").click();
  await tab.locator('html[lang="ru"] .marketplace-badge').first().waitFor();
  check("Russian tooltips use the localized full name, with the same abbreviation",
    await tab.locator(`${item(ids.ym)} .product-thumb`).getAttribute("title") === "Яндекс Маркет" &&
    await tab.locator(badge(ids.ym)).textContent() === "YM" &&
    (await tab.locator(item(ids.ym)).ariaSnapshot()).includes("Яндекс Маркет"));
  await tab.locator(".lang-btn").click();
  await tab.locator('html[lang="en"] .marketplace-badge').first().waitFor();
  const after = await env.rpc("EXPORT_DATA");
  check("opening and rendering highlights, filters, alerts and folders leaves product data intact",
    JSON.stringify([initial.products, initial.history, initial.folders]) === JSON.stringify([after.products, after.history, after.folders]));

  const controller = await viewTab("chrome://settings/appearance");
  const zoom = controller.locator("select").filter({ has: controller.getByRole("option", { name: "125%", exact: true }) });
  async function openPopup(theme, width, height, percent = 100) {
    await env.setSync({ theme });
    await env.rpcPage.evaluate(([w, h]) => chrome.storage.local.set({ popupSize: { w, h } }), [width, height]);
    await zoom.selectOption({ label: `${percent}%` });
    const popup = await actionPopup(env, controller);
    const metrics = await until(() => popup.evaluate(`({ rendered: !!document.querySelector(".marketplace-badge"),
      theme: document.documentElement.dataset.theme, w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`),
    (m) => m.rendered && m.theme === theme && m.w === width && m.h === height && Math.abs(m.dpr - percent / 100) < 0.02,
    "real toolbar popup geometry");
    return { popup, metrics };
  }
  for (const [percentage, theme, w, h] of [[80, "light", 340, 400], [125, "dark", 340, 400], [100, "dark", 800, 600]]) {
    const { popup, metrics } = await openPopup(theme, w, h, percentage);
    const size = await popup.evaluate(measure);
    check(`toolbar popup at ${percentage}% and ${w}×${h} keeps badges in the corner, readable and clear of status art`,
      popup.views[0]?.contextType === "POPUP" && validGeometry(size), { metrics, size });
    await popup.close();
  }
  const { popup } = await openPopup("light", 420, 600);
  const ozBadge = await popup.box(badge(ids.ozon));
  check("the toolbar badge has no separate hit target",
    await popup.evaluate(`document.elementFromPoint(${ozBadge.x + ozBadge.width / 2}, ${ozBadge.y + ozBadge.height / 2})
      .closest(".row.product").dataset.id === "${ids.ozon}"`));
  await popup.click(badge(ids.ozon));
  await until(() => popup.box(".screen.detail"), (r) => r?.x === 0, "settled detail");
  check("clicking the badge opens the original toolbar product detail",
    await popup.evaluate('document.querySelector(".screen.detail .title2").textContent') === mixed[0].title);
  const grip = await popup.box(".resize-height");
  const gx = grip.x + grip.width / 2, gy = grip.y + grip.height / 2;
  await popup.mouse("mousePressed", gx, gy, true);
  await popup.mouse("mouseMoved", gx, gy - 82, true);
  await popup.mouse("mouseReleased", gx, gy - 82, false);
  await until(() => popup.evaluate("innerHeight"), (v) => v < 600, "resized popup");
  const back = await popup.box(".screen.detail .back"), width = (await popup.box(".screen.detail")).width;
  const start = back.right + 32, y = back.y + back.height / 2;
  await popup.touch("touchStart", start, y);
  for (let i = 1; i <= 24; i++) await popup.touch("touchMove", start + (width - start - 8) * i / 24, y);
  await popup.touch("touchEnd");
  await until(() => popup.box(".screen.detail"), (r) => !r, "swipe back to decorated rows");
  check("resizing and swipe-back return to the same decorated list", validGeometry(await popup.evaluate(measure)));
  await shot(popup, "resized-popup");
  await popup.close();

  const restore = await env.rpc("EXPORT_DATA");
  await env.close();
  env = null;
  env = await launch();
  await env.setSync({ language: "en", theme: "dark", globalPause: true, sharedHistory: false });
  const restored = await env.rpc("IMPORT_DATA", { data: restore });
  const restoredPage = await viewTab(appUrl() + "?tab=1");
  await restoredPage.locator(badge(ids.ae)).waitFor();
  check("a fresh profile identifies all four marketplaces after restoring the backup",
    restored.products >= 4 && (await env.rpc("GET_PRODUCTS")).find(({ id }) => id === ids.ae)?.folderId === "level-6" &&
    (await Promise.all(Object.entries(labels).map(([store, label]) => restoredPage.locator(badge(ids[store])).textContent().then((text) => text === label)))).every(Boolean));
  await restoredPage.close();

  for (const product of await env.rpc("GET_PRODUCTS")) {
    await env.rpc("UNTRACK_PRODUCT", { id: product.id });
  }
  const large = Array.from({ length: 160 }, (_, index) =>
    product("ozon", index, { id: String(8000100 + index), ozonProductId: String(8000100 + index),
      url: `https://www.ozon.ru/product/${8000100 + index}/`, canonicalUrl: `https://www.ozon.ru/product/${8000100 + index}/` }));
  await env.rpc("IMPORT_DATA", { data: { products: large, history: [] } });
  const offline = await env.ctx.newPage();
  const external = [];
  offline.on("request", (request) => { if (/^https?:/.test(request.url())) external.push(request.url()); });
  await env.ctx.setOffline(true);
  await offline.goto(appUrl() + "?tab=1");
  await until(() => offline.locator(".row.product .marketplace-badge").count(), (n) => n === large.length, "offline collection rendered");
  await offline.locator(badge(large.at(-1).id)).scrollIntoViewIfNeeded();
  check("160 product badges render offline and require no HTTP asset requests",
    await offline.locator(badge(large.at(-1).id)).isVisible() && external.length === 0 &&
    env.imageRequests.every((r) => r.url === "/test-thumbnail.png" || r.url === "/broken-thumbnail.png"), { external });
} catch (error) {
  check("all marketplace scenarios completed", false, error.stack);
} finally {
  if (env) await env.close();
  if (finish()) process.exitCode = 1;
}
