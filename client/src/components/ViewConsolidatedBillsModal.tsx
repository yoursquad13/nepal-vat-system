import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  X,
  Layers,
  CheckCircle2,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  FileText,
  ExternalLink,
  Loader2,
  Receipt,
  Settings2,
} from 'lucide-react';
import { api, ConsolidatedVatBill } from '../api/client';
import { formatNpr } from '../utils/money';

export interface ViewConsolidatedBillsModalProps {
  open: boolean;
  onClose: () => void;
  bill?: ConsolidatedVatBill | null;
  purchaseId?: number | null;
  onPreviewSlip?: (vatBillId: number, title: string, fileName: string, mimeType?: string) => void;
  onManageLinks?: (bill: ConsolidatedVatBill) => void;
}

export function PriceDifferenceBadge({
  differenceAmount,
  billTotal,
  compact = false,
}: {
  differenceAmount: number;
  billTotal?: number;
  compact?: boolean;
}) {
  const diff = Number(differenceAmount || 0);
  if (billTotal !== undefined && billTotal <= 0) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-semibold">
        VAT Total Not Set
      </span>
    );
  }
  if (Math.abs(diff) <= 0.01) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
        <span>Exact Match</span>
      </span>
    );
  }
  if (diff > 0) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300 text-[10px] font-bold font-mono tabular-nums"
        title={`Official VAT bill is higher by ${formatNpr(diff)} compared to estimated bills`}
      >
        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
        <span>
          +{formatNpr(diff)}
          {!compact && <span className="font-sans font-semibold ml-1">(VAT Higher)</span>}
        </span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-300 text-[10px] font-bold font-mono tabular-nums"
      title={`Official VAT bill is less by ${formatNpr(Math.abs(diff))} compared to estimated bills`}
    >
      <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0" />
      <span>
        -{formatNpr(Math.abs(diff))}
        {!compact && <span className="font-sans font-semibold ml-1">(VAT Less)</span>}
      </span>
    </span>
  );
}

