import { useState, useRef, useMemo, useEffect } from 'react';
import {
  Building2,
  FileText,
  Printer,
  Database,
  Upload,
  Trash2,
  Download,
  RotateCcw,
  ScanBarcode,
  FileCode2,
  Users,
  Mail,
  Sparkles,
} from 'lucide-react';
import type {
  ClinicDatabase,
  ClinicSettings,
  ClinicSpecialty,
  LanConfig,
  PaperSize,
  CheckoutPrintMode,
  ThermalFontScale,
  Invoice,
  OutreachDefaults,
  StaffUser,
} from '../types/clinic.ts';
import {
  saveLogoToLocalAppData,
  generateSqlDump,
  downloadTextFile,
  isTauriRuntime,
  triggerNativeSqliteBackup,
} from '../lib/db.ts';
import {
  A4InvoiceDocument,
  ThermalReceiptDocument,
  buildSampleInvoice,
} from '../components/InvoiceDocuments.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StaffNetworkSettings } from '../components/StaffNetworkSettings.tsx';
import { MessagingSettings } from '../components/MessagingSettings.tsx';

type SettingsTab = 'profile' | 'invoice' | 'printing' | 'network' | 'messaging' | 'database';

const ACCENT_PRESETS = [
  { name: 'Clinical Teal', value: '#0D6E6E' },
  { name: 'Slate Blue', value: '#1E4E79' },
  { name: 'Forest Sage', value: '#1F6B52' },
  { name: 'Deep Graphite', value: '#243442' },
  { name: 'Muted Indigo', value: '#3F4A8A' },
  { name: 'Warm Plum', value: '#6E3B5E' },
];

