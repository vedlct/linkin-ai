-- =============================================================================
--  Linkin AI ERP  ·  Migration 089  ·  Reading A Buyer PO Moves To My PO
-- -----------------------------------------------------------------------------
--  A buyer PO is read on My PO now: Upload buyer PO lays the reading out as a
--  row of the sheet, or opens the full order form filled from it. The old
--  "Read a Buyer PO" page leaves the menu, and its address sends to My PO's
--  reader. The screen is retired, not deleted, so no role's settings point at
--  a row that has gone.
--
--  Depends  : 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE screens SET is_active = 0 WHERE route = '/merchandise/po-documents';

SELECT route, screen_name, is_active FROM screens WHERE route IN ('/merchandise/po-documents', '/merchandise/my-po');
