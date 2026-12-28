import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXT, launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup } from "./toolbar-popup.mjs";

const { check, finish } = reporter("folder-sorting");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pt-folder-sort-"));
const reuse = { extDir: path.join(temp, "extension"), userDataDir: path.join(temp, "profile") };
const skip = new Set(["tests", "docs", "results", ".git", "node_modules"]);
fs.cpSync(EXT, reuse.extDir, { recursive: true, filter: (src) => !skip.has(path.relative(EXT, src).split(path.sep)[0]) });
const evidence = process.env.F05_EVIDENCE;
const baselineOnly = process.env.F05_BASELINE === "1";
const browserOptions = { reuse, nativeViewport: true, visibleScrollbars: true, screenInfo: "{1280x900}" };
const branch = ["Personal care", "Shampoo", "Brand", "Sensitive", "Travel", "Compare offers"];
const scopes = branch.map((name, i) => ({ id: `level-${i + 1}`, name, parentId: i ? `level-${i}` : null, createdAt: i + 1 }));
const [root, child, , , parent, deep] = scopes.map((scope) => scope.id);
const other = "electronics", empty = "empty", single = "single", large = "large", edge = "edge";
const folders = [...scopes, ...[[other, "Electronics"], [empty, "Empty"], [single, "Single"], [large, "Large"], [edge, "Edge"]]
  .map(([id, name], i) => ({ id, name, createdAt: 20 + i }))];
const { ozon, ym, wb, ae } = SITES;
const o = ozon.productId, y = ym.productId, w = wb.productId, a = ae.productId;
const n = "1500001", c = "1500002", f = "1500003", pay = "ym:5090882999";
const byId = (id) => `.row.product[data-id="${id}"]`;
const all = [o, n, c, f, a, w, y, pay];
const rowIds = (e) => Array.from(e, (row) => row.dataset.id);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let env;
const rpc = (type, payload) => env.rpc(type, payload);
const when = Date.now(), day = 864e5;

function item(id, title, price, oldPrice, { folderId = deep, url = `https://www.ozon.ru/product/${id}/`, rank = 0, ...fields } = {}) {
  const product = { id, ozonProductId: id, title, folderId, url, canonicalUrl: url, currentPrice: price, lowestPrice: Math.min(price, oldPrice),
    highestPrice: Math.max(price, oldPrice), trackingStatus: "active", availability: "available", currency: "RUB", historyPriceKind: "unknown",
    createdAt: when - (70 - rank) * day, updatedAt: when - rank * 60000, lastCheckedAt: when, lastSuccessfulCheckAt: when - rank * 1000, ...fields };
  return { product, point: { id: `initial:${id}`, productId: id, price: oldPrice, timestamp: when - 45 * day, priceKind: product.historyPriceKind, source: "page" } };
}
const products = [
  item(o, "Cable 10", 1000, 1250, { url: ozon.url, lastCheckedAt: when - 2 * 3600000, lastSuccessfulCheckAt: when - 2 * 3600000, targetPrice: 880 }),
  item(n, "cable 2", 950, 950, { rank: 1 }),
  item(c, "Desk stand", 600, 800, { rank: 2, historyPriceKind: "ozon_card", regularPrice: 300 }),
  item(f, "Cable 5", 20, 20, { rank: 3, currency: "USD" }),
  item(a, "Cable 2", 720, 600, { url: ae.url, rank: 4 }),
  item(w, "Кабель 2", 850, 1300, { url: wb.url, rank: 5, walletPrice: 5 }),
  item(y, "Кабель 10", 2535, 2000, { url: ym.url, rank: 6 }),
  item(pay, "Кабель 20", 490, 500, { url: "https://market.yandex.ru/card/cable/5090882999", rank: 7, priceBadge: "pay" }),
  ...scopes.slice(0, -1).flatMap(({ id }, index) => [
    item(`15100${index}1`, `Level ${index + 1} product 2`, 200, 200, { folderId: id }),
    item(`15100${index}2`, `Level ${index + 1} product 10`, 600, 600, { folderId: id, rank: 1 }),
  ]),
  item("1510101", "Monitor", 200, 200, { folderId: other }), item("1510102", "Keyboard", 400, 400, { folderId: other, rank: 1 }),
  item("1510201", "Single item", 400, 400, { folderId: single }),
  ...Array.from({ length: 180 }, (_, i) => item(String(2000000 + i), `Bulk item ${180 - i}`, 500 + i % 3, 500, { folderId: large })),
];
const initial = { folders, products: products.map(({ product }) => product), history: products.map(({ point }) => point) };

