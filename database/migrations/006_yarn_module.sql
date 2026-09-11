-- =============================================================================
--  Linkin AI ERP  ·  Migration 006  ·  Yarn Module
-- -----------------------------------------------------------------------------
--  The procurement chain, in the order it happens:
--
--    yarn_check_requests    Merchandising asks: can we cover this order?
--    supplier_quotations    optional sourcing step — compare offers
--    yarn_supplier_orders   the order actually placed with a supplier
--    yarn_delivery_batches  each lot that physically arrives
--    yarn_batch_inspections quality verdict on a lot (kept separate from the
--                           lot itself so re-inspection is possible)
--    yarn_test_reports      laboratory results attached to an inspection
--    swatch_cards           shade approval, which gates bulk production
--    yarn_issues            release of approved stock to the knitting floor
--
--  Received quantity is never written to an inventory column here; it is posted
--  to stock_movements (migration 004) and the balance follows from the ledger.
--
--  Depends  : 003_purchase_orders.sql, 004_inventory_ledger.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  yarn_check_requests
--  A requisition against an order. Splitting required / available / to_order
--  makes the shortfall explicit rather than something a user works out on paper.
-- -----------------------------------------------------------------------------
CREATE TABLE yarn_check_requests (
    request_id        BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    request_no        VARCHAR(40)           NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    material_id       BIGINT UNSIGNED       NULL                      COMMENT 'NULL while the exact yarn is still being decided',
    yarn_composition  VARCHAR(150)      NOT NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    required_qty      DECIMAL(14,3)     NOT NULL,
    available_qty     DECIMAL(14,3)     NOT NULL DEFAULT 0            COMMENT 'Covered from existing stock at the time of checking',
    shortfall_qty     DECIMAL(14,3)
                      GENERATED ALWAYS AS (GREATEST(required_qty - available_qty, 0)) STORED
                                                                      COMMENT 'What must be purchased',
    required_by_date  DATE                  NULL,
    status            ENUM('Pending','Checking','Available','Not Available',
                           'Ordered','Receiving','Fulfilled','Cancelled')
                                        NOT NULL DEFAULT 'Pending',
    requested_by      BIGINT UNSIGNED       NULL,
    requested_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    checked_by        BIGINT UNSIGNED       NULL,
    checked_at        DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,

    PRIMARY KEY (request_id),
    UNIQUE KEY uq_ycr_no (request_no),
    KEY idx_ycr_po     (po_id),
    KEY idx_ycr_status (status),
    KEY idx_ycr_due    (required_by_date),

    CONSTRAINT fk_ycr_po
        FOREIGN KEY (po_id)        REFERENCES purchase_orders (po_id)   ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_ycr_material
        FOREIGN KEY (material_id)  REFERENCES materials (material_id)   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ycr_colour
        FOREIGN KEY (colour_id)    REFERENCES colours (colour_id)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ycr_uom
        FOREIGN KEY (uom_id)       REFERENCES units_of_measure (uom_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_ycr_requested_by
        FOREIGN KEY (requested_by) REFERENCES users (user_id)           ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ycr_checked_by
        FOREIGN KEY (checked_by)   REFERENCES users (user_id)           ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_ycr_qty CHECK (required_qty > 0 AND available_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Yarn availability requisitions raised against an order.';


-- -----------------------------------------------------------------------------
--  supplier_quotations
--  Backs the Sourcing screen: several suppliers quote the same requirement and
--  one is selected. Keeping losing quotes is what makes the choice auditable.
-- -----------------------------------------------------------------------------
CREATE TABLE supplier_quotations (
    quotation_id      BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    request_id        BIGINT UNSIGNED       NULL                      COMMENT 'Yarn check request being sourced',
    po_id             BIGINT UNSIGNED   NOT NULL,
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    item_category     ENUM('Yarn','Accessories') NOT NULL DEFAULT 'Yarn',
    item_description  VARCHAR(200)      NOT NULL,
    quoted_qty        DECIMAL(14,3)     NOT NULL,
    unit_price        DECIMAL(12,4)     NOT NULL,
    currency_code     CHAR(3)           NOT NULL,
    quoted_value      DECIMAL(16,2)
                      GENERATED ALWAYS AS (ROUND(quoted_qty * unit_price, 2)) STORED,
    lead_time_days    SMALLINT UNSIGNED     NULL,
    valid_until       DATE                  NULL,
    status            ENUM('Received','Shortlisted','Selected','Rejected','Expired')
                                        NOT NULL DEFAULT 'Received',
    decided_by        BIGINT UNSIGNED       NULL,
    decided_at        DATETIME              NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (quotation_id),
    KEY idx_quote_po       (po_id, status),
    KEY idx_quote_supplier (supplier_id),
    KEY idx_quote_request  (request_id),

    CONSTRAINT fk_quote_request
        FOREIGN KEY (request_id)    REFERENCES yarn_check_requests (request_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_quote_po
        FOREIGN KEY (po_id)         REFERENCES purchase_orders (po_id)          ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_quote_supplier
        FOREIGN KEY (supplier_id)   REFERENCES suppliers (supplier_id)          ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_quote_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code)       ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_quote_user
        FOREIGN KEY (decided_by)    REFERENCES users (user_id)                  ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_quote_values CHECK (quoted_qty > 0 AND unit_price >= 0)
) ENGINE = InnoDB
  COMMENT = 'Supplier offers collected during sourcing, winners and losers alike.';


-- -----------------------------------------------------------------------------
--  yarn_supplier_orders
--  A placed order. received_qty is a maintained roll-up of its delivery batches
--  so that "how much is still in transit" is answerable without aggregating.
-- -----------------------------------------------------------------------------
CREATE TABLE yarn_supplier_orders (
    order_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    order_no          VARCHAR(40)       NOT NULL,
    request_id        BIGINT UNSIGNED       NULL,
    quotation_id      BIGINT UNSIGNED       NULL                      COMMENT 'The quote this order was placed against',
    po_id             BIGINT UNSIGNED   NOT NULL,
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    material_id       BIGINT UNSIGNED       NULL,
    item_category     ENUM('Yarn','Accessories') NOT NULL DEFAULT 'Yarn',
    yarn_type         VARCHAR(150)      NOT NULL,
    item_name         VARCHAR(150)          NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,

    ordered_qty       DECIMAL(14,3)     NOT NULL,
    received_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0            COMMENT 'Roll-up of accepted delivery batches, maintained by trigger',
    pending_qty       DECIMAL(14,3)
                      GENERATED ALWAYS AS (GREATEST(ordered_qty - received_qty, 0)) STORED
                                                                      COMMENT 'Still awaited from the supplier',

    unit_price        DECIMAL(12,4)         NULL,
    currency_code     CHAR(3)               NULL,
    order_value       DECIMAL(16,2)
                      GENERATED ALWAYS AS (ROUND(ordered_qty * COALESCE(unit_price, 0), 2)) STORED,

    ordered_at        DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expected_arrival  DATE                  NULL,
    delivery_date     DATE                  NULL                      COMMENT 'Actual completion date of the final delivery',
    is_overdue        BOOLEAN           NOT NULL DEFAULT 0            COMMENT 'Refreshed nightly; indexed for the late-orders dashboard tile',

    status            ENUM('Draft','Ordered','In Transit','Partially Received',
                           'Fully Received','Cancelled')
                                        NOT NULL DEFAULT 'Ordered',
    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (order_id),
    UNIQUE KEY uq_yso_no (order_no),
    KEY idx_yso_po        (po_id),
    KEY idx_yso_supplier  (supplier_id, status),
    KEY idx_yso_status    (status),
    KEY idx_yso_overdue   (is_overdue, expected_arrival),
    KEY idx_yso_expected  (expected_arrival),

    CONSTRAINT fk_yso_request
        FOREIGN KEY (request_id)    REFERENCES yarn_check_requests (request_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yso_quotation
        FOREIGN KEY (quotation_id)  REFERENCES supplier_quotations (quotation_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yso_po
        FOREIGN KEY (po_id)         REFERENCES purchase_orders (po_id)          ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yso_supplier
        FOREIGN KEY (supplier_id)   REFERENCES suppliers (supplier_id)          ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yso_material
        FOREIGN KEY (material_id)   REFERENCES materials (material_id)          ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yso_colour
        FOREIGN KEY (colour_id)     REFERENCES colours (colour_id)              ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yso_uom
        FOREIGN KEY (uom_id)        REFERENCES units_of_measure (uom_id)        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yso_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code)       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yso_created_by
        FOREIGN KEY (created_by)    REFERENCES users (user_id)                  ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_yso_qty      CHECK (ordered_qty > 0 AND received_qty >= 0),
    CONSTRAINT chk_yso_arrival  CHECK (expected_arrival IS NULL OR expected_arrival >= DATE(ordered_at))
) ENGINE = InnoDB
  COMMENT = 'Purchase orders placed with yarn and accessories suppliers.';


-- -----------------------------------------------------------------------------
--  yarn_delivery_batches
--  A physical lot arriving against a supplier order. The record is treated as
--  immutable once submitted: trg_ydb_bu (migration 012) rejects edits to the
--  quantity, batch number and audit columns, because a delivery that has been
--  counted and signed for must not be silently rewritten.
-- -----------------------------------------------------------------------------
CREATE TABLE yarn_delivery_batches (
    batch_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    supplier_order_id BIGINT UNSIGNED   NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    batch_number      VARCHAR(60)       NOT NULL                      COMMENT 'Supplier lot reference',
    challan_no        VARCHAR(60)           NULL                      COMMENT 'Delivery note / challan number',
    quantity          DECIMAL(14,3)     NOT NULL                      COMMENT 'Quantity as delivered',
    accepted_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0            COMMENT 'Set on inspection; drives the stock receipt',
    rejected_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    delivery_date     DATE              NOT NULL,
    stock_item_id     BIGINT UNSIGNED       NULL                      COMMENT 'Ledger lot this batch was received into',
    inspection_status ENUM('Pending','Received','Inspected','Accepted','Partially Accepted','Rejected')
                                        NOT NULL DEFAULT 'Pending',
    remarks           VARCHAR(500)          NULL,

    -- Audit — immutable after insert -------------------------------------
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (batch_id),
    UNIQUE KEY uq_ydb_order_batch (supplier_order_id, batch_number)   COMMENT 'A lot number is unique within its supplier order',
    KEY idx_ydb_po       (po_id),
    KEY idx_ydb_status   (inspection_status),
    KEY idx_ydb_delivery (delivery_date),
    KEY idx_ydb_stock    (stock_item_id),

    CONSTRAINT fk_ydb_order
        FOREIGN KEY (supplier_order_id) REFERENCES yarn_supplier_orders (order_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_ydb_po
        FOREIGN KEY (po_id)             REFERENCES purchase_orders (po_id)         ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_ydb_uom
        FOREIGN KEY (uom_id)            REFERENCES units_of_measure (uom_id)       ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_ydb_stock_item
        FOREIGN KEY (stock_item_id)     REFERENCES stock_items (stock_item_id)     ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ydb_created_by
        FOREIGN KEY (created_by)        REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_ydb_quantity CHECK (quantity > 0),
    CONSTRAINT chk_ydb_split    CHECK (accepted_qty >= 0 AND rejected_qty >= 0 AND accepted_qty + rejected_qty <= quantity + 0.001)
) ENGINE = InnoDB
  COMMENT = 'Physical yarn lots received against a supplier order (immutable once created).';


-- -----------------------------------------------------------------------------
--  yarn_batch_inspections
--  Kept separate from the batch so a lot can be re-inspected without destroying
--  the earlier verdict — the reason a rejected lot can later be released.
-- -----------------------------------------------------------------------------
CREATE TABLE yarn_batch_inspections (
    inspection_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    batch_id          BIGINT UNSIGNED   NOT NULL,
    attempt_no        SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    verdict           ENUM('Accepted','Partially Accepted','Rejected','Hold')
                                        NOT NULL,
    accepted_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    rejected_qty      DECIMAL(14,3)     NOT NULL DEFAULT 0,
    rejection_reason  VARCHAR(500)          NULL,
    inspected_by      BIGINT UNSIGNED       NULL,
    inspected_at      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    remarks           VARCHAR(500)          NULL,

    PRIMARY KEY (inspection_id),
    UNIQUE KEY uq_ybi_attempt (batch_id, attempt_no),
    KEY idx_ybi_verdict (verdict, inspected_at),

    CONSTRAINT fk_ybi_batch
        FOREIGN KEY (batch_id)     REFERENCES yarn_delivery_batches (batch_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_ybi_user
        FOREIGN KEY (inspected_by) REFERENCES users (user_id)                  ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_ybi_reason CHECK (verdict NOT IN ('Rejected','Partially Accepted') OR rejection_reason IS NOT NULL),
    CONSTRAINT chk_ybi_qty    CHECK (accepted_qty >= 0 AND rejected_qty >= 0)
) ENGINE = InnoDB
  COMMENT = 'Inspection verdicts on a delivery lot; one row per attempt.';


-- -----------------------------------------------------------------------------
--  yarn_test_reports
--  Laboratory results. Structured as one row per measured parameter so that
--  results can be charted and compared against tolerance over time.
-- -----------------------------------------------------------------------------
CREATE TABLE yarn_test_reports (
    report_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    report_no         VARCHAR(40)           NULL,
    batch_id          BIGINT UNSIGNED       NULL,
    inspection_id     BIGINT UNSIGNED       NULL,
    swatch_id         BIGINT UNSIGNED       NULL                      COMMENT 'Set for swatch physical tests; FK added in this file below',
    test_category     ENUM('Yarn Physical','Swatch Physical','Shade','Shrinkage','Other')
                                        NOT NULL,
    tested_by         BIGINT UNSIGNED       NULL,
    tested_at         DATETIME              NULL,
    overall_result    ENUM('Pass','Fail','Conditional Pass') NOT NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (report_id),
    UNIQUE KEY uq_ytr_no (report_no),
    KEY idx_ytr_batch    (batch_id),
    KEY idx_ytr_category (test_category, overall_result),

    CONSTRAINT fk_ytr_batch
        FOREIGN KEY (batch_id)      REFERENCES yarn_delivery_batches (batch_id)   ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_ytr_inspection
        FOREIGN KEY (inspection_id) REFERENCES yarn_batch_inspections (inspection_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ytr_user
        FOREIGN KEY (tested_by)     REFERENCES users (user_id)                    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Yarn and swatch laboratory test reports.';


CREATE TABLE yarn_test_parameters (
    parameter_id      BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    report_id         BIGINT UNSIGNED   NOT NULL,
    parameter_name    VARCHAR(80)       NOT NULL                      COMMENT 'e.g. Count, Twist, Strength, Moisture, Elasticity',
    measured_value    VARCHAR(60)           NULL,
    tolerance_min     DECIMAL(12,4)         NULL,
    tolerance_max     DECIMAL(12,4)         NULL,
    result            ENUM('Pass','Fail') NOT NULL,

    PRIMARY KEY (parameter_id),
    KEY idx_ytp_report (report_id),

    CONSTRAINT fk_ytp_report
        FOREIGN KEY (report_id) REFERENCES yarn_test_reports (report_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT chk_ytp_tolerance CHECK (tolerance_min IS NULL OR tolerance_max IS NULL OR tolerance_max >= tolerance_min)
) ENGINE = InnoDB
  COMMENT = 'Individual measured parameters inside a test report.';


-- -----------------------------------------------------------------------------
--  swatch_cards
--  Shade approval. Bulk knitting should not start before the card is approved,
--  which is why approval is a first-class dated, attributable event.
-- -----------------------------------------------------------------------------
CREATE TABLE swatch_cards (
    swatch_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    swatch_no         VARCHAR(40)       NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    supplier_order_id BIGINT UNSIGNED       NULL,
    batch_id          BIGINT UNSIGNED       NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    submitted_at      DATETIME              NULL,
    approval_status   ENUM('Pending','Approved','Rejected','Resubmit')
                                        NOT NULL DEFAULT 'Pending',
    approved_by       BIGINT UNSIGNED       NULL,
    approved_at       DATETIME              NULL,
    rejection_reason  VARCHAR(500)          NULL,
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (swatch_id),
    UNIQUE KEY uq_swatch_no (swatch_no),
    KEY idx_swatch_po     (po_id, approval_status),
    KEY idx_swatch_status (approval_status),

    CONSTRAINT fk_swatch_po
        FOREIGN KEY (po_id)             REFERENCES purchase_orders (po_id)         ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_swatch_order
        FOREIGN KEY (supplier_order_id) REFERENCES yarn_supplier_orders (order_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_swatch_batch
        FOREIGN KEY (batch_id)          REFERENCES yarn_delivery_batches (batch_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_swatch_colour
        FOREIGN KEY (colour_id)         REFERENCES colours (colour_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_swatch_user
        FOREIGN KEY (approved_by)       REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_swatch_reason CHECK (approval_status <> 'Rejected' OR rejection_reason IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'Shade / swatch approval cards gating bulk production.';

ALTER TABLE yarn_test_reports
    ADD CONSTRAINT fk_ytr_swatch
        FOREIGN KEY (swatch_id) REFERENCES swatch_cards (swatch_id) ON DELETE CASCADE ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  yarn_issues
--  Release of approved yarn to a production floor. The header records intent
--  and authorisation; the actual stock effect is the movement rows it creates.
-- -----------------------------------------------------------------------------
CREATE TABLE yarn_issues (
    issue_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    issue_no          VARCHAR(40)       NOT NULL,
    po_id             BIGINT UNSIGNED   NOT NULL,
    to_location_id    SMALLINT UNSIGNED NOT NULL                      COMMENT 'Destination floor, normally a knitting_floor location',
    issue_date        DATE              NOT NULL,
    issued_by         BIGINT UNSIGNED       NULL,
    received_by_name  VARCHAR(120)          NULL                      COMMENT 'Floor supervisor who took delivery',
    status            ENUM('Draft','Issued','Cancelled') NOT NULL DEFAULT 'Issued',
    remarks           VARCHAR(500)          NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (issue_id),
    UNIQUE KEY uq_yarn_issue_no (issue_no),
    KEY idx_yarn_issue_po   (po_id),
    KEY idx_yarn_issue_date (issue_date),

    CONSTRAINT fk_yissue_po
        FOREIGN KEY (po_id)          REFERENCES purchase_orders (po_id)         ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yissue_location
        FOREIGN KEY (to_location_id) REFERENCES stock_locations (location_id)   ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yissue_user
        FOREIGN KEY (issued_by)      REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Yarn issue notes releasing stock to a production floor.';


CREATE TABLE yarn_issue_lines (
    line_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    issue_id          BIGINT UNSIGNED   NOT NULL,
    stock_item_id     BIGINT UNSIGNED   NOT NULL,
    issued_qty        DECIMAL(14,3)     NOT NULL,
    movement_id       BIGINT UNSIGNED       NULL                      COMMENT 'Ledger entry this line posted',

    PRIMARY KEY (line_id),
    KEY idx_yil_issue (issue_id),
    KEY idx_yil_stock (stock_item_id),

    CONSTRAINT fk_yil_issue
        FOREIGN KEY (issue_id)      REFERENCES yarn_issues (issue_id)        ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yil_stock
        FOREIGN KEY (stock_item_id) REFERENCES stock_items (stock_item_id)   ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yil_movement
        FOREIGN KEY (movement_id)   REFERENCES stock_movements (movement_id) ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_yil_qty CHECK (issued_qty > 0)
) ENGINE = InnoDB
  COMMENT = 'Line detail of a yarn issue note.';
