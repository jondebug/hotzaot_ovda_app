# הקרן המשפחתית — Family Shared Fund

A single-page web app for tracking shared finances across three couples (איתי ויסמין, ניר ואופרי, הילה ויונתן). Each couple is entitled to exactly one third of the pool's net profit; the app computes who is owed what and suggests minimal settle-up transfers.

## Run

Serve this directory over HTTPS or localhost, for example with `python3 -m http.server --bind 127.0.0.1`. No build step is needed.

```sh
open index.html
```

Transactions sync through Firebase Realtime Database and are cached locally under `familyFund.v2`. Development uses the configured live database unless you change the configuration.

## Family documents

The document library has two folders with separate counts and search. Transaction attachments appear in receipts and expense files. Existing standalone files appear in family documents. Direct uploads go to the selected folder. The folder choice is encrypted with the metadata.

Select a receipt when creating or editing a transaction, or upload a standalone document. No setup or code is needed. Supported extensions are PDF, JPG, JPEG, PNG, DOCX and XLSX, up to 8 MiB each.

Each file and its metadata are encrypted in the browser with a fresh AES-GCM key. The sending browser stores a non-exportable key in IndexedDB. The database receives encrypted data and an RSA-OAEP wrapped key for owner recovery. To read uploads from another device, select the owner recovery file in the documents section on a trusted device. Keep the recovery file private and backed up outside the repository. The site uses it in memory until closed or refreshed. Old v1 documents remain accessible with their original folder codes.

The database still allows unauthenticated writes. Keep originals because someone could delete, replace or submit files. Only open files you trust. Transaction details remain outside document encryption.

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
