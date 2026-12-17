import { Router, Request, Response, NextFunction } from 'express';
import pg from 'pg';
import { pool, withTransaction } from '../config/db.js';
import { ApiError } from '../utils/errors.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { logActivity } from '../utils/audit.js';
import { uploadVatBill } from '../utils/upload.js';
import { adToBs, bsToAd, getFiscalYearFromBs, getNowNpt } from '../utils/nepaliDate.js';
import { calculateDiscountedPurchase, fromPaisa, toPaisa } from '../utils/money.js';
import { applyPrintedRoundingOverride, generateNextPurchaseCode } from '../utils/purchaseHelpers.js';

export const vatBillsRouter = Router();

// All VAT Bill endpoints require authentication
vatBillsRouter.use(requireAuth);

function formatDateString(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val.split('T')[0];
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val);
}

function formatVatBill(row: any) {
  return {
    ...row,
    id: Number(row.id),
    purchase_id: Number(row.purchase_id),
    consolidated_vat_bill_id: row.consolidated_vat_bill_id ? Number(row.consolidated_vat_bill_id) : null,
    file_size: Number(row.file_size),
    bill_date_ad: formatDateString(row.bill_date_ad),
    uploaded_by: row.uploaded_by ? Number(row.uploaded_by) : null,
    reviewed_by: row.reviewed_by ? Number(row.reviewed_by) : null,
  };
}

function parsePurchaseIds(raw: unknown): number[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) arr = parsed;
      } catch {
        throw ApiError.badRequest('Invalid JSON format for purchase_ids');
      }
    } else {
      arr = trimmed.split(',').map((s) => s.trim());
    }
  } else {
    return [];
  }

  const unique = new Set<number>();
  for (const item of arr) {
    const n = Number(item);
    if (!Number.isInteger(n) || n <= 0) {
      throw ApiError.badRequest(`Invalid purchase ID in purchase_ids: ${String(item)}`);
    }
    unique.add(n);
  }
  return Array.from(unique);
}

function parseRawItems(raw: unknown): any[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      throw ApiError.badRequest('Invalid JSON format for items array');
    }
  }
  return [];
}

function resolveBillDates(rawAd?: unknown, rawBs?: unknown): { dateAd: string; dateBs: string } {
  let dateAd = typeof rawAd === 'string' && rawAd.trim() ? rawAd.trim().split('T')[0] : null;
  let dateBs = typeof rawBs === 'string' && rawBs.trim() ? rawBs.trim() : null;

  if (dateBs && !dateAd) {
    try {
      dateAd = bsToAd(dateBs);
    } catch {
      dateAd = null;
    }
  } else if (dateAd && !dateBs) {
    try {
      dateBs = adToBs(dateAd);
    } catch {
      dateBs = null;
    }
  }

  if (!dateAd || !dateBs) {
    const nowNpt = getNowNpt();
    return { dateAd: nowNpt.dateAd, dateBs: nowNpt.dateBs };
  }

  return { dateAd, dateBs };
}

export async function fetchChildPurchasesForConsolidated(
  queryable: pg.Pool | pg.PoolClient,
  consolidatedIds: number[],
  masterPurchaseMap: Map<number, number | null>
) {
  if (consolidatedIds.length === 0) return {};

  const masterIds = Array.from(masterPurchaseMap.values()).filter(
    (v): v is number => v !== null && v > 0
  );

  // Match children folded into master purchase OR legacy vb.consolidated_vat_bill_id
  const linksRes = await queryable.query(
    `SELECT
       COALESCE(
         (SELECT c2.id FROM consolidated_vat_bills c2 WHERE c2.master_purchase_id = p.consolidated_into_purchase_id LIMIT 1),
         (SELECT vb2.consolidated_vat_bill_id FROM vat_bills vb2 WHERE vb2.purchase_id = p.id AND vb2.consolidated_vat_bill_id = ANY($1) ORDER BY vb2.id DESC LIMIT 1)
       ) AS group_id,
       (SELECT vb.id FROM vat_bills vb WHERE vb.purchase_id = p.id ORDER BY vb.is_current DESC, vb.id DESC LIMIT 1) AS slip_vat_bill_id,
       (SELECT vb.original_name FROM vat_bills vb WHERE vb.purchase_id = p.id ORDER BY vb.is_current DESC, vb.id DESC LIMIT 1) AS slip_original_name,
       p.id,
       p.purchase_code,
       p.bill_number,
       p.product_summary,
       p.purchase_date_ad,
       p.purchase_date_bs,
       p.tax_type,
       p.vat_calc_mode,
       p.discount_amount,
       p.purchase_amount,
       p.vat_amount,
       p.total_amount,
       p.review_status,
       p.vat_bill_status,
       p.payment_status
     FROM purchases p
     WHERE p.is_deleted = FALSE
       AND (
         (array_length($2::bigint[], 1) > 0 AND p.consolidated_into_purchase_id = ANY($2::bigint[]))
         OR EXISTS (
           SELECT 1 FROM vat_bills vb3
           WHERE vb3.purchase_id = p.id
             AND vb3.consolidated_vat_bill_id = ANY($1)
             AND vb3.is_current = TRUE
             AND (p.id <> COALESCE((SELECT c3.master_purchase_id FROM consolidated_vat_bills c3 WHERE c3.id = vb3.consolidated_vat_bill_id), -1))
         )
       )
     ORDER BY p.purchase_date_ad ASC, p.id ASC`,
    [consolidatedIds, masterIds.length > 0 ? masterIds : []]
  );

  const byGroup: Record<number, any[]> = {};
  for (const row of linksRes.rows) {
    const gid = row.group_id ? Number(row.group_id) : null;
    if (!gid) continue;
    byGroup[gid] = byGroup[gid] || [];
    byGroup[gid].push({
      id: Number(row.id),
      vat_bill_id: row.slip_vat_bill_id ? Number(row.slip_vat_bill_id) : null,
      slip_vat_bill_id: row.slip_vat_bill_id ? Number(row.slip_vat_bill_id) : null,
      slip_original_name: row.slip_original_name || null,
      purchase_code: row.purchase_code,
      bill_number: row.bill_number,
      product_summary: row.product_summary,
      purchase_date_ad: formatDateString(row.purchase_date_ad),
      purchase_date_bs: row.purchase_date_bs,
      tax_type: row.tax_type,
      vat_calc_mode: row.vat_calc_mode,
      discount_amount: Number(row.discount_amount || 0),
      purchase_amount: Number(row.purchase_amount),
      vat_amount: Number(row.vat_amount),
      total_amount: Number(row.total_amount),
      review_status: row.review_status,
      vat_bill_status: row.vat_bill_status,
      payment_status: row.payment_status,
    });
  }
  return byGroup;
}

