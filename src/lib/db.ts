import type { ClinicDatabase } from '../types/clinic.ts';
import { createCleanProductionDatabase, createSeedDatabase } from './seedData.ts';

const STORAGE_KEY = 'clearview_eye_clinic_sqlite_mirror_v5';

export function isCleanProductionBuild(): boolean {
  return String(import.meta.env.VITE_START_CLEAN || '').toLowerCase() === 'true';
}

export function generateRandomSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__?.invoke);
}

async function tauriInvoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!window.__TAURI_INTERNALS__?.invoke) {
    throw new Error('Tauri runtime is not available.');
  }
  return (await window.__TAURI_INTERNALS__.invoke(cmd, args)) as T;
}

/**
 * Loads the persisted database.
 * - Inside Tauri 2: connects to `sqlite:clinic.db` via tauri-plugin-sql and hydrates tables.
 * - Outside Tauri (browser preview): reads from localStorage mirrored storage.
 */
export function loadDatabase(): ClinicDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ClinicDatabase;
      if (parsed && parsed.settings && Array.isArray(parsed.patients)) {
        const seed = createSeedDatabase();
        return {
          ...parsed,
          lan: {
            ...seed.lan,
            ...(parsed.lan ?? {}),
            strictSingleHostGuard: parsed.lan?.strictSingleHostGuard ?? true,
          },
          users:
            parsed.needsFirstRunSetup === true
              ? Array.isArray(parsed.users)
                ? parsed.users
                : []
              : Array.isArray(parsed.users) && parsed.users.length > 0
                ? parsed.users
                : isCleanProductionBuild()
                  ? []
                  : seed.users,
          queue: Array.isArray(parsed.queue) ? parsed.queue : seed.queue,
          shifts: Array.isArray(parsed.shifts)
            ? parsed.shifts
            : isCleanProductionBuild() || parsed.deploymentMode === 'production'
              ? []
              : (seed.shifts ?? []),
          outreachTemplates:
            Array.isArray(parsed.outreachTemplates) && parsed.outreachTemplates.length > 0
              ? parsed.outreachTemplates
              : seed.outreachTemplates,
          outreachCampaigns: Array.isArray(parsed.outreachCampaigns)
            ? parsed.outreachCampaigns
            : seed.outreachCampaigns,
          outreachDefaults: {
            ...seed.outreachDefaults!,
            ...(parsed.outreachDefaults ?? {}),
          },
        };
      }
    }
  } catch (err) {
    console.warn('Could not load local clinic store, initializing seed data:', err);
  }
  const initial = isCleanProductionBuild()
    ? createCleanProductionDatabase()
    : createSeedDatabase();
  saveDatabase(initial);
  return initial;
}

