-- =============================================================================
--  Linkin AI ERP  ·  Migration 087  ·  Yarn And Design Keep Off The Schedule
-- -----------------------------------------------------------------------------
--  The yarn and design portals keep to their own work: the Master Schedule menu
--  is no longer shown to those roles, and the two read-only "Master Schedule"
--  screens 086 put inside the Yarn and Design menus are withdrawn. Retired, not
--  deleted, so no role's screen settings point at a row that has gone.
--
--  Depends  : 086
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE screens SET is_active = 0 WHERE route IN ('/yarn/schedule', '/design/schedule');

SELECT route, is_active FROM screens WHERE route IN ('/yarn/schedule', '/design/schedule');
