-- Consolidated VAT Bills: allows 1 physical official VAT bill to link dynamically to N purchases (2, 3, 4, 5, 6+)

CREATE TABLE IF NOT EXISTS consolidated_vat_bills (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vendor_id BIGINT NOT NULL REFERENCES vendors(id),
  vat_bill_number TEXT,
  bill_date_ad DATE,
  bill_date_bs TEXT,
  taxable_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  vat_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  file_name TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  storage_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED', 'VERIFIED', 'REJECTED')),
  notes TEXT,
  review_notes TEXT,
  uploaded_by BIGINT REFERENCES users(id),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by BIGINT REFERENCES users(id),
  reviewed_at TIMESTAMPTZ
);

ALTER TABLE vat_bills
  ADD COLUMN IF NOT EXISTS consolidated_vat_bill_id BIGINT REFERENCES consolidated_vat_bills(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_consolidated_vat_bills_vendor_id ON consolidated_vat_bills(vendor_id);
CREATE INDEX IF NOT EXISTS idx_consolidated_vat_bills_status ON consolidated_vat_bills(status);
CREATE INDEX IF NOT EXISTS idx_vat_bills_consolidated_id ON vat_bills(consolidated_vat_bill_id);
