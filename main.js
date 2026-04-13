/**
 * main.js - BillingPro Electron Main Process
 * Handles: SQLite database, Google Drive sync, PDF generation, IPC
 */

const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

let XLSX;

let Client;
let LocalAuth;
let MessageMedia;
let QRCode;
try {
  ({ Client, LocalAuth, MessageMedia } = require('whatsapp-web.js'));
  QRCode = require('qrcode');
} catch {
  // WhatsApp dependencies are loaded only when installed.
}

function getXlsx() {
  if (XLSX) return XLSX;
  XLSX = require('xlsx');
  return XLSX;
}

function normalizeHeader(key) {
  return String(key || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickCell(row, aliases) {
  const wanted = aliases.map(normalizeHeader);
  for (const [k, v] of Object.entries(row || {})) {
    if (wanted.includes(normalizeHeader(k))) return v;
  }
  return '';
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// ─── Paths ────────────────────────────────────────────────────────────────────
const USER_DATA = app.getPath('userData');
const DB_PATH   = path.join(USER_DATA, 'billing.db');
const CREDS_PATH = path.join(USER_DATA, 'drive-credentials.json');
const TOKEN_PATH = path.join(USER_DATA, 'drive-token.json');
const PDF_DIR   = path.join(USER_DATA, 'invoices');
const SYNC_LOG  = path.join(USER_DATA, 'sync-log.json');
const TEMPLATE_DIR = path.join(__dirname, 'src', 'templates');
const INVOICE_TEMPLATE_PATH = path.join(TEMPLATE_DIR, 'invoice-template.json');
const PDF_TEMPLATE_PATH = path.join(TEMPLATE_DIR, 'pdf-template.json');
const WHATSAPP_AUTH_DIR = path.join(USER_DATA, 'whatsapp-auth');

let mainWindow;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

if (!fs.existsSync(PDF_DIR)) fs.mkdirSync(PDF_DIR, { recursive: true });
if (!fs.existsSync(WHATSAPP_AUTH_DIR)) fs.mkdirSync(WHATSAPP_AUTH_DIR, { recursive: true });

function readJsonTemplate(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.warn('Template read failed:', filePath, err.message);
    return fallback;
  }
}

function getInvoiceTemplate() {
  return readJsonTemplate(INVOICE_TEMPLATE_PATH, {
    invoice: {
      status: 'unpaid',
      notes: 'Payment due within 30 days. Thank you for your business.',
      dueDays: 30,
    },
    customer: {
      name: '', phone: '', email: '', address: '', gstin: '',
    },
    businessInfo: {
      name: '',
      address: '',
      phone: '',
      email: '',
      gstin: '',
    },
    lineItemTemplate: {
      name: '', unit: 'pcs', qty: 1, price: 0, tax_pct: 0,
    },
  });
}

function getPdfTemplate() {
  return readJsonTemplate(PDF_TEMPLATE_PATH, {
    labels: {
      invoiceTitle: 'INVOICE',
      billTo: 'BILL TO',
      date: 'DATE',
      dueDate: 'DUE DATE',
      status: 'STATUS',
      subtotal: 'Subtotal',
      tax: 'Tax',
      discount: 'Discount',
      grandTotal: 'GRAND TOTAL',
      notes: 'NOTES',
    },
    colors: {
      gold: '#D4AF37',
      dark: '#0f1117',
      grey: '#6b7280',
      tableHeaderBg: '#1f2937',
      tableHeaderText: '#d1d5db',
      rowStripe: '#f9fafb',
    },
    layout: {
      headerHeight: 120,
      margin: 50,
      paper: 'A4',
    },
    businessInfo: {
      name: '',
      address: '',
      phone: '',
      email: '',
      gstin: '',
    },
    logo: {
      path: '',
      x: 50,
      y: 24,
      width: 48,
      height: 48,
      fit: true,
    },
    footer: {
      message: 'Thank you for your business!',
      includeBusinessInfo: true,
      separator: ' | ',
    },
  });
}

// ─── SQLite Database ──────────────────────────────────────────────────────────
let db;

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) {
    db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  }
}

function initDB() {
  try {
    const Database = require('better-sqlite3');
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');

    db.exec(`
      CREATE TABLE IF NOT EXISTS materials (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        name      TEXT NOT NULL,
        unit      TEXT NOT NULL DEFAULT 'pcs',
        price     REAL NOT NULL DEFAULT 0,
        tax_pct   REAL NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );

      CREATE TABLE IF NOT EXISTS customers (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        name      TEXT NOT NULL,
        phone     TEXT,
        email     TEXT,
        address   TEXT,
        gstin     TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no    TEXT UNIQUE NOT NULL,
        customer_id   INTEGER REFERENCES customers(id),
        customer_name TEXT NOT NULL,
        customer_phone TEXT,
        date          TEXT NOT NULL,
        due_date      TEXT,
        subtotal      REAL NOT NULL DEFAULT 0,
        tax_total     REAL NOT NULL DEFAULT 0,
        discount      REAL NOT NULL DEFAULT 0,
        grand_total   REAL NOT NULL DEFAULT 0,
        status        TEXT NOT NULL DEFAULT 'unpaid',
        whatsapp_status TEXT NOT NULL DEFAULT 'pending',
        whatsapp_last_sent_at TEXT,
        whatsapp_error TEXT,
        notes         TEXT,
        pdf_path      TEXT,
        drive_file_id TEXT,
        synced        INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT DEFAULT (datetime('now','localtime'))
      );

      CREATE TABLE IF NOT EXISTS invoice_items (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id  INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        material_id INTEGER REFERENCES materials(id),
        name        TEXT NOT NULL,
        unit        TEXT NOT NULL DEFAULT 'pcs',
        qty         REAL NOT NULL DEFAULT 1,
        price       REAL NOT NULL DEFAULT 0,
        tax_pct     REAL NOT NULL DEFAULT 0,
        tax_amt     REAL NOT NULL DEFAULT 0,
        total       REAL NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT
      );
    `);

    // Seed default settings if not present
    const seedSettings = db.prepare(
      'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
    );
    seedSettings.run('business_name', 'My Business');
    seedSettings.run('business_address', '');
    seedSettings.run('business_phone', '');
    seedSettings.run('business_email', '');
    seedSettings.run('business_gstin', '');
    seedSettings.run('invoice_prefix', 'INV');
    seedSettings.run('currency', '₹');
    seedSettings.run('print_silent', '0');
    seedSettings.run('anthropic_api_key', '');
    seedSettings.run('drive_folder_id', '');

    ensureColumn('invoices', 'customer_phone', 'TEXT');
    ensureColumn('invoices', 'whatsapp_status', "TEXT NOT NULL DEFAULT 'pending'");
    ensureColumn('invoices', 'whatsapp_last_sent_at', 'TEXT');
    ensureColumn('invoices', 'whatsapp_error', 'TEXT');

    console.log('✅ Database initialized at', DB_PATH);
    return true;
  } catch (err) {
    console.error('❌ DB init error:', err);
    return false;
  }
}

