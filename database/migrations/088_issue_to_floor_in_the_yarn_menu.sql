-- =============================================================================
--  Linkin AI ERP  ·  Migration 088  ·  Issue To Floor In The Yarn Menu
-- -----------------------------------------------------------------------------
--  Yarn's "Issue to Floor" screen — where yarn leaves the store for the
--  knitting floor — was never put in the screen catalogue, so a yarn user, who
--  is kept to their screens, never saw it in the menu. It is added after
--  Receive Yarn, where the flow puts it.
--
--  Depends  : 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/yarn/issue-to-knitting', 'Issue to Floor', NULL, 90
FROM modules m WHERE m.module_key = 'yarn'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), is_active = 1, sort_order = VALUES(sort_order);

SELECT route, screen_name, is_active FROM screens WHERE route = '/yarn/issue-to-knitting';
