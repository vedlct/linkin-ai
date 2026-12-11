-- =============================================================================
--  Linkin AI ERP  ·  Migration 061  ·  Every Department Reads The Order
-- -----------------------------------------------------------------------------
--  Walking all sixteen roles through the screens each one is given turns up the
--  same refusal forty-two times: a department opens its own screen, the screen
--  asks for the orders it is about, and the server says 403.
--
--    Design      the consumption request, the submitted PO list, the dashboard
--    Yarn        the PO list, the swatch card, the requisition, the receipt
--    Store       receiving accessories, and inspecting them
--    Sourcing    the requirements a purchase is raised against
--    The floors  the knitting plan, the requisitions, the hand-overs
--    GM and Management  the planning board and the floor screens they watch
--
--  Reading an order needed the merchandise module, which only merchandising
--  holds. But an order is not merchandising's private paper — it is the thing
--  the whole factory works on. Design writes consumption against it, Yarn buys
--  for it, the store receives its trims, the floors knit it. Every one of them
--  was already given the screen; none of them could see what the screen is for.
--
--  The same refusal, once, for Commercial: opening a letter of credit means
--  reading the supplier invoice it covers, and that lives in sourcing.
--
--  Read only. Who may change an order does not move: that is still merchandising
--  (and the department whose workflow step it is, which 057 settled).
--
--  Depends  : 059
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, 0
FROM roles r
JOIN modules m ON m.module_key = IF(r.role_code = 'commercial_user', 'sourcing', 'merchandise')
WHERE r.role_code IN (
    'design_user', 'yarn_user', 'store_user', 'sourcing_user',
    'gm_boss', 'management_user',
    'knitting_user', 'linking_user', 'finishing_user',
    'commercial_user'
)
-- Nothing already granted is touched: a role that holds the module for writing
-- keeps that, and this adds the read the screens were missing.
ON DUPLICATE KEY UPDATE can_read = 1;


-- -----------------------------------------------------------------------------
--  The menu does not change
-- -----------------------------------------------------------------------------
--  A module opens every screen under it, so reading merchandise would put the
--  whole merchandising section in the yarn officer's menu — nine screens that
--  are not their work. The rows below keep each of them off those screens; what
--  they gain is the order behind their own.
--
--  Merchandising, the GM, management and the planners are left as they are:
--  those four are meant to see the section.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON s.screen_id IN (
    SELECT sc.screen_id FROM screens sc
    JOIN modules mo ON mo.module_id = sc.module_id
    WHERE mo.module_key = 'merchandise'
)
WHERE r.role_code IN (
    'design_user', 'yarn_user', 'store_user', 'sourcing_user',
    'knitting_user', 'linking_user', 'finishing_user'
)
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);

-- Commercial reads the sourcing module for the invoice behind a credit, and
-- has no business on the sourcing team's own screens.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON s.screen_id IN (
    SELECT sc.screen_id FROM screens sc
    JOIN modules mo ON mo.module_id = sc.module_id
    WHERE mo.module_key = 'sourcing'
)
WHERE r.role_code = 'commercial_user'
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);
