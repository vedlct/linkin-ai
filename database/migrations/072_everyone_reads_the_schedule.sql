-- =============================================================================
--  Linkin AI ERP  ·  Migration 072  ·  Everyone Reads The Schedule
-- -----------------------------------------------------------------------------
--  The master schedule is the GM's workbook. The GM keeps it, and the factory
--  runs on what it says — so everybody needs to read it, and only the people
--  who keep it should be able to change it.
--
--  Until now it sat in the administration module, which only the administrator
--  opens. It becomes a module of its own:
--
--    - every role reads it: the spreadsheet itself, and the same sheets laid
--      out as tables
--    - the administrator and the GM write in it
--
--  As a module it is managed like every other, on Roles & Permissions: who may
--  read it, who may write in it, and which of its two screens each role sees.
--
--  The old screen under administration is retired; its address now leads to
--  the new one.
--
--  Depends  : 071
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO modules (module_key, module_name, base_route, sort_order, is_active)
VALUES ('schedule', 'Master Schedule', '/master-schedule', 3, 1)
ON DUPLICATE KEY UPDATE
    module_name = VALUES(module_name),
    base_route  = VALUES(base_route),
    is_active   = 1;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, NULL, s.sort_order
FROM modules m
JOIN (
    SELECT '/master-schedule' AS route, 'Master Schedule (Excel)' AS screen_name, 10 AS sort_order
    UNION ALL
    SELECT '/master-schedule/table', 'Master Schedule (Tables)', 20
) s
WHERE m.module_key = 'schedule'
ON DUPLICATE KEY UPDATE
    module_id   = VALUES(module_id),
    screen_name = VALUES(screen_name),
    sort_order  = VALUES(sort_order),
    is_active   = 1;

-- Every role reads it. The administrator and the GM write in it.
INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, r.role_code IN ('super_admin', 'gm_boss')
FROM roles r
JOIN modules m ON m.module_key = 'schedule'
ON DUPLICATE KEY UPDATE
    can_read  = 1,
    can_write = VALUES(can_write);

-- The screen under administration is retired, not deleted: nothing points at
-- it any more, and the history of who was allowed it is kept.
UPDATE screens SET is_active = 0 WHERE route = '/admin/master-schedule';

SELECT r.role_code,
       rm.can_read,
       rm.can_write
FROM role_modules rm
JOIN roles r   ON r.role_id = rm.role_id
JOIN modules m ON m.module_id = rm.module_id
WHERE m.module_key = 'schedule'
ORDER BY rm.can_write DESC, r.role_id;
