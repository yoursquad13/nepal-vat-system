import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import pg from 'pg';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

process.env.NODE_ENV = 'test';
const testDbUrl =
  process.env.TEST_DATABASE_URL ||
  'postgresql://anishkhatri@localhost:5432/nepal_vat_system_test';
process.env.DATABASE_URL = testDbUrl;

import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

const testPool = new pg.Pool({ connectionString: testDbUrl });
const app = createApp();

let adminCookie: string;
let staffCookie: string;
let vendorAId: number;
let vendorBId: number;

test.before(async () => {
  await testPool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await runMigrations(testDbUrl);
  await seedDatabase({ withDemo: false, databaseUrl: testDbUrl });

  const vA = await testPool.query(
    `INSERT INTO vendors (company_name, pan_number, vat_number, address, is_active)
     VALUES ('Ramesh Barma Trading And Suppliers Pvt Ltd', '623695720', '623695720', 'Chabahil Kathmandu', TRUE)
     RETURNING id`
  );
  vendorAId = Number(vA.rows[0].id);

  const vB = await testPool.query(
    `INSERT INTO vendors (company_name, pan_number, vat_number, address, is_active)
     VALUES ('Other Vendor Pvt Ltd', '610005257', '610005257', 'Kathmandu', TRUE)
     RETURNING id`
  );
  vendorBId = Number(vB.rows[0].id);

  const adminLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: 'admin', password: 'Admin@123' });
  adminCookie = (adminLogin.headers['set-cookie'] || []).find((c: string) =>
    c.startsWith('token=')
  )!;

  const staffLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: 'staff', password: 'Staff@123' });
  staffCookie = (staffLogin.headers['set-cookie'] || []).find((c: string) =>
    c.startsWith('token=')
  )!;
});

test.after(async () => {
  await testPool.end();
});

