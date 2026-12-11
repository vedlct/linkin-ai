-- =============================================================================
--  Linkin AI ERP  ·  Migration 082  ·  The Order Form Takes The Sheet As Choices
-- -----------------------------------------------------------------------------
--  Order_Tracking_Field_Definitions.xlsx says how each master schedule column
--  is filled in: which are dates, which are numbers, which are picked from a
--  list, and which are a status with dates and a comment beside it. Until now
--  every one of them was a plain box on the order form.
--
--  The sheet keeps its words. A column like TEN.YRN IN-HOUSE DT LOC is still
--  one cell of text — "IN-HOUSE (4TH MAY)", "ORDERED ETA 20TH SEP (REVISED)" —
--  so the GM's Excel and the two-way sync see what they always saw. What
--  changes is how the form fills it: a status, the dates and a comment are
--  picked, and the form writes the cell the way the GM writes it. The words
--  stay editable, for the cell that does not fit.
--
--    options = ["A","B"]                    pick one
--    options = {"compose": [parts…]}        build the cell from parts:
--        {"type":"choice","label":…,"options":[…],"multi":true,"joiner":"+"}
--        {"type":"date","label":…,"write":"ETA {d}"}        {d} = 4TH MAY
--        {"type":"flag","label":…,"write":"(REVISED)"}
--        {"type":"note","label":…,"write":", {v}"}
--    options = {"suggest_from":"schedule_buyer_label"}  pick from what the
--        orders already say, or type a new one
--
--  The lists are the words already on the sheet, most used first.
--
--  Depends  : 081
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

-- TEN.YRN IN-HOUSE DT LOC / IMP: a status, three dates, a comment.
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Status","options":["IN-HOUSE","PARTIALLY IN-HOUSE","ORDERED","NOT ORDERED","TBA"]},
         {"type":"date","label":"In-house date","write":"({d})"},
         {"type":"date","label":"ETA","write":"ETA {d}"},
         {"type":"flag","label":"ETA revised","write":"(REVISED)"},
         {"type":"date","label":"Balance ETA","write":"; BALANCE ETA {d}"},
         {"type":"note","label":"Comment","write":", {v}"}
       ]}' AS JSON),
       help_text = 'Pick the status and dates; the sheet gets e.g. IN-HOUSE (4TH MAY) or ORDERED ETA 20TH SEP.'
 WHERE field_key IN ('yarn_local_status', 'yarn_import_status') AND buyer_id IS NULL AND company_id IS NULL;

-- TEN. TRMS (SWING + PCKING) ETA DT: the items, a status, two dates, a comment.
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Items","multi":true,"joiner":"+","options":["SEWING ITEMS","PACKING ITEMS","TRIMS","POLY","CTN"]},
         {"type":"choice","label":"Status","options":["IN-HOUSE","PARTIALLY IN-HOUSE","ORDERED","PENDING","TBA"]},
         {"type":"date","label":"In-house date","write":"({d})"},
         {"type":"date","label":"ETA","write":"ETA {d}"},
         {"type":"flag","label":"ETA revised","write":"(REVISED)"},
         {"type":"note","label":"Comment","write":", {v}"}
       ]}' AS JSON),
       help_text = 'e.g. SEWING ITEMS ORDERED ETA 10TH OCT, or IN-HOUSE with the comment POLY+CTN PENDING.'
 WHERE field_key = 'trims_eta' AND buyer_id IS NULL AND company_id IS NULL;

-- ATTACHMENT (ZIPPER/BUTTON/BADGE/FABRIC)
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Attachments","multi":true,"joiner":"+","options":["ZIPPER","BUTTON","BADGE","FABRIC","DRAWSTRING","EYELET","NECK TAPE","LABEL","PATCH"]},
         {"type":"choice","label":"Status","options":["IN-HOUSE","PARTIALLY IN-HOUSE","ORDERED","TBA","N/A"]},
         {"type":"date","label":"In-house date","write":"({d})"},
         {"type":"date","label":"ETA","write":"ETA {d}"},
         {"type":"flag","label":"ETA revised","write":"(REVISED)"},
         {"type":"note","label":"Comment","write":", {v}"}
       ]}' AS JSON),
       help_text = 'e.g. BUTTON ETA 30TH OCT, or ZIPPER+BADGE IN-HOUSE.'
 WHERE field_key = 'attachment_note' AND buyer_id IS NULL AND company_id IS NULL;

