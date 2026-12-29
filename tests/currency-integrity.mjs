// Challenge the real content scripts with an ambiguous numeric amount inside an otherwise valid product.
import { launch, reporter, SITES, sleep } from "./lib.mjs";
const env = await launch({ grantAe: true });
const { check, finish } = reporter("currency-integrity");
try {
  await env.setSync({ globalPause: true, sharedHistory: true, notificationsEnabled: false });
  for (const site of ["ae", "ozon"]) {
    const page = await env.ctx.newPage();
    await page.goto(SITES[site].url);
    const snapshot = await env.snapshotOf(site);
    const product = await env.rpc(SITES[site].trackMsg, { snapshot });
    check(site + " valid ruble quote", product.currentPrice === (site === "ae" ? 182 : 1499));
    await sleep(1100);
    const saved = async () => {
      const { products, history } = await env.rpc("EXPORT_DATA");
      return JSON.stringify({ products, history, posts: env.api.posts.length });
    };
    const before = await saved();
    await page.evaluate((site) => {
      if (site === "ae") {
        document.querySelector("[data-unformatted-price]").dataset.unformattedPrice = "176";
        document.querySelector("#ae-main").textContent = "176 USD";
      } else {
        const widget = document.querySelector('[data-widget="webPrice"]');
        const amount = document.createElement("span");
        amount.style.color = "green";
        amount.textContent = "1420";
        widget.replaceChildren(amount, " USD");
      }
    }, site);
    const result = await env.snapshotOf(site);
    check(site + " foreign amount cannot be tracked as RUB", !result?.price, result?.price);
    await sleep(1500);
    check(site + " no product, history or sharing changes", before === await saved());
    await page.close();
  }
} finally { await env.close(); }
process.exitCode = finish() ? 1 : 0;