// ─── Window ───────────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0f1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  initDB();
  createWindow();
  startConnectivityWatcher();
  initWhatsAppClient();
  app.on('activate', () => { if (!mainWindow) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', async () => {
  if (whatsappClient) {
    try {
      await whatsappClient.destroy();
    } catch {}
  }
});

// ─── IPC: Window Controls ─────────────────────────────────────────────────────
ipcMain.on('win-minimize', () => mainWindow?.minimize());
ipcMain.on('win-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.on('win-close', () => mainWindow?.close());

// ─── IPC: Settings ────────────────────────────────────────────────────────────
ipcMain.handle('settings-get-all', () => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
});

ipcMain.handle('settings-save', (_, data) => {
  const upsert = db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'
  );
  const saveMany = db.transaction((obj) => {
    for (const [k, v] of Object.entries(obj)) upsert.run(k, v ?? '');
  });
  saveMany(data);
  return { ok: true };
});

ipcMain.handle('templates-get', (_, name) => {
  if (name === 'invoice') return getInvoiceTemplate();
  if (name === 'pdf') return getPdfTemplate();
  return null;
});

ipcMain.handle('customers-import-excel', async () => {
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Customers from Excel',
      filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'xls', 'csv'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return { ok: false, cancelled: true };

    const workbook = getXlsx().readFile(filePaths[0]);
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return { ok: false, error: 'No sheets found in file' };

    const rows = getXlsx().utils.sheet_to_json(workbook.Sheets[firstSheetName], { defval: '' });
    if (!rows.length) return { ok: false, error: 'No rows found in sheet' };

    const insert = db.prepare(
      'INSERT INTO customers (name,phone,email,address,gstin) VALUES (?,?,?,?,?)'
    );

    let imported = 0;
    let skipped = 0;
    const run = db.transaction(() => {
      for (const row of rows) {
        const name = String(pickCell(row, ['name', 'customer name'])).trim();
        if (!name) {
          skipped++;
          continue;
        }
        const phone = String(pickCell(row, ['phone', 'mobile', 'contact'])).trim();
        const email = String(pickCell(row, ['email', 'mail'])).trim();
        const address = String(pickCell(row, ['address'])).trim();
        const gstin = String(pickCell(row, ['gstin', 'gst'])).trim();
        insert.run(name, phone, email, address, gstin);
        imported++;
      }
    });
    run();

    return { ok: true, imported, skipped };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('materials-import-excel', async () => {
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Materials from Excel',
      filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'xls', 'csv'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return { ok: false, cancelled: true };

    const workbook = getXlsx().readFile(filePaths[0]);
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return { ok: false, error: 'No sheets found in file' };

    const rows = getXlsx().utils.sheet_to_json(workbook.Sheets[firstSheetName], { defval: '' });
    if (!rows.length) return { ok: false, error: 'No rows found in sheet' };

    const insert = db.prepare(
      'INSERT INTO materials (name,unit,price,tax_pct) VALUES (?,?,?,?)'
    );

    let imported = 0;
    let skipped = 0;
    const run = db.transaction(() => {
      for (const row of rows) {
        const name = String(pickCell(row, ['name', 'material', 'material name', 'item'])).trim();
        if (!name) {
          skipped++;
          continue;
        }
        const unit = String(pickCell(row, ['unit', 'uom'])).trim() || 'pcs';
        const price = toNumber(pickCell(row, ['price', 'rate', 'unit price']), 0);
        const taxPct = toNumber(pickCell(row, ['tax', 'tax %', 'tax_pct', 'tax pct']), 0);
        insert.run(name, unit, price, taxPct);
        imported++;
      }
    });
    run();

    return { ok: true, imported, skipped };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('invoices-export-excel', async () => {
  try {
    const rows = db.prepare(
      `SELECT invoice_no, customer_name, customer_phone, date, due_date,
              subtotal, tax_total, discount, grand_total, status,
              whatsapp_status, synced, created_at
       FROM invoices
       ORDER BY id DESC`
    ).all();

    const wb = getXlsx().utils.book_new();
    const ws = getXlsx().utils.json_to_sheet(rows);
    getXlsx().utils.book_append_sheet(wb, ws, 'Invoices');

    const ts = new Date().toISOString().slice(0, 10);
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Invoices to Excel',
      defaultPath: path.join(app.getPath('documents'), `billingpro-invoices-${ts}.xlsx`),
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
    if (canceled || !filePath) return { ok: false, cancelled: true };

    getXlsx().writeFile(wb, filePath);
    return { ok: true, path: filePath, count: rows.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ─── IPC: Materials ───────────────────────────────────────────────────────────
ipcMain.handle('materials-list', () =>
  db.prepare('SELECT * FROM materials ORDER BY name ASC').all()
);

ipcMain.handle('materials-save', (_, m) => {
  if (m.id) {
    db.prepare(
      'UPDATE materials SET name=?,unit=?,price=?,tax_pct=? WHERE id=?'
    ).run(m.name, m.unit, m.price, m.tax_pct, m.id);
    return { id: m.id };
  }
  const info = db.prepare(
    'INSERT INTO materials (name,unit,price,tax_pct) VALUES (?,?,?,?)'
  ).run(m.name, m.unit, m.price, m.tax_pct);
  return { id: info.lastInsertRowid };
});

ipcMain.handle('materials-delete', (_, id) => {
  db.prepare('DELETE FROM materials WHERE id=?').run(id);
  return { ok: true };
});

// ─── IPC: Customers ───────────────────────────────────────────────────────────
ipcMain.handle('customers-list', () =>
  db.prepare('SELECT * FROM customers ORDER BY name ASC').all()
);

ipcMain.handle('customers-save', (_, c) => {
  if (c.id) {
    db.prepare(
      'UPDATE customers SET name=?,phone=?,email=?,address=?,gstin=? WHERE id=?'
    ).run(c.name, c.phone, c.email, c.address, c.gstin, c.id);
    return { id: c.id };
  }
  const info = db.prepare(
    'INSERT INTO customers (name,phone,email,address,gstin) VALUES (?,?,?,?,?)'
  ).run(c.name, c.phone, c.email, c.address, c.gstin);
  return { id: info.lastInsertRowid };
});

ipcMain.handle('customers-delete', (_, id) => {
  db.prepare('DELETE FROM customers WHERE id=?').run(id);
  return { ok: true };
});

// ─── IPC: Invoices ────────────────────────────────────────────────────────────
function nextInvoiceNo(invoice = {}) {
  const prefix = db.prepare("SELECT value FROM settings WHERE key='invoice_prefix'")
    .get()?.value || 'INV';

  const slug = String(invoice.customer_name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12) || 'CUSTOMER';

  const dateInput = String(invoice.date || '').trim();
  const dateToken = /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ? dateInput.replace(/-/g, '')
    : new Date().toISOString().slice(0, 10).replace(/-/g, '');

  const base = `${prefix}-${slug}-${dateToken}`;
  const rows = db.prepare(
    "SELECT invoice_no FROM invoices WHERE invoice_no LIKE ?"
  ).all(`${base}-%`);

  let seq = 1;
  if (rows.length) {
    let maxSeq = 0;
    for (const r of rows) {
      const n = parseInt(String(r.invoice_no).split('-').pop() || '0', 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
    seq = maxSeq + 1;
  }

  return `${base}-${String(seq).padStart(2, '0')}`;
}

ipcMain.handle('invoices-list', () =>
  db.prepare(
    `SELECT i.*, c.name AS cust_name
     FROM invoices i
     LEFT JOIN customers c ON i.customer_id = c.id
     ORDER BY i.id DESC`
  ).all()
);

ipcMain.handle('invoices-get', (_, id) => {
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(id);
  if (!inv) return null;
  inv.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=?').all(id);
  return inv;
});

ipcMain.handle('invoices-save', (_, data) => {
  const { invoice, items } = data;

  const saveInvoice = db.transaction(() => {
    let id = invoice.id;
    if (id) {
      db.prepare(`UPDATE invoices SET
        customer_id=?,customer_name=?,customer_phone=?,date=?,due_date=?,subtotal=?,
        tax_total=?,discount=?,grand_total=?,status=?,notes=?,synced=0,
        whatsapp_status='pending',whatsapp_error=NULL
        WHERE id=?`
      ).run(
        invoice.customer_id, invoice.customer_name, invoice.customer_phone, invoice.date,
        invoice.due_date, invoice.subtotal, invoice.tax_total,
        invoice.discount, invoice.grand_total, invoice.status,
        invoice.notes, id
      );
      db.prepare('DELETE FROM invoice_items WHERE invoice_id=?').run(id);
    } else {
      invoice.invoice_no = nextInvoiceNo(invoice);
      const info = db.prepare(`INSERT INTO invoices
        (invoice_no,customer_id,customer_name,customer_phone,date,due_date,subtotal,
         tax_total,discount,grand_total,status,notes,whatsapp_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        invoice.invoice_no, invoice.customer_id, invoice.customer_name, invoice.customer_phone,
        invoice.date, invoice.due_date, invoice.subtotal, invoice.tax_total,
        invoice.discount, invoice.grand_total, invoice.status || 'unpaid',
        invoice.notes, 'pending'
      );
      id = info.lastInsertRowid;
    }

    const insertItem = db.prepare(`INSERT INTO invoice_items
      (invoice_id,material_id,name,unit,qty,price,tax_pct,tax_amt,total)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const it of items) {
      insertItem.run(
        id, it.material_id || null, it.name, it.unit,
        it.qty, it.price, it.tax_pct, it.tax_amt, it.total
      );
    }
    return id;
  });

  const id = saveInvoice();
  return { id, invoice_no: invoice.invoice_no || db.prepare('SELECT invoice_no FROM invoices WHERE id=?').get(id)?.invoice_no };
});

ipcMain.handle('invoices-update-status', (_, { id, status }) => {
  db.prepare('UPDATE invoices SET status=?, synced=0 WHERE id=?').run(status, id);
  return { ok: true };
});

ipcMain.handle('invoices-delete', (_, id) => {
  db.prepare('DELETE FROM invoices WHERE id=?').run(id);
  return { ok: true };
});

ipcMain.handle('invoices-stats', () => {
  const total   = db.prepare('SELECT COUNT(*) as c, SUM(grand_total) as s FROM invoices').get();
  const paid    = db.prepare("SELECT COUNT(*) as c, SUM(grand_total) as s FROM invoices WHERE status='paid'").get();
  const unpaid  = db.prepare("SELECT COUNT(*) as c, SUM(grand_total) as s FROM invoices WHERE status='unpaid'").get();
  const recent  = db.prepare("SELECT * FROM invoices ORDER BY id DESC LIMIT 5").all();
  return { total, paid, unpaid, recent };
});

let whatsappClient = null;
let whatsappState = 'idle';
let whatsappReady = false;
let whatsappInitStarted = false;
let whatsappQrDataUrl = null;
let whatsappLastError = null;

function sendWhatsAppEvent(payload) {
  mainWindow?.webContents.send('whatsapp-status', payload);
}

function normalizePhoneNumber(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;
  return digits.replace(/^00/, '');
}

function phoneCandidatesForWhatsApp(rawPhone) {
  const normalized = normalizePhoneNumber(rawPhone);
  if (!normalized) return [];

  const candidates = [];

  // India default: plain 10-digit numbers are treated as +91.
  if (normalized.length === 10) {
    candidates.push(`91${normalized}`);
    candidates.push(normalized);
  } else if (normalized.length === 11 && normalized.startsWith('0')) {
    const local = normalized.slice(1);
    if (local.length === 10) {
      candidates.push(`91${local}`);
      candidates.push(local);
    }
  } else if (normalized.length === 12 && normalized.startsWith('91')) {
    candidates.push(normalized);
    candidates.push(normalized.slice(2));
  } else {
    candidates.push(normalized);
  }

  return [...new Set(candidates.filter(Boolean))];
}

async function resolveWhatsAppContact(rawPhone) {
  const candidates = phoneCandidatesForWhatsApp(rawPhone);
  if (!candidates.length) {
    return { ok: false, code: 'invalid_phone' };
  }

  for (const candidate of candidates) {
    const waId = `${candidate}@c.us`;
    try {
      const exists = await whatsappClient.isRegisteredUser(waId);
      if (exists) return { ok: true, exists: true, waId };
    } catch {
      // Continue trying fallback variants and getNumberId.
    }

    try {
      const number = await whatsappClient.getNumberId(candidate);
      if (number?._serialized) {
        return { ok: true, exists: true, waId: number._serialized };
      }
    } catch {
      // Continue to next candidate.
    }
  }

  return { ok: true, exists: false };
}

function isNotOnWhatsAppError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('no lid for user') || msg.includes('not a whatsapp user');
}

function getInvoicePhone(inv) {
  if (inv.customer_phone) return inv.customer_phone;
  if (!inv.customer_id) return '';
  return db.prepare('SELECT phone FROM customers WHERE id=?').get(inv.customer_id)?.phone || '';
}

async function ensureInvoicePdf(inv) {
  if (inv.pdf_path && fs.existsSync(inv.pdf_path)) return inv.pdf_path;

  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=?').all(inv.id);
  const biz = Object.fromEntries(
    db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value])
  );
  const pdfPath = path.join(PDF_DIR, `${inv.invoice_no}.pdf`);
  await generatePDF(inv, items, biz, pdfPath);
  db.prepare('UPDATE invoices SET pdf_path=?, synced=0 WHERE id=?').run(pdfPath, inv.id);
  return pdfPath;
}

function getPreferredBrowserExecutable() {
  const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];

  return candidates.find(p => fs.existsSync(p));
}

function initWhatsAppClient() {
  if (whatsappInitStarted || whatsappReady) return;

  if (!Client || !LocalAuth || !QRCode) {
    whatsappState = 'error';
    whatsappLastError = 'Missing dependencies. Run npm install to install whatsapp-web.js and qrcode.';
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: whatsappLastError });
    return;
  }

  whatsappInitStarted = true;
  whatsappState = 'initializing';
  whatsappLastError = null;
  sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: null });

  const executablePath = getPreferredBrowserExecutable();

  whatsappClient = new Client({
    authStrategy: new LocalAuth({ dataPath: WHATSAPP_AUTH_DIR }),
    puppeteer: {
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      ...(executablePath ? { executablePath } : {}),
    },
  });

  whatsappClient.on('qr', async (qr) => {
    whatsappState = 'qr';
    whatsappReady = false;
    whatsappLastError = null;
    try {
      whatsappQrDataUrl = await QRCode.toDataURL(qr);
    } catch {
      whatsappQrDataUrl = null;
    }
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, hasQr: Boolean(whatsappQrDataUrl) });
  });

  whatsappClient.on('authenticated', () => {
    whatsappState = 'initializing';
    whatsappLastError = null;
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: null });
  });

  whatsappClient.on('ready', () => {
    whatsappState = 'ready';
    whatsappReady = true;
    whatsappQrDataUrl = null;
    whatsappLastError = null;
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: null });
  });

  whatsappClient.on('auth_failure', (message) => {
    whatsappState = 'error';
    whatsappReady = false;
    whatsappInitStarted = false;
    whatsappLastError = message || 'WhatsApp authentication failed';
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: whatsappLastError });
  });

  whatsappClient.on('disconnected', (reason) => {
    whatsappState = 'disconnected';
    whatsappReady = false;
    whatsappInitStarted = false;
    whatsappLastError = reason || 'Disconnected from WhatsApp';
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: whatsappLastError });
  });

  whatsappClient.initialize().catch((err) => {
    whatsappState = 'error';
    whatsappReady = false;
    whatsappInitStarted = false;
    whatsappLastError = err.message;
    sendWhatsAppEvent({ state: whatsappState, ready: whatsappReady, error: whatsappLastError });
  });
}

