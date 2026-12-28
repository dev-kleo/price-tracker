# Parser fixtures

Minimal saved pages for the availability tests. Playwright serves them at the real marketplace URLs, so the real content scripts run on them.

- wb/*    structure copied from LIVE Wildberries pages (observed 2026-10-23). Sold out = `<h2 class="...soldOutProduct...">Нет в&nbsp;наличии</h2>`
          in the product header with no price block. Removed = h1 "По Вашему запросу ничего не найдено" and no product header.
- ym/*    "removed" copied from LIVE Yandex Market (title "Нет такой страницы", text "Продавец удалил этот товар", HTTP 200).
          The availability, seller, variant, embedded state and CAPTCHA scenarios are SYNTHETIC and exercise product identity and price scoping.
- ozon/*  SYNTHETIC. Ozon served an anti-bot challenge, so no live page could be inspected. Built from the extension's parsing rules and
          Ozon's known webOutOfStock widget / schema.org markup.
- ae/*    markup and class names copied from LIVE aliexpress.ru (2026-10-26); variant.html reproduces the live SPA behaviour (sku_id in the URL, price attribute).
          soldout.html is SYNTHETIC (site's own i18n texts); blocked.html is the live bot-check title.
- *failed* empty or skeleton DOM: must become an ERROR, never "unavailable".
- Every available/sold-out page also carries recommendation tiles that show OTHER products' prices and "Нет в наличии" inside links (the false-positive trap).


The 3.0.1 hotfix uses minimal synthetic B08/B09 pages. The WB challenge script path and Ozon bank labels reflect observations during the live smoke test. The split WB buy box, versioned Ozon widget, SKU conflict and structured offer are regression models. They do not establish which layout a reporter saw.
