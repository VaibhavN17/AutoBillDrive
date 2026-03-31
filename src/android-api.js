/*
 * android-api.js
 * Fallback API used when Electron preload bridge is not available.
 * This enables the same UI to run offline in Android WebView/Capacitor.
 */
(function () {
  'use strict';

  if (window.api) return;

  const STORE_KEY = 'billingpro_mobile_state_v1';
  const defaultSettings = {
    business_name: 'My Business',
    business_address: '',
    business_phone: '',
    business_email: '',
    business_gstin: '',
    invoice_prefix: 'INV',
    currency: '₹',
    print_silent: '0',
    anthropic_api_key: '',
    drive_folder_id: '',
    invoice_seq: '1',
  };

  function emptyState() {
    return {
      settings: { ...defaultSettings },
      materials: [],
      customers: [],
      invoices: [],
      invoiceItems: [],
      counters: {
        materials: 1,
        customers: 1,
        invoices: 1,
        invoiceItems: 1,
      },
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return emptyState();
      const parsed = JSON.parse(raw);
      const merged = {
        ...emptyState(),
        ...parsed,
        settings: { ...defaultSettings, ...(parsed.settings || {}) },
        counters: { ...emptyState().counters, ...(parsed.counters || {}) },
      };
      return merged;
    } catch (err) {
      console.warn('Failed to read local state. Resetting.', err);
      return emptyState();
    }
  }

  let state = loadState();

  function saveState() {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  }

  function nextId(bucket) {
    const id = state.counters[bucket] || 1;
    state.counters[bucket] = id + 1;
    return id;
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function asNumber(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function generateInvoiceNo() {
    const prefix = (state.settings.invoice_prefix || 'INV').trim() || 'INV';
    const seq = Math.max(1, parseInt(state.settings.invoice_seq || '1', 10) || 1);
    state.settings.invoice_seq = String(seq + 1);
    return `${prefix}-${String(seq).padStart(4, '0')}`;
  }

  function calcItem(item) {
    const qty = asNumber(item.qty);
    const price = asNumber(item.price);
    const taxPct = asNumber(item.tax_pct);
    const base = qty * price;
    const tax = base * (taxPct / 100);
    return {
      ...item,
      qty,
      price,
      tax_pct: taxPct,
      tax_amt: tax,
      total: base + tax,
    };
  }

  function unsupported(message) {
    return { ok: false, error: message };
  }

  function invoiceHtml(invoice, items) {
    const currency = state.settings.currency || '₹';
    const rows = items.map((it) => {
      return `<tr>
        <td>${escapeHtml(it.name || '')}</td>
        <td>${escapeHtml(it.unit || 'pcs')}</td>
        <td>${it.qty}</td>
        <td>${currency}${it.price.toFixed(2)}</td>
        <td>${it.tax_pct}%</td>
        <td>${currency}${it.total.toFixed(2)}</td>
      </tr>`;
    }).join('');

    return `<!doctype html>
      <html><head><meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${escapeHtml(invoice.invoice_no || 'Invoice')}</title>
      <style>
        body{font-family:Arial,sans-serif;color:#111;padding:24px;max-width:900px;margin:0 auto}
        h1{margin:0 0 10px;font-size:26px}
        .muted{color:#555;font-size:13px}
        table{width:100%;border-collapse:collapse;margin-top:16px}
        th,td{border:1px solid #ddd;padding:8px;text-align:left;font-size:13px}
        th{background:#f3f4f6}
        .totals{margin-top:16px;max-width:360px;margin-left:auto}
        .row{display:flex;justify-content:space-between;padding:6px 0}
        .grand{font-weight:700;border-top:1px solid #ddd;padding-top:10px}
      </style></head>
      <body>
        <h1>Invoice ${escapeHtml(invoice.invoice_no || '')}</h1>
        <div class="muted">Customer: ${escapeHtml(invoice.customer_name || '')}</div>
        <div class="muted">Date: ${escapeHtml(invoice.date || '')} | Due: ${escapeHtml(invoice.due_date || '-')}</div>
        <table>
          <thead><tr><th>Item</th><th>Unit</th><th>Qty</th><th>Price</th><th>Tax</th><th>Total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="totals">
          <div class="row"><span>Subtotal</span><span>${currency}${asNumber(invoice.subtotal).toFixed(2)}</span></div>
          <div class="row"><span>Tax</span><span>${currency}${asNumber(invoice.tax_total).toFixed(2)}</span></div>
          <div class="row"><span>Discount</span><span>${currency}${asNumber(invoice.discount).toFixed(2)}</span></div>
          <div class="row grand"><span>Grand Total</span><span>${currency}${asNumber(invoice.grand_total).toFixed(2)}</span></div>
        </div>
      </body></html>`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function onlinePayload() {
    return { online: navigator.onLine };
  }

  const api = {
    minimize: () => {},
    maximize: () => {},
    close: () => {},

    getSettings: async () => ({ ...state.settings }),
    saveSettings: async (data) => {
      state.settings = { ...state.settings, ...(data || {}) };
      saveState();
      return { ok: true };
    },
    getTemplate: async () => null,

    listMaterials: async () => [...state.materials].sort((a, b) => a.name.localeCompare(b.name)),
    saveMaterial: async (m) => {
      if (!m) return;
      if (m.id) {
        state.materials = state.materials.map((x) => x.id === m.id ? { ...x, ...m } : x);
      } else {
        const created = { ...m, id: nextId('materials'), created_at: nowIso() };
        state.materials.push(created);
      }
      saveState();
    },
    deleteMaterial: async (id) => {
      state.materials = state.materials.filter((m) => m.id !== id);
      saveState();
    },

    listCustomers: async () => [...state.customers].sort((a, b) => a.name.localeCompare(b.name)),
    saveCustomer: async (c) => {
      if (!c) return;
      if (c.id) {
        state.customers = state.customers.map((x) => x.id === c.id ? { ...x, ...c } : x);
      } else {
        const created = { ...c, id: nextId('customers'), created_at: nowIso() };
        state.customers.push(created);
      }
      saveState();
    },
    deleteCustomer: async (id) => {
      state.customers = state.customers.filter((c) => c.id !== id);
      saveState();
    },

    listInvoices: async () => [...state.invoices]
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))),
    getInvoice: async (id) => {
      const inv = state.invoices.find((x) => x.id === id);
      if (!inv) return null;
      const items = state.invoiceItems
        .filter((x) => x.invoice_id === id)
        .sort((a, b) => a.id - b.id);
      return { ...inv, items };
    },
    saveInvoice: async (payload) => {
      const invoice = { ...(payload?.invoice || {}) };
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const normalizedItems = items.map(calcItem);

      let id = invoice.id;
      let invoiceNo = invoice.invoice_no;
      const existing = id ? state.invoices.find((x) => x.id === id) : null;

      if (existing) {
        invoiceNo = existing.invoice_no;
      }

      if (!id) {
        id = nextId('invoices');
        invoiceNo = generateInvoiceNo();
      }

      const record = {
        ...(existing || {}),
        ...invoice,
        id,
        invoice_no: invoiceNo,
        customer_name: invoice.customer_name || existing?.customer_name || '',
        date: invoice.date || existing?.date || new Date().toISOString().slice(0, 10),
        due_date: invoice.due_date || existing?.due_date || null,
        subtotal: asNumber(invoice.subtotal),
        tax_total: asNumber(invoice.tax_total),
        discount: asNumber(invoice.discount),
        grand_total: asNumber(invoice.grand_total),
        status: invoice.status || existing?.status || 'unpaid',
        notes: invoice.notes || '',
        synced: 0,
        created_at: existing?.created_at || nowIso(),
      };

      if (existing) {
        state.invoices = state.invoices.map((x) => x.id === id ? record : x);
      } else {
        state.invoices.push(record);
      }

      state.invoiceItems = state.invoiceItems.filter((x) => x.invoice_id !== id);
      normalizedItems.forEach((it) => {
        state.invoiceItems.push({
          ...it,
          id: nextId('invoiceItems'),
          invoice_id: id,
        });
      });

      saveState();
      return { id, invoice_no: invoiceNo };
    },
    updateStatus: async (d) => {
      const id = d?.id;
      const status = d?.status || 'unpaid';
      state.invoices = state.invoices.map((x) => x.id === id ? { ...x, status } : x);
      saveState();
      return { ok: true };
    },
    deleteInvoice: async (id) => {
      state.invoices = state.invoices.filter((x) => x.id !== id);
      state.invoiceItems = state.invoiceItems.filter((x) => x.invoice_id !== id);
      saveState();
    },
    getStats: async () => {
      const totalCount = state.invoices.length;
      const totalSum = state.invoices.reduce((s, x) => s + asNumber(x.grand_total), 0);
      const paid = state.invoices.filter((x) => x.status === 'paid');
      const unpaid = state.invoices.filter((x) => x.status === 'unpaid');
      const paidSum = paid.reduce((s, x) => s + asNumber(x.grand_total), 0);
      const unpaidSum = unpaid.reduce((s, x) => s + asNumber(x.grand_total), 0);
      const recent = [...state.invoices]
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
        .slice(0, 5);

      return {
        total: { c: totalCount, s: totalSum },
        paid: { c: paid.length, s: paidSum },
        unpaid: { c: unpaid.length, s: unpaidSum },
        recent,
      };
    },

    generatePDF: async (id) => {
      const invoice = state.invoices.find((x) => x.id === id);
      if (!invoice) return unsupported('Invoice not found');

      const items = state.invoiceItems.filter((x) => x.invoice_id === id).map(calcItem);
      const html = invoiceHtml(invoice, items);
      const blob = new Blob([html], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      return { ok: true, path: url };
    },
    openPDF: async (path) => {
      window.open(path, '_blank');
      return { ok: true };
    },
    printPDF: async (path) => {
      const w = window.open(path, '_blank');
      if (!w) return unsupported('Unable to open print window');
      setTimeout(() => {
        try { w.print(); } catch (_) {}
      }, 300);
      return { ok: true };
    },
    openExternalUrl: async (url) => {
      window.open(url, '_blank');
      return { ok: true };
    },

    driveGetAuthUrl: async () => unsupported('Drive sync is available in desktop build only'),
    driveSetCode: async () => unsupported('Drive sync is available in desktop build only'),
    driveSyncNow: async () => ({ ok: true, total: 0, synced: 0, generated: 0, failed: 0, missing: 0 }),
    driveIsAuthorized: async () => false,
    driveUploadCredentials: async () => unsupported('Drive sync is available in desktop build only'),
    driveSyncLog: async () => null,
    driveRevoke: async () => ({ ok: true }),

    aiReviewInvoice: async () => unsupported('AI review is available in desktop build only'),

    onConnectivityChange: (cb) => {
      if (typeof cb !== 'function') return;
      cb(onlinePayload());
      window.addEventListener('online', () => cb(onlinePayload()));
      window.addEventListener('offline', () => cb(onlinePayload()));
    },
    onSyncComplete: () => {},
  };

  window.api = api;

  document.addEventListener('DOMContentLoaded', function () {
    document.body.classList.add('mobile-web');
  });
})();