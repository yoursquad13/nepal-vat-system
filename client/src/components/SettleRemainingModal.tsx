import { useState, useEffect } from 'react';
import { CheckCircle2, X, AlertCircle, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../context/ToastContext';
import { formatNPR } from '../utils/money';

export interface SettleRemainingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  purchase: {
    id: number;
    purchase_code: string;
    vendor_name?: string;
    total_amount: number;
    paid_amount: number;
    remaining_balance?: number;
  } | null;
}

export function SettleRemainingModal({
  isOpen,
  onClose,
  onSuccess,
  purchase,
}: SettleRemainingModalProps) {
  const { success: toastSuccess, error: toastError } = useToast();
  const [remarks, setRemarks] = useState<string>('Round-off / discount balance settled without further payment');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setRemarks('Round-off / discount balance settled without further payment');
      setErrorMsg(null);
    }
  }, [isOpen, purchase?.id]);

  if (!isOpen || !purchase) return null;

  const remaining =
    purchase.remaining_balance !== undefined
      ? purchase.remaining_balance
      : Math.max(0, Number(purchase.total_amount || 0) - Number(purchase.paid_amount || 0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.payments.settleRemaining(purchase.id, {
        remarks: remarks.trim() || undefined,
      });
      toastSuccess(
        res.message || `Cleared remaining balance of ${formatNPR(remaining)} on ${purchase.purchase_code}.`,
        'Balance Settled'
      );
      onSuccess();
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Unable to clear remaining balance.';
      setErrorMsg(msg);
      toastError(msg, 'Settlement Failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold">Clear &amp; Settle Remaining Balance</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Purchase:</span>
              <strong className="font-mono text-slate-900">{purchase.purchase_code}</strong>
            </div>
            {purchase.vendor_name && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Vendor:</span>
                <strong className="text-slate-900 truncate">{purchase.vendor_name}</strong>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 font-mono">
              <div>
                <span className="text-[10px] font-sans text-slate-500 block">Total Bill</span>
                <strong className="text-slate-900 tabular-nums">{formatNPR(purchase.total_amount)}</strong>
              </div>
              <div>
                <span className="text-[10px] font-sans text-slate-500 block">Already Paid</span>
                <strong className="text-emerald-700 tabular-nums">{formatNPR(purchase.paid_amount)}</strong>
              </div>
              <div>
                <span className="text-[10px] font-sans text-amber-700 block">To Clear Now</span>
                <strong className="text-amber-700 tabular-nums">{formatNPR(remaining)}</strong>
              </div>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
            This clears the unpaid <strong>{formatNPR(remaining)}</strong> as a settlement waiver and marks the purchase{' '}
            <strong>PAID</strong> with Rs. 0.00 due (keeping full 13% VAT claim intact). You can undo it anytime via Void Payment.
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Settlement Reason / Note
            </label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Discount / round-off agreed with supplier"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-emerald-600"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || remaining <= 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{submitting ? 'Settling...' : `Clear ${formatNPR(remaining)} & Mark Paid`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