-- NYL-SPAN/LUREX/NYL/ELASTIC: the yarns, a status, three dates, a comment.
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Yarn","multi":true,"joiner":"+","options":["NYLON-SPANDEX","NYLON","SPANDEX","LUREX","ELASTIC"]},
         {"type":"choice","label":"Status","options":["IN-HOUSE","PARTIALLY IN-HOUSE","ORDERED","FACTORY WILL ARRANGE","TBA"]},
         {"type":"date","label":"In-house date","write":"({d})"},
         {"type":"date","label":"ETA","write":"ETA {d}"},
         {"type":"flag","label":"ETA revised","write":"(REVISED)"},
         {"type":"date","label":"Balance ETA","write":"; BALANCE ETA {d}"},
         {"type":"note","label":"Comment","write":", {v}"}
       ]}' AS JSON),
       help_text = 'e.g. NYLON-SPANDEX IN-HOUSE, or FACTORY WILL ARRANGE.'
 WHERE field_key = 'elastic_note' AND buyer_id IS NULL AND company_id IS NULL;

-- PROD APPROVAL STATUS: the sample phases, a status, a date, a comment.
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Sample phase","multi":true,"joiner":"+","options":["PP","PPS","FFP","FIT","2ND FIT","3RD FIT","SIZE SET","TOP"]},
         {"type":"choice","label":"Status","options":["OK","NOT OK","RUNNING","SENT","WILL SEND","REPEAT","WAITING FOR YARN"]},
         {"type":"date","label":"Date","write":"({d})"},
         {"type":"note","label":"Comment","write":", {v}"}
       ]}' AS JSON),
       help_text = 'e.g. PP OK, FFP OK, PP SENT (4TH SEP), NOT OK.'
 WHERE field_key = 'pp_status' AND buyer_id IS NULL AND company_id IS NULL;

-- PROD STATUS: a status and the day it took.
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Status","options":["PRODUCTION START","RUNNING BW","RUNNING DS","CLOSE","PO NOT RCV"]},
         {"type":"date","label":"Date","write":"({d})"}
       ]}' AS JSON),
       help_text = 'Started, running (at BW or DS) or closed.'
 WHERE field_key = 'production_status_note' AND buyer_id IS NULL AND company_id IS NULL;

-- CRTFCTE: as many as the order needs.
UPDATE po_field_definitions
   SET options = CAST('{"compose":[
         {"type":"choice","label":"Certificates","multi":true,"joiner":"+","options":["OCS","GRS","RWS","GOTS","BCI","RCS","RAF","ECO","LENZING","FSC","OEKO-TEX"]}
       ]}' AS JSON),
       help_text = 'Pick every one that applies; the sheet gets e.g. OCS+GRS.'
 WHERE field_key = 'certificate' AND buyer_id IS NULL AND company_id IS NULL;

-- LOC / IMP: just the month.
UPDATE po_field_definitions
   SET options = CAST('["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"]' AS JSON)
 WHERE field_key IN ('yarn_local_month', 'yarn_import_month') AND buyer_id IS NULL AND company_id IS NULL;

-- BYR NAME: the buyer and merchandiser as the sheet already names them.
UPDATE po_field_definitions
   SET options = CAST('{"suggest_from":"schedule_buyer_label"}' AS JSON)
 WHERE field_key = 'schedule_buyer_label' AND buyer_id IS NULL AND company_id IS NULL;

SELECT field_key, label, JSON_TYPE(options) AS kind
FROM po_field_definitions
WHERE buyer_id IS NULL AND company_id IS NULL AND options IS NOT NULL
ORDER BY sort_order;
