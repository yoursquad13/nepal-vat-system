import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  FileCheck2,
  Phone,
  Upload,
  Search,
  RefreshCw,
  Building2,
  X,
  ExternalLink,
  Clock,
  ShieldAlert,
  Layers,
  Eye,
  CheckCircle2,
  Link2,
  Check,
} from 'lucide-react';
import { api, Purchase, Vendor, ConsolidatedVatBill } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatNpr } from '../utils/money';
import { VatStatusBadge } from '../components/StatusBadges';
import { BsAdDatePicker, BsAdDateValue } from '../components/BsAdDatePicker';
import { FilePreviewModal } from '../components/FilePreviewModal';
import { ConsolidatedVatBillModal } from '../components/ConsolidatedVatBillModal';
import { ViewConsolidatedBillsModal, PriceDifferenceBadge } from '../components/ViewConsolidatedBillsModal';

export function VatPendingPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();

  const [activeTab, setActiveTab] = useState<'PENDING_LIST' | 'CONSOLIDATED'>('PENDING_LIST');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'REJECTED' | 'NON_VAT'>('ALL');

  const [loading, setLoading] = useState<boolean>(true);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);

  // Consolidated VAT bills state
  const [consolidatedBills, setConsolidatedBills] = useState<ConsolidatedVatBill[]>([]);
  const [loadingConsolidated, setLoadingConsolidated] = useState<boolean>(false);
  const [viewingConsolidatedBill, setViewingConsolidatedBill] = useState<ConsolidatedVatBill | null>(null);

  // Row selection for bulk linking
  const [selectedPurchaseIds, setSelectedPurchaseIds] = useState<number[]>([]);

  // Consolidated Modal state
  const [consolidatedModalOpen, setConsolidatedModalOpen] = useState<boolean>(false);
  const [consolidatedInitialVendorId, setConsolidatedInitialVendorId] = useState<number | null>(null);
  const [consolidatedInitialIds, setConsolidatedInitialIds] = useState<number[]>([]);
  const [editingConsolidatedBill, setEditingConsolidatedBill] = useState<ConsolidatedVatBill | null>(null);

  // Preview Modal
  const [previewOpen, setPreviewOpen] = useState<boolean>(false);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewFilename, setPreviewFilename] = useState<string>('');
  const [previewTitle, setPreviewTitle] = useState<string>('');

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedVendorId, setSelectedVendorId] = useState<string>('');
  const [selectedFiscalYear, setSelectedFiscalYear] = useState<string>('');
  const [selectedAgingBracket, setSelectedAgingBracket] = useState<string>('ALL');

  // Vendor master
  const [vendors, setVendors] = useState<Vendor[]>([]);

  // Quick Upload Modal
  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [uploadPurchase, setUploadPurchase] = useState<Purchase | null>(null);
  const [billFile, setBillFile] = useState<File | null>(null);
  const [billNumber, setBillNumber] = useState<string>('');
  const [billDateBs, setBillDateBs] = useState<string>('');
  const [billDateAd, setBillDateAd] = useState<string>('');
  const [convertNonVatSingle, setConvertNonVatSingle] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);

  // Load vendors
  useEffect(() => {
    let mounted = true;
    api.vendors.list({ is_active: true })
      .then((res) => {
        if (mounted) setVendors(res.vendors || []);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  // Fetch VAT Pending / Rejected Purchases
  const fetchVatPending = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, any> = { status: statusFilter };
      if (searchQuery.trim()) params.q = searchQuery.trim();
      if (selectedVendorId) params.vendorId = Number(selectedVendorId);
      if (selectedFiscalYear.trim()) params.fiscalYear = selectedFiscalYear.trim();

      const res = await api.purchases.getVatPending(params);
      setPurchases(res.purchases || []);
      setTotalCount(res.total || 0);
    } catch (err: any) {
      toastError(err.message || 'Failed to fetch pending VAT purchases list.', 'Error loading pending VAT bills');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQuery, selectedVendorId, selectedFiscalYear, toastError]);

  const fetchConsolidated = useCallback(async () => {
    setLoadingConsolidated(true);
    try {
      const params: { vendorId?: number; q?: string } = {};
      if (selectedVendorId) params.vendorId = Number(selectedVendorId);
      if (searchQuery.trim()) params.q = searchQuery.trim();
      const res = await api.vatBills.listConsolidated(params);
      setConsolidatedBills(res.consolidated_vat_bills || []);
    } catch (err: any) {
      toastError(err.message || 'Failed to load consolidated VAT bills.', 'Error');
    } finally {
      setLoadingConsolidated(false);
    }
  }, [selectedVendorId, searchQuery, toastError]);

  useEffect(() => {
    fetchVatPending();
  }, [fetchVatPending]);

  useEffect(() => {
    fetchConsolidated();
  }, [fetchConsolidated]);

  const handleRefreshAll = () => {
    fetchVatPending();
    fetchConsolidated();
  };

  const toggleSelectPurchase = (id: number) => {
    setSelectedPurchaseIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleOpenConsolidatedCreate = (preselectedIds: number[] = []) => {
    let initialVendor: number | null = selectedVendorId ? Number(selectedVendorId) : null;
    if (preselectedIds.length > 0) {
      const selectedRows = purchases.filter((p) => preselectedIds.includes(p.id));
      const distinctVendors = Array.from(new Set(selectedRows.map((p) => p.vendor_id)));
      if (distinctVendors.length > 1) {
        toastInfo(
          'Please select purchases from the same vendor to link them to one consolidated VAT bill.',
          'Multiple Vendors Selected'
        );
        return;
      }
      if (distinctVendors.length === 1) {
        initialVendor = distinctVendors[0];
      }
    }
    setEditingConsolidatedBill(null);
    setConsolidatedInitialVendorId(initialVendor);
    setConsolidatedInitialIds(preselectedIds);
    setConsolidatedModalOpen(true);
  };

  const handleOpenManageLinks = (bill: ConsolidatedVatBill) => {
    setEditingConsolidatedBill(bill);
    setConsolidatedInitialVendorId(bill.vendor_id);
    setConsolidatedInitialIds(bill.linked_purchases.map((p) => p.id));
    setConsolidatedModalOpen(true);
  };

  const handleVerifyConsolidated = async (bill: ConsolidatedVatBill) => {
    try {
      await api.vatBills.verifyConsolidated(bill.id);
      toastSuccess(
        `Consolidated VAT Bill ${bill.vat_bill_number || `#${bill.id}`} verified across ${bill.linked_count} purchase(s).`,
        'Verified'
      );
      handleRefreshAll();
    } catch (err: any) {
      toastError(err?.message || 'Unable to verify consolidated VAT bill.', 'Verification Failed');
    }
  };

  const handleRejectConsolidated = async (bill: ConsolidatedVatBill) => {
    try {
      await api.vatBills.rejectConsolidated(bill.id);
      toastSuccess(
        `Consolidated VAT Bill ${bill.vat_bill_number || `#${bill.id}`} rejected.`,
        'Rejected'
      );
      handleRefreshAll();
    } catch (err: any) {
      toastError(err?.message || 'Unable to reject consolidated VAT bill.', 'Action Failed');
    }
  };

  // Aging Bracket Filter on client
  const filteredPurchases = useMemo(() => {
    if (selectedAgingBracket === 'ALL') return purchases;
    if (selectedAgingBracket === 'CRITICAL') {
      return purchases.filter((p) => (p.days_pending ?? 0) > 30);
    }
    if (selectedAgingBracket === 'WARNING') {
      return purchases.filter((p) => (p.days_pending ?? 0) >= 8 && (p.days_pending ?? 0) <= 30);
    }
    if (selectedAgingBracket === 'RECENT') {
      return purchases.filter((p) => (p.days_pending ?? 0) <= 7);
    }
    return purchases;
  }, [purchases, selectedAgingBracket]);

  // Summary Metrics
  const summaryMetrics = useMemo(() => {
    const totalPendingCount = totalCount || purchases.length;
    const totalPurchaseBase = purchases.reduce((acc, p) => acc + (p.purchase_amount || 0), 0);
    const totalVatAtRisk = purchases.reduce((acc, p) => acc + (p.vat_amount || 0), 0);
    const totalGross = purchases.reduce((acc, p) => acc + (p.total_amount || 0), 0);
    const nonVatPurchases = purchases.filter((p) => p.vat_bill_status === 'NOT APPLICABLE');
    const nonVatCount = nonVatPurchases.length;
    const nonVatTotal = nonVatPurchases.reduce((acc, p) => acc + (p.total_amount || 0), 0);
    const recoverableNonVatVat = Number(((nonVatTotal * 13) / 113).toFixed(2));

    return {
      totalPendingCount,
      totalPurchaseBase,
      totalVatAtRisk,
      totalGross,
      nonVatCount,
      recoverableNonVatVat,
    };
  }, [purchases, totalCount]);

  // Open Upload Modal
  const handleOpenUploadModal = (pur: Purchase) => {
    setUploadPurchase(pur);
    setBillNumber(pur.bill_number || '');
    setBillDateBs(pur.purchase_date_bs);
    setBillDateAd(pur.purchase_date_ad);
    setConvertNonVatSingle(pur.tax_type === 'NON_VAT');
    setBillFile(null);
    setUploadModalOpen(true);
  };

  // Submit Bill Upload
  const handleUploadBillSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadPurchase || !billFile) {
      toastInfo('Please select a bill image or PDF.', 'File Required');
      return;
    }

    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', billFile);
      if (billDateAd) {
        fd.append('bill_date_ad', billDateAd);
        fd.append('vat_bill_date_ad', billDateAd);
      }
      if (billDateBs) {
        fd.append('bill_date_bs', billDateBs);
        fd.append('vat_bill_date_bs', billDateBs);
      }
      if (billNumber.trim()) {
        fd.append('vat_bill_number', billNumber.trim());
        fd.append('bill_number', billNumber.trim());
      }
      if (uploadPurchase.tax_type === 'NON_VAT' && convertNonVatSingle) {
        fd.append('convert_non_vat_to_vat', 'true');
      }

      await api.purchases.uploadVatBill(uploadPurchase.id, fd);
      toastSuccess(`VAT bill attached to ${uploadPurchase.purchase_code}!`, 'VAT Bill Uploaded');
      setUploadModalOpen(false);
      setUploadPurchase(null);
      handleRefreshAll();
    } catch (err: any) {
      toastError(err.message || 'Unable to upload VAT bill file.', 'Upload Failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-200">
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              VAT Bill Pending & Aging Tracker
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitor purchases awaiting physical VAT invoices to protect against 13% tax claim disqualification.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => handleOpenConsolidatedCreate(selectedPurchaseIds)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>
              {selectedPurchaseIds.length > 0
                ? `Link Selected (${selectedPurchaseIds.length}) to 1 VAT Bill`
                : '+ Link Consolidated VAT Bill'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={loading || loadingConsolidated}
            className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
            title="Refresh List"
          >
            <RefreshCw className={`w-4 h-4 ${loading || loadingConsolidated ? 'animate-spin text-emerald-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveTab('PENDING_LIST')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'PENDING_LIST'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Awaiting VAT / Estimated ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('CONSOLIDATED')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'CONSOLIDATED'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Consolidated VAT Bills ({consolidatedBills.length})</span>
          </button>
        </div>

        {activeTab === 'PENDING_LIST' && (
          <div className="inline-flex flex-wrap rounded-lg bg-white border border-slate-200 p-0.5 text-[11px] font-semibold">
            {([
              { id: 'ALL', label: 'All Awaiting VAT' },
              { id: 'PENDING', label: 'Pending' },
              { id: 'REJECTED', label: 'Rejected' },
              { id: 'NON_VAT', label: 'Non-VAT / Estimated' },
            ] as const).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setStatusFilter(st.id);
                  setSelectedPurchaseIds([]);
                }}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Summary KPI Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Total Pending Count */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider">Awaiting VAT Bills</span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {summaryMetrics.totalPendingCount}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {summaryMetrics.nonVatCount > 0
              ? `${summaryMetrics.totalPendingCount - summaryMetrics.nonVatCount} VAT pending/rejected · ${summaryMetrics.nonVatCount} Non-VAT estimated`
              : 'Transactions awaiting physical VAT bills'}
          </p>
        </div>

        {/* 13% VAT at Risk */}
        <div className="bg-white p-5 rounded-xl border border-rose-200 bg-rose-50/10 shadow-xs">
          <div className="flex items-center justify-between text-rose-600 mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider">13% Input VAT at Risk</span>
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <ShieldAlert className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-rose-700 tabular-nums">
            {formatNpr(summaryMetrics.totalVatAtRisk)}
          </div>
          <p className="text-xs text-rose-600/80 mt-1">
            {summaryMetrics.recoverableNonVatVat > 0
              ? `+ ~${formatNpr(summaryMetrics.recoverableNonVatVat)} recoverable from Non-VAT bills upon consolidation`
              : 'Disallowed input tax credit if bills not collected'}
          </p>
        </div>

        {/* Total Purchase Volume */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider">Pending Purchase Volume</span>
            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {formatNpr(summaryMetrics.totalGross)}
          </div>
          <p className="text-xs text-slate-500 mt-1">Taxable Base: {formatNpr(summaryMetrics.totalPurchaseBase)}</p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white p-4 sm:p-5 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Search Query */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search code, vendor, product, bill #..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-emerald-600"
            />
          </div>

          {/* Vendor Filter */}
          <div>
            <select
              value={selectedVendorId}
              onChange={(e) => setSelectedVendorId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-700 focus:bg-white focus:outline-emerald-600"
            >
              <option value="">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.company_name}
                </option>
              ))}
            </select>
          </div>

          {/* Aging Severity Filter */}
          <div>
            <select
              value={selectedAgingBracket}
              onChange={(e) => setSelectedAgingBracket(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs text-slate-700 focus:bg-white focus:outline-emerald-600 font-semibold"
            >
              <option value="ALL">All Aging Durations</option>
              <option value="CRITICAL">Critical: &gt; 30 Days Overdue</option>
              <option value="WARNING">Warning: 8 to 30 Days</option>
              <option value="RECENT">Recent: &le; 7 Days</option>
            </select>
          </div>

          {/* Clear Filters */}
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Fiscal Year (e.g. 2083/84)"
              value={selectedFiscalYear}
              onChange={(e) => setSelectedFiscalYear(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-700 focus:bg-white focus:outline-emerald-600"
            />
            {(searchQuery || selectedVendorId || selectedFiscalYear || selectedAgingBracket !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedVendorId('');
                  setSelectedFiscalYear('');
                  setSelectedAgingBracket('ALL');
                }}
                className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
                title="Reset filters"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Consolidated VAT Bills Tab View */}
      {activeTab === 'CONSOLIDATED' ? (
        <div className="space-y-4">
          {loadingConsolidated ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-xs text-slate-400">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-emerald-600 mb-2" />
              <span>Loading consolidated VAT bills...</span>
            </div>
          ) : consolidatedBills.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center space-y-3">
              <Layers className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">No consolidated VAT bills yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                When a vendor issues one official Tax Invoice covering multiple estimated slips (2, 3, 4, 5, 6+ purchases), link them together here.
              </p>
              <button
                type="button"
                onClick={() => handleOpenConsolidatedCreate([])}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                <Layers className="w-4 h-4" />
                <span>+ Link Consolidated VAT Bill</span>
              </button>
            </div>
          ) : (
            consolidatedBills.map((cb) => {
              return (
                <div
                  key={cb.id}
                  className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">
                          {cb.vendor_name}
                        </span>
                        {cb.master_purchase_id && cb.master_purchase_code && (
                          <Link
                            to={`/purchases/${cb.master_purchase_id}`}
                            className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-xs font-bold hover:bg-slate-800 inline-flex items-center gap-1"
                          >
                            <span>{cb.master_purchase_code}</span>
                            <ExternalLink className="w-3 h-3 text-emerald-400" />
                          </Link>
                        )}
                        <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-slate-800">
                          VAT Bill: {cb.vat_bill_number || `#${cb.id}`}
                        </span>
                        <VatStatusBadge status={cb.status} />
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                          {cb.linked_count} Est. Bill{cb.linked_count === 1 ? '' : 's'} Consolidated
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 font-mono">
                        Bill Date: {cb.bill_date_bs ? `${cb.bill_date_bs} BS` : '—'} • File: {cb.original_name}
                        {cb.notes ? ` • ${cb.notes}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setViewingConsolidatedBill(cb)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 text-emerald-400" />
                        <span>View Consolidated Bills ({cb.linked_count})</span>
                      </button>
                      {cb.sample_vat_bill_id && (
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewUrl(api.files.vatBillUrl(cb.sample_vat_bill_id!));
                            setPreviewFilename(cb.original_name || cb.file_name);
                            setPreviewTitle(
                              `Consolidated VAT Bill ${cb.vat_bill_number || `#${cb.id}`} (${cb.vendor_name})`
                            );
                            setPreviewOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-lg text-xs font-semibold cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview Bill</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenManageLinks(cb)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Manage Links</span>
                      </button>
                      {isAdmin && cb.status === 'RECEIVED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleVerifyConsolidated(cb)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Verify All</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRejectConsolidated(cb)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold cursor-pointer"
                          >
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Reconciliation Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3 font-mono text-xs">
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase font-sans block">
                        Printed VAT Bill Total
                      </span>
                      <strong className="text-sm text-slate-900 tabular-nums">
                        {formatNpr(cb.total_amount)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase font-sans block">
                        Printed Taxable / 13% VAT
                      </span>
                      <span className="text-slate-700 tabular-nums">
                        {formatNpr(cb.taxable_amount)} / <strong className="text-teal-700">{formatNpr(cb.vat_amount)}</strong>
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase font-sans block">
                        Sum of {cb.linked_count} Linked Purchase(s)
                      </span>
                      <strong className="text-sm text-emerald-700 tabular-nums">
                        {formatNpr(cb.linked_total_amount)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase font-sans block">
                        Price Difference
                      </span>
                      <div className="mt-1 font-sans">
                        <PriceDifferenceBadge
                          differenceAmount={Number(cb.difference_amount ?? cb.variance_amount ?? 0)}
                          billTotal={cb.total_amount}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Linked Purchases List */}
                  <div className="flex flex-wrap gap-2">
                    {cb.linked_purchases.map((lp) => (
                      <Link
                        key={lp.id}
                        to={`/purchases/${lp.id}`}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 transition-colors text-xs"
                      >
                        <span className="font-mono font-bold text-slate-900">{lp.purchase_code}</span>
                        <span className="text-slate-500 font-mono text-[11px]">{lp.purchase_date_bs}</span>
                        <span className="font-mono font-bold text-emerald-700 tabular-nums">
                          {formatNpr(lp.total_amount)}
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
      /* VAT Pending Aging Table */
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {selectedPurchaseIds.length > 0 && (
          <div className="px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-emerald-900">
              {selectedPurchaseIds.length} purchase(s) selected — Total:{' '}
              <strong className="font-mono tabular-nums">
                {formatNpr(
                  purchases
                    .filter((p) => selectedPurchaseIds.includes(p.id))
                    .reduce((acc, p) => acc + Number(p.total_amount || 0), 0)
                )}
              </strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedPurchaseIds([])}
                className="px-2.5 py-1 bg-white border border-slate-300 text-slate-700 rounded-md font-semibold cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => handleOpenConsolidatedCreate(selectedPurchaseIds)}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md font-bold cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Link Selected to 1 Consolidated VAT Bill</span>
              </button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-3 py-3 w-10 text-center">Sel</th>
                <th className="px-3.5 py-3 whitespace-nowrap">Aging Severity</th>
                <th className="px-3.5 py-3 whitespace-nowrap">Purchase Code</th>
                <th className="px-3.5 py-3 min-w-[180px]">Vendor Name & Contact</th>
                <th className="px-3.5 py-3 min-w-[180px]">Product / Particulars</th>
                <th className="px-3.5 py-3 whitespace-nowrap">Purchase Date</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Purchase Amt</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap text-teal-700 font-bold">13% VAT</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Amt</th>
                <th className="px-3.5 py-3 text-center whitespace-nowrap">VAT Status</th>
                <th className="px-3.5 py-3 whitespace-nowrap">Staff</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={12} className="px-4 py-12 text-center text-slate-400">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto text-emerald-600 mb-2" />
                    <span>Loading VAT pending bills...</span>
                  </td>
                </tr>
              ) : filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-12 text-center text-slate-400">
                    No pending or rejected VAT bills match your criteria. All bills are up to date!
                  </td>
                </tr>
              ) : (
                filteredPurchases.map((pur) => {
                  const days = pur.days_pending ?? 0;
                  const severityClass =
                    days > 30
                      ? 'bg-rose-100 text-rose-800 border-rose-300'
                      : days >= 8
                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                      : 'bg-emerald-100 text-emerald-800 border-emerald-300';
                  const isSelected = selectedPurchaseIds.includes(pur.id);

                  return (
                    <tr
                      key={pur.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Row Select Checkbox */}
                      <td className="px-3 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSelectPurchase(pur.id)}
                          aria-label={`Select ${pur.purchase_code}`}
                          className={`w-4 h-4 rounded border inline-flex items-center justify-center transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white border-slate-300 hover:border-emerald-500'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                        </button>
                      </td>
                      {/* Days Pending Badge */}
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold font-mono border ${severityClass}`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>{days} days</span>
                        </span>
                      </td>

                      {/* Purchase Code & Bill # */}
                      <td className="px-3.5 py-3 whitespace-nowrap font-mono">
                        <Link
                          to={`/purchases/${pur.id}`}
                          className="font-bold text-slate-900 hover:text-emerald-700 hover:underline"
                        >
                          {pur.purchase_code}
                        </Link>
                        {pur.bill_number && (
                          <div className="text-[11px] text-slate-500 font-mono">Bill: {pur.bill_number}</div>
                        )}
                      </td>

                      {/* Vendor & Clickable Call Button */}
                      <td className="px-3.5 py-3">
                        <div className="font-semibold text-slate-900">{pur.vendor_name}</div>
                        <div className="flex items-center gap-2 mt-1">
                          {pur.vendor_phone && (
                            <a
                              href={`tel:${pur.vendor_phone}`}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 transition-colors"
                            >
                              <Phone className="w-3 h-3 text-emerald-600" />
                              <span>{pur.vendor_phone}</span>
                            </a>
                          )}
                          {pur.vendor_pan && (
                            <span className="text-[10px] text-slate-500 font-mono">
                              PAN: {pur.vendor_pan}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Product Summary */}
                      <td className="px-3.5 py-3">
                        <div className="font-medium text-slate-800 line-clamp-1">{pur.product_summary}</div>
                      </td>

                      {/* Purchase Date */}
                      <td className="px-3.5 py-3 whitespace-nowrap font-mono">
                        <div className="font-bold text-slate-900">{pur.purchase_date_bs} BS</div>
                        <div className="text-[10px] text-slate-400">{pur.purchase_date_ad} AD</div>
                      </td>

                      {/* Purchase Amount */}
                      <td className="px-3.5 py-3 text-right font-mono tabular-nums text-slate-700">
                        {formatNpr(pur.purchase_amount)}
                      </td>

                      {/* 13% VAT Amount */}
                      <td className="px-3.5 py-3 text-right font-mono tabular-nums text-rose-700 font-bold">
                        {formatNpr(pur.vat_amount)}
                      </td>

                      {/* Total Amount */}
                      <td className="px-3.5 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {formatNpr(pur.total_amount)}
                      </td>

                      {/* VAT Status */}
                      <td className="px-3.5 py-3 text-center whitespace-nowrap">
                        <VatStatusBadge status={pur.vat_bill_status} />
                      </td>

                      {/* Staff */}
                      <td className="px-3.5 py-3 whitespace-nowrap text-slate-600 text-[11px]">
                        {pur.submitted_by_name || 'Staff'}
                      </td>

                      {/* Actions */}
                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenUploadModal(pur)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-2xs transition-colors cursor-pointer"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Upload Bill</span>
                          </button>
                          <Link
                            to={`/purchases/${pur.id}`}
                            className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                            title="View Purchase Details"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Consolidated VAT Bill Modal */}
      <ConsolidatedVatBillModal
        open={consolidatedModalOpen}
        onClose={() => {
          setConsolidatedModalOpen(false);
          setEditingConsolidatedBill(null);
        }}
        onSaved={() => {
          setSelectedPurchaseIds([]);
          handleRefreshAll();
          setActiveTab('CONSOLIDATED');
        }}
        vendors={vendors}
        initialVendorId={consolidatedInitialVendorId}
        initialPurchaseIds={consolidatedInitialIds}
        existingBill={editingConsolidatedBill}
      />

      {/* View Consolidated Bills Modal */}
      <ViewConsolidatedBillsModal
        open={viewingConsolidatedBill !== null}
        onClose={() => setViewingConsolidatedBill(null)}
        bill={viewingConsolidatedBill}
        onPreviewSlip={(vatBillId, title, fileName) => {
          setPreviewUrl(api.files.vatBillUrl(vatBillId));
          setPreviewFilename(fileName || 'bill');
          setPreviewTitle(title);
          setPreviewOpen(true);
        }}
        onManageLinks={(bill) => handleOpenManageLinks(bill)}
      />

      {/* File Preview Modal */}
      <FilePreviewModal
        isOpen={previewOpen}
        onClose={() => setPreviewOpen(false)}
        fileUrl={previewUrl}
        fileName={previewFilename}
        title={previewTitle}
      />

      {/* Quick Upload VAT Bill Modal */}
      {uploadModalOpen && uploadPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 animate-slide-up space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Upload className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-slate-900 text-sm">
                  Upload VAT Bill for {uploadPurchase.purchase_code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUploadBillSubmit} className="space-y-4">
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                <p>
                  <span className="text-slate-500 font-medium">Vendor:</span>{' '}
                  <strong className="text-slate-900">{uploadPurchase.vendor_name}</strong>
                </p>
                <p>
                  <span className="text-slate-500 font-medium">Total Amount:</span>{' '}
                  <strong className="font-mono text-slate-900">{formatNpr(uploadPurchase.total_amount)}</strong>
                </p>
                <p>
                  <span className="text-slate-500 font-medium">13% VAT:</span>{' '}
                  <strong className="font-mono text-teal-700">{formatNpr(uploadPurchase.vat_amount)}</strong>
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  VAT Bill Image / PDF File <span className="text-rose-500">*</span>
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf"
                  required
                  onChange={(e) => {
                    if (e.target.files?.[0]) setBillFile(e.target.files[0]);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  VAT Invoice # (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. VAT-8941"
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>

              <BsAdDatePicker
                label="Bill Date (Bikram Sambat)"
                valueBs={billDateBs}
                valueAd={billDateAd}
                onChange={(val: BsAdDateValue) => {
                  setBillDateBs(val.bs);
                  setBillDateAd(val.ad);
                }}
              />

              {uploadPurchase.tax_type === 'NON_VAT' && (
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={convertNonVatSingle}
                    onChange={(e) => setConvertNonVatSingle(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    <strong>Convert from Non-VAT to 13% VAT (Inclusive)</strong> — preserves the exact payable total while recording 13% Input VAT.
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer"
                >
                  {uploading ? 'Uploading...' : 'Upload & Attach Bill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
