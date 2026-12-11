-- =============================================================================
--  Linkin AI ERP  ·  Migration 086  ·  The Master Schedule For Yarn And Design
-- -----------------------------------------------------------------------------
--  Yarn and Design each get a screen that reads the GM's master schedule:
--  every open order with its yarn columns (TEN. YRN IN-HOUSE LOC / IMP, the
--  YARN ETA sheets) or its approval columns (PROD APPROVAL STATUS, costing
--  minutes). A screen has to be in this catalogue for a role that is kept to
--  its screens to see it in the menu. Read only; nothing else changes.
--
--  Depends  : 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, NULL, s.sort_order
FROM (
    SELECT 'yarn' AS module_key, '/yarn/schedule' AS route, 'Master Schedule' AS screen_name, 15 AS sort_order
    UNION ALL SELECT 'design', '/design/schedule', 'Master Schedule', 12
) AS s
JOIN modules m ON m.module_key = s.module_key
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), module_id = VALUES(module_id), sort_order = VALUES(sort_order);

SELECT route, screen_name, sort_order FROM screens WHERE route IN ('/yarn/schedule', '/design/schedule');
