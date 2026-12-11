-- =============================================================================
--  Linkin AI ERP  ·  Migration 073  ·  The Order Form Carries The Schedule
-- -----------------------------------------------------------------------------
--  The GM keeps the master schedule, and every row of it is an order. Until
--  now the order form knew nothing of most of the sheet: a merchandiser could
--  change the quantity and the remarks, but not the proposed inspection date,
--  where the yarn stands, the trims, the production status — the things the GM
--  writes on the sheet every day. Two places, and only one of them could say
--  what the order's yarn was doing.
--
--  They are fields of the same order, so they belong on the same form. Every
--  column of the month sheet becomes a field of the order form, in a section of
--  its own, written to the very column the sheet writes to. Change it on the
--  form and the sheet shows it; change it on the sheet and the form shows it.
--
--  Two fields the form already had were kept somewhere the sheet could not
--  see, and are pointed at the sheet's columns: the gauge, and the yarn
--  composition.
--
--  Depends  : 072
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

-- The form's gauge and composition are the sheet's GG and YARN COMPOSITION.
UPDATE po_field_definitions
   SET maps_to_column = 'gauge'
 WHERE field_key = 'gauge' AND buyer_id IS NULL AND company_id IS NULL;

UPDATE po_field_definitions
   SET maps_to_column = 'schedule_yarn_composition'
 WHERE field_key = 'composition' AND buyer_id IS NULL AND company_id IS NULL;

-- The GM's sheet has no price and, for some rows, no ship date: an order kept
-- on it has neither until commercial and the buyer settle them. A form that
-- refuses to save without them is a form nobody can use on those orders, so
-- they are asked for rather than demanded.
UPDATE po_field_definitions
   SET is_required = 0
 WHERE field_key IN ('unit_price', 'delivery_date') AND buyer_id IS NULL AND company_id IS NULL;

-- Every other column of the month sheet, as a field of the order, under the
-- heading the sheet gives it.
INSERT INTO po_field_definitions
       (field_key, label, section, data_type, is_core, is_required, is_line_field,
        is_active, sort_order, maps_to_column, options, help_text)
SELECT f.field_key, f.label, 'schedule', f.data_type, 0, 0, 0, 1, f.sort_order, f.maps_to_column,
       CASE WHEN f.options IS NULL THEN NULL ELSE CAST(f.options AS JSON) END, f.help_text
FROM (
    SELECT 'schedule_month' AS field_key, 'Schedule month' AS label, 'date' AS data_type, 700 AS sort_order,
           'schedule_month' AS maps_to_column, NULL AS options,
           'Which month sheet of the master schedule the order sits on. Any day in the month will do.' AS help_text
    UNION ALL SELECT 'inspection_date', 'PRPSED INSP DT', 'date', 705, 'inspection_date', NULL,
           'Proposed inspection date. Also becomes the delivery date, unless that has been set by hand.'
    UNION ALL SELECT 'yarn_local_status', 'TEN.YRN IN-HOUSE DT LOC', 'text', 710, 'yarn_local_status', NULL,
           'Local yarn: IN-HOUSE, or when it is due — ORDERED ETA 15TH SEP.'
    UNION ALL SELECT 'yarn_import_status', 'TEN YRN IN-HOUSE DT IMP', 'text', 715, 'yarn_import_status', NULL,
           'Imported yarn: IN-HOUSE, or when it is due.'
    UNION ALL SELECT 'linking_yarn_status', 'LINKING YRN STATUS', 'text', 720, 'linking_yarn_status', NULL, NULL
    UNION ALL SELECT 'trims_eta', 'TEN. TRMS(SWING+PCKING) ETA DT', 'text', 725, 'trims_eta', NULL, NULL
    UNION ALL SELECT 'attachment_note', 'ATTACHMENT (ZIPPER/BUTTON/BADGE/FABRIC)', 'text', 730, 'attachment_note', NULL, NULL
    UNION ALL SELECT 'elastic_note', 'NYL-SPAN/LUREX/NYL/ELASTIC', 'text', 735, 'elastic_note', NULL, NULL
    UNION ALL SELECT 'pp_status', 'PROD APPROVAL STATUS', 'text', 740, 'pp_status', NULL, NULL
    UNION ALL SELECT 'production_status_note', 'PROD STATUS', 'text', 745, 'production_status_note', NULL,
           'RUNNING moves the order on to knitting, CLOSE to completed. It never moves an order back.'
    UNION ALL SELECT 'projected_local_start', 'PROJECTED LOC YRN PROD. STRT APPX', 'date', 750, 'projected_local_start', NULL, NULL
    UNION ALL SELECT 'projected_import_start', 'PROJECTED IMP YRN PROD. STRT APPX', 'date', 755, 'projected_import_start', NULL, NULL
    UNION ALL SELECT 'lead_time_local_days', 'LT FOR LOC YRN', 'number', 760, 'lead_time_local_days', NULL, 'Days.'
    UNION ALL SELECT 'lead_time_import_days', 'LT FOR IMP YRN', 'number', 765, 'lead_time_import_days', NULL, 'Days.'
    UNION ALL SELECT 'style_details', 'STYLE DETAILS', 'text', 770, 'item_name_code', NULL, NULL
    UNION ALL SELECT 'certificate', 'CRTFCTE', 'text', 775, 'certificate', NULL, 'OCS, BCI, GRS…'
    UNION ALL SELECT 'costing_minutes', 'SMPL/COSTING MIN', 'number', 780, 'costing_minutes', NULL,
           'Minutes a garment takes. TTL MIN on the sheet is this times the quantity.'
    UNION ALL SELECT 'yarn_local_month', 'LOC', 'text', 785, 'yarn_local_month', NULL, 'The month the local yarn is planned for: JAN, FEB…'
    UNION ALL SELECT 'yarn_import_month', 'IMP', 'text', 790, 'yarn_import_month', NULL, 'The month the imported yarn is planned for.'
    UNION ALL SELECT 'merchandiser_name', 'Merchandiser', 'text', 795, 'merchandiser_name', NULL,
           'The name after the dash in BYR NAME — ONLY- UZZAL.'
    UNION ALL SELECT 'schedule_highlight', 'Schedule colour', 'text', 800, 'schedule_highlight',
           '["follow-up","pre-booking","new-insert","amendment"]',
           'The colour of the row on the sheet. Red (cancelled) follows the order being cancelled.'
    UNION ALL SELECT 'schedule_awareness', 'Red lettering', 'text', 805, 'schedule_awareness', '["Yes","No"]',
           'Read this row before acting on it.'
) f
WHERE NOT EXISTS (
    SELECT 1 FROM po_field_definitions d
     WHERE d.field_key = f.field_key AND d.buyer_id IS NULL AND d.company_id IS NULL
);

SELECT section, COUNT(*) AS fields, SUM(maps_to_column IS NOT NULL) AS kept_on_the_order
FROM po_field_definitions
WHERE buyer_id IS NULL AND company_id IS NULL AND is_active = 1
GROUP BY section
ORDER BY MIN(sort_order);
