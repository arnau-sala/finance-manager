# Apple Pay Shortcuts API

This document describes the private, bearer-token API used by an iOS Shortcut to list expense categories and record a confirmed expense. The Shortcut is responsible for reading Apple Wallet input, asking the user to fill in missing values, showing a final confirmation, and displaying the result.

## Production Setup

The production API base URL is:

```text
https://financemanager-api.vercel.app
```

The integration is restricted to one existing Finance Manager account. In the API project's Vercel environment variables, set `SHORTCUTS_ALLOWED_USER_ID` to that account's existing user ID. Do not put the user's email, ID, or a token in this repository. Apply the additive Prisma migration to production before deploying the API code, then deploy the API and web changes.

In the PWA, open **Profile → Apple Pay Shortcuts → Create token**. The full token is returned once and is not stored in plaintext. Save it in a private Shortcuts variable or password manager. Replacing the token invalidates the previous token immediately; revocation is immediate too. Tokens expire after 365 days.

Only the two `/shortcuts/v1` endpoints below accept this bearer token. It cannot be used with the regular session-authenticated API. A user can have one active token at a time.

## Authentication And Request Rules

Send the token in this exact header:

```http
Authorization: Bearer fm_shortcuts_<token-secret>
```

Do not send the token in a URL, query parameter, or request body. The raw token is 32 random bytes encoded as base64url and prefixed with `fm_shortcuts_`; the database stores only its SHA-256 hash. The token is tied to the allowlisted account, checked for approval and expiry on every call, and records its last-use time.

Requests from Shortcuts do not need a browser session or cookie. Native HTTP actions should omit the `Origin` header. The API does not enable cross-origin browser access for this integration; mutating requests that provide a disallowed `Origin` or cross-site fetch metadata are rejected by the existing origin protection.
All responses from these routes use `Cache-Control: private, no-store`.

Use `Accept: application/json`; for POST requests also send `Content-Type: application/json` and an `Idempotency-Key` header. Amounts use a dot decimal separator, such as `12.34`. The amount is always positive; this endpoint always creates an `EXPENSE`.

## List Expense Categories

```http
GET /shortcuts/v1/categories
Authorization: Bearer fm_shortcuts_<token-secret>
Accept: application/json
```

The response contains only expense categories. `favorites` contains the six most-used categories for this account, ordered by usage count descending and then name. Usage counts include individual expenses and transaction groups. `otherCategories` contains the remaining expense categories. `Other` is an ordinary category name and is not the same thing as the `otherCategories` collection.

Example response (IDs and names below are illustrative):

```json
{
  "success": true,
  "message": "Expense categories loaded",
  "categories": {
    "favorites": [
      { "id": "category-id-1", "name": "Groceries", "type": "EXPENSE", "usageCount": 42 },
      { "id": "category-id-2", "name": "Dining", "type": "EXPENSE", "usageCount": 31 }
    ],
    "otherCategories": [
      { "id": "category-id-3", "name": "Transport", "type": "EXPENSE", "usageCount": 9 }
    ]
  }
}
```

Use each category's `id` in the expense request and `name` as its visible label. The endpoint returns the full list; the example is shortened.

## Record An Expense

```http
POST /shortcuts/v1/expenses
Authorization: Bearer fm_shortcuts_<token-secret>
Content-Type: application/json
Accept: application/json
Idempotency-Key: <stable-unique-key>
```

Request body:

