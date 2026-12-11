-- =============================================================================
--  Linkin AI ERP  ·  Migration 080  ·  Design Gives The Consumption
-- -----------------------------------------------------------------------------
--  An order sent to Design arrived there as a status and nothing else. Design
--  could see it was waiting, and move it on, but had no sheet to write what a
--  garment takes on — that sheet only existed when somebody raised one by hand
--  on the design screens, which nobody did, because the PO list's "Request
--  Consumption" never did.
--
--  From here an order sent to Design brings its consumption sheet with it.
--  This raises the sheet for every order already waiting with Design that has
--  none, so what is in Design's queue today can be answered today.
--
--  Merchandising, who asks for the sheet and approves it, could not open it:
--  it sat in the design menu. It now has a screen of its own for it.
--
--  And a sheet line says the yarn count — 2/32 Nm, 1/15 — beside the
--  material, because a knitter buys yarn by its count, and the material record
--  is the fibre, not the spinning.
--
--  Depends  : 079
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

ALTER TABLE design_consumption_items
    ADD COLUMN yarn_count VARCHAR(40) NULL COMMENT 'The yarn count, as the floor says it: 2/32 Nm, 1/15, 2/48' AFTER uom_id;

INSERT INTO design_consumption_requests (po_id, revision_no, is_current, status, requested_by, requested_at, remarks)
SELECT po.po_id, 1, 1, 'Draft', po.created_by, NOW(), 'Asked for when the order was sent to Design'
FROM purchase_orders po
JOIN po_statuses s ON s.status_id = po.status_id
WHERE s.status_code = 'SENT_TO_DESIGN'
  AND po.deleted_at IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM design_consumption_requests r WHERE r.po_id = po.po_id AND r.is_current = 1
  );

-- Merchandising reads and decides on the sheets from its own menu: the design
-- menu is Design's.
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/merchandise/consumption', 'Consumption Sheets', NULL, 25
FROM modules m
WHERE m.module_key = 'merchandise'
ON DUPLICATE KEY UPDATE
    module_id   = VALUES(module_id),
    screen_name = VALUES(screen_name),
    sort_order  = VALUES(sort_order),
    is_active   = 1;

-- My PO and the consumption sheets are merchandising's own screens: closed to
-- every role the PO list is closed to, as the PO list is.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT rs.role_id, s.screen_id, 0
FROM role_screens rs
JOIN screens po ON po.screen_id = rs.screen_id AND po.route = '/merchandise'
JOIN screens s ON s.route IN ('/merchandise/my-po', '/merchandise/consumption')
WHERE rs.is_allowed = 0
ON DUPLICATE KEY UPDATE is_allowed = 0;

SELECT COUNT(*) AS sheets_waiting_for_design FROM design_consumption_requests WHERE status = 'Draft' AND is_current = 1;
