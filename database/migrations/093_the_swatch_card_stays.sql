-- =============================================================================
--  Linkin AI ERP  ·  Migration 093  ·  The swatch card stays
-- -----------------------------------------------------------------------------
--  092 retired /yarn/swatch-card with the older yarn screens. Shade approval
--  is still the yarn controller's work, so the screen comes back to the yarn
--  menu, after Yarn Inventory. Nothing else changes.
--
--  Depends  : 092
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE screens
   SET is_active = 1, screen_name = 'Swatch Card', sort_order = 50
 WHERE route = '/yarn/swatch-card';

SELECT route, screen_name, is_active, sort_order FROM screens WHERE route = '/yarn/swatch-card';