```json
{
  "categoryId": "category-id-from-categories-response",
  "description": "Coffee shop",
  "amount": "4.50",
  "currency": "EUR",
  "date": "2026-12-27"
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `categoryId` | Yes | Existing category whose type is `EXPENSE`. |
| `description` | Yes | Trimmed, non-empty string, maximum 50 characters. The Shortcut can prefill it with the merchant and let the user edit it. |
| `amount` | Yes | Positive decimal number/string, at most two fractional digits, maximum 21,474,836.47. Also accepts leading-decimal input such as `,49` or `.49` as `0.49`, and Wallet-style strings such as `12,34 €`, `$12.34`, `1.234,56 €`, and `1,234.56`. |
| `currency` | Conditional | `EUR` or `USD`. May be omitted when `amount` includes `€` or `$`; otherwise it is required. A supplied currency must match a symbol in `amount`. USD expenses use the existing wallet cost-basis ledger and can be rejected if the wallet has insufficient funds. |
| `date` | No | Calendar date in `YYYY-MM-DD` format. Defaults to the API's current date if omitted. |

The `date` is stored as a calendar date with no time or timezone. When the
Shortcut gets a timestamp from Wallet, format it as the device-local date before
sending it. For USD responses, `originalAmount` is the visible dollar amount;
`amount` and `baseAmount` are the EUR accounting basis used by the app. For EUR,
`amount` is the visible amount and `originalAmount` is equal to it.

Success response (`201` for a new expense):

```json
{
  "success": true,
  "message": "Expense recorded for @arnausaala",
  "account": { "username": "arnausaala" },
  "transaction": {
    "id": "transaction-id",
    "type": "EXPENSE",
    "categoryId": "category-id-from-categories-response",
    "category": { "id": "category-id-from-categories-response", "name": "Dining", "type": "EXPENSE" },
    "amount": "4.50",
    "currency": "EUR",
    "originalAmount": "4.50",
    "baseAmount": "4.50",
    "exchangeRateBasePerUsd": null,
    "description": "Coffee shop",
    "date": "2026-12-27",
    "createdAt": "2026-12-27T15:30:00.000Z"
  }
}
```

Use the top-level `success` boolean to confirm recording. The response message includes the account username when one is set.

## Idempotency

Create one random key for a confirmed expense and reuse that same key for every retry of that expense. Do not generate a new key just because the network timed out. Keys are scoped to the account and retained for 24 hours.

- Same key and same normalized request: the server returns `200`, the original transaction response, and `idempotentReplay: true`; no second expense is created.
- Same key with different request details: the server returns `409` with `IDEMPOTENCY_CONFLICT`.
- After 24 hours, a key can expire and be reused. A Shortcut should still use a fresh UUID for each newly confirmed payment.

This protects against network retries; it cannot recognize two separate user confirmations that use different keys.

## Error Responses

Errors use this shape:

```json
{
  "success": false,
  "message": "Choose an existing expense category",
  "error": { "code": "CATEGORY_INVALID" }
}
```

| HTTP | `error.code` | Meaning |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Missing/invalid field; `error.details` contains field-level messages. Includes invalid, zero, negative, or over-precision amounts. |
| `400` | `CATEGORY_INVALID` | Category does not exist or is not an expense category. |
| `400` | `IDEMPOTENCY_KEY_REQUIRED` | Missing or invalid idempotency header. |
| `401` | `INVALID_TOKEN` | Token is invalid, expired, or revoked. |
| `409` | `IDEMPOTENCY_CONFLICT` | The key was already used with different request details. |
| `409` | `INSUFFICIENT_USD_BALANCE` | USD wallet cannot cover this expense at its available cost basis. |
| `403` | `ORIGIN_NOT_ALLOWED` | Existing origin protection rejected a supplied browser origin. Native Shortcuts requests should omit `Origin`. |
| `429` | `RATE_LIMITED` | Rate limit exceeded; `error.retryAfter` provides the retry hint. |
| `500` | `INTERNAL_ERROR` | The server could not complete the request. The expense transaction is rolled back. |

The categories endpoint returns `401 INVALID_TOKEN` for an invalid, expired, or revoked token and `500 INTERNAL_ERROR` for an unexpected server failure.

## cURL Examples

Set the token without putting it into shell history:

```bash
read -s -p "Shortcut token: " SHORTCUTS_TOKEN
export SHORTCUTS_TOKEN
echo
```

Check authentication and retrieve categories:

```bash
curl --fail-with-body --silent --show-error \
  "https://financemanager-api.vercel.app/shortcuts/v1/categories" \
  -H "Accept: application/json" \
  -H "Authorization: Bearer ${SHORTCUTS_TOKEN}"
```

Create a test expense of `0.01 EUR`. Replace the category ID with one returned by the previous request. Use a new key for a new test; reuse it only when retrying this exact request.

```bash
export CATEGORY_ID="category-id-from-categories-response"
export IDEMPOTENCY_KEY="$(uuidgen)"