async function hydrateConsolidatedBills(
  queryable: pg.Pool | pg.PoolClient,
  rows: any[]
) {
  if (rows.length === 0) return [];

  const ids = rows.map((r) => Number(r.id));
  const masterMap = new Map<number, number | null>();
  for (const r of rows) {
    masterMap.set(Number(r.id), r.master_purchase_id ? Number(r.master_purchase_id) : null);
  }

  const byGroup = await fetchChildPurchasesForConsolidated(queryable, ids, masterMap);

  // Sample VAT bill ID on master purchase (or fallback to linked bills) for direct Preview button
  const masterIds = Array.from(masterMap.values()).filter((v): v is number => v !== null && v > 0);
  const masterBillMap = new Map<number, number>();
  if (masterIds.length > 0) {
    const mbRes = await queryable.query(
      `SELECT purchase_id, id
       FROM vat_bills
       WHERE purchase_id = ANY($1) AND is_current = TRUE
       ORDER BY id DESC`,
      [masterIds]
    );
    for (const r of mbRes.rows) {
      const pid = Number(r.purchase_id);
      if (!masterBillMap.has(pid)) masterBillMap.set(pid, Number(r.id));
    }
  }

  return rows.map((row) => {
    const id = Number(row.id);
    const linked = byGroup[id] || [];
    const linkedTotal = Number(
      linked.reduce((acc, p) => acc + Number(p.total_amount || 0), 0).toFixed(2)
    );
    const estimatedTotal = Number(row.estimated_total_amount || linkedTotal);
    const totalAmount = Number(row.total_amount || 0);
    const diffAmount = Number((totalAmount - estimatedTotal).toFixed(2));
    const masterId = row.master_purchase_id ? Number(row.master_purchase_id) : null;

    return {
      id,
      vendor_id: Number(row.vendor_id),
      vendor_name: row.vendor_name,
      vendor_pan: row.vendor_pan,
      vendor_vat: row.vendor_vat,
      vendor_phone: row.vendor_phone,
      master_purchase_id: masterId,
      master_purchase_code: row.master_purchase_code || null,
      vat_bill_number: row.vat_bill_number,
      bill_date_ad: formatDateString(row.bill_date_ad),
      bill_date_bs: row.bill_date_bs,
      taxable_amount: Number(row.taxable_amount || 0),
      vat_amount: Number(row.vat_amount || 0),
      total_amount: totalAmount,
      estimated_total_amount: estimatedTotal,
      difference_amount: diffAmount,
      file_name: row.file_name,
      original_name: row.original_name,
      mime_type: row.mime_type,
      file_size: Number(row.file_size),
      status: row.status,
      notes: row.notes,
      review_notes: row.review_notes,
      uploaded_by: row.uploaded_by ? Number(row.uploaded_by) : null,
      uploaded_by_name: row.uploaded_by_name || null,
      uploaded_at: row.uploaded_at,
      reviewed_by: row.reviewed_by ? Number(row.reviewed_by) : null,
      reviewed_by_name: row.reviewed_by_name || null,
      reviewed_at: row.reviewed_at,
      linked_purchases: linked,
      linked_count: linked.length,
      linked_total_amount: linkedTotal,
      variance_amount: diffAmount,
      sample_vat_bill_id:
        (masterId && masterBillMap.get(masterId)) ||
        (linked.length > 0 ? linked[0].vat_bill_id : null),
    };
  });
}

async function fetchHydratedConsolidatedBillById(
  queryable: pg.Pool | pg.PoolClient,
  id: number
) {
  const res = await queryable.query(
    `SELECT
       c.*,
       v.company_name AS vendor_name,
       v.pan_number AS vendor_pan,
       v.vat_number AS vendor_vat,
       v.contact_number AS vendor_phone,
       mp.purchase_code AS master_purchase_code,
       u.full_name AS uploaded_by_name,
       r.full_name AS reviewed_by_name
     FROM consolidated_vat_bills c
     JOIN vendors v ON c.vendor_id = v.id
     LEFT JOIN purchases mp ON c.master_purchase_id = mp.id
     LEFT JOIN users u ON c.uploaded_by = u.id
     LEFT JOIN users r ON c.reviewed_by = r.id
     WHERE c.id = $1`,
    [id]
  );
  if (res.rows.length === 0) return null;
  const hydrated = await hydrateConsolidatedBills(queryable, res.rows);
  return hydrated[0];
}

export async function convertNonVatPurchaseToVat13Inclusive(
  client: pg.PoolClient,
  purchase: any
): Promise<void> {
  if (!purchase || purchase.tax_type !== 'NON_VAT') return;
  const purchaseId = Number(purchase.id);
  const stockRes = await client.query(
    'SELECT COUNT(*)::int AS cnt FROM purchase_items WHERE purchase_id = $1 AND stock_received = TRUE',
    [purchaseId]
  );
  const isFinanciallyLocked =
    purchase.review_status === 'APPROVED' ||
    Number(purchase.paid_amount || 0) > 0 ||
    Number(stockRes.rows[0]?.cnt || 0) > 0;

  if (isFinanciallyLocked) return;

  const itemsRes = await client.query(
    'SELECT id, quantity, unit_price FROM purchase_items WHERE purchase_id = $1 ORDER BY id ASC',
    [purchaseId]
  );
  const savedDiscount = Number(purchase.discount_amount || 0);
  if (itemsRes.rows.length > 0) {
    const lineAmounts = itemsRes.rows.map(
      (r) => (Number(r.quantity) || 1) * (Number(r.unit_price) || 0)
    );
    const grossItems = lineAmounts.reduce((a, b) => a + b, 0);
    const discCalc = calculateDiscountedPurchase({
      lineAmounts,
      enteredAmount:
        Math.abs(grossItems - (Number(purchase.total_amount) + savedDiscount)) > 0.01
          ? Number(purchase.total_amount) + savedDiscount
          : undefined,
      discountAmount: savedDiscount,
      taxType: 'VAT_13',
      mode: 'INCLUSIVE',
    });

    for (let idx = 0; idx < itemsRes.rows.length; idx++) {
      const lineCalc = discCalc.items[idx];
      await client.query(
        `UPDATE purchase_items
         SET line_subtotal = $1, line_vat_amount = $2, line_total = $3, updated_at = NOW()
         WHERE id = $4`,
        [
          Number(lineCalc.baseAmount),
          Number(lineCalc.vatAmount),
          Number(lineCalc.totalAmount),
          itemsRes.rows[idx].id,
        ]
      );
    }

    await client.query(
      `UPDATE purchases
       SET tax_type = 'VAT_13',
           vat_calc_mode = 'INCLUSIVE',
           entered_amount = $1,
           purchase_amount = $2,
           vat_amount = $3,
           total_amount = $4,
           updated_at = NOW()
       WHERE id = $5`,
      [
        Number(discCalc.enteredAmount),
        Number(discCalc.purchaseAmount),
        Number(discCalc.vatAmount),
        Number(discCalc.totalAmount),
        purchaseId,
      ]
    );
  } else {
    const grossEntered = Number(purchase.total_amount) + savedDiscount;
    const discCalc = calculateDiscountedPurchase({
      enteredAmount: grossEntered,
      discountAmount: savedDiscount,
      taxType: 'VAT_13',
      mode: 'INCLUSIVE',
    });
    await client.query(
      `UPDATE purchases
       SET tax_type = 'VAT_13',
           vat_calc_mode = 'INCLUSIVE',
           entered_amount = $1,
           purchase_amount = $2,
           vat_amount = $3,
           total_amount = $4,
           updated_at = NOW()
       WHERE id = $5`,
      [
        Number(discCalc.enteredAmount),
        Number(discCalc.purchaseAmount),
        Number(discCalc.vatAmount),
        Number(discCalc.totalAmount),
        purchaseId,
      ]
    );
  }
}