interface SettingsPageProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  initialTab?: SettingsTab | null;
  onConsumeInitialTab?: () => void;
  onUpdateSettings: (patch: Partial<ClinicSettings>) => void;
  onUpdateLan: (patch: Partial<LanConfig>) => void;
  onUpdateOutreachDefaults: (patch: Partial<OutreachDefaults>) => void;
  onSaveUser: (user: StaffUser, isNew: boolean) => void;
  onDeleteUser: (userId: string) => void;
  onRestoreDatabase: (next: ClinicDatabase) => void;
  onStartClean: () => void;
  onResetDemo: () => void;
  onPrintSample: (paper: PaperSize, invoice: Invoice) => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function SettingsPage({
  db,
  currentUser,
  initialTab,
  onConsumeInitialTab,
  onUpdateSettings,
  onUpdateLan,
  onUpdateOutreachDefaults,
  onSaveUser,
  onDeleteUser,
  onRestoreDatabase,
  onStartClean,
  onResetDemo,
  onPrintSample,
  onToast,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab ?? 'network');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
      onConsumeInitialTab?.();
    }
  }, [initialTab, onConsumeInitialTab]);
  const [previewThermalWidth, setPreviewThermalWidth] = useState<'80mm' | '58mm'>(
    db.settings.defaultPaperSize === '58mm' ? '58mm' : '80mm'
  );
  const [testScanInput, setTestScanInput] = useState('');
  const [confirmCleanOpen, setConfirmCleanOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<ClinicDatabase | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const settings = db.settings;
  const sampleInvoice = useMemo(() => buildSampleInvoice(settings), [settings]);

  const handleField = <K extends keyof ClinicSettings>(key: K, value: ClinicSettings[K]) => {
    onUpdateSettings({ [key]: value, updatedAt: new Date().toISOString() });
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onToast('Please select a PNG, JPG, SVG, or WebP image file.', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onToast('Logo must be smaller than 2 MB.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) return;
      const saved = await saveLogoToLocalAppData(file.name, dataUrl);
      handleField('logoDataUrl', saved);
      onToast('Clinic logo saved locally.', 'success');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleExportJsonBackup = () => {
    const payload: ClinicDatabase = { ...db, exportedAt: new Date().toISOString() };
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      JSON.stringify(payload, null, 2),
      `cleardesk-clinic-backup-${dateStamp}.json`,
      'application/json'
    );
    onToast('Backup JSON exported successfully.', 'success');
  };

  const handleNativeSqliteBackup = async () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (isTauriRuntime()) {
      const dest = await triggerNativeSqliteBackup(`clinic-backup-${dateStamp}.db`);
      if (dest) {
        onToast(`SQLite backup saved to ${dest}`, 'success');
      }
      return;
    }
    const sql = generateSqlDump(db);
    downloadTextFile(sql, `clinic-backup-${dateStamp}.sql`, 'application/sql');
    onToast('SQLite SQL dump exported for desktop import.', 'success');
  };

  const handleRestoreFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as ClinicDatabase;
        if (!parsed || !parsed.settings || !Array.isArray(parsed.patients) || !Array.isArray(parsed.invoices)) {
          onToast('Selected file is not a valid ClearDesk backup.', 'error');
          return;
        }
        setPendingRestore(parsed);
      } catch {
        onToast('Could not parse backup JSON file.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const tabs: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'profile', label: 'Clinic Profile', icon: Building2 },
    { id: 'invoice', label: 'Invoice & Receipt', icon: FileText },
    { id: 'printing', label: 'Printing & Hardware', icon: Printer },
    { id: 'network', label: 'Staff & Network', icon: Users },
    { id: 'messaging', label: 'Messaging', icon: Mail },
    { id: 'database', label: 'Backup & Restore', icon: Database },
  ];

  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] placeholder:text-[#8A99A6] focus-brand transition-colors';
  const labelClass = 'block text-[12px] font-medium text-[#3B4B57] mb-1.5';

  return (
    <div className="space-y-5">
      {/* Sub-navigation tabs */}
      <div className="flex items-center justify-between gap-4 flex-wrap border-b border-[#E3E8EC] pb-3">
        <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-lg overflow-x-auto">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-[13px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-[#121C24] shadow-xs'
                    : 'text-[#556572] hover:text-[#121C24]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="text-[12px] text-[#6B7A87] whitespace-nowrap">
          Changes save automatically to local storage
        </span>
      </div>

      {/* TAB 1: Clinic Profile & Branding */}
      {activeTab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">Clinic Identity</h2>
              <p className="text-[13px] text-[#556572] mt-0.5">
                Printed on A4 invoices, thermal receipts, prescriptions, and exported reports.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="clinic-name">Clinic Name</label>
                <input
                  id="clinic-name"
                  type="text"
                  className={inputClass}
                  value={settings.clinicName}
                  onChange={(e) => handleField('clinicName', e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="clinic-specialty">Practice Focus</label>
                <select
                  id="clinic-specialty"
                  className={inputClass}
                  value={settings.specialty}
                  onChange={(e) => handleField('specialty', e.target.value as ClinicSpecialty)}
                >
                  <option value="general_optometry">General Optometry</option>
                  <option value="optical_dispensary">Optical Dispensary</option>
                  <option value="retina_glaucoma">Retina & Glaucoma</option>
                  <option value="pediatric_contact">Pediatric & Contact Lens</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="clinic-tagline">Tagline</label>
                <input
                  id="clinic-tagline"
                  type="text"
                  className={inputClass}
                  value={settings.tagline}
                  onChange={(e) => handleField('tagline', e.target.value)}
                  placeholder="Short line shown under clinic name"
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="clinic-address">Street Address</label>
                <input
                  id="clinic-address"
                  type="text"
                  className={inputClass}
                  value={settings.address}
                  onChange={(e) => handleField('address', e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="clinic-phone">Phone Number</label>
                <input
                  id="clinic-phone"
                  type="text"
                  className={inputClass}
                  value={settings.phone}
                  onChange={(e) => handleField('phone', e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="clinic-email">Email Address</label>
                <input
                  id="clinic-email"
                  type="email"
                  className={inputClass}
                  value={settings.email}
                  onChange={(e) => handleField('email', e.target.value)}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="clinic-reg">Registration / License Number</label>
                <input
                  id="clinic-reg"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={settings.registrationNo}
                  onChange={(e) => handleField('registrationNo', e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5">
            {/* Logo upload */}
            <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
              <div>
                <h2 className="text-[15px] font-semibold text-[#121C24]">Clinic Logo</h2>
                <p className="text-[13px] text-[#556572] mt-0.5">
                  Saved offline inside the local app data folder. Recommended PNG or SVG under 2 MB.
                </p>
              </div>

              <div className="flex items-center gap-4">
                {settings.logoDataUrl ? (
                  <img
                    src={settings.logoDataUrl}
                    alt={settings.clinicName}
                    className="w-16 h-16 object-contain border border-[#E3E8EC] rounded-md bg-white p-1.5"
                  />
                ) : (
                  <div
                    className="w-16 h-16 rounded-md flex items-center justify-center text-white font-bold text-[18px] shrink-0"
                    style={{ backgroundColor: settings.accentColor }}
                  >
                    {(settings.clinicName || 'C').slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleLogoUpload}
                  />
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] text-[#121C24] cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Logo
                  </button>
                  {settings.logoDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        handleField('logoDataUrl', null);
                        onToast('Logo removed.', 'info');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Brand accent color */}
            <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
              <div>
                <h2 className="text-[15px] font-semibold text-[#121C24]">Brand Accent Color</h2>
                <p className="text-[13px] text-[#556572] mt-0.5">
                  Applied to active controls, invoice headers, and prescription titles.
                </p>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {ACCENT_PRESETS.map((preset) => {
                  const selected = settings.accentColor.toLowerCase() === preset.value.toLowerCase();
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      title={preset.name}
                      onClick={() => handleField('accentColor', preset.value)}
                      className={`w-8 h-8 rounded-md cursor-pointer transition-transform ${
                        selected ? 'ring-2 ring-offset-2 ring-[#121C24] scale-105' : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: preset.value }}
                    />
                  );
                })}
                <label className="inline-flex items-center gap-2 ml-2 text-[12px] text-[#556572]">
                  <span>Custom</span>
                  <input
                    type="color"
                    value={settings.accentColor}
                    onChange={(e) => handleField('accentColor', e.target.value)}
                    className="w-8 h-8 border border-[#D4DCE2] rounded cursor-pointer bg-white"
                  />
                </label>
              </div>
              <div className="font-mono text-[12px] text-[#556572]">
                Selected hex: <span className="text-[#121C24] font-medium">{settings.accentColor.toUpperCase()}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Invoice & Receipt Customization with LIVE side-by-side preview */}
      {activeTab === 'invoice' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Controls Column */}
          <div className="xl:col-span-5 bg-white border border-[#E3E8EC] rounded-lg p-5 space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">Document Layout & Numbering</h2>
              <p className="text-[13px] text-[#556572] mt-0.5">
                Every change updates both the A4 and thermal previews immediately.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div className="col-span-2">
                <span className={labelClass}>Default Paper Size</span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#EAEFF2] rounded-md">
                  {(['A4', '80mm', '58mm'] as PaperSize[]).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => {
                        handleField('defaultPaperSize', size);
                        if (size === '58mm' || size === '80mm') {
                          setPreviewThermalWidth(size);
                        }
                      }}
                      className={`py-1.5 text-[12px] font-medium rounded cursor-pointer transition-colors ${
                        settings.defaultPaperSize === size
                          ? 'bg-white text-[#121C24] shadow-xs'
                          : 'text-[#556572] hover:text-[#121C24]'
                      }`}
                    >
                      {size === 'A4' ? 'A4 Invoice' : `${size} Thermal`}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className={labelClass} htmlFor="inv-prefix">Invoice Prefix</label>
                <input
                  id="inv-prefix"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={settings.invoicePrefix}
                  onChange={(e) => handleField('invoicePrefix', e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="inv-next">Next Number</label>
                <input
                  id="inv-next"
                  type="number"
                  min={1}
                  className={`${inputClass} font-mono tabular-nums`}
                  value={settings.nextInvoiceNumber}
                  onChange={(e) => handleField('nextInvoiceNumber', Math.max(1, Number(e.target.value) || 1))}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="currency-sym">Currency Symbol</label>
                <input
                  id="currency-sym"
                  type="text"
                  maxLength={4}
                  className={`${inputClass} font-mono`}
                  value={settings.currencySymbol}
                  onChange={(e) => handleField('currencySymbol', e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="tax-label">Tax / VAT Label</label>
                <input
                  id="tax-label"
                  type="text"
                  className={inputClass}
                  value={settings.taxLabel}
                  onChange={(e) => handleField('taxLabel', e.target.value)}
                />
              </div>

              <div className="col-span-2 flex items-center justify-between gap-4 py-2 border-y border-[#EEF2F5]">
                <label className="flex items-center gap-2.5 text-[13px] font-medium text-[#121C24] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.taxEnabled}
                    onChange={(e) => handleField('taxEnabled', e.target.checked)}
                    className="w-4 h-4 accent-[#0D6E6E]"
                  />
                  Enable {settings.taxLabel || 'Tax'} on invoices
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    disabled={!settings.taxEnabled}
                    aria-label="Tax rate percentage"
                    className="w-20 px-2.5 py-1.5 text-[13px] font-mono tabular-nums bg-white border border-[#D4DCE2] rounded-md disabled:opacity-50"
                    value={settings.taxRate}
                    onChange={(e) => handleField('taxRate', Math.max(0, Number(e.target.value) || 0))}
                  />
                  <span className="text-[12px] text-[#556572]">%</span>
                </div>
              </div>

              <div className="col-span-2">
                <label className={labelClass} htmlFor="header-note">Header Note</label>
                <textarea
                  id="header-note"
                  rows={2}
                  className={inputClass}
                  value={settings.headerNote}
                  onChange={(e) => handleField('headerNote', e.target.value)}
                />
              </div>

              <div className="col-span-2">
                <label className={labelClass} htmlFor="footer-note">Footer Note</label>
                <textarea
                  id="footer-note"
                  rows={2}
                  className={inputClass}
                  value={settings.footerNote}
                  onChange={(e) => handleField('footerNote', e.target.value)}
                />
              </div>

              <div className="col-span-2">
                <label className={labelClass} htmlFor="bank-details">Bank / Payment Details (A4)</label>
                <input
                  id="bank-details"
                  type="text"
                  className={inputClass}
                  value={settings.bankDetails}
                  onChange={(e) => handleField('bankDetails', e.target.value)}
                />
              </div>
            </div>

            {/* Visibility toggles */}
            <div className="pt-2 border-t border-[#EEF2F5]">
              <div className="text-[12px] font-medium text-[#3B4B57] mb-2.5">Visible Fields</div>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { key: 'showLogo' as const, label: 'Clinic logo' },
                  { key: 'showPatientId' as const, label: 'Patient ID' },
                  { key: 'showBarcode' as const, label: 'Invoice barcode' },
                  { key: 'showSignatureLine' as const, label: 'Signature line' },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-center gap-2 text-[13px] text-[#121C24] cursor-pointer py-1"
                  >
                    <input
                      type="checkbox"
                      checked={settings[opt.key]}
                      onChange={(e) => handleField(opt.key, e.target.checked)}
                      className="w-4 h-4 accent-[#0D6E6E]"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Live Side-by-Side Previews */}
          <div className="xl:col-span-7 space-y-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-[15px] font-semibold text-[#121C24]">Live Side-by-Side Preview</h2>
                <p className="text-[12px] text-[#556572]">
                  Next number: <span className="font-mono text-[#121C24]">{sampleInvoice.invoiceNumber}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onPrintSample('A4', sampleInvoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print A4
                </button>
                <button
                  type="button"
                  onClick={() => onPrintSample(previewThermalWidth, sampleInvoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-brand text-white rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print {previewThermalWidth}
                </button>
              </div>
            </div>

            <div className="bg-[#EEF2F5] border border-[#DCE3E8] rounded-lg p-4 grid grid-cols-1 2xl:grid-cols-12 gap-4 items-start">
              {/* A4 Sheet Preview */}
              <div className="2xl:col-span-7 space-y-1.5 min-w-0">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#556572] px-0.5">
                  <span>A4 Invoice (210 × 297 mm)</span>
                  <span className="font-mono">PDF / Laser</span>
                </div>
                <div className="shadow-sm overflow-x-auto">
                  <A4InvoiceDocument settings={settings} invoice={sampleInvoice} compactPreview />
                </div>
              </div>

              {/* Thermal Receipt Preview */}
              <div className="2xl:col-span-5 space-y-1.5 min-w-0">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#556572] px-0.5">
                  <span>Thermal Receipt</span>
                  <div className="flex items-center gap-1">
                    {(['80mm', '58mm'] as const).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setPreviewThermalWidth(w)}
                        className={`px-1.5 py-0.5 rounded font-mono cursor-pointer ${
                          previewThermalWidth === w
                            ? 'bg-white text-[#121C24] border border-[#CFD8DE]'
                            : 'text-[#6B7A87] hover:text-[#121C24]'
                        }`}
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto pb-1">
                  <div className="flex justify-center">
                    <ThermalReceiptDocument
                      settings={settings}
                      invoice={sampleInvoice}
                      width={previewThermalWidth}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Printing & Hardware */}
      {activeTab === 'printing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-6">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">Checkout Printing Preferences</h2>
              <p className="text-[13px] text-[#556572] mt-0.5">
                Configure native OS print dialog defaults for front-desk checkout.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className={labelClass} htmlFor="checkout-print">Default Checkout Print Format</label>
                <select
                  id="checkout-print"
                  className={inputClass}
                  value={settings.defaultCheckoutPrint}
                  onChange={(e) => handleField('defaultCheckoutPrint', e.target.value as CheckoutPrintMode)}
                >
                  <option value="80mm">80mm Thermal Receipt</option>
                  <option value="58mm">58mm Thermal Receipt</option>
                  <option value="A4">A4 Full Invoice</option>
                  <option value="prompt">Always open preview & ask</option>
                </select>
              </div>

              <div>
                <label className={labelClass} htmlFor="thermal-scale">Thermal Receipt Font Scale</label>
                <select
                  id="thermal-scale"
                  className={inputClass}
                  value={settings.thermalFontScale}
                  onChange={(e) => handleField('thermalFontScale', e.target.value as ThermalFontScale)}
                >
                  <option value="compact">Compact (fits more items per roll)</option>
                  <option value="normal">Normal (balanced legibility)</option>
                  <option value="large">Large (high-contrast reading)</option>
                </select>
              </div>

              <div className="pt-3 border-t border-[#EEF2F5] space-y-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.barcodeScannerEnabled}
                    onChange={(e) => handleField('barcodeScannerEnabled', e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#0D6E6E]"
                  />
                  <div>
                    <div className="text-[13px] font-medium text-[#121C24]">
                      Enable USB / Bluetooth Barcode Scanner Mode
                    </div>
                    <div className="text-[12px] text-[#556572]">
                      Listens for rapid keyboard-wedge scans to look up patient cards, add stock to Billing, or locate items in Inventory.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.autoDeductStock}
                    onChange={(e) => handleField('autoDeductStock', e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#0D6E6E]"
                  />
                  <div>
                    <div className="text-[13px] font-medium text-[#121C24]">
                      Auto-Deduct Stock on Invoice Generation
                    </div>
                    <div className="text-[12px] text-[#556572]">
                    Automatically lowers stock when frames, lenses, contact lenses, or eye drops are billed.
                    </div>
                  </div>
                </label>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ScanBarcode className="w-4 h-4 text-brand" />
                <h2 className="text-[15px] font-semibold text-[#121C24]">Test Barcode Input</h2>
              </div>
              <p className="text-[13px] text-[#556572]">
                Click below and scan a patient card (e.g., <span className="font-mono">EYE-1041</span>) or optical item barcode (e.g., <span className="font-mono">8901425003152</span>).
              </p>
              <input
                type="text"
                className={`${inputClass} font-mono`}
                placeholder="Focus here and scan..."
                value={testScanInput}
                onChange={(e) => setTestScanInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && testScanInput.trim()) {
                    const code = testScanInput.trim();
                    const patientMatch = db.patients.find(
                      (p) => p.patientCode.toLowerCase() === code.toLowerCase()
                    );
                    const itemMatch = db.inventory.find(
                      (i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase()
                    );
                    if (patientMatch) {
                      onToast(`Matched patient card: ${patientMatch.fullName} (${patientMatch.patientCode})`, 'success');
                    } else if (itemMatch) {
                      onToast(`Matched inventory item: ${itemMatch.name}`, 'success');
                    } else {
                      onToast(`Captured code "${code}" (no patient or inventory match).`, 'info');
                    }
                    setTestScanInput('');
                  }
                }}
              />
            </div>

            <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#121C24]">Print Alignment Check</h2>
              <p className="text-[13px] text-[#556572]">
                Send a sample document to verify margins and receipt width on your attached printer.
              </p>
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <button
                  type="button"
                  onClick={() => onPrintSample('A4', sampleInvoice)}
                  className="px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                >
                  Test A4 Print
                </button>
                <button
                  type="button"
                  onClick={() => onPrintSample('80mm', sampleInvoice)}
                  className="px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                >
                  Test 80mm Roll
                </button>
                <button
                  type="button"
                  onClick={() => onPrintSample('58mm', sampleInvoice)}
                  className="px-3.5 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
                >
                  Test 58mm Roll
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Staff Accounts, Roles & Local Facility Network */}
      {activeTab === 'network' && (
        <StaffNetworkSettings
          db={db}
          currentUser={currentUser}
          onUpdateLan={onUpdateLan}
          onSaveUser={onSaveUser}
          onDeleteUser={onDeleteUser}
          onToast={onToast}
        />
      )}

      {/* TAB 5: Messaging & Bulk Dispatch */}
      {activeTab === 'messaging' && (
        <MessagingSettings
          db={db}
          currentUser={currentUser}
          onUpdateOutreachDefaults={onUpdateOutreachDefaults}
          onToast={onToast}
        />
      )}

      {/* TAB 6: Database Backup & Restore */}
      {activeTab === 'database' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">Local Backup & Restore</h2>
              <p className="text-[13px] text-[#556572] mt-0.5">
                {db.lan.mode === 'client'
                  ? `Blocked on Client Workstation — all clinic data is stored strictly on Host PC (${db.lan.boundHostName || db.lan.hostAddress}).`
                  : isTauriRuntime()
                    ? 'Connected natively to SQLite database (clinic.db) via Tauri 2.'
                    : 'Running browser preview mirror synced to the exact clinic.db SQLite schema.'}
              </p>
            </div>

            {db.lan.mode === 'client' && (
              <div className="p-3.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[12.5px] text-[#92400E]">
                To prevent split databases and corruption, SQLite backups, restores, and resets are only permitted on the single designated <strong>Host Server PC</strong>.
              </div>
            )}

            <div className="divide-y divide-[#EEF2F5]">
              <div className="flex items-center justify-between gap-4 py-4 first:pt-1">
                <div>
                  <div className="text-[13px] font-medium text-[#121C24]">Export Full JSON Backup</div>
                  <div className="text-[12px] text-[#556572]">
                    Portable archive of patients, prescriptions, stock, invoices, and settings.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={db.lan.mode === 'client'}
                  onClick={handleExportJsonBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Download className="w-4 h-4" />
                  Export JSON
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 py-4">
                <div>
                  <div className="text-[13px] font-medium text-[#121C24]">
                    {isTauriRuntime() ? 'Copy Native SQLite File (clinic.db)' : 'Export SQLite SQL Dump (.sql)'}
                  </div>
                  <div className="text-[12px] text-[#556572]">
                    {isTauriRuntime()
                      ? 'Choose a folder to save a direct copy of your SQLite database.'
                      : 'Generate executable SQL inserts matching src-tauri/migrations/001_init.sql.'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={db.lan.mode === 'client'}
                  onClick={handleNativeSqliteBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-[#121C24] bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <FileCode2 className="w-4 h-4" />
                  {isTauriRuntime() ? 'Backup .db' : 'Export .sql'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 py-4">
                <div>
                  <div className="text-[13px] font-medium text-[#121C24]">Restore From Backup File</div>
                  <div className="text-[12px] text-[#556572]">
                    Replace local records from a previously exported ClearDesk JSON backup.
                  </div>
                </div>
                <div>
                  <input
                    ref={restoreInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={handleRestoreFileChange}
                  />
                  <button
                    type="button"
                    disabled={db.lan.mode === 'client'}
                    onClick={() => restoreInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-[#121C24] bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Upload className="w-4 h-4" />
                    Choose File
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 py-4">
                <div>
                  <div className="text-[13px] font-medium text-[#121C24]">
                    Start Clean (Production Mode)
                  </div>
                  <div className="text-[12px] text-[#556572]">
                    Wipe all demo patients, exams, inventory, invoices, campaigns, and demo PINs, keeping eye-clinic services and outreach templates, and open First-Run Admin Setup.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={db.lan.mode === 'client'}
                  onClick={() => setConfirmCleanOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-4 h-4" />
                  Start Clean
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 py-4 last:pb-1">
                <div>
                  <div className="text-[13px] font-medium text-[#B91C1C]">Reset Demo Data</div>
                  <div className="text-[12px] text-[#556572]">
                    Restore default sample eye clinic patients, spectacle/contact/drop prescriptions, optical stock, and invoices.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={db.lan.mode === 'client'}
                  onClick={() => setConfirmResetOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-[#B91C1C] bg-white border border-[#F3C5C5] rounded-md hover:bg-[#FEF2F2] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-4 h-4" />
                  Reset Data
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
            <h2 className="text-[15px] font-semibold text-[#121C24]">Database Summary</h2>
            <dl className="divide-y divide-[#EEF2F5] text-[13px]">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#556572]">Mode</dt>
                <dd
                  className={`font-medium ${
                    db.deploymentMode === 'production' ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  {db.deploymentMode === 'production' ? 'Production (Clean)' : 'Demo Seed Data'}
                </dd>
              </div>
              {[
                { label: 'Patients', value: db.patients.length },
                { label: 'Clinical Visits', value: db.visits.length },
                { label: 'Prescriptions', value: db.prescriptions.length },
                { label: 'Services Catalog', value: db.services.length },
                { label: 'Inventory Items', value: db.inventory.length },
                { label: 'Invoices Issued', value: db.invoices.length },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between py-2.5">
                  <dt className="text-[#556572]">{row.label}</dt>
                  <dd className="font-mono font-semibold text-[#121C24] tabular-nums">{row.value}</dd>
                </div>
              ))}
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#556572]">Database Engine</dt>
                <dd className="font-mono text-[12px] text-[#121C24]">
                  {isTauriRuntime() ? 'SQLite (clinic.db)' : 'Local Mirror (v1)'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmCleanOpen}
        title="Start Clean in Production Mode?"
        description="This permanently clears all demo patients, visits, prescriptions, queue entries, inventory items, invoices, campaigns, and demo PINs (1234 / 2222 / 3333). Your eye-clinic services catalog and starter outreach templates will be kept, and First-Run Admin Setup will open immediately."
        confirmLabel="Wipe & Start Clean"
        destructive
        onCancel={() => setConfirmCleanOpen(false)}
        onConfirm={() => {
          setConfirmCleanOpen(false);
          onStartClean();
        }}
      />

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset all clinic data to defaults?"
        description="This replaces your current patients, prescriptions, inventory changes, invoices, and settings with the original demo dataset. Export a backup first if you want to keep your changes."
        confirmLabel="Reset Demo Data"
        destructive
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          onResetDemo();
          setConfirmResetOpen(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingRestore)}
        title="Restore database from backup?"
        description={`This will replace all current records with ${pendingRestore?.patients.length ?? 0} patients, ${pendingRestore?.inventory.length ?? 0} inventory items, and ${pendingRestore?.invoices.length ?? 0} invoices from the selected file.`}
        confirmLabel="Restore Backup"
        onCancel={() => setPendingRestore(null)}
        onConfirm={() => {
          if (pendingRestore) {
            onRestoreDatabase(pendingRestore);
            setPendingRestore(null);
          }
        }}
      />
    </div>
  );
}
