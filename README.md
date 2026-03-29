# AutoBillDrive (BillingPro) — Offline Billing App for Windows

A professional offline-first billing/invoice application built with Electron.js.

## ✨ Features

- **Offline-first** — All data stored locally in SQLite (works without internet)
- **Invoice Builder** — Create professional invoices with line items, tax, and discounts
- **Materials Library** — Save products/materials with prices for quick invoice filling
- **Customer Management** — Store customer details for fast invoicing
- **PDF Generation** — Beautiful, professional PDF invoices (auto-saved locally)
- **Google Drive Auto-Sync** — When internet reconnects, PDFs auto-upload to Drive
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

## 🛠 Tech Stack

- **Electron** — Cross-platform desktop
- **better-sqlite3** — Fast, synchronous SQLite
- **PDFKit** — PDF generation
- **googleapis** — Google Drive API
- **Anthropic Claude API** — AI invoice review

---