curl --include --fail-with-body --silent --show-error \
  "https://financemanager-api.vercel.app/shortcuts/v1/expenses" \
  -H "Accept: application/json" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${SHORTCUTS_TOKEN}" \
  -H "Idempotency-Key: ${IDEMPOTENCY_KEY}" \
  --data "{\"categoryId\":\"${CATEGORY_ID}\",\"description\":\"Shortcut test\",\"amount\":\"0.01\",\"currency\":\"EUR\"}"
```

The response is successful only when its JSON has `"success": true`. Remove the test expense from the PWA afterward if you do not want it in your records.

## Build The Personal Automation In Shortcuts

Apple Shortcuts does not import a plain text script as an executable automation. The following is the exact native action recipe; create it on the iPhone once, then select it as the Wallet/Transaction automation.

### Trigger

1. Open **Shortcuts → Automation → +**. Choose **Transaction** (called **Wallet** in some iOS versions).
2. Select the imagin card. Leave transaction category and merchant filters unrestricted unless you intentionally want to skip payments. Choose **Run Immediately** (or the equivalent automatic-run option), then create a blank automation.
3. For the incoming transaction variable, select **Shortcut Input → Amount** and **Shortcut Input → Merchant**. If you want to verify which card fired it, also read **Card or Pass**.

Apple's documentation confirms the card-tap transaction trigger; third-party implementation guides show the Amount, Merchant, and Card or Pass properties exposed through Shortcut Input. Availability can vary by payment and iOS version, so the actions below keep manual fallbacks.

### Actions

1. Add **Get Contents of URL** for `https://financemanager-api.vercel.app/shortcuts/v1/categories`, method **GET**, with headers:

   ```text
   Accept: application/json
   Authorization: Bearer <paste-the-complete-token-from-profile>
   ```

2. From its JSON result, get `categories`, then `favorites`. Repeat through each favorite dictionary, get its `name`, and add those names to a list. Use **Choose from List** for the quick picks. Add a separate **Choose from Menu** branch named **See all categories**; in that branch repeat the same steps with `categories.otherCategories`.
3. Once a category name is selected, repeat through the chosen category dictionaries and compare each `name` to the selection. Get the matching dictionary's `id` and save it as `SelectedCategoryID`. Expense category names are unique, so the name maps to one ID.
4. Add a **Text** action containing the **Shortcut Input → Amount** property. Use this text as the request `amount`; the API understands comma/dot decimal and the `€`/`$` symbols. If Wallet did not provide an amount, use **Ask for Input** (Number or Text) instead. If the amount text has no currency symbol, show a **Choose from Menu** with **EUR** and **USD** and send the selected currency. If it includes `€` or `$`, the API infers the currency and no currency menu is required.
5. Add **Ask for Input** (Text) for the description. Set its default answer to **Shortcut Input → Merchant** when available; otherwise leave the default blank. This keeps the merchant prefilled but editable.
6. Add **Current Date**, then **Format Date** with custom format `yyyy-MM-dd`. Use the formatted value as `date`; this is the phone's local calendar date, not a claim that Wallet supplied the settlement date.
7. Build a **Dictionary** with `categoryId` = `SelectedCategoryID`, `description` = the Ask for Input result, `amount` = the Amount text (or manual value), `date` = the formatted date, and `currency` only when explicitly selected. The API always creates an expense.
8. Before any POST, show a **Choose from Menu** with **Add expense** and **Cancel**. The menu prompt should show merchant/description, amount, currency, date, and category. Put all POST actions only inside **Add expense**; leave the Cancel branch empty or end the shortcut.
9. Inside **Add expense**, use **Generate UUID** once and store it as `IdempotencyKey`. Add **Get Contents of URL** for `https://financemanager-api.vercel.app/shortcuts/v1/expenses`, method **POST**, request body **JSON** = the Dictionary above, with headers:

   ```text
   Accept: application/json
   Content-Type: application/json
   Authorization: Bearer <paste-the-complete-token-from-profile>
   Idempotency-Key: <IdempotencyKey>
   ```

10. Read the returned `success` value. If true, read `message` and show it as a notification; it identifies `@arnausaala` when the account username is available. If false, show `message` and do not display a success notification. A network timeout is ambiguous: retry with the same `IdempotencyKey` and identical Dictionary. A new UUID means a new expense by design.

For the least friction, ask for a category on every run, keep the merchant as the editable description default, and request amount/currency manually only when Wallet input is missing or ambiguous. Do not send card numbers or other payment credentials; Shortcuts needs only the merchant, amount, and selected category.

When entering the authorization header in Shortcuts, paste the entire one-time token copied from Profile, including its `fm_shortcuts_` prefix, after `Bearer `. Do not type the prefix a second time.

The API intentionally does not interpret the Apple Wallet input object or make assumptions about payment settlement; it accepts the extracted amount text after Shortcuts places it in the request body. The Shortcut provides the editable confirmation step before calling the API.
