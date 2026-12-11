-- =============================================================================
--  Linkin AI ERP  ·  Migration 074  ·  Every Column Of The Sheet On The Form
-- -----------------------------------------------------------------------------
--  073 put the master schedule's columns on the order form. Five of the sheet's
--  facts were still missing from it, or on it but kept somewhere the sheet
--  could not see:
--
--    BYR NAME     the sheet's own words for who the order is for — ONLY- UZZAL,
--                 the brand and then the merchandiser
--    TTL MIN      the minutes the order books, quantity times minutes a piece;
--                 shown, not typed, because the database works it out
--    Brand        on the form, but kept beside the order as loose text rather
--                 than as the brand the order is placed under
--    Factory      on the form as loose text; on the sheet it is DSIL ORD'S, and
--                 it decides which of the two companies the order belongs to
--    Order type   on the form as loose text, on the order as BULK or SAMPLE
--
--  Each is pointed at the place the sheet reads it from, so the form and the
--  sheet show one value.
--
--  Depends  : 073
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE po_field_definitions
   SET maps_to_column = 'brand',
       help_text = 'One of the buyer''s brands — CELIO, JJXX, BONOBO. On the sheet it starts BYR NAME.'
 WHERE field_key = 'brand' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET maps_to_column = 'factory',
       options = CAST('["BWSL","DSIL"]' AS JSON),
       help_text = 'DSIL ORD''S on the sheet. Moving an order to the other factory moves it to that company.'
 WHERE field_key = 'factory' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET maps_to_column = 'order_type',
       options = CAST('["BULK","SAMPLE"]' AS JSON)
 WHERE field_key = 'order_type' AND buyer_id IS NULL AND company_id IS NULL;

INSERT INTO po_field_definitions
       (field_key, label, section, data_type, is_core, is_required, is_line_field,
        is_active, sort_order, maps_to_column, help_text)
SELECT f.field_key, f.label, 'schedule', f.data_type, 0, 0, 0, 1, f.sort_order, f.maps_to_column, f.help_text
FROM (
    SELECT 'schedule_buyer_label' AS field_key, 'BYR NAME' AS label, 'text' AS data_type, 698 AS sort_order,
           'schedule_buyer_label' AS maps_to_column,
           'As the sheet writes it: the brand, a dash, the merchandiser — ONLY- UZZAL. A known brand sets the buyer too.' AS help_text
    UNION ALL SELECT 'total_minutes', 'TTL MIN- ORD/STYLE', 'number', 782, 'total_minutes',
           'Worked out: ORDER QTY times SMPL/COSTING MIN. Change either of those to change it.'
) f
WHERE NOT EXISTS (
    SELECT 1 FROM po_field_definitions d
     WHERE d.field_key = f.field_key AND d.buyer_id IS NULL AND d.company_id IS NULL
);

SELECT field_key, label, section, maps_to_column, options
FROM po_field_definitions
WHERE field_key IN ('brand', 'factory', 'order_type', 'schedule_buyer_label', 'total_minutes')
  AND buyer_id IS NULL AND company_id IS NULL;