export function saveDatabase(db: ClinicDatabase): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    console.error('Failed to persist local clinic store:', err);
  }

  // STRICT SINGLE-HOST GUARD:
  // Client workstations must NEVER write to a local clinic.db file.
  // All persistent clinical and billing records live solely on the single Host Server PC.
  if (db.lan?.mode === 'client') {
    return;
  }

  // When running natively inside Tauri 2 on the Host (or Standalone) PC, mirror settings immediately to SQLite via IPC.
  if (isTauriRuntime()) {
    const s = db.settings;
    void tauriInvoke('plugin:sql|execute', {
      db: 'sqlite:clinic.db',
      query: `
        INSERT INTO clinic_settings (
          id, clinic_name, specialty, tagline, address, phone, email, registration_no,
          logo_path, accent_color, default_paper_size, invoice_prefix, next_invoice_number,
          currency_symbol, tax_enabled, tax_label, tax_rate, header_note, footer_note,
          bank_details, show_logo, show_patient_id, show_barcode, show_signature_line,
          default_checkout_print, barcode_scanner_enabled, auto_deduct_stock, thermal_font_scale, updated_at
        ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
          clinic_name = excluded.clinic_name,
          specialty = excluded.specialty,
          tagline = excluded.tagline,
          address = excluded.address,
          phone = excluded.phone,
          email = excluded.email,
          registration_no = excluded.registration_no,
          logo_path = excluded.logo_path,
          accent_color = excluded.accent_color,
          default_paper_size = excluded.default_paper_size,
          invoice_prefix = excluded.invoice_prefix,
          next_invoice_number = excluded.next_invoice_number,
          currency_symbol = excluded.currency_symbol,
          tax_enabled = excluded.tax_enabled,
          tax_label = excluded.tax_label,
          tax_rate = excluded.tax_rate,
          header_note = excluded.header_note,
          footer_note = excluded.footer_note,
          bank_details = excluded.bank_details,
          show_logo = excluded.show_logo,
          show_patient_id = excluded.show_patient_id,
          show_barcode = excluded.show_barcode,
          show_signature_line = excluded.show_signature_line,
          default_checkout_print = excluded.default_checkout_print,
          barcode_scanner_enabled = excluded.barcode_scanner_enabled,
          auto_deduct_stock = excluded.auto_deduct_stock,
          thermal_font_scale = excluded.thermal_font_scale,
          updated_at = datetime('now')
      `,
      values: [
        s.clinicName, s.specialty, s.tagline, s.address, s.phone, s.email, s.registrationNo,
        s.logoDataUrl, s.accentColor, s.defaultPaperSize, s.invoicePrefix, s.nextInvoiceNumber,
        s.currencySymbol, s.taxEnabled ? 1 : 0, s.taxLabel, s.taxRate, s.headerNote, s.footerNote,
        s.bankDetails, s.showLogo ? 1 : 0, s.showPatientId ? 1 : 0, s.showBarcode ? 1 : 0,
        s.showSignatureLine ? 1 : 0, s.defaultCheckoutPrint, s.barcodeScannerEnabled ? 1 : 0,
        s.autoDeductStock ? 1 : 0, s.thermalFontScale,
      ],
    }).catch((err) => {
      console.warn('SQLite background sync skipped:', err);
    });
  }
}

export async function saveLogoToLocalAppData(filename: string, dataUrl: string): Promise<string> {
  if (isTauriRuntime()) {
    try {
      await tauriInvoke<string>('save_clinic_logo', {
        filename,
        base64Data: dataUrl,
      });
    } catch (err) {
      console.warn('Native logo copy failed, falling back to inline data URL:', err);
    }
  }
  return dataUrl;
}

export async function triggerNativeSqliteBackup(defaultFilename: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    const dest = await tauriInvoke<string | null>('plugin:dialog|save', {
      options: {
        defaultPath: defaultFilename,
        filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite'] }],
      },
    });
    if (!dest) return null;
    return await tauriInvoke<string>('backup_sqlite_db', { destinationPath: dest });
  } catch (err) {
    console.warn('Native SQLite backup failed:', err);
    return null;
  }
}

export interface DiscoveredHostInfo {
  host_id: string;
  host_name: string;
  host_ip: string;
  port: number;
  base_url: string;
  version: string;
  lock_active: boolean;
}

export interface HostGuardStatusInfo {
  is_hosting: boolean;
  host_id: string;
  host_name: string;
  host_ip: string;
  port: number;
  lock_file_present: boolean;
  db_journal_mode: string;
  single_writer_enforced: boolean;
}

export async function startLanHostServer(
  port: number,
  pairingCode: string
): Promise<{ ok: true; status: HostGuardStatusInfo } | { ok: false; error: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: 'PREVIEW_MODE' };
  }
  try {
    const status = await tauriInvoke<HostGuardStatusInfo>('start_lan_host', {
      port,
      pairingCode,
    });
    return { ok: true, status };
  } catch (err) {
    return {
      ok: false,
      error: typeof err === 'string' ? err : err instanceof Error ? err.message : String(err),
    };
  }
}

export async function releaseLanHostServer(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  try {
    await tauriInvoke('release_lan_host');
    return true;
  } catch (err) {
    console.warn('Could not release LAN host lock:', err);
    return false;
  }
}

export async function discoverLanHosts(): Promise<DiscoveredHostInfo[]> {
  if (!isTauriRuntime()) return [];
  try {
    return await tauriInvoke<DiscoveredHostInfo[]>('discover_lan_hosts');
  } catch {
    return [];
  }
}

export async function getHostGuardStatus(port: number): Promise<HostGuardStatusInfo | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await tauriInvoke<HostGuardStatusInfo>('get_host_guard_status', { port });
  } catch {
    return null;
  }
}

