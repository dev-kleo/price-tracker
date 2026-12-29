# Price Tracker for Ozon, Wildberries, Yandex Market & AliExpress

A free Chrome extension that tracks prices and shows price history charts on Ozon, Wildberries, Yandex Market and AliExpress Russia. Open any product page, see how its price has changed, and decide whether today's price is actually a discount.

Расширение для Chrome, которое отслеживает цены и показывает историю цен на Ozon, Wildberries, Яндекс Маркете и AliExpress. Откройте страницу товара и посмотрите, как менялась цена, чтобы понять, правда ли скидка настоящая.

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/dodppojnnlcmbjeenenmpalmiikkmfkh) | [Website](https://deyintelligence.com)

<p align="center"><img src="docs/demo.gif" alt="Demo: product list, price chart with scrubbing, folders and group chart" width="360"></p>

| List | Product | Group chart |
|---|---|---|
| ![Product list](docs/screens/list.png) | ![Price chart of a product](docs/screens/detail.png) | ![Group chart of a folder](docs/screens/group-chart.png) |

## What it does

Online marketplaces change prices often, and a "50% off" label does not tell you what the price was last week. This extension saves the prices of products you follow and plots them on a chart, so you can compare today's price with the recent past before you buy.

It works on four marketplaces:

- Ozon (ozon.ru)
- Wildberries (wildberries.ru)
- Yandex Market (market.yandex.ru)
- AliExpress Russia (aliexpress.ru), optional: the browser asks for access only when you press "Включить AliExpress"

## Features

- Price history charts for every tracked product (30 days, 90 days or all time), with scrubbing to the exact date and price
- Price-drop alerts: a target price per product, a drop by a chosen percentage, a new low, and back in stock
- Folders to organize tracked products
- Group charts that compare several products on one graph, with a filter and a fullscreen button
- Regular price toggle, so you can see the price without the loyalty discount
- "Нет в наличии" status for products that are out of stock; the last real price stays visible, greyed out with its date
- AliExpress variants (color, size): every variant has its own price history
- "Share prices" (optional, off by default): the chart can show price history collected from other users, even for a product you have just added
- Light and dark theme, Russian and English with a one-tap EN / RU button, keyboard navigation
- Export and import of all data as JSON
- Works inside your browser, with no separate app to open and no account

<p align="center"><img src="docs/onboarding.gif" alt="Onboarding video: add a product and get a price-drop alert" width="560"></p>

| Welcome, step 1 | Welcome, step 2 | AliExpress variant |
|---|---|---|
| ![Welcome page with three steps](docs/screens/welcome-1.png) | ![Price history page with the Share prices switch](docs/screens/welcome-2.png) | ![AliExpress product with a variant](docs/screens/aliexpress.png) |

| Dark theme | English interface | Settings |
|---|---|---|
| ![Dark theme](docs/screens/list-dark.png) | ![English interface](docs/screens/english.png) | ![Settings with version and update link](docs/screens/settings.png) |

## Install

### From the Chrome Web Store

1. Open the [extension page](https://chromewebstore.google.com/detail/dodppojnnlcmbjeenenmpalmiikkmfkh).
2. Click "Add to Chrome".
3. Open a product on Ozon, Wildberries, Yandex Market or AliExpress and click the extension icon.

### From source

1. Clone this repository:
   ```bash
   git clone https://github.com/dev-kleo/price-tracker.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Turn on Developer mode.
4. Click "Load unpacked" and select the project folder.

## How to use

1. Go to a product page on a supported marketplace.
2. Click the extension icon to start tracking the product.
3. Come back later to see the price chart and how the price has moved.
4. Put related products in a folder and open the group chart to compare them.

## Privacy

- Chrome stores tracked products, folders and price history in the extension profile. Chrome can sync settings, including sharing consent, across signed-in profiles. Marketplace checks request product pages and may use your marketplace session. Loading thumbnails contacts image hosts.
- **Share prices** is off until you opt in on the welcome page or in Settings. For shared history, the extension can send the marketplace, product ID (including a supported variant) and verified public RUB price to a Yandex Cloud function after a page visit or background check. Looking up shared history sends the marketplace and product ID. These requests omit cookies and referrers. The service can see your IP address and request time.
- Turn sharing off in Settings to stop new requests. A pending request may finish. Turning it off does not delete previous contributions. See the [data flow and publisher checklist](privacy-disclosure.md).
- Permissions: `alarms`, `notifications`, `storage`, `scripting`, and `offscreen`, plus required access to Ozon, Wildberries, and Yandex Market pages for product extraction. AliExpress page access is optional and requested only on your action.

## Background checks

Automatic checks try direct requests on Ozon and Yandex Market. Wildberries and AliExpress require rendered tabs. With no saved choice, 3.0.1 allows inactive tabs by default. Existing explicit restrictions are preserved. If a response cannot verify a price, the extension may use an inactive extension-owned tab to render the page. Turn on **Never open tabs for checks** in Settings to prohibit that fallback; when rendering is needed, the check reports that it could not verify a price and keeps the last verified price and history unchanged.

## FAQ

### How do I track a price on Ozon?

Install the extension, open the product page on ozon.ru, and add the product to your tracked list. The chart grows as prices are recorded.

### Can I see Wildberries price history?

Yes. The same steps work on wildberries.ru.

### Does it work with Yandex Market?

Yes, product pages on market.yandex.ru are supported.

### Does it work with AliExpress?

Yes, on aliexpress.ru. Enable it once from the extension menu or Settings; the browser then asks for access to that site. The price of the selected variant is tracked.

### Is it free?

Yes, the extension is free.

### Which browsers does it support?

Google Chrome. Other Chromium browsers that can install Chrome extensions, such as Edge and Yandex Browser, may also work.

## Palert alternative

[Palert](https://palert.ru) is another free Chrome extension for tracking marketplace prices. This extension focuses on organizing the products you follow and comparing them on one chart.

| | This extension | Palert |
|---|---|---|
| Price | Free | Free |
| Ozon | Yes | Yes |
| Wildberries | Yes | Yes |
| Yandex Market | Yes | Yes |
| AliExpress Russia | Yes (optional) | Not mentioned in the store listing |
| Price history chart | Yes | Yes |
| Stock level dynamics | No | Yes, where the marketplace shares the data |
| Similar products search | No | Yes |
| Folders for tracked products | Yes | Not mentioned in the store listing |
| Group charts comparing several products | Yes | Not mentioned in the store listing |
| Regular price toggle | Yes | Not mentioned in the store listing |

Both are free, so you can compare their current feature lists and choose the one that fits your needs.

This project is independent and not affiliated with Palert. Feature lists change, so check each store page for current details.

Ищете альтернативу Palert? Это расширение тоже бесплатное и работает с Ozon, Wildberries, Яндекс Маркетом и AliExpress. Его отличие в папках для товаров и групповых графиках, на которых можно сравнить несколько товаров сразу.

## Русский

### Как отслеживать цены на Ozon, Wildberries, Яндекс Маркете и AliExpress

1. Установите расширение из Chrome Web Store.
2. Откройте страницу товара на ozon.ru, wildberries.ru, market.yandex.ru или aliexpress.ru.
3. Нажмите на значок расширения, чтобы добавить товар в список.
4. Смотрите график цены и сравнивайте товары в папках и групповых графиках.

### Возможности

- График истории цен для каждого товара
- Уведомления о снижении цены и о новом минимуме
- Папки для организации товаров
- Групповые графики для сравнения нескольких товаров
- Переключатель обычной цены (без скидки по карте)
- Статус «Нет в наличии» для товаров, которых нет в продаже
- AliExpress: у каждого варианта товара своя история цены
- «Делиться ценами» (по желанию, выключено по умолчанию): график показывает историю, собранную другими пользователями
- Светлая и тёмная тема, русский и английский язык, кнопка EN / RU в шапке

### Проверки и обмен ценами

Для проверки Wildberries и AliExpress нужны фоновые вкладки. На Ozon и Яндекс Маркете расширение сначала пробует получить данные без вкладки. В версии 3.0.1 при отсутствии сохранённого выбора разрешены неактивные вкладки. В настройках можно включить «Запретить вкладки для проверок».

Обмен ценами выключен по умолчанию. Если включить «Делиться ценами», после проверки на странице или в фоне расширение может передать в Yandex Cloud название магазина, ID товара и подтверждённую публичную цену в рублях. Для получения общей истории передаются магазин и ID товара. Настройки могут синхронизироваться через Chrome. Отключение обмена прекращает новые запросы, но не удаляет ранее отправленные данные.

## How it works

- The service worker (`assets/background.js`) schedules checks with `chrome.alarms`, parses pages (fetch or an offscreen document) and stores data in IndexedDB (`products`, `priceHistory`, `folders`).
- One content script per marketplace reads the live page price.
- Large price changes are staged until a fresh product-page load confirms the same offer and amount. The tracked price and its history points are saved together.
- Drop and low-price rules contribute to one price alert. Target and restock alerts retain their own delivery types.
- The popup is a plain ES-module app (`assets/popup.js`) with no framework. All colors, sizes and timings live in `assets/tokens.css`; motion uses critically damped springs (`assets/motion.js`).
- Inter is bundled locally (OFL license); no remote code or fonts.

## Background checks

Automatic checking is the default when no preference has been saved. In Settings, **Never open tabs for checks** blocks automatic tab creation across scheduled, manual, bulk and failed-product checks. Existing synced `useFetch: true` stays restricted. Existing `false` stays automatic. An unset preference previously behaved as restricted in 3.0.0. No preference or tracking data is rewritten during upgrade.

When automatic checking needs a page, the extension uses up to two inactive tabs in an existing browser window. It closes them after success, timeout or failure. Selecting a checking tab transfers it to you and cancels that check. A blocked or unverifiable observation leaves the verified price, history and availability intact.

Middle-click a thumbnail to open the product in a new inactive tab. This user action works independently of the checking preference and leaves the product list open where Chrome permits.

**Проверки в версии 3.0.1.** Если выбор не был сохранён, расширение автоматически открывает не более двух неактивных вкладок для проверки и закрывает их после завершения. В версии 3.0.0 без сохранённого выбора вкладки не открывались. Чтобы запретить их, включите «Запретить вкладки для проверок» в настройках. Ранее сохранённый выбор не меняется. При запрете нельзя автоматически проверять Wildberries и AliExpress. Для Ozon и Яндекс Маркета проверка возможна, если ответ сайта содержит достаточно данных. Щелчок средней кнопкой мыши по миниатюре открывает товар в отдельной фоновой вкладке.

| Marketplace | Background-only checking | When inactive tabs are allowed |
|---|---|---|
| Ozon | HTTP and offscreen parsing when the page contains verifiable product data, including explicit stock signals. A tracked card price requires a card-price quote. | Uses the same HTTP path first and can render a product page when its HTML is insufficient. |
| Yandex Market | HTTP and offscreen parsing when the response confirms the tracked card, selected SKU or offer, and its stock or price. | Uses HTTP first and can render the original card or variant when more evidence is needed. |
| Wildberries | Verification requires a rendered product page. | Reads the rendered page for the tracked product. |
| AliExpress | Verification requires a rendered product and SKU. | Reads the rendered variant after the user grants AliExpress site access. |

Ozon and Yandex Market checks send HTTP requests with the browser's available credentials. Marketplaces can require cookies or rendering for account-specific offers, and browser cookie settings still apply. A CAPTCHA or rate limit stops the check temporarily. Suspicious prices require a separate HTTP request that bypasses Chrome's cache in background-only mode or a fresh page load when tabs are allowed. The extension keeps an unconfirmed candidate pending.

Open **Errors** and choose **Retry failed products** to check every product in that category, including rows hidden by search or filters. The retry uses the current tab preference and skips products that were removed, paused, or recovered while queued. A marketplace HTTP 429 pauses further targeted retries for that marketplace until the indicated retry time, with a minimum wait of one minute.

Progress and results stay available when you reopen the popup. If Chrome stops the extension worker during a batch, the next worker continues the queued products and counts interrupted attempts separately. Any interrupted product that still has an error can be retried again.

## Marketplace indicators

Product thumbnails show OZ, WB, YM, or AE in the top-right corner. The extension identifies the marketplace using the stored marketplace, product ID, or a supported product URL. Unknown or conflicting identities have no badge. Badge rendering works offline in both themes.

## Savings panel

Turn off **Show 30-day savings** in **Settings → Appearance** to free space in Products. The panel is shown by default when there are savings. The switch is stored in Chrome's synced extension settings and applies to open extension views. Price history and savings calculations continue as usual. JSON backups cover products, price history, and folders, so they leave this appearance preference in Chrome settings.

## Nested folders

The **Folders** tab supports six levels of nesting and up to 100 folders. Expand a branch to browse it, or open a folder to see its direct products and subfolders. Breadcrumbs link back to its parents. Group charts use direct products. Search, All products, Errors, Out of stock, Alerts, and Retry failed products continue to use the whole collection.

Create a top-level folder with **New folder** or use **New subfolder** inside a folder. **Folder actions** lets you rename, move, or delete it. Names are unique among siblings, so different branches can use the same name. The product detail dropdown shows full paths.

Before deletion, the extension shows where the folder's direct products and children will go. They move to the parent or to the root, and products from a deleted root become ungrouped. Products inside surviving subfolders keep their assignments. Moved subfolders with conflicting names get a number suffix. Undo restores the latest deleted folder and the assignments that still match their post-deletion destinations. Price history and notification settings stay intact.

Folder records use an optional `parentId` in the existing IndexedDB store. A missing parent is read as root, so flat folders retain their original IDs and metadata without a database upgrade. Version 3 JSON backups retain the hierarchy. Version 2 backups import as flat folders. Import matches existing folder paths, remaps conflicting IDs, and repairs missing, circular, or over-depth parent links while retaining valid products and prices. Products whose folders cannot be restored remain ungrouped on a fresh profile. Older builds can read the basic v3 records as flat folders and ignore the hierarchy.

## Sorting products in folders

Use **Sort** above a folder’s direct product list. Each named folder has its own choice, including subfolders at all six levels. The folder tree and the collection-wide Products filters keep their existing behavior. The group chart’s product chooser uses the folder’s selected sort when you choose a mode other than Default order. Its search, selection, and chart series keep their scopes.

| Sort option | How products are ordered |
| --- | --- |
| Default order | Most recently updated first, as before. |
| Name: A–Z / Z–A | Language-aware alphabetical order with embedded numbers in numeric order. |
| Price: low to high / high to low | Current verified tracked price, including the last verified price for an unavailable item. |
| Largest price decrease / increase | The percentage change shown on product rows. The reference is the latest tracked price at or before 30 days ago, or the earliest retained price if at least one day of history exists. Each mode ranks changes in the selected direction. |
| Date added: newest / oldest first | The recorded creation date. |
| Recently / least recently checked | The most recent successful check. |
| Marketplace | AliExpress, Ozon, Wildberries, then Yandex Market, using the same identity checks as the marketplace badges. |

Price modes order products within currency and tracked quote type. Card and Yandex Pay quotes have their own groups. Pay quotes have no price-change rank because the historical points do not identify their quote type. Missing values and unknown marketplaces go last. Equal values use the stable product ID in either direction. A background check can update the order of an open folder once focus or pointer interaction leaves the product list.

The optional `sortMode` field lives on the folder record. Rename and Move preserve it, and Delete archives it with the folder for Undo. Version 3 JSON backups carry it with the folder. Older backups and invalid sort values use Default order. Import preserves an existing explicit choice when it matches a folder. Manual ordering is a future enhancement that would require storing per-product positions and adding keyboard-accessible move controls.

## Tests

Dev-only, in `tests/`. They launch a real Chromium with the unpacked extension and serve saved marketplace pages from a local HTTPS server.

```bash
cd tests && npm install
node parsers.mjs
node availability-flow.mjs
node price-integrity.mjs
node currency-integrity.mjs
node privacy-copy.mjs
node rate-logic.mjs
node hotfix.mjs
node background-checking.mjs
node retry-failed.mjs
node nested-folders.mjs
node marketplace-badges.mjs
node savings-panel.mjs
node folder-sorting.mjs
node notifications.mjs
node aliexpress.mjs
node shared-history.mjs
node tab-gestures.mjs
node popup-resize.mjs
node ui.mjs
node demo-gif.mjs      # re-records docs/demo.gif with seeded demo data (needs ffmpeg)
node readme-shots.mjs  # re-records the welcome and Settings screenshots
```

The tests use saved and synthetic marketplace responses.

### Notification delivery

The worker saves alert events with the verified price commit and uses the same event ID for each delivery attempt. Unclaimed alerts resume on worker startup. The worker marks an alert as attempted before calling Chrome. A failure or interruption after that mark can leave an alert undelivered, and the worker skips a second attempt because Chrome and IndexedDB cannot commit together.

The digest queue keeps up to 100 entries. Notification records are retained for 30 days, up to 1,000 entries per profile. Existing queued digest entries migrate into the same queue during the upgrade.

### Recovering earlier price history

Older history points contain the price, timestamp, price kind, and a general source label. Those fields cannot distinguish an extraction error from a genuine sale or increase. A separate recovery tool could preserve an untouched export and mark individual points excluded in a working copy after user review against evidence for the same product, variant, date, and price kind. It could then recompute statistics from that copy and let users restore excluded points.

## Contributing

Pull requests are welcome. For larger changes, open an issue first so we can talk through the idea. Ideas and bug reports are welcome in the [issues](../../issues).

## Author

Built by Abhishek Dey (Cleo). More at [deyintelligence.com](https://deyintelligence.com) and [github.com/dev-kleo](https://github.com/dev-kleo).

## License

MIT. See [LICENSE](LICENSE). The bundled Inter font is under the SIL Open Font License (`assets/fonts/Inter-OFL.txt`).
