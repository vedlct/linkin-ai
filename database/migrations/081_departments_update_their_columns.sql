-- =============================================================================
--  Linkin AI ERP  ·  Migration 081  ·  Departments Update Their Columns
-- -----------------------------------------------------------------------------
--  The PO list shows a Design, a Yarn and a Store block beside every order,
--  and on the client's orders they were blank. The yarn and store figures were
--  read only from supplier orders, delivery lots and inspections, which the
--  imported orders never had; the design totals were columns nobody filled.
--
--  Each department now keeps its own block of an order by hand, from its own
--  page: yarn says who is spinning it, when it lands, how the inspection went,
--  how much came and how much went to the floor; the store says the same of
--  the trims. Kept here, one row per order, and read by the PO list wherever
--  the department's own transactions say nothing.
--
--  Design gets a PO list of its own, as Yarn and the Store have.
--
--  Depends  : 080
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS po_material_progress (
    po_id                   BIGINT UNSIGNED NOT NULL,
    yarn_supplier           VARCHAR(150)    NULL,
    yarn_eta                DATE            NULL,
    yarn_inspection_status  VARCHAR(40)     NULL,
    yarn_inspection_date    DATE            NULL,
    yarn_received_kg        DECIMAL(14,3)   NULL,
    yarn_issued_kg          DECIMAL(14,3)   NULL,
    yarn_remarks            VARCHAR(500)    NULL,
    yarn_updated_by         BIGINT UNSIGNED NULL,
    yarn_updated_at         DATETIME        NULL,
    store_supplier          VARCHAR(150)    NULL,
    store_eta               DATE            NULL,
    store_inspection_status VARCHAR(40)     NULL,
    store_inspection_date   DATE            NULL,
    store_received_qty      DECIMAL(14,3)   NULL,
    store_issued_qty        DECIMAL(14,3)   NULL,
    store_remarks           VARCHAR(500)    NULL,
    store_updated_by        BIGINT UNSIGNED NULL,
    store_updated_at        DATETIME        NULL,
    design_updated_by       BIGINT UNSIGNED NULL,
    design_updated_at       DATETIME        NULL,
    PRIMARY KEY (po_id),
    CONSTRAINT fk_material_progress_po FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Each department''s own word on an order''s materials, kept by hand';

-- Design's own list of its orders, beside the consumption sheets.
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/design/po-list', 'PO List', NULL, 15
FROM modules m
WHERE m.module_key = 'design'
ON DUPLICATE KEY UPDATE
    module_id   = VALUES(module_id),
    screen_name = VALUES(screen_name),
    sort_order  = VALUES(sort_order),
    is_active   = 1;

-- Closed to every role the design dashboard is closed to.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT rs.role_id, s.screen_id, 0
FROM role_screens rs
JOIN screens d ON d.screen_id = rs.screen_id AND d.route = '/design/dashboard'
JOIN screens s ON s.route = '/design/po-list'
WHERE rs.is_allowed = 0
ON DUPLICATE KEY UPDATE is_allowed = 0;

SELECT COUNT(*) AS orders_with_progress FROM po_material_progress;