// ==================== GET /api/vat-bills/consolidated ====================
vatBillsRouter.get(
  '/consolidated',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const vendorId = req.query.vendorId || req.query.vendor_id;
      const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const includeEmpty = req.query.includeEmpty === 'true';

      const conditions: string[] = ['1=1'];
      if (!includeEmpty) {
        conditions.push(`(
          (c.master_purchase_id IS NOT NULL AND mp.is_deleted = FALSE)
          OR (
            c.master_purchase_id IS NULL
            AND EXISTS (
              SELECT 1 FROM vat_bills vb
              JOIN purchases p ON vb.purchase_id = p.id
              WHERE vb.consolidated_vat_bill_id = c.id
                AND vb.is_current = TRUE
                AND p.is_deleted = FALSE
            )
          )
        )`);
      }
      const values: any[] = [];
      let idx = 1;

      if (vendorId) {
        conditions.push(`c.vendor_id = $${idx}`);
        values.push(Number(vendorId));
        idx++;
      }
      if (status && ['RECEIVED', 'VERIFIED', 'REJECTED'].includes(status)) {
        conditions.push(`c.status = $${idx}`);
        values.push(status);
        idx++;
      }
      if (q) {
        conditions.push(`(
          c.vat_bill_number ILIKE $${idx} OR
          c.notes ILIKE $${idx} OR
          v.company_name ILIKE $${idx} OR
          v.pan_number ILIKE $${idx} OR
          COALESCE(mp.purchase_code, '') ILIKE $${idx}
        )`);
        values.push(`%${q}%`);
        idx++;
      }

      const rowsRes = await pool.query(
        `SELECT
           c.*,
           v.company_name AS vendor_name,
           v.pan_number AS vendor_pan,
           v.vat_number AS vendor_vat,
           v.contact_number AS vendor_phone,
           mp.purchase_code AS master_purchase_code,
           u.full_name AS uploaded_by_name,
           r.full_name AS reviewed_by_name
         FROM consolidated_vat_bills c
         JOIN vendors v ON c.vendor_id = v.id
         LEFT JOIN purchases mp ON c.master_purchase_id = mp.id
         LEFT JOIN users u ON c.uploaded_by = u.id
         LEFT JOIN users r ON c.reviewed_by = r.id
         WHERE ${conditions.join(' AND ')}
         ORDER BY c.uploaded_at DESC, c.id DESC`,
        values
      );

      const bills = await hydrateConsolidatedBills(pool, rowsRes.rows);
      res.json({
        consolidated_vat_bills: bills,
        total: bills.length,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ==================== POST /api/vat-bills/consolidated ====================
vatBillsRouter.post(
  '/consolidated',
  uploadVatBill.single('file'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.file) {
        throw ApiError.badRequest('Physical VAT bill file (JPG, PNG, WEBP, or PDF) is required.');
      }

      const body = req.body || {};
      const vendorId = Number(body.vendor_id ?? body.vendorId);
      if (Number.isNaN(vendorId) || vendorId <= 0) {
        throw ApiError.badRequest('Valid vendor_id is required.');
      }

      const purchaseIds = parsePurchaseIds(body.purchase_ids ?? body.purchaseIds);
      if (purchaseIds.length === 0) {
        throw ApiError.badRequest('Select at least one estimated/pending purchase to consolidate.');
      }

      const vatBillNumber = (body.vat_bill_number ?? body.vatBillNumber ?? body.bill_number)?.trim() || null;
      const { dateAd, dateBs } = resolveBillDates(
        body.bill_date_ad ?? body.billDateAd,
        body.bill_date_bs ?? body.billDateBs
      );
      const fiscalYear = getFiscalYearFromBs(dateBs);

      const taxType = (body.tax_type ?? body.taxType) === 'NON_VAT' ? 'NON_VAT' : 'VAT_13';
      const vatCalcMode =
        (body.vat_calc_mode ?? body.vatCalcMode) === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE';

      const taxableInput = body.taxable_amount ?? body.taxableAmount;
      const vatInput = body.vat_amount ?? body.vatAmount;
      const totalInput = body.total_amount ?? body.totalAmount;
      const discountRaw = Number(body.discount_amount ?? body.discountAmount ?? 0) || 0;
      const rawItems = parseRawItems(body.items);

      const parsedTaxable =
        taxableInput !== undefined && taxableInput !== null && String(taxableInput).trim() !== ''
          ? Number(taxableInput)
          : null;
      const parsedVat =
        vatInput !== undefined && vatInput !== null && String(vatInput).trim() !== ''
          ? Number(vatInput)
          : null;
      const parsedTotal =
        totalInput !== undefined && totalInput !== null && String(totalInput).trim() !== ''
          ? Number(totalInput)
          : null;

      if (
        (parsedTaxable !== null && (Number.isNaN(parsedTaxable) || parsedTaxable < 0)) ||
        (parsedVat !== null && (Number.isNaN(parsedVat) || parsedVat < 0)) ||
        (parsedTotal !== null && (Number.isNaN(parsedTotal) || parsedTotal < 0)) ||
        discountRaw < 0
      ) {
        throw ApiError.badRequest('VAT bill amounts and discount cannot be negative.');
      }

      const notes = (body.notes ?? '').trim() || null;
      const autoVerifyRaw = body.auto_verify ?? body.autoVerify;
      const shouldVerify =
        req.user!.role === 'ADMIN' &&
        (autoVerifyRaw === true || autoVerifyRaw === 'true' || autoVerifyRaw === '1');
      const billStatus = shouldVerify ? 'VERIFIED' : 'RECEIVED';
      const purchaseVatStatus = shouldVerify ? 'VAT BILL VERIFIED' : 'VAT BILL RECEIVED';

      const created = await withTransaction(async (client) => {
        const vendorRes = await client.query(
          'SELECT id, company_name FROM vendors WHERE id = $1 AND is_active = TRUE',
          [vendorId]
        );
        if (vendorRes.rows.length === 0) {
          throw ApiError.badRequest('Selected vendor not found or is inactive.');
        }

        const purRes = await client.query(
          `SELECT * FROM purchases
           WHERE id = ANY($1) AND is_deleted = FALSE
           ORDER BY purchase_date_ad ASC, id ASC
           FOR UPDATE`,
          [purchaseIds]
        );

        if (purRes.rows.length !== purchaseIds.length) {
          throw ApiError.badRequest('One or more selected purchases were not found or were deleted.');
        }

        const wrongVendor = purRes.rows.find((p) => Number(p.vendor_id) !== vendorId);
        if (wrongVendor) {
          throw ApiError.badRequest(
            `Purchase ${wrongVendor.purchase_code} belongs to a different vendor. All consolidated purchases must belong to the same vendor.`
          );
        }

        const alreadyConsolidated = purRes.rows.find((p) => p.consolidated_into_purchase_id !== null);
        if (alreadyConsolidated) {
          throw ApiError.conflict(
            `Purchase ${alreadyConsolidated.purchase_code} is already consolidated into another VAT purchase.`
          );
        }

        // Guard against consolidating purchases that already have active payments or stock receipts
        const activePayRes = await client.query(
          `SELECT DISTINCT purchase_id FROM payments WHERE purchase_id = ANY($1) AND is_voided = FALSE`,
          [purchaseIds]
        );
        if (activePayRes.rows.length > 0) {
          const paidPur = purRes.rows.find(
            (p) => Number(p.id) === Number(activePayRes.rows[0].purchase_id)
          );
          throw ApiError.conflict(
            `Cannot consolidate ${paidPur?.purchase_code || 'purchase'} because it already has recorded payments. Void its payments first.`
          );
        }

        const stockRes = await client.query(
          `SELECT DISTINCT purchase_id FROM purchase_items WHERE purchase_id = ANY($1) AND stock_received = TRUE`,
          [purchaseIds]
        );
        if (stockRes.rows.length > 0) {
          const stockedPur = purRes.rows.find(
            (p) => Number(p.id) === Number(stockRes.rows[0].purchase_id)
          );
          throw ApiError.conflict(
            `Cannot consolidate ${stockedPur?.purchase_code || 'purchase'} because stock has already been received for it.`
          );
        }

        if (vatBillNumber) {
          const dupRes = await client.query(
            `SELECT id, purchase_code FROM purchases
             WHERE vendor_id = $1
               AND LOWER(bill_number) = LOWER($2)
               AND is_deleted = FALSE
               AND consolidated_into_purchase_id IS NULL
               AND NOT (id = ANY($3))`,
            [vendorId, vatBillNumber, purchaseIds]
          );
          if (dupRes.rows.length > 0) {
            throw ApiError.conflict(
              `A bill with number ${vatBillNumber} already exists on active purchase ${dupRes.rows[0].purchase_code} for this vendor.`
            );
          }
        }

        const estimatedTotalPaisa = purRes.rows.reduce(
          (acc, r) => acc + toPaisa(r.total_amount),
          0
        );
        const estimatedTotalAmount = Number(fromPaisa(estimatedTotalPaisa));

        // Normalize master purchase line items & totals from official VAT bill
        const normalizedRawItems = rawItems
          .filter((it: any) => it && String(it.product_name ?? it.productName ?? it.name ?? '').trim())
          .map((it: any) => {
            const qty = Number(it.quantity) || 1;
            const unitPrice = Number(it.unit_price ?? it.unitPrice) || 0;
            return {
              product_id: it.product_id ? Number(it.product_id) : null,
              product_name: String(it.product_name ?? it.productName ?? it.name).trim(),
              category: it.category?.trim() || null,
              sku: it.sku?.trim() || null,
              description: it.description?.trim() || null,
              quantity: qty,
              unit_of_measurement:
                (it.unit_of_measurement ?? it.unitOfMeasurement ?? it.unit)?.trim() || 'pcs',
              unit_price: unitPrice,
              grossLineAmount: qty * unitPrice,
            };
          });

        let masterEnteredAmount: number;
        let masterDiscountAmount: number;
        let masterPurchaseAmount: number;
        let masterVatAmount: number;
        let masterTotalAmount: number;
        let computedMasterItems: Array<{
          product_id: number | null;
          product_name: string;
          category: string | null;
          sku: string | null;
          description: string | null;
          quantity: number;
          unit_of_measurement: string;
          unit_price: number;
          line_subtotal: number;
          line_vat_amount: number;
          line_total: number;
        }> = [];

        const grossEnteredFromBill =
          vatCalcMode === 'INCLUSIVE'
            ? parsedTotal !== null
              ? parsedTotal + discountRaw
              : null
            : parsedTaxable !== null
            ? parsedTaxable + discountRaw
            : parsedTotal !== null
            ? parsedTotal + discountRaw
            : null;

        const effectiveEntered =
          grossEnteredFromBill !== null && grossEnteredFromBill > 0
            ? grossEnteredFromBill
            : normalizedRawItems.length === 0
            ? estimatedTotalAmount
            : undefined;

        const financialCalc = calculateDiscountedPurchase({
          lineAmounts:
            normalizedRawItems.length > 0
              ? normalizedRawItems.map((it) => it.grossLineAmount)
              : undefined,
          enteredAmount: effectiveEntered,
          discountAmount: discountRaw,
          taxType,
          mode: vatCalcMode,
        });

        masterDiscountAmount = Number(financialCalc.discountAmount);
        masterEnteredAmount = Number(financialCalc.enteredAmount);
        masterPurchaseAmount = Number(financialCalc.purchaseAmount);
        const overridden = applyPrintedRoundingOverride({
          taxType,
          baseAmount: masterPurchaseAmount,
          calcVatAmount: Number(financialCalc.vatAmount),
          calcTotalAmount: Number(financialCalc.totalAmount),
          exactVatRaw: parsedVat,
          exactTotalRaw: parsedTotal,
        });
        masterVatAmount = overridden.vatAmount;
        masterTotalAmount = overridden.totalAmount;

        computedMasterItems = normalizedRawItems.map((it, idx) => ({
          product_id: it.product_id,
          product_name: it.product_name,
          category: it.category,
          sku: it.sku,
          description: it.description,
          quantity: it.quantity,
          unit_of_measurement: it.unit_of_measurement,
          unit_price: it.unit_price,
          line_subtotal: Number(financialCalc.items[idx].baseAmount),
          line_vat_amount: Number(financialCalc.items[idx].vatAmount),
          line_total: Number(financialCalc.items[idx].totalAmount),
        }));

        const differenceAmount = Number((masterTotalAmount - estimatedTotalAmount).toFixed(2));

        // 1. Create the single Master Consolidated VAT Purchase statement
        const purchaseCode = await generateNextPurchaseCode(client, dateBs);
        const nowNpt = getNowNpt();
        const productSummary =
          (body.product_summary ?? body.productSummary)?.trim() ||
          `Consolidated VAT Bill${vatBillNumber ? ` #${vatBillNumber}` : ''} (${purRes.rows.length} bills)`;
        const descriptionText =
          (body.description ?? '').trim() ||
          `Consolidated from: ${purRes.rows.map((p) => p.purchase_code).join(', ')}`;

        const masterPurRes = await client.query(
          `INSERT INTO purchases (
             purchase_code, vendor_id, bill_number, product_summary, description,
             entry_at, entry_date_ad, entry_time_npt, entry_date_bs,
             purchase_date_ad, purchase_date_bs, fiscal_year,
             vat_bill_date_ad, vat_bill_date_bs,
             tax_type, vat_calc_mode, entered_amount, discount_amount,
             purchase_amount, vat_amount, total_amount, paid_amount,
             review_status, vat_bill_status, payment_status,
             submitted_by, vat_bill_uploaded_at, vat_verified_by, vat_verified_at, remarks
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12,
             $13, $14,
             $15, $16, $17, $18,
             $19, $20, $21, 0,
             'PENDING_REVIEW', $22, 'PAYMENT PENDING',
             $23, NOW(), $24, $25, $26
           ) RETURNING *`,
          [
            purchaseCode,
            vendorId,
            vatBillNumber,
            productSummary,
            descriptionText,
            nowNpt.isoUtc,
            nowNpt.dateAd,
            nowNpt.timeNpt,
            nowNpt.dateBs,
            dateAd,
            dateBs,
            fiscalYear,
            dateAd,
            dateBs,
            taxType,
            vatCalcMode,
            masterEnteredAmount,
            masterDiscountAmount,
            masterPurchaseAmount,
            masterVatAmount,
            masterTotalAmount,
            purchaseVatStatus,
            req.user!.id,
            shouldVerify ? req.user!.id : null,
            shouldVerify ? new Date() : null,
            notes,
          ]
        );
        const masterPurchase = masterPurRes.rows[0];
        const masterPurchaseId = Number(masterPurchase.id);

        for (const item of computedMasterItems) {
          await client.query(
            `INSERT INTO purchase_items (
               purchase_id, product_id, product_name, category, sku, description,
               quantity, unit_of_measurement, unit_price, line_subtotal, line_vat_amount, line_total, stock_received
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE)`,
            [
              masterPurchaseId,
              item.product_id,
              item.product_name,
              item.category,
              item.sku,
              item.description,
              item.quantity,
              item.unit_of_measurement,
              item.unit_price,
              item.line_subtotal,
              item.line_vat_amount,
              item.line_total,
            ]
          );
        }

        // 2. Insert consolidated_vat_bills header
        const insertConsRes = await client.query(
          `INSERT INTO consolidated_vat_bills (
             vendor_id, master_purchase_id, vat_bill_number, bill_date_ad, bill_date_bs,
             taxable_amount, vat_amount, total_amount, estimated_total_amount, difference_amount,
             file_name, original_name, mime_type, file_size, storage_path,
             status, notes, uploaded_by, uploaded_at, reviewed_by, reviewed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW(), $19, $20)
           RETURNING *`,
          [
            vendorId,
            masterPurchaseId,
            vatBillNumber,
            dateAd,
            dateBs,
            masterPurchaseAmount,
            masterVatAmount,
            masterTotalAmount,
            estimatedTotalAmount,
            differenceAmount,
            req.file!.filename,
            req.file!.originalname,
            req.file!.mimetype,
            req.file!.size,
            req.file!.path,
            billStatus,
            notes,
            req.user!.id,
            shouldVerify ? req.user!.id : null,
            shouldVerify ? new Date() : null,
          ]
        );
        const consolidated = insertConsRes.rows[0];
        const consolidatedId = Number(consolidated.id);

        // 3. Attach the physical official VAT bill file to the Master Purchase
        await client.query(
          `INSERT INTO vat_bills (
             purchase_id, consolidated_vat_bill_id, file_name, original_name, mime_type, file_size, storage_path,
             bill_date_ad, bill_date_bs, vat_bill_number, status,
             uploaded_by, uploaded_at, reviewed_by, reviewed_at, is_current
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), $13, $14, TRUE)`,
          [
            masterPurchaseId,
            consolidatedId,
            req.file!.filename,
            req.file!.originalname,
            req.file!.mimetype,
            req.file!.size,
            req.file!.path,
            dateAd,
            dateBs,
            vatBillNumber,
            billStatus,
            req.user!.id,
            shouldVerify ? req.user!.id : null,
            shouldVerify ? new Date() : null,
          ]
        );

        // 4. Fold all selected child estimated bills into the Master Purchase (preserving their original slips for audit preview)
        await client.query(
          `UPDATE purchases
           SET consolidated_into_purchase_id = $1,
               vat_bill_status = $2,
               vat_verified_by = CASE WHEN $2 = 'VAT BILL VERIFIED' THEN $3 ELSE vat_verified_by END,
               vat_verified_at = CASE WHEN $2 = 'VAT BILL VERIFIED' THEN NOW() ELSE vat_verified_at END,
               updated_at = NOW()
           WHERE id = ANY($4)`,
          [masterPurchaseId, purchaseVatStatus, req.user!.id, purchaseIds]
        );

        for (const childPur of purRes.rows) {
          await logActivity(client, {
            entityType: 'PURCHASE',
            entityId: Number(childPur.id),
            action: 'PURCHASE_CONSOLIDATED',
            summary: `Estimated bill ${childPur.purchase_code} (${childPur.total_amount}) consolidated into official VAT Purchase ${purchaseCode}${
              vatBillNumber ? ` (Bill #${vatBillNumber})` : ''
            }`,
            newValues: {
              consolidated_into_purchase_id: masterPurchaseId,
              consolidated_vat_bill_id: consolidatedId,
            },
            performedBy: req.user!.id,
            performedByName: req.user!.fullName,
          });
        }

        await logActivity(client, {
          entityType: 'PURCHASE',
          entityId: masterPurchaseId,
          action: 'CONSOLIDATED_MASTER_CREATED',
          summary: `Created Consolidated VAT Purchase ${purchaseCode} (${masterTotalAmount}) folding ${purRes.rows.length} estimated bill(s) totaling ${estimatedTotalAmount} (diff: ${
            differenceAmount >= 0 ? '+' : ''
          }${differenceAmount})`,
          newValues: {
            consolidated_vat_bill_id: consolidatedId,
            child_purchase_ids: purchaseIds,
            estimated_total_amount: estimatedTotalAmount,
            total_amount: masterTotalAmount,
            difference_amount: differenceAmount,
          },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: consolidatedId,
          action: 'CONSOLIDATED_VAT_BILL_CREATED',
          summary: `Consolidated VAT Bill #${consolidatedId}${
            vatBillNumber ? ` (${vatBillNumber})` : ''
          } created master purchase ${purchaseCode} covering ${purRes.rows.length} bill(s) for ${vendorRes.rows[0].company_name}`,
          newValues: {
            vendor_id: vendorId,
            master_purchase_id: masterPurchaseId,
            vat_bill_number: vatBillNumber,
            estimated_total_amount: estimatedTotalAmount,
            total_amount: masterTotalAmount,
            difference_amount: differenceAmount,
            purchase_ids: purchaseIds,
            status: billStatus,
          },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return fetchHydratedConsolidatedBillById(client, consolidatedId);
      });

      res.status(201).json({
        message: 'Consolidated VAT purchase statement created successfully',
        consolidated_vat_bill: created,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ==================== PATCH /api/vat-bills/consolidated/:id/links ====================
vatBillsRouter.patch(
  '/consolidated/:id/links',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const consolidatedId = Number(req.params.id);
      if (Number.isNaN(consolidatedId) || consolidatedId <= 0) {
        throw ApiError.badRequest('Invalid consolidated VAT bill ID.');
      }

      const body = req.body || {};
      const nextPurchaseIds = parsePurchaseIds(body.purchase_ids ?? body.purchaseIds);
      if (nextPurchaseIds.length === 0) {
        throw ApiError.badRequest('At least one estimated purchase must remain linked.');
      }

      const updated = await withTransaction(async (client) => {
        const consRes = await client.query(
          'SELECT * FROM consolidated_vat_bills WHERE id = $1 FOR UPDATE',
          [consolidatedId]
        );
        if (consRes.rows.length === 0) {
          throw ApiError.notFound('Consolidated VAT bill not found.');
        }
        const consolidated = consRes.rows[0];
        const vendorId = Number(consolidated.vendor_id);
        const masterPurchaseId = consolidated.master_purchase_id
          ? Number(consolidated.master_purchase_id)
          : null;

        if (!masterPurchaseId) {
          throw ApiError.badRequest('Consolidated VAT bill does not have an associated master purchase.');
        }

        const filteredNextIds = nextPurchaseIds.filter((pid) => pid !== masterPurchaseId);
        if (filteredNextIds.length === 0) {
          throw ApiError.badRequest('Select at least one child estimated purchase to consolidate.');
        }

        const existingChildrenRes = await client.query(
          `SELECT id, purchase_code, tax_type
           FROM purchases
           WHERE consolidated_into_purchase_id = $1 AND is_deleted = FALSE
           FOR UPDATE`,
          [masterPurchaseId]
        );
        const existingSet = new Set<number>(existingChildrenRes.rows.map((r) => Number(r.id)));
        const nextSet = new Set<number>(filteredNextIds);

        const toAdd = filteredNextIds.filter((pid) => !existingSet.has(pid));
        const toRemove = existingChildrenRes.rows.filter((r) => !nextSet.has(Number(r.id)));

        const childStatus =
          consolidated.status === 'VERIFIED'
            ? 'VAT BILL VERIFIED'
            : consolidated.status === 'REJECTED'
            ? 'VAT BILL REJECTED'
            : 'VAT BILL RECEIVED';

        if (toAdd.length > 0) {
          const addPurRes = await client.query(
            `SELECT * FROM purchases
             WHERE id = ANY($1) AND is_deleted = FALSE
             FOR UPDATE`,
            [toAdd]
          );
          if (addPurRes.rows.length !== toAdd.length) {
            throw ApiError.badRequest('One or more purchases to link were not found.');
          }
          const wrongVendor = addPurRes.rows.find((p) => Number(p.vendor_id) !== vendorId);
          if (wrongVendor) {
            throw ApiError.badRequest(
              `Purchase ${wrongVendor.purchase_code} belongs to a different vendor.`
            );
          }
          const alreadyFolded = addPurRes.rows.find(
            (p) =>
              p.consolidated_into_purchase_id !== null &&
              Number(p.consolidated_into_purchase_id) !== masterPurchaseId
          );
          if (alreadyFolded) {
            throw ApiError.conflict(
              `Purchase ${alreadyFolded.purchase_code} is already consolidated elsewhere.`
            );
          }

          await client.query(
            `UPDATE purchases
             SET consolidated_into_purchase_id = $1,
                 vat_bill_status = $2,
                 updated_at = NOW()
             WHERE id = ANY($3)`,
            [masterPurchaseId, childStatus, toAdd]
          );
        }

        for (const rem of toRemove) {
          const remPurId = Number(rem.id);
          const restoredStatus = rem.tax_type === 'NON_VAT' ? 'NOT APPLICABLE' : 'VAT BILL PENDING';
          await client.query(
            `UPDATE purchases
             SET consolidated_into_purchase_id = NULL,
                 vat_bill_status = $1,
                 updated_at = NOW()
             WHERE id = $2`,
            [restoredStatus, remPurId]
          );
          await logActivity(client, {
            entityType: 'PURCHASE',
            entityId: remPurId,
            action: 'PURCHASE_UNCONSOLIDATED',
            summary: `Purchase ${rem.purchase_code} unlinked from Consolidated VAT Bill #${consolidatedId}`,
            performedBy: req.user!.id,
            performedByName: req.user!.fullName,
          });
        }

        // Recalculate estimated_total_amount and difference_amount
        const newSumRes = await client.query(
          `SELECT COALESCE(SUM(total_amount), 0)::numeric AS est_sum
           FROM purchases
           WHERE consolidated_into_purchase_id = $1 AND is_deleted = FALSE`,
          [masterPurchaseId]
        );
        const estSum = Number(Number(newSumRes.rows[0].est_sum || 0).toFixed(2));
        const vatTotal = Number(consolidated.total_amount || 0);
        const diff = Number((vatTotal - estSum).toFixed(2));

        await client.query(
          `UPDATE consolidated_vat_bills
           SET estimated_total_amount = $1,
               difference_amount = $2
           WHERE id = $3`,
          [estSum, diff, consolidatedId]
        );

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: consolidatedId,
          action: 'CONSOLIDATED_VAT_BILL_LINKS_UPDATED',
          summary: `Updated linked purchases for Consolidated VAT Bill #${consolidatedId} (now ${filteredNextIds.length} bill(s), diff: ${
            diff >= 0 ? '+' : ''
          }${diff})`,
          newValues: { purchase_ids: filteredNextIds, estimated_total_amount: estSum, difference_amount: diff },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return fetchHydratedConsolidatedBillById(client, consolidatedId);
      });

      res.json({
        message: 'Linked purchases updated successfully',
        consolidated_vat_bill: updated,
      });
    } catch (err) {
      next(err);
    }
  }
);