async function until(get, test, what, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(40);
  } while (Date.now() < end);
  throw Error(`Timed out waiting for ${what}`);
}
const savedMode = async (id) => (await rpc("GET_FOLDERS")).find((folder) => folder.id === id)?.sortMode;
const saveReady = (id, mode) => until(() => savedMode(id), (v) => v === mode, `folder ${id} to save ${mode}`);
const folderScreen = (tab) => tab.locator(".screen.folder").last();
const combo = (tab) => folderScreen(tab).locator(".folder-sort");
const order = (tab) => folderScreen(tab).locator(".row.product").evaluateAll(rowIds);
async function openTab({ settings = false, windowUrl } = {}) {
  const url = windowUrl ?? `chrome-extension://${env.extId}/popup.html?tab=1`;
  const tab = windowUrl ? await until(() => env.ctx.pages().find((page) => page.url() === url), Boolean, "standalone page") : await env.ctx.newPage();
  if (!windowUrl) await tab.goto(url);
  await tab.locator(".screen.root .row.product").first().waitFor();
  if (!settings) await tab.locator(".tabbar .tab:nth-child(2)").click();
  return tab;
}
async function descend(tab, names, firstId = root) {
  await tab.locator(`[data-folder-node="${firstId}"] > .folder-row`).click();
  for (const name of names.slice(1)) await folderScreen(tab).getByRole("button", { name: new RegExp(`^${name} `) }).click();
  await folderScreen(tab).locator(".title").filter({ hasText: names.at(-1) }).waitFor();
}
async function closeScreen(tab, name) {
  const screen = tab.locator(`.screen.${name}`).last();
  const opened = await screen.elementHandle();
  await screen.locator(".back").click();
  await opened.waitForElementState("hidden");
}
const apply = async (tab, mode, id = deep) => { await combo(tab).selectOption(mode); await saveReady(id, mode); };
const topFolder = ".screen.folder:last-child";
const topRows = `${topFolder} .row.product`;
const popupOrder = (popup) => popup.evaluate(`Array.from(document.querySelectorAll('${topRows}'), (row) => row.dataset.id)`);
const settle = (popup) => until(() => popup.box(topFolder), (box) => box && Math.abs(box.x) < 0.1, "folder swipe animation to settle");

