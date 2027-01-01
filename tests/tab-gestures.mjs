// Trusted mouse and touch input in a normal tab and Chrome's real toolbar popup.
import fs from "node:fs";
import path from "node:path";
import { launch, reporter, SITES, sleep } from "./lib.mjs";
import { actionPopup, until } from "./toolbar-popup.mjs";

const { check, finish } = reporter("tab-gestures");
const env = await launch({ visibleScrollbars: true });
const url = `chrome-extension://${env.extId}/popup.html`;
const evidence = process.env.B04_EVIDENCE;
if (evidence) fs.mkdirSync(evidence, { recursive: true });

try {
  const now = Date.now();
  const products = Array.from({ length: 14 }, (_, i) => {
    const id = i === 0 ? SITES.ozon.productId : String(6110000 + i);
    return { id, ozonProductId: id, title: `Smoke product ${i + 1}`, url: SITES.ozon.url,
      canonicalUrl: `https://www.ozon.ru/product/${id}/`, currentPrice: 1499, lowestPrice: 1350,
      highestPrice: 1700, historyPriceKind: "unknown", trackingStatus: "active", availability: "available",
      currency: "RUB", createdAt: now - 864e5 * (i + 10), lastCheckedAt: now, lastSuccessfulCheckAt: now,
      folderId: i === 0 ? "fixture-folder" : null };
  });
  const history = [1700, 1350, 1499].map((price, i) => ({
    id: `gesture-point-${i}`, productId: SITES.ozon.productId, price, timestamp: now - (3 - i) * 864e5, priceKind: "unknown",
  }));
  await env.setSync({ language: "en", sharedHistory: false, notificationsEnabled: false, globalPause: true });
  await env.rpc("IMPORT_DATA", { data: { products, history, folders: [{ id: "fixture-folder", name: "Gesture folder" }] } });
  let storeRequest;
  await env.ctx.route("https://chromewebstore.google.com/detail/**", (route) => {
    storeRequest = route.request().url();
    return route.abort();
  });

  const tab = await env.ctx.newPage();
  await tab.setViewportSize({ width: 900, height: 700 });
  await tab.goto(url + "?tab=1");
  await tab.locator(".row.product").first().waitFor();
  const metrics = () => tab.evaluate(async () => {
    const current = await chrome.tabs.getCurrent();
    const screen = document.querySelector(".stage .screen:last-child");
    return { tab: document.body.classList.contains("tab"), grips: document.querySelectorAll(".grip").length,
      transform: screen.style.transform, x: screen.getBoundingClientRect().x, scale: visualViewport.scale,
      dpr: devicePixelRatio, zoom: await chrome.tabs.getZoom(current.id) };
  });
  const still = async (label, action) => {
    const before = await metrics();
    const result = await action();
    const after = await metrics();
    check(label, !after.transform && Math.abs(before.x - after.x) < 0.1 &&
      before.scale === after.scale && before.dpr === after.dpr && before.zoom === after.zoom, { before, after });
    return result;
  };
  const openSettings = async () => {
    await tab.locator(".topbar .round").first().click();
    await tab.getByRole("menuitem", { name: "Settings" }).click();
    await until(metrics, (result) => !result.transform, "settings transition");
  };
  check("explicit full tab uses the tab layout", (await metrics()).tab && (await metrics()).grips === 0);
  await openSettings();
  const light = tab.locator(".settings [data-id=light]");
  await light.scrollIntoViewIfNeeded();
  const bounds = await light.boundingBox();
  await tab.mouse.move(bounds.x + 5, bounds.y + bounds.height / 2);
  await tab.mouse.down();
  await sleep(180);
  check("stationary button press has no tab-mode scaling", await light.evaluate((el) => getComputedStyle(el).transform === "none"));
  await still("a Settings click with 24 px horizontal drift does not move the screen", async () => {
    await tab.mouse.move(bounds.x + 29, bounds.y + bounds.height / 2, { steps: 6 });
    await sleep(100);
    if (evidence) await tab.screenshot({ path: path.join(evidence, "tab-click.png") });
  });
  await tab.mouse.up();
  check("the Settings button still activates", await tab.locator("html").getAttribute("data-theme") === "light");

  const version = tab.locator(".version a");
  await version.scrollIntoViewIfNeeded();
  const vbox = await version.boundingBox();
  const input = await env.ctx.newCDPSession(tab);
  const x = vbox.x + 6, y = vbox.y + vbox.height / 2;
  await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await still("touch movement across the version link does not start tab navigation", async () => {
    for (const dx of [5, 10, 15, 20, 25]) await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y }] });
  });
  await input.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });

  const textBox = await tab.locator(".version .caption").last().boundingBox();
  await tab.mouse.move(textBox.x + 3, textBox.y + textBox.height / 2);
  await tab.mouse.down();
  await still("mouse text selection keeps the tab screen stationary", async () => {
    await tab.mouse.move(textBox.x + 150, textBox.y + textBox.height / 2, { steps: 9 });
  });
  await tab.mouse.up();
  check("native text selection works", await tab.evaluate(() => getSelection().toString().length > 4));
  const expectedStore = await version.getAttribute("href");
  await version.click();
  await until(() => storeRequest, Boolean, "Web Store navigation request");
  check("version-check link opens the Web Store destination", storeRequest === expectedStore, storeRequest);
  await tab.bringToFront();

  const interval = tab.locator(".settings input[type=number]").first();
  await interval.fill("90");
  await interval.press("Tab");
  check("settings input remains editable", await interval.inputValue() === "90");
  const theme = tab.locator(".settings [data-id=dark]");
  await still("repeated activation and double-click leave tab layout unchanged", async () => {
    await theme.dblclick();
    await light.click();
    await theme.click();
  });
  check("dark theme still applies", await tab.locator("html").getAttribute("data-theme") === "dark");
  for (const factor of [1.25, 0.8, 1]) {
    await tab.evaluate(async (factor) => chrome.tabs.setZoom((await chrome.tabs.getCurrent()).id, factor), factor);
    const actual = await until(metrics, (result) => Math.abs(result.zoom - factor) < 0.01, "Chrome page zoom");
    check(`Chrome page zoom works at ${Math.round(factor * 100)}%`,
      actual.tab && Math.abs(actual.dpr - factor) < 0.03 && !actual.transform, actual);
  }
  await tab.setViewportSize({ width: 360, height: 560 });
  check("a resized narrow tab remains a tab", (await metrics()).tab && (await metrics()).grips === 0);
  await tab.setViewportSize({ width: 900, height: 700 });
  await tab.locator(".settings .back").click();
  await tab.locator(".settings").waitFor({ state: "detached" });

  const scroll = tab.locator(".screen.root .scroll");
  await scroll.hover();
  await still("vertical wheel scroll does not produce navigation transforms", async () => {
    await tab.mouse.wheel(4, 540);
    await until(() => scroll.evaluate((el) => el.scrollTop), (pos) => pos > 80, "vertical scrolling");
  });
  // Give headless Chromium a visible native rail if it uses an overlay scrollbar.
  await tab.addStyleTag({ content: ".scroll { scrollbar-width: auto } .scroll::-webkit-scrollbar { width: 14px } .scroll::-webkit-scrollbar-thumb { background: #8992a4 }" });
  const scrollBar = await scroll.evaluate((el) => {
    const { right, top } = el.getBoundingClientRect();
    return { right, top, rail: el.offsetWidth - el.clientWidth };
  });
  if (scrollBar.rail) {
    await sleep(250); // finish the wheel sequence before grabbing the thumb at the top
    await scroll.evaluate((el) => { el.scrollTop = 0; });
    const sx = scrollBar.right - scrollBar.rail / 2, sy = scrollBar.top + 25;
    await still("scrollbar drag cannot move the tab screen", async () => {
      await tab.mouse.move(sx, sy);
      await tab.mouse.down();
      await tab.mouse.move(sx, sy + 100, { steps: 9 });
      await tab.mouse.up();
    });
    check("dragging the native scrollbar changes the scroll position", await scroll.evaluate((el) => el.scrollTop > 0));
  } else console.log("Scrollbar drag skipped: this browser renders an overlay scrollbar");
  await scroll.evaluate((el) => { el.scrollTop = 0; });
  const product = tab.locator(".row.product").filter({ has: tab.getByText("Smoke product 1", { exact: true }) });
  await product.click();
  await tab.locator(".detail .chart-host").waitFor();
  await until(metrics, (result) => !result.transform, "detail transition");
  const chart = await tab.locator(".detail .chart-host").boundingBox();
  await still("chart scrubbing does not navigate away", async () => {
    await tab.mouse.move(chart.x + chart.width / 2, chart.y + 22);
    await tab.locator(".chart-tip").first().waitFor();
  });
  const edge = await tab.locator(".screen.detail").boundingBox();
  await tab.mouse.move(edge.x + 3, edge.y + 110);
  await tab.mouse.down();
  await tab.mouse.move(edge.x + 180, edge.y + 110, { steps: 12 });
  await tab.mouse.up();
  await tab.locator(".screen.detail").waitFor({ state: "detached" });
  check("deliberate left edge swipe returns to products in full tab", await product.isVisible());
  await product.click();
  await until(metrics, (result) => !result.transform, "second detail transition");
  await tab.mouse.move(3, edge.y + 110);
  await tab.mouse.down();
  await tab.mouse.move(180, edge.y + 110, { steps: 12 });
  await tab.mouse.up();
  await tab.locator(".screen.detail").waitFor({ state: "detached" });
  check("viewport edge also navigates back outside the centered panel", await product.isVisible());
  await product.click();
  await tab.locator(".detail .back").click();
  await tab.getByRole("tab", { name: "Folders", exact: true }).click();
  await tab.getByText("Gesture folder", { exact: true }).click();
  await tab.locator(".screen.folder").waitFor();
  await tab.locator(".screen.folder .back").click();
  await tab.getByRole("tab", { name: "Alerts", exact: true }).click();
  check("product, folder, alerts and explicit back navigation still work",
    await tab.getByRole("heading", { name: "Alerts" }).isVisible());

  const direct = await env.ctx.newPage();
  await direct.goto(url);
  await direct.locator(".app").waitFor();
  check("direct extension URL is classified as a browser tab without a query flag",
    await direct.evaluate(async () => !!await chrome.tabs.getCurrent() && document.body.classList.contains("tab")));
  await direct.close();

  const windowUrl = url + "?window-test=1";
  const standalone = await env.sw.evaluate((url) => chrome.windows.create({ url, type: "popup", width: 450, height: 600 }), windowUrl);
  const windowPage = await until(() => env.ctx.pages().find((page) => page.url() === windowUrl), Boolean, "standalone extension window");
  await windowPage.locator(".app").waitFor();
  check("a standalone Chrome popup window uses tab interactions", standalone.type === "popup" &&
    await windowPage.evaluate(() => document.body.classList.contains("tab") && !document.querySelector(".grip")));
  await env.sw.evaluate((windowId) => chrome.windows.remove(windowId), standalone.id);

  const popup = await actionPopup(env, tab);
  const info = await until(() => popup.evaluate("({ tab: document.body.classList.contains('tab'), grips: document.querySelectorAll('.grip').length })"),
    (data) => data.grips === 2 || data.tab, "popup controls");
  check("Chrome toolbar popup keeps popup sizing and controls", popup.views[0]?.contextType === "POPUP" && !info.tab && info.grips === 2, info);
  await popup.click(".topbar .round");
  await popup.click(".menu-item:last-child");
  const position = () => popup.evaluate("document.querySelector('.settings')?.getBoundingClientRect().x ?? null");
  await until(position, (pos) => pos === 0, "popup settings transition");
  const back = await popup.box(".settings .back");
  const popupWidth = (await popup.box(".settings")).width;
  // Start far enough from Back that Chrome's touch target adjustment selects the blank header.
  const start = back.right + 32, navY = back.y + back.height / 2;
  const last = popupWidth - 8;
  const popupInput = await popup.box(".settings input[type=number]");
  await popup.mouse("mouseMoved", popupInput.x + 3, popupInput.y + popupInput.height / 2, false);
  await popup.mouse("mousePressed", popupInput.x + 3, popupInput.y + popupInput.height / 2, true);
  await popup.mouse("mouseMoved", popupInput.x + 24, popupInput.y + popupInput.height / 2, true);
  check("popup form interactions never capture swipe-back", await position() === 0);
  await popup.mouse("mouseReleased", popupInput.x + 24, popupInput.y + popupInput.height / 2, false);

  await popup.touch("touchStart", popupWidth - 30, 260);
  for (const y of [244, 223, 199, 171, 146]) await popup.touch("touchMove", popupWidth - 30, y);
  await popup.touch("touchEnd");
  await until(() => popup.evaluate("document.querySelector('.settings .scroll').scrollTop"), (top) => top > 0, "native popup touch scroll");
  check("native popup touch scrolling leaves horizontal navigation untouched", await position() === 0);
  await sleep(350);

  await popup.mouse("mousePressed", start, navY, true);
  await popup.mouse("mouseMoved", start + 5, navY, true);
  check("small popup pointer movement never starts a swipe", await position() === 0);
  await popup.mouse("mouseMoved", start + 27, navY + 22, true);
  check("a diagonal popup gesture does not become horizontal navigation", await position() === 0);
  await popup.mouse("mouseReleased", start + 27, navY + 22, false);

  async function swipe(distance) {
    await popup.touch("touchStart", start, navY);
    for (let i = 1; i <= 24; i++) await popup.touch("touchMove", start + distance * i / 24, navY);
  }
  await popup.evaluate(`(() => {
    window.pointerTrace = [];
    for (const type of ["pointerdown", "pointermove", "gotpointercapture", "pointerup", "pointercancel", "lostpointercapture"]) {
      window.addEventListener(type, (e) => window.pointerTrace.push([type, e.clientX, e.target.tagName, e.isPrimary]), true);
    }
  })()`);
  await swipe(60);
  const shortPosition = await position();
  check("an intentional short popup drag moves the screen", shortPosition > 5, { shortPosition, trace: await popup.evaluate("pointerTrace") });
  await sleep(150);
  await popup.touch("touchEnd");
  await until(position, (pos) => pos === 0, "settling the short popup swipe");

  await swipe(last - start);
  const cancelPosition = await position();
  check("a long popup touch drag visibly moves the screen before cancellation",
    cancelPosition > popupWidth * 0.4, { cancelPosition, trace: await popup.evaluate("pointerTrace") });
  await popup.touch("touchCancel");
  await until(position, (pos) => pos === 0, "coping with a cancelled popup swipe");
  check("cancelling a long swipe keeps the popup screen and clears its transform",
    await popup.evaluate("document.querySelector('.settings')?.style.transform") === "");

  await popup.evaluate("pointerTrace.length = 0");
  await swipe(last - start);
  const finalPosition = await position();
  await popup.touch("touchEnd");
  const exited = await until(position, (pos) => pos === null, "committing an intentional popup swipe").then(() => true, () => false);
  check("an intentional popup swipe goes back", exited && await popup.evaluate("document.querySelector('.screen.root').style.transform") === "",
    { finalPosition, trace: await popup.evaluate("pointerTrace") });
} catch (error) {
  console.error(error);
  check("tab and popup interaction suite completed", false, String(error));
} finally {
  await env.close();
}
process.exit(finish() ? 1 : 0);
