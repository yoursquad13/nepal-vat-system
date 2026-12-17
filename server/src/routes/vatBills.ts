import { Router, Request, Response, NextFunction } from 'express';
import pg from 'pg';
import { pool, withTransaction } from '../config/db.js';
import { ApiError } from '../utils/errors.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { logActivity } from '../utils/audit.js';
import { uploadVatBill } from '../utils/upload.js';
import { adToBs, bsToAd } from '../utils/nepaliDate.js';
import { calculateDiscountedPurchase } from '../utils/money.js';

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

function resolveBillDates(rawAd?: unknown, rawBs?: unknown): { dateAd: string | null; dateBs: string | null } {
  let dateAd = typeof rawAd === 'string' && rawAd.trim() ? rawAd.trim() : null;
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

  return { dateAd, dateBs };
}

async function hydrateConsolidatedBills(
  queryable: pg.Pool | pg.PoolClient,
  rows: any[]
) {
  if (rows.length === 0) return [];

  const ids = rows.map((r) => Number(r.id));
  const linksRes = await queryable.query(
    `SELECT
       vb.id AS vat_bill_id,
       vb.consolidated_vat_bill_id,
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
     FROM vat_bills vb
     JOIN purchases p ON vb.purchase_id = p.id
     WHERE vb.consolidated_vat_bill_id = ANY($1)
       AND vb.is_current = TRUE
       AND p.is_deleted = FALSE
     ORDER BY p.purchase_date_ad ASC, p.id ASC`,
    [ids]
  );

  const byGroup: Record<number, any[]> = {};
  for (const row of linksRes.rows) {
    const gid = Number(row.consolidated_vat_bill_id);
    byGroup[gid] = byGroup[gid] || [];
    byGroup[gid].push({
      id: Number(row.id),
      vat_bill_id: Number(row.vat_bill_id),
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

  return rows.map((row) => {
    const id = Number(row.id);
    const linked = byGroup[id] || [];
    const linkedTotal = Number(
      linked.reduce((acc, p) => acc + Number(p.total_amount || 0), 0).toFixed(2)
    );
    const totalAmount = Number(row.total_amount || 0);
    return {
      id,
      vendor_id: Number(row.vendor_id),
      vendor_name: row.vendor_name,
      vendor_pan: row.vendor_pan,
      vendor_vat: row.vendor_vat,
      vendor_phone: row.vendor_phone,
      vat_bill_number: row.vat_bill_number,
      bill_date_ad: formatDateString(row.bill_date_ad),
      bill_date_bs: row.bill_date_bs,
      taxable_amount: Number(row.taxable_amount || 0),
      vat_amount: Number(row.vat_amount || 0),
      total_amount: totalAmount,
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
      variance_amount: Number((totalAmount - linkedTotal).toFixed(2)),
      sample_vat_bill_id: linked.length > 0 ? linked[0].vat_bill_id : null,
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
       u.full_name AS uploaded_by_name,
       r.full_name AS reviewed_by_name
     FROM consolidated_vat_bills c
     JOIN vendors v ON c.vendor_id = v.id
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

async function linkPurchaseToConsolidatedBill(params: {
  client: pg.PoolClient;
  consolidated: any;
  purchase: any;
  convertNonVatToVat: boolean;
  userId: number;
  userFullName: string;
}) {
  const { client, consolidated, purchase, convertNonVatToVat, userId, userFullName } = params;
  const purchaseId = Number(purchase.id);
  const billStatus = consolidated.status as 'RECEIVED' | 'VERIFIED' | 'REJECTED';
  const purchaseVatStatus =
    billStatus === 'VERIFIED'
      ? 'VAT BILL VERIFIED'
      : billStatus === 'REJECTED'
      ? 'VAT BILL REJECTED'
      : 'VAT BILL RECEIVED';

  // Archive any prior current VAT bills on this purchase (keeps rejected estimate slips in history)
  await client.query(
    'UPDATE vat_bills SET is_current = FALSE WHERE purchase_id = $1 AND is_current = TRUE',
    [purchaseId]
  );

  // Insert linked current vat_bills row referencing the shared physical file & consolidated group
  await client.query(
    `INSERT INTO vat_bills (
       purchase_id, consolidated_vat_bill_id, file_name, original_name, mime_type, file_size, storage_path,
       bill_date_ad, bill_date_bs, vat_bill_number, status, review_notes,
       uploaded_by, uploaded_at, reviewed_by, reviewed_at, is_current
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), $14, $15, TRUE)`,
    [
      purchaseId,
      Number(consolidated.id),
      consolidated.file_name,
      consolidated.original_name,
      consolidated.mime_type,
      Number(consolidated.file_size),
      consolidated.storage_path,
      consolidated.bill_date_ad,
      consolidated.bill_date_bs,
      consolidated.vat_bill_number,
      billStatus,
      consolidated.review_notes || null,
      userId,
      billStatus === 'RECEIVED' ? null : userId,
      billStatus === 'RECEIVED' ? null : new Date(),
    ]
  );

  // Optionally convert unlocked NON_VAT estimated purchases to VAT_13 INCLUSIVE keeping exact total_amount
  if (convertNonVatToVat && purchase.tax_type === 'NON_VAT') {
    await convertNonVatPurchaseToVat13Inclusive(client, purchase);
  }

  // Update purchase VAT status & bill dates
  await client.query(
    `UPDATE purchases
     SET vat_bill_status = $1,
         vat_bill_uploaded_at = NOW(),
         vat_bill_date_ad = COALESCE($2, vat_bill_date_ad),
         vat_bill_date_bs = COALESCE($3, vat_bill_date_bs),
         vat_verified_by = CASE WHEN $1 = 'VAT BILL VERIFIED' THEN $4 ELSE vat_verified_by END,
         vat_verified_at = CASE WHEN $1 = 'VAT BILL VERIFIED' THEN NOW() ELSE vat_verified_at END,
         updated_at = NOW()
     WHERE id = $5`,
    [
      purchaseVatStatus,
      consolidated.bill_date_ad,
      consolidated.bill_date_bs,
      userId,
      purchaseId,
    ]
  );

  await logActivity(client, {
    entityType: 'PURCHASE',
    entityId: purchaseId,
    action: 'PURCHASE_VAT_STATUS_UPDATED',
    summary: `Purchase ${purchase.purchase_code} linked to Consolidated VAT Bill #${consolidated.id}${
      consolidated.vat_bill_number ? ` (Bill No: ${consolidated.vat_bill_number})` : ''
    } -> ${purchaseVatStatus}`,
    newValues: {
      consolidated_vat_bill_id: Number(consolidated.id),
      vat_bill_status: purchaseVatStatus,
    },
    performedBy: userId,
    performedByName: userFullName,
  });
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
        conditions.push(`EXISTS (
          SELECT 1 FROM vat_bills vb
          JOIN purchases p ON vb.purchase_id = p.id
          WHERE vb.consolidated_vat_bill_id = c.id
            AND vb.is_current = TRUE
            AND p.is_deleted = FALSE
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
          v.pan_number ILIKE $${idx}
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
           u.full_name AS uploaded_by_name,
           r.full_name AS reviewed_by_name
         FROM consolidated_vat_bills c
         JOIN vendors v ON c.vendor_id = v.id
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
        throw ApiError.badRequest('Select at least one purchase to link to this consolidated VAT bill.');
      }

      const vatBillNumber = (body.vat_bill_number ?? body.vatBillNumber ?? body.bill_number)?.trim() || null;
      const { dateAd, dateBs } = resolveBillDates(
        body.bill_date_ad ?? body.billDateAd,
        body.bill_date_bs ?? body.billDateBs
      );
      const taxableAmount = Number(body.taxable_amount ?? body.taxableAmount) || 0;
      const vatAmount = Number(body.vat_amount ?? body.vatAmount) || 0;
      const totalAmount = Number(body.total_amount ?? body.totalAmount) || Number((taxableAmount + vatAmount).toFixed(2));
      const notes = (body.notes ?? '').trim() || null;

      if (taxableAmount < 0 || vatAmount < 0 || totalAmount < 0) {
        throw ApiError.badRequest('VAT bill amounts cannot be negative.');
      }

      const convertNonVatRaw = body.convert_non_vat_to_vat ?? body.convertNonVatToVat;
      const convertNonVatToVat =
        convertNonVatRaw === undefined
          ? true
          : convertNonVatRaw === true || convertNonVatRaw === 'true' || convertNonVatRaw === '1';

      const autoVerifyRaw = body.auto_verify ?? body.autoVerify;
      const shouldVerify =
        req.user!.role === 'ADMIN' &&
        (autoVerifyRaw === true || autoVerifyRaw === 'true' || autoVerifyRaw === '1');
      const initialStatus = shouldVerify ? 'VERIFIED' : 'RECEIVED';

      const created = await withTransaction(async (client) => {
        const vendorRes = await client.query(
          'SELECT id, company_name FROM vendors WHERE id = $1',
          [vendorId]
        );
        if (vendorRes.rows.length === 0) {
          throw ApiError.badRequest('Selected vendor not found.');
        }

        const purRes = await client.query(
          `SELECT * FROM purchases
           WHERE id = ANY($1) AND is_deleted = FALSE
           ORDER BY id ASC
           FOR UPDATE`,
          [purchaseIds]
        );

        if (purRes.rows.length !== purchaseIds.length) {
          throw ApiError.badRequest('One or more selected purchases were not found or were deleted.');
        }

        const wrongVendor = purRes.rows.find((p) => Number(p.vendor_id) !== vendorId);
        if (wrongVendor) {
          throw ApiError.badRequest(
            `Purchase ${wrongVendor.purchase_code} belongs to a different vendor. All linked purchases must belong to the same vendor.`
          );
        }

        const insertConsRes = await client.query(
          `INSERT INTO consolidated_vat_bills (
             vendor_id, vat_bill_number, bill_date_ad, bill_date_bs,
             taxable_amount, vat_amount, total_amount,
             file_name, original_name, mime_type, file_size, storage_path,
             status, notes, uploaded_by, uploaded_at, reviewed_by, reviewed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW(), $16, $17)
           RETURNING *`,
          [
            vendorId,
            vatBillNumber,
            dateAd,
            dateBs,
            Number(taxableAmount.toFixed(2)),
            Number(vatAmount.toFixed(2)),
            Number(totalAmount.toFixed(2)),
            req.file!.filename,
            req.file!.originalname,
            req.file!.mimetype,
            req.file!.size,
            req.file!.path,
            initialStatus,
            notes,
            req.user!.id,
            shouldVerify ? req.user!.id : null,
            shouldVerify ? new Date() : null,
          ]
        );
        const consolidated = insertConsRes.rows[0];

        for (const purchase of purRes.rows) {
          await linkPurchaseToConsolidatedBill({
            client,
            consolidated,
            purchase,
            convertNonVatToVat,
            userId: req.user!.id,
            userFullName: req.user!.fullName,
          });
        }

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: Number(consolidated.id),
          action: 'CONSOLIDATED_VAT_BILL_CREATED',
          summary: `Consolidated VAT Bill #${consolidated.id}${
            vatBillNumber ? ` (${vatBillNumber})` : ''
          } linked to ${purRes.rows.length} purchase(s) for ${vendorRes.rows[0].company_name}`,
          newValues: {
            vendor_id: vendorId,
            vat_bill_number: vatBillNumber,
            total_amount: totalAmount,
            purchase_ids: purchaseIds,
            status: initialStatus,
          },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return fetchHydratedConsolidatedBillById(client, Number(consolidated.id));
      });

      res.status(201).json({
        message: 'Consolidated VAT bill linked successfully',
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
        throw ApiError.badRequest('At least one purchase must remain linked to this consolidated VAT bill.');
      }

      const convertNonVatRaw = body.convert_non_vat_to_vat ?? body.convertNonVatToVat;
      const convertNonVatToVat =
        convertNonVatRaw === undefined
          ? true
          : convertNonVatRaw === true || convertNonVatRaw === 'true' || convertNonVatRaw === '1';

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

        const existingLinksRes = await client.query(
          `SELECT vb.purchase_id, p.purchase_code, p.tax_type
           FROM vat_bills vb
           JOIN purchases p ON vb.purchase_id = p.id
           WHERE vb.consolidated_vat_bill_id = $1 AND vb.is_current = TRUE`,
          [consolidatedId]
        );
        const existingSet = new Set<number>(existingLinksRes.rows.map((r) => Number(r.purchase_id)));
        const nextSet = new Set<number>(nextPurchaseIds);

        const toAdd = nextPurchaseIds.filter((pid) => !existingSet.has(pid));
        const toRemove = existingLinksRes.rows.filter((r) => !nextSet.has(Number(r.purchase_id)));

        if (toAdd.length > 0) {
          const addPurRes = await client.query(
            `SELECT * FROM purchases
             WHERE id = ANY($1) AND is_deleted = FALSE
             ORDER BY id ASC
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

          for (const purchase of addPurRes.rows) {
            await linkPurchaseToConsolidatedBill({
              client,
              consolidated,
              purchase,
              convertNonVatToVat,
              userId: req.user!.id,
              userFullName: req.user!.fullName,
            });
          }
        }

        for (const rem of toRemove) {
          const remPurId = Number(rem.purchase_id);
          await client.query(
            `UPDATE vat_bills
             SET is_current = FALSE
             WHERE purchase_id = $1 AND consolidated_vat_bill_id = $2 AND is_current = TRUE`,
            [remPurId, consolidatedId]
          );
          const restoredStatus = rem.tax_type === 'NON_VAT' ? 'NOT APPLICABLE' : 'VAT BILL PENDING';
          await client.query(
            `UPDATE purchases
             SET vat_bill_status = $1, updated_at = NOW()
             WHERE id = $2`,
            [restoredStatus, remPurId]
          );
          await logActivity(client, {
            entityType: 'PURCHASE',
            entityId: remPurId,
            action: 'PURCHASE_VAT_STATUS_UPDATED',
            summary: `Purchase ${rem.purchase_code} unlinked from Consolidated VAT Bill #${consolidatedId}`,
            performedBy: req.user!.id,
            performedByName: req.user!.fullName,
          });
        }

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: consolidatedId,
          action: 'CONSOLIDATED_VAT_BILL_LINKS_UPDATED',
          summary: `Updated linked purchases for Consolidated VAT Bill #${consolidatedId} (now ${nextPurchaseIds.length} purchase(s))`,
          newValues: { purchase_ids: nextPurchaseIds },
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

      const updated = await withTransaction(async (client) => {
        const consRes = await client.query(
          'SELECT * FROM consolidated_vat_bills WHERE id = $1 FOR UPDATE',
          [consolidatedId]
        );
        if (consRes.rows.length === 0) {
          throw ApiError.notFound('Consolidated VAT bill not found.');
        }

        await client.query(
          `UPDATE consolidated_vat_bills
           SET status = 'VERIFIED',
               reviewed_by = $1,
               reviewed_at = NOW(),
               review_notes = COALESCE($2, review_notes)
           WHERE id = $3`,
          [req.user!.id, reviewNotes, consolidatedId]
        );

        const billsRes = await client.query(
          `UPDATE vat_bills
           SET status = 'VERIFIED',
               reviewed_by = $1,
               reviewed_at = NOW(),
               review_notes = COALESCE($2, review_notes)
           WHERE consolidated_vat_bill_id = $3 AND is_current = TRUE
           RETURNING purchase_id`,
          [req.user!.id, reviewNotes, consolidatedId]
        );

        const purchaseIds = billsRes.rows.map((r) => Number(r.purchase_id));
        if (purchaseIds.length > 0) {
          await client.query(
            `UPDATE purchases
             SET vat_bill_status = 'VAT BILL VERIFIED',
                 vat_verified_by = $1,
                 vat_verified_at = NOW(),
                 updated_at = NOW()
             WHERE id = ANY($2)`,
            [req.user!.id, purchaseIds]
          );
        }

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: consolidatedId,
          action: 'CONSOLIDATED_VAT_BILL_VERIFIED',
          summary: `Consolidated VAT Bill #${consolidatedId} verified for ${purchaseIds.length} purchase(s)`,
          newValues: { status: 'VERIFIED', purchase_ids: purchaseIds, reviewNotes },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return fetchHydratedConsolidatedBillById(client, consolidatedId);
      });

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

      const updated = await withTransaction(async (client) => {
        const consRes = await client.query(
          'SELECT * FROM consolidated_vat_bills WHERE id = $1 FOR UPDATE',
          [consolidatedId]
        );
        if (consRes.rows.length === 0) {
          throw ApiError.notFound('Consolidated VAT bill not found.');
        }

        await client.query(
          `UPDATE consolidated_vat_bills
           SET status = 'REJECTED',
               reviewed_by = $1,
               reviewed_at = NOW(),
               review_notes = COALESCE($2, review_notes)
           WHERE id = $3`,
          [req.user!.id, reviewNotes, consolidatedId]
        );

        const billsRes = await client.query(
          `UPDATE vat_bills
           SET status = 'REJECTED',
               reviewed_by = $1,
               reviewed_at = NOW(),
               review_notes = COALESCE($2, review_notes)
           WHERE consolidated_vat_bill_id = $3 AND is_current = TRUE
           RETURNING purchase_id`,
          [req.user!.id, reviewNotes, consolidatedId]
        );

        const purchaseIds = billsRes.rows.map((r) => Number(r.purchase_id));
        if (purchaseIds.length > 0) {
          await client.query(
            `UPDATE purchases
             SET vat_bill_status = 'VAT BILL REJECTED',
                 updated_at = NOW()
             WHERE id = ANY($1)`,
            [purchaseIds]
          );
        }

        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: consolidatedId,
          action: 'CONSOLIDATED_VAT_BILL_REJECTED',
          summary: `Consolidated VAT Bill #${consolidatedId} rejected for ${purchaseIds.length} purchase(s)`,
          newValues: { status: 'REJECTED', purchase_ids: purchaseIds, reviewNotes },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        return fetchHydratedConsolidatedBillById(client, consolidatedId);
      });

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

        // Update vat_bills (propagate to consolidated siblings if part of a consolidated VAT bill)
        let updatedBill;
        let updatedPur = null;
        if (consolidatedId && currentBill.is_current) {
          await client.query(
            `UPDATE consolidated_vat_bills
             SET status = 'VERIFIED',
                 reviewed_by = $1,
                 reviewed_at = NOW(),
                 review_notes = COALESCE($2, review_notes)
             WHERE id = $3`,
            [req.user!.id, reviewNotes, consolidatedId]
          );

          const siblingBillsRes = await client.query(
            `UPDATE vat_bills
             SET status = 'VERIFIED',
                 reviewed_by = $1,
                 reviewed_at = NOW(),
                 review_notes = COALESCE($2, review_notes)
             WHERE consolidated_vat_bill_id = $3 AND is_current = TRUE
             RETURNING *`,
            [req.user!.id, reviewNotes, consolidatedId]
          );
          updatedBill =
            siblingBillsRes.rows.find((b) => Number(b.id) === billId) || siblingBillsRes.rows[0];

          const siblingPurchaseIds = siblingBillsRes.rows.map((b) => Number(b.purchase_id));
          if (siblingPurchaseIds.length > 0) {
            const pursRes = await client.query(
              `UPDATE purchases
               SET vat_bill_status = 'VAT BILL VERIFIED',
                   vat_verified_by = $1,
                   vat_verified_at = NOW(),
                   updated_at = NOW()
               WHERE id = ANY($2)
               RETURNING *`,
              [req.user!.id, siblingPurchaseIds]
            );
            updatedPur =
              pursRes.rows.find((p) => Number(p.id) === Number(currentBill.purchase_id)) ||
              pursRes.rows[0];
          }
        } else {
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
          updatedBill = updatedBillRes.rows[0];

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
        }

        // Activity logs
        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: billId,
          action: 'VAT_BILL_VERIFIED',
          summary: `VAT bill #${billId} verified by admin ${req.user!.fullName}`,
          oldValues: { status: currentBill.status },
          newValues: { status: 'VERIFIED', reviewNotes, consolidated_vat_bill_id: consolidatedId },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        if (updatedPur) {
          await logActivity(client, {
            entityType: 'PURCHASE',
            entityId: currentBill.purchase_id,
            action: 'PURCHASE_VAT_STATUS_UPDATED',
            summary: `Purchase ${updatedPur.purchase_code} VAT status updated to VAT BILL VERIFIED`,
            performedBy: req.user!.id,
            performedByName: req.user!.fullName,
          });
        }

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

        let updatedBill;
        let updatedPur = null;
        if (consolidatedId && currentBill.is_current) {
          await client.query(
            `UPDATE consolidated_vat_bills
             SET status = 'REJECTED',
                 reviewed_by = $1,
                 reviewed_at = NOW(),
                 review_notes = COALESCE($2, review_notes)
             WHERE id = $3`,
            [req.user!.id, reviewNotes, consolidatedId]
          );

          const siblingBillsRes = await client.query(
            `UPDATE vat_bills
             SET status = 'REJECTED',
                 reviewed_by = $1,
                 reviewed_at = NOW(),
                 review_notes = COALESCE($2, review_notes)
             WHERE consolidated_vat_bill_id = $3 AND is_current = TRUE
             RETURNING *`,
            [req.user!.id, reviewNotes, consolidatedId]
          );
          updatedBill =
            siblingBillsRes.rows.find((b) => Number(b.id) === billId) || siblingBillsRes.rows[0];

          const siblingPurchaseIds = siblingBillsRes.rows.map((b) => Number(b.purchase_id));
          if (siblingPurchaseIds.length > 0) {
            const pursRes = await client.query(
              `UPDATE purchases
               SET vat_bill_status = 'VAT BILL REJECTED',
                   updated_at = NOW()
               WHERE id = ANY($1)
               RETURNING *`,
              [siblingPurchaseIds]
            );
            updatedPur =
              pursRes.rows.find((p) => Number(p.id) === Number(currentBill.purchase_id)) ||
              pursRes.rows[0];
          }
        } else {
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
          updatedBill = updatedBillRes.rows[0];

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
        }

        // Activity logs
        await logActivity(client, {
          entityType: 'VAT_BILL',
          entityId: billId,
          action: 'VAT_BILL_REJECTED',
          summary: `VAT bill #${billId} rejected by admin ${req.user!.fullName}`,
          oldValues: { status: currentBill.status },
          newValues: { status: 'REJECTED', reviewNotes, consolidated_vat_bill_id: consolidatedId },
          performedBy: req.user!.id,
          performedByName: req.user!.fullName,
        });

        if (updatedPur) {
          await logActivity(client, {
            entityType: 'PURCHASE',
            entityId: currentBill.purchase_id,
            action: 'PURCHASE_VAT_STATUS_UPDATED',
            summary: `Purchase ${updatedPur.purchase_code} VAT status updated to VAT BILL REJECTED`,
            performedBy: req.user!.id,
            performedByName: req.user!.fullName,
          });
        }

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