test('Consolidated VAT bill links N estimated/rejected purchases dynamically, converts Non-VAT to 13% VAT Inclusive, and syncs verification', async () => {
  // Create 3 estimated purchases for Vendor A (mirroring 7990 + 2200 + 11900 = 22090) + 1 extra for dynamic link add
  const p1Res = await request(app)
    .post('/api/purchases')
    .set('Cookie', staffCookie)
    .send({
      vendor_id: vendorAId,
      product_summary: 'Cleaning supplies #1',
      purchase_date_ad: '2026-11-13',
      purchase_date_bs: '2083-07-27',
      fiscal_year: '2083/84',
      tax_type: 'VAT_13',
      vat_calc_mode: 'INCLUSIVE',
      entered_amount: 7990,
    });
  assert.equal(p1Res.status, 201);
  const p1Id = Number(p1Res.body.purchase.id);

  const p2Res = await request(app)
    .post('/api/purchases')
    .set('Cookie', staffCookie)
    .send({
      vendor_id: vendorAId,
      product_summary: 'Phenol & Handwash #2',
      purchase_date_ad: '2026-11-18',
      purchase_date_bs: '2083-08-02',
      fiscal_year: '2083/84',
      tax_type: 'NON_VAT',
      vat_calc_mode: 'EXCLUSIVE',
      items: JSON.stringify([
        { product_name: 'Phenol 5L', quantity: 2, unit_price: 400 },
        { product_name: 'Surface cleaner', quantity: 10, unit_price: 100 },
        { product_name: 'Handwash', quantity: 1, unit_price: 400 },
      ]),
    });
  assert.equal(p2Res.status, 201);
  const p2Id = Number(p2Res.body.purchase.id);
  assert.equal(p2Res.body.purchase.total_amount, 2200);
  assert.equal(p2Res.body.purchase.tax_type, 'NON_VAT');

  const p3Res = await request(app)
    .post('/api/purchases')
    .set('Cookie', staffCookie)
    .send({
      vendor_id: vendorAId,
      product_summary: 'Cleaning & plastic items #3',
      purchase_date_ad: '2026-11-22',
      purchase_date_bs: '2083-08-06',
      fiscal_year: '2083/84',
      tax_type: 'NON_VAT',
      vat_calc_mode: 'EXCLUSIVE',
      entered_amount: 11900,
    });
  assert.equal(p3Res.status, 201);
  const p3Id = Number(p3Res.body.purchase.id);

  const p4Res = await request(app)
    .post('/api/purchases')
    .set('Cookie', staffCookie)
    .send({
      vendor_id: vendorAId,
      product_summary: 'Extra delivery #4',
      purchase_date_ad: '2026-11-24',
      purchase_date_bs: '2083-08-08',
      fiscal_year: '2083/84',
      tax_type: 'NON_VAT',
      vat_calc_mode: 'EXCLUSIVE',
      entered_amount: 3000,
    });
  assert.equal(p4Res.status, 201);
  const p4Id = Number(p4Res.body.purchase.id);

  const otherVendorPur = await request(app)
    .post('/api/purchases')
    .set('Cookie', staffCookie)
    .send({
      vendor_id: vendorBId,
      product_summary: 'Other vendor item',
      purchase_date_ad: '2026-11-22',
      purchase_date_bs: '2083-08-06',
      fiscal_year: '2083/84',
      tax_type: 'VAT_13',
      vat_calc_mode: 'EXCLUSIVE',
      entered_amount: 1000,
    });
  assert.equal(otherVendorPur.status, 201);
  const otherId = Number(otherVendorPur.body.purchase.id);

  // Upload & reject an estimate slip on p1 so it is VAT BILL REJECTED
  const estUpload = await request(app)
    .post(`/api/purchases/${p1Id}/vat-bill`)
    .set('Cookie', staffCookie)
    .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
      filename: 'estimate1.jpg',
      contentType: 'image/jpeg',
    });
  assert.equal(estUpload.status, 200);
  const estBillId = Number(estUpload.body.vat_bill.id);

  const rejectEst = await request(app)
    .post(`/api/vat-bills/${estBillId}/reject`)
    .set('Cookie', adminCookie)
    .send({ reason: 'Estimated slip, not official VAT bill' });
  assert.equal(rejectEst.status, 200);

  // GET /api/purchases/vat-pending?status=REJECTED finds p1
  const rejectedList = await request(app)
    .get('/api/purchases/vat-pending?status=REJECTED')
    .set('Cookie', staffCookie);
  assert.equal(rejectedList.status, 200);
  assert.ok(rejectedList.body.purchases.some((p: any) => p.id === p1Id));

  // GET /api/purchases/vat-pending?status=NON_VAT finds NON_VAT estimated bills (p2, p3, p4)
  const nonVatList = await request(app)
    .get('/api/purchases/vat-pending?status=NON_VAT')
    .set('Cookie', staffCookie);
  assert.equal(nonVatList.status, 200);
  assert.ok(nonVatList.body.purchases.some((p: any) => p.id === p2Id));
  assert.ok(nonVatList.body.purchases.some((p: any) => p.id === p3Id));

  // GET /api/purchases/vat-pending?status=ALL finds rejected + pending + NON_VAT estimated bills
  const allAwaitingList = await request(app)
    .get('/api/purchases/vat-pending?status=ALL')
    .set('Cookie', staffCookie);
  assert.equal(allAwaitingList.status, 200);
  assert.ok(allAwaitingList.body.purchases.some((p: any) => p.id === p1Id));
  assert.ok(allAwaitingList.body.purchases.some((p: any) => p.id === p2Id));
  assert.ok(allAwaitingList.body.purchases.some((p: any) => p.id === otherId));

  // Reject cross-vendor linking
  const badVendorLink = await request(app)
    .post('/api/vat-bills/consolidated')
    .set('Cookie', staffCookie)
    .field('vendor_id', String(vendorAId))
    .field('purchase_ids', JSON.stringify([p1Id, otherId]))
    .field('total_amount', '8990')
    .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
      filename: 'vat-bill-005.jpg',
      contentType: 'image/jpeg',
    });
  assert.equal(badVendorLink.status, 400);

  // Link all 3 estimated purchases (p1, p2, p3) to 1 Consolidated VAT Bill
  const createCons = await request(app)
    .post('/api/vat-bills/consolidated')
    .set('Cookie', staffCookie)
    .field('vendor_id', String(vendorAId))
    .field('purchase_ids', JSON.stringify([p1Id, p2Id, p3Id]))
    .field('vat_bill_number', '005')
    .field('bill_date_bs', '2083-08-06')
    .field('taxable_amount', '19548.67')
    .field('vat_amount', '2541.33')
    .field('total_amount', '22090.00')
    .field('convert_non_vat_to_vat', 'true')
    .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
      filename: 'vat-bill-005.jpg',
      contentType: 'image/jpeg',
    });

  assert.equal(createCons.status, 201);
  const consBill = createCons.body.consolidated_vat_bill;
  assert.equal(consBill.vat_bill_number, '005');
  assert.equal(consBill.linked_count, 3);
  assert.equal(consBill.linked_total_amount, 22090);
  assert.equal(consBill.variance_amount, 0);
  assert.equal(consBill.status, 'RECEIVED');

  // Verify p2 (previously NON_VAT with 3 items summing to 2200) converted to VAT_13 INCLUSIVE keeping exact 2200 total
  const p2Detail = await request(app)
    .get(`/api/purchases/${p2Id}`)
    .set('Cookie', staffCookie);
  assert.equal(p2Detail.status, 200);
  assert.equal(p2Detail.body.purchase.tax_type, 'VAT_13');
  assert.equal(p2Detail.body.purchase.vat_calc_mode, 'INCLUSIVE');
  assert.equal(p2Detail.body.purchase.total_amount, 2200);
  assert.equal(p2Detail.body.purchase.vat_bill_status, 'VAT BILL RECEIVED');
  assert.ok(p2Detail.body.purchase.vat_amount > 250);
  assert.ok(p2Detail.body.consolidated_vat_bill);
  assert.equal(p2Detail.body.consolidated_vat_bill.linked_count, 3);

  // Dynamically add 4th purchase (p4) to the same Consolidated VAT Bill
  const expandRes = await request(app)
    .patch(`/api/vat-bills/consolidated/${consBill.id}/links`)
    .set('Cookie', staffCookie)
    .send({ purchase_ids: [p1Id, p2Id, p3Id, p4Id], convert_non_vat_to_vat: true });
  assert.equal(expandRes.status, 200);
  assert.equal(expandRes.body.consolidated_vat_bill.linked_count, 4);
  assert.equal(expandRes.body.consolidated_vat_bill.linked_total_amount, 25090);

  // Admin verifies Consolidated VAT Bill -> all 4 linked purchases become VAT BILL VERIFIED
  const verifyRes = await request(app)
    .post(`/api/vat-bills/consolidated/${consBill.id}/verify`)
    .set('Cookie', adminCookie)
    .send({ review_notes: 'Verified official Tax Invoice #005' });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.body.consolidated_vat_bill.status, 'VERIFIED');
  assert.ok(
    verifyRes.body.consolidated_vat_bill.linked_purchases.every(
      (lp: any) => lp.vat_bill_status === 'VAT BILL VERIFIED'
    )
  );

  // Unlink p4 -> p4 returns to VAT BILL PENDING while p1/p2/p3 stay verified
  const shrinkRes = await request(app)
    .patch(`/api/vat-bills/consolidated/${consBill.id}/links`)
    .set('Cookie', staffCookie)
    .send({ purchase_ids: [p1Id, p2Id, p3Id] });
  assert.equal(shrinkRes.status, 200);
  assert.equal(shrinkRes.body.consolidated_vat_bill.linked_count, 3);

  const p4After = await request(app)
    .get(`/api/purchases/${p4Id}`)
    .set('Cookie', staffCookie);
  assert.equal(p4After.status, 200);
  assert.equal(p4After.body.purchase.vat_bill_status, 'VAT BILL PENDING');

  // Upload a single VAT bill on a NON_VAT purchase with convert_non_vat_to_vat=true
  const p5Res = await request(app)
    .post('/api/purchases')
    .set('Cookie', staffCookie)
    .send({
      vendor_id: vendorAId,
      product_summary: 'Single convert Non-VAT bill',
      purchase_date_ad: '2026-11-25',
      purchase_date_bs: '2083-08-09',
      fiscal_year: '2083/84',
      tax_type: 'NON_VAT',
      vat_calc_mode: 'EXCLUSIVE',
      entered_amount: 1130,
    });
  assert.equal(p5Res.status, 201);
  const p5Id = Number(p5Res.body.purchase.id);

  const singleUpload = await request(app)
    .post(`/api/purchases/${p5Id}/vat-bill`)
    .set('Cookie', staffCookie)
    .field('convert_non_vat_to_vat', 'true')
    .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
      filename: 'single-vat.jpg',
      contentType: 'image/jpeg',
    });
  assert.equal(singleUpload.status, 200);
  assert.equal(singleUpload.body.purchase.tax_type, 'VAT_13');
  assert.equal(singleUpload.body.purchase.vat_calc_mode, 'INCLUSIVE');
  assert.equal(singleUpload.body.purchase.purchase_amount, 1000);
  assert.equal(singleUpload.body.purchase.vat_amount, 130);
  assert.equal(singleUpload.body.purchase.total_amount, 1130);
  assert.equal(singleUpload.body.purchase.vat_bill_status, 'VAT BILL RECEIVED');

  // Orphaned consolidated bills (when all linked purchases are soft-deleted) are hidden from default listing
  for (const pid of [p1Id, p2Id, p3Id]) {
    const delRes = await request(app)
      .delete(`/api/purchases/${pid}`)
      .set('Cookie', adminCookie);
    assert.equal(delRes.status, 200);
  }
  const consAfterDelete = await request(app)
    .get('/api/vat-bills/consolidated')
    .set('Cookie', staffCookie);
  assert.equal(consAfterDelete.status, 200);
  assert.equal(
    consAfterDelete.body.consolidated_vat_bills.some((c: any) => c.id === consBill.id),
    false
  );
});
