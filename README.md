# הקרן המשפחתית — Family Shared Fund

A single-page web app for tracking shared finances across three couples (איתי ויסמין, ניר ואופרי, הילה ויונתן). Each couple is entitled to exactly one third of the pool's net profit; the app computes who is owed what and suggests minimal settle-up transfers.

## Run

Serve this directory over HTTPS or localhost, for example with `python3 -m http.server --bind 127.0.0.1`. No build step is needed.

```sh
open index.html
```

Transactions sync through Firebase Realtime Database and are cached locally under `familyFund.v2`. Development uses the configured live database unless you change the configuration.

## Family documents

Open the private family link on a trusted device to remember the folder in this browser until locked. Copy the private link from טפסים ומסמכים to share access privately. The URL fragment contains the decryption key. For a separate folder, create one manually. Save the generated code and share it privately with the family. Enter that same code on other devices. A manually entered code stays in session storage until you lock the folder or end the browser session. Losing it means losing access.

Upload a general document or attach one file each time you add or edit a transaction. Download from history or the folder. Supported extensions are PDF, JPG, JPEG, PNG, DOCX and XLSX, up to 8 MiB each. Only open files you trust.

The browser encrypts file contents and metadata with AES-GCM under a random 128-bit family code. Firebase stores the encrypted index and file data separately under `familyFiles/v1`. The app has no login. The code protects file confidentiality but the database permits unauthenticated writes. Anyone with database access could delete or corrupt files. Use independent backups and configure authenticated family-only access before relying on this for sensitive records.

JSON export, import and clear apply only to transactions. Receipts link by transaction ID and remain in the folder after a transaction is removed. Delete files individually in the folder.

## Features

- **Analytics** — filter by year, compare monthly income and expenses, see who paid and review the five largest expenses. Transfers are excluded.
- **CSV** — download all transactions from History regardless of filters, with separate income, expense and transfer columns. UTF-8 with BOM for Excel.
- **Dashboard** — total profit, total income, total expenses, share per couple
- **Balance Board** — per-couple balance with status (מקבל/חייב/מאוזן)
- **Settle-up** — greedy suggestions: most-negative pays most-positive
- **Transactions** — add / edit / delete shared income, shared expenses, and transfers
- **History** — searchable, filterable by type and couple
- **Export / Import** — JSON backup so data can survive a cleared cache or move between devices
- **Clear All** — destructive action gated by a typed-confirmation modal

## Math

```
totalProfit       = Σ income − Σ expenses
targetPerCouple   = totalProfit / 3
balance(couple)   = targetPerCouple
                  − (income_received − expenses_paid)
                  + (transfers_paid  − transfers_received)
```

Sign convention: **positive** = the couple is owed by the pool, **negative** = the couple owes the pool. Transfers move balances toward zero without changing total profit. Sum of balances is always 0 (within floating-point tolerance).

## Tech

- HTML / Tailwind CSS (Play CDN) / [Alpine.js](https://alpinejs.dev) for reactivity
- Heebo font, Hebrew RTL layout, `Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })`
- No build step, no transpilation, no React, no dependencies to install
