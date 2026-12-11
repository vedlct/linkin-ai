-- =============================================================================
--  Linkin AI ERP  ·  Migration 076  ·  My PO
-- -----------------------------------------------------------------------------
--  A merchandiser answers for their own orders and reads the GM's master
--  schedule for them — a year of sheets with every merchandiser's rows on them,
--  where their own are a few in each month.
--
--  My PO is the same schedule cut down to one person: their orders, month by
--  month, laid out as the sheet lays them out. An order is theirs when BYR NAME
--  names them — ONLY- UZZAL is Uzzal's, SHAFIQ/MIZAN is both Shafiq's and
--  Mizan's — or when they raised it.
--
--  Depends  : 075
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/merchandise/my-po', 'My PO', NULL, 15
FROM modules m
WHERE m.module_key = 'merchandise'
ON DUPLICATE KEY UPDATE
    module_id   = VALUES(module_id),
    screen_name = VALUES(screen_name),
    sort_order  = VALUES(sort_order),
    is_active   = 1;

SELECT route, screen_name, sort_order FROM screens WHERE route = '/merchandise/my-po';
