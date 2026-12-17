import { useState, useEffect, useRef, DragEvent, ClipboardEvent } from 'react';
import {
  X,
  Receipt,
  Upload,
  Camera,
  Loader2,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../context/ToastContext';
import { formatNPR } from '../utils/money';
import { BsAdDatePicker, BsAdDateValue } from './BsAdDatePicker';
import { getNowNpt } from '../utils/nepaliDate';
import { extractFileFromClipboard, normalizeBillFileInput } from './BillScannerCard';

export interface PaymentFormState {
  amount: string;
  paymentDateBs: string;
  paymentDateAd: string;
  paymentMethod: string;
  companyBankAccount: string;
  transactionRef: string;
  remarks: string;
  slipFile: File | null;
}

export function createInitialPaymentFormState(remainingBalance: number): PaymentFormState {
  const now = getNowNpt();
  return {
    amount: remainingBalance > 0 ? String(remainingBalance) : '',
    paymentDateBs: now.dateBs,
    paymentDateAd: now.dateAd,
    paymentMethod: 'BANK_TRANSFER',
    companyBankAccount: '',
    transactionRef: '',
    remarks: '',
    slipFile: null,
  };
}

export function validateAndBuildPaymentFormData(
  state: PaymentFormState,
  remainingBalance: number
): { formData: FormData; numAmount: number; error?: never } | { error: string; formData?: never; numAmount?: never } {
  const numAmount = Number(state.amount);
  if (Number.isNaN(numAmount) || numAmount <= 0) {
    return { error: 'Please enter a valid positive payment amount.' };
  }

  if (numAmount > remainingBalance) {
    return {
      error: `Payment amount (Rs. ${numAmount}) exceeds the remaining balance of Rs. ${remainingBalance}.`,
    };
  }

  const fd = new FormData();
  fd.append('amount', String(numAmount));
  fd.append('payment_date_ad', state.paymentDateAd);
  fd.append('payment_date_bs', state.paymentDateBs);
  fd.append('payment_method', state.paymentMethod);

  if (state.companyBankAccount.trim()) {
    fd.append('company_bank_account', state.companyBankAccount.trim());
  }
  if (state.transactionRef.trim()) {
    fd.append('transaction_ref', state.transactionRef.trim());
  }
  if (state.remarks.trim()) {
    fd.append('remarks', state.remarks.trim());
  }
  if (state.slipFile) {
    fd.append('file', state.slipFile);
  }

  return { formData: fd, numAmount };
}

interface PaymentFormFieldsProps {
  value: PaymentFormState;
  onChange: (next: PaymentFormState) => void;
  remainingBalance: number;
  totalPurchaseAmount?: number;
  alreadyPaidAmount?: number;
  disabled?: boolean;
}

/**
 * Shared payment input fields reused across RecordPaymentModal and ApprovePurchaseModal.
 * Includes drag/drop/paste AI receipt scanning & live purchase-vs-paid reconciliation.
 */
export function PaymentFormFields({
  value,
  onChange,
  remainingBalance,
  totalPurchaseAmount,
  alreadyPaidAmount = 0,
  disabled = false,
}: PaymentFormFieldsProps) {
  const { error: toastError } = useToast();

  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanBanner, setScanBanner] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [bankChargeNote, setBankChargeNote] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const scanReqIdRef = useRef<number>(0);

  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!value.slipFile || !value.slipFile.type.startsWith('image/')) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(value.slipFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [value.slipFile]);

  // Reset scan alerts when slip is cleared
  useEffect(() => {
    if (!value.slipFile) {
      setScanBanner(null);
      setScanError(null);
      setBankChargeNote(null);
    }
  }, [value.slipFile]);

  const runScanOnReceipt = async (targetFile: File) => {
    const reqId = ++scanReqIdRef.current;
    setIsScanning(true);
    setScanBanner(null);
    setScanError(null);
    setBankChargeNote(null);

    try {
      const res = await api.payments.extractReceipt(targetFile);
      if (scanReqIdRef.current !== reqId) return;
      const ext = res.extracted;
      const current = valueRef.current;

      const next: PaymentFormState = {
        ...current,
        slipFile: targetFile,
        paymentMethod: ext.payment_method || current.paymentMethod,
      };

      if (ext.transaction_amount !== null && ext.transaction_amount > 0) {
        next.amount = String(ext.transaction_amount);
      }
      if (ext.payment_date_bs && ext.payment_date_ad) {
        next.paymentDateBs = ext.payment_date_bs;
        next.paymentDateAd = ext.payment_date_ad;
      }
      if (ext.company_bank_account) {
        next.companyBankAccount = ext.company_bank_account;
      }
      if (ext.transaction_id) {
        next.transactionRef = ext.transaction_id;
      }
      if (ext.remarks) {
        next.remarks = ext.remarks;
      }

      onChangeRef.current(next);

      if (ext.bank_charge !== null && ext.bank_charge > 0) {
        setBankChargeNote(
          `Receipt shows Transfer Amount ${formatNPR(ext.transaction_amount || 0)} + Bank Charge ${formatNPR(
            ext.bank_charge
          )} = Total Debited ${formatNPR(ext.total_debited || (ext.transaction_amount || 0) + ext.bank_charge)}. Only vendor payable (${formatNPR(
            ext.transaction_amount || 0
          )}) is applied to purchase.`
        );
      }

      const txPart = ext.transaction_id ? `TXN #${ext.transaction_id} • ` : '';
      const amtPart =
        ext.transaction_amount !== null ? `${formatNPR(ext.transaction_amount)}` : 'Amount not found';
      const datePart = ext.payment_date_bs ? ` • ${ext.payment_date_bs} BS` : '';
      setScanBanner(`Read receipt: ${txPart}${amtPart}${datePart}`);
    } catch (err: any) {
      if (scanReqIdRef.current === reqId) {
        const msg = err?.message || 'Unable to read payment receipt automatically. You can enter fields manually below.';
        setScanError(msg);
        toastError(msg, 'Receipt Scan Failed');
      }
    } finally {
      if (scanReqIdRef.current === reqId) {
        setIsScanning(false);
      }
    }
  };

  const handleReceiptSelected = async (rawFile: File) => {
    const { file: normalized, error } = normalizeBillFileInput(rawFile);
    if (error || !normalized) {
      toastError(error || 'Unsupported file type.', 'Invalid File');
      return;
    }

    onChangeRef.current({ ...valueRef.current, slipFile: normalized });
    await runScanOnReceipt(normalized);
  };

  // Global clipboard paste while this payment form is mounted (Ctrl+V / Cmd+V)
  useEffect(() => {
    if (disabled) return;
    const onPaste = (e: globalThis.ClipboardEvent) => {
      const pasted = extractFileFromClipboard(e.clipboardData);
      if (!pasted) return;
      e.preventDefault();
      void handleReceiptSelected(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [disabled]);

  const update = <K extends keyof PaymentFormState>(key: K, fieldVal: PaymentFormState[K]) => {
    onChange({ ...value, [key]: fieldVal });
  };

  // Live Purchase vs Paid Calculations
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const purchaseTotal = round2(totalPurchaseAmount ?? remainingBalance + alreadyPaidAmount);
  const enteredAmountNum = Number(value.amount);
  const validEnteredAmount = Number.isFinite(enteredAmountNum) && enteredAmountNum > 0 ? round2(enteredAmountNum) : 0;
  const totalPaidAfter = round2(alreadyPaidAmount + validEnteredAmount);
  const diffVsRemaining = round2(validEnteredAmount - remainingBalance);
  const remainingAfter = round2(Math.max(0, remainingBalance - validEnteredAmount));
  const isMatchedSettlement = validEnteredAmount > 0 && Math.abs(diffVsRemaining) <= 0.01;
  const isOverpaid = validEnteredAmount > remainingBalance + 0.01;

  return (
    <div className="space-y-4">
      {/* Top Dropzone: Upload / Drag / Paste Payment Receipt (auto-reads TXN ID, date, bank & amount) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-slate-700">
            Payment Receipt / Bank Slip (Optional — Auto-Fills TXN ID &amp; Amount)
          </label>
          {!value.slipFile && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              <Camera className="w-3 h-3 text-emerald-400" />
              <span>Take Photo</span>
            </button>
          )}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            disabled={disabled}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleReceiptSelected(f);
              e.target.value = '';
            }}
          />
        </div>

        <div
          tabIndex={0}
          onClick={() => !disabled && fileInputRef.current?.click()}
          onDragOver={(e: DragEvent<HTMLDivElement>) => {
            e.preventDefault();
            if (!disabled) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e: DragEvent<HTMLDivElement>) => {
            e.preventDefault();
            setIsDragging(false);
            if (disabled) return;
            const f = e.dataTransfer?.files?.[0];
            if (f) void handleReceiptSelected(f);
          }}
          onPaste={(e: ClipboardEvent<HTMLDivElement>) => {
            if (disabled) return;
            const f = extractFileFromClipboard(e.clipboardData);
            if (f) {
              e.preventDefault();
              void handleReceiptSelected(f);
            }
          }}
          className={`border-2 border-dashed rounded-xl p-3.5 transition-all cursor-pointer ${
            isDragging
              ? 'border-emerald-500 bg-emerald-50/70'
              : value.slipFile
              ? 'border-emerald-400 bg-emerald-50/30'
              : 'border-slate-300 bg-slate-50/70 hover:border-emerald-400 hover:bg-emerald-50/20'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            disabled={disabled}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleReceiptSelected(f);
              e.target.value = '';
            }}
          />

          {!value.slipFile ? (
            <div className="flex items-center gap-3 py-1">
              <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <Upload className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800">
                  Upload, drag &amp; drop, or paste (Ctrl+V / ⌘V) payment receipt
                </p>
                <p className="text-[11px] text-slate-500">
                  Auto-reads Transaction ID, date, bank account &amp; paid amount (JPG, PNG, WEBP, PDF)
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="Payment receipt preview"
                    className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5 text-slate-500" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{value.slipFile.name}</p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {(value.slipFile.size / 1024).toFixed(1)} KB • Click or drop/paste to replace
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                {isScanning ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-lg text-[11px] font-semibold">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Reading...</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => update('slipFile', null)}
                    className="p-1.5 rounded-lg hover:bg-rose-100 text-slate-500 hover:text-rose-700 cursor-pointer"
                    title="Remove attachment"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {scanBanner && !isScanning && (
          <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate font-medium">{scanBanner}</span>
            </div>
            {value.slipFile && (
              <button
                type="button"
                onClick={() => void runScanOnReceipt(value.slipFile!)}
                className="text-[11px] font-bold text-emerald-700 hover:underline shrink-0 cursor-pointer"
              >
                Re-scan AI
              </button>
            )}
          </div>
        )}

        {bankChargeNote && !isScanning && (
          <div className="px-3 py-2 bg-sky-50 border border-sky-200 rounded-lg text-[11px] text-sky-900 flex items-start gap-2">
            <Receipt className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
            <span>{bankChargeNote}</span>
          </div>
        )}

        {scanError && !isScanning && (
          <div className="px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span>{scanError}</span>
            </div>
            {value.slipFile && (
              <button
                type="button"
                onClick={() => void runScanOnReceipt(value.slipFile!)}
                className="px-2 py-0.5 bg-white border border-rose-300 rounded text-[11px] font-bold text-rose-700 hover:bg-rose-100 shrink-0 cursor-pointer"
              >
                Retry AI
              </button>
            )}
          </div>
        )}
      </div>

      {/* Amount Input with Quick Fill */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-xs font-semibold text-slate-700">
            Payment Amount (NPR) <span className="text-rose-500">*</span>
          </label>
          {remainingBalance > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => update('amount', String(remainingBalance))}
              className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 underline cursor-pointer disabled:opacity-50"
            >
              Pay Full Balance ({formatNPR(remainingBalance)})
            </button>
          )}
        </div>
        <div className="relative">
          <span className="absolute left-3 top-2.5 text-xs font-semibold text-slate-400">Rs.</span>
          <input
            type="number"
            step="0.01"
            min="0.01"
            required
            disabled={disabled}
            value={value.amount}
            onChange={(e) => update('amount', e.target.value)}
            placeholder="0.00"
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 font-semibold tabular-nums focus:outline-emerald-600 focus:border-emerald-600 disabled:bg-slate-50"
          />
        </div>
      </div>

      {/* Live Purchase Amount vs Paid Amount Comparison & Remaining Balance Calculation */}
      <div className="p-3.5 rounded-xl bg-slate-900 text-white space-y-2.5">
        <div className="grid grid-cols-3 gap-2 font-mono text-xs">
          <div>
            <span className="text-[10px] font-sans uppercase text-slate-400 block">
              Purchase Total
            </span>
            <strong className="text-sm text-slate-100 tabular-nums">
              {formatNPR(purchaseTotal)}
            </strong>
          </div>

          <div>
            <span className="text-[10px] font-sans uppercase text-slate-400 block">
              Total Paid Amount
            </span>
            <strong className="text-sm text-emerald-400 tabular-nums">
              {formatNPR(totalPaidAfter)}
            </strong>
            {alreadyPaidAmount > 0 && (
              <span className="block text-[10px] font-sans text-slate-400 tabular-nums">
                ({formatNPR(alreadyPaidAmount)} + {formatNPR(validEnteredAmount)})
              </span>
            )}
          </div>

          <div>
            <span className="text-[10px] font-sans uppercase text-slate-400 block">
              Remaining to Pay
            </span>
            <strong
              className={`text-sm tabular-nums ${
                isOverpaid
                  ? 'text-rose-400'
                  : remainingAfter <= 0.01 && validEnteredAmount > 0
                  ? 'text-emerald-400'
                  : 'text-amber-300'
              }`}
            >
              {formatNPR(remainingAfter)}
            </strong>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-400">Purchase vs Paid Check:</span>
          {validEnteredAmount <= 0 ? (
            <span className="text-slate-400">Enter or scan payment amount</span>
          ) : isMatchedSettlement ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-bold">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Matched — Fully Settled</span>
            </span>
          ) : isOverpaid ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/50 text-rose-300 font-bold tabular-nums">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>Exceeds balance by {formatNPR(validEnteredAmount - remainingBalance)}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-300 font-bold tabular-nums">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Not Matched — {formatNPR(remainingAfter)} short (Remaining due)</span>
            </span>
          )}
        </div>
      </div>

      {/* Date Picker (BS + AD) */}
      <BsAdDatePicker
        label="Payment Date (BS & AD)"
        valueBs={value.paymentDateBs}
        valueAd={value.paymentDateAd}
        onChange={(val: BsAdDateValue) => {
          onChange({ ...value, paymentDateBs: val.bs, paymentDateAd: val.ad });
        }}
        required
      />

      {/* Payment Method & Company Bank Account */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Payment Method <span className="text-rose-500">*</span>
          </label>
          <select
            disabled={disabled}
            value={value.paymentMethod}
            onChange={(e) => update('paymentMethod', e.target.value)}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-emerald-600 disabled:bg-slate-50"
          >
            <option value="BANK_TRANSFER">Bank Transfer (IPS / RTGS / ConnectIPS)</option>
            <option value="CHEQUE">Bank Cheque</option>
            <option value="CASH">Cash Payment</option>
            <option value="ESEWA_KHALTI">Digital Wallet (eSewa / Khalti)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Company Bank Account / Source
          </label>
          <input
            type="text"
            disabled={disabled}
            value={value.companyBankAccount}
            onChange={(e) => update('companyBankAccount', e.target.value)}
            placeholder="e.g. Nabil Bank Current A/C"
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-emerald-600 disabled:bg-slate-50"
          />
        </div>
      </div>

      {/* Transaction Ref / Cheque No */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
          Transaction Ref / Cheque Number
        </label>
        <input
          type="text"
          disabled={disabled}
          value={value.transactionRef}
          onChange={(e) => update('transactionRef', e.target.value)}
          placeholder="e.g. TXN-1092837 or Cheque # 001928"
          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-800 focus:outline-emerald-600 disabled:bg-slate-50"
        />
      </div>

      {/* Payment Remarks */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
          Payment Remarks / Notes
        </label>
        <textarea
          rows={2}
          disabled={disabled}
          value={value.remarks}
          onChange={(e) => update('remarks', e.target.value)}
          placeholder="Optional payment notes or payee details..."
          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-emerald-600 disabled:bg-slate-50"
        />
      </div>
    </div>
  );
}
