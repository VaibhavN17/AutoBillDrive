/**
 * preload.js - Secure contextBridge between UI and Electron main process
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Window controls
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  close:    () => ipcRenderer.send('win-close'),

  // Settings
  getSettings:  ()   => ipcRenderer.invoke('settings-get-all'),
  saveSettings: (d)  => ipcRenderer.invoke('settings-save', d),
  getTemplate:  (n)  => ipcRenderer.invoke('templates-get', n),
  importCustomersExcel: () => ipcRenderer.invoke('customers-import-excel'),
  importMaterialsExcel: () => ipcRenderer.invoke('materials-import-excel'),
  exportInvoicesExcel:  () => ipcRenderer.invoke('invoices-export-excel'),

  // Materials
  listMaterials:   ()  => ipcRenderer.invoke('materials-list'),
  saveMaterial:    (m) => ipcRenderer.invoke('materials-save', m),
  deleteMaterial:  (id)=> ipcRenderer.invoke('materials-delete', id),

  // Customers
  listCustomers:  ()  => ipcRenderer.invoke('customers-list'),
  saveCustomer:   (c) => ipcRenderer.invoke('customers-save', c),
  deleteCustomer: (id)=> ipcRenderer.invoke('customers-delete', id),

  // Invoices
  listInvoices:       ()        => ipcRenderer.invoke('invoices-list'),
  getInvoice:         (id)      => ipcRenderer.invoke('invoices-get', id),
  saveInvoice:        (d)       => ipcRenderer.invoke('invoices-save', d),
  updateStatus:       (d)       => ipcRenderer.invoke('invoices-update-status', d),
  deleteInvoice:      (id)      => ipcRenderer.invoke('invoices-delete', id),
  getStats:           ()        => ipcRenderer.invoke('invoices-stats'),

  // PDF
  generatePDF: (id) => ipcRenderer.invoke('pdf-generate', id),
  openPDF:     (p)  => ipcRenderer.invoke('pdf-open', p),
  printPDF:    (p, options = {})  => ipcRenderer.invoke('pdf-print', { path: p, ...options }),
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),

  // Google Drive
  driveGetAuthUrl:      ()    => ipcRenderer.invoke('drive-get-auth-url'),
  driveSetCode:         (c)   => ipcRenderer.invoke('drive-set-code', c),
  driveSyncNow:         ()    => ipcRenderer.invoke('drive-sync-now'),
  driveIsAuthorized:    ()    => ipcRenderer.invoke('drive-is-authorized'),
  driveUploadCredentials: ()  => ipcRenderer.invoke('drive-upload-credentials'),
  driveSyncLog:         ()    => ipcRenderer.invoke('drive-sync-log'),
  driveRevoke:          ()    => ipcRenderer.invoke('drive-revoke'),

  // AI Review
  aiReviewInvoice: (id) => ipcRenderer.invoke('ai-review-invoice', id),

  // WhatsApp
  connectWhatsApp:      ()      => ipcRenderer.invoke('whatsapp-connect'),
  getWhatsAppStatus:    ()      => ipcRenderer.invoke('whatsapp-get-status'),
  getWhatsAppQr:        ()      => ipcRenderer.invoke('whatsapp-get-qr'),
  checkWhatsAppNumber:  (phone) => ipcRenderer.invoke('whatsapp-check-number', phone),
  sendInvoiceWhatsApp:  (id)    => ipcRenderer.invoke('whatsapp-send-invoice', id),

  // Events
  onConnectivityChange: (cb) => ipcRenderer.on('connectivity-change', (_, d) => cb(d)),
  onSyncComplete:       (cb) => ipcRenderer.on('sync-complete', (_, d) => cb(d)),
  onWhatsAppStatus:     (cb) => ipcRenderer.on('whatsapp-status', (_, d) => cb(d)),
});