async function openPopup(controller, windowId, names = branch, firstId = root) {
  const popup = await actionPopup(env, controller, windowId);
  await until(() => popup.evaluate('!!document.querySelector(".screen.root .row.product")'), Boolean, "loaded toolbar");
  await popup.click(".tabbar .tab:nth-child(2)");
  await popup.click(`[data-folder-node="${firstId}"] > .folder-row`);
  await settle(popup);
  for (const name of names.slice(1)) {
    await popup.evaluate(`document.querySelector('${topFolder} .folder-row').scrollIntoView({ block: "nearest" })`);
    const idx = await popup.evaluate(`Array.from(document.querySelectorAll('${topFolder} .folder-row')).findIndex((r) => r.querySelector('.row-title').textContent === ${JSON.stringify(name)})`);
    if (idx < 0) throw Error(`Missing toolbar folder ${name}`);
    await popup.click(`${topFolder} .folder-row:nth-child(${idx + 1})`);
    await settle(popup);
  }
  return popup;
}
async function shot(popup, name) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  const { data } = await popup.send("Page.captureScreenshot");
  fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(data, "base64"));
}
const localSize = (w, h) => env.rpcPage.evaluate(([w, h]) => chrome.storage.local.set({ popupSize: { w, h } }), [w, h]);
const setInPopup = (popup, mode) => popup.evaluate(`(() => {
  const select = document.querySelector('${topFolder} .folder-sort');
  select.value = ${JSON.stringify(mode)};
  select.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
const waitOrder = (tab, expected) => until(() => order(tab), (value) => eq(value, expected), `folder order ${expected.join(", ")}`);

async function seedMissingRecords() {
  await env.rpcPage.evaluate(async ({ edge, when }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("ozon-price-tracker");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("products", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        for (const record of [{ id: "3012341", title: "Sample 2", currentPrice: 500, updatedAt: when, createdAt: when, lastSuccessfulCheckAt: when },
          { id: "3012342", title: "sample 2", currentPrice: 500, updatedAt: when, createdAt: when, lastSuccessfulCheckAt: when },
          { id: "3012343", store: "unsupported", currentPrice: null },
          { id: "3012344", title: "Sample 10", currentPrice: 0, updatedAt: -2, createdAt: "yesterday", lastSuccessfulCheckAt: -2 }]) {
          tx.objectStore("products").put({ ...record, ozonProductId: record.id, folderId: edge, trackingStatus: "active",
            availability: "available", currency: "RUB" });
        }
      });
    } finally { db.close(); }
  }, { edge, when });
}

async function exercise() {
  env = await launch(browserOptions);
  await env.setSync({ language: "en", theme: "light", globalPause: true, sharedHistory: false, notificationsEnabled: false });
  await env.rpcPage.evaluate(() => chrome.alarms.clear("ozon-price-check"));
  const summary = await rpc("IMPORT_DATA", { data: initial });
  if (summary.products !== initial.products.length) throw Error(JSON.stringify(summary));
  const controller = await env.ctx.newPage();
  const windowId = await env.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id);
  await localSize(420, 580);
  let popup = await openPopup(controller, windowId);
  const defaultOrder = await popupOrder(popup);
  check("toolbar default preserves most recently updated products at depth six", eq(defaultOrder, all), defaultOrder);
  if (baselineOnly) { await shot(popup, "before"); await popup.close(); return; }
  check("the toolbar offers all 12 localized modes and selects Default order",
    await popup.evaluate(`document.querySelector('${topFolder} select').options.length === 12 && document.querySelector('${topFolder} select').selectedOptions[0].textContent === 'Default order'`));
  await shot(popup, "default");
  const backupBeforeSorting = await rpc("EXPORT_DATA");
  const syncBeforeSorting = await env.rpcPage.evaluate(() => chrome.storage.sync.get());
  const requestsAt = env.requests.length;
  const ascending = [c, a, w, n, o, y, pay, f];
  await setInPopup(popup, "priceAsc");
  check("actual Chrome toolbar applies verified price sorting immediately", eq(await popupOrder(popup), ascending));
  check("mixed prices identify the currency and quote grouping in the toolbar", await popup.evaluate(`document.querySelector('${topFolder} .folder-sort-note').hidden === false &&
    document.querySelector('${topRows}[data-id="${c}"] .row-cap').textContent.includes('Ozon Card') &&
    document.querySelector('${topRows}[data-id="${f}"] .row-price').textContent.includes('$')`));
  await saveReady(deep, "priceAsc");
  await shot(popup, "price-low-to-high");
  await setInPopup(popup, "decrease");
  await saveReady(deep, "decrease");
  await shot(popup, "largest-decrease");
  await popup.close();

  const tab = await openTab();
  await descend(tab, branch);
  check("full tab restores the toolbar preference and compares 30-day decreases within quote types",
    await combo(tab).inputValue() === "decrease" && eq(await order(tab), [c, w, o, n, f, a, y, pay]));
  const modeCases = [
    ["nameAsc", [n,a,f,o,c,w,y,pay]], ["nameDesc", [pay,y,w,c,o,f,n,a]],
    ["priceAsc", ascending], ["priceDesc", [c,y,o,n,w,a,pay,f]],
    ["increase", [y,a,o,n,c,f,w,pay]], ["addedDesc", [...all].reverse()], ["addedAsc", all],
    ["checkedDesc", [n,c,f,a,w,y,pay,o]], ["checkedAsc", [o,pay,y,w,a,f,c,n]],
    ["marketplace", [a,o,n,c,f,w,y,pay]], ["recent", all],
  ];
  for (const [mode, expected] of modeCases) {
    await apply(tab, mode);
    const actual = await order(tab);
    check(`folder sort ${mode} keeps deterministic order`, eq(actual, expected), { expected, actual });
  }
  const backupAfterSorting = await rpc("EXPORT_DATA");
  check("sorting writes only folder preference metadata and makes no marketplace or shared-history requests",
    eq(backupBeforeSorting.products, backupAfterSorting.products) && eq(backupBeforeSorting.history, backupAfterSorting.history) &&
    eq(backupBeforeSorting.folders, backupAfterSorting.folders.map(({ sortMode, ...folder }) => folder)) &&
    eq(syncBeforeSorting, await env.rpcPage.evaluate(() => chrome.storage.sync.get())) && env.requests.length === requestsAt && !env.api.gets.length);
  check("marketplace badges remain on the sorted rows", await folderScreen(tab).locator(".marketplace-badge").count() === all.length);

  await apply(tab, "priceAsc");
  const standaloneUrl = `chrome-extension://${env.extId}/popup.html?standalone-sort=1`;
  const standaloneWindow = await env.sw.evaluate((url) => chrome.windows.create({ url, type: "popup", width: 580, height: 660 }), standaloneUrl);
  const standalone = await openTab({ windowUrl: standaloneUrl });
  await descend(standalone, branch);
  const preservedRow = await folderScreen(standalone).locator(byId(w)).elementHandle();
  const chooser = combo(tab);
  await chooser.focus();
  await chooser.press("ArrowDown");
  await saveReady(deep, "priceDesc");
  await until(() => combo(standalone).inputValue(), (v) => v === "priceDesc", "standalone sort synchronization");
  check("native keyboard action synchronizes a standalone window and reuses its product rows",
    standaloneWindow.type === "popup" && eq(await order(standalone), modeCases[3][1]) &&
    await preservedRow.evaluate((row) => row.isConnected) && await chooser.evaluate((select) => document.activeElement === select));

  const levelModes = ["nameDesc", "priceDesc", "addedAsc", "marketplace", "nameAsc", "priceAsc"];
  for (let i = scopes.length - 1; i >= 0; i--) {
    await apply(tab, levelModes[i], scopes[i].id);
    await closeScreen(tab, "folder");
  }
  check("all six levels remember independent modes and keep products and child folders scoped",
    eq(await Promise.all(scopes.map(({ id }) => savedMode(id))), levelModes));
  await descend(tab, ["Electronics"], other);
  await apply(tab, "addedDesc", other);
  await closeScreen(tab, "folder");
  await descend(tab, branch);
  check("opening sibling folders and revisiting the deepest folder restores only its direct items",
    await combo(tab).inputValue() === "priceAsc" && eq(await order(tab), ascending) && await savedMode(other) === "addedDesc");

  await folderScreen(tab).getByRole("button", { name: "Group chart", exact: true }).click();
  const group = tab.locator(".screen.groupchart");
  await group.locator(".check-list input").first().waitFor();
  const checked = () => group.locator(".check-list input:checked").evaluateAll((choices) => choices.map((input) => input.getAttribute("aria-label")).sort());
  await group.getByRole("searchbox").fill("Cable");
  await group.getByRole("button", { name: "Deselect matching (4)", exact: true }).click();
  const selectedBefore = await checked();
  await apply(standalone, "nameAsc");
  await group.getByRole("button", { name: "Only selected", exact: true }).click();
  check("group-chart search and bulk selection keep the same matching and selected products when sort changes",
    eq(await checked(), selectedBefore) && selectedBefore.length === 4 && await group.locator(".check-list .row:visible").count() === 4 &&
    (await group.locator(".found").textContent()).includes("4 of 8"));
  await closeScreen(tab, "groupchart");
  await apply(tab, "priceAsc");

  const unopened = await openTab();
  await tab.bringToFront();
  const stable = await folderScreen(tab).locator(byId(w)).elementHandle();
  await folderScreen(tab).locator(byId(w)).focus();
  env.serving.ozon = "b03-900";
  const requestsBeforeCheck = env.requests.length;
  await env.setSync({ globalPause: false });
  await env.rpcPage.evaluate(() => chrome.alarms.create("ozon-price-check", { when: Date.now() + 50 }));
  await until(() => rpc("GET_PRODUCT", { ozonProductId: o }), (p) => p.currentPrice === 900, "alarm commits verified Ozon price");
  await until(() => order(standalone), (ids) => ids.indexOf(o) < ids.indexOf(n), "unfocused standalone receives the scheduled change");
  check("an active focused product holds its list position while another view updates",
    eq(await order(tab), ascending) && await stable.evaluate((row) => row === document.activeElement));
  await combo(tab).focus();
  const newAsc = [c,a,w,o,n,y,pay,f];
  await waitOrder(tab, newAsc);
  check("verified scheduled price updates move only the affected rows in an open folder",
    await stable.evaluate((row) => row.isConnected) && env.requests.slice(requestsBeforeCheck).filter((r) => r.site === "ozon").length === 1 &&
    (await rpc("GET_HISTORY", { productId: o })).map((point) => point.price).join() === "1250,900");
  await env.setSync({ globalPause: true });
  await until(() => rpc("GET_STATUS"), (status) => !status.running, "scheduled check completed");
  await descend(unopened, branch);
  await waitOrder(unopened, newAsc);
  check("opening a folder in an already open tab picks up checks it received while the folder was closed",
    (await folderScreen(unopened).locator(`${byId(o)} .row-price`).textContent()).includes("900"));
  await unopened.close();

  const beforeYm = await rpc("GET_HISTORY", { productId: y });
  env.serving.ym = "b02-fake-down";
  const recommendation = await rpc("REFRESH_PRODUCT", { id: y });
  check("a rejected Yandex recommendation leaves the verified row and history intact",
    !!recommendation.error && eq(await order(tab), newAsc) && (await rpc("GET_PRODUCT", { ozonProductId: y })).currentPrice === 2535 &&
    eq(await rpc("GET_HISTORY", { productId: y }), beforeYm), recommendation);
  let attempts = 0;
  env.serving.ym = () => ++attempts === 1 ? "b02-real-down" : "b02-base-down";
  const unconfirmed = await rpc("REFRESH_PRODUCT", { id: y });
  check("a mismatched second price check leaves the verified price, history and order intact",
    attempts === 2 && unconfirmed.currentPrice === 2535 && eq(await order(tab), newAsc) &&
    eq(await rpc("GET_HISTORY", { productId: y }), beforeYm), { attempts, price: unconfirmed.currentPrice });
  env.serving.ym = "soldout-recommendations";
  await rpc("REFRESH_PRODUCT", { id: y });
  await rpc("REFRESH_PRODUCT", { id: y });
  await folderScreen(tab).locator(`${byId(y)}.gone`).waitFor();
  check("shortages retain the last verified price and its price-sort position", eq(await order(tab), newAsc) &&
    eq(await rpc("GET_HISTORY", { productId: y }), beforeYm));
  env.serving.ym = "restocked";
  await rpc("REFRESH_PRODUCT", { id: y });
  await waitOrder(tab, [c,y,a,w,o,n,pay,f]);
  check("verified restock restores the row and moves it to the new price position",
    !await folderScreen(tab).locator(`${byId(y)}.gone`).count() && (await rpc("GET_PRODUCT", { ozonProductId: y })).currentPrice === 119);

  await folderScreen(tab).locator(byId(o)).click();
  await tab.locator(".detail .folder-select").selectOption(other);
  await until(() => rpc("GET_PRODUCT", { ozonProductId: o }), (p) => p.folderId === other, "product moved");
  await closeScreen(tab, "detail");
  check("product assignment updates folder membership without touching the folder preference",
    !await folderScreen(tab).locator(byId(o)).count() && await combo(tab).inputValue() === "priceAsc");
  await rpc("SET_PRODUCT_FOLDER", { id: o, folderId: deep });
  await folderScreen(tab).locator(byId(o)).waitFor();

  const destination = await openTab();
  await descend(destination, ["Electronics"], other);
  await apply(destination, "priceAsc", other);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const beforeMoveCheck = env.requests.length;
  env.serving.ym = async () => { await held; return "b02-real-down"; };
  const checking = rpc("REFRESH_PRODUCT", { id: y });
  try {
    await until(() => env.requests.slice(beforeMoveCheck).find((request) => request.site === "ym"), Boolean, "in-flight Yandex check");
    await rpc("SET_PRODUCT_FOLDER", { id: y, folderId: other });
    await waitOrder(destination, [y, "1510101", "1510102"]);
  } finally { release(); }
  const afterMove = await checking;
  await waitOrder(destination, ["1510101", "1510102", y]);
  check("a price check finishing during a folder move updates the destination list", afterMove.folderId === other && afterMove.currentPrice === 540);
  await rpc("SET_PRODUCT_FOLDER", { id: y, folderId: deep });
  await apply(destination, "addedDesc", other);
  await destination.close();

  await rpc("RENAME_FOLDER", { id: deep, name: "Compare verified offers" });
  await folderScreen(tab).getByRole("heading", { name: "Compare verified offers" }).waitFor();
  check("renaming a folder keeps the sort attached to its ID", await combo(tab).inputValue() === "priceAsc");
  await rpc("MOVE_FOLDER", { id: deep, parentId: other });
  await folderScreen(tab).locator(".folder-breadcrumb").getByRole("button", { name: "Electronics" }).waitFor();
  check("moving a folder preserves the preference and updates its breadcrumb", await combo(tab).inputValue() === "priceAsc");
  await folderScreen(tab).getByRole("button", { name: "Folder actions" }).click();
  await tab.getByRole("menuitem", { name: "Delete folder", exact: true }).click();
  await tab.getByRole("dialog").getByRole("button", { name: "Delete folder", exact: true }).click();
  await until(() => rpc("GET_FOLDERS"), (list) => !list.some((folder) => folder.id === deep), "folder sort archived with deletion");
  await tab.getByRole("button", { name: "Undo", exact: true }).click();
  await saveReady(deep, "priceAsc");
  check("deletion and Undo restore the archived mode with the same folder and assignments",
    (await rpc("GET_PRODUCT", { ozonProductId: o })).folderId === deep && await savedMode(deep) === "priceAsc");
  await rpc("MOVE_FOLDER", { id: deep, parentId: parent });
  await rpc("RENAME_FOLDER", { id: deep, name: branch.at(-1) });

  await seedMissingRecords();
  const limits = await openTab();
  await descend(limits, ["Edge"], edge);
  const edgeExpected = ["3012341", "3012342", "3012343", "3012344"];
  for (const mode of ["priceAsc", "priceDesc", "addedDesc", "checkedAsc"]) {
    await apply(limits, mode, edge);
    check(`missing ${mode} values go last with deterministic IDs for ties`, eq(await order(limits), edgeExpected), await order(limits));
  }
  await apply(limits, "marketplace", edge);
  check("the trusted legacy Ozon identity sorts ahead of unknown marketplaces", eq(await order(limits),
    ["3012341", "3012342", "3012344", "3012343"]), await order(limits));
  await apply(limits, "nameAsc", edge);
  check("missing names sort last and missing prices display a dash", eq(await order(limits), ["3012341","3012342","3012344","3012343"]) &&
    await folderScreen(limits).locator(`${byId("3012343")} .row-price`).textContent() === "—");
  await closeScreen(limits, "folder");
  for (const [id, label, size] of [[empty,"Empty",0],[single,"Single",1]]) {
    await descend(limits, [label], id);
    check(`${label} folders have no unnecessary sorting action`, await combo(limits).isDisabled() && (await order(limits)).length === size);
    await closeScreen(limits, "folder");
  }
  await descend(limits, ["Large"], large);
  await apply(limits, "nameAsc", large);
  const bulkOrder = await order(limits);
  check("large folders sort all 180 records in numeric name order", bulkOrder.length === 180 && bulkOrder[0] === "2000179" && bulkOrder.at(-1) === "2000000");

  const main = await openTab({ settings: true });
  await main.locator(".search-input").fill("Cable");
  const searchResults = main.locator(".screen.root .row.product");
  await until(() => searchResults.count(), (count) => count === 3, "collection-wide search");
  await main.getByRole("button", { name: "Sort and filters" }).click();
  const filters = main.getByRole("dialog");
  await filters.getByRole("radio", { name: "AliExpress", exact: true }).click();
  check("Products search and marketplace filters remain independent of folder sorting", await searchResults.count() === 1 &&
    await searchResults.first().getAttribute("data-id") === a);
  await filters.getByRole("radio", { name: "Target reached", exact: true }).last().click();
  check("the collection status filter still applies to marketplace-filtered search results", await searchResults.count() === 0 &&
    await savedMode(deep) === "priceAsc");
  await main.keyboard.press("Escape");
  await main.locator(".topbar .round").first().click();
  await main.getByRole("menuitem", { name: "Settings", exact: true }).click();
  const savings = main.getByRole("switch", { name: "Show 30-day savings" });
  await savings.focus();
  await savings.press("Space");
  await main.locator(".screen.root .saved").waitFor({ state: "detached" });
  check("F04 still hides savings while sorted folder mode persists", !await savings.isChecked() && await savedMode(deep) === "priceAsc");

  await env.setSync({ language: "ru", theme: "dark" });
  await standalone.close();
  for (const [level, width, height] of [[80, 340, 400], [100, 800, 600], [125, 340, 400]]) {
    await localSize(width, height);
    await controller.goto("chrome://settings/appearance");
    const zoom = controller.locator("select").filter({ has: controller.getByRole("option", { name: "125%", exact: true }) });
    await zoom.selectOption({ label: `${level}%` });
    popup = await openPopup(controller, windowId, branch);
    const box = await popup.evaluate(`(() => {
      const screen = document.querySelector('${topFolder}');
      const select = screen.querySelector('.folder-sort');
      const scroll = screen.querySelector('.scroll');
      return { w: innerWidth, h: innerHeight, zoom: devicePixelRatio, fits: scroll.scrollWidth <= scroll.clientWidth + 1,
        mode: select.value, label: select.selectedOptions[0].textContent, dark: getComputedStyle(select).colorScheme === 'dark' };
    })()`);
    check(`real toolbar stays usable in Russian dark mode at ${level}% and ${width}×${height}`, box.w === width && box.h === height &&
      Math.abs(box.zoom - level / 100) < .02 && box.fits && box.dark && box.mode === "priceAsc" && box.label === "Цена: по возрастанию", box);
    if (level === 100) {
      const grip = await popup.box(".resize-height"), x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
      await popup.mouse("mousePressed", x, y, true);
      await popup.mouse("mouseMoved", x, y - 64, true);
      await popup.mouse("mouseReleased", x, y - 64, false);
      await until(() => popup.evaluate("innerHeight"), (h) => h < height, "resized toolbar");
      check("the real toolbar resize retains the sorted list control", await popup.evaluate(`document.querySelector('${topFolder} select').value === 'priceAsc'`));
      const back = await popup.box(`${topFolder} .back`), touchY = back.y + back.height / 2, start = back.right + 36;
      await popup.touch("touchStart", start, touchY);
      for (let i = 1; i <= 20; i++) await popup.touch("touchMove", start + (width - start - 8) * i / 20, touchY);
      await popup.touch("touchEnd");
      await until(() => popup.evaluate(`document.querySelector('${topFolder} .title')?.textContent`), (title) => title === branch.at(-2), "swipe back to parent");
      check("toolbar swipe-back restores the parent's independent sort", await popup.evaluate(`document.querySelector('${topFolder} select').value === 'nameAsc'`));
    }
    await popup.close();
  }

  const exported = await rpc("EXPORT_DATA");
  await env.close({ keep: true });
  env = null;
  env = await launch(browserOptions);
  check("browser restart preserves the folder preferences and verified prices", await savedMode(deep) === "priceAsc" &&
    await savedMode(other) === "addedDesc" && (await rpc("GET_PRODUCT", { ozonProductId: o })).currentPrice === 900);
  const manage = await env.ctx.newPage();
  await manage.goto("chrome://extensions/");
  const dev = manage.getByRole("switch", { name: "Developer mode" });
  if ((await dev.getAttribute("aria-checked")) === "false") await dev.click();
  let appTab = await env.ctx.newPage();
  const offscreen = `chrome-extension://${env.extId}/offscreen.html`;
  let worker = env.sw;
  async function reload() {
    await appTab.goto(offscreen);
    const previousWorker = worker;
    await appTab.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
    worker = await until(() => env.ctx.serviceWorkers().find((w) => w !== previousWorker && w.url() === previousWorker.url()), Boolean, "new folder worker");
    appTab = await env.ctx.newPage();
    await appTab.goto(offscreen);
    return appTab.evaluate(() => chrome.runtime.sendMessage({ type: "GET_FOLDERS" }));
  }
  check("extension reload preserves per-folder ordering", (await reload()).find((folder) => folder.id === deep).sortMode === "priceAsc");
  const manifestPath = path.join(reuse.extDir, "manifest.json"), manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const version = manifest.version + ".1";
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, version }));
  const newFolders = await reload();
  await until(() => worker.evaluate(async () => (await chrome.storage.local.get("previousVersion")).previousVersion), (v) => v === manifest.version, "Chrome update event");
  check("a Chrome-recognized unpacked extension update preserves the folder metadata",
    await worker.evaluate(() => chrome.runtime.getManifest().version) === version && newFolders.find((folder) => folder.id === deep).sortMode === "priceAsc");

  await env.close({ keep: true });
  env = null;
  env = await launch({ ...browserOptions, reuse: { ...reuse, userDataDir: path.join(temp, "fresh") } });
  await env.setSync({ language: "en", globalPause: true, sharedHistory: false });
  await rpc("IMPORT_DATA", { data: { version: 2, products: [], history: [], folders: [{ id: "legacy", name: "Legacy" }, { id: "invalid", name: "Invalid", sortMode: "constructor" }] } });
  check("legacy folders default safely and invalid preference values are removed during import", await savedMode("legacy") === undefined && await savedMode("invalid") === undefined);
  const restored = await rpc("IMPORT_DATA", { data: exported });
  check("v3 backups restore per-folder modes along with hierarchy and verified history in a fresh profile", restored.products > 180 &&
    await savedMode(deep) === "priceAsc" && await savedMode(other) === "addedDesc" &&
    (await rpc("GET_FOLDERS")).find((folder) => folder.id === deep).parentId === parent &&
    (await rpc("GET_HISTORY", { productId: o })).map((point) => point.price).join() === "1250,900");
  const conflicting = exported.folders.map((folder) => folder.id === deep ? { ...folder, sortMode: "nameDesc" } : folder);
  await rpc("IMPORT_DATA", { data: { version: 3, products: [], history: [], folders: conflicting } });
  check("import preserves an explicit local mode when a backup matches the folder", await savedMode(deep) === "priceAsc");
}

try { await exercise(); }
catch (error) { check("folder sorting scenarios completed", false, error.stack); }
finally {
  if (env) await env.close();
  fs.rmSync(temp, { recursive: true, force: true });
  if (finish()) process.exitCode = 1;
}
