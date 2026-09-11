-- =============================================================================
--  Linkin AI ERP  ·  Migration 007  ·  Store (Accessories) Module
-- -----------------------------------------------------------------------------
--  Accessories and trims follow the same shape as yarn — requisition, receipt,
--  inspection, issue — so they reuse the same ledger rather than carrying a
--  parallel inventory of their own. What differs is the vocabulary and the
--  fact that a single receipt usually covers many small items, which is why
--  store_accessory_receipts is a header with lines.
--
--  store_controller_po is a deliberate denormalisation: one row per order
--  holding the figures the Store Control dashboard shows, refreshed by trigger
--  so the dashboard never aggregates across the whole receipt history.
--
--  Depends  : 003_purchase_orders.sql, 004_inventory_ledger.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  store_requisitions
--  A floor asks the store for accessories against an order.
-- -----------------------------------------------------------------------------
CREATE TABLE store_requisitions (
    requisition_id    BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    requisition_no    VARCHAR(40)       NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    requesting_stage  ENUM('Knitting','Linking','Finishing','Packing')
                                        NOT NULL                      COMMENT 'Which floor raised the request',
    required_by_date  DATE                  NULL,
    status            ENUM('Pending','Approved','Partially Issued','Issued','Rejected','Cancelled')
                                        NOT NULL DEFAULT 'Pending',
    requested_by      BIGINT UNSIGNED       NULL,
    requested_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_by       BIGINT UNSIGNED       NULL,
    approved_at       DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,

    PRIMARY KEY (requisition_id),
    UNIQUE KEY uq_sreq_no (requisition_no),
    KEY idx_sreq_po     (po_id, status),
    KEY idx_sreq_status (status),
    KEY idx_sreq_stage  (requesting_stage),

    CONSTRAINT fk_sreq_po
        FOREIGN KEY (po_id)        REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sreq_requested_by
        FOREIGN KEY (requested_by) REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sreq_approved_by
        FOREIGN KEY (approved_by)  REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Accessories requisitions raised by a production floor.';


CREATE TABLE store_requisition_lines (
    line_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    requisition_id    BIGINT UNSIGNED   NOT NULL,
    material_id       BIGINT UNSIGNED   NOT NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    requested_qty     DECIMAL(14,3)     NOT NULL,
    issued_qty        DECIMAL(14,3)     NOT NULL DEFAULT 0            COMMENT 'Maintained as issue notes are posted',
    pending_qty       DECIMAL(14,3)
                      GENERATED ALWAYS AS (GREATEST(requested_qty - issued_qty, 0)) STORED,
    remarks           VARCHAR(255)          NULL,

    PRIMARY KEY (line_id),
    UNIQUE KEY uq_srl_line (requisition_id, material_id),
    KEY idx_srl_material (material_id),

    CONSTRAINT fk_srl_requisition
        FOREIGN KEY (requisition_id) REFERENCES store_requisitions (requisition_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_srl_material
        FOREIGN KEY (material_id)    REFERENCES materials (material_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_srl_uom
        FOREIGN KEY (uom_id)         REFERENCES units_of_measure (uom_id)          ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_srl_qty CHECK (requested_qty > 0 AND issued_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Line detail of an accessories requisition.';


-- -----------------------------------------------------------------------------
--  store_accessory_receipts
--  Header for an incoming accessories delivery. One challan typically covers
--  several item lines, so quantities live on store_accessory_receipt_lines.
-- -----------------------------------------------------------------------------
CREATE TABLE store_accessory_receipts (
    receipt_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    receipt_no        VARCHAR(40)       NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    supplier_order_id BIGINT UNSIGNED       NULL                      COMMENT 'Accessories order this delivery satisfies',
    challan_no        VARCHAR(60)           NULL,
    batch_number      VARCHAR(60)           NULL,
    receive_date      DATE              NOT NULL,
    location_id       SMALLINT UNSIGNED NOT NULL                      COMMENT 'Store location the goods were booked into',
    status            ENUM('Received','Under Inspection','Accepted','Partially Accepted','Rejected')
                                        NOT NULL DEFAULT 'Received',
    remarks           VARCHAR(500)          NULL,

    -- Audit — immutable after insert -------------------------------------
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (receipt_id),
    UNIQUE KEY uq_sar_no (receipt_no),
    KEY idx_sar_po       (po_id),
    KEY idx_sar_supplier (supplier_id),
    KEY idx_sar_date     (receive_date),
    KEY idx_sar_status   (status),

    CONSTRAINT fk_sar_po
        FOREIGN KEY (po_id)             REFERENCES purchase_orders (po_id)         ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sar_supplier
        FOREIGN KEY (supplier_id)       REFERENCES suppliers (supplier_id)         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sar_order
        FOREIGN KEY (supplier_order_id) REFERENCES yarn_supplier_orders (order_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sar_location
        FOREIGN KEY (location_id)       REFERENCES stock_locations (location_id)   ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sar_created_by
        FOREIGN KEY (created_by)        REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Accessories delivery headers (immutable once created).';


CREATE TABLE store_accessory_receipt_lines (
    line_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    receipt_id        BIGINT UNSIGNED   NOT NULL,
    material_id       BIGINT UNSIGNED   NOT NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    received_qty      DECIMAL(14,3)     NOT NULL,
    accepted_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    rejected_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    stock_item_id     BIGINT UNSIGNED       NULL                      COMMENT 'Ledger lot the accepted quantity was booked into',
    remarks           VARCHAR(255)          NULL,

    PRIMARY KEY (line_id),
    UNIQUE KEY uq_sarl_line (receipt_id, material_id),
    KEY idx_sarl_material (material_id),
    KEY idx_sarl_stock    (stock_item_id),

    CONSTRAINT fk_sarl_receipt
        FOREIGN KEY (receipt_id)    REFERENCES store_accessory_receipts (receipt_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sarl_material
        FOREIGN KEY (material_id)   REFERENCES materials (material_id)              ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sarl_uom
        FOREIGN KEY (uom_id)        REFERENCES units_of_measure (uom_id)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sarl_stock
        FOREIGN KEY (stock_item_id) REFERENCES stock_items (stock_item_id)          ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_sarl_qty   CHECK (received_qty > 0 AND accepted_qty >= 0 AND rejected_qty >= 0),
    CONSTRAINT chk_sarl_split CHECK (accepted_qty + rejected_qty <= received_qty + 0.001)
) ENGINE = InnoDB
  COMMENT = 'Item lines on an accessories delivery.';


-- -----------------------------------------------------------------------------
--  store_inspections
--  Quality verdict per receipt line, with an attempt number so a re-inspection
--  supersedes rather than erases the first opinion.
-- -----------------------------------------------------------------------------
CREATE TABLE store_inspections (
    inspection_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    receipt_id        BIGINT UNSIGNED   NOT NULL,
    line_id           BIGINT UNSIGNED       NULL                      COMMENT 'NULL when the whole receipt is judged at once',
    attempt_no        SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    inspection_status ENUM('Pending','Received','Inspected','Approved','Partially Approved','Rejected')
                                        NOT NULL DEFAULT 'Pending',
    accepted_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    rejected_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    rejection_reason  VARCHAR(500)          NULL,
    inspected_by      BIGINT UNSIGNED       NULL,
    inspected_at      DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (inspection_id),
    UNIQUE KEY uq_si_attempt (receipt_id, line_id, attempt_no),
    KEY idx_si_status (inspection_status, inspected_at),

    CONSTRAINT fk_si_receipt
        FOREIGN KEY (receipt_id)   REFERENCES store_accessory_receipts (receipt_id)    ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_si_line
        FOREIGN KEY (line_id)      REFERENCES store_accessory_receipt_lines (line_id)  ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_si_user
        FOREIGN KEY (inspected_by) REFERENCES users (user_id)                          ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_si_reason CHECK (inspection_status <> 'Rejected' OR rejection_reason IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'Inspection verdicts on accessories receipts.';


-- -----------------------------------------------------------------------------
--  store_issues
--  Issue notes fulfilling a requisition. Mirrors yarn_issues so both stores
--  behave identically from the ledger's point of view.
-- -----------------------------------------------------------------------------
CREATE TABLE store_issues (
    issue_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    issue_no          VARCHAR(40)       NOT NULL,
    requisition_id    BIGINT UNSIGNED       NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    to_stage          ENUM('Knitting','Linking','Finishing','Packing') NOT NULL,
    to_location_id    SMALLINT UNSIGNED     NULL,
    issue_date        DATE              NOT NULL,
    issued_by         BIGINT UNSIGNED       NULL,
    received_by_name  VARCHAR(120)          NULL,
    status            ENUM('Draft','Issued','Cancelled') NOT NULL DEFAULT 'Issued',
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (issue_id),
    UNIQUE KEY uq_store_issue_no (issue_no),
    KEY idx_store_issue_po    (po_id),
    KEY idx_store_issue_req   (requisition_id),
    KEY idx_store_issue_date  (issue_date),
    KEY idx_store_issue_stage (to_stage),

    CONSTRAINT fk_sissue_requisition
        FOREIGN KEY (requisition_id) REFERENCES store_requisitions (requisition_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sissue_po
        FOREIGN KEY (po_id)          REFERENCES purchase_orders (po_id)             ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sissue_location
        FOREIGN KEY (to_location_id) REFERENCES stock_locations (location_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sissue_user
        FOREIGN KEY (issued_by)      REFERENCES users (user_id)                     ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Accessories issue notes to the production floors.';


CREATE TABLE store_issue_lines (
    line_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    issue_id          BIGINT UNSIGNED   NOT NULL,
    stock_item_id     BIGINT UNSIGNED   NOT NULL,
    requisition_line_id BIGINT UNSIGNED     NULL,
    issued_qty        DECIMAL(14,3)     NOT NULL,
    movement_id       BIGINT UNSIGNED       NULL                      COMMENT 'Ledger entry this line posted',

    PRIMARY KEY (line_id),
    KEY idx_sil_issue (issue_id),
    KEY idx_sil_stock (stock_item_id),

    CONSTRAINT fk_sil_issue
        FOREIGN KEY (issue_id)            REFERENCES store_issues (issue_id)             ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_sil_stock
        FOREIGN KEY (stock_item_id)       REFERENCES stock_items (stock_item_id)         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_sil_req_line
        FOREIGN KEY (requisition_line_id) REFERENCES store_requisition_lines (line_id)   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_sil_movement
        FOREIGN KEY (movement_id)         REFERENCES stock_movements (movement_id)       ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_sil_qty CHECK (issued_qty > 0)
) ENGINE = InnoDB
  COMMENT = 'Line detail of an accessories issue note.';


-- -----------------------------------------------------------------------------
--  store_controller_po
--  Dashboard snapshot, one row per order. Denormalised on purpose and refreshed
--  by trigger, so the Store Control screen reads a single indexed row instead
--  of aggregating every receipt and issue each time it loads.
-- -----------------------------------------------------------------------------
CREATE TABLE store_controller_po (
    po_id             BIGINT UNSIGNED   NOT NULL,
    supplier_id       BIGINT UNSIGNED       NULL,
    eta               DATE                  NULL,
    inspection_status ENUM('Pending','Received','Inspected','Approved','Partially Approved','Rejected')
                                            NULL,
    inspection_date   DATE                  NULL,
    received_qty      DECIMAL(16,3)     NOT NULL DEFAULT 0            COMMENT 'Sum of accepted receipt lines',
    issued_qty        DECIMAL(16,3)     NOT NULL DEFAULT 0            COMMENT 'Sum of issue lines',
    stock_balance     DECIMAL(16,3)
                      GENERATED ALWAYS AS (received_qty - issued_qty) STORED,
    remarks           VARCHAR(500)          NULL,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (po_id),
    KEY idx_scp_supplier (supplier_id),
    KEY idx_scp_status   (inspection_status),

    CONSTRAINT fk_scp_po
        FOREIGN KEY (po_id)       REFERENCES purchase_orders (po_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_scp_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Per-order store snapshot backing the Store Control dashboard.';