async function updateConsolidatedReviewStatus(params: {
  client: pg.PoolClient;
  consolidatedId: number;
  nextBillStatus: 'VERIFIED' | 'REJECTED';
  reviewNotes: string | null;
  userId: number;
  userFullName: string;
}) {
  const { client, consolidatedId, nextBillStatus, reviewNotes, userId, userFullName } = params;
  const consRes = await client.query(
    'SELECT * FROM consolidated_vat_bills WHERE id = $1 FOR UPDATE',
    [consolidatedId]
  );
  if (consRes.rows.length === 0) {
    throw ApiError.notFound('Consolidated VAT bill not found.');
  }
  const consolidated = consRes.rows[0];
  const nextPurchaseStatus = nextBillStatus === 'VERIFIED' ? 'VAT BILL VERIFIED' : 'VAT BILL REJECTED';

  await client.query(
    `UPDATE consolidated_vat_bills
     SET status = $1,
         reviewed_by = $2,
         reviewed_at = NOW(),
         review_notes = COALESCE($3, review_notes)
     WHERE id = $4`,
    [nextBillStatus, userId, reviewNotes, consolidatedId]
  );

  const billsRes = await client.query(
    `UPDATE vat_bills
     SET status = $1,
         reviewed_by = $2,
         reviewed_at = NOW(),
         review_notes = COALESCE($3, review_notes)
     WHERE consolidated_vat_bill_id = $4 AND is_current = TRUE
     RETURNING purchase_id`,
    [nextBillStatus, userId, reviewNotes, consolidatedId]
  );

  const purchaseIdsToUpdate = new Set<number>(billsRes.rows.map((r) => Number(r.purchase_id)));
  if (consolidated.master_purchase_id) {
    const masterId = Number(consolidated.master_purchase_id);
    purchaseIdsToUpdate.add(masterId);
    const childRes = await client.query(
      'SELECT id FROM purchases WHERE consolidated_into_purchase_id = $1 AND is_deleted = FALSE',
      [masterId]
    );
    for (const r of childRes.rows) purchaseIdsToUpdate.add(Number(r.id));
  }

  const allIds = Array.from(purchaseIdsToUpdate);
  if (allIds.length > 0) {
    await client.query(
      `UPDATE purchases
       SET vat_bill_status = $1,
           vat_verified_by = CASE WHEN $1 = 'VAT BILL VERIFIED' THEN $2 ELSE vat_verified_by END,
           vat_verified_at = CASE WHEN $1 = 'VAT BILL VERIFIED' THEN NOW() ELSE vat_verified_at END,
           updated_at = NOW()
       WHERE id = ANY($3)`,
      [nextPurchaseStatus, userId, allIds]
    );
  }

  await logActivity(client, {
    entityType: 'VAT_BILL',
    entityId: consolidatedId,
    action: nextBillStatus === 'VERIFIED' ? 'CONSOLIDATED_VAT_BILL_VERIFIED' : 'CONSOLIDATED_VAT_BILL_REJECTED',
    summary: `Consolidated VAT Bill #${consolidatedId} ${nextBillStatus.toLowerCase()}`,
    newValues: { status: nextBillStatus, purchase_ids: allIds, reviewNotes },
    performedBy: userId,
    performedByName: userFullName,
  });

  return fetchHydratedConsolidatedBillById(client, consolidatedId);
}

