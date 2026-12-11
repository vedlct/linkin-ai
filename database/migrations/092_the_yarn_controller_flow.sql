-- =============================================================================
--  Linkin AI ERP  ·  Migration 092  ·  The Yarn Department Workflow
-- -----------------------------------------------------------------------------
--  Yarn_Department_Workflow_v3, stage by stage, each stage done by the person
--  the workflow gives it to:
--
--    1–2  MERCHANDISER / DESIGNER — the buyer PO and Design's sample
--         consumption, already in the system (purchase_orders, po_items,
--         design_consumption_requests / _items).
--    3    MERCHANDISER — Total Required Yarn = sample consumption × confirmed
--         order quantity, style-, composition- and colour-wise.
--    4    MERCHANDISER — places the Dyeing Order with the vendor.
--                                                   yarn_dyeing_orders / _lines
--    5    MERCHANDISER → YARN CONTROLLER — the vendor's PI handed over: PO,
--         style, composition, colour, vendor, PI No, PI qty. The controller
--         records it and waits for delivery.        yarn_pis / yarn_pi_lines
--    6    YARN CONTROLLER — receives the lot: one Delivery Ref, one allocation
--         row per PO / style / colour / composition / PI. The merchandiser is
--         informed.                                 yarn_deliveries / _rows
--    7    QC TEAM — notified right after receipt; records inspected, accepted,
--         rejected, QC status, remarks and date, per delivery. A re-inspection
--         is a new revision.                        yarn_qc_reports / _rows
--    8    YARN CONTROLLER — confirms the final accepted qty; the merchandiser
--         is updated with the qty and the QC status.   confirmed_by / _at
--    9    YARN INVENTORY — QC-accepted, confirmed qty only.
--
--  Rules A–E: one PI many deliveries, one delivery many POs / styles / PIs,
--  the received qty never overwritten, PI / received / accepted / rejected /
--  outstanding five separate quantities, every inventory figure traceable to
--  its delivery, PI, PO and style.
--
--  Depends  : 001, 016, 044, 080
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

-- ------------------------------------------------------------ stage 4

