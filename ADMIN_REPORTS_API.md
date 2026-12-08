# قرارداد وب‌سرویس گزارش‌های مدیریتی

این قرارداد برای پیاده‌سازی بک‌اند بخش `/admin/reports` فرانت‌اند است. تمام مسیرها باید ادمین‌محافظت‌شده باشند و از `token: Bearer <JWT>` استفاده کنند.

## پارامترهای مشترک
- `from`, `to`: تاریخ ISO-8601؛ ابتدا شامل و انتها به‌صورت exclusive محاسبه شود.
- `timezone`: پیش‌فرض `Asia/Tehran`.
- `granularity`: یکی از `day`, `week`, `month`.
- فیلترهای اختیاری `status`, `cityId`, `shopType`, `shopId`.
- جزئیات: `page` (از 1) و `perPage` (پیش‌فرض 50، سقف 200).

## 1) خلاصه و سری زمانی
`GET /api/admin/reports/summary`

پارامترها: پارامترهای مشترک، بجز صفحه‌بندی.

```json
{
  "range": { "from": "2026-01-01", "to": "2026-02-01", "timezone": "Asia/Tehran", "granularity": "day" },
  "summary": {
    "waste": { "orders": 0, "completedOrders": 0, "cancelledOrders": 0, "collectedQuantity": 0, "quantityUnit": "kg" },
    "shops": { "orders": 0, "paidOrders": 0, "cancelledOrders": 0, "itemsSold": 0, "grossAmount": 0, "deliveryAmount": 0, "discountAmount": 0, "netAmount": 0, "currency": "IRR" },
    "users": { "new": 0 },
    "shopsCreated": 0
  },
  "series": [{ "bucket": "2026-01-01", "wasteOrders": 0, "wasteQuantity": 0, "shopOrders": 0, "shopNetAmount": 0 }],
  "updatedAt": "2026-02-01T00:00:00.000Z"
}
```

## 2) گزارش پسماند
`GET /api/admin/reports/waste`

خروجی:

```json
{
  "range": { "from": "...", "to": "...", "timezone": "Asia/Tehran", "granularity": "day" },
  "summary": { "orders": 0, "completedOrders": 0, "cancelledOrders": 0, "collectedQuantity": 0, "quantityUnit": "kg" },
  "series": [{ "bucket": "...", "orders": 0, "quantity": 0 }],
  "breakdowns": {
    "statuses": [{ "key": "collected", "count": 0 }],
    "wastes": [{ "wasteId": "...", "title": "...", "quantity": 0, "unit": "kg" }],
    "cities": [{ "cityId": "...", "title": "...", "orders": 0 }]
  },
  "data": [{ "orderId": "...", "createdAt": "...", "status": "collected", "city": "...", "items": [{ "title": "...", "quantity": 0, "unit": "kg" }] }],
  "pagination": { "page": 1, "perPage": 50, "total": 0 }
}
```

## 3) گزارش فروشگاه‌ها
`GET /api/admin/reports/shops`

خروجی:

```json
{
  "range": { "from": "...", "to": "...", "timezone": "Asia/Tehran", "granularity": "day" },
  "summary": { "orders": 0, "paidOrders": 0, "cancelledOrders": 0, "itemsSold": 0, "grossAmount": 0, "deliveryAmount": 0, "discountAmount": 0, "netAmount": 0, "currency": "IRR" },
  "series": [{ "bucket": "...", "orders": 0, "netAmount": 0 }],
  "breakdowns": {
    "statuses": [{ "key": "delivered", "count": 0 }],
    "shops": [{ "shopId": "...", "shopName": "...", "shopType": "other", "orders": 0, "netAmount": 0 }],
    "paymentMethods": [{ "key": "gateway", "count": 0, "amount": 0 }]
  },
  "data": [{ "orderId": "...", "createdAt": "...", "status": "delivered", "shopId": "...", "shopName": "...", "shopType": "other", "itemsCount": 0, "itemsAmount": 0, "deliveryAmount": 0, "discountAmount": 0, "netAmount": 0, "currency": "IRR", "paymentStatus": "completed" }],
  "pagination": { "page": 1, "perPage": 50, "total": 0 }
}
```

## قواعد داده و محاسبه
- `to` exclusive باشد و bucketها در timezone درخواستی ساخته شوند.
- بازه روی `createdAt` اعمال شود؛ مبنای آمار مالی فقط سفارش‌های معتبر طبق وضعیت پرداخت تعیین‌شده توسط محصول باشد، نه قیمت فعلی کاتالوگ.
- تمام مبلغ‌ها واحد صریح واحد پول داشته باشند؛ ترجیحاً IRR (ریال) در API.
- پسماند باید quantity و unit واقعی/snapshot شده داشته باشد؛ `count` به‌تنهایی وزن نیست.
- پاسخ شامل اطلاعات هویتی/نشانی/تلفن غیرضروری نباشد.
- breakdownها و summary باید از همان فیلترها و قواعد محاسبه شوند؛ سفارش در ترکیب endpointهای آب/نان/عمومی دوباره شمرده نشود.
- برای کارایی روی `createdAt`, `status`, `shopId`, `cityId` index مناسب بگذارید. خروجی جزئیات صفحه‌بندی سروری باشد.
- پاسخ خطا از قالب استاندارد API پروژه پیروی کند؛ 401/403 برای دسترسی غیرادمین.
