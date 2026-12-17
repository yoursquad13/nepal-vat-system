import pg from 'pg';
import { ApiError } from './errors.js';

/**
 * Generates a sequential PUR-YYYY-XXXX purchase code using a transaction advisory lock.
 */
export async function generateNextPurchaseCode(
  client: pg.PoolClient,
  purchaseDateBs: string
): Promise<string> {
  const bsYear = purchaseDateBs.split('-')[0];
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`purchase_code_${bsYear}`]);

  const prefix = `PUR-${bsYear}-%`;
  const seqRes = await client.query(
    `SELECT purchase_code
     FROM purchases
     WHERE purchase_code LIKE $1
     ORDER BY id DESC
     LIMIT 1
     FOR UPDATE`,
    [prefix]
  );

  let nextSeq = 1;
  if (seqRes.rows.length > 0) {
    const lastCode = seqRes.rows[0].purchase_code;
    const match = lastCode.match(/PUR-\d{4}-(\d+)/);
    if (match && match[1]) {
      nextSeq = parseInt(match[1], 10) + 1;
    }
  }
  return `PUR-${bsYear}-${String(nextSeq).padStart(4, '0')}`;
}

/**
 * Allows small printed seller-rounding overrides (±Rs. 5.00 max) on VAT & Total
 * while rejecting arbitrary formula tampering.
 */
export function applyPrintedRoundingOverride(params: {
  taxType: 'VAT_13' | 'NON_VAT';
  baseAmount: number;
  calcVatAmount: number;
  calcTotalAmount: number;
  exactVatRaw: unknown;
  exactTotalRaw: unknown;
}): { vatAmount: number; totalAmount: number } {
  const hasExactVat =
    params.exactVatRaw !== undefined &&
    params.exactVatRaw !== null &&
    String(params.exactVatRaw).trim() !== '';
  const hasExactTotal =
    params.exactTotalRaw !== undefined &&
    params.exactTotalRaw !== null &&
    String(params.exactTotalRaw).trim() !== '';

  if (!hasExactVat && !hasExactTotal) {
    return { vatAmount: params.calcVatAmount, totalAmount: params.calcTotalAmount };
  }

  const nextVat = hasExactVat ? Number(params.exactVatRaw) : params.calcVatAmount;
  const nextTotal = hasExactTotal ? Number(params.exactTotalRaw) : params.calcTotalAmount;

  if (Number.isNaN(nextVat) || Number.isNaN(nextTotal) || nextVat < 0 || nextTotal < 0) {
    throw ApiError.badRequest('Exact printed VAT and total amounts must be non-negative numbers.');
  }
  if (params.taxType === 'NON_VAT' && nextVat > 0) {
    throw ApiError.badRequest('Non-VAT purchases cannot have a non-zero VAT override.');
  }
  if (
    Math.abs(nextVat - params.calcVatAmount) > 5 ||
    Math.abs(nextTotal - params.calcTotalAmount) > 5 ||
    Math.abs(nextTotal - (params.baseAmount + nextVat)) > 5
  ) {
    throw ApiError.badRequest(
      'Exact printed VAT/total override differs too much from calculated tax formula (max ±Rs. 5.00 rounding allowance).'
    );
  }

  return {
    vatAmount: Number(nextVat.toFixed(2)),
    totalAmount: Number(nextTotal.toFixed(2)),
  };
}
