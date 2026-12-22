# Deal Score

A 0-100 figure on every Product (`dealScore` on `GET /api/products/:slug` and on each Product of a Research Report). Implementation: `src/services/deal-score.service.js`. Keep this document and that file in step; `tests/api/deal-score.test.js` holds the worked examples.

`dealScore` is `null` when any input is missing. Nothing is estimated or defaulted.

```
score = round(0.50 * price + 0.35 * sentiment + 0.15 * availability)
```

Each input is 0-100. The payload lists them as `components` (`key`, `label`, `weight`, `value`, `detail`) next to `value` and a plain-text `explanation`.

## Price (50%)

Against the Product's price history (`price_history`) over the last 90 days.

- Per check (one `checked_at`), the best price is the lowest price among in-stock/pre-order rows (any row if all are out of stock).
- `average` = mean of those per-check best prices. `current` = lowest price among the current Offers (same rule).
- `price = clamp(50 + (average - current) / average * 100 * 5, 0, 100)`: equal to the average scores 50; 10% below scores 100; 10% above scores 0.
- Needs at least 2 checks in the window and at least one current Offer, otherwise there is no score.

## Review sentiment (35%)

From the latest Research Report that recommends the Product (its stored confidence, pros and cons).

- `base`: confidence high 80, medium 60, low 40.
- `balance = (pros - cons) / (pros + cons)`; `sentiment = clamp(base + 20 * balance, 0, 100)`.
- No report, or a report with no pros and no cons, means no score.

## Availability (15%)

Of the best-available current Offer: in stock 100, pre-order 50, out of stock 0. No Offers means no score.

## Worked example

Best prices 1196.99 then 996.99 (average 1096.99, current 996.99): price 96. Confidence high, 1 pro, 1 con: sentiment 80. In stock: 100. Score = 48 + 28 + 15 = 91 (rounded from 90.79).

## Public counts

`GET /api/counts` returns `{ reportsCompleted, sourcesAnalysed, productsTracked }`: completed Queries, stored sources, and Products. All are counted from the database.