export function ViewConsolidatedBillsModal({
  open,
  onClose,
  bill = null,
  purchaseId = null,
  onPreviewSlip,
  onManageLinks,
}: ViewConsolidatedBillsModalProps) {
  const [loadedBill, setLoadedBill] = useState<ConsolidatedVatBill | null>(bill);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (bill) {
      setLoadedBill(bill);
      setErrorMsg(null);
      setLoading(false);
      return;
    }
    if (!purchaseId) {
      setLoadedBill(null);
      return;
    }
    let mounted = true;
    setLoading(true);
    setErrorMsg(null);
    api.purchases
      .get(purchaseId)
      .then((res) => {
        if (!mounted) return;
        if (res.consolidated_vat_bill) {
          setLoadedBill(res.consolidated_vat_bill);
        } else {
          setErrorMsg('No consolidated bill details found for this purchase.');
        }
      })
      .catch((err: any) => {
        if (mounted) {
          setErrorMsg(err?.message || 'Unable to load consolidated bills.');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [open, bill, purchaseId]);

  if (!open) return null;

  const activeBill = loadedBill;
  const linkedPurchases = activeBill?.linked_purchases || [];
  const estimatedSum = activeBill
    ? Number(activeBill.estimated_total_amount ?? activeBill.linked_total_amount ?? 0)
    : 0;
  const billTotal = activeBill ? Number(activeBill.total_amount || 0) : 0;
  const diff = activeBill
    ? Number((activeBill.difference_amount ?? billTotal - estimatedSum).toFixed(2))
    : 0;
  const linkedVatSum = linkedPurchases.reduce((acc, lp) => acc + Number(lp.vat_amount || 0), 0);
  const vatClaimDelta = activeBill ? Number((Number(activeBill.vat_amount || 0) - linkedVatSum).toFixed(2)) : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl my-6 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 truncate">
                  Consolidated Estimated Bills
                  {activeBill?.vat_bill_number ? ` — VAT Bill #${activeBill.vat_bill_number}` : ''}
                </h3>
                {activeBill?.master_purchase_code && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-bold">
                    {activeBill.master_purchase_code}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {activeBill?.vendor_name || 'Vendor Statement Consolidation'}
                {activeBill?.bill_date_bs ? ` • Bill Date: ${activeBill.bill_date_bs} BS` : ''}
                {activeBill?.bill_date_ad ? ` (${activeBill.bill_date_ad} AD)` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeBill?.sample_vat_bill_id && (
              <button
                type="button"
                onClick={() => {
                  if (onPreviewSlip && activeBill.sample_vat_bill_id) {
                    onPreviewSlip(
                      activeBill.sample_vat_bill_id,
                      `Official Consolidated VAT Bill${activeBill.vat_bill_number ? ` #${activeBill.vat_bill_number}` : ''}`,
                      activeBill.original_name,
                      activeBill.mime_type
                    );
                  } else if (activeBill.sample_vat_bill_id) {
                    window.open(api.files.vatBillUrl(activeBill.sample_vat_bill_id), '_blank', 'noopener');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg text-xs font-semibold cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-sky-600" />
                <span>Preview VAT Bill</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
              <span>Loading consolidated bills...</span>
            </div>
          ) : errorMsg ? (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
              {errorMsg}
            </div>
          ) : !activeBill ? null : (
            <>
              {/* 3-Card Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                    Sum of {linkedPurchases.length} Estimated Bill{linkedPurchases.length === 1 ? '' : 's'}
                  </span>
                  <div className="text-xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
                    {formatNpr(estimatedSum)}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Estimated slips VAT recorded: <span className="font-mono">{formatNpr(linkedVatSum)}</span>
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                    Official VAT Bill Total
                  </span>
                  <div className="text-xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
                    {billTotal > 0 ? formatNpr(billTotal) : 'Not entered'}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1 font-mono tabular-nums">
                    Taxable: {formatNpr(activeBill.taxable_amount)} +{' '}
                    <strong className="text-teal-700">13% VAT: {formatNpr(activeBill.vat_amount)}</strong>
                  </p>
                </div>

                {billTotal <= 0 ? (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                      Price Difference
                    </span>
                    <div className="text-sm font-semibold text-slate-500 mt-2">
                      Enter VAT bill grand total to compare
                    </div>
                  </div>
                ) : Math.abs(diff) <= 0.01 ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-950">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      Price Match &amp; 13% VAT Claim
                    </span>
                    <div className="text-xl font-bold font-mono text-emerald-700 mt-1 tabular-nums">
                      Exact Match (Rs. 0.00)
                    </div>
                    <p className="text-[11px] text-emerald-800 mt-1 font-medium">
                      13% VAT Claimable: <strong className="font-mono">{formatNpr(activeBill.vat_amount)}</strong>
                    </p>
                  </div>
                ) : diff > 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-950">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                      Price Difference (VAT Bill Higher)
                    </span>
                    <div className="text-xl font-bold font-mono text-emerald-700 mt-1 tabular-nums flex items-center gap-1.5">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      <span>+{formatNpr(diff)}</span>
                    </div>
                    <p className="text-[11px] text-emerald-800 mt-1 font-medium">
                      Official VAT bill is <strong>{formatNpr(diff)} more</strong> than sum of slips
                      {vatClaimDelta > 0 && ` (+${formatNpr(vatClaimDelta)} VAT claim)`}
                    </p>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
                      <TrendingDown className="w-3.5 h-3.5 text-rose-600" />
                      Price Difference (VAT Bill Less)
                    </span>
                    <div className="text-xl font-bold font-mono text-rose-700 mt-1 tabular-nums flex items-center gap-1.5">
                      <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                      <span>-{formatNpr(Math.abs(diff))}</span>
                    </div>
                    <p className="text-[11px] text-rose-800 mt-1 font-medium">
                      Official VAT bill is <strong>{formatNpr(Math.abs(diff))} less</strong> than sum of slips
                    </p>
                  </div>
                )}
              </div>

              {/* Folded Estimated Bills Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Receipt className="w-4 h-4 text-emerald-600" />
                    Consolidated Estimated / Pending Slips ({linkedPurchases.length})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Folded into single VAT statement {activeBill.master_purchase_code || ''}
                  </span>
                </div>

                {linkedPurchases.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No estimated bills linked yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50/70 text-slate-600 font-semibold uppercase tracking-wider border-b border-slate-200">
                        <tr>
                          <th className="px-3.5 py-2.5 whitespace-nowrap">Code</th>
                          <th className="px-3.5 py-2.5 whitespace-nowrap">Slip / Bill #</th>
                          <th className="px-3.5 py-2.5 whitespace-nowrap">Date (BS)</th>
                          <th className="px-3.5 py-2.5 min-w-[180px]">Particulars</th>
                          <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Est. Taxable</th>
                          <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Est. VAT</th>
                          <th className="px-3.5 py-2.5 text-right whitespace-nowrap font-bold text-slate-900">
                            Est. Total
                          </th>
                          <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Slip</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {linkedPurchases.map((lp) => {
                          const slipId = lp.slip_vat_bill_id ?? lp.vat_bill_id;
                          return (
                            <tr key={lp.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="px-3.5 py-2.5 whitespace-nowrap font-mono font-bold">
                                <Link
                                  to={`/purchases/${lp.id}`}
                                  onClick={onClose}
                                  className="text-indigo-700 hover:underline inline-flex items-center gap-1"
                                >
                                  <span>{lp.purchase_code}</span>
                                  <ExternalLink className="w-3 h-3 text-indigo-400" />
                                </Link>
                              </td>
                              <td className="px-3.5 py-2.5 whitespace-nowrap font-mono text-slate-600">
                                {lp.bill_number ? `#${lp.bill_number}` : '—'}
                              </td>
                              <td className="px-3.5 py-2.5 whitespace-nowrap font-mono text-slate-700">
                                {lp.purchase_date_bs} BS
                              </td>
                              <td className="px-3.5 py-2.5">
                                <span className="line-clamp-2 text-slate-800">{lp.product_summary}</span>
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                {formatNpr(lp.purchase_amount)}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-teal-700">
                                {formatNpr(lp.vat_amount)}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                                {formatNpr(lp.total_amount)}
                              </td>
                              <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                                {slipId ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (onPreviewSlip) {
                                        onPreviewSlip(
                                          slipId,
                                          `Estimated Slip — ${lp.purchase_code}`,
                                          lp.slip_original_name || `${lp.purchase_code}.jpg`
                                        );
                                      } else {
                                        window.open(api.files.vatBillUrl(slipId), '_blank', 'noopener');
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <FileText className="w-3 h-3 text-sky-600" />
                                    <span>Slip</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t border-slate-200 font-mono text-xs font-bold text-slate-900">
                        <tr>
                          <td colSpan={4} className="px-3.5 py-2.5 text-right font-sans">
                            Sum of {linkedPurchases.length} Estimated Bill{linkedPurchases.length === 1 ? '' : 's'}:
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">
                            {formatNpr(linkedPurchases.reduce((s, r) => s + Number(r.purchase_amount || 0), 0))}
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-teal-700">
                            {formatNpr(linkedVatSum)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-emerald-700">
                            {formatNpr(estimatedSum)}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {activeBill && onManageLinks && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onManageLinks(activeBill);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Add / Remove Linked Bills</span>
              </button>
            )}
            {activeBill?.master_purchase_id && activeBill.master_purchase_id !== purchaseId && (
              <Link
                to={`/purchases/${activeBill.master_purchase_id}`}
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold"
              >
                <span>Open Master Statement</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
