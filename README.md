# AutoBillDrive (BillingPro) — Offline Billing App for Windows

A professional offline-first billing/invoice application built with Electron.js.

## ✨ Features

- **Offline-first** — All data stored locally in SQLite (works without internet)
- **Invoice Builder** — Create professional invoices with line items, tax, and discounts
- **Materials Library** — Save products/materials with prices for quick invoice filling
- **Customer Management** — Store customer details for fast invoicing
- **PDF Generation** — Beautiful, professional PDF invoices (auto-saved locally)
- **Google Drive Auto-Sync** — When internet reconnects, PDFs auto-upload to Drive
- **WhatsApp Invoice Send** — Send invoice PDFs directly to customer WhatsApp
- **Excel Import/Export** — Import customers/materials and export invoices using Excel
- **AI Invoice Review** — Claude AI reviews your invoices for completeness and suggestions
- **Dashboard** — Overview stats: revenue, paid/unpaid totals

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org) v18+ (LTS recommended)
- Windows 10/11

### Installation

```bash
# 1. Install dependencies
npm install

# 2. Run the app
npm start
```

### Build Windows Installer

```bash
npm run build
# Output: dist/BillingPro Setup x.x.x.exe
```

---

## ☁️ Google Drive Sync Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Create a new project (e.g., "BillingPro")
3. Enable **Google Drive API**
4. Go to **APIs & Services → Credentials → Create → OAuth 2.0 Client IDs**
5. Choose **Desktop App**, download the JSON credentials file
6. In BillingPro → **Drive Sync** → Upload `credentials.json`
7. Click **Open Auth URL** → authorize in browser → paste the code back

After setup, invoices are automatically synced whenever you're online!

---

## 💬 WhatsApp Invoice Setup

1. Make sure Google Chrome or Microsoft Edge is installed on Windows.
2. Start BillingPro.
3. Open an invoice list or invoice edit page and click **WhatsApp**.
4. Scan the QR code using WhatsApp mobile:
	- Linked devices -> Link a device
5. Send invoice.

Behavior:
- If the customer number is not on WhatsApp, BillingPro shows a popup.
- If phone number is missing/invalid, BillingPro shows a validation popup.
- Invoice list tracks WhatsApp status: `Pending`, `Sent`, `No WhatsApp`, `Failed`.

Phone format:
- Save phone with country code, e.g. `919876543210`.

---

## 📊 Excel Import/Export

Library used:
- `xlsx` (SheetJS)

Available actions:
- Customers page -> **Import Excel**
- Materials page -> **Import Excel**
- Invoices page -> **Export Excel**

Accepted customer columns (header names can vary):
- `name` (required)
- `phone`
- `email`
- `address`
- `gstin`

Accepted material columns:
- `name` (required)
- `unit`
- `price`
- `tax` / `tax_pct`

Notes:
- First sheet is used for import.
- Rows without required `name` are skipped.
- Invoice export includes totals, status, WhatsApp status, and sync state.

---

## 🤖 AI Invoice Review

1. Get an API key from [console.anthropic.com](https://console.anthropic.com)
2. In BillingPro → **Settings** → paste your `sk-ant-...` key
3. Open any invoice → click **AI Review**

Claude will check your invoice for completeness, potential issues, and improvements.

---

## 📁 Data Storage

All data is stored locally in your user data directory:
- **Windows**: `%APPDATA%\billing-pro\billing.db`
- **PDFs**: `%APPDATA%\billing-pro\invoices\`

No data leaves your device unless you connect Google Drive.

---

## 📱 Android (Offline App)

This repo now includes a mobile-compatible fallback API and Capacitor setup so you can package the same UI as an Android app.

### What works on Android

- Full offline app UI (dashboard, invoices, materials, customers, settings)
- Local offline storage on device (WebView local storage)
- Invoice print view generation (opens printable invoice page)

### Desktop-only features (not in Android build)

- Native SQLite database (`better-sqlite3`)
- Google Drive sync workflow
- Claude AI invoice review
- Native PDF file generation via PDFKit

### Build Android App

Prerequisites:
- Node.js 18+
- Android Studio (SDK + emulator/device setup)

Commands:

```bash
# 1) Install existing project deps
npm install

# 2) Install Capacitor tooling
npm run android:install

# 3) Create Android project (first time only)
npm run android:add

# 4) Sync web assets to Android project
npm run android:sync

# 5) Open in Android Studio
npm run android:open
```

Then in Android Studio:
1. Let Gradle sync finish.
2. Build and run on emulator/device.
3. For app updates, run `npm run android:sync` again before rebuilding.

---

## 🛠 Tech Stack

- **Electron** — Cross-platform desktop
- **better-sqlite3** — Fast, synchronous SQLite
- **PDFKit** — PDF generation
- **googleapis** — Google Drive API
- **Anthropic Claude API** — AI invoice review

---