ipcMain.handle('whatsapp-connect', async () => {
  initWhatsAppClient();
  return {
    ok: true,
    state: whatsappState,
    ready: whatsappReady,
    hasQr: Boolean(whatsappQrDataUrl),
    error: whatsappLastError,
  };
});

ipcMain.handle('whatsapp-get-status', () => ({
  state: whatsappState,
  ready: whatsappReady,
  hasQr: Boolean(whatsappQrDataUrl),
  error: whatsappLastError,
}));

ipcMain.handle('whatsapp-get-qr', () => ({
  qrDataUrl: whatsappQrDataUrl,
}));

ipcMain.handle('whatsapp-check-number', async (_, phone) => {
  if (!whatsappReady || !whatsappClient) {
    return { ok: false, code: 'not_ready', exists: false };
  }

  try {
    const resolved = await resolveWhatsAppContact(phone);
    if (!resolved.ok) return { ok: false, code: resolved.code, exists: false };
    return { ok: true, exists: resolved.exists };
  } catch (err) {
    if (isNotOnWhatsAppError(err)) {
      return { ok: true, exists: false };
    }
    return { ok: false, code: 'check_failed', error: err.message, exists: false };
  }
});

ipcMain.handle('whatsapp-send-invoice', async (_, invoiceId) => {
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId);
  if (!inv) return { ok: false, code: 'not_found', error: 'Invoice not found' };

  const rawPhone = getInvoicePhone(inv);
  if (!rawPhone) {
    db.prepare("UPDATE invoices SET whatsapp_status='failed', whatsapp_error=? WHERE id=?")
      .run('Missing phone number', invoiceId);
    return { ok: false, code: 'no_phone', error: 'Customer phone number is missing' };
  }

  if (!whatsappReady || !whatsappClient) {
    return { ok: false, code: 'not_ready', error: 'WhatsApp is not connected yet' };
  }

  const candidates = phoneCandidatesForWhatsApp(rawPhone);
  if (!candidates.length) {
    db.prepare("UPDATE invoices SET whatsapp_status='failed', whatsapp_error=? WHERE id=?")
      .run('Invalid phone number', invoiceId);
    return { ok: false, code: 'invalid_phone', error: 'Invalid phone number' };
  }

  try {
    const resolved = await resolveWhatsAppContact(rawPhone);
    if (!resolved.exists) {
      db.prepare("UPDATE invoices SET whatsapp_status='not_on_whatsapp', whatsapp_error=? WHERE id=?")
        .run('Phone is not registered on WhatsApp', invoiceId);
      return { ok: false, code: 'not_on_whatsapp', error: 'Customer is not using WhatsApp' };
    }

    const pdfPath = await ensureInvoicePdf(inv);
    const media = MessageMedia.fromFilePath(pdfPath);
    const businessName = db.prepare("SELECT value FROM settings WHERE key='business_name'").get()?.value || 'BillingPro';

    await whatsappClient.sendMessage(resolved.waId, media, {
      caption: `Invoice ${inv.invoice_no} from ${businessName}`,
    });

    db.prepare("UPDATE invoices SET whatsapp_status='sent', whatsapp_last_sent_at=datetime('now','localtime'), whatsapp_error=NULL WHERE id=?")
      .run(invoiceId);

    return { ok: true };
  } catch (err) {
    if (isNotOnWhatsAppError(err)) {
      db.prepare("UPDATE invoices SET whatsapp_status='not_on_whatsapp', whatsapp_error=? WHERE id=?")
        .run('Phone is not registered on WhatsApp', invoiceId);
      return { ok: false, code: 'not_on_whatsapp', error: 'Customer is not using WhatsApp' };
    }
    db.prepare("UPDATE invoices SET whatsapp_status='failed', whatsapp_error=? WHERE id=?")
      .run(err.message, invoiceId);
    return { ok: false, code: 'send_failed', error: err.message };
  }
});

