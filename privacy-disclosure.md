# 3.0.1 privacy policy and submission checklist

**Publisher action required before release.** This is a draft. The client cannot verify cloud logs, storage location, retention or deletion procedures. Replace the current public landing-page link with a direct working policy link. Fill in the outstanding operational facts below and publish the policy in both languages before certifying.

## Privacy policy draft · English

Price Tracker reads supported product pages to identify the product and selected offer, show prices and availability, build charts and send alerts. It stores product URLs, names, images or image links, price records, alert state and folders in your Chrome profile. Saved data can persist until you remove it or uninstall the extension. Exported backups remain wherever you save them. Chrome may sync preferences, including your sharing choice, between browsers. Marketplace checks request product pages and can use your existing marketplace session. Loading thumbnails contacts image hosts. The extension does not request access to the browser’s general history or cookie database.

The review link opens the Chrome Web Store. Telegram and VK sharing links share the extension listing. Chrome may open a fixed Yandex Forms feedback link on uninstall. These external sites receive normal browser requests and any information you enter there.

**Optional shared charts.** Sharing is off by default. If you enable Share prices during onboarding or in Settings, verified public prices from pages you open and from background checks can be added to shared history visible to other users. Our Yandex Cloud function receives the marketplace, product identifier (which may identify an AliExpress variant) and price in rubles. To retrieve a shared chart, the extension sends the marketplace and product identifier. This can reveal products you view or track. Shared-history requests omit cookies and referrers and do not include your account, the page URL, the title or a copy of your list. The service can see your IP address and request time.

Disable Share prices in Settings to stop new shared-history requests. A pending request may finish. This does not erase prior contributions. The browser reuses cached chart data for up to three hours. Expiration for reuse does not guarantee deletion.

## Проект политики конфиденциальности · Русский

Расширение считывает сведения со страниц поддерживаемых магазинов, чтобы определить товар и выбранный вариант, показать цену и наличие, построить графики и отправить уведомления. Адреса и названия товаров, изображения или ссылки на них, история цен, данные уведомлений и папки сохраняются в профиле Chrome до удаления данных или расширения. Резервные копии остаются там, где вы их сохранили. Chrome может синхронизировать настройки, включая согласие на обмен ценами. При проверке расширение обращается к магазину и может использовать текущую сессию. Загрузка миниатюр требует обращения к сайтам с изображениями. Расширение не запрашивает доступ ко всей истории браузера или базе файлов cookie.

Ссылка для отзыва открывает Chrome Web Store. Ссылки Telegram и VK позволяют поделиться страницей расширения. После удаления Chrome может открыть форму обратной связи на Яндекс Формах. Эти сайты получают обычные запросы браузера и сведения, которые вы сами укажете.

**Общая история цен** выключена по умолчанию. Если включить «Делиться ценами» при первом запуске или в настройках, подтверждённые публичные цены с открытых страниц и при фоновых проверках могут стать частью общей истории, доступной другим пользователям. Наша функция в Yandex Cloud получает название магазина, ID товара (в том числе варианта AliExpress) и цену в рублях. Для запроса общего графика передаются магазин и ID товара. По этим данным можно определить, какие товары вы просматриваете или отслеживаете. Запросы к сервису общей истории не содержат cookie, адреса исходной страницы, данных аккаунта, названия товара или копии списка. Сервис видит IP-адрес и время запроса.

Отключите «Делиться ценами» в настройках, чтобы прекратить новые запросы. Начатый запрос может завершиться. Ранее переданные записи при этом не удаляются. Сохранённые в браузере данные общего графика могут использоваться повторно до трёх часов. Истечение этого срока не гарантирует удаление данных.

## Privacy Practices dashboard

- [ ] Replace both descriptions using [store-description.md](store-description.md). Remove any fifth marketplace claim from copy and artwork. Describe automatic checks and optional shared history prominently.
- [ ] Single purpose — “Track selected products on Ozon, Wildberries, Yandex Market and AliExpress.ru, show price history and notify users of price and availability changes.”
- [ ] Justify `alarms` for scheduled checks, `notifications` for alerts, `storage` for preferences, consent, checking state and chart cache, `scripting` for product extraction on authorized pages, and `offscreen` for parsing marketplace HTML without a visible tab.
- [ ] Host justification — “Read product identity, selected offer, price and availability on Ozon, Wildberries and Yandex Market. AliExpress.ru access is optional and requested when the user enables it.” No remote executable code.
- [ ] Replace the no-collection declaration. Select **Web history** for product identifiers revealing viewed or checked items and **Website content** for prices. Verify any additional categories for IP logs, identifiers or derived location with the operator before submitting. State the sole purpose of the contribution service is shared product price history.
- [ ] Confirm the operator, hosting and subprocessors, IP and request logging, quote and backup retention periods, access, deletion process and privacy contact. Add those facts to both policy texts. Check the public URL without signing in.
- [ ] Verify and certify no sale or transfers outside permitted cases, no unrelated use and no credit decisions. Only after confirmation, publish on the homepage or one click away per the [User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) “Price Tracker’s use and transfer of user data comply with the Chrome Web Store User Data Policy, including the Limited Use requirements.” Include the Russian equivalent “Использование и передача данных пользователей в Price Tracker соответствуют правилам Chrome Web Store в отношении данных пользователей, включая требования об ограниченном использовании.”
- [ ] Recheck Google’s [disclosure rules](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements), [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use), [permissions](https://developer.chrome.com/docs/webstore/program-policies/permissions) and [Privacy Practices dashboard](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy). Confirm any additional consent or disclosure obligations for existing users.

## Technical evidence

See `assets/background.js` functions SHON, SHKEY, SHP, SHFETCH and SHGET. Destination is `https://functions.yandexcloud.net/d4er8jpm5j2k2ugmb2e5`. POST fields are `store`, `product_id`, `price`. GET uses `store` and `product_id`. An unchanged contribution has a six-hour throttle. Ozon Card and Yandex Pay prices are excluded. Server logs and database retention cannot be inferred from these client settings.
