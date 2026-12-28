// Run with the same CHROMIUM_EXE and local HTTPS fixtures as background-checking.mjs.
import fs from "node:fs";
import { launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup, until } from "./toolbar-popup.mjs";

const { check, finish } = reporter("hotfix");
const env = await launch();
const { rpc, ctx, serving, requests, sw } = env;
const refresh = (store) => rpc("REFRESH_PRODUCT", { id: SITES[store].productId });
const history = (store) => rpc("GET_HISTORY", { productId: SITES[store].productId });
const documents = () => requests.filter((r) => r.document).length;
const target = (site) => `.row.product[data-id="${SITES[site].productId}"] .product-thumb`;
const products = Object.entries(SITES).map(([name, { productId: id, url }]) => ({
  id, ozonProductId: id, url, canonicalUrl: url, title: "Test " + name,
  currentPrice: 1250, highestPrice: 1250, lowestPrice: 1250, targetPrice: 800, createdAt: Date.now(),
  trackingStatus: name === "wb" ? "error" : "active", folderId: name === "ozon" ? "parent" : "child",
  ...(name === "ym" ? { status: "unavailable", availability: "unavailable" } : { availability: "available" }),
}));
const backup = { version: 3, products, history: [], folders: [{ id: "parent", name: "Parent" },
  { id: "child", name: "Child", parentId: "parent" }] };