// ─── IPC: PDF Generation ──────────────────────────────────────────────────────
ipcMain.handle('pdf-generate', async (_, invoiceId) => {
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId);
  if (!inv) return { ok: false, error: 'Invoice not found' };
  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=?').all(invoiceId);
  const biz = Object.fromEntries(
    db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value])
  );

  const pdfPath = path.join(PDF_DIR, `${inv.invoice_no}.pdf`);
  await generatePDF(inv, items, biz, pdfPath);
  db.prepare('UPDATE invoices SET pdf_path=?, synced=0 WHERE id=?').run(pdfPath, invoiceId);
  return { ok: true, path: pdfPath };
});

ipcMain.handle('pdf-open', (_, pdfPath) => {
  if (fs.existsSync(pdfPath)) shell.openPath(pdfPath);
});

ipcMain.handle('pdf-print', async (_, payload) => {
  try {
    const pdfPath = typeof payload === 'string' ? payload : payload?.path;
    if (!pdfPath || !fs.existsSync(pdfPath)) {
      return { ok: false, error: 'PDF file not found' };
    }

    const savedSilent = (
      db.prepare("SELECT value FROM settings WHERE key='print_silent'").get()?.value || '0'
    );
    const useSilent = typeof payload === 'object' && payload !== null && 'silent' in payload
      ? Boolean(payload.silent)
      : (savedSilent === '1' || savedSilent === 'true');

    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
      },
    });

    await win.loadURL(`file://${pdfPath.replace(/\\/g, '/')}`);

    return await new Promise((resolve) => {
      win.webContents.print(
        {
          silent: useSilent,
          printBackground: true,
        },
        (success, failureReason) => {
          try { win.close(); } catch {}
          if (!success) {
            resolve({ ok: false, error: failureReason || 'Print cancelled or failed' });
            return;
          }
          resolve({ ok: true });
        }
      );
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

async function generatePDF(inv, items, biz, outPath) {
  return new Promise((resolve, reject) => {
    const PDFDocument = require('pdfkit');
    const tpl = getPdfTemplate();
    const invoiceTpl = getInvoiceTemplate();
    const labels = tpl.labels || {};
    const colors = tpl.colors || {};
    const layout = tpl.layout || {};
    const tplBiz = tpl.businessInfo || {};
    const logo = tpl.logo || {};
    const invoiceTplBiz = invoiceTpl.businessInfo || {};
    const footer = tpl.footer || {};

    const doc = new PDFDocument({ margin: layout.margin || 50, size: layout.paper || 'A4' });
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);

    const currency = biz.currency || '₹';
    const GOLD = colors.gold || '#D4AF37';
    const DARK = colors.dark || '#0f1117';
    const GREY = colors.grey || '#6b7280';
    const TABLE_HEADER_BG = colors.tableHeaderBg || '#1f2937';
    const TABLE_HEADER_TEXT = colors.tableHeaderText || '#d1d5db';
    const ROW_STRIPE = colors.rowStripe || '#f9fafb';

    const businessName = tplBiz.name || invoiceTplBiz.name || biz.business_name || 'My Business';
    const businessAddress = tplBiz.address || invoiceTplBiz.address || biz.business_address || '';
    const businessPhone = tplBiz.phone || invoiceTplBiz.phone || biz.business_phone || '';
    const businessEmail = tplBiz.email || invoiceTplBiz.email || biz.business_email || '';
    const businessGstin = tplBiz.gstin || invoiceTplBiz.gstin || biz.business_gstin || '';

    const bizParts = [];
    if (businessName) bizParts.push(businessName);
    if (businessAddress) bizParts.push(businessAddress);

    const contactParts = [];
    if (businessPhone) contactParts.push(`Phone: ${businessPhone}`);
    if (businessEmail) contactParts.push(`Email: ${businessEmail}`);
    if (businessGstin) contactParts.push(`GSTIN: ${businessGstin}`);

    const sep = footer.separator || ' | ';
    const footerBusinessLine = [...bizParts, ...contactParts].join(sep);

    // Header background must be painted before logo/text.
    doc.rect(0, 0, 595, layout.headerHeight || 120).fill(DARK);

    const logoPath = (logo.path || '').trim();
    const logoX = Number.isFinite(logo.x) ? logo.x : 50;
    const logoY = Number.isFinite(logo.y) ? logo.y : 24;
    const logoW = Number.isFinite(logo.width) ? logo.width : 48;
    const logoH = Number.isFinite(logo.height) ? logo.height : 48;
    const logoRound = logo.round !== false;
    let logoRendered = false;

    if (logoPath) {
      try {
        const candidates = [];
        if (path.isAbsolute(logoPath)) {
          candidates.push(logoPath);
        } else {
          candidates.push(path.resolve(__dirname, logoPath));
          candidates.push(path.resolve(process.cwd(), logoPath));
          candidates.push(path.resolve(__dirname, 'assets', logoPath));
          candidates.push(path.resolve(process.cwd(), 'assets', logoPath));
        }

        const resolvedLogoPath = candidates.find(p => fs.existsSync(p));
        if (resolvedLogoPath) {
          const logoBuffer = fs.readFileSync(resolvedLogoPath);
          const logoOpts = logo.fit === false
            ? { width: logoW, height: logoH }
            : { fit: [logoW, logoH], align: 'left', valign: 'center' };

          if (logoRound) {
            const radius = Math.min(logoW, logoH) / 2;
            const cx = logoX + (logoW / 2);
            const cy = logoY + (logoH / 2);
            doc.save();
            doc.circle(cx, cy, radius).clip();
            doc.image(logoBuffer, logoX, logoY, logoOpts);
            doc.restore();
          } else {
            doc.image(logoBuffer, logoX, logoY, logoOpts);
          }

          logoRendered = true;
        } else {
          console.warn('Logo file not found. Checked paths:', candidates);
        }
      } catch (err) {
        console.warn('Logo render failed:', err.message);
      }
    }

    const textStartX = logoRendered ? (logoX + logoW + 14) : 50;

    // Business name
    doc.fillColor(GOLD).fontSize(24).font('Helvetica-Bold')
       .text(businessName, textStartX, 30);

    // Business details
    doc.fillColor('#9ca3af').fontSize(9).font('Helvetica');
    let bLine = 58;
    if (businessAddress) { doc.text(businessAddress, textStartX, bLine); bLine += 13; }
    if (businessPhone)   { doc.text(`Phone: ${businessPhone}`, textStartX, bLine); bLine += 13; }
    if (businessEmail)   { doc.text(`Email: ${businessEmail}`, textStartX, bLine); bLine += 13; }
    if (businessGstin)   { doc.text(`GSTIN: ${businessGstin}`, textStartX, bLine); }

     // Invoice label (optional via template)
     const invoiceTitle = (labels.invoiceTitle || '').trim();
     if (invoiceTitle) {
      doc.fillColor(GOLD).fontSize(28).font('Helvetica-Bold')
        .text(invoiceTitle, 400, 35, { align: 'right', width: 145 });
     }
    doc.fillColor('#fff').fontSize(10).font('Helvetica')
       .text(`# ${inv.invoice_no}`, 400, invoiceTitle ? 70 : 50, { align: 'right', width: 145 });

    // Invoice meta box
    doc.moveDown(2);
    const metaY = 140;
    doc.fillColor(DARK).fontSize(9).font('Helvetica-Bold')
       .text(labels.billTo || 'BILL TO', 50, metaY)
       .text(labels.date || 'DATE', 300, metaY)
       .text(labels.dueDate || 'DUE DATE', 400, metaY)
       .text(labels.status || 'STATUS', 490, metaY);

    doc.fillColor('#1f2937').fontSize(9).font('Helvetica')
       .text(inv.customer_name, 50, metaY + 15)
       .text(inv.date, 300, metaY + 15)
       .text(inv.due_date || '-', 400, metaY + 15);

    const statusColor = inv.status === 'paid' ? '#16a34a' : inv.status === 'cancelled' ? '#dc2626' : '#d97706';
    doc.fillColor(statusColor).text(inv.status.toUpperCase(), 490, metaY + 15);

    // Table header
    const tableTop = metaY + 55;
    doc.rect(50, tableTop, 495, 22).fill(TABLE_HEADER_BG);
    doc.fillColor(TABLE_HEADER_TEXT).fontSize(9).font('Helvetica-Bold')
       .text('ITEM', 58, tableTop + 6)
       .text('UNIT', 250, tableTop + 6)
       .text('QTY', 295, tableTop + 6)
       .text('PRICE', 340, tableTop + 6)
       .text('TAX%', 405, tableTop + 6)
       .text('AMOUNT', 460, tableTop + 6, { width: 80, align: 'right' });

    // Table rows
    let y = tableTop + 28;
    items.forEach((item, i) => {
      if (i % 2 === 0) doc.rect(50, y - 4, 495, 20).fill(ROW_STRIPE);
      doc.fillColor('#111827').font('Helvetica').fontSize(9)
         .text(item.name, 58, y, { width: 185 })
         .text(item.unit, 250, y)
         .text(item.qty.toString(), 295, y)
         .text(`${currency}${parseFloat(item.price).toFixed(2)}`, 340, y)
         .text(`${item.tax_pct}%`, 405, y)
         .text(`${currency}${parseFloat(item.total).toFixed(2)}`, 460, y, { width: 80, align: 'right' });
      y += 22;
    });

    // Totals
    y += 10;
    doc.moveTo(350, y).lineTo(545, y).strokeColor('#e5e7eb').lineWidth(0.5).stroke();
    y += 10;
    doc.fillColor(GREY).fontSize(9).font('Helvetica')
       .text(`${labels.subtotal || 'Subtotal'}:`, 360, y).fillColor('#111827')
       .text(`${currency}${parseFloat(inv.subtotal).toFixed(2)}`, 460, y, { width: 80, align: 'right' });
    y += 16;
     doc.fillColor(GREY).text(`${labels.tax || 'Tax'}:`, 360, y).fillColor('#111827')
       .text(`${currency}${parseFloat(inv.tax_total).toFixed(2)}`, 460, y, { width: 80, align: 'right' });
    if (parseFloat(inv.discount) > 0) {
      y += 16;
      doc.fillColor(GREY).text(`${labels.discount || 'Discount'}:`, 360, y).fillColor('#dc2626')
         .text(`-${currency}${parseFloat(inv.discount).toFixed(2)}`, 460, y, { width: 80, align: 'right' });
    }
    y += 18;
    doc.rect(350, y - 4, 195, 26).fill(DARK);
    doc.fillColor(GOLD).fontSize(11).font('Helvetica-Bold')
       .text(labels.grandTotal || 'GRAND TOTAL', 358, y + 2)
       .text(`${currency}${parseFloat(inv.grand_total).toFixed(2)}`, 460, y + 2, { width: 80, align: 'right' });

    // Notes
    if (inv.notes) {
      y += 50;
      doc.fillColor(GREY).fontSize(9).font('Helvetica-Bold').text(labels.notes || 'NOTES', 50, y);
      doc.fillColor('#374151').font('Helvetica').text(inv.notes, 50, y + 14, { width: 495 });
    }

     // Footer
     const footerY = 760;
     doc.moveTo(50, footerY - 8).lineTo(545, footerY - 8).strokeColor('#e5e7eb').lineWidth(0.5).stroke();
     doc.fillColor('#9ca3af').fontSize(8)
       .text(footer.message || 'Thank you for your business!', 50, footerY, { align: 'center', width: 495 });

     if (footer.includeBusinessInfo !== false && footerBusinessLine) {
      doc.fillColor('#6b7280').fontSize(7)
        .text(footerBusinessLine, 50, footerY + 12, { align: 'center', width: 495 });
     }

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

// ─── Google Drive Sync ────────────────────────────────────────────────────────
let driveClient = null;

function getDriveAuth() {
  try {
    if (!fs.existsSync(CREDS_PATH)) return null;
    const { google } = require('googleapis');
    const creds = JSON.parse(fs.readFileSync(CREDS_PATH, 'utf8'));
    const { client_id, client_secret, redirect_uris } = creds.installed || creds.web || creds;
    const auth = new google.auth.OAuth2(client_id, client_secret, redirect_uris?.[0] || 'urn:ietf:wg:oauth:2.0:oob');
    if (fs.existsSync(TOKEN_PATH)) {
      auth.setCredentials(JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8')));
    }
    return { auth, google };
  } catch { return null; }
}

async function syncToDrive() {
  const driveAuth = getDriveAuth();
  if (!driveAuth) return { ok: false, reason: 'No credentials' };

  const { auth, google } = driveAuth;
  if (!fs.existsSync(TOKEN_PATH)) return { ok: false, reason: 'Not authorized' };

  const drive = google.drive({ version: 'v3', auth });
  const isInvalidGrant = (err) => String(err?.message || '').toLowerCase().includes('invalid_grant');

  // Fail fast for expired/revoked OAuth token so UI can prompt reconnect.
  try {
    await drive.about.get({ fields: 'user' });
  } catch (err) {
    if (isInvalidGrant(err)) {
      if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH);
      return { ok: false, reason: 'Google Drive authorization expired. Please reconnect Drive.' };
    }
    return { ok: false, reason: err?.message || 'Drive authorization check failed' };
  }

  const folderIdRow = db.prepare("SELECT value FROM settings WHERE key='drive_folder_id'").get();
  const folderId = folderIdRow?.value || 'root';

  const unsynced = db.prepare(
    "SELECT * FROM invoices WHERE synced=0"
  ).all();

  let synced = 0, failed = 0, missing = 0, generated = 0;
  const failures = [];
  const total = unsynced.length;
  for (const inv of unsynced) {
    try {
      let pdfPath = inv.pdf_path;

      // Auto-generate PDF for pending invoices that don't have one yet.
      if (!pdfPath) {
        const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=?').all(inv.id);
        const biz = Object.fromEntries(
          db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value])
        );
        pdfPath = path.join(PDF_DIR, `${inv.invoice_no}.pdf`);
        await generatePDF(inv, items, biz, pdfPath);
        db.prepare('UPDATE invoices SET pdf_path=?, synced=0 WHERE id=?').run(pdfPath, inv.id);
        generated++;
      }

      if (!fs.existsSync(pdfPath)) {
        missing++;
        continue;
      }
      const meta = { name: path.basename(pdfPath), parents: [folderId] };

      let res;
      if (inv.drive_file_id) {
        try {
          res = await drive.files.update({
            fileId: inv.drive_file_id,
            media: { mimeType: 'application/pdf', body: fs.createReadStream(pdfPath) },
          });
        } catch (updateErr) {
          // Recovery path: old file ID may belong to another account or be deleted.
          const msg = String(updateErr?.message || '').toLowerCase();
          const recoverable = msg.includes('not found') || msg.includes('insufficient') || msg.includes('permission');
          if (!recoverable) throw updateErr;

          res = await drive.files.create({
            requestBody: meta,
            media: { mimeType: 'application/pdf', body: fs.createReadStream(pdfPath) },
            fields: 'id',
          });
        }
      } else {
        res = await drive.files.create({
          requestBody: meta,
          media: { mimeType: 'application/pdf', body: fs.createReadStream(pdfPath) },
          fields: 'id',
        });
      }

      db.prepare('UPDATE invoices SET synced=1, drive_file_id=? WHERE id=?')
        .run(res.data.id, inv.id);
      synced++;
    } catch (err) {
      if (isInvalidGrant(err)) {
        if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH);
        return { ok: false, reason: 'Google Drive authorization expired. Please reconnect Drive.' };
      }
      failed++;
      failures.push({
        invoice_no: inv.invoice_no,
        error: err?.message || 'Unknown Drive sync error',
      });
    }
  }

  const log = { time: new Date().toISOString(), total, generated, synced, failed, missing, failures };
  fs.writeFileSync(SYNC_LOG, JSON.stringify(log, null, 2));
  if (total === 0) {
    return { ok: true, total, generated, synced, failed, missing, reason: 'No pending invoice PDFs to sync' };
  }
  return {
    ok: true,
    total,
    generated,
    synced,
    failed,
    missing,
    failures,
    firstError: failures[0]?.error,
    firstErrorInvoice: failures[0]?.invoice_no,
  };
}

ipcMain.handle('drive-get-auth-url', async () => {
  const driveAuth = getDriveAuth();
  if (!driveAuth) return { ok: false, error: 'No credentials file found' };
  const { auth } = driveAuth;
  const url = auth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/drive.file'],
  });
  return { ok: true, url };
});

