/**
 * renderer.js  –  BillingPro Frontend Logic
 * Handles all UI: routing, dashboard, invoice builder, materials,
 * customers, drive sync, settings, AI review
 */

'use strict';

/* ── State ──────────────────────────────────────────────────────────────── */
let settings  = {};
let materials = [];
let customers = [];
let invoiceItems = [];
let editingInvoiceId = null;
let waModalOpen = false;

/* ── Init ───────────────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', async () => {
  await loadGlobals();
  bindNav();
  navigate('dashboard');

  // Listen for connectivity / sync events
  window.api.onConnectivityChange(({ online }) => {
    document.getElementById('connStatus').innerHTML =
      `<span class="dot ${online ? 'online' : 'offline'}"></span>
       <span id="connLabel">${online ? 'Online' : 'Offline'}</span>`;
  });
  window.api.onSyncComplete(({ synced }) => {
    toast(`☁️ ${synced} invoice(s) synced to Drive`, 'info');
  });
  window.api.onWhatsAppStatus(() => {
    if (waModalOpen) refreshWhatsAppSetup();
  });
});

async function loadGlobals() {
  [settings, materials, customers] = await Promise.all([
    window.api.getSettings(),
    window.api.listMaterials(),
    window.api.listCustomers(),
  ]);
}

/* ── Navigation ─────────────────────────────────────────────────────────── */
function bindNav() {
  document.querySelectorAll('[data-page]').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      navigate(el.dataset.page);
    });
  });
}

function navigate(page, data = {}) {
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === page);
  });
  const content = document.getElementById('content');
  const pages = {
    'dashboard':   renderDashboard,
    'new-invoice': () => renderNewInvoice(data.id),
    'invoices':    renderInvoices,
    'whatsapp':    renderWhatsApp,
    'materials':   renderMaterials,
    'customers':   renderCustomers,
    'drive':       renderDrive,
    'settings':    renderSettings,
  };
  if (pages[page]) pages[page](content);
}

/* ══════════════════════════════════════════════════════════════════════════
   DASHBOARD
══════════════════════════════════════════════════════════════════════════ */
async function renderDashboard(container) {
  container.innerHTML = `<div class="page-header">
    <div><div class="page-title">Dashboard</div>
    <div class="page-subtitle">Overview of your billing activity</div></div>
  </div>
  <div class="stats-grid" id="statsGrid">
    ${[1,2,3,4].map(() => `<div class="stat-card"><div class="stat-label">Loading…</div><div class="stat-value">—</div></div>`).join('')}
  </div>
  <div class="two-col">
    <div class="card">
      <div class="card-title">Recent Invoices</div>
      <div id="recentInvoices"></div>
    </div>
    <div class="card">
      <div class="card-title">Quick Actions</div>
      <div style="display:flex;flex-direction:column;gap:10px">
        <button class="btn btn-primary w-full" onclick="navigate('new-invoice')">+ Create New Invoice</button>
        <button class="btn btn-outline w-full" onclick="navigate('materials')">Manage Materials</button>
        <button class="btn btn-outline w-full" onclick="navigate('customers')">Manage Customers</button>
        <button class="btn btn-outline w-full" onclick="navigate('drive')">☁️ Drive Sync</button>
      </div>
    </div>
  </div>`;

  const stats = await window.api.getStats();
  const cur = settings.currency || '₹';

  document.getElementById('statsGrid').innerHTML = `
    <div class="stat-card gold">
      <div class="stat-label">Total Invoices</div>
      <div class="stat-value">${stats.total.c || 0}</div>
      <div class="stat-sub">All time</div>
    </div>
    <div class="stat-card green">
      <div class="stat-label">Total Revenue</div>
      <div class="stat-value">${cur}${fmt(stats.total.s)}</div>
      <div class="stat-sub">Grand total billed</div>
    </div>
    <div class="stat-card green">
      <div class="stat-label">Paid</div>
      <div class="stat-value">${cur}${fmt(stats.paid.s)}</div>
      <div class="stat-sub">${stats.paid.c || 0} invoices</div>
    </div>
    <div class="stat-card amber">
      <div class="stat-label">Outstanding</div>
      <div class="stat-value">${cur}${fmt(stats.unpaid.s)}</div>
      <div class="stat-sub">${stats.unpaid.c || 0} unpaid</div>
    </div>`;

  const recent = stats.recent || [];
  document.getElementById('recentInvoices').innerHTML = recent.length ? `
    <table><thead><tr>
      <th>Invoice</th><th>Customer</th><th>Amount</th><th>Status</th>
    </tr></thead><tbody>
    ${recent.map(i => `<tr style="cursor:pointer" onclick="navigate('new-invoice',{id:${i.id}})">
      <td class="text-gold">${i.invoice_no}</td>
      <td>${esc(i.customer_name)}</td>
      <td>${cur}${fmt(i.grand_total)}</td>
      <td><span class="badge badge-${i.status}">${i.status}</span></td>
    </tr>`).join('')}
    </tbody></table>` : `<div class="empty-state" style="padding:30px">
      <p>No invoices yet. Create your first invoice!</p></div>`;
}

/* ══════════════════════════════════════════════════════════════════════════
   INVOICE LIST
══════════════════════════════════════════════════════════════════════════ */
async function renderInvoices(container) {
  const all = await window.api.listInvoices();
  const cur = settings.currency || '₹';
  container.innerHTML = `
    <div class="page-header">
      <div><div class="page-title">Invoices</div>
      <div class="page-subtitle">${all.length} invoice(s) total</div></div>
      <div class="gap-8">
        <button class="btn btn-outline" onclick="exportInvoicesExcel()">Export Excel</button>
        <button class="btn btn-primary" onclick="navigate('new-invoice')">+ New Invoice</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="search-input"><input id="invSearch" placeholder="Search invoices…" oninput="filterInvoices()" /></div>
      <select id="statusFilter" onchange="filterInvoices()" style="width:auto">
        <option value="">All Status</option>
        <option value="unpaid">Unpaid</option>
        <option value="paid">Paid</option>
        <option value="cancelled">Cancelled</option>
      </select>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Invoice #</th><th>Customer</th><th>Date</th><th>Due</th>
          <th>Amount</th><th>Status</th><th>Synced</th><th>Actions</th>
        </tr></thead>
        <tbody id="invBody"></tbody>
      </table>
    </div>`;

  window._allInvoices = all;
  window._filterInvoices = () => {
    const q = document.getElementById('invSearch')?.value.toLowerCase() || '';
    const s = document.getElementById('statusFilter')?.value || '';
    return all.filter(i =>
      (!q || i.invoice_no.toLowerCase().includes(q) || i.customer_name.toLowerCase().includes(q)) &&
      (!s || i.status === s)
    );
  };
  filterInvoices();
}

