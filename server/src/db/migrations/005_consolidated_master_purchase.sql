-- Consolidate multiple estimated purchases into ONE Master Official VAT Purchase statement

ALTER TABLE purchases
  ADD COLUMN IF NOT EXISTS consolidated_into_purchase_id BIGINT REFERENCES purchases(id) ON DELETE SET NULL;

ALTER TABLE consolidated_vat_bills
  ADD COLUMN IF NOT EXISTS master_purchase_id BIGINT REFERENCES purchases(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS estimated_total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS difference_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_purchases_consolidated_into
  ON purchases(consolidated_into_purchase_id);

CREATE INDEX IF NOT EXISTS idx_consolidated_vat_bills_master_purchase_id
  ON consolidated_vat_bills(master_purchase_id);

-- Allow folded child estimated bills to retire without blocking active vendor bill numbers
DROP INDEX IF EXISTS idx_purchases_vendor_bill_unique;
CREATE UNIQUE INDEX idx_purchases_vendor_bill_unique
  ON purchases(vendor_id, LOWER(bill_number))
  WHERE bill_number IS NOT NULL
    AND bill_number <> ''
    AND is_deleted = FALSE
    AND consolidated_into_purchase_id IS NULL;