export function resetToDemoDatabase(): ClinicDatabase {
  const fresh = createSeedDatabase();
  saveDatabase(fresh);
  return fresh;
}

export function startCleanProductionDatabase(
  current?: ClinicDatabase,
  keepServices = true
): ClinicDatabase {
  const clean = createCleanProductionDatabase({
    keepServices,
    keepOutreachDefaults: current?.outreachDefaults,
  });
  saveDatabase(clean);
  return clean;
}

function sqlVal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

export function generateSqlDump(db: ClinicDatabase): string {
  const lines: string[] = [
    `-- ClearDesk Clinic SQLite Backup`,
    `-- Exported: ${new Date().toISOString()}`,
    `BEGIN TRANSACTION;`,
    '',
    `DELETE FROM payments;`,
    `DELETE FROM staff_shifts;`,
    `DELETE FROM invoice_items;`,
    `DELETE FROM invoices;`,
    `DELETE FROM prescriptions;`,
    `DELETE FROM visits;`,
    `DELETE FROM inventory_items;`,
    `DELETE FROM services;`,
    `DELETE FROM patients;`,
    `DELETE FROM queue_entries;`,
    `DELETE FROM clinic_settings;`,
    `DELETE FROM users;`,
    '',
  ];

  for (const u of db.users) {
    lines.push(
      `INSERT INTO users (id, username, full_name, role, title, pin_hash, salt, active, created_at) VALUES (${[
        u.id, u.username, u.fullName, u.role, u.title, u.pinHash, u.salt, u.active, u.createdAt,
      ].map(sqlVal).join(', ')});`
    );
  }

  const s = db.settings;
  lines.push(
    `INSERT INTO clinic_settings (id, clinic_name, specialty, tagline, address, phone, email, registration_no, logo_path, accent_color, default_paper_size, invoice_prefix, next_invoice_number, currency_symbol, tax_enabled, tax_label, tax_rate, header_note, footer_note, bank_details, show_logo, show_patient_id, show_barcode, show_signature_line, default_checkout_print, barcode_scanner_enabled, auto_deduct_stock, thermal_font_scale) VALUES (${[
      1, s.clinicName, s.specialty, s.tagline, s.address, s.phone, s.email, s.registrationNo,
      s.logoDataUrl, s.accentColor, s.defaultPaperSize, s.invoicePrefix, s.nextInvoiceNumber,
      s.currencySymbol, s.taxEnabled, s.taxLabel, s.taxRate, s.headerNote, s.footerNote,
      s.bankDetails, s.showLogo, s.showPatientId, s.showBarcode, s.showSignatureLine,
      s.defaultCheckoutPrint, s.barcodeScannerEnabled, s.autoDeductStock, s.thermalFontScale,
    ].map(sqlVal).join(', ')});`
  );

  for (const p of db.patients) {
    lines.push(
      `INSERT INTO patients (id, patient_code, full_name, date_of_birth, sex, phone, email, address, allergies, blood_group, created_at) VALUES (${[
        p.id, p.patientCode, p.fullName, p.dateOfBirth, p.sex, p.phone, p.email, p.address, p.allergies, p.bloodGroup, p.createdAt,
      ].map(sqlVal).join(', ')});`
    );
  }

  for (const q of db.queue) {
    lines.push(
      `INSERT INTO queue_entries (id, patient_id, patient_name, patient_code, checked_in_at, checked_in_by, assigned_doctor, visit_type, reason, priority, status, started_at, completed_at) VALUES (${[
        q.id, q.patientId, q.patientName, q.patientCode, q.checkedInAt, q.checkedInBy, q.assignedDoctor,
        q.visitType, q.reason, q.priority, q.status, q.startedAt ?? null, q.completedAt ?? null,
      ].map(sqlVal).join(', ')});`
    );
  }

  for (const v of db.visits) {
    lines.push(
      `INSERT INTO visits (id, patient_id, visit_date, specialty, clinician, chief_complaint, clinical_notes, vitals) VALUES (${[
        v.id, v.patientId, v.visitDate, v.specialty, v.clinician, v.chiefComplaint, v.clinicalNotes, v.vitals,
      ].map(sqlVal).join(', ')});`
    );
  }

  for (const rx of db.prescriptions) {
    lines.push(
      `INSERT INTO prescriptions (id, patient_id, visit_id, rx_number, rx_type, issued_date, prescriber, payload_json, notes) VALUES (${[
        rx.id, rx.patientId, rx.visitId ?? null, rx.rxNumber, rx.rxType, rx.issuedDate, rx.prescriber, JSON.stringify(rx.payload), rx.notes,
      ].map(sqlVal).join(', ')});`
    );
  }

  for (const srv of db.services) {
    lines.push(
      `INSERT INTO services (id, code, name, category, unit_price, description) VALUES (${[
        srv.id, srv.code, srv.name, srv.category, srv.unitPrice, srv.description,
      ].map(sqlVal).join(', ')});`
    );
  }

  for (const item of db.inventory) {
    lines.push(
      `INSERT INTO inventory_items (id, sku, barcode, name, category, batch_number, expiry_date, stock_qty, reorder_level, unit, cost_price, selling_price, updated_at) VALUES (${[
        item.id, item.sku, item.barcode, item.name, item.category, item.batchNumber, item.expiryDate,
        item.stockQty, item.reorderLevel, item.unit, item.costPrice, item.sellingPrice, item.updatedAt,
      ].map(sqlVal).join(', ')});`
    );
  }

  for (const inv of db.invoices) {
    lines.push(
      `INSERT INTO invoices (id, invoice_number, patient_id, patient_name, patient_code, issued_at, subtotal, discount_type, discount_value, discount_amount, tax_enabled, tax_label, tax_rate, tax_amount, total, amount_paid, balance_due, status, notes) VALUES (${[
        inv.id, inv.invoiceNumber, inv.patientId, inv.patientName, inv.patientCode, inv.issuedAt,
        inv.subtotal, inv.discountType, inv.discountValue, inv.discountAmount, inv.taxEnabled,
        inv.taxLabel, inv.taxRate, inv.taxAmount, inv.total, inv.amountPaid, inv.balanceDue, inv.status, inv.notes,
      ].map(sqlVal).join(', ')});`
    );
    for (const li of inv.items) {
      lines.push(
        `INSERT INTO invoice_items (id, invoice_id, item_type, ref_id, name, sku, quantity, unit_price, line_total) VALUES (${[
          li.id, inv.id, li.itemType, li.refId ?? null, li.name, li.sku ?? null, li.quantity, li.unitPrice, li.lineTotal,
        ].map(sqlVal).join(', ')});`
      );
    }
    for (const pay of inv.payments) {
      lines.push(
        `INSERT INTO payments (id, invoice_id, paid_at, method, amount, reference, cashier_id, cashier_name, shift_id) VALUES (${[
          pay.id,
          inv.id,
          pay.paidAt,
          pay.method,
          pay.amount,
          pay.reference,
          pay.cashierId ?? null,
          pay.cashierName ?? null,
          pay.shiftId ?? null,
        ].map(sqlVal).join(', ')});`
      );
    }
  }

  for (const sh of db.shifts ?? []) {
    lines.push(
      `INSERT INTO staff_shifts (id, staff_id, staff_name, staff_role, clock_in_at, clock_out_at, status, opening_float, expected_cash, counted_cash, cash_variance, cash_total, card_total, transfer_total, payment_count, notes, closed_by) VALUES (${[
        sh.id,
        sh.staffId,
        sh.staffName,
        sh.staffRole,
        sh.clockInAt,
        sh.clockOutAt ?? null,
        sh.status,
        sh.openingFloat,
        sh.expectedCash ?? null,
        sh.countedCash ?? null,
        sh.cashVariance ?? null,
        sh.cashTotal ?? null,
        sh.cardTotal ?? null,
        sh.transferTotal ?? null,
        sh.paymentCount ?? null,
        sh.notes,
        sh.closedBy ?? null,
      ].map(sqlVal).join(', ')});`
    );
  }

  lines.push('', `COMMIT;`);
  return lines.join('\n');
}

export function downloadTextFile(content: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatMoney(amount: number, currencySymbol = '₦'): string {
  return `${currencySymbol || '₦'}${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
