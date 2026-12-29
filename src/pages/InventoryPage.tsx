import { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  Minus,
  Edit3,
  Trash2,
  X,
  ScanBarcode,
  Download,
  AlertTriangle,
} from 'lucide-react';
import type { ClinicDatabase, InventoryCategory, InventoryItem } from '../types/clinic.ts';
import { csvEscape, downloadTextFile, formatMoney, generateId } from '../lib/db.ts';
import { getExpiryInfo } from '../lib/expiry.ts';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';

interface InventoryPageProps {
  db: ClinicDatabase;
  canManage: boolean;
  onSaveItem: (item: InventoryItem, isNew: boolean) => void;
  onDeleteItem: (id: string) => void;
  onAdjustQty: (id: string, delta: number) => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type ExpiryViewFilter = 'all' | 'expired' | 'd30' | 'd90' | 'low';

export function InventoryPage({
  db,
  canManage,
  onSaveItem,
  onDeleteItem,
  onAdjustQty,
  onToast,
}: InventoryPageProps) {
  const cur = db.settings.currencySymbol || '₦';
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ExpiryViewFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | InventoryCategory>('all');
  const [sortBy, setSortBy] = useState<'expiry' | 'name' | 'stock'>('expiry');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InventoryItem | null>(null);
  const [writeOffTarget, setWriteOffTarget] = useState<InventoryItem | null>(null);
  const [form, setForm] = useState<Partial<InventoryItem>>({});

  useBarcodeScanner(db.settings.barcodeScannerEnabled, (code) => {
    setQuery(code);
    const match = db.inventory.find(
      (i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase()
    );
    if (match) {
      const exp = getExpiryInfo(match.expiryDate);
      if (exp.isExpired) {
        onToast(`${match.name} is ${exp.label} — do not dispense!`, 'error');
      } else {
        onToast(`Located ${match.name} (${match.stockQty} ${match.unit})`, 'success');
      }
    } else {
      onToast(`No stock item matches barcode "${code}"`, 'info');
    }
  });

  const expiryStats = useMemo(() => {
    let expired = 0;
    let expiredValue = 0;
    let due30 = 0;
    let due30Value = 0;
    let due90 = 0;
    let valid = 0;
    let low = 0;

    for (const item of db.inventory) {
      const info = getExpiryInfo(item.expiryDate);
      const stockCost = item.stockQty * item.costPrice;
      if (item.stockQty <= item.reorderLevel) low += 1;
      if (info.bucket === 'expired') {
        expired += 1;
        expiredValue += stockCost;
      } else if (info.bucket === 'critical') {
        due30 += 1;
        due30Value += stockCost;
      } else if (info.bucket === 'soon') {
        due90 += 1;
      } else if (info.bucket === 'valid') {
        valid += 1;
      }
    }

    return { expired, expiredValue, due30, due30Value, due90, valid, low };
  }, [db.inventory]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    const list = db.inventory.filter((item) => {
      const exp = getExpiryInfo(item.expiryDate);
      if (filter === 'expired' && !exp.isExpired) return false;
      if (filter === 'd30' && (exp.daysLeft === null || exp.daysLeft < 0 || exp.daysLeft > 30)) {
        return false;
      }
      if (filter === 'd90' && (exp.daysLeft === null || exp.daysLeft < 0 || exp.daysLeft > 90)) {
        return false;
      }
      if (filter === 'low' && item.stockQty > item.reorderLevel) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q) ||
        item.batchNumber.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'stock') return a.stockQty - b.stockQty;
      const ea = getExpiryInfo(a.expiryDate).daysLeft;
      const eb = getExpiryInfo(b.expiryDate).daysLeft;
      if (ea === null && eb === null) return a.name.localeCompare(b.name);
      if (ea === null) return 1;
      if (eb === null) return -1;
      return ea - eb;
    });
  }, [db.inventory, query, filter, categoryFilter, sortBy]);

  const exportExpiryCsv = () => {
    const dated = db.inventory
      .filter((i) => i.expiryDate)
      .sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
    const headers = [
      'SKU',
      'Product',
      'Category',
      'Batch Number',
      'Expiry Date',
      'Days Left',
      'Status',
      'Stock Qty',
      'Unit',
      'Cost Value at Risk',
    ];
    const rows = dated.map((item) => {
      const info = getExpiryInfo(item.expiryDate);
      return [
        item.sku,
        item.name,
        item.category,
        item.batchNumber,
        item.expiryDate,
        info.daysLeft ?? '',
        info.label,
        item.stockQty,
        item.unit,
        (item.stockQty * item.costPrice).toFixed(2),
      ];
    });
    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    downloadTextFile(
      csv,
      `clearview-expiry-tracker-${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8'
    );
    onToast(`Exported expiry tracker (${dated.length} dated items).`, 'success');
  };

  const openNew = () => {
    setEditing(null);
    setForm({
      sku: `STK-${Math.floor(100 + Math.random() * 899)}`,
      barcode: '',
      name: '',
      category: 'Eye Drop',
      batchNumber: '',
      expiryDate: '',
      stockQty: 10,
      reorderLevel: 5,
      unit: 'bottles',
      costPrice: 0,
      sellingPrice: 0,
    });
    setModalOpen(true);
  };

  const openEdit = (item: InventoryItem) => {
    setEditing(item);
    setForm({ ...item });
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name?.trim() || !form.sku?.trim()) return;
    onSaveItem(
      {
        id: editing?.id ?? generateId('inv'),
        sku: form.sku.trim(),
        barcode: form.barcode?.trim() || '',
        name: form.name.trim(),
        category: (form.category as InventoryCategory) || 'Consumable',
        batchNumber: form.batchNumber?.trim() || '',
        expiryDate: form.expiryDate || '',
        stockQty: Math.max(0, Number(form.stockQty) || 0),
        reorderLevel: Math.max(0, Number(form.reorderLevel) || 0),
        unit: form.unit?.trim() || 'units',
        costPrice: Math.max(0, Number(form.costPrice) || 0),
        sellingPrice: Math.max(0, Number(form.sellingPrice) || 0),
        updatedAt: new Date().toISOString(),
      },
      !editing
    );
    setModalOpen(false);
  };

  const handleConfirmWriteOff = () => {
    if (!writeOffTarget) return;
    onSaveItem(
      {
        ...writeOffTarget,
        stockQty: 0,
        updatedAt: new Date().toISOString(),
      },
      false
    );
    onToast(`Wrote off expired stock for ${writeOffTarget.name}.`, 'info');
    setWriteOffTarget(null);
  };

  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] focus-brand';
  const labelClass = 'block text-[12px] font-medium text-[#3B4B57] mb-1';

  return (
    <div className="space-y-4">
      {/* Expiry Tracking Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E8EC] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E3E8EC]">
        <button
          type="button"
          onClick={() => setFilter(filter === 'expired' ? 'all' : 'expired')}
          className="text-left p-4 hover:bg-[#FAFBFB] cursor-pointer"
        >
          <div className="text-[12px] font-medium text-[#556572]">Expired Products</div>
          <div
            className={`mt-1 text-[22px] font-semibold font-mono tabular-nums ${
              expiryStats.expired > 0 ? 'text-[#B91C1C]' : 'text-[#121C24]'
            }`}
          >
            {expiryStats.expired}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#6B7A87] font-mono tabular-nums">
            {expiryStats.expired > 0
              ? `${formatMoney(expiryStats.expiredValue, cur)} cost at risk`
              : 'No expired stock'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFilter(filter === 'd30' ? 'all' : 'd30')}
          className="text-left p-4 hover:bg-[#FAFBFB] cursor-pointer"
        >
          <div className="text-[12px] font-medium text-[#556572]">Expiring ≤ 30 Days</div>
          <div
            className={`mt-1 text-[22px] font-semibold font-mono tabular-nums ${
              expiryStats.due30 > 0 ? 'text-[#C2410C]' : 'text-[#121C24]'
            }`}
          >
            {expiryStats.due30}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#6B7A87] font-mono tabular-nums">
            {expiryStats.due30 > 0
              ? `${formatMoney(expiryStats.due30Value, cur)} cost value`
              : 'Clear for next 30 days'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFilter(filter === 'd90' ? 'all' : 'd90')}
          className="text-left p-4 hover:bg-[#FAFBFB] cursor-pointer"
        >
          <div className="text-[12px] font-medium text-[#556572]">Expiring 31–90 Days</div>
          <div
            className={`mt-1 text-[22px] font-semibold font-mono tabular-nums ${
              expiryStats.due90 > 0 ? 'text-[#B45309]' : 'text-[#121C24]'
            }`}
          >
            {expiryStats.due90}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#6B7A87]">Plan stock rotation</div>
        </button>

        <button
          type="button"
          onClick={() => setFilter('all')}
          className="text-left p-4 hover:bg-[#FAFBFB] cursor-pointer"
        >
          <div className="text-[12px] font-medium text-[#556572]">Safe &gt; 90 Days</div>
          <div className="mt-1 text-[22px] font-semibold font-mono tabular-nums text-[#15803D]">
            {expiryStats.valid}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#6B7A87] tabular-nums">
            {expiryStats.low} item{expiryStats.low === 1 ? '' : 's'} below reorder level
          </div>
        </button>
      </div>

      {/* Action / Filter Bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap flex-1">
          <div className="relative min-w-[220px] max-w-xs flex-1">
            <Search className="w-4 h-4 text-[#8A99A6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search name, SKU, batch, barcode..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'expired', label: `Expired (${expiryStats.expired})` },
                { id: 'd30', label: `≤ 30d (${expiryStats.due30})` },
                { id: 'd90', label: `≤ 90d (${expiryStats.due30 + expiryStats.due90})` },
                { id: 'low', label: `Low (${expiryStats.low})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-[12px] font-medium rounded whitespace-nowrap cursor-pointer ${
                  filter === tab.id ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as typeof categoryFilter)}
            aria-label="Filter by category"
            className="px-3 py-1.5 text-[12.5px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] focus-brand cursor-pointer"
          >
            <option value="all">All Categories</option>
            <option value="Eye Drop">Eye Drops</option>
            <option value="Contact Lens">Contact Lenses</option>
            <option value="Consumable">Consumables</option>
            <option value="Frame">Frames</option>
            <option value="Lens">Lenses</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sort inventory"
            className="px-3 py-1.5 text-[12.5px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] focus-brand cursor-pointer"
          >
            <option value="expiry">Sort: Soonest Expiry</option>
            <option value="stock">Sort: Lowest Stock</option>
            <option value="name">Sort: Name (A–Z)</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={exportExpiryCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-[12.5px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Expiry CSV
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Item
            </button>
          )}
        </div>
      </div>

      {/* Inventory & Expiry Table */}
      <div className="bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[#E3E8EC] bg-[#FAFBFB] text-[#556572] text-[12px]">
                <th className="text-left py-2.5 px-5 font-medium">Item / SKU</th>
                <th className="text-left py-2.5 px-4 font-medium">Category</th>
                <th className="text-left py-2.5 px-4 font-medium">Batch / Expiry</th>
                <th className="text-left py-2.5 px-4 font-medium">Expiry Status</th>
                <th className="text-center py-2.5 px-4 font-medium">Stock</th>
                <th className="text-right py-2.5 px-4 font-medium">Price</th>
                <th className="text-right py-2.5 px-5 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F5]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#6B7A87]">
                    No inventory items match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const isLow = item.stockQty <= item.reorderLevel;
                  const exp = getExpiryInfo(item.expiryDate);

                  return (
                    <tr
                      key={item.id}
                      className={exp.isExpired ? 'bg-[#FEF2F2]/40 hover:bg-[#FEF2F2]/70' : 'hover:bg-[#FAFBFB]'}
                    >
                      <td className="py-3 px-5">
                        <div className="font-medium text-[#121C24]">{item.name}</div>
                        <div className="font-mono text-[11px] text-[#6B7A87]">
                          {item.sku}
                          {item.barcode ? ` · ${item.barcode}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#556572] whitespace-nowrap">{item.category}</td>
                      <td className="py-3 px-4 tabular-nums whitespace-nowrap">
                        <div className="font-mono text-[12px] text-[#121C24]">
                          {item.batchNumber || '—'}
                        </div>
                        <div className="font-mono text-[11px] text-[#6B7A87]">
                          {item.expiryDate || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div
                          className="text-[12px] font-medium inline-flex items-center gap-1 tabular-nums"
                          style={{ color: exp.color }}
                        >
                          {exp.isExpired && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                          {exp.label}
                        </div>
                        {exp.isAlert && item.stockQty > 0 && (
                          <div className="font-mono text-[11px] text-[#6B7A87] tabular-nums">
                            {formatMoney(item.stockQty * item.costPrice, cur)} cost
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="inline-flex items-center gap-1.5 justify-center w-full">
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => onAdjustQty(item.id, -1)}
                              className="p-1 border border-[#D4DCE2] rounded hover:bg-[#F6F8F9] cursor-pointer"
                              aria-label="Decrease stock"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                          )}
                          <span
                            className={`min-w-[68px] text-center font-mono text-[12px] font-semibold tabular-nums ${
                              isLow ? 'text-[#B91C1C]' : 'text-[#121C24]'
                            }`}
                          >
                            {item.stockQty} {item.unit}
                          </span>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => onAdjustQty(item.id, 1)}
                              className="p-1 border border-[#D4DCE2] rounded hover:bg-[#F6F8F9] cursor-pointer"
                              aria-label="Increase stock"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-medium text-[#121C24] tabular-nums whitespace-nowrap">
                        {formatMoney(item.sellingPrice, cur)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {canManage ? (
                          <div className="inline-flex items-center gap-2">
                            {exp.isExpired && item.stockQty > 0 && (
                              <button
                                type="button"
                                onClick={() => setWriteOffTarget(item)}
                                className="text-[12px] font-medium text-[#B91C1C] hover:underline cursor-pointer mr-1"
                              >
                                Write Off
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              className="p-1.5 text-[#556572] hover:text-[#121C24] cursor-pointer"
                              aria-label="Edit item"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="p-1.5 text-[#8A99A6] hover:text-[#B91C1C] cursor-pointer"
                              aria-label="Delete item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#8A99A6]">
                            {db.settings.barcodeScannerEnabled ? (
                              <span className="inline-flex items-center gap-1">
                                <ScanBarcode className="w-3.5 h-3.5 text-brand" />
                                View
                              </span>
                            ) : (
                              'View only'
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Item Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white border border-[#D8E0E6] rounded-lg p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#121C24]">
                {editing ? 'Edit Inventory Item' : 'Add Inventory Item'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-[#6B7A87] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div className="col-span-2">
                <label className={labelClass}>Item Name *</label>
                <input
                  required
                  className={inputClass}
                  value={form.name || ''}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>SKU *</label>
                <input
                  required
                  className={`${inputClass} font-mono`}
                  value={form.sku || ''}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Barcode (optional)</label>
                <input
                  className={`${inputClass} font-mono`}
                  value={form.barcode || ''}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Category</label>
                <select
                  className={inputClass}
                  value={form.category || 'Eye Drop'}
                  onChange={(e) =>
                    setForm({ ...form, category: e.target.value as InventoryCategory })
                  }
                >
                  <option value="Eye Drop">Eye Drop</option>
                  <option value="Contact Lens">Contact Lens</option>
                  <option value="Consumable">Consumable</option>
                  <option value="Frame">Frame</option>
                  <option value="Lens">Lens</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Batch Number</label>
                <input
                  className={`${inputClass} font-mono`}
                  placeholder="e.g. EYE-26A"
                  value={form.batchNumber || ''}
                  onChange={(e) => setForm({ ...form, batchNumber: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>
                  Expiry Date
                  {(form.category === 'Eye Drop' || form.category === 'Contact Lens') && (
                    <span className="text-[#B45309] ml-1">(recommended)</span>
                  )}
                </label>
                <input
                  type="date"
                  className={inputClass}
                  value={form.expiryDate || ''}
                  onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Unit</label>
                <input
                  className={inputClass}
                  placeholder="bottles, boxes, frames"
                  value={form.unit || ''}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Quantity in Stock</label>
                <input
                  type="number"
                  min={0}
                  className={`${inputClass} font-mono tabular-nums`}
                  value={form.stockQty ?? 0}
                  onChange={(e) => setForm({ ...form, stockQty: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className={labelClass}>Reorder Level</label>
                <input
                  type="number"
                  min={0}
                  className={`${inputClass} font-mono tabular-nums`}
                  value={form.reorderLevel ?? 0}
                  onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className={labelClass}>Cost Price ({cur})</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={`${inputClass} font-mono tabular-nums`}
                  value={form.costPrice ?? 0}
                  onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className={labelClass}>Selling Price ({cur})</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={`${inputClass} font-mono tabular-nums`}
                  value={form.sellingPrice ?? 0}
                  onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-[13px] font-medium bg-white border border-[#D4DCE2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-[13px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                Save Item
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(writeOffTarget)}
        title={`Write off expired "${writeOffTarget?.name}"?`}
        description={`This sets remaining stock (${writeOffTarget?.stockQty} ${writeOffTarget?.unit}, batch ${writeOffTarget?.batchNumber || '—'}) to 0 so it cannot be dispensed. Remove the physical batch from your shelf.`}
        confirmLabel="Write Off Stock"
        destructive
        onCancel={() => setWriteOffTarget(null)}
        onConfirm={handleConfirmWriteOff}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove "${deleteTarget?.name}"?`}
        description="This item will be removed from your local inventory catalog. Existing historical invoices remain unchanged."
        confirmLabel="Remove Item"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteItem(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
