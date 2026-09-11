-- =============================================================================
--  Linkin AI ERP  ·  Migration 021  ·  Commercial — LC, RTGS, Receipt, Export
-- -----------------------------------------------------------------------------
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS
--
--    Q20 "Multiple hoite pare"
--        → One Letter of Credit may cover several PIs, so LC ↔ PI is a bridge
--          table, not a column.
--    Q21 "Ha full tracking lagbe"
--        → A PI may be paid in instalments — advance and balance — and every
--          instalment is tracked separately with its own date and bank reference.
--    Q22 "Ha aste pare"
--        → Material may arrive against one PI in several deliveries, so a PI has
--          many goods receipts and each one posts its own stock movement.
--    Q23 "Ar lagbe na"
--        → RTGS needs no approval beyond the GM Boss PI approval. There is
--          therefore no second authorisation step on a local payment.
--    Q24 "Jeita LC er niyom sei hisabe korba. proper LC rules follow kora hoy"
--        → Standard LC practice: amendments are numbered and retained as
--          history, never overwritten, since an amendment changes value or
--          expiry and the bank keeps every one.
--
--  WHY LC AND RTGS ARE SEPARATE TABLES
--  An LC carries issue, amendment, expiry, shipment and negotiation dates that
--  an RTGS transfer has no use for. One shared payment table would leave most
--  columns empty for whichever type was not in use, and would make the LC rules
--  in Q24 impossible to enforce cleanly.
--
--  Depends  : 016, 017, 019, 020
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  banks
-- -----------------------------------------------------------------------------
CREATE TABLE banks (
    bank_id           SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    bank_code         VARCHAR(30)       NOT NULL,
    bank_name         VARCHAR(150)      NOT NULL,
    branch_name       VARCHAR(150)          NULL,
    swift_code        VARCHAR(20)           NULL,
    address           VARCHAR(255)          NULL,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (bank_id),
    UNIQUE KEY uq_bank_code (bank_code)
) ENGINE = InnoDB
  COMMENT = 'Banks used for LC issuance and RTGS transfers.';


