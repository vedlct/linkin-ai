-- =============================================================================
--  Linkin AI ERP  ·  Migration 090  ·  The Schedule Tables View Goes
-- -----------------------------------------------------------------------------
--  The master schedule is read as the spreadsheet. "Master Schedule (Tables)"
--  leaves the menu and its address sends to the spreadsheet; the screen is
--  retired, not deleted, so no role's settings point at a row that has gone.
--
--  Depends  : 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE screens SET is_active = 0 WHERE route = '/master-schedule/table';
UPDATE screens SET screen_name = 'Master Schedule' WHERE route = '/master-schedule';

SELECT route, screen_name, is_active FROM screens WHERE route LIKE '/master-schedule%';
