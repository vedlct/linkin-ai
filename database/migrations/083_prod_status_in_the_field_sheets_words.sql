-- =============================================================================
--  Linkin AI ERP  ·  Migration 083  ·  PROD STATUS In The Field Sheet's Words
-- -----------------------------------------------------------------------------
--  Order_Tracking_Field_Definitions.xlsx gives PROD STATUS three states —
--  PRODUCTION START, PRODUCTION ONGOING, PRODUCTION CLOSE — picked from a list,
--  with the day it happened. 082 offered the words already on the sheet
--  instead (RUNNING BW, CLOSE…). The form now offers the field sheet's; a cell
--  already written the old way is kept as it is.
--
--  ScheduleOrderRules reads both: CLOSE moves the order to completed, ONGOING
--  or RUNNING or START to knitting.
--
--  Depends  : 082
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Status","options":["PRODUCTION START","PRODUCTION ONGOING","PRODUCTION CLOSE"]},
         {"type":"date","label":"Date","write":"({d})"}
       ]}' AS JSON),
       help_text = 'Production start, ongoing or close, and the day.'
 WHERE field_key = 'production_status_note' AND buyer_id IS NULL AND company_id IS NULL;

SELECT field_key, JSON_EXTRACT(options, '$.compose[0].options') AS statuses
FROM po_field_definitions
WHERE field_key = 'production_status_note' AND buyer_id IS NULL AND company_id IS NULL;
