import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup } from "./toolbar-popup.mjs";

const { check, finish } = reporter("nested-folders");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pt-folder-backup-"));
const evidence = process.env.F02_EVIDENCE;
const url = () => `chrome-extension://${env.extId}/popup.html?tab=1`;
const ids = Object.fromEntries(Object.entries(SITES).map(([site, values]) => [site, values.productId]));
const list = () => env.rpc("GET_FOLDERS");
const get = (id) => env.rpc("GET_PRODUCT", { ozonProductId: id });
const history = (id) => env.rpc("GET_HISTORY", { productId: id });
const exportData = () => env.rpc("EXPORT_DATA");
const importData = (data) => env.rpc("IMPORT_DATA", { data });
const create = (name, parentId) => env.rpc("CREATE_FOLDER", { name, parentId });
const rename = (id, name) => env.rpc("RENAME_FOLDER", { id, name });
const move = (id, parentId) => env.rpc("MOVE_FOLDER", { id, parentId });
const assign = (id, folderId) => env.rpc("SET_PRODUCT_FOLDER", { id, folderId });
const preview = (id) => env.rpc("PREVIEW_FOLDER_DELETE", { id });
const remove = (id, confirmation) => env.rpc("DELETE_FOLDER", { id, confirmation });
const folder = async (id) => (await list()).find((f) => f.id === id);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const care = "legacy-care", pets = "legacy-pets";
let env;

async function until(get, test, label, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(40);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
}
async function shot(popup, name) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  const image = await popup.send("Page.captureScreenshot");
  fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(image.data, "base64"));
}
function product(site, folderId, overrides = {}) {
  const { productId, url } = SITES[site];
  const now = Date.now() - 3 * 864e5;
  return { id: productId, ozonProductId: productId, title: `Example ${site} product`, url, canonicalUrl: url, folderId,
    store: site === "ozon" ? undefined : site, currentPrice: 1000, lowestPrice: 1000, highestPrice: 1000,
    currency: "RUB", trackingStatus: "active", availability: "available", historyPriceKind: "unknown", createdAt: now,
    lastCheckedAt: now, lastSuccessfulCheckAt: now, lastVerifiedAt: now, updatedAt: now, ...overrides };
}
function point(p) {
  return { id: `legacy-${p.id}`, productId: p.id, price: p.currentPrice,
    timestamp: p.lastSuccessfulCheckAt, priceKind: "unknown", source: "page" };
}
const row = (id) => `[data-folder-node="${id}"] > .folder-row`;
const toggle = (id) => `[data-folder-node="${id}"] > .folder-toggle`;
const openSettings = async (tab) => {
  await tab.locator(".topbar .round").first().click();
  await tab.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await tab.locator(".screen.settings").waitFor();
};
const openChild = async (tab, name) => tab.locator(".screen.folder").last()
  .getByRole("button", { name: new RegExp(name) }).click();
async function detail(tab, id) {
  await tab.locator(".tabbar .tab").first().click();
  await tab.locator(`.row.product[data-id="${id}"]`).click();
  await tab.locator(".detail .folder-select").waitFor();
}
async function closeScreen(tab, kind) {
  const screen = tab.locator(`.screen.${kind}`).last();
  await screen.locator(".back").click();
  await screen.waitFor({ state: "detached" });
}
async function seedLegacy() {
  const products = [product("ozon", care, { targetPrice: 925, targetAlertArmed: true }),
    product("wb", care), product("ym", null), product("ae", pets)];
  const folders = [
    { id: care, name: "Personal care", createdAt: 1, icon: "custom-icon", color: "blue", extra: { note: "keep me" } },
    { id: pets, name: "Pets", createdAt: 2 },
  ];
  await env.rpc("GET_PRODUCTS");
  await env.rpcPage.evaluate(async ({ products, folders, history }) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("ozon-price-tracker");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["products", "folders", "priceHistory"], "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        for (const p of products) tx.objectStore("products").add(p);
        for (const f of folders) tx.objectStore("folders").add(f);
        for (const h of history) tx.objectStore("priceHistory").add(h);
      });
    } finally { db.close(); }
  }, { products, folders, history: products.map(point) });
  return { products, folders };
}
const chromeExe = () => env.rpcPage.evaluate(() => navigator.userAgent);