window.filterInvoices = function() {
  const cur = settings.currency || '₹';
  const filtered = window._filterInvoices?.() || [];
  const tbody = document.getElementById('invBody');
  if (!tbody) return;
  tbody.innerHTML = filtered.length ? filtered.map(i => `
    <tr>
      <td class="text-gold">${esc(i.invoice_no)}</td>
      <td>${esc(i.customer_name)}</td>
      <td>${i.date}</td>
      <td>${i.due_date || '-'}</td>
      <td>${cur}${fmt(i.grand_total)}</td>
      <td><span class="badge badge-${i.status}">${i.status}</span></td>
      <td>${i.synced ? '<span class="badge badge-synced">Synced</span>' : '<span style="color:var(--text-muted);font-size:11px">Pending</span>'}</td>
      <td><div class="td-actions">
        <button class="btn btn-sm btn-outline" onclick="navigate('new-invoice',{id:${i.id}})">Edit</button>
        <button class="btn btn-sm btn-outline" onclick="quickPDF(${i.id})">PDF</button>
        <button class="btn btn-sm btn-outline" onclick="quickPrint(${i.id})">Print</button>
        <button class="btn btn-sm btn-danger" onclick="deleteInvoice(${i.id})">Del</button>
      </div></td>
    </tr>`).join('') : `<tr><td colspan="8">
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/>
          <rect x="9" y="3" width="6" height="4" rx="1"/>
        </svg>
        <h3>No invoices found</h3><p>Create your first invoice</p>
      </div></td></tr>`;
};

window.deleteInvoice = async function(id) {
  if (!confirm('Delete this invoice? This cannot be undone.')) return;
  await window.api.deleteInvoice(id);
  toast('Invoice deleted', 'success');
  navigate('invoices');
};

window.quickPDF = async function(id) {
  const res = await window.api.generatePDF(id);
  if (res.ok) { window.api.openPDF(res.path); toast('PDF generated!', 'success'); }
  else toast('PDF error: ' + res.error, 'error');
};

window.quickPrint = async function(id) {
  const res = await window.api.generatePDF(id);
  if (!res.ok) {
    toast('PDF error: ' + res.error, 'error');
    return;
  }
  const silent = String(settings.print_silent) === '1' || String(settings.print_silent) === 'true';
  const printRes = await window.api.printPDF(res.path, { silent });
  if (printRes.ok) toast(silent ? 'Sent to default printer' : 'Print dialog opened', 'success');
  else toast('Print error: ' + (printRes.error || 'Unknown error'), 'error');
};