CREATE TABLE company_bank_accounts (
    account_id        SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    bank_id           SMALLINT UNSIGNED NOT NULL,
    account_no        VARCHAR(40)       NOT NULL,
    account_name      VARCHAR(150)          NULL,
    currency_code     CHAR(3)           NOT NULL DEFAULT 'USD',
    is_default        BOOLEAN           NOT NULL DEFAULT 0,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (account_id),
    UNIQUE KEY uq_cba (company_id, bank_id, account_no),

    CONSTRAINT fk_cba_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)     ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_cba_bank
        FOREIGN KEY (bank_id)       REFERENCES banks (bank_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_cba_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Company bank accounts money is paid from.';


-- -----------------------------------------------------------------------------
--  letters_of_credit  (Q20, Q24)
--  Opened for a foreign supplier once its PI is approved. One LC may cover
--  several PIs, so the amount here is the LC face value, not a PI total.
-- -----------------------------------------------------------------------------
CREATE TABLE letters_of_credit (
    lc_id             BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED  NOT NULL,
    lc_number         VARCHAR(60)       NOT NULL                      COMMENT 'As issued by the bank',
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    issuing_bank_id   SMALLINT UNSIGNED     NULL,
    advising_bank_id  SMALLINT UNSIGNED     NULL,
    account_id        SMALLINT UNSIGNED     NULL,

    lc_type           ENUM('Sight','Usance','Deferred','Revolving') NOT NULL DEFAULT 'Sight',
    currency_code     CHAR(3)           NOT NULL,
    lc_amount         DECIMAL(16,2)     NOT NULL                      COMMENT 'Current face value, updated by amendments',
    original_amount   DECIMAL(16,2)     NOT NULL                      COMMENT 'Value at issue, never changed',
    tolerance_pct     DECIMAL(5,2)      NOT NULL DEFAULT 0            COMMENT 'Permitted over/under shipment',
    utilised_amount   DECIMAL(16,2)     NOT NULL DEFAULT 0            COMMENT 'Roll-up of payments drawn under this LC',
    available_amount  DECIMAL(16,2)
                      GENERATED ALWAYS AS (lc_amount - utilised_amount) STORED,

    application_date  DATE                  NULL,
    issue_date        DATE                  NULL,
    expiry_date       DATE                  NULL,
    latest_shipment_date DATE               NULL,
    tenor_days        SMALLINT UNSIGNED     NULL                      COMMENT 'For usance / deferred LCs',

    incoterm          VARCHAR(20)           NULL                      COMMENT 'FOB, CIF, CFR …',
    port_of_loading   VARCHAR(120)          NULL,
    port_of_discharge VARCHAR(120)          NULL,

    status            ENUM('Applied','Issued','Amended','Partially Utilised',
                           'Fully Utilised','Expired','Closed','Cancelled')
                                        NOT NULL DEFAULT 'Applied',
    amendment_count   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (lc_id),
    UNIQUE KEY uq_lc_number (company_id, lc_number),
    KEY idx_lc_supplier (supplier_id, status),
    KEY idx_lc_status   (company_id, status),
    KEY idx_lc_expiry   (expiry_date),

    CONSTRAINT fk_lc_company
        FOREIGN KEY (company_id)       REFERENCES companies (company_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_lc_supplier
        FOREIGN KEY (supplier_id)      REFERENCES suppliers (supplier_id)           ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_lc_issuing_bank
        FOREIGN KEY (issuing_bank_id)  REFERENCES banks (bank_id)                   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_lc_advising_bank
        FOREIGN KEY (advising_bank_id) REFERENCES banks (bank_id)                   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_lc_account
        FOREIGN KEY (account_id)       REFERENCES company_bank_accounts (account_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_lc_currency
        FOREIGN KEY (currency_code)    REFERENCES currencies (currency_code)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_lc_user
        FOREIGN KEY (created_by)       REFERENCES users (user_id)                   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_lc_amount    CHECK (lc_amount > 0 AND original_amount > 0 AND utilised_amount >= 0),
    CONSTRAINT chk_lc_tolerance CHECK (tolerance_pct >= 0 AND tolerance_pct <= 100),
    CONSTRAINT chk_lc_dates     CHECK (expiry_date IS NULL OR issue_date IS NULL OR expiry_date >= issue_date),
    CONSTRAINT chk_lc_shipment  CHECK (latest_shipment_date IS NULL OR expiry_date IS NULL
                                       OR latest_shipment_date <= expiry_date)
) ENGINE = InnoDB
  COMMENT = 'Letters of Credit opened for foreign suppliers.';


-- -----------------------------------------------------------------------------
--  lc_pis  (Q20)
--  The bridge that lets one LC cover several PIs.
-- -----------------------------------------------------------------------------
CREATE TABLE lc_pis (
    lc_id             BIGINT UNSIGNED   NOT NULL,
    pi_id             BIGINT UNSIGNED   NOT NULL,
    covered_amount    DECIMAL(16,2)     NOT NULL                      COMMENT 'How much of this PI this LC covers',
    linked_at         TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (lc_id, pi_id),
    KEY idx_lcpi_pi (pi_id),

    CONSTRAINT fk_lcpi_lc
        FOREIGN KEY (lc_id) REFERENCES letters_of_credit (lc_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_lcpi_pi
        FOREIGN KEY (pi_id) REFERENCES supplier_pis (pi_id)      ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_lcpi_amount CHECK (covered_amount > 0)
) ENGINE = InnoDB
  COMMENT = 'Which invoices each credit covers; one credit may cover several.';


-- -----------------------------------------------------------------------------
--  lc_amendments  (Q24)
--  Standard LC practice: every amendment is numbered and kept. The before and
--  after values are recorded so the LC's history reads as the bank sees it.
-- -----------------------------------------------------------------------------
CREATE TABLE lc_amendments (
    amendment_id      BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    lc_id             BIGINT UNSIGNED   NOT NULL,
    amendment_no      SMALLINT UNSIGNED NOT NULL                      COMMENT 'Sequential per LC, as the bank numbers them',
    amendment_date    DATE              NOT NULL,
    amendment_type    ENUM('Amount','Expiry','Shipment Date','Terms','Quantity','Other') NOT NULL,

    previous_amount   DECIMAL(16,2)         NULL,
    new_amount        DECIMAL(16,2)         NULL,
    previous_expiry   DATE                  NULL,
    new_expiry        DATE                  NULL,
    previous_shipment_date DATE             NULL,
    new_shipment_date DATE                  NULL,

    reason            VARCHAR(500)      NOT NULL,
    bank_charge       DECIMAL(14,2)         NULL,
    status            ENUM('Applied','Accepted','Rejected') NOT NULL DEFAULT 'Applied',
    requested_by      BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (amendment_id),
    UNIQUE KEY uq_lc_amendment (lc_id, amendment_no),
    KEY idx_lca_date (amendment_date),

    CONSTRAINT fk_lca_lc
        FOREIGN KEY (lc_id)        REFERENCES letters_of_credit (lc_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_lca_user
        FOREIGN KEY (requested_by) REFERENCES users (user_id)           ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Credit amendment history — retained in full, never overwritten.';


-- -----------------------------------------------------------------------------
--  supplier_payments  (Q21, Q23)
--  One row per instalment. An advance and a balance are two rows against the
--  same PI, each with its own date, amount and bank reference.
--
--  Q23: an RTGS transfer needs no approval beyond the GM Boss PI approval, so
--  there is no second sign-off column here — the PI's approval is the authority.
-- -----------------------------------------------------------------------------
CREATE TABLE supplier_payments (
    payment_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    payment_no        VARCHAR(40)       NOT NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    pi_id             BIGINT UNSIGNED   NOT NULL,
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    payment_method    ENUM('LC','RTGS','TT','Cash') NOT NULL          COMMENT 'LC for foreign, RTGS for local',
    payment_type      ENUM('Advance','Partial','Balance','Full') NOT NULL DEFAULT 'Full'
                                                                      COMMENT 'Instalments tracked separately',
    instalment_no     SMALLINT UNSIGNED NOT NULL DEFAULT 1,

    lc_id             BIGINT UNSIGNED       NULL                      COMMENT 'Set when drawn under an LC',
    account_id        SMALLINT UNSIGNED     NULL,
    bank_id           SMALLINT UNSIGNED     NULL,
    bank_ref_no       VARCHAR(60)           NULL                      COMMENT 'RTGS reference or LC negotiation reference',

    currency_code     CHAR(3)           NOT NULL,
    amount            DECIMAL(16,2)     NOT NULL,
    fx_rate_used      DECIMAL(18,8)         NULL,
    amount_usd        DECIMAL(16,2)         NULL                      COMMENT 'For budget spend accounting',
    bank_charge       DECIMAL(14,2)         NULL,

    payment_date      DATE                  NULL,
    value_date        DATE                  NULL,
    status            ENUM('Planned','Initiated','Paid','Failed','Cancelled') NOT NULL DEFAULT 'Planned',
    remarks           VARCHAR(500)          NULL,
    paid_by           BIGINT UNSIGNED       NULL                      COMMENT 'Commercial user who released it',
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (payment_id),
    UNIQUE KEY uq_payment_no (company_id, payment_no),
    UNIQUE KEY uq_payment_instalment (pi_id, instalment_no),
    KEY idx_payment_pi     (pi_id, status),
    KEY idx_payment_lc     (lc_id),
    KEY idx_payment_status (company_id, status, payment_date),
    KEY idx_payment_method (payment_method),

    CONSTRAINT fk_pay_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)             ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pay_pi
        FOREIGN KEY (pi_id)         REFERENCES supplier_pis (pi_id)               ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pay_supplier
        FOREIGN KEY (supplier_id)   REFERENCES suppliers (supplier_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    -- SET NULL would be actively wrong here: it would blank lc_id while leaving
    -- payment_method = 'LC', breaking chk_pay_lc_link. An LC with payments drawn
    -- against it must not be deleted.
    CONSTRAINT fk_pay_lc
        FOREIGN KEY (lc_id)         REFERENCES letters_of_credit (lc_id)          ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_pay_account
        FOREIGN KEY (account_id)    REFERENCES company_bank_accounts (account_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pay_bank
        FOREIGN KEY (bank_id)       REFERENCES banks (bank_id)                    ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pay_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code)         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pay_user
        FOREIGN KEY (paid_by)       REFERENCES users (user_id)                    ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_pay_amount CHECK (amount > 0),
    -- An LC payment must name its LC; an RTGS payment must not.
    CONSTRAINT chk_pay_lc_link CHECK (
        (payment_method = 'LC'  AND lc_id IS NOT NULL) OR
        (payment_method <> 'LC')
    )
) ENGINE = InnoDB
  COMMENT = 'Supplier payments, one row per instalment.';


-- -----------------------------------------------------------------------------
--  material_delivery_receipts  (Q22)
--  A PI may be delivered in several consignments. Each receipt is its own
--  document and books its own stock movement, so a partial delivery does not
--  have to be recorded as a whole one.
-- -----------------------------------------------------------------------------
CREATE TABLE material_delivery_receipts (
    receipt_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    receipt_no        VARCHAR(40)       NOT NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    pi_id             BIGINT UNSIGNED   NOT NULL,
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    delivery_no       SMALLINT UNSIGNED NOT NULL DEFAULT 1            COMMENT 'Counts deliveries against one PI',

    challan_no        VARCHAR(60)           NULL,
    invoice_no        VARCHAR(60)           NULL,
    bl_awb_no         VARCHAR(60)           NULL,
    receive_date      DATE              NOT NULL,
    location_id       SMALLINT UNSIGNED NOT NULL                      COMMENT 'Store the goods were booked into',

    status            ENUM('Received','Under Inspection','Accepted','Partially Accepted','Rejected')
                                        NOT NULL DEFAULT 'Received',
    is_final_delivery BOOLEAN           NOT NULL DEFAULT 0            COMMENT '1 when this closes the PI',
    remarks           VARCHAR(500)          NULL,
    received_by       BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (receipt_id),
    UNIQUE KEY uq_mdr_no (company_id, receipt_no),
    UNIQUE KEY uq_mdr_pi_delivery (pi_id, delivery_no),
    KEY idx_mdr_pi     (pi_id, status),
    KEY idx_mdr_date   (receive_date),
    KEY idx_mdr_status (company_id, status),

    CONSTRAINT fk_mdr_company
        FOREIGN KEY (company_id)  REFERENCES companies (company_id)         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_mdr_pi
        FOREIGN KEY (pi_id)       REFERENCES supplier_pis (pi_id)           ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_mdr_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_mdr_location
        FOREIGN KEY (location_id) REFERENCES stock_locations (location_id)  ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_mdr_user
        FOREIGN KEY (received_by) REFERENCES users (user_id)                ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Goods receipts against an invoice; several per invoice is normal.';


CREATE TABLE material_delivery_receipt_lines (
    line_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    receipt_id        BIGINT UNSIGNED   NOT NULL,
    pi_line_id        BIGINT UNSIGNED       NULL,
    requirement_id    BIGINT UNSIGNED       NULL,
    material_id       BIGINT UNSIGNED   NOT NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    lot_no            VARCHAR(60)           NULL,

    received_qty      DECIMAL(16,3)     NOT NULL,
    accepted_qty      DECIMAL(16,3)     NOT NULL DEFAULT 0,
    rejected_qty      DECIMAL(16,3)     NOT NULL DEFAULT 0,
    stock_item_id     BIGINT UNSIGNED       NULL                      COMMENT 'Ledger lot the accepted quantity went into',
    movement_id       BIGINT UNSIGNED       NULL                      COMMENT 'The stock movement this line posted',
    remarks           VARCHAR(255)          NULL,

    PRIMARY KEY (line_id),
    KEY idx_mdrl_receipt     (receipt_id),
    KEY idx_mdrl_pi_line     (pi_line_id),
    KEY idx_mdrl_requirement (requirement_id),
    KEY idx_mdrl_stock       (stock_item_id),

    CONSTRAINT fk_mdrl_receipt
        FOREIGN KEY (receipt_id)     REFERENCES material_delivery_receipts (receipt_id)    ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_mdrl_pi_line
        FOREIGN KEY (pi_line_id)     REFERENCES supplier_pi_lines (line_id)                ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_mdrl_requirement
        FOREIGN KEY (requirement_id) REFERENCES raw_material_requirements (requirement_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_mdrl_material
        FOREIGN KEY (material_id)    REFERENCES materials (material_id)                    ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_mdrl_uom
        FOREIGN KEY (uom_id)         REFERENCES units_of_measure (uom_id)                  ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_mdrl_stock
        FOREIGN KEY (stock_item_id)  REFERENCES stock_items (stock_item_id)                ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_mdrl_movement
        FOREIGN KEY (movement_id)    REFERENCES stock_movements (movement_id)              ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_mdrl_qty   CHECK (received_qty > 0 AND accepted_qty >= 0 AND rejected_qty >= 0),
    CONSTRAINT chk_mdrl_split CHECK (accepted_qty + rejected_qty <= received_qty + 0.001)
) ENGINE = InnoDB
  COMMENT = 'Line detail of a goods receipt.';


-- -----------------------------------------------------------------------------
--  export_shipments
--  The other half of Commercial: finished goods going out. Extends the existing
--  shipments table with the export documentation the department handles, rather
--  than duplicating it.
-- -----------------------------------------------------------------------------
CREATE TABLE export_shipments (
    export_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    shipment_id       BIGINT UNSIGNED   NOT NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,

    export_lc_no      VARCHAR(60)           NULL                      COMMENT 'Buyer''s LC, if the sale is on LC terms',
    export_invoice_no VARCHAR(60)           NULL,
    packing_list_no   VARCHAR(60)           NULL,
    bl_awb_no         VARCHAR(60)           NULL,
    coo_no            VARCHAR(60)           NULL                      COMMENT 'Certificate of origin',
    gsp_no            VARCHAR(60)           NULL,
    exp_form_no       VARCHAR(60)           NULL                      COMMENT 'Bangladesh Bank EXP form',
    customs_ref       VARCHAR(60)           NULL,

    doc_submission_date DATE                NULL,
    negotiation_date  DATE                  NULL                      COMMENT 'Date documents were negotiated with the bank',
    realisation_date  DATE                  NULL                      COMMENT 'Date proceeds were received',
    realised_amount   DECIMAL(16,2)         NULL,
    currency_code     CHAR(3)               NULL,
    bank_id           SMALLINT UNSIGNED     NULL,

    status            ENUM('Draft','Documents Prepared','Submitted To Bank','Negotiated',
                           'Realised','Discrepant','Cancelled')
                                        NOT NULL DEFAULT 'Draft',
    remarks           VARCHAR(500)          NULL,
    handled_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (export_id),
    UNIQUE KEY uq_export_shipment (shipment_id),
    KEY idx_export_status (company_id, status),
    KEY idx_export_lc     (export_lc_no),

    CONSTRAINT fk_export_shipment
        FOREIGN KEY (shipment_id)   REFERENCES shipments (shipment_id)    ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_export_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)     ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_export_bank
        FOREIGN KEY (bank_id)       REFERENCES banks (bank_id)            ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_export_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_export_user
        FOREIGN KEY (handled_by)    REFERENCES users (user_id)            ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_export_amount CHECK (realised_amount IS NULL OR realised_amount >= 0)
) ENGINE = InnoDB
  COMMENT = 'Export documentation and proceeds against a shipment.';


INSERT INTO document_sequences (company_id, sequence_key, prefix, include_year, padding, description)
SELECT c.company_id, k.seq_key, k.prefix, 1, k.pad, k.descr
  FROM companies c
  CROSS JOIN (
      SELECT 'LC'   AS seq_key, 'LC-'  AS prefix, 5 AS pad, 'Internal LC reference numbers' AS descr UNION ALL
      SELECT 'PAY',        'PAY-',       5,        'Supplier payment numbers'               UNION ALL
      SELECT 'MDR',        'GRN-',       5,        'Material delivery receipt numbers'      UNION ALL
      SELECT 'EXP',        'EXP-',       4,        'Export shipment reference numbers'
  ) k;

INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('commercial.rtgs_needs_extra_approval', 'false', 'boolean', 'workflow',
     'Q23 — the GM Boss PI approval is the only authority an RTGS payment needs.'),
    ('commercial.allow_partial_payment', 'true', 'boolean', 'workflow',
     'Q21 — advance and balance instalments are tracked separately.'),
    ('commercial.allow_multi_pi_lc', 'true', 'boolean', 'workflow',
     'Q20 — one LC may cover several PIs.'),
    ('commercial.retain_lc_amendments', 'true', 'boolean', 'workflow',
     'Q24 — amendments are kept as history, per standard LC practice.');
