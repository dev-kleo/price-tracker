# Chrome Web Store description draft (v3.0.1)

## Русский

Трекер цен для Ozon, Wildberries, Яндекс Маркета и AliExpress: отслеживание цен на товары, история и график цены, уведомления о снижении цены и о новом минимуме. Ваш список товаров хранится только в вашем браузере.

Откройте страницу товара, нажмите «Отслеживать цену», и расширение само проверит цену в фоне и сообщит, когда она упадёт. Без регистрации и аккаунта. Опция «Делиться ценами» выключена, пока вы сами её не включите.

ЧТО НОВОГО В ВЕРСИИ 3.0.1
• Улучшено распознавание цен на Ozon и поиск цены выбранного товара на Wildberries. При ошибке последняя подтверждённая цена, наличие и история сохраняются.
• Фоновые проверки используют неактивную вкладку, если для подтверждения цены требуется отрисованная страница. В Настройках можно запретить такие вкладки; ранее сохранённый выбор сохраняется.
• Средний щелчок по миниатюре открывает товар в одной неактивной вкладке и оставляет список открытым.
• Уточнено согласие на обмен ценами: он выключен до явного включения; при включённом обмене подтверждённая публичная цена может отправляться и после фоновой проверки.
• Новые разрешения не требуются. Товары, папки и настройки сохраняются.

МАГАЗИНЫ
• Ozon
• Wildberries
• Яндекс Маркет
• AliExpress Россия (по желанию: доступ к сайту браузер запросит только когда вы нажмёте «Включить AliExpress»)

ЦЕНЫ И ГРАФИКИ
• История цены по каждому товару с графиком за 30, 90 дней или всё время.
• Наведите курсор на график и увидите точную дату и цену.
• Пунктирная линия минимума, отметка текущей цены, строки «Вы экономите» и «Максимум за 90 дней».
• Плашка «Минимум за 60 дней» показывается только когда история действительно охватывает 60 дней и цена самая низкая за этот срок.
• Карточка «Сэкономили за 30 дней» считается по вашей сохранённой истории и скрыта, если экономии нет.
• Цена по карте Ozon и обычная цена показываются раздельно; обычную можно скрыть.
• Яндекс Маркет: цена с Яндекс Пэй, старая цена и промокод.

УВЕДОМЛЕНИЯ О СНИЖЕНИИ ЦЕНЫ
• «Уведомить, если ниже…»: целевая цена для каждого товара.
• Уведомления о снижении цены на заданный процент, о новом минимуме и о возвращении товара в наличие.
• Режим ежедневной сводки вместо отдельных уведомлений.

AliExpress
• Отслеживается цена выбранного варианта (цвет, размер): у каждого варианта своя история.
• Записывается только публичная цена со страницы, без купонов и персональных скидок.

ПАПКИ И ГРАФИК ГРУППЫ
• Раскладывайте товары по папкам и смотрите цены всей папки на одном графике.
• Поиск по названию или ID, «Найдено K из N», «Выбрать найденные», «Только найденные», «Только выбранные».
• Режим «На весь экран» и нормализация в процентах для сравнения товаров с разной ценой.

НЕТ В НАЛИЧИИ
• Товар, которого нет в наличии, помечается «Нет в наличии» и не показывает старую цену как текущую. Последняя цена остаётся серой, с датой.
• Статус ставится только по явным признакам магазина и после двух проверок подряд. Сбой загрузки страницы считается ошибкой, а не отсутствием товара.
• Когда цена снова появляется, отслеживание возобновляется автоматически.

ИНТЕРФЕЙС И УДОБСТВО
• Спокойный, быстрый дизайн: крупный список товаров, плавные переходы, свайп назад.
• Фильтр «Все / Снизились / Нет в наличии / Ошибки» со счётчиками.
• Светлая и тёмная тема (по системе или вручную). Поддержка режимов «уменьшить движение», «уменьшить прозрачность» и повышенной контрастности.
• Работа с клавиатуры, видимые рамки фокуса, подписи у всех кнопок.
• Окно расширения можно растягивать мышью, размер запоминается.
• Баннер, если магазин показывает проверку (капчу) и цены временно не обновляются.
• Экспорт и импорт всех данных в файл JSON.
• Русский и английский язык.

ДЕЛИТЬСЯ ЦЕНАМИ (по желанию)
• Выключено, пока вы сами не включите «Делиться ценами» на приветственной странице или в Настройках.
• Если включить, после подтверждения наличия и публичной цены на открытой странице товара или во время фоновой проверки расширение отправляет на сервер только магазин (ozon, wb, ym, ali), ID товара и цену в рублях. На графике показывается история, собранная другими. Время записи добавляет сервер. Не отправляются ваш список товаров, адреса страниц, аккаунт, имя, история браузера и другие личные данные. IP-адрес сервер получает, но не сохраняет. Цена по карте Ozon и с Яндекс Пэй не отправляется.
• Данные хранятся в Yandex Cloud (YDB), Россия, используются для показа истории цен других пользователей и улучшения отслеживания цен, не продаются и не используются для рекламы.
• Выключается в любой момент: новые запросы прекращаются, уже начатый запрос может завершиться. Ранее отправленные цены анонимны и не связаны с вами, поэтому удалить их по отдельности нельзя.

