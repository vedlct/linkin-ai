-- =============================================================================
--  Linkin AI ERP  ·  Migration 062  ·  What Is Offered Is What Opens
-- -----------------------------------------------------------------------------
--  061 gave six more roles the right to read an order, because their own screens
--  are about orders. Reading a module opens every screen under it, though, and
--  for seven of those roles 061 then took the merchandising screens back off
--  them. Five were missed: the GM, management, the production manager, the
--  planners and the sample room.
--
--  The effect is not a leak — the screens refuse them when they arrive, and the
--  menu never offers them. It is worse than that in a quieter way: the session
--  hands those people thirteen screen addresses their own application will not
--  open, so anything reading that list (a menu, a link, a test) is told a
--  person may go somewhere they may not.
--
--  A screen a role is given must be a screen that opens. That is the rule this
--  restores, by hiding what those five were never meant to be offered.
--
--  Depends  : 061
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

-- The merchandising section: the GM, management, the planners, the production
-- manager and the sample room read the orders behind their own screens, and
-- have no business on merchandising's own eleven pages.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON s.module_id = (SELECT module_id FROM modules WHERE module_key = 'merchandise')
WHERE r.role_code IN ('gm_boss', 'management_user', 'production_user', 'planning_user', 'sample_user')
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);

-- The sample room reads the design module for a style's consumption; the design
-- team's own screens stay the design team's.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON s.module_id = (SELECT module_id FROM modules WHERE module_key = 'design')
WHERE r.role_code = 'sample_user'
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);