ipcMain.handle('drive-set-code', async (_, code) => {
  const driveAuth = getDriveAuth();
  if (!driveAuth) return { ok: false };
  const { auth } = driveAuth;
  try {
    // Accept either raw code or a pasted redirect URL containing ?code=
    let authCode = (code || '').trim();
    if (!authCode) return { ok: false, error: 'Authorization code is required' };
    if (/^https?:\/\//i.test(authCode)) {
      try {
        const u = new URL(authCode);
        authCode = u.searchParams.get('code') || authCode;
      } catch {
        // Keep original text if URL parsing fails.
      }
    }

    const { tokens } = await auth.getToken(authCode);
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('drive-sync-now', async () => syncToDrive());
ipcMain.handle('drive-is-authorized', () => fs.existsSync(TOKEN_PATH) && fs.existsSync(CREDS_PATH));

ipcMain.handle('drive-upload-credentials', async () => {
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Google OAuth2 credentials.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (!filePaths[0]) return { ok: false };

  try {
    const raw = fs.readFileSync(filePaths[0], 'utf8');
    const parsed = JSON.parse(raw);
    const creds = parsed.installed || parsed.web || parsed;
    if (!creds.client_id || !creds.client_secret) {
      return {
        ok: false,
        error: 'Invalid credentials file. Use OAuth Client ID (Desktop app) JSON from Google Cloud Console.',
      };
    }

    fs.writeFileSync(CREDS_PATH, JSON.stringify(parsed, null, 2));

    // Credentials may belong to a different OAuth client; force re-auth cleanly.
    if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH);

    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Credentials parse failed: ${e.message}` };
  }
});

ipcMain.handle('open-external-url', async (_, url) => {
  try {
    if (!url) return { ok: false, error: 'URL is required' };
    await shell.openExternal(url);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('drive-sync-log', () => {
  if (fs.existsSync(SYNC_LOG)) return JSON.parse(fs.readFileSync(SYNC_LOG, 'utf8'));
  return null;
});

ipcMain.handle('drive-revoke', () => {
  if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH);
  return { ok: true };
});

// ─── Connectivity Watcher ─────────────────────────────────────────────────────
let wasOnline = false;
let syncInProgress = false;
function startConnectivityWatcher() {
  setInterval(async () => {
    const { net } = require('electron');
    const online = net.isOnline();
    if (online && !wasOnline) {
      wasOnline = true;
      mainWindow?.webContents.send('connectivity-change', { online: true });
    } else if (!online && wasOnline) {
      wasOnline = false;
      mainWindow?.webContents.send('connectivity-change', { online: false });
    }

    // Keep syncing periodically while online so newly generated invoices upload automatically.
    if (online && !syncInProgress) {
      syncInProgress = true;
      try {
        const result = await syncToDrive();
        if (result.ok && result.synced > 0) {
          mainWindow?.webContents.send('sync-complete', result);
          new Notification({
            title: 'BillingPro — Drive Sync',
            body: `✅ ${result.synced} invoice(s) synced to Google Drive`,
          }).show();
        }
      } finally {
        syncInProgress = false;
      }
    }
  }, 10000);
}

// ─── IPC: AI Invoice Review (Claude API) ─────────────────────────────────────
ipcMain.handle('ai-review-invoice', async (_, invoiceId) => {
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId);
  if (!inv) return { ok: false, error: 'Invoice not found' };
  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=?').all(invoiceId);
  const apiKey = db.prepare("SELECT value FROM settings WHERE key='anthropic_api_key'").get()?.value;
  if (!apiKey) return { ok: false, error: 'No Anthropic API key set in Settings' };

  const prompt = `You are a billing expert. Review this invoice and give concise feedback:

Invoice #${inv.invoice_no}
Customer: ${inv.customer_name}
Date: ${inv.date} | Due: ${inv.due_date || 'N/A'}
Status: ${inv.status}

Items:
${items.map(i => `- ${i.name}: ${i.qty} ${i.unit} × ₹${i.price} (Tax: ${i.tax_pct}%) = ₹${i.total}`).join('\n')}

Subtotal: ₹${inv.subtotal} | Tax: ₹${inv.tax_total} | Discount: ₹${inv.discount} | Grand Total: ₹${inv.grand_total}
Notes: ${inv.notes || 'None'}

Provide:
1. ✅ What looks good
2. ⚠️ Potential issues or missing info
3. 💡 Suggestions to improve this invoice`;

  try {
    const https = require('https');
    const body = JSON.stringify({
      model: 'claude-opus-4-5',
      max_tokens: 600,
      messages: [{ role: 'user', content: prompt }],
    });
    const review = await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            resolve(parsed.content?.[0]?.text || 'No response');
          } catch { reject(new Error('Parse error')); }
        });
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
    return { ok: true, review };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