const tabState = () => sw.evaluate(async () => (await chrome.tabs.query({})).map(({ id, active }) => ({ id, active })));
async function shortcut(label, url, click) {
  const tabs = await tabState();
  const original = JSON.stringify(await rpc("GET_PRODUCTS"));
  const [page] = await Promise.all([ctx.waitForEvent("page", { timeout: 6000 }), click()]);
  await page.waitForURL(url, { timeout: 6000 });
  await sleep(850);
  const after = await tabState();
  const added = after.filter((t) => !tabs.some((prev) => prev.id === t.id));
  check(label, added.length === 1 && !added[0].active &&
    tabs.every((t) => after.some((a) => a.id === t.id && a.active === t.active)) &&
    original === JSON.stringify(await rpc("GET_PRODUCTS")), added);
  await page.close();
}
try {
  const welcome = await until(() => ctx.pages().find((p) => p.url().endsWith("welcome.html")), Boolean, "welcome");
  await welcome.locator(".page:visible .primary").click();
  await welcome.locator(".done").click();
  await until(() => welcome.isClosed(), Boolean, "completed onboarding");
  check("onboarding preserves default privacy", (await sw.evaluate(() => chrome.storage.sync.get())).sharedHistory === false);
  await env.setSync({ globalPause: true, language: "en", notificationsEnabled: false });
  check("v3 import", (await rpc("IMPORT_DATA", { data: backup })).products === 4);
  const tab = await ctx.newPage();
  await tab.goto(`chrome-extension://${env.extId}/popup.html?tab=1`);
  tab.setDefaultTimeout(6000);
  const open = (label, site, locator = tab.locator(target(site))) => shortcut(label, SITES[site].url,
    () => locator.click({ button: "middle" }));
  await open("All products opens only the original Ozon URL", "ozon");
  await tab.locator(".search-input").fill("Test wb");
  await open("Search", "wb");
  await tab.locator(".search-input").fill("");
  for (const [segment, site] of [["errors", "wb"], ["gone", "ym"]]) {
    await tab.locator(`.seg-item[data-id="${segment}"]`).click();
    await open(segment, site);
  }
  await tab.getByRole("tab", { name: "Alerts", exact: true }).click();
  await open("Alerts preserves AliExpress SKU without requesting site access", "ae",
    tab.locator(".row.product", { hasText: "Test ae" }).locator(".product-thumb"));
  await tab.getByRole("tab", { name: "Folders", exact: true }).click();
  await tab.locator('[data-folder-node="parent"] > .folder-row').click();
  await open("root folder", "ozon");
  await tab.locator(".screen.folder").last().getByRole("button", { name: /^Child / }).click();
  await open("nested folder", "wb", tab.locator(".screen.folder").last().locator(target("wb")));
  check("middle clicks never navigate to detail", !await tab.locator(".screen.detail").count());
  await tab.close();

  const popup = await actionPopup(env, env.rpcPage);
  const rect = await until(() => popup.box(target("ozon")), Boolean, "toolbar thumbnail");
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, button: "middle", clickCount: 1 };
  await shortcut("actual toolbar opens one inactive tab without updating tracked data", SITES.ozon.url, async () => {
    await popup.send("Input.dispatchMouseEvent", { ...point, type: "mousePressed", buttons: 4 });
    await popup.send("Input.dispatchMouseEvent", { ...point, type: "mouseReleased", buttons: 0 });
  });
  check("toolbar popup stays open on the product list", !!await popup.box(target("ozon")) && !await popup.box(".screen.detail"));
  if (process.env.HOTFIX_SHOT) fs.writeFileSync(process.env.HOTFIX_SHOT,
    Buffer.from((await popup.send("Page.captureScreenshot")).data, "base64"));
  await popup.click(target("ozon"));
  check("left click retains detail navigation", !!await until(() => popup.box(".screen.detail"), Boolean, "detail"));
  await popup.close();

  await env.setSync({ useFetch: true });
  serving.ozon = "b09-mismatch";
  check("strict HTTP rejects a conflicting SKU despite matching offer URL",
    (await refresh("ozon")).errorCode === "rendering_required" && !(await history("ozon")).length);
  await sw.evaluate(() => chrome.storage.sync.remove("useFetch"));
  let before = documents();
  serving.ozon = "b09-offer";
  check("verified single Ozon offer is read without a tab", (await refresh("ozon")).currentPrice === 1250 && documents() === before);
  serving.ozon = (r) => r.document ? "b09-versioned" : "failed";
  const price = await refresh("ozon");
  check("automatic Ozon fallback reads card and regular prices independently", price.currentPrice === 1120 &&
    price.regularPrice === 1250 && documents() === ++before, price);
  serving.ozon = "b09-bank";
  const bank = await refresh("ozon");
  check("live-style Ozon bank labels exclude the old price and instalments",
    bank.currentPrice === 3060 && bank.regularPrice === 3400 && documents() === ++before, bank);
  serving.ozon = (r) => r.document ? "b09-bank" : "abort";
  check("automatic mode falls back once on worker transport failure", (await refresh("ozon")).currentPrice === 3060 &&
    documents() === ++before);
  serving.wb = "b08-split";
  const wb = await refresh("wb");
  check("automatic WB fallback uses the owned buy box", wb.currentPrice === 1024 && wb.walletPrice === 988 && documents() === ++before, wb);
  const old = await history("wb");
  serving.wb = "b08-restriction";
  check("WB challenge preserves verified history", (await refresh("wb")).errorCode === "blocked" &&
    JSON.stringify(old) === JSON.stringify(await history("wb")));
  await env.setSync({ useFetch: true });
  before = documents();
  serving.ozon = "failed";
  serving.ym = "incomplete";
  check("explicit prohibition blocks all rendering and retains stock", (await refresh("wb")).errorCode === "rendering_required" &&
    (await refresh("ym")).errorCode === "rendering_required" && (await refresh("ozon")).errorCode === "rendering_required" &&
    documents() === before && (await rpc("GET_PRODUCT", { ozonProductId: SITES.ym.productId })).status === "unavailable");
  check("optional site access remains required", (await refresh("ae")).errorCode === "marketplace_permission");
  await env.setSync({ useFetch: false });
  serving.ozon = "http429";
  check("an explicit HTTP refusal never triggers a rendered retry", (await refresh("ozon")).errorCode === "blocked" &&
    documents() === before);
  const mismatch = { ...products[0], id: "8888888", ozonProductId: "8888888", title: "Mismatched ID" };
  await rpc("IMPORT_DATA", { data: { products: [mismatch], history: [] } });
  const denied = await ctx.newPage();
  await denied.goto(`chrome-extension://${env.extId}/popup.html?tab=1`);
  const baseline = await tabState();
  const response = await denied.evaluate(id => chrome.runtime.sendMessage({ type: "OPEN_PRODUCT_SHORTCUT", id }), mismatch.id);
  check("wrong product URL on an allowed host cannot open a shortcut", !!response.error &&
    JSON.stringify(await tabState()) === JSON.stringify(baseline));
} catch (error) { check("all hotfix cases completed", false, error.stack); }
finally { await env.close(); }
process.exitCode = finish() ? 1 : 0;
