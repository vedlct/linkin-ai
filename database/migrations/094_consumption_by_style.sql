-- =============================================================================
--  Linkin AI ERP  ·  Migration 094  ·  Consumption by style, PI with its details
-- -----------------------------------------------------------------------------
--  The merchandiser asks Design for consumption as soon as a style is fixed —
--  before the PO, with it or after it. So a consumption sheet can now belong
--  to a style alone (po_id NULL, style_id set). A PO with no sheet of its own
--  uses its style's current sheet.
--
--  The PI the merchandiser sends to the yarn controller now carries the
--  expected delivery date and the PI file itself.
--
--  Depends  : 005, 016, 092
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

ALTER TABLE design_consumption_requests
    MODIFY COLUMN po_id BIGINT UNSIGNED NULL COMMENT 'NULL when the sheet is for a style, not one order',
    ADD COLUMN style_id   BIGINT UNSIGNED  NULL COMMENT 'The style the sheet is for' AFTER po_id,
    ADD COLUMN company_id TINYINT UNSIGNED NULL COMMENT 'Set on style sheets; an order sheet reaches its company through the order' AFTER style_id,
    ADD KEY idx_dcr_style_current (style_id, is_current),
    ADD CONSTRAINT fk_dcr_style FOREIGN KEY (style_id) REFERENCES styles (style_id) ON DELETE CASCADE ON UPDATE CASCADE;

-- Order sheets already on the record get their style, so a style's history
-- reads in one place.
UPDATE design_consumption_requests r
JOIN purchase_orders po ON po.po_id = r.po_id
   SET r.style_id = po.style_id, r.company_id = po.company_id
 WHERE r.style_id IS NULL;

ALTER TABLE yarn_pis
    ADD COLUMN expected_date DATE         NULL COMMENT 'When the vendor is expected to deliver' AFTER pi_date,
    ADD COLUMN file_path     VARCHAR(255) NULL COMMENT 'The PI document, on the private disk' AFTER remarks,
    ADD COLUMN file_name     VARCHAR(255) NULL COMMENT 'The name it was uploaded with' AFTER file_path;

SELECT COUNT(*) AS sheets, SUM(style_id IS NOT NULL) AS with_style FROM design_consumption_requests;
