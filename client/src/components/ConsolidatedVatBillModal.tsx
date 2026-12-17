import { useState, useEffect, useMemo, useRef, DragEvent, ClipboardEvent } from 'react';
import {
  X,
  Upload,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Search,
  Layers,
  Building2,
  FileText,
  Sparkles,
  Check,
  Camera,
} from 'lucide-react';
import {
  api,
  Vendor,
  Purchase,
  ConsolidatedVatBill,
  ExtractedBillLineItem,
  TaxType,
  VatCalcMode,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatNpr } from '../utils/money';
import { getNowNpt } from '../utils/nepaliDate';
import { VatStatusBadge } from './StatusBadges';
import { BsAdDatePicker, BsAdDateValue } from './BsAdDatePicker';
import {
  extractFileFromClipboard,
  normalizeBillFileInput,
} from './BillScannerCard';

export interface ConsolidatedVatBillModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (bill: ConsolidatedVatBill) => void;
  vendors: Vendor[];
  initialVendorId?: number | null;
  initialPurchaseIds?: number[];
  existingBill?: ConsolidatedVatBill | null;
}

export function ConsolidatedVatBillModal({
  open,
  onClose,
  onSaved,
  vendors,
  initialVendorId = null,
  initialPurchaseIds = [],
  existingBill = null,
}: ConsolidatedVatBillModalProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const todayNpt = useMemo(() => getNowNpt(), []);

  const isManageMode = Boolean(existingBill);

  const [vendorId, setVendorId] = useState<number | ''>('');
  const [billFile, setBillFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanBanner, setScanBanner] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [vatBillNumber, setVatBillNumber] = useState<string>('');
  const [billDateBs, setBillDateBs] = useState<string>(todayNpt.dateBs);
  const [billDateAd, setBillDateAd] = useState<string>(todayNpt.dateAd);
  const [taxableAmount, setTaxableAmount] = useState<string>('');
  const [vatAmount, setVatAmount] = useState<string>('');
  const [totalAmount, setTotalAmount] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [extractedItems, setExtractedItems] = useState<ExtractedBillLineItem[]>([]);
  const [billTaxType, setBillTaxType] = useState<TaxType>('VAT_13');
  const [billVatCalcMode, setBillVatCalcMode] = useState<VatCalcMode>('EXCLUSIVE');
  const [billDiscountAmount, setBillDiscountAmount] = useState<number>(0);
  const [productSummary, setProductSummary] = useState<string>('');

  const [convertNonVatToVat, setConvertNonVatToVat] = useState<boolean>(true);
  const [autoVerify, setAutoVerify] = useState<boolean>(false);

  // Vendor purchases selector
  const [vendorPurchases, setVendorPurchases] = useState<Purchase[]>([]);
  const [loadingPurchases, setLoadingPurchases] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [purchaseFilterMode, setPurchaseFilterMode] = useState<'UNVERIFIED' | 'ALL'>('UNVERIFIED');
  const [purchaseSearch, setPurchaseSearch] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const scanReqIdRef = useRef<number>(0);

  // Initialize state when modal opens
  useEffect(() => {
    if (!open) return;
    setScanBanner(null);
    setScanError(null);
    setPurchaseSearch('');
    setPurchaseFilterMode('UNVERIFIED');
    setBillFile(null);
    setExtractedItems([]);
    setBillTaxType('VAT_13');
    setBillVatCalcMode('EXCLUSIVE');
    setBillDiscountAmount(0);
    setProductSummary('');

    if (existingBill) {
      setVendorId(existingBill.vendor_id);
      setVatBillNumber(existingBill.vat_bill_number || '');
      setBillDateBs(existingBill.bill_date_bs || todayNpt.dateBs);
      setBillDateAd(existingBill.bill_date_ad || todayNpt.dateAd);
      setTaxableAmount(existingBill.taxable_amount ? String(existingBill.taxable_amount) : '');
      setVatAmount(existingBill.vat_amount ? String(existingBill.vat_amount) : '');
      setTotalAmount(existingBill.total_amount ? String(existingBill.total_amount) : '');
      setNotes(existingBill.notes || '');
      setSelectedIds(existingBill.linked_purchases.map((p) => p.id));
      setConvertNonVatToVat(true);
      setAutoVerify(false);
    } else {
      setVendorId(initialVendorId || '');
      setVatBillNumber('');
      setBillDateBs(todayNpt.dateBs);
      setBillDateAd(todayNpt.dateAd);
      setTaxableAmount('');
      setVatAmount('');
      setTotalAmount('');
      setNotes('');
      setSelectedIds(initialPurchaseIds);
      setConvertNonVatToVat(true);
      setAutoVerify(false);
    }
  }, [open, existingBill, initialVendorId, initialPurchaseIds, todayNpt]);

  // Image preview cleanup
  useEffect(() => {
    if (!billFile || !billFile.type.startsWith('image/')) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(billFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [billFile]);

  // Load purchases whenever vendor changes
  useEffect(() => {
    if (!open || !vendorId) {
      setVendorPurchases([]);
      return;
    }
    let mounted = true;
    setLoadingPurchases(true);
    api.purchases
      .list({ vendorId: Number(vendorId), limit: 200 })
      .then((res) => {
        if (mounted) {
          setVendorPurchases(res.purchases || []);
        }
      })
      .catch(() => {
        if (mounted) setVendorPurchases([]);
      })
      .finally(() => {
        if (mounted) setLoadingPurchases(false);
      });
    return () => {
      mounted = false;
    };
  }, [open, vendorId]);

  const runScanOnFile = async (targetFile: File) => {
    const reqId = ++scanReqIdRef.current;
    setIsScanning(true);
    setScanBanner(null);
    setScanError(null);
    try {
      const res = await api.purchases.extractBill(targetFile);
      if (scanReqIdRef.current !== reqId) return;
      const ext = res.extracted;

      if (res.matched_vendor && !vendorId) {
        setVendorId(res.matched_vendor.id);
      }
      if (ext.bill_number) setVatBillNumber(ext.bill_number);
      if (ext.vat_bill_issue_date_bs && ext.vat_bill_issue_date_ad) {
        setBillDateBs(ext.vat_bill_issue_date_bs);
        setBillDateAd(ext.vat_bill_issue_date_ad);
      } else if (ext.purchase_date_bs && ext.purchase_date_ad) {
        setBillDateBs(ext.purchase_date_bs);
        setBillDateAd(ext.purchase_date_ad);
      }

      const extTaxType: TaxType = ext.tax_type || 'VAT_13';
      setBillTaxType(extTaxType);
      setBillVatCalcMode(ext.vat_calc_mode || 'EXCLUSIVE');
      setBillDiscountAmount(Number(ext.discount_amount || 0));
      setProductSummary(ext.product_summary || '');
      setExtractedItems(Array.isArray(ext.line_items) ? ext.line_items : []);

      // Fill Taxable, 13% VAT, Grand Total reliably (with automatic 13% fallback)
      const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
      let tx = ext.taxable_amount;
      let vt = ext.vat_amount;
      let tot = ext.total_amount;

      if (extTaxType === 'NON_VAT') {
        vt = 0;
        if (tot !== null && tx === null) tx = tot;
        if (tx !== null && tot === null) tot = tx;
      } else {
        if (tx === null && tot !== null && vt !== null) {
          tx = round2(Math.max(0, tot - vt));
        } else if (tx === null && tot !== null) {
          tx = round2(tot / 1.13);
        }
        if (vt === null && tot !== null && tx !== null) {
          vt = round2(Math.max(0, tot - tx));
        } else if (vt === null && tx !== null) {
          vt = round2(tx * 0.13);
        }
        if (tot === null && tx !== null && vt !== null) {
          tot = round2(tx + vt);
        }
      }

      if (tx !== null) setTaxableAmount(String(tx));
      if (vt !== null) setVatAmount(String(vt));
      if (tot !== null) setTotalAmount(String(tot));

      const itemBadge =
        Array.isArray(ext.line_items) && ext.line_items.length > 0
          ? `${ext.line_items.length} item${ext.line_items.length === 1 ? '' : 's'} • `
          : '';
      setScanBanner(
        res.matched_vendor
          ? `Read bill #${ext.bill_number || '—'} for ${res.matched_vendor.company_name} (${itemBadge}13% VAT: ${formatNpr(vt || 0)}, Total: ${formatNpr(tot || 0)})`
          : `Read bill #${ext.bill_number || '—'} (${itemBadge}13% VAT: ${formatNpr(vt || 0)}, Total: ${formatNpr(tot || 0)})`
      );
    } catch (err: any) {
      if (scanReqIdRef.current === reqId) {
        const msg = err?.message || 'AI could not auto-read this bill image. Please verify or enter the figures below.';
        setScanError(msg);
        toastError(msg, 'AI Bill Scan Failed');
      }
    } finally {
      if (scanReqIdRef.current === reqId) {
        setIsScanning(false);
      }
    }
  };

  const handleBillFileSelected = async (rawFile: File) => {
    const { file: normalized, error } = normalizeBillFileInput(rawFile);
    if (error || !normalized) {
      toastError(error || 'Unsupported file type.', 'Invalid File');
      return;
    }

    setBillFile(normalized);
    await runScanOnFile(normalized);
  };

  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  const handleTotalAmountChange = (val: string) => {
    setTotalAmount(val);
    const tot = Number(val);
    if (!val.trim() || !Number.isFinite(tot) || tot <= 0) return;
    const tx = round2(tot / 1.13);
    const vt = round2(tot - tx);
    setTaxableAmount(String(tx));
    setVatAmount(String(vt));
  };

  const handleTaxableAmountChange = (val: string) => {
    setTaxableAmount(val);
    const tx = Number(val);
    if (!val.trim() || !Number.isFinite(tx) || tx <= 0) return;
    const vt = round2(tx * 0.13);
    const tot = round2(tx + vt);
    setVatAmount(String(vt));
    setTotalAmount(String(tot));
  };

  const handleVatAmountChange = (val: string) => {
    setVatAmount(val);
    const vt = Number(val);
    const tx = Number(taxableAmount);
    if (val.trim() && Number.isFinite(vt) && vt >= 0 && Number.isFinite(tx) && tx > 0) {
      setTotalAmount(String(round2(tx + vt)));
    }
  };

  // Global clipboard paste while modal is open (create mode)
  useEffect(() => {
    if (!open || isManageMode) return;
    const onPaste = (e: globalThis.ClipboardEvent) => {
      const pasted = extractFileFromClipboard(e.clipboardData);
      if (!pasted) return;
      e.preventDefault();
      void handleBillFileSelected(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, isManageMode, vendorId]);

  const displayedPurchases = useMemo(() => {
    const q = purchaseSearch.trim().toLowerCase();
    return vendorPurchases.filter((p) => {
      const isSelected = selectedIds.includes(p.id);
      if (purchaseFilterMode === 'UNVERIFIED' && !isSelected) {
        const eligible =
          p.vat_bill_status === 'VAT BILL PENDING' ||
          p.vat_bill_status === 'VAT BILL REJECTED' ||
          p.vat_bill_status === 'NOT APPLICABLE';
        if (!eligible) return false;
      }
      if (q) {
        return (
          p.purchase_code.toLowerCase().includes(q) ||
          (p.product_summary || '').toLowerCase().includes(q) ||
          (p.bill_number || '').toLowerCase().includes(q) ||
          (p.purchase_date_bs || '').includes(q)
        );
      }
      return true;
    });
  }, [vendorPurchases, selectedIds, purchaseFilterMode, purchaseSearch]);

  const togglePurchaseId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllDisplayed = () => {
    const displayedIds = displayedPurchases.map((p) => p.id);
    setSelectedIds((prev) => Array.from(new Set([...prev, ...displayedIds])));
  };

  const { selectedPurchasesTotal, selectedPurchasesVatTotal } = useMemo(() => {
    const byId = new Map<number, Purchase>();
    for (const p of vendorPurchases) byId.set(p.id, p);
    let sum = 0;
    let vatSum = 0;
    for (const id of selectedIds) {
      const p = byId.get(id);
      if (p) {
        sum += Number(p.total_amount || 0);
        vatSum += Number(p.vat_amount || 0);
      } else if (existingBill) {
        const linked = existingBill.linked_purchases.find((lp) => lp.id === id);
        if (linked) {
          sum += Number(linked.total_amount || 0);
          vatSum += Number(linked.vat_amount || 0);
        }
      }
    }
    return {
      selectedPurchasesTotal: Number(sum.toFixed(2)),
      selectedPurchasesVatTotal: Number(vatSum.toFixed(2)),
    };
  }, [vendorPurchases, selectedIds, existingBill]);

  const printedTaxableNum = Number(taxableAmount) || 0;
  const printedVatNum = Number(vatAmount) || 0;
  const printedBillTotalNum = Number(totalAmount) || 0;
  const variance = Number((printedBillTotalNum - selectedPurchasesTotal).toFixed(2));
  const vatClaimDelta = Number((printedVatNum - selectedPurchasesVatTotal).toFixed(2));
  const isCloseMatch = printedBillTotalNum > 0 && Math.abs(variance) <= 0.01;

  const nonVatSelectedCount = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    return vendorPurchases.filter((p) => selectedSet.has(p.id) && p.tax_type === 'NON_VAT').length;
  }, [vendorPurchases, selectedIds]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!vendorId) {
      toastInfo('Please select a vendor first.', 'Vendor Required');
      return;
    }
    if (selectedIds.length === 0) {
      toastInfo('Select at least one purchase to connect to this VAT bill.', 'Select Purchases');
      return;
    }

    setSaving(true);
    try {
      if (isManageMode && existingBill) {
        const res = await api.vatBills.updateConsolidatedLinks(existingBill.id, {
          purchase_ids: selectedIds,
          convert_non_vat_to_vat: convertNonVatToVat,
        });
        toastSuccess(
          `Updated Consolidated VAT Bill #${existingBill.id} (${selectedIds.length} linked purchases).`,
          'Links Updated'
        );
        onSaved(res.consolidated_vat_bill);
        onClose();
      } else {
        if (!billFile) {
          toastInfo('Please attach the physical consolidated VAT bill image or PDF.', 'Bill File Required');
          setSaving(false);
          return;
        }
        const fd = new FormData();
        fd.append('file', billFile);
        fd.append('vendor_id', String(vendorId));
        fd.append('purchase_ids', JSON.stringify(selectedIds));
        if (vatBillNumber.trim()) fd.append('vat_bill_number', vatBillNumber.trim());
        if (billDateAd) fd.append('bill_date_ad', billDateAd);
        if (billDateBs) fd.append('bill_date_bs', billDateBs);
        if (taxableAmount) fd.append('taxable_amount', taxableAmount);
        if (vatAmount) fd.append('vat_amount', vatAmount);
        if (totalAmount) fd.append('total_amount', totalAmount);
        if (notes.trim()) fd.append('notes', notes.trim());
        if (productSummary.trim()) fd.append('product_summary', productSummary.trim());
        fd.append('tax_type', billTaxType);
        fd.append('vat_calc_mode', billVatCalcMode);
        if (billDiscountAmount > 0) fd.append('discount_amount', String(billDiscountAmount));
        if (extractedItems.length > 0) {
          fd.append(
            'items',
            JSON.stringify(
              extractedItems.map((it) => ({
                product_name: it.name,
                unit_of_measurement: it.unit || 'pcs',
                quantity: it.quantity > 0 ? it.quantity : 1,
                unit_price: it.unit_price >= 0 ? it.unit_price : 0,
              }))
            )
          );
        }
        if (isAdmin && autoVerify) {
          fd.append('auto_verify', 'true');
        }

        const res = await api.vatBills.createConsolidated(fd);
        const createdCode = res.consolidated_vat_bill.master_purchase_code
          ? ` (${res.consolidated_vat_bill.master_purchase_code})`
          : '';
        toastSuccess(
          `Consolidated ${selectedIds.length} estimated bill(s) into 1 VAT purchase statement${createdCode}${
            vatBillNumber.trim() ? ` for Bill #${vatBillNumber.trim()}` : ''
          }.`,
          'Consolidated Statement Created'
        );
        onSaved(res.consolidated_vat_bill);
        onClose();
      }
    } catch (err: any) {
      toastError(err?.message || 'Unable to save consolidated VAT bill.', 'Save Failed');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl my-6 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {isManageMode
                  ? `Manage Linked Purchases — VAT Bill ${existingBill?.vat_bill_number || `#${existingBill?.id}`}`
                  : 'Link One Consolidated VAT Bill to Multiple Purchases'}
              </h3>
              <p className="text-xs text-slate-500">
                Connect 2, 3, 4, 5, 6+ estimated/pending bills from the same vendor to a single official VAT bill.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 p-6 space-y-5">
          {/* Step 1: Upload Consolidated VAT Bill (Create Mode Only) */}
          {!isManageMode && (
            <div className="space-y-3">
              {!billFile && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Take Photo</span>
                  </button>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleBillFileSelected(f);
                      e.target.value = '';
                    }}
                  />
                </div>
              )}
              <div
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e: DragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e: DragEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const f = e.dataTransfer?.files?.[0];
                  if (f) void handleBillFileSelected(f);
                }}
                onPaste={(e: ClipboardEvent<HTMLDivElement>) => {
                  const f = extractFileFromClipboard(e.clipboardData);
                  if (f) {
                    e.preventDefault();
                    void handleBillFileSelected(f);
                  }
                }}
                className={`border-2 border-dashed rounded-xl p-4 transition-all cursor-pointer ${
                  isDragging
                    ? 'border-emerald-500 bg-emerald-50/70'
                    : billFile
                    ? 'border-emerald-400 bg-emerald-50/30'
                    : 'border-slate-300 bg-slate-50/60 hover:border-emerald-400 hover:bg-emerald-50/20'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleBillFileSelected(f);
                    e.target.value = '';
                  }}
                />
                {!billFile ? (
                  <div className="flex flex-col items-center justify-center py-3 text-center">
                    <Upload className="w-7 h-7 text-emerald-600 mb-1.5" />
                    <p className="text-sm font-semibold text-slate-800">
                      Upload, drag &amp; drop, or paste (Ctrl+V / ⌘V) the official Consolidated VAT Bill
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      JPG, PNG, WEBP, or PDF (max 10MB) — auto-reads bill number, date, vendor &amp; totals
                    </p>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {previewUrl ? (
                        <img
                          src={previewUrl}
                          alt="VAT Bill preview"
                          className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          <FileText className="w-6 h-6 text-slate-500" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{billFile.name}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {(billFile.size / 1024).toFixed(1)} KB • Click or drop/paste to replace
                        </p>
                      </div>
                    </div>
                    {isScanning && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-semibold shrink-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Reading bill...
                      </span>
                    )}
                  </div>
                )}
              </div>

              {scanBanner && !isScanning && (
                <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{scanBanner}</span>
                  </div>
                  {billFile && (
                    <button
                      type="button"
                      onClick={() => void runScanOnFile(billFile)}
                      className="text-[11px] font-bold text-emerald-700 hover:underline shrink-0 cursor-pointer"
                    >
                      Re-scan AI
                    </button>
                  )}
                </div>
              )}

              {scanError && !isScanning && (
                <div className="px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span>{scanError}</span>
                  </div>
                  {billFile && (
                    <button
                      type="button"
                      onClick={() => void runScanOnFile(billFile)}
                      className="px-2 py-0.5 bg-white border border-rose-300 rounded text-[11px] font-bold text-rose-700 hover:bg-rose-100 shrink-0 cursor-pointer"
                    >
                      Retry AI Scan
                    </button>
                  )}
                </div>
              )}

              {/* Bill Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Vendor / Supplier <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={vendorId}
                    onChange={(e) => {
                      const nextId = e.target.value ? Number(e.target.value) : '';
                      setVendorId(nextId);
                      setSelectedIds([]);
                    }}
                    required
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:bg-white focus:outline-emerald-600"
                  >
                    <option value="">Select vendor...</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.company_name} {v.pan_number ? `(PAN: ${v.pan_number})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Official VAT Bill No.
                  </label>
                  <input
                    type="text"
                    value={vatBillNumber}
                    onChange={(e) => setVatBillNumber(e.target.value)}
                    placeholder="e.g. 005"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:bg-white focus:outline-emerald-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Printed Grand Total (Rs.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={totalAmount}
                    onChange={(e) => handleTotalAmountChange(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold font-mono text-slate-900 focus:bg-white focus:outline-emerald-600 tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Printed Taxable Base (Rs.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={taxableAmount}
                    onChange={(e) => handleTaxableAmountChange(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:bg-white focus:outline-emerald-600 tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Printed 13% VAT Claim (Rs.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={vatAmount}
                    onChange={(e) => handleVatAmountChange(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-slate-50 border border-teal-300 rounded-lg text-xs font-bold font-mono text-teal-800 focus:bg-white focus:outline-emerald-600 tabular-nums"
                  />
                </div>

                <div className="sm:col-span-2">
                  <BsAdDatePicker
                    label="VAT Bill Issue Date (BS / AD)"
                    valueBs={billDateBs}
                    valueAd={billDateAd}
                    onChange={(val: BsAdDateValue) => {
                      setBillDateBs(val.bs);
                      setBillDateAd(val.ad);
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Step 2: Dynamic Multi-Purchase Selector */}
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-600" />
                <h4 className="text-sm font-bold text-slate-900">
                  Select Purchases Covered by This VAT Bill ({selectedIds.length} Selected)
                </h4>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPurchaseFilterMode('UNVERIFIED')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      purchaseFilterMode === 'UNVERIFIED'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Pending / Rejected / Non-VAT
                  </button>
                  <button
                    type="button"
                    onClick={() => setPurchaseFilterMode('ALL')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      purchaseFilterMode === 'ALL'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All Vendor Purchases
                  </button>
                </div>

                {displayedPurchases.length > 0 && (
                  <button
                    type="button"
                    onClick={selectAllDisplayed}
                    className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-[11px] font-semibold cursor-pointer"
                  >
                    Select All Shown
                  </button>
                )}
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-rose-600 rounded-lg text-[11px] font-semibold cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {vendorId && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={purchaseSearch}
                  onChange={(e) => setPurchaseSearch(e.target.value)}
                  placeholder="Filter vendor purchases by code, bill #, date, or items..."
                  className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:bg-white focus:outline-emerald-600"
                />
              </div>
            )}

            {!vendorId ? (
              <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-center text-xs text-slate-500">
                Select a vendor (or upload the VAT bill to auto-match) to choose purchases to link.
              </div>
            ) : loadingPurchases ? (
              <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                <span>Loading vendor purchases...</span>
              </div>
            ) : displayedPurchases.length === 0 ? (
              <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-center text-xs text-slate-500">
                No matching purchases found. Try switching to{' '}
                <button
                  type="button"
                  onClick={() => setPurchaseFilterMode('ALL')}
                  className="text-emerald-700 font-semibold underline cursor-pointer"
                >
                  All Vendor Purchases
                </button>
                .
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto divide-y divide-slate-100">
                {displayedPurchases.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePurchaseId(p.id)}
                          className="sr-only"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-900">
                              {p.purchase_code}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              {p.purchase_date_bs} BS
                            </span>
                            <VatStatusBadge status={p.vat_bill_status} />
                            {p.tax_type === 'NON_VAT' && (
                              <span className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[10px] font-semibold text-slate-600">
                                Non-VAT
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 truncate mt-0.5">
                            {p.product_summary}
                            {p.bill_number ? ` (Slip #${p.bill_number})` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono">
                        <p className="text-xs font-bold text-slate-900 tabular-nums">
                          {formatNpr(p.total_amount)}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Live Reconciliation Summary Bar */}
            <div className="p-4 bg-slate-900 text-white rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 font-mono text-xs">
              <div>
                <span className="text-[10px] text-slate-400 uppercase block font-sans">
                  Consolidated Est. Bills ({selectedIds.length})
                </span>
                <span className="text-base font-bold text-white tabular-nums">
                  {formatNpr(selectedPurchasesTotal)}
                </span>
                <span className="block text-[10px] text-slate-400 font-sans mt-0.5">
                  Prior VAT recorded: {formatNpr(selectedPurchasesVatTotal)}
                </span>
              </div>

              <div>
                <span className="text-[10px] text-slate-400 uppercase block font-sans">
                  13% VAT Claim on Bill
                </span>
                <span className="text-base font-bold text-teal-300 tabular-nums">
                  {printedVatNum > 0 ? formatNpr(printedVatNum) : 'Rs. 0.00'}
                </span>
                <span className="block text-[10px] text-slate-400 font-sans mt-0.5">
                  {printedTaxableNum > 0
                    ? `Taxable: ${formatNpr(printedTaxableNum)}`
                    : 'Upload or enter bill amount'}
                  {vatClaimDelta > 0 && ` (+${formatNpr(vatClaimDelta)} new claim)`}
                </span>
              </div>

              <div>
                <span className="text-[10px] text-slate-400 uppercase block font-sans">
                  Official VAT Bill Total
                </span>
                <span className="text-base font-bold text-slate-100 tabular-nums">
                  {printedBillTotalNum > 0 ? formatNpr(printedBillTotalNum) : 'Not entered'}
                </span>
                {extractedItems.length > 0 && (
                  <span className="block text-[10px] text-emerald-300 font-sans mt-0.5">
                    {extractedItems.length} line item{extractedItems.length === 1 ? '' : 's'} ready
                  </span>
                )}
              </div>

              <div>
                <span className="text-[10px] text-slate-400 uppercase block font-sans">
                  Price Difference vs Est. Bills
                </span>
                {printedBillTotalNum <= 0 ? (
                  <span className="text-xs text-slate-400 font-sans">Upload bill or enter total</span>
                ) : isCloseMatch ? (
                  <span className="inline-flex items-center gap-1.5 mt-0.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-bold font-sans">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Exact Match</span>
                  </span>
                ) : variance > 0 ? (
                  <div>
                    <span className="inline-flex items-center gap-1.5 mt-0.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-bold tabular-nums">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>+{formatNpr(variance)}</span>
                    </span>
                    <span className="block text-[10px] text-emerald-300 font-sans mt-0.5">
                      VAT bill is higher (+{formatNpr(variance)})
                    </span>
                  </div>
                ) : (
                  <div>
                    <span className="inline-flex items-center gap-1.5 mt-0.5 px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/50 text-rose-300 font-bold tabular-nums">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span>-{formatNpr(Math.abs(variance))}</span>
                    </span>
                    <span className="block text-[10px] text-rose-300 font-sans mt-0.5">
                      VAT bill is less (-{formatNpr(Math.abs(variance))})
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Options */}
            <div className="space-y-2 pt-1">
              {isManageMode ? (
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={convertNonVatToVat}
                    onChange={(e) => setConvertNonVatToVat(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    <strong>Mark newly linked Non-VAT bills as VAT Verified</strong>
                    {nonVatSelectedCount > 0 && (
                      <span className="text-emerald-700 font-semibold">
                        {' '}
                        ({nonVatSelectedCount} Non-VAT purchase{nonVatSelectedCount > 1 ? 's' : ''} selected)
                      </span>
                    )}
                  </span>
                </label>
              ) : (
                <div className="px-3 py-2 bg-emerald-50/70 border border-emerald-200 rounded-lg text-xs text-emerald-900">
                  Consolidates {selectedIds.length} estimated bill{selectedIds.length === 1 ? '' : 's'} into{' '}
                  <strong>one single VAT Purchase Statement</strong> on the vendor ledger while keeping every original slip viewable inside <em>View Consolidated Bills</em>.
                </div>
              )}

              {!isManageMode && isAdmin && (
                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoVerify}
                    onChange={(e) => setAutoVerify(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    <strong>Verify Consolidated VAT Bill immediately</strong> (marks all selected purchases as VAT Bill Verified)
                  </span>
                </label>
              )}

              {!isManageMode && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Notes / Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Monthly consolidated VAT bill covering 3 estimated slips"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:bg-white focus:outline-emerald-600"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || selectedIds.length === 0}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-xs transition-colors flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {isManageMode
                  ? `Save Links (${selectedIds.length} Bill${selectedIds.length === 1 ? '' : 's'})`
                  : `Consolidate ${selectedIds.length} Bill${selectedIds.length === 1 ? '' : 's'} into 1 VAT Statement`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