/* ══════════════════════════════════════════════════════════════════════════
   NEW / EDIT INVOICE
══════════════════════════════════════════════════════════════════════════ */
async function renderNewInvoice(container, id) {
  // If called from navigate with data.id, id is passed correctly
  // But container is the DOM element when called from renderDashboard → navigate
  if (container && container instanceof HTMLElement) {
    // called from navigate properly
  }

  editingInvoiceId = id || null;
  invoiceItems = [];

  let inv = null;
  if (editingInvoiceId) {
    inv = await window.api.getInvoice(editingInvoiceId);
    if (inv) {
      invoiceItems = (inv.items || []).map(it => ({ ...it }));
    }
  }

  const today = new Date().toISOString().split('T')[0];
  const dueDefault = new Date(Date.now() + 30*86400000).toISOString().split('T')[0];
  const cur = settings.currency || '₹';

  document.getElementById('content').innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">${editingInvoiceId ? 'Edit Invoice' : 'New Invoice'}</div>
        <div class="page-subtitle">${inv?.invoice_no || 'Auto-assigned on save'}</div>
      </div>
      <div class="gap-8">
        ${editingInvoiceId ? `
          <button class="btn btn-outline" onclick="doAIReview()">🤖 AI Review</button>
          <button class="btn btn-outline" onclick="doPDF()">📄 Generate PDF</button>
          <button class="btn btn-outline" onclick="doPrint()">🖨️ Print</button>` : ''}
        <button class="btn btn-ghost" onclick="navigate('invoices')">Cancel</button>
        <button class="btn btn-primary" onclick="saveInvoice()">💾 Save Invoice</button>
      </div>
    </div>

    <div class="invoice-wrap">
      <div>
        <!-- Customer + Dates -->
        <div class="card" style="margin-bottom:16px">
          <div class="form-grid">
            <div class="form-group">
              <label>Customer</label>
              <select id="custSelect" onchange="onCustSelect()">
                <option value="">-- Select or type below --</option>
                ${customers.map(c => `<option value="${c.id}" ${inv?.customer_id==c.id?'selected':''}>${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Customer Name (required)</label>
              <input id="custName" value="${esc(inv?.customer_name||'')}" placeholder="Enter name" />
            </div>
            <div class="form-group">
              <label>Customer Phone (with country code)</label>
              <input id="custPhone" value="${esc(inv?.customer_phone||'')}" placeholder="e.g. 919876543210" />
            </div>
            <div class="form-group">
              <label>Invoice Date</label>
              <input type="date" id="invDate" value="${inv?.date||today}" />
            </div>
            <div class="form-group">
              <label>Due Date</label>
              <input type="date" id="invDue" value="${inv?.due_date||dueDefault}" />
            </div>
            <div class="form-group">
              <label>Status</label>
              <select id="invStatus">
                ${['unpaid','paid','cancelled'].map(s =>
                  `<option value="${s}" ${(inv?.status||'unpaid')===s?'selected':''}>${s.charAt(0).toUpperCase()+s.slice(1)}</option>`
                ).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Discount (${cur})</label>
              <input type="number" id="invDiscount" min="0" value="${inv?.discount||0}" oninput="recalcTotals()" />
            </div>
            <div class="form-group full">
              <label>Notes</label>
              <textarea id="invNotes">${esc(inv?.notes||'')}</textarea>
            </div>
          </div>
        </div>

        <!-- Line Items -->
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <div class="card-title" style="margin-bottom:0">Line Items</div>
            <button class="btn btn-outline btn-sm" onclick="addItem()">+ Add Item</button>
          </div>
          <div class="items-table-wrap">
            <div class="items-header">
              <span>Item Name</span><span>Unit</span><span>Qty</span>
              <span>Price (${cur})</span><span>Tax%</span><span>Amount</span><span></span>
            </div>
            <div id="itemsBody"></div>
          </div>
          <button class="btn btn-ghost btn-sm mt-16" onclick="addItem()">+ Add row</button>
          <p class="text-muted" style="font-size:12px;margin-top:10px">Tip: Add items quickly from Materials on the right.</p>
        </div>
      </div>

      <!-- Sidebar Totals -->
      <div>
        <div class="card totals-box">
          <div class="card-title">Summary</div>
          <div class="total-row"><span class="text-muted">Subtotal</span><span id="tSub">${cur}0.00</span></div>
          <div class="total-row"><span class="text-muted">Tax</span><span id="tTax">${cur}0.00</span></div>
          <div class="total-row"><span class="text-muted">Discount</span><span id="tDisc">${cur}0.00</span></div>
          <div class="total-row grand"><span>Grand Total</span><span id="tGrand">${cur}0.00</span></div>
        </div>

        <!-- Material quick-add -->
        <div class="card mt-16">
          <div class="card-title">Add from Materials</div>
          <div class="search-input" style="max-width:none;margin-bottom:10px">
            <input id="matSearch" placeholder="Search materials..." oninput="filterMaterialQuickAdd()" />
          </div>
          <div style="display:flex;flex-direction:column;gap:8px" id="matList">
            ${materials.length===0 ? `<span class="text-muted" style="font-size:12px">No materials yet. Add materials first.</span>
            <button class="btn btn-outline btn-sm" onclick="navigate('materials')">Go to Materials</button>` : ''}
          </div>
        </div>
      </div>
    </div>`;

  // Render existing items
  invoiceItems.forEach(() => {}); // items already in array
  renderItems();
  renderMaterialQuickAdd();
  recalcTotals();
}

window.onCustSelect = function() {
  const id = parseInt(document.getElementById('custSelect').value);
  const c = customers.find(x => x.id === id);
  if (c) {
    document.getElementById('custName').value = c.name;
    document.getElementById('custPhone').value = c.phone || '';
  }
};

window.addItem = function(mat = null) {
  invoiceItems.push({
    material_id: mat?.id || null,
    name:    mat?.name    || '',
    unit:    mat?.unit    || 'pcs',
    qty:     1,
    price:   mat?.price   || 0,
    tax_pct: mat?.tax_pct || 0,
    tax_amt: 0,
    total:   0,
  });
  renderItems();
  recalcTotals();
};

window.addMaterial = function(id) {
  const mat = materials.find(m => m.id === id);
  if (mat) addItem(mat);
};

window.filterMaterialQuickAdd = function() {
  renderMaterialQuickAdd();
};

function renderMaterialQuickAdd() {
  const list = document.getElementById('matList');
  if (!list) return;

  if (materials.length === 0) {
    list.innerHTML = `<span class="text-muted" style="font-size:12px">No materials yet. Add materials first.</span>
      <button class="btn btn-outline btn-sm" onclick="navigate('materials')">Go to Materials</button>`;
    return;
  }

  const q = (document.getElementById('matSearch')?.value || '').trim().toLowerCase();
  const cur = settings.currency || '₹';
  const filtered = materials.filter(m => !q || m.name.toLowerCase().includes(q));

  if (!filtered.length) {
    list.innerHTML = '<span class="text-muted" style="font-size:12px">No materials found for this search.</span>';
    return;
  }

  list.innerHTML = filtered.slice(0, 20).map(m => `
    <button class="btn btn-ghost" style="justify-content:space-between;font-size:12px;padding:7px 10px;border:1px solid var(--border);border-radius:7px"
      onclick="addMaterial(${m.id})">
      <span>${esc(m.name)}</span>
      <span class="text-gold">${cur}${fmt(m.price)}/${m.unit}</span>
    </button>`).join('');
}

function renderItems() {
  const body = document.getElementById('itemsBody');
  if (!body) return;
  if (invoiceItems.length === 0) {
    body.innerHTML = `<div class="empty-state" style="padding:20px 10px">
      <p>No item added yet. Use <strong>Add from Materials</strong> or click <strong>+ Add Item</strong>.</p>
    </div>`;
    return;
  }
  body.innerHTML = invoiceItems.map((it, i) => `
    <div class="item-row" id="irow${i}">
      <div><input value="${esc(it.name)}" placeholder="Item description"
        onchange="itemChange(${i},'name',this.value)" /></div>
      <div>
        <select onchange="itemChange(${i},'unit',this.value)">
          ${['pcs','kg','g','l','ml','m','ft','hr','day','set'].map(u =>
            `<option ${it.unit===u?'selected':''}>${u}</option>`).join('')}
        </select>
      </div>
      <div><input type="number" min="0" step="0.01" value="${it.qty}"
        onchange="itemChange(${i},'qty',+this.value)" /></div>
      <div><input type="number" min="0" step="0.01" value="${it.price}"
        onchange="itemChange(${i},'price',+this.value)" /></div>
      <div><input type="number" min="0" max="100" value="${it.tax_pct}"
        onchange="itemChange(${i},'tax_pct',+this.value)" /></div>
      <div style="display:flex;align-items:center;padding:6px 10px;font-weight:600;font-size:13px">
        ${settings.currency||'₹'}${fmt(it.total)}
      </div>
      <div><button class="btn btn-icon btn-danger" onclick="removeItem(${i})">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>
        </svg></button></div>
    </div>`).join('');
}

window.itemChange = function(i, field, val) {
  invoiceItems[i][field] = val;
  const it = invoiceItems[i];
  const base = it.qty * it.price;
  it.tax_amt = base * (it.tax_pct / 100);
  it.total   = base + it.tax_amt;
  recalcTotals();
  // Update total display in row without full re-render
  const row = document.getElementById(`irow${i}`);
  if (row) {
    const cells = row.querySelectorAll('div');
    if (cells[5]) cells[5].textContent = `${settings.currency||'₹'}${fmt(it.total)}`;
  }
};

window.removeItem = function(i) {
  invoiceItems.splice(i, 1);
  renderItems();
  recalcTotals();
};

window.recalcTotals = function() {
  const cur = settings.currency || '₹';
  const subtotal  = invoiceItems.reduce((s, it) => s + (it.qty * it.price), 0);
  const taxTotal  = invoiceItems.reduce((s, it) => s + (it.tax_amt || 0), 0);
  const discount  = parseFloat(document.getElementById('invDiscount')?.value || 0);
  const grand     = subtotal + taxTotal - discount;

  setText('tSub',   `${cur}${fmt(subtotal)}`);
  setText('tTax',   `${cur}${fmt(taxTotal)}`);
  setText('tDisc',  `${cur}${fmt(discount)}`);
  setText('tGrand', `${cur}${fmt(Math.max(0, grand))}`);
};

window.saveInvoice = async function() {
  const custName = document.getElementById('custName')?.value.trim();
  if (!custName) { toast('Please enter a customer name', 'error'); return; }
  if (invoiceItems.length === 0) { toast('Add at least one item', 'error'); return; }

  const subtotal  = invoiceItems.reduce((s, it) => s + (it.qty * it.price), 0);
  const taxTotal  = invoiceItems.reduce((s, it) => s + (it.tax_amt || 0), 0);
  const discount  = parseFloat(document.getElementById('invDiscount')?.value || 0);
  const grand     = Math.max(0, subtotal + taxTotal - discount);

  const invoice = {
    id:            editingInvoiceId,
    customer_id:   parseInt(document.getElementById('custSelect')?.value) || null,
    customer_name: custName,
    customer_phone: document.getElementById('custPhone')?.value.trim() || '',
    date:          document.getElementById('invDate')?.value,
    due_date:      document.getElementById('invDue')?.value,
    subtotal, tax_total: taxTotal, discount, grand_total: grand,
    status:        document.getElementById('invStatus')?.value || 'unpaid',
    notes:         document.getElementById('invNotes')?.value,
  };

  const res = await window.api.saveInvoice({ invoice, items: invoiceItems });
  if (res.id) {
    editingInvoiceId = res.id;
    toast(`Invoice ${res.invoice_no || ''} saved!`, 'success');
    navigate('invoices');
  }
};

window.doPDF = async function() {
  if (!editingInvoiceId) { toast('Save invoice first', 'error'); return; }
  const res = await window.api.generatePDF(editingInvoiceId);
  if (res.ok) { window.api.openPDF(res.path); toast('PDF opened!', 'success'); }
  else toast(res.error, 'error');
};

window.doPrint = async function() {
  if (!editingInvoiceId) { toast('Save invoice first', 'error'); return; }
  const res = await window.api.generatePDF(editingInvoiceId);
  if (!res.ok) {
    toast('PDF error: ' + res.error, 'error');
    return;
  }
  const silent = String(settings.print_silent) === '1' || String(settings.print_silent) === 'true';
  const printRes = await window.api.printPDF(res.path, { silent });
  if (printRes.ok) toast(silent ? 'Sent to default printer' : 'Print dialog opened', 'success');
  else toast('Print error: ' + (printRes.error || 'Unknown error'), 'error');
};

/* ══════════════════════════════════════════════════════════════════════════
   WHATSAPP
══════════════════════════════════════════════════════════════════════════ */
async function renderWhatsApp(container) {
  const [all, waStatus] = await Promise.all([
    window.api.listInvoices(),
    window.api.getWhatsAppStatus(),
  ]);

  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-title">WhatsApp Delivery</div>
        <div class="page-subtitle">Send invoice PDFs from one dedicated section</div>
      </div>
      <div class="gap-8">
        <button class="btn btn-outline" onclick="openWhatsAppSetup()">Connect WhatsApp</button>
        <button class="btn btn-primary" onclick="refreshWhatsAppPage()">Refresh</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="total-row">
        <span class="text-muted">Connection Status</span>
        <span class="${waStatus.ready ? 'text-green' : 'text-amber'}" style="font-weight:600">${waStatus.ready ? 'Connected' : 'Not connected'}</span>
      </div>
      ${waStatus.error ? `<div style="font-size:12px;color:var(--red);margin-top:8px">${esc(waStatus.error)}</div>` : ''}
    </div>

    <div class="toolbar">
      <div class="search-input"><input id="waSearch" placeholder="Search invoice/customer..." oninput="filterWhatsAppInvoices()" /></div>
      <select id="waStatusFilter" onchange="filterWhatsAppInvoices()" style="width:auto">
        <option value="">All WhatsApp Status</option>
        <option value="pending">Pending</option>
        <option value="sent">Sent</option>
        <option value="not_on_whatsapp">No WhatsApp</option>
        <option value="failed">Failed</option>
      </select>
    </div>

    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Invoice #</th><th>Customer</th><th>Phone</th><th>Amount</th><th>WhatsApp</th><th>Actions</th>
        </tr></thead>
        <tbody id="waBody"></tbody>
      </table>
    </div>`;

  window._waInvoices = all;
  window._filterWaInvoices = () => {
    const q = document.getElementById('waSearch')?.value.toLowerCase() || '';
    const s = document.getElementById('waStatusFilter')?.value || '';
    return all.filter(i =>
      (!q || i.invoice_no.toLowerCase().includes(q) || i.customer_name.toLowerCase().includes(q) || (i.customer_phone || '').toLowerCase().includes(q)) &&
      (!s || (i.whatsapp_status || 'pending') === s)
    );
  };

  filterWhatsAppInvoices();
}

window.refreshWhatsAppPage = function() {
  navigate('whatsapp');
};

window.filterWhatsAppInvoices = function() {
  const cur = settings.currency || '₹';
  const filtered = window._filterWaInvoices?.() || [];
  const tbody = document.getElementById('waBody');
  if (!tbody) return;

  tbody.innerHTML = filtered.length ? filtered.map(i => `
    <tr>
      <td class="text-gold">${esc(i.invoice_no)}</td>
      <td>${esc(i.customer_name)}</td>
      <td>${esc(i.customer_phone || '-')}</td>
      <td>${cur}${fmt(i.grand_total)}</td>
      <td>${waStatusBadge(i.whatsapp_status)}</td>
      <td>
        <div class="td-actions">
          <button class="btn btn-sm btn-outline" onclick="navigate('new-invoice',{id:${i.id}})">Edit</button>
          <button class="btn btn-sm btn-success" onclick="sendWhatsAppInvoice(${i.id})">Send</button>
        </div>
      </td>
    </tr>
  `).join('') : `<tr><td colspan="6"><div class="empty-state"><h3>No invoices found</h3><p>Create invoices first, then send from here.</p></div></td></tr>`;
};

window.openWhatsAppSetup = async function() {
  waModalOpen = true;
  showModal('Connect WhatsApp', `
    <div id="waSetupBox" style="display:flex;flex-direction:column;gap:12px">
      <div class="ai-loading"><div class="spinner"></div><span>Preparing WhatsApp session…</span></div>
    </div>
    <div class="modal-footer" style="padding:0;margin-top:12px;border:none;justify-content:flex-end">
      <button class="btn btn-outline" onclick="refreshWhatsAppSetup()">Refresh</button>
      <button class="btn btn-primary" onclick="closeModal()">Close</button>
    </div>
  `);

  await window.api.connectWhatsApp();
  await refreshWhatsAppSetup();
};

window.refreshWhatsAppSetup = async function() {
  const box = document.getElementById('waSetupBox');
  if (!box) return;

  const status = await window.api.getWhatsAppStatus();
  if (status.ready) {
    box.innerHTML = `
      <div class="text-green" style="font-weight:600">WhatsApp connected</div>
      <p class="text-muted" style="font-size:12px">You can now send invoice PDFs from the invoice list or invoice editor.</p>
    `;
    return;
  }

  if (status.state === 'error') {
    box.innerHTML = `
      <div class="text-red" style="font-weight:600">Connection error</div>
      <p class="text-muted" style="font-size:12px">${esc(status.error || 'Unable to initialize WhatsApp')}</p>
    `;
    return;
  }

  const qr = await window.api.getWhatsAppQr();
  if (qr?.qrDataUrl) {
    box.innerHTML = `
      <p style="font-size:13px">Scan this QR with WhatsApp on your phone:</p>
      <img src="${qr.qrDataUrl}" alt="WhatsApp QR" style="width:220px;height:220px;align-self:center;border-radius:8px;border:1px solid var(--border);background:#fff;padding:8px" />
      <p class="text-muted" style="font-size:12px">WhatsApp mobile: Linked devices -> Link a device</p>
    `;
    return;
  }

  box.innerHTML = `<div class="ai-loading"><div class="spinner"></div><span>Waiting for QR code…</span></div>`;
};

window.sendWhatsAppInvoice = async function(id) {
  const result = await window.api.sendInvoiceWhatsApp(id);

  if (result.ok) {
    toast('Invoice sent via WhatsApp', 'success');
    if (document.getElementById('waBody')) navigate('whatsapp');
    return;
  }

  if (result.code === 'not_on_whatsapp') {
    alert('Customer is not using WhatsApp.');
    navigate('whatsapp');
    return;
  }

  if (result.code === 'not_ready') {
    toast('Connect WhatsApp first', 'info');
    await openWhatsAppSetup();
    return;
  }

  if (result.code === 'no_phone') {
    alert('Customer phone number is missing on this invoice.');
    return;
  }

  if (result.code === 'invalid_phone') {
    alert('Customer phone is invalid. India (+91) is default, so 10-digit mobile numbers are accepted.');
    return;
  }

  toast(result.error || 'Failed to send WhatsApp message', 'error');
};

window.doAIReview = async function() {
  if (!editingInvoiceId) { toast('Save invoice first', 'error'); return; }
  showModal('🤖 AI Invoice Review', `
    <div class="ai-loading"><div class="spinner"></div><span>Reviewing with Claude AI…</span></div>`);
  const res = await window.api.aiReviewInvoice(editingInvoiceId);
  if (res.ok) {
    document.getElementById('modalBody').innerHTML =
      `<div class="ai-review">${esc(res.review)}</div>`;
  } else {
    document.getElementById('modalBody').innerHTML =
      `<div class="ai-review text-red">${esc(res.error)}</div>
       <p class="text-muted mt-16" style="font-size:12px">Set your Anthropic API key in Settings to use AI Review.</p>`;
  }
};

/* ══════════════════════════════════════════════════════════════════════════
   MATERIALS
══════════════════════════════════════════════════════════════════════════ */
async function renderMaterials(container) {
  materials = await window.api.listMaterials();
  const cur = settings.currency || '₹';
  container.innerHTML = `
    <div class="page-header">
      <div><div class="page-title">Materials & Products</div>
      <div class="page-subtitle">${materials.length} item(s)</div></div>
      <div class="gap-8">
        <button class="btn btn-outline" onclick="importMaterialsExcel()">Import Excel</button>
        <button class="btn btn-primary" onclick="openMaterialModal()">+ Add Material</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Name</th><th>Unit</th><th>Price</th><th>Tax %</th><th>Actions</th></tr></thead>
        <tbody>
        ${materials.length ? materials.map(m => `<tr>
          <td>${esc(m.name)}</td><td>${m.unit}</td>
          <td>${cur}${fmt(m.price)}</td><td>${m.tax_pct}%</td>
          <td><div class="td-actions">
            <button class="btn btn-sm btn-outline" onclick="openMaterialModal(${m.id})">Edit</button>
            <button class="btn btn-sm btn-danger" onclick="delMaterial(${m.id})">Delete</button>
          </div></td>
        </tr>`).join('') : `<tr><td colspan="5">
          <div class="empty-state">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/>
            </svg>
            <h3>No materials yet</h3><p>Add materials to quickly fill invoices</p>
          </div></td></tr>`}
        </tbody>
      </table>
    </div>`;
}

window.openMaterialModal = async function(id = null) {
  const mat = id ? materials.find(m => m.id === id) : null;
  showModal(mat ? 'Edit Material' : 'Add Material', `
    <div class="form-grid">
      <div class="form-group full"><label>Name</label>
        <input id="mName" value="${esc(mat?.name||'')}" placeholder="e.g. Cement, Steel Rod" /></div>
      <div class="form-group"><label>Unit</label>
        <select id="mUnit">
          ${['pcs','kg','g','l','ml','m','ft','hr','day','set'].map(u =>
            `<option ${mat?.unit===u?'selected':''}>${u}</option>`).join('')}
        </select></div>
      <div class="form-group"><label>Price (${settings.currency||'₹'})</label>
        <input type="number" id="mPrice" min="0" step="0.01" value="${mat?.price||0}" /></div>
      <div class="form-group"><label>Tax %</label>
        <input type="number" id="mTax" min="0" max="100" value="${mat?.tax_pct||0}" /></div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveMaterial(${id||'null'})">Save</button>
    </div>`);
};

window.saveMaterial = async function(id) {
  const m = {
    id:      id || undefined,
    name:    document.getElementById('mName').value.trim(),
    unit:    document.getElementById('mUnit').value,
    price:   parseFloat(document.getElementById('mPrice').value) || 0,
    tax_pct: parseFloat(document.getElementById('mTax').value) || 0,
  };
  if (!m.name) { toast('Name required', 'error'); return; }
  await window.api.saveMaterial(m);
  materials = await window.api.listMaterials();
  closeModal();
  toast('Material saved!', 'success');
  navigate('materials');
};

window.delMaterial = async function(id) {
  if (!confirm('Delete this material?')) return;
  await window.api.deleteMaterial(id);
  materials = await window.api.listMaterials();
  toast('Material deleted', 'success');
  navigate('materials');
};

window.importMaterialsExcel = async function() {
  const res = await window.api.importMaterialsExcel();
  if (res?.cancelled) return;
  if (!res?.ok) {
    toast(res?.error || 'Material import failed', 'error');
    return;
  }
  toast(`Imported ${res.imported} material(s)${res.skipped ? `, skipped ${res.skipped}` : ''}`, 'success');
  navigate('materials');
};

/* ══════════════════════════════════════════════════════════════════════════
   CUSTOMERS
══════════════════════════════════════════════════════════════════════════ */
async function renderCustomers(container) {
  customers = await window.api.listCustomers();
  container.innerHTML = `
    <div class="page-header">
      <div><div class="page-title">Customers</div>
      <div class="page-subtitle">${customers.length} customer(s)</div></div>
      <div class="gap-8">
        <button class="btn btn-outline" onclick="importCustomersExcel()">Import Excel</button>
        <button class="btn btn-primary" onclick="openCustomerModal()">+ Add Customer</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>GSTIN</th><th>Actions</th></tr></thead>
        <tbody>
        ${customers.length ? customers.map(c => `<tr>
          <td>${esc(c.name)}</td><td>${c.phone||'-'}</td>
          <td>${c.email||'-'}</td><td>${c.gstin||'-'}</td>
          <td><div class="td-actions">
            <button class="btn btn-sm btn-outline" onclick="openCustomerModal(${c.id})">Edit</button>
            <button class="btn btn-sm btn-danger" onclick="delCustomer(${c.id})">Delete</button>
          </div></td>
        </tr>`).join('') : `<tr><td colspan="5">
          <div class="empty-state">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/>
              <circle cx="9" cy="7" r="4"/>
            </svg>
            <h3>No customers yet</h3><p>Add customers for faster invoicing</p>
          </div></td></tr>`}
        </tbody>
      </table>
    </div>`;
}

window.openCustomerModal = function(id = null) {
  const c = id ? customers.find(x => x.id === id) : null;
  showModal(c ? 'Edit Customer' : 'Add Customer', `
    <div class="form-grid">
      <div class="form-group"><label>Name *</label>
        <input id="cName" value="${esc(c?.name||'')}" /></div>
      <div class="form-group"><label>Phone</label>
        <input id="cPhone" value="${esc(c?.phone||'')}" /></div>
      <div class="form-group"><label>Email</label>
        <input type="email" id="cEmail" value="${esc(c?.email||'')}" /></div>
      <div class="form-group"><label>GSTIN</label>
        <input id="cGstin" value="${esc(c?.gstin||'')}" /></div>
      <div class="form-group full"><label>Address</label>
        <textarea id="cAddress">${esc(c?.address||'')}</textarea></div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveCustomer(${id||'null'})">Save</button>
    </div>`);
};

window.saveCustomer = async function(id) {
  const c = {
    id:      id || undefined,
    name:    document.getElementById('cName').value.trim(),
    phone:   document.getElementById('cPhone').value.trim(),
    email:   document.getElementById('cEmail').value.trim(),
    address: document.getElementById('cAddress').value.trim(),
    gstin:   document.getElementById('cGstin').value.trim(),
  };
  if (!c.name) { toast('Name required', 'error'); return; }
  await window.api.saveCustomer(c);
  customers = await window.api.listCustomers();
  closeModal();
  toast('Customer saved!', 'success');
  navigate('customers');
};

window.delCustomer = async function(id) {
  if (!confirm('Delete this customer?')) return;
  await window.api.deleteCustomer(id);
  customers = await window.api.listCustomers();
  toast('Customer deleted', 'success');
  navigate('customers');
};

window.importCustomersExcel = async function() {
  const res = await window.api.importCustomersExcel();
  if (res?.cancelled) return;
  if (!res?.ok) {
    toast(res?.error || 'Customer import failed', 'error');
    return;
  }
  toast(`Imported ${res.imported} customer(s)${res.skipped ? `, skipped ${res.skipped}` : ''}`, 'success');
  navigate('customers');
};

window.exportInvoicesExcel = async function() {
  const res = await window.api.exportInvoicesExcel();
  if (res?.cancelled) return;
  if (!res?.ok) {
    toast(res?.error || 'Invoice export failed', 'error');
    return;
  }
  toast(`Exported ${res.count} invoice(s) to Excel`, 'success');
};

/* ══════════════════════════════════════════════════════════════════════════
   GOOGLE DRIVE SYNC
══════════════════════════════════════════════════════════════════════════ */
async function renderDrive(container) {
  const authorized = await window.api.driveIsAuthorized();
  const syncLog = await window.api.driveSyncLog();

  container.innerHTML = `
    <div class="page-header">
      <div><div class="page-title">Google Drive Sync</div>
      <div class="page-subtitle">Auto-sync PDF invoices to Drive when online</div></div>
      ${authorized ? `<button class="btn btn-primary" onclick="manualSync()">☁️ Sync Now</button>` : ''}
    </div>

    <div class="two-col" style="align-items:start">
      <div>
        <div class="drive-status">
          <div class="drive-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="22" height="22">
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
            </svg>
          </div>
          <div>
            <div style="font-weight:600;font-size:13px">Status</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:3px">
              ${authorized
                ? '<span class="text-green">✓ Connected to Google Drive</span>'
                : '<span class="text-amber">⚠ Not connected</span>'}
            </div>
          </div>
          ${authorized ? `<button class="btn btn-sm btn-danger" style="margin-left:auto" onclick="revokeDrive()">Disconnect</button>` : ''}
        </div>

        ${syncLog ? `<div class="card" style="margin-bottom:16px">
          <div class="card-title">Last Sync</div>
          <div style="font-size:13px">
            <div class="total-row"><span class="text-muted">Time</span><span>${new Date(syncLog.time).toLocaleString()}</span></div>
            <div class="total-row" style="margin-top:8px"><span class="text-muted">Synced</span><span class="text-green">${syncLog.synced} file(s)</span></div>
            <div class="total-row" style="margin-top:8px"><span class="text-muted">Failed</span><span class="${syncLog.failed?'text-red':'text-muted'}">${syncLog.failed}</span></div>
          </div>
        </div>` : ''}

        ${!authorized ? `
        <div class="card">
          <div class="card-title">Setup Instructions</div>
          <div class="steps">
            <div class="step">
              <div class="step-num">1</div>
              <div class="step-body">
                <h4>Create Google Cloud Project</h4>
                <p>Go to <strong>console.cloud.google.com</strong> → Create project → Enable Google Drive API.</p>
              </div>
            </div>
            <div class="step">
              <div class="step-num">2</div>
              <div class="step-body">
                <h4>Create OAuth2 Credentials</h4>
                <p>APIs & Services → Credentials → Create → OAuth Client ID → Desktop App → Download JSON.</p>
              </div>
            </div>
            <div class="step">
              <div class="step-num">3</div>
              <div class="step-body">
                <h4>Upload Credentials File</h4>
                <button class="btn btn-outline btn-sm" style="margin-top:8px" onclick="uploadCreds()">📁 Upload credentials.json</button>
              </div>
            </div>
            <div class="step" id="authStep" style="${authorized?'':'display:none'}">
              <div class="step-num">4</div>
              <div class="step-body">
                <h4>Authorize BillingPro</h4>
                <p>If browser shows "localhost refused to connect", copy that full URL and paste it in the code box.</p>
                <button class="btn btn-primary btn-sm" style="margin-top:8px" onclick="startDriveAuth()">🔗 Open Auth URL</button>
              </div>
            </div>
          </div>
        </div>` : ''}
      </div>

      <div class="card">
        <div class="card-title">How it Works</div>
        <div style="display:flex;flex-direction:column;gap:12px;font-size:13px;color:var(--text-muted);line-height:1.6">
          <p>📶 BillingPro monitors your internet connection every 10 seconds.</p>
          <p>☁️ When you come online, all unsynced PDF invoices are automatically uploaded to your Google Drive.</p>
          <p>🔄 If an invoice was already uploaded, it gets updated in place.</p>
          <p>🔒 Only invoice PDFs are uploaded — no other data leaves your device.</p>
          <p>📂 Set a specific Drive Folder ID in Settings to organize your invoices.</p>
        </div>
      </div>
    </div>

    ${authorized ? `
    <div id="authCodeSection" class="card mt-16" style="display:none">
      <div class="card-title">Enter Auth Code</div>
      <div class="form-row">
        <input id="authCode" placeholder="Paste the authorization code here" />
        <button class="btn btn-primary" onclick="submitAuthCode()">Submit</button>
      </div>
    </div>` : `
    <div id="authCodeSection" class="card mt-16" style="display:none">
      <div class="card-title">Enter Auth Code</div>
      <div class="form-row">
        <input id="authCode" placeholder="Paste the authorization code here" />
        <button class="btn btn-primary" onclick="submitAuthCode()">Submit</button>
      </div>
    </div>`}`;
}

window.uploadCreds = async function() {
  const res = await window.api.driveUploadCredentials();
  if (res.ok) {
    toast('Credentials uploaded!', 'success');
    document.getElementById('authStep')?.style?.removeProperty('display');
  } else {
    toast(res.error || 'Upload cancelled', 'error');
  }
};

window.startDriveAuth = async function() {
  const res = await window.api.driveGetAuthUrl();
  if (res.ok) {
    await window.api.openExternalUrl(res.url);
    // Fallback: show URL
    showModal('Authorize BillingPro', `
      <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px">
        Open this URL in your browser, authorize the app, then paste the code below.
      </p>
      <p style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        If you are redirected to <strong>localhost</strong> and see "This site can't be reached", copy the full redirected URL from the browser address bar and paste it here.
      </p>
      <div class="code-block">${esc(res.url)}</div>
      <div class="form-row mt-16">
        <input id="inlineAuthCode" placeholder="Paste auth code or full redirected URL" />
        <button class="btn btn-primary" onclick="submitInlineCode()">Submit</button>
      </div>`);
  } else toast(res.error || 'Could not start Drive authorization', 'error');
};

window.submitInlineCode = async function() {
  const code = document.getElementById('inlineAuthCode')?.value.trim();
  if (!code) return;
  const res = await window.api.driveSetCode(code);
  if (res.ok) { toast('✅ Drive connected!', 'success'); closeModal(); navigate('drive'); }
  else toast(res.error || 'Auth failed', 'error');
};

window.submitAuthCode = async function() {
  const code = document.getElementById('authCode')?.value.trim();
  if (!code) return;
  const res = await window.api.driveSetCode(code);
  if (res.ok) { toast('✅ Drive connected!', 'success'); navigate('drive'); }
  else toast(res.error || 'Auth failed', 'error');
};

window.manualSync = async function() {
  toast('Syncing to Drive…', 'info');
  const res = await window.api.driveSyncNow();
  if (!res.ok) {
    toast(res.reason || 'Sync failed', 'error');
    navigate('drive');
    return;
  }

  if ((res.total || 0) === 0) {
    toast('No pending invoice PDFs to sync. Generate PDF first.', 'info');
  } else if ((res.failed || 0) > 0 || (res.missing || 0) > 0) {
    const reason = res.firstError ? ` | First error (${res.firstErrorInvoice || 'invoice'}): ${res.firstError}` : '';
    toast(`Synced ${res.synced}/${res.total}. Generated PDF: ${res.generated || 0}, Failed: ${res.failed || 0}, Missing PDF: ${res.missing || 0}${reason}`, 'info');
  } else {
    toast(`✅ Synced ${res.synced} file(s)${(res.generated || 0) ? ` (Generated ${res.generated} PDF)` : ''}`, 'success');
  }
  navigate('drive');
};

window.revokeDrive = async function() {
  if (!confirm('Disconnect Google Drive? You can reconnect anytime.')) return;
  await window.api.driveRevoke();
  toast('Drive disconnected', 'info');
  navigate('drive');
};

/* ══════════════════════════════════════════════════════════════════════════
   SETTINGS
══════════════════════════════════════════════════════════════════════════ */
async function renderSettings(container) {
  container.innerHTML = `
    <div class="page-header">
      <div><div class="page-title">Settings</div>
      <div class="page-subtitle">Business info, currency, API keys</div></div>
      <button class="btn btn-primary" onclick="saveSettings()">Save Settings</button>
    </div>
    <div class="two-col">
      <div class="card">
        <div class="card-title">Business Information</div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="form-group"><label>Business Name</label>
            <input id="sBizName" value="${esc(settings.business_name||'')}" /></div>
          <div class="form-group"><label>Address</label>
            <textarea id="sBizAddr">${esc(settings.business_address||'')}</textarea></div>
          <div class="form-group"><label>Phone</label>
            <input id="sBizPhone" value="${esc(settings.business_phone||'')}" /></div>
          <div class="form-group"><label>Email</label>
            <input type="email" id="sBizEmail" value="${esc(settings.business_email||'')}" /></div>
          <div class="form-group"><label>GSTIN</label>
            <input id="sBizGstin" value="${esc(settings.business_gstin||'')}" /></div>
        </div>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-title">Invoice Settings</div>
          <div style="display:flex;flex-direction:column;gap:14px">
            <div class="form-group"><label>Invoice Prefix</label>
              <input id="sPrefix" value="${esc(settings.invoice_prefix||'INV')}" placeholder="INV" /></div>
            <div class="form-group"><label>Currency Symbol</label>
              <input id="sCurrency" value="${esc(settings.currency||'₹')}" placeholder="₹" /></div>
            <div class="form-group">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
                <input type="checkbox" id="sSilentPrint" ${String(settings.print_silent) === '1' || String(settings.print_silent) === 'true' ? 'checked' : ''} />
                Silent print (default printer, no dialog)
              </label>
            </div>
            <div class="form-group"><label>Drive Folder ID <span class="text-muted">(optional)</span></label>
              <input id="sDriveFolder" value="${esc(settings.drive_folder_id||'')}" placeholder="Leave blank for root" /></div>
          </div>
        </div>
        <div class="card">
          <div class="card-title">🤖 AI Review (Claude)</div>
          <p style="font-size:12px;color:var(--text-muted);margin-bottom:12px;line-height:1.5">
            Add your Anthropic API key to enable AI-powered invoice review.
            Get one at <strong>console.anthropic.com</strong>
          </p>
          <div class="form-group"><label>Anthropic API Key</label>
            <input type="password" id="sApiKey" value="${esc(settings.anthropic_api_key||'')}" placeholder="sk-ant-…" /></div>
        </div>
      </div>
    </div>`;
}

window.saveSettings = async function() {
  const s = {
    business_name:    document.getElementById('sBizName')?.value || '',
    business_address: document.getElementById('sBizAddr')?.value || '',
    business_phone:   document.getElementById('sBizPhone')?.value || '',
    business_email:   document.getElementById('sBizEmail')?.value || '',
    business_gstin:   document.getElementById('sBizGstin')?.value || '',
    invoice_prefix:   document.getElementById('sPrefix')?.value || 'INV',
    currency:         document.getElementById('sCurrency')?.value || '₹',
    print_silent:     document.getElementById('sSilentPrint')?.checked ? '1' : '0',
    drive_folder_id:  document.getElementById('sDriveFolder')?.value || '',
    anthropic_api_key:document.getElementById('sApiKey')?.value || '',
  };
  await window.api.saveSettings(s);
  settings = { ...settings, ...s };
  toast('Settings saved!', 'success');
};

/* ── Helpers ────────────────────────────────────────────────────────────── */
function waStatusBadge(status) {
  const map = {
    sent: { cls: 'badge-synced', label: 'Sent' },
    not_on_whatsapp: { cls: 'badge-unpaid', label: 'No WhatsApp' },
    failed: { cls: 'badge-cancelled', label: 'Failed' },
    pending: { cls: 'badge-unpaid', label: 'Pending' },
  };
  const cfg = map[status] || map.pending;
  return `<span class="badge ${cfg.cls}">${cfg.label}</span>`;
}

function fmt(n) {
  const num = parseFloat(n) || 0;
  return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function esc(str) {
  return String(str || '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

/* ── Modal ──────────────────────────────────────────────────────────────── */
window.showModal = function(title, body) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = body;
  document.getElementById('modalOverlay').classList.add('show');
};
window.closeModal = function() {
  waModalOpen = false;
  document.getElementById('modalOverlay').classList.remove('show');
};

/* ── Toast ──────────────────────────────────────────────────────────────── */
window.toast = function(msg, type = 'info') {
  const container = document.getElementById('toastContainer');
  const div = document.createElement('div');
  div.className = `toast ${type}`;
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  div.innerHTML = `<span>${icons[type]||'ℹ️'}</span><span>${esc(msg)}</span>`;
  container.appendChild(div);
  setTimeout(() => div.remove(), 4000);
};

/* ── Patched navigate to pass data.id correctly ─────────────────────────── */
// Override navigate to fix the function signature when called with data.id
const _origNavigate = navigate;
window.navigate = function(page, data = {}) {
  if (page === 'new-invoice' && data.id) {
    editingInvoiceId = data.id;
    document.querySelectorAll('.nav-item').forEach(el => {
      el.classList.toggle('active', el.dataset.page === page);
    });
    renderNewInvoice(document.getElementById('content'), data.id);
  } else {
    _origNavigate(page, data);
  }
};