try {
  env = await launch({ grantAe: true, screenInfo: "{1280x900}", visibleScrollbars: true });
  await env.setSync({ language: "en", theme: "light", sharedHistory: false, globalPause: true, useFetch: true, notifyStock: false });
  await env.rpcPage.evaluate(() => chrome.alarms.clear("ozon-price-check"));
  const legacy = await seedLegacy();
  const roots = await list();
  const originalHistory = await history(ids.ozon);
  check("legacy folder rows become roots while preserving stable IDs and all metadata",
    roots.every((f) => f.parentId === null) && eq(roots.map(({ parentId, ...f }) => f), legacy.folders));
  check("legacy product links, price history and notification settings remain intact",
    (await get(ids.ozon)).folderId === care && (await get(ids.ae)).folderId === pets &&
    originalHistory.length === 1 && (await get(ids.ozon)).targetPrice === 925 &&
    await env.rpcPage.evaluate(async () => (await chrome.storage.sync.get("notifyStock")).notifyStock) === false);

  const support = await env.ctx.newPage();
  const popup = await actionPopup(env, support);
  await until(() => popup.evaluate('document.documentElement.lang === "en" && document.querySelectorAll(".row.product").length === 4'),
    Boolean, "legacy toolbar popup");
  await popup.click(".tabbar .tab:nth-child(2)");
  await popup.click(".screen.root .pills-row button");
  await until(() => popup.evaluate(`(() => {
    const sheet = document.querySelector(".sheet");
    return !!sheet && Math.abs(new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42) < 0.5;
  })()`), Boolean, "folder sheet settled");
  await popup.click(".sheet input");
  await popup.send("Input.insertText", { text: "Electronics" });
  await until(() => popup.evaluate('document.querySelector(".sheet input").value'), (value) => value === "Electronics", "folder name typed");
  await popup.click('.sheet button[type="submit"]');
  const electronics = await until(async () => (await list()).find((f) => f.name === "Electronics"), Boolean, "new root folder");
  check("the actual toolbar popup creates a named root", popup.views[0]?.contextType === "POPUP" && electronics.parentId === null);
  await popup.close();

  const tab = await env.ctx.newPage();
  await tab.goto(url());
  await tab.getByRole("tab", { name: "Folders", exact: true }).click();
  await tab.locator(row(care)).click();
  const makeChild = async (name) => {
    await tab.getByRole("button", { name: "New subfolder", exact: true }).last().click();
    await tab.getByRole("textbox", { name: "Folder name" }).fill(name);
    await tab.getByRole("textbox", { name: "Folder name" }).press("Enter");
    await tab.getByRole("dialog").waitFor({ state: "detached" });
  };
  await makeChild("Shampoo");
  const shampoo = (await list()).find((f) => f.name === "Shampoo");
  await openChild(tab, "Shampoo");
  await makeChild("La Roche-Posay");
  const brand = (await list()).find((f) => f.name === "La Roche-Posay");
  await openChild(tab, "La Roche-Posay");
  const crumbs = tab.locator(".screen.folder").last().getByRole("navigation", { name: "Folder path" });
  check("keyboard submits second and third levels in full-tab mode",
    shampoo.parentId === care && brand.parentId === shampoo.id &&
    await tab.locator("body").evaluate((body) => body.classList.contains("tab")));
  check("breadcrumbs show the current folder and direct parent",
    (await crumbs.locator('[aria-current="page"]').textContent()) === "La Roche-Posay" &&
    await crumbs.getByRole("button", { name: "Shampoo", exact: true }).isVisible());
  await crumbs.getByRole("button", { name: "Shampoo", exact: true }).click();
  await until(() => tab.locator(".screen.folder .title").last().textContent(), (name) => name === "Shampoo", "parent breadcrumb");
  check("the parent breadcrumb navigates to the direct parent",
    (await tab.locator(".screen.folder .title").last().textContent()) === "Shampoo");
  await tab.locator(".screen.folder").last().getByRole("button", { name: "Folders", exact: true }).click();
  await tab.locator(row(care)).waitFor();
  // Creation expands the parent. Collapsing and reopening with the keyboard keeps the toggle focus.
  await tab.locator(toggle(care)).focus();
  if (await tab.locator(toggle(care)).getAttribute("aria-expanded") === "false") await tab.keyboard.press("Space");
  await tab.locator(row(brand.id)).waitFor();
  await tab.keyboard.press("Space");
  check("tree expansion is keyboard operated and collapsed descendants leave navigation",
    await tab.locator(toggle(care)).getAttribute("aria-expanded") === "false" &&
    !await tab.locator(row(brand.id)).count());
  await tab.keyboard.press("Space");
  await tab.locator(row(brand.id)).waitFor();

  const petBrand = await create("La Roche-Posay", pets);
  const same = await create("  la   roche-posay  ", shampoo.id);
  check("identical names work in different branches and normalized sibling duplicates are rejected",
    petBrand.parentId === pets && same.errorCode === "folder_duplicate");
  check("invalid parent, self move and descendant move are rejected without altering the branch",
    (await create("Bad", "missing")).errorCode === "folder_missing" &&
    (await move(shampoo.id, "missing")).errorCode === "folder_missing" &&
    (await move(shampoo.id, shampoo.id)).errorCode === "folder_cycle" &&
    (await move(care, brand.id)).errorCode === "folder_cycle" && (await folder(shampoo.id)).parentId === care);
  const branch = [electronics];
  for (let n = 2; n <= 6; n++) branch.push(await create(`Depth ${n}`, branch.at(-1).id));
  check("the sixth level works and both creation and subtree moves validate maximum depth",
    branch.at(-1).parentId === branch[4].id && (await create("Depth 7", branch[5].id)).errorCode === "folder_depth" &&
    (await move(shampoo.id, branch[4].id)).errorCode === "folder_depth");

  // Mutate via a second extension interface and verify the actual open view is refreshed.
  const second = await env.ctx.newPage();
  await second.goto(url());
  const contender = () => second.evaluate((parentId) => chrome.runtime.sendMessage({ type: "CREATE_FOLDER", name: "Shared edit", parentId }), care);
  const simultaneous = await Promise.all([contender(), create("Shared edit", care)]);
  const shared = simultaneous.find((item) => item.id);
  await tab.locator(row(shared.id)).waitFor();
  check("concurrent extension interfaces serialize sibling creation and the tree updates",
    simultaneous.filter((item) => item.id).length === 1 &&
    simultaneous.some((item) => item.errorCode === "folder_duplicate") && await tab.locator(row(shared.id)).isVisible());
  await second.close();

  await tab.locator(row(brand.id)).click();
  await tab.getByRole("button", { name: "Folder actions" }).last().click();
  await tab.getByRole("menuitem", { name: "Rename folder" }).click();
  await tab.getByRole("textbox", { name: "Folder name" }).fill("Skin care brand");
  await tab.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await until(() => folder(brand.id), (f) => f.name === "Skin care brand", "nested rename");
  await tab.getByRole("button", { name: "Folder actions" }).last().click();
  await tab.getByRole("menuitem", { name: "Move folder" }).click();
  const moveSelect = tab.getByRole("combobox", { name: "Parent folder" });
  await moveSelect.selectOption(pets);
  await tab.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await until(() => folder(brand.id), (f) => f.parentId === pets, "nested move");
  check("UI rename and move preserve the folder ID and update its breadcrumb",
    (await folder(brand.id)).name === "Skin care brand" &&
    await tab.locator(".screen.folder").last().getByRole("navigation", { name: "Folder path" }).getByRole("button", { name: "Pets", exact: true }).isVisible());
  await move(brand.id, shampoo.id);
  const movedRoot = await move(shampoo.id, null);
  check("moving a subtree to root keeps every descendant link",
    movedRoot.parentId === null && (await folder(brand.id)).parentId === shampoo.id);
  await move(shampoo.id, care);

  await tab.locator(".screen.folder").last().getByRole("button", { name: "Folders", exact: true }).click();
  await detail(tab, ids.ozon);
  const picker = tab.locator(".detail .folder-select");
  const duplicatePath = await create("Skin care brand", pets);
  await until(() => picker.locator("option").allTextContents(), (paths) => paths.includes("Pets / Skin care brand"), "two full paths in picker");
  check("the product picker exposes complete paths for duplicate names",
    (await picker.locator("option").allTextContents()).includes("Personal care / Shampoo / Skin care brand"));
  await picker.selectOption(brand.id);
  await until(() => get(ids.ozon), (p) => p.folderId === brand.id, "nested product assignment");
  await picker.selectOption(duplicatePath.id);
  await until(() => get(ids.ozon), (p) => p.folderId === duplicatePath.id, "moved product");
  await picker.selectOption("");
  await until(() => get(ids.ozon), (p) => p.folderId === null, "removed product assignment");
  check("native product assignment, reassignment and removal preserve history and target price",
    eq(await history(ids.ozon), originalHistory) && (await get(ids.ozon)).targetPrice === 925);
  await closeScreen(tab, "detail");
  await assign(ids.ozon, shampoo.id);
  await assign(ids.ym, brand.id);
  await tab.locator(".search-input").fill("Example ym");
  await until(() => tab.locator(".row.product").count(), (n) => n === 1, "global search across nested folders");
  check("search finds products across the hierarchy", await tab.locator(`.row.product[data-id="${ids.ym}"]`).isVisible());
  await tab.locator(".search-input").press("ControlOrMeta+a");
  await tab.locator(".search-input").press("Backspace");
  await until(() => tab.locator(".row.product").count(), (n) => n === 4, "cleared search");
  await tab.getByRole("tab", { name: "Folders", exact: true }).click();
  await tab.locator(row(shampoo.id)).click();
  let view = tab.locator(".screen.folder").last();
  check("a parent shows its direct product and child navigation without mixing in descendant products",
    await view.locator(`.row.product[data-id="${ids.ozon}"]`).isVisible() &&
    !await view.locator(`.row.product[data-id="${ids.ym}"]`).count() &&
    await view.getByRole("button", { name: /Skin care brand/ }).isVisible());

  const stale = await preview(shampoo.id);
  const collision = await create("Skin care brand", care);
  check("concurrent folder changes invalidate a deletion confirmation before any write",
    (await remove(shampoo.id, stale.confirmation)).errorCode === "folder_changed" && !!await folder(shampoo.id));
  await view.getByRole("button", { name: "Folder actions" }).click();
  await tab.getByRole("menuitem", { name: "Delete folder" }).click();
  let confirm = tab.getByRole("dialog", { name: "Delete folder" });
  await confirm.waitFor();
  check("deletion confirmation explains products, subfolders, descendant retention and name collisions",
    await confirm.getByText(/product moves to.+Personal care/).isVisible() &&
    await confirm.getByText(/Their products and nested folders stay inside them/).isVisible() &&
    await confirm.getByText(/number suffix/).isVisible(), await confirm.innerText());
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await confirm.waitFor({ state: "detached" });
  check("cancel keeps the folder and direct assignment", !!await folder(shampoo.id) && (await get(ids.ozon)).folderId === shampoo.id);
  await view.getByRole("button", { name: "Folder actions" }).click();
  await tab.getByRole("menuitem", { name: "Delete folder" }).click();
  confirm = tab.getByRole("dialog", { name: "Delete folder" });
  await confirm.getByRole("button", { name: "Delete folder" }).click();
  await until(() => folder(shampoo.id), (f) => !f, "folder removed");
  check("nested deletion promotes products and children atomically and preserves descendant products",
    (await get(ids.ozon)).folderId === care && (await folder(brand.id)).parentId === care &&
    (await folder(brand.id)).name === "Skin care brand (2)" && (await folder(collision.id)).name === "Skin care brand" &&
    (await get(ids.ym)).folderId === brand.id && eq(await history(ids.ozon), originalHistory));
  await tab.getByRole("button", { name: "Undo", exact: true }).click();
  await until(() => folder(shampoo.id), Boolean, "atomic folder undo");
  check("Undo restores the deleted folder, promoted name and memberships",
    (await folder(brand.id)).name === "Skin care brand" && (await folder(brand.id)).parentId === shampoo.id &&
    (await get(ids.ozon)).folderId === shampoo.id && (await get(ids.ym)).folderId === brand.id);
  const empty = await create("Empty folder", pets);
  check("empty folders delete without touching tracked products", !!(await remove(empty.id, (await preview(empty.id)).confirmation)).token &&
    !await folder(empty.id) && (await env.rpc("GET_PRODUCTS")).length === 4);
  const rootWithItem = await create("Temporary root");
  await assign(ids.wb, rootWithItem.id);
  await remove(rootWithItem.id, (await preview(rootWithItem.id)).confirmation);
  check("deleting a root ungroups its direct products and retains their history",
    (await get(ids.wb)).folderId === null && (await history(ids.wb)).length === 1);
  await assign(ids.wb, pets);

  const hold = (() => { let release; const wait = new Promise((resolve) => { release = resolve; }); return { wait, release }; })();
  env.serving.ozon = () => hold.wait;
  const beforeRequest = env.requests.length;
  const staleBackup = await get(ids.ozon);
  const checking = env.rpc("REFRESH_PRODUCT", { id: ids.ozon });
  await until(() => env.requests.slice(beforeRequest), (requests) => requests.some((r) => r.site === "ozon"), "in-flight background check");
  const transient = await create("During check", petBrand.id);
  await assign(ids.ozon, transient.id);
  await remove(transient.id, (await preview(transient.id)).confirmation);
  check("deleting a folder during a held price check promotes the currently assigned product",
    (await get(ids.ozon)).folderId === petBrand.id && !await folder(transient.id));
  await importData({ products: [{ ...staleBackup, folderId: petBrand.id }], history: [] });
  hold.release("b03-900");
  await checking;
  check("assignment and import while checking preserve the verified new price, selected folder, and target",
    (await get(ids.ozon)).currentPrice === 900 && (await get(ids.ozon)).folderId === petBrand.id &&
    (await get(ids.ozon)).targetPrice === 925 && (await history(ids.ozon)).length === 2);
  await importData({ products: [{ ...staleBackup, folderId: brand.id }], history: [] });
  check("importing an older product changes its folder without overwriting newer verified data",
    (await get(ids.ozon)).currentPrice === 900 && (await get(ids.ozon)).folderId === brand.id);

  // Errors and Out of stock keep their meaning in every branch, and F01 sees the nested error.
  const ym = await get(ids.ym);
  const wb = await get(ids.wb);
  await importData({ products: [{ ...ym, status: "unavailable", availability: "unavailable", updatedAt: Date.now() },
    { ...wb, trackingStatus: "error", updatedAt: Date.now(), folderId: petBrand.id }], history: [] });
  const reqBefore = env.requests.length;
  await env.rpc("RETRY_FAILED_PRODUCTS");
  const retryResult = await until(() => env.rpcPage.evaluate(async () => (await chrome.storage.local.get("failedProductRetry")).failedProductRetry),
    (batch) => batch && !batch.running, "F01 nested retry");
  check("F01 sees the nested error and respects the no-tab mode",
    retryResult.total === 1 && retryResult.rendering === 1 && env.requests.length === reqBefore &&
    (await get(ids.wb)).folderId === petBrand.id);
  await tab.getByRole("tab", { name: "Products", exact: true }).click();
  await tab.locator('.seg-item[data-id="errors"]').click();
  const nestedError = tab.locator(`.row.product[data-id="${ids.wb}"]`);
  const foundError = await nestedError.waitFor({ timeout: 3500 }).then(() => true, () => false);
  check("Errors includes the nested failed product", foundError, {
    p: await get(ids.wb), ui: await tab.evaluate(() => ({
      segment: document.querySelector(".seg-item[aria-selected=true]")?.dataset.id,
      search: document.querySelector(".search-input")?.value,
      rows: [...document.querySelectorAll(".row.product")].map((row) => row.dataset.id),
      content: document.querySelector(".screen.root")?.innerText,
    })),
  });
  await tab.locator('.seg-item[data-id="gone"]').click();
  check("Out of stock includes the unavailable nested product", await tab.locator(`.row.product[data-id="${ids.ym}"]`).isVisible());
  await tab.getByRole("tab", { name: "Alerts", exact: true }).click();
  check("Alerts retains the original target after moving the product between branches",
    await tab.locator(".row.product", { hasText: (await get(ids.ozon)).title }).isVisible());

  // Real Settings export, followed by browser restart and an extension reload.
  await openSettings(tab);
  const downloadWait = tab.waitForEvent("download");
  await tab.getByRole("button", { name: "Export", exact: true }).click();
  const download = await downloadWait;
  const backupPath = path.join(scratch, "backup.json");
  await download.saveAs(backupPath);
  const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
  check("Settings exports a v3 tree, metadata, memberships and price history",
    backup.version === 3 && backup.folders.some((f) => f.id === brand.id && f.parentId === shampoo.id) &&
    backup.folders.some((f) => f.id === care && f.icon === "custom-icon") &&
    backup.products.some((p) => p.id === ids.ozon && p.folderId === brand.id) && backup.history.filter((h) => h.productId === ids.ozon).length === 2);
  const profile = { extDir: env.extDir, userDataDir: env.userDataDir };
  await env.close({ keep: true });
  env = null;
  env = await launch({ reuse: profile, screenInfo: "{1280x900}", visibleScrollbars: true });
  check("the hierarchy and links survive browser restart", (await folder(brand.id)).parentId === shampoo.id &&
    (await get(ids.ozon)).folderId === brand.id && (await exportData()).folders.length === backup.folders.length);
  const control = await env.ctx.newPage();
  const cdp = await env.ctx.newCDPSession(control);
  const manage = await env.ctx.newPage();
  await manage.goto("chrome://extensions/");
  const dev = manage.getByRole("switch", { name: "Developer mode" });
  if (await dev.getAttribute("aria-checked") === "false") await dev.click();
  const worker = async () => (await cdp.send("Target.getTargets")).targetInfos.find((target) =>
    target.type === "service_worker" && target.url.endsWith("/assets/background.js"))?.targetId;
  const beforeReload = await worker();
  await env.rpcPage.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
  await until(worker, (id) => id && id !== beforeReload, "extension reload");
  env.rpcPage = await env.ctx.newPage();
  const rpcPage = env.rpcPage;
  await rpcPage.goto(`chrome-extension://${env.extId}/check-tab.html`);
  check("extension reload leaves nested IDs and links intact",
    await rpcPage.evaluate(async (id) => (await chrome.runtime.sendMessage({ type: "GET_FOLDERS" })).find((f) => f.id === id)?.parentId, brand.id) === shampoo.id);
  env.sw = await until(() => env.ctx.serviceWorkers().find((w) => w.url().endsWith("/assets/background.js")), Boolean, "reloaded worker");
  await rpcPage.evaluate(() => chrome.storage.sync.set({ language: "ru", theme: "dark" }));
  const ruPopup = await actionPopup(env, control);
  await until(() => ruPopup.evaluate('document.documentElement.lang === "ru" && document.documentElement.dataset.theme === "dark"'), Boolean, "Russian dark popup");
  await ruPopup.click(".tabbar .tab:nth-child(2)");
  await ruPopup.click(toggle(care));
  await ruPopup.click(toggle(shampoo.id));
  const darkTree = await ruPopup.evaluate(`({ label: document.querySelector('${toggle(care)}').getAttribute("aria-label"),
    root: document.querySelector('${row(care)}').getBoundingClientRect().left,
    leaf: document.querySelector('${row(brand.id)}').getBoundingClientRect().left })`);
  check("Russian and dark mode render accessible hierarchy controls in the actual toolbar popup",
    darkTree.label.startsWith("Свернуть папку") && darkTree.leaf > darkTree.root, darkTree);
  await sleep(500);
  await shot(ruPopup, "dark");
  await ruPopup.click(row(brand.id));
  await until(() => ruPopup.box(".screen.folder"), (r) => r?.x === 0, "nested detail settled");
  const grip = await ruPopup.box(".resize-height");
  const gx = grip.x + grip.width / 2, gy = grip.y + grip.height / 2;
  const initialHeight = await ruPopup.evaluate("innerHeight");
  await ruPopup.mouse("mousePressed", gx, gy, true);
  await ruPopup.mouse("mouseMoved", gx, gy - 75, true);
  await ruPopup.mouse("mouseReleased", gx, gy - 75, false);
  await until(() => ruPopup.evaluate("innerHeight"), (v) => v < initialHeight, "resized toolbar");
  check("resizing preserves selected folder and its visible breadcrumb",
    await ruPopup.evaluate('document.querySelector(".folder-breadcrumb [aria-current=page]").textContent') === "Skin care brand");
  const back = await ruPopup.box(".screen.folder .back"), width = (await ruPopup.box(".screen.folder")).width;
  const start = back.right + 32, y = back.y + back.height / 2;
  await ruPopup.touch("touchStart", start, y);
  for (let i = 1; i <= 24; i++) await ruPopup.touch("touchMove", start + (width - start - 8) * i / 24, y);
  await ruPopup.touch("touchEnd");
  check("the nested folder screen preserves real toolbar swipe-back",
    await until(() => ruPopup.box(".screen.folder"), (r) => !r, "folder swipe-back") === undefined);
  await ruPopup.close();

  await env.close();
  env = null;
  env = await launch({ grantAe: true });
  await env.setSync({ language: "en", theme: "light", sharedHistory: false, globalPause: true });
  const fresh = await env.ctx.newPage();
  await fresh.goto(url());
  await fresh.locator('html[lang="en"] .topbar .round').waitFor();
  await openSettings(fresh);
  const chooserWait = fresh.waitForEvent("filechooser");
  await fresh.getByRole("button", { name: "Import", exact: true }).click();
  const chooser = await chooserWait;
  await chooser.setFiles(backupPath);
  await until(() => get(ids.ozon), (p) => p?.folderId === brand.id, "fresh UI import");
  const roundTrip = await exportData();
  check("actual backup round trip into a fresh browser profile preserves nesting, data and price history",
    eq(roundTrip.folders, backup.folders) && roundTrip.products.length === backup.products.length &&
    roundTrip.history.length === backup.history.length && (await get(ids.ozon)).targetPrice === 925,
    { counts: [roundTrip.folders.length, roundTrip.products.length, roundTrip.history.length] });

  const conflict = "alternate-root";
  await importData({ version: 3, folders: [{ id: care, name: "Different branch" }, { id: conflict, parentId: care, name: "Recovered child" }],
    products: [product("ozon", conflict)], history: [] });
  const importedBranch = (await list()).find((f) => f.name === "Different branch");
  check("conflicting folder IDs and child and product references are remapped without replacing the existing folder",
    importedBranch?.id !== care && (await folder(care)).name === "Personal care" &&
    (await folder(conflict)).parentId === importedBranch.id && (await get(ids.ozon)).folderId === conflict);
  const folderCount = (await list()).length;
  await importData({ folders: [{ id: care, name: "Different branch" }, { id: conflict, parentId: care, name: "Recovered child" }],
    products: [], history: [] });
  check("reimporting the conflicting tree is idempotent", (await list()).length === folderCount);

  const invalidFolders = [
    { id: "cycle-a", name: "A", parentId: "cycle-b" }, { id: "cycle-b", name: "B", parentId: "cycle-a" },
    { id: "orphan", name: "Orphan", parentId: "missing" }, { id: "unusable", name: "" },
    ...Array.from({ length: 8 }, (_, i) => ({ id: `long-${i}`, name: `Depth import ${i}`, parentId: i ? `long-${i - 1}` : null })),
  ];
  const bad = product("ym", "unusable", { id: "ym:5090882999", ozonProductId: "ym:5090882999",
    url: SITES.ym.url.replace("5090882755", "5090882999"), canonicalUrl: SITES.ym.url.replace("5090882755", "5090882999") });
  await importData({ folders: invalidFolders, products: [bad], history: [point(bad)] });
  const repaired = new Map((await list()).map((f) => [f.id, f]));
  function depth(id) {
    const visited = new Set();
    while (id !== null) {
      if (!repaired.has(id) || visited.has(id)) return Infinity;
      visited.add(id); id = repaired.get(id).parentId;
    }
    return visited.size;
  }
  check("malformed backup relationships are repaired and their products and history are retained",
    repaired.get("orphan")?.parentId === null && [...repaired.keys()].every((id) => depth(id) <= 6) &&
    (await get(bad.id)).folderId === null && (await history(bad.id)).length === 1);
  await importData({ version: 2, folders: [{ id: "legacy-import", name: "Old backup", color: "green" }],
    products: [product("wb", "legacy-import")], history: [] });
  check("v2 flat backup restores root metadata and assignment",
    (await folder("legacy-import")).parentId === null && (await folder("legacy-import")).color === "green" &&
    (await get(ids.wb)).folderId === "legacy-import");

  await importData({ folders: Array.from({ length: 100 }, (_, i) => ({ id: `large-${i}`, name: `Folder ${i}` })), products: [], history: [] });
  await closeScreen(fresh, "settings");
  await fresh.getByRole("tab", { name: "Folders", exact: true }).click();
  await fresh.locator(row("large-0")).waitFor();
  const large = await list();
  check("large collections stay at the existing 100-folder cap and remain navigable",
    large.length === 100 && (await create("Beyond limit")).errorCode === "folder_limit" &&
    await fresh.locator(row("legacy-import")).count() === 1, { size: large.length });
  check("the fixtures ran in actual Chromium", (await chromeExe()).includes("Chrome/"));
} catch (error) {
  check("all nested-folder scenarios completed", false, error.stack);
} finally {
  if (env) await env.close();
  fs.rmSync(scratch, { recursive: true, force: true });
  if (finish()) process.exitCode = 1;
}