CREATE TABLE IF NOT EXISTS yarn_dyeing_orders (
    dyeing_order_id  BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id       TINYINT UNSIGNED  NOT NULL,
    do_no            VARCHAR(60)       NOT NULL                 COMMENT 'The dyeing order number',
    do_date          DATE              NOT NULL,
    supplier_name    VARCHAR(150)      NOT NULL                 COMMENT 'The vendor the yarn is sourced from',
    supplier_id      BIGINT UNSIGNED       NULL                 COMMENT 'Set when the name matches a supplier on file',
    merchandiser_id  BIGINT UNSIGNED       NULL,
    remarks          VARCHAR(500)          NULL,
    created_at       TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (dyeing_order_id),
    UNIQUE KEY uq_yarn_do_no (company_id, do_no),
    KEY idx_yarn_do_supplier (company_id, supplier_name),

    CONSTRAINT fk_yarn_do_company  FOREIGN KEY (company_id)      REFERENCES companies (company_id)  ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_do_merch    FOREIGN KEY (merchandiser_id) REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_do_supplier FOREIGN KEY (supplier_id)     REFERENCES suppliers (supplier_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Stage 4: the dyeing order the merchandiser places with the vendor.';

CREATE TABLE IF NOT EXISTS yarn_dyeing_order_lines (
    do_line_id          BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    dyeing_order_id     BIGINT UNSIGNED  NOT NULL,
    po_id               BIGINT UNSIGNED  NOT NULL,
    po_no               VARCHAR(60)      NOT NULL,
    buyer_name          VARCHAR(150)     NOT NULL,
    style               VARCHAR(150)     NOT NULL,
    composition         VARCHAR(200)     NOT NULL,
    colour              VARCHAR(150)     NOT NULL,
    sample_consumption  DECIMAL(14,5)    NOT NULL                COMMENT 'Design''s sample consumption per garment, in its unit',
    consumption_unit    VARCHAR(12)      NOT NULL,
    confirmed_qty       DECIMAL(14,2)    NOT NULL                COMMENT 'Confirmed garments in this colour way',
    required_qty        DECIMAL(14,3)    NOT NULL                COMMENT 'Stage 3: sample consumption × confirmed qty, KG',
    order_qty           DECIMAL(14,3)    NOT NULL                COMMENT 'KG ordered from the vendor',

    PRIMARY KEY (do_line_id),
    KEY idx_yarn_do_lines_do (dyeing_order_id),
    KEY idx_yarn_do_lines_po (po_id),

    CONSTRAINT fk_yarn_do_lines_do FOREIGN KEY (dyeing_order_id) REFERENCES yarn_dyeing_orders (dyeing_order_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_do_lines_po FOREIGN KEY (po_id)           REFERENCES purchase_orders (po_id)               ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_yarn_do_lines_qty CHECK (order_qty > 0 AND required_qty >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='One composition / colour of one PO on a dyeing order, with its requirement.';

-- ------------------------------------------------------------ stage 5

CREATE TABLE IF NOT EXISTS yarn_pis (
    pi_id            BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    company_id       TINYINT UNSIGNED  NOT NULL,
    pi_no            VARCHAR(60)       NOT NULL                 COMMENT 'The vendor''s PI number',
    pi_date          DATE                  NULL,
    supplier_name    VARCHAR(150)      NOT NULL,
    merchandiser_id  BIGINT UNSIGNED       NULL                 COMMENT 'Who handed the PI over, and who is informed of its deliveries',
    remarks          VARCHAR(500)          NULL,
    handed_over_at   DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    recorded_by      BIGINT UNSIGNED       NULL                 COMMENT 'The yarn controller who recorded it',
    recorded_at      DATETIME              NULL,

    PRIMARY KEY (pi_id),
    UNIQUE KEY uq_yarn_pis_no (company_id, pi_no),
    KEY idx_yarn_pis_supplier (company_id, supplier_name),

    CONSTRAINT fk_yarn_pis_company  FOREIGN KEY (company_id)      REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_pis_merch    FOREIGN KEY (merchandiser_id) REFERENCES users (user_id)        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_pis_recorder FOREIGN KEY (recorded_by)     REFERENCES users (user_id)        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Stage 5: the vendor PI handed by the merchandiser to the yarn controller.';

CREATE TABLE IF NOT EXISTS yarn_pi_lines (
    line_id       BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    pi_id         BIGINT UNSIGNED  NOT NULL,
    do_line_id    BIGINT UNSIGNED  NOT NULL                COMMENT 'The dyeing order line the vendor invoiced',
    po_id         BIGINT UNSIGNED  NOT NULL,
    po_no         VARCHAR(60)      NOT NULL,
    style         VARCHAR(150)     NOT NULL,
    composition   VARCHAR(200)     NOT NULL,
    colour        VARCHAR(150)     NOT NULL,
    pi_qty        DECIMAL(14,3)    NOT NULL                COMMENT 'The vendor invoiced qty, KG. Not received, not QC-approved.',

    PRIMARY KEY (line_id),
    KEY idx_yarn_pi_lines_pi (pi_id),
    KEY idx_yarn_pi_lines_do (do_line_id),

    CONSTRAINT fk_yarn_pi_lines_pi FOREIGN KEY (pi_id)      REFERENCES yarn_pis (pi_id)                     ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_pi_lines_do FOREIGN KEY (do_line_id) REFERENCES yarn_dyeing_order_lines (do_line_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_pi_lines_po FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id)              ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_yarn_pi_lines_qty CHECK (pi_qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='One line of a PI: PO, style, composition, colour, PI qty.';

-- ------------------------------------------------------------ stage 6

CREATE TABLE IF NOT EXISTS yarn_deliveries (
    delivery_id    BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    company_id     TINYINT UNSIGNED NOT NULL,
    delivery_ref   VARCHAR(20)      NOT NULL                  COMMENT 'DEL-0001, DEL-0002…',
    receive_date   DATE             NOT NULL,
    supplier_name  VARCHAR(150)     NOT NULL,
    challan_no     VARCHAR(60)          NULL,
    remarks        VARCHAR(500)         NULL,
    received_by    BIGINT UNSIGNED      NULL,
    created_at     TIMESTAMP        NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (delivery_id),
    UNIQUE KEY uq_yarn_deliveries_ref (company_id, delivery_ref),

    CONSTRAINT fk_yarn_deliveries_company  FOREIGN KEY (company_id)  REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_deliveries_receiver FOREIGN KEY (received_by) REFERENCES users (user_id)        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Stage 6: a lot received at the factory.';

CREATE TABLE IF NOT EXISTS yarn_delivery_rows (
    row_id        BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    delivery_id   BIGINT UNSIGNED  NOT NULL,
    line_id       BIGINT UNSIGNED  NOT NULL,
    received_qty  DECIMAL(14,3)    NOT NULL                 COMMENT 'Factory received. Never overwritten.',
    lot_no        VARCHAR(60)          NULL,

    PRIMARY KEY (row_id),
    UNIQUE KEY uq_yarn_delivery_rows (delivery_id, line_id),
    KEY idx_yarn_delivery_rows_line (line_id),

    CONSTRAINT fk_yarn_delivery_rows_delivery FOREIGN KEY (delivery_id) REFERENCES yarn_deliveries (delivery_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_delivery_rows_line     FOREIGN KEY (line_id)     REFERENCES yarn_pi_lines (line_id)       ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_yarn_delivery_rows_qty CHECK (received_qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Allocation row: one PO / style / colour / composition / PI under a Delivery Ref.';

-- ------------------------------------------------------------ stages 7–8

CREATE TABLE IF NOT EXISTS yarn_qc_reports (
    qc_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    delivery_id   BIGINT UNSIGNED   NOT NULL,
    rev_no        SMALLINT UNSIGNED NOT NULL,
    qc_date       DATE              NOT NULL,
    qc_status     ENUM('Passed','Partially Accepted','Rejected') NOT NULL,
    remarks       VARCHAR(500)          NULL,
    inspected_by  BIGINT UNSIGNED       NULL                COMMENT 'QC team (stage 7)',
    created_at    TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    confirmed_by  BIGINT UNSIGNED       NULL                COMMENT 'Yarn controller (stage 8)',
    confirmed_at  DATETIME              NULL                COMMENT 'NULL until the controller confirms',

    PRIMARY KEY (qc_id),
    UNIQUE KEY uq_yarn_qc_reports (delivery_id, rev_no),

    CONSTRAINT fk_yarn_qc_reports_delivery  FOREIGN KEY (delivery_id)  REFERENCES yarn_deliveries (delivery_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_qc_reports_inspector FOREIGN KEY (inspected_by) REFERENCES users (user_id)               ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_qc_reports_confirmer FOREIGN KEY (confirmed_by) REFERENCES users (user_id)               ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='QC result per delivery, append-only: each re-inspection is a new revision.';

CREATE TABLE IF NOT EXISTS yarn_qc_report_rows (
    qc_id          BIGINT UNSIGNED  NOT NULL,
    row_id         BIGINT UNSIGNED  NOT NULL,
    inspected_qty  DECIMAL(14,3)    NOT NULL,
    accepted_qty   DECIMAL(14,3)    NOT NULL,
    rejected_qty   DECIMAL(14,3)    NOT NULL,

    PRIMARY KEY (qc_id, row_id),
    KEY idx_yarn_qc_report_rows_row (row_id),

    CONSTRAINT fk_yarn_qc_report_rows_qc  FOREIGN KEY (qc_id)  REFERENCES yarn_qc_reports (qc_id)     ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_yarn_qc_report_rows_row FOREIGN KEY (row_id) REFERENCES yarn_delivery_rows (row_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT chk_yarn_qc_report_rows_qty CHECK (accepted_qty >= 0 AND rejected_qty >= 0 AND accepted_qty + rejected_qty <= inspected_qty + 0.001)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The inspected / accepted / rejected qty of each allocation row in a QC report.';

-- ------------------------------------------------------------------ the menu
--  Yarn: PI Handovers, Receive Yarn, QC Confirmation, Yarn Inventory.
--  Merchandise: Yarn PI (requirement, dyeing order, PI). Quality: Yarn QC.
--  The yarn screens the workflow does not use leave the menu — retired, not
--  deleted, so no role setting points at a row that has gone.

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, NULL, s.sort_order
FROM (
    SELECT 'yarn' AS module_key, '/yarn/pis' AS route, 'PI Handovers' AS screen_name, 10 AS sort_order
    UNION ALL SELECT 'yarn',        '/yarn/receipt',       'Receive Yarn',     20
    UNION ALL SELECT 'yarn',        '/yarn/inspection',    'QC Confirmation',  30
    UNION ALL SELECT 'yarn',        '/yarn/inventory',     'Yarn Inventory',   40
    UNION ALL SELECT 'merchandise', '/merchandise/yarn-pi', 'Yarn PI',         27
    UNION ALL SELECT 'quality',     '/quality/yarn',       'Yarn QC',          15
) AS s
JOIN modules m ON m.module_key = s.module_key
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), module_id = VALUES(module_id),
                        sort_order = VALUES(sort_order), is_active = 1;

UPDATE screens
   SET is_active = 0
 WHERE route IN ('/yarn/dashboard', '/yarn/po-list', '/yarn/swatch-card', '/yarn/report',
                 '/yarn/requisition', '/yarn/issue-to-knitting');

-- The merchandiser's yarn screen is closed to every role the PO list is
-- closed to, as 080 did for the consumption sheets.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT rs.role_id, s.screen_id, 0
FROM role_screens rs
JOIN screens po ON po.screen_id = rs.screen_id AND po.route = '/merchandise'
JOIN screens s ON s.route = '/merchandise/yarn-pi'
WHERE rs.is_allowed = 0
ON DUPLICATE KEY UPDATE is_allowed = 0;

SELECT route, screen_name, is_active FROM screens
 WHERE route LIKE '/yarn/%' OR route IN ('/merchandise/yarn-pi', '/quality/yarn')
 ORDER BY is_active DESC, route;
