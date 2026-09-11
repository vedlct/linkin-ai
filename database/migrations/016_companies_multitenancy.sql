-- =============================================================================
--  Linkin AI ERP  ·  Migration 016  ·  Companies & Multi-Tenancy
-- -----------------------------------------------------------------------------
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS  (Rev 3 questionnaire, 29 Jul 2026)
--
--    Q1  "2 ta alada company. sob kisu alada record rakhte hobe"
--        → BWSL and DISL are separate; records are scoped per company.
--    Q2  "Nah hoy na. but tmi option rakhte paro"
--        → Nothing spans both companies today, but leave the door open.
--    Q3  "2 company te thakbe. common user hoite pare"
--        → A user may belong to both companies (handled in migration 017).
--    Q19 "Center vabe"  → Supplier master is maintained CENTRALLY.
--
--  RECONCILING Q1 AND Q19
--  Q1 asks for everything separate; Q19 asks for one central supplier list.
--  Rather than pick one and silently overrule the other, master tables carry a
--  NULLABLE company_id where:
--
--        company_id IS NULL  →  shared by every company
--        company_id = 1      →  belongs to BWSL only
--        company_id = 2      →  belongs to DISL only
--
--  Suppliers are seeded shared (NULL) per Q19. Buyers, styles and materials can
--  be either, decided per row, without another schema change. This is flagged
--  for confirmation in the architecture document.
--
--  WHERE company_id IS PLACED
--  On the aggregate roots only — the purchase order, the stock lot, the
--  shipment, the budget, the production unit, the numbering series. Child rows
--  (order lines, movements, issue lines) reach their company through the parent,
--  so there is one authority per fact and no second copy to drift.
--
--  Document numbers become unique PER COMPANY: BWSL and DISL may both hold
--  PO-2026-00001 without collision.
--
--  Depends  : 001–015
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  companies
-- -----------------------------------------------------------------------------
CREATE TABLE companies (
    company_id        TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    company_code      VARCHAR(20)       NOT NULL                      COMMENT 'BWSL, DISL',
    company_name      VARCHAR(150)      NOT NULL,
    legal_name        VARCHAR(200)          NULL,
    address           VARCHAR(255)          NULL,
    bin_no            VARCHAR(40)           NULL                      COMMENT 'Business identification number',
    base_currency     CHAR(3)           NOT NULL DEFAULT 'USD'        COMMENT 'All budget accounting is in USD',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (company_id),
    UNIQUE KEY uq_companies_code (company_code),

    CONSTRAINT fk_companies_currency
        FOREIGN KEY (base_currency) REFERENCES currencies (currency_code) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Operating companies — BWSL and DISL.';

INSERT INTO companies (company_code, company_name, legal_name) VALUES
    ('BWSL', 'BWSL', 'Best Wool Sweaters Ltd.'),
    ('DISL', 'DISL', 'Dynamic Sweater Industries Ltd.');


-- =============================================================================
--  MASTER DATA — nullable company_id (NULL = shared across both companies)
-- =============================================================================

ALTER TABLE suppliers
    ADD COLUMN company_id TINYINT UNSIGNED NULL
        COMMENT 'NULL means centrally maintained and shared by both companies' AFTER supplier_id,
    ADD KEY idx_suppliers_company (company_id),
    ADD CONSTRAINT fk_suppliers_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE buyers
    ADD COLUMN company_id TINYINT UNSIGNED NULL
        COMMENT 'NULL = shared by both companies' AFTER buyer_id,
    ADD KEY idx_buyers_company (company_id),
    ADD CONSTRAINT fk_buyers_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE styles
    ADD COLUMN company_id TINYINT UNSIGNED NULL
        COMMENT 'NULL = shared by both companies' AFTER style_id,
    ADD KEY idx_styles_company (company_id),
    ADD CONSTRAINT fk_styles_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE materials
    ADD COLUMN company_id TINYINT UNSIGNED NULL
        COMMENT 'NULL = shared by both companies' AFTER material_id,
    ADD KEY idx_materials_company (company_id),
    ADD CONSTRAINT fk_materials_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Pure vocabulary — currencies, units, colours, sizes, seasons, gauges — stays
-- global. A colour called "Navy" means the same thing in both companies, and
-- scoping it would only create two rows that must be kept identical.


-- =============================================================================
--  PRODUCTION UNITS — each factory belongs to exactly one company
-- =============================================================================

ALTER TABLE production_units
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER unit_id,
    ADD KEY idx_units_company (company_id),
    ADD CONSTRAINT fk_units_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

UPDATE production_units SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL') WHERE unit_code = 'BWSL';
UPDATE production_units SET company_id = (SELECT company_id FROM companies WHERE company_code = 'DISL') WHERE unit_code = 'DISL';

ALTER TABLE production_units
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL;


-- =============================================================================
--  AGGREGATE ROOTS — company_id required
-- =============================================================================

-- --- purchase_orders ---------------------------------------------------------
ALTER TABLE purchase_orders
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER po_id;

UPDATE purchase_orders po
   JOIN production_units u ON u.unit_id = po.production_unit_id
   SET po.company_id = u.company_id
 WHERE po.company_id IS NULL;

UPDATE purchase_orders
   SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL')
 WHERE company_id IS NULL;

ALTER TABLE purchase_orders
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_po_number,
    ADD UNIQUE KEY uq_po_company_number (company_id, po_number)
        COMMENT 'Each company runs its own PO series',
    ADD KEY idx_po_company_status (company_id, status_id),
    ADD CONSTRAINT fk_po_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- --- pre_bookings  (Q4 — "Prebook thakbe") -----------------------------------
ALTER TABLE pre_bookings
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER booking_id;

UPDATE pre_bookings SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL') WHERE company_id IS NULL;

ALTER TABLE pre_bookings
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_prebooking_no,
    ADD UNIQUE KEY uq_prebooking_company_no (company_id, booking_no),
    ADD KEY idx_prebooking_company_month (company_id, booking_month),
    ADD CONSTRAINT fk_prebooking_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- --- stock_locations ---------------------------------------------------------
ALTER TABLE stock_locations
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER location_id;

UPDATE stock_locations l
   JOIN production_units u ON u.unit_id = l.unit_id
   SET l.company_id = u.company_id
 WHERE l.company_id IS NULL;

UPDATE stock_locations SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL') WHERE company_id IS NULL;

ALTER TABLE stock_locations
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_location_code,
    ADD UNIQUE KEY uq_location_company_code (company_id, location_code),
    ADD CONSTRAINT fk_location_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- stock_items and stock_movements reach their company through stock_locations.
-- An index that starts at the location keeps those lookups cheap.
ALTER TABLE stock_items
    ADD KEY idx_stock_location_material (location_id, material_id);


-- --- document number series — one per company (Q1) ---------------------------
ALTER TABLE document_sequences
    ADD COLUMN company_id TINYINT UNSIGNED NULL FIRST;

UPDATE document_sequences SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL') WHERE company_id IS NULL;

-- Widen the primary key BEFORE copying the series for DISL. While the key is
-- still sequence_key alone, a second company's copy of 'PO' would collide.
ALTER TABLE document_sequences
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP PRIMARY KEY,
    ADD PRIMARY KEY (company_id, sequence_key),
    ADD CONSTRAINT fk_sequences_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE CASCADE ON UPDATE CASCADE;

-- Give DISL its own copy of every series, starting from zero.
INSERT INTO document_sequences (company_id, sequence_key, prefix, include_year, padding, current_year, last_number, description)
SELECT (SELECT company_id FROM companies WHERE company_code = 'DISL'),
       sequence_key, prefix, include_year, padding, NULL, 0, description
  FROM document_sequences
 WHERE company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL');


-- --- documents that carry a human-readable number ----------------------------
-- Each of these is a numbered document, so its number must be unique within a
-- company rather than across the group.

ALTER TABLE yarn_supplier_orders
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER order_id;
UPDATE yarn_supplier_orders o JOIN purchase_orders p ON p.po_id = o.po_id SET o.company_id = p.company_id;
ALTER TABLE yarn_supplier_orders
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_yso_no,
    ADD UNIQUE KEY uq_yso_company_no (company_id, order_no),
    ADD CONSTRAINT fk_yso_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE yarn_issues
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER issue_id;
UPDATE yarn_issues i JOIN purchase_orders p ON p.po_id = i.po_id SET i.company_id = p.company_id;
ALTER TABLE yarn_issues
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_yarn_issue_no,
    ADD UNIQUE KEY uq_yarn_issue_company_no (company_id, issue_no),
    ADD CONSTRAINT fk_yissue_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE store_requisitions
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER requisition_id;
UPDATE store_requisitions r JOIN purchase_orders p ON p.po_id = r.po_id SET r.company_id = p.company_id;
ALTER TABLE store_requisitions
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_sreq_no,
    ADD UNIQUE KEY uq_sreq_company_no (company_id, requisition_no),
    ADD CONSTRAINT fk_sreq_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE store_accessory_receipts
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER receipt_id;
UPDATE store_accessory_receipts r JOIN purchase_orders p ON p.po_id = r.po_id SET r.company_id = p.company_id;
ALTER TABLE store_accessory_receipts
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_sar_no,
    ADD UNIQUE KEY uq_sar_company_no (company_id, receipt_no),
    ADD CONSTRAINT fk_sar_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE store_issues
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER issue_id;
UPDATE store_issues i JOIN purchase_orders p ON p.po_id = i.po_id SET i.company_id = p.company_id;
ALTER TABLE store_issues
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_store_issue_no,
    ADD UNIQUE KEY uq_store_issue_company_no (company_id, issue_no),
    ADD CONSTRAINT fk_sissue_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE shipments
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER shipment_id;
UPDATE shipments SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL') WHERE company_id IS NULL;
ALTER TABLE shipments
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_shipment_no,
    ADD UNIQUE KEY uq_shipment_company_no (company_id, shipment_no),
    ADD CONSTRAINT fk_shipment_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE swatch_cards
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER swatch_id;
UPDATE swatch_cards s JOIN purchase_orders p ON p.po_id = s.po_id SET s.company_id = p.company_id;
ALTER TABLE swatch_cards
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_swatch_no,
    ADD UNIQUE KEY uq_swatch_company_no (company_id, swatch_no),
    ADD CONSTRAINT fk_swatch_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE production_transfers
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER transfer_id;
UPDATE production_transfers t JOIN purchase_orders p ON p.po_id = t.po_id SET t.company_id = p.company_id;
ALTER TABLE production_transfers
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_transfer_no,
    ADD UNIQUE KEY uq_transfer_company_no (company_id, transfer_no),
    ADD CONSTRAINT fk_transfer_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE yarn_check_requests
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER request_id;
UPDATE yarn_check_requests r JOIN purchase_orders p ON p.po_id = r.po_id SET r.company_id = p.company_id;
ALTER TABLE yarn_check_requests
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_ycr_no,
    ADD UNIQUE KEY uq_ycr_company_no (company_id, request_no),
    ADD CONSTRAINT fk_ycr_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE yarn_test_reports
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER report_id;
UPDATE yarn_test_reports SET company_id = (SELECT company_id FROM companies WHERE company_code = 'BWSL') WHERE company_id IS NULL;
ALTER TABLE yarn_test_reports
    MODIFY COLUMN company_id TINYINT UNSIGNED NOT NULL,
    DROP INDEX uq_ytr_no,
    ADD UNIQUE KEY uq_ytr_company_no (company_id, report_no),
    ADD CONSTRAINT fk_ytr_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;


-- --- cross-cutting records ---------------------------------------------------
ALTER TABLE notifications
    ADD COLUMN company_id TINYINT UNSIGNED NULL
        COMMENT 'NULL = not company-specific' AFTER notification_id,
    ADD KEY idx_notification_company (company_id, is_read),
    ADD CONSTRAINT fk_notification_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE audit_logs
    ADD COLUMN company_id TINYINT UNSIGNED NULL
        COMMENT 'Company the changed record belonged to, where applicable' AFTER log_id,
    ADD KEY idx_audit_company_time (company_id, changed_at);

ALTER TABLE attachments
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER attachment_id,
    ADD KEY idx_attachment_company (company_id);

ALTER TABLE form_submissions
    ADD COLUMN company_id TINYINT UNSIGNED NULL AFTER submission_id,
    ADD KEY idx_submission_company (company_id);


-- =============================================================================
--  INTER-COMPANY TRANSFERS  (Q2 — "Nah hoy na. but tmi option rakhte paro")
-- -----------------------------------------------------------------------------
--  Nothing crosses companies in normal operation. The capability is modelled
--  anyway so that if it is ever needed it is a settings change and a screen,
--  not a schema migration — and so that any such movement is a document with a
--  sender, a receiver and an approval, never a quiet edit.
--
--  Disabled by default: app_settings 'company.allow_inter_company_transfer'.
-- =============================================================================
CREATE TABLE inter_company_transfers (
    transfer_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    transfer_no       VARCHAR(40)       NOT NULL,
    from_company_id   TINYINT UNSIGNED  NOT NULL,
    to_company_id     TINYINT UNSIGNED  NOT NULL,
    transfer_type     ENUM('stock','order') NOT NULL DEFAULT 'stock',
    from_stock_item_id BIGINT UNSIGNED      NULL,
    to_location_id    SMALLINT UNSIGNED     NULL,
    po_id             BIGINT UNSIGNED       NULL,
    quantity          DECIMAL(16,3)         NULL,
    transfer_date     DATE              NOT NULL,
    status            ENUM('Draft','Approved','Completed','Cancelled') NOT NULL DEFAULT 'Draft',
    requested_by      BIGINT UNSIGNED       NULL,
    approved_by       BIGINT UNSIGNED       NULL,
    approved_at       DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (transfer_id),
    UNIQUE KEY uq_ict_no (transfer_no),
    KEY idx_ict_from (from_company_id, status),
    KEY idx_ict_to   (to_company_id, status),

    CONSTRAINT fk_ict_from_company
        FOREIGN KEY (from_company_id)    REFERENCES companies (company_id)       ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_ict_to_company
        FOREIGN KEY (to_company_id)      REFERENCES companies (company_id)       ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_ict_stock
        FOREIGN KEY (from_stock_item_id) REFERENCES stock_items (stock_item_id)  ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ict_location
        FOREIGN KEY (to_location_id)     REFERENCES stock_locations (location_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ict_po
        FOREIGN KEY (po_id)              REFERENCES purchase_orders (po_id)      ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ict_requested_by
        FOREIGN KEY (requested_by)       REFERENCES users (user_id)              ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ict_approved_by
        FOREIGN KEY (approved_by)        REFERENCES users (user_id)              ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_ict_different CHECK (from_company_id <> to_company_id),
    CONSTRAINT chk_ict_qty       CHECK (quantity IS NULL OR quantity > 0)
) ENGINE = InnoDB
  COMMENT = 'Movements between BWSL and DISL. Off by default';


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('company.allow_inter_company_transfer', 'false', 'boolean', 'general',
     'Q2 — nothing spans both companies today. Enable only if that changes.'),
    ('company.default_code', 'BWSL', 'string', 'general',
     'Company selected when a user with access to both signs in.');