// ==================== POST /api/vat-bills/consolidated/:id/verify (Admin) ====================
vatBillsRouter.post(
  '/consolidated/:id/verify',
  requireAdmin,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const consolidatedId = Number(req.params.id);
      if (Number.isNaN(consolidatedId) || consolidatedId <= 0) {
        throw ApiError.badRequest('Invalid consolidated VAT bill ID.');
      }
      const reviewNotes = req.body.review_notes || req.body.notes || null;
      const updated = await withTransaction((client) =>
        updateConsolidatedReviewStatus({
          client,
          consolidatedId,
          nextBillStatus: 'VERIFIED',
          reviewNotes,
          userId: req.user!.id,
          userFullName: req.user!.fullName,
        })
      );
      res.json({
        message: 'Consolidated VAT bill verified successfully',
        consolidated_vat_bill: updated,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ==================== POST /api/vat-bills/consolidated/:id/reject (Admin) ====================
vatBillsRouter.post(
  '/consolidated/:id/reject',
  requireAdmin,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const consolidatedId = Number(req.params.id);
      if (Number.isNaN(consolidatedId) || consolidatedId <= 0) {
        throw ApiError.badRequest('Invalid consolidated VAT bill ID.');
      }
      const reviewNotes = req.body.review_notes || req.body.reason || req.body.notes || null;
      const updated = await withTransaction((client) =>
        updateConsolidatedReviewStatus({
          client,
          consolidatedId,
          nextBillStatus: 'REJECTED',
          reviewNotes,
          userId: req.user!.id,
          userFullName: req.user!.fullName,
        })
      );
      res.json({
        message: 'Consolidated VAT bill rejected',
        consolidated_vat_bill: updated,
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/vat-bills/:id/verify (Admin-only)
vatBillsRouter.post(
  '/:id/verify',
  requireAdmin,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const billId = Number(req.params.id);
      if (Number.isNaN(billId) || billId <= 0) {
        throw ApiError.badRequest('Invalid VAT bill ID');
      }

      const reviewNotes = req.body.review_notes || req.body.notes || null;

      const result = await withTransaction(async (client) => {
        const billRes = await client.query(
          'SELECT * FROM vat_bills WHERE id = $1 FOR UPDATE',
          [billId]
        );
        if (billRes.rows.length === 0) {
          throw ApiError.notFound('VAT bill not found');
        }

        const currentBill = billRes.rows[0];
        const consolidatedId = currentBill.consolidated_vat_bill_id
          ? Number(currentBill.consolidated_vat_bill_id)
          : null;

        if (consolidatedId && currentBill.is_current) {
          await updateConsolidatedReviewStatus({
            client,
            consolidatedId,
            nextBillStatus: 'VERIFIED',
            reviewNotes,
            userId: req.user!.id,
            userFullName: req.user!.fullName,
          });
          const refreshedBillRes = await client.query('SELECT * FROM vat_bills WHERE id = $1', [billId]);
          const refreshedPurRes = await client.query('SELECT * FROM purchases WHERE id = $1', [
            currentBill.purchase_id,
          ]);
          return {
            updatedBill: refreshedBillRes.rows[0],
            updatedPur: refreshedPurRes.rows[0],
          };
        }

        const updatedBillRes = await client.query(
          `UPDATE vat_bills
           SET status = 'VERIFIED',
               reviewed_by = $1,
               reviewed_at = NOW(),
               review_notes = COALESCE($2, review_notes)
           WHERE id = $3
           RETURNING *`,
          [req.user!.id, reviewNotes, billId]
        );
        const updatedBill = updatedBillRes.rows[0];

        let updatedPur = null;
        if (currentBill.is_current) {
          const purRes = await client.query(
            `UPDATE purchases
             SET vat_bill_status = 'VAT BILL VERIFIED',
                 vat_verified_by = $1,
                 vat_verified_at = NOW(),
                 updated_at = NOW()
             WHERE id = $2
             RETURNING *`,
            [req.user!.id, currentBill.purchase_id]
          );
          updatedPur = purRes.rows[0];
        }

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: billId,
          action: 'VAT_BILL_VERIFIED',
          summary: `VAT bill #${billId} verified by admin ${req.user!.fullName}`,
          oldValues: { status: currentBill.status },
          newValues: { status: 'VERIFIED', reviewNotes },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return { updatedBill, updatedPur };
      });

      res.json({
        message: 'VAT bill verified successfully',
        vat_bill: formatVatBill(result.updatedBill),
        purchase: result.updatedPur ? result.updatedPur : undefined,
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/vat-bills/:id/reject (Admin-only)
vatBillsRouter.post(
  '/:id/reject',
  requireAdmin,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const billId = Number(req.params.id);
      if (Number.isNaN(billId) || billId <= 0) {
        throw ApiError.badRequest('Invalid VAT bill ID');
      }

      const reviewNotes = req.body.review_notes || req.body.reason || req.body.notes || null;

      const result = await withTransaction(async (client) => {
        const billRes = await client.query(
          'SELECT * FROM vat_bills WHERE id = $1 FOR UPDATE',
          [billId]
        );
        if (billRes.rows.length === 0) {
          throw ApiError.notFound('VAT bill not found');
        }

        const currentBill = billRes.rows[0];
        const consolidatedId = currentBill.consolidated_vat_bill_id
          ? Number(currentBill.consolidated_vat_bill_id)
          : null;

        if (consolidatedId && currentBill.is_current) {
          await updateConsolidatedReviewStatus({
            client,
            consolidatedId,
            nextBillStatus: 'REJECTED',
            reviewNotes,
            userId: req.user!.id,
            userFullName: req.user!.fullName,
          });
          const refreshedBillRes = await client.query('SELECT * FROM vat_bills WHERE id = $1', [billId]);
          const refreshedPurRes = await client.query('SELECT * FROM purchases WHERE id = $1', [
            currentBill.purchase_id,
          ]);
          return {
            updatedBill: refreshedBillRes.rows[0],
            updatedPur: refreshedPurRes.rows[0],
          };
        }

        const updatedBillRes = await client.query(
          `UPDATE vat_bills
           SET status = 'REJECTED',
               reviewed_by = $1,
               reviewed_at = NOW(),
               review_notes = COALESCE($2, review_notes)
           WHERE id = $3
           RETURNING *`,
          [req.user!.id, reviewNotes, billId]
        );
        const updatedBill = updatedBillRes.rows[0];

        let updatedPur = null;
        if (currentBill.is_current) {
          const purRes = await client.query(
            `UPDATE purchases
             SET vat_bill_status = 'VAT BILL REJECTED',
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [currentBill.purchase_id]
          );
          updatedPur = purRes.rows[0];
        }

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: billId,
          action: 'VAT_BILL_REJECTED',
          summary: `VAT bill #${billId} rejected by admin ${req.user!.fullName}`,
          oldValues: { status: currentBill.status },
          newValues: { status: 'REJECTED', reviewNotes },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return { updatedBill, updatedPur };
      });

      res.json({
        message: 'VAT bill rejected',
        vat_bill: formatVatBill(result.updatedBill),
        purchase: result.updatedPur ? result.updatedPur : undefined,
      });
    } catch (err) {
      next(err);
    }
  }
);