ПРИВАТНОСТЬ
• Ваши товары, папки, история и настройки хранятся локально в браузере. Они не отправляются, кроме трёх значений (магазин, ID товара, цена), если вы включили «Делиться ценами».
• Разрешения нужны только для работы: фоновые проверки (alarms), уведомления, хранение данных и чтение страниц Ozon, Wildberries и Яндекс Маркета. Доступ к страницам AliExpress запрашивается отдельно и только по вашему действию.
• Расширение не связано с Ozon, Wildberries, Яндекс Маркетом и AliExpress.

Нашли ошибку или не хватает функции? Напишите отзыв, мы читаем каждый.

---

## English

Price tracker for Ozon, Wildberries, Yandex Market and AliExpress: track product prices, see price history and charts, and get price-drop alerts and new-low notifications. Your product list stays in your browser.

Open a product page, press "Track price", and the extension checks the price in the background and tells you when it drops. No account, no sign-up. "Share prices" stays off until you turn it on.

WHAT'S NEW IN VERSION 3.0.1
• Ozon price recognition and Wildberries selected-product price matching were updated. If a check fails, the last verified price, availability, and history are preserved.
• Background checks use an inactive tab when a rendered page is needed to verify a price. Settings can prohibit checking tabs, and an existing saved preference is preserved.
• Middle-click a product thumbnail to open one inactive marketplace tab and keep the product list open.
• The price-sharing consent now clearly says sharing is off until explicitly enabled and that a verified public price may also be shared after a background check.
• No new permissions are required. Products, folders, and settings are preserved.

STORES
• Ozon
• Wildberries
• Yandex Market
• AliExpress Russia (optional: the browser asks for access to the site only when you press "Enable AliExpress")

PRICES AND CHARTS
• Price history for every product with a 30-day, 90-day or all-time chart.
• Hover the chart to see the exact date and price.
• A dashed low-price line, a marker for the current price, "You save" and "90-day high" rows.
• The "60-day low" badge appears only when the history really covers 60 days and the price is the lowest in that period.
• A "Saved in the last 30 days" card calculated from your own stored history, hidden when there is nothing saved.
• Ozon card price and regular price are shown separately; the regular price can be hidden.
• Yandex Market: Yandex Pay price, old price and promo code.

PRICE DROP ALERTS
• "Notify me below…": a target price for each product.
• Alerts for a price drop by a chosen percentage, for a new low, and when a product is back in stock.
• Daily digest mode instead of separate notifications.

ALIEXPRESS
• The price of the selected variant (color, size) is tracked; each variant has its own history.
• Only the public price shown on the page is recorded, never coupon or account-specific amounts.

FOLDERS AND GROUP CHART
• Organize products into folders and see the whole folder on one chart.
• Search by name or ID, "Found K of N", "Select matching", "Only matching", "Only selected".
• Fullscreen mode and percent normalization to compare products at different prices.

UNAVAILABLE PRODUCTS
• A product that is out of stock is marked "Unavailable" and never shows its old price as current. The last price stays grey with the date.
• The status is set only from explicit marketplace signals and after two checks in a row. A page that fails to load is an error, not "unavailable".
• When a price appears again, tracking resumes automatically.

DESIGN AND CONVENIENCE
• Calm, fast interface: a large product list, smooth transitions, swipe back.
• Filter "All / Dropped / Unavailable / Errors" with counts.
• Light and dark theme (follows the system or set manually). Supports reduced motion, reduced transparency and high contrast.
• Keyboard navigation, visible focus rings, labels on every button.
• Resize the popup with the mouse; the size is remembered.
• A banner when a store shows a bot check (captcha) and prices cannot refresh for now.
• Export and import all data as JSON.
• Russian and English.

SHARE PRICES (optional)
• Off until you turn on "Share prices", on the welcome page or in Settings.
• When on, after a product page visit or a background check confirms an in-stock public price, the extension sends our server only the store (ozon, wb, ym, ali), product ID and price in rubles. The chart shows price history collected from others. The server adds the record time. Your product list, page addresses, account, name, browsing history and other personal data are not sent. The server receives your IP address but does not store it. The Ozon card price and Yandex Pay price are not sent.
• Data is stored in Yandex Cloud (YDB), Russia, used to show price history from other users and to improve price tracking, and is not sold or used for ads.
• You can turn it off at any time: new requests stop, though a request already in progress may finish. Prices already shared are anonymous and not linked to you, so they cannot be deleted individually.

PRIVACY
• Your products, folders, history and settings are stored locally in your browser. They are not sent, except the three values (store, product ID, price) if you turned on "Share prices".
• Permissions are used only to work: background checks (alarms), notifications, storage, and access to Ozon, Wildberries and Yandex Market pages. AliExpress page access is requested separately and only when you ask for it.
• Not affiliated with Ozon, Wildberries, Yandex Market or AliExpress.

Found a bug or missing a feature? Leave a review, we read every one.
