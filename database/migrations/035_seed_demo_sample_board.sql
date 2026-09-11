-- =============================================================================
--  Linkin AI ERP  ·  Migration 035  ·  Demo Data — Sample Status Board
-- -----------------------------------------------------------------------------
--  DEMO DATA. Excluded from the production installer.
--
--  Migration 033 built the sample status board; nothing in the demo data ever
--  raised a sample round, so the screen installed empty and could not be shown
--  to anyone. This seeds one working board modelled on the client's own
--  workbook: several brands under one buyer, a second buyer with no brand at
--  all, and every state the sheets actually carry —
--
--      · in-house yarn and trims, on time
--      · yarn promised for a date, which is not the same as yarn in the store
--      · past its ex-factory date with nothing received  → overdue
--      · received after the date it was due              → delayed submission
--      · approved, and rejected with the reason in the merchandiser's words
--      · a second round opened because the first was rejected
--      · a fire-urgent sample with the reason it is urgent
--
--  Dates are relative to the day of install, so the board demonstrates overdue
--  and delayed work whenever it is installed rather than only in July 2026.
--
--  Depends  : 032, 033, 034
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  Styles for the board. Named the way the buyer's own sheets name them.
-- -----------------------------------------------------------------------------
INSERT INTO styles (company_id, style_no, style_name, buyer_id, season_id, gauge_id, quality, created_by)
SELECT 1, x.style_no, x.style_name, b.buyer_id, se.season_id, g.gauge_id, x.quality, u.user_id
  FROM (
      SELECT 'VMTAMMY-LS-ONECK'  AS style_no, 'VMTammy LS O-Neck Cardigan'      AS style_name, '100% Acrylic'          AS quality, '12GG' AS gauge UNION ALL
      SELECT 'VMKEIRA-LS-BOAT',       'VMKeira LS Boatneck Pullover',           '50% Wool 50% Acrylic', '7GG'  UNION ALL
      SELECT 'VMSALLY-24-POLO',       'VMSally 2/4 Poloneck Pullover',          '100% Acrylic',         '12GG' UNION ALL
      SELECT 'JJXX-ALVA-CREW',        'JJXX Alva Knit Crew Neck',               '80% Cotton 20% Nylon', '14GG' UNION ALL
      SELECT 'JJXX-MILA-CARDI',       'JJXX Mila Button Cardigan',              '100% Cotton',          '12GG' UNION ALL
      SELECT 'ONLY-RD-JAN-11',        'Only R&D January 11 — Leopard Cardigan', '70% Acrylic 30% Wool', '5GG'  UNION ALL
      SELECT 'ONLY-RD-JAN-16',        'Only R&D January 16 — Cable Vest',       '100% Acrylic',         '3GG'  UNION ALL
      SELECT 'LB-CHALECO-02',         'Lane Bryant Chaleco Vest',               '100% Acrylic',         '7GG'
  ) x
  JOIN buyers  b  ON b.buyer_code  = 'BST-JJ'
  JOIN seasons se ON se.season_code = 'AW26'
  JOIN gauges  g  ON g.gauge_code   = x.gauge
  JOIN users   u  ON u.email        = 'merch@linkin.ai'
 WHERE NOT EXISTS (SELECT 1 FROM styles s WHERE s.style_no = x.style_no);

-- The Lane Bryant vest belongs to the other buyer — it is what gives the board
-- a second sheet cut by buyer rather than by brand.
UPDATE styles s
  JOIN buyers b ON b.buyer_code = 'MGF-LB'
   SET s.buyer_id = b.buyer_id
 WHERE s.style_no = 'LB-CHALECO-02';


-- -----------------------------------------------------------------------------
--  The board itself. One row per sample, as the sheets are typed.
-- -----------------------------------------------------------------------------
INSERT INTO sample_rounds
       (company_id, buyer_id, brand, merchandiser_id, merchandiser_name, designer_name,
        style_id, season_id, round_number, sample_name, sample_type_id, sample_qty,
        yarn_position, yarn_in_house, trims_position, trims_in_house,
        required_by_date, received_date, submitted_date,
        priority, priority_note, merchandiser_comment, remarks, status, created_by)
SELECT 1,
       st.buyer_id,
       x.brand,
       -- Half the board is owned by a user, half only by a typed name. Both are
       -- real: an imported sheet names people who have no login, and a demo
       -- that showed only one of the two would hide how the board copes.
       IF(x.brand = 'VEROMODA', u.user_id, NULL),
       x.merchandiser,
       x.designer,
       st.style_id,
       st.season_id,
       x.round_number,
       x.sample_name,
       (SELECT sample_type_id FROM sample_types WHERE type_code = x.type_code),
       x.qty,
       x.yarn_position,
       x.yarn_in_house,
       x.trims_position,
       x.trims_in_house,
       CURDATE() + INTERVAL x.required_in_days DAY,
       IF(x.received_in_days IS NULL, NULL, CURDATE() + INTERVAL x.received_in_days DAY),
       IF(x.received_in_days IS NULL, NULL, CURDATE() + INTERVAL x.received_in_days DAY),
       x.priority,
       x.priority_note,
       x.merchandiser_comment,
       x.remarks,
       x.status,
       u.user_id
  FROM (
      -- brand, style, round, sample name, type, qty, yarn, in-house, trims, in-house,
      -- required (days from today), received (days from today or NULL), priority, note,
      -- merchandiser comment, remarks, status, merchandiser, designer
      SELECT 'VEROMODA' AS brand, 'VMTAMMY-LS-ONECK' AS style_no, 1 AS round_number,
             'MEETING SAMPLE (SMS) + WAREHOUSE SAMPLE' AS sample_name, 'SMS' AS type_code, 58 AS qty,
             'IN-HOUSE' AS yarn_position, 1 AS yarn_in_house, 'IN-HOUSE' AS trims_position, 1 AS trims_in_house,
             -21 AS required_in_days, -21 AS received_in_days,
             'Normal' AS priority, NULL AS priority_note,
             'OKAY' AS merchandiser_comment, 'SENT TO BUYER' AS remarks, 'Approved' AS status,
             'SHAZAL/MAHFUZ' AS merchandiser, 'Mr.Tofiz' AS designer
      UNION ALL SELECT 'VEROMODA', 'VMKEIRA-LS-BOAT', 1,
             'PP SAMPLE', 'PP', 4,
             'ONE COLOUR DUE, WILL IN-HOUSE IN A WEEK', 0, 'IN-HOUSE', 1,
             -6, -3,
             'High', NULL,
             'BUYER SOME MEASUREMENT CHANGE', 'SENT TO BUYER; WAITING FOR COMMENTS', 'Submitted',
             'SHAZAL/MAHFUZ', 'Mr.Tofiz'
      UNION ALL SELECT 'VEROMODA', 'VMSALLY-24-POLO', 1,
             '1ST FIT SAMPLE', 'FIT', 2,
             'IN-HOUSE', 1, 'IN-HOUSE', 1,
             -12, -10,
             'Normal', NULL,
             'REJECT SAMPLE — FRONT LENGTH FROM HSP 2.5 CM OVER TOLERANCE', 'REMAKE IN PROGRESS', 'Rejected',
             'SHAZAL/MAHFUZ', 'Mr.Tofiz'
      UNION ALL SELECT 'VEROMODA', 'VMSALLY-24-POLO', 2,
             '2ND FIT SAMPLE', 'FIT', 2,
             'IN-HOUSE', 1, 'IN-HOUSE', 1,
             4, NULL,
             'Urgent', 'Buyer meeting — sample needed before the fit session',
             NULL, 'REMAKING AFTER MEASUREMENT COMMENTS', 'In Development',
             'SHAZAL/MAHFUZ', 'Mr.Tofiz'
      UNION ALL SELECT 'JJXX', 'JJXX-ALVA-CREW', 1,
             'PP SAMPLE (3 COMBO)', 'PP', 6,
             'IN-HOUSE', 1, 'IN-HOUSE', 1,
             -4, NULL,
             'Fire Urgent', 'Actual button received; buyer needs the sample this week',
             NULL, 'YET TO BE SENT — MAKING IN PROGRESS', 'In Development',
             'EMDADUL HOQUE', 'Mr.Haris'
      UNION ALL SELECT 'JJXX', 'JJXX-MILA-CARDI', 1,
             'SIZE SET', 'SIZE_SET', 5,
             'YARN WILL IN-HOUSE IN TEN DAYS', 0, 'WILL BE ORDERED', 0,
             16, NULL,
             'Normal', NULL,
             NULL, 'WAITING FOR YARN', 'Planned',
             'EMDADUL HOQUE', 'Mr.Haris'
      UNION ALL SELECT 'ONLY', 'ONLY-RD-JAN-11', 1,
             'DEVELOPMENT', 'DEVELOPMENT', 2,
             'IN-HOUSE', 1, 'IN-HOUSE', 1,
             -30, -24,
             'Normal', NULL,
             'OKAY', 'ALREADY SENT TO BUYER', 'Approved',
             'MOMINUL/UZZAL', 'ASIT'
      UNION ALL SELECT 'ONLY', 'ONLY-RD-JAN-16', 1,
             'DEVELOPMENT', 'DEVELOPMENT', 2,
             'IN-HOUSE', 1, 'IN-HOUSE', 1,
             -8, -2,
             'Normal', NULL,
             'OKAY AFTER REMAKING THE SAMPLE', 'SENT TO BUYER LATE — YARN CAME LATE', 'Submitted',
             'MOMINUL/UZZAL', 'DELWAR'
      UNION ALL SELECT NULL, 'LB-CHALECO-02', 1,
             'SIZE SET CUM PP', 'SIZE_SET', 5,
             'IN-HOUSE EXCEPT ONE COLOUR', 0, 'IN-HOUSE', 1,
             7, NULL,
             'High', 'Shipment window is tight; nothing may slip',
             NULL, 'MAKING IN PROGRESS', 'In Development',
             'EMDADUL HOQUE', 'MR.TARA'
  ) x
  JOIN styles st ON st.style_no = x.style_no
  JOIN users  u  ON u.email     = 'merch@linkin.ai'
 WHERE NOT EXISTS (
        SELECT 1 FROM sample_rounds sr
         WHERE sr.company_id = 1 AND sr.style_id = st.style_id AND sr.round_number = x.round_number
      );


-- -----------------------------------------------------------------------------
--  The buyer's verdicts.
--
--  The round ids are read into variables first and the rows written with plain
--  VALUES. An INSERT ... SELECT would not work here: the trigger on
--  sample_approvals updates sample_rounds, and MySQL forbids a trigger from
--  writing a table the statement that fired it is reading (error 1442).
--
--  INSERT IGNORE rather than a NOT EXISTS guard, for the same reason — the
--  unique key on sample_round_id already makes a second run a no-op.
-- -----------------------------------------------------------------------------
SET @round_tammy = (SELECT sr.sample_round_id FROM sample_rounds sr
                      JOIN styles st ON st.style_id = sr.style_id
                     WHERE st.style_no = 'VMTAMMY-LS-ONECK' AND sr.round_number = 1 AND sr.company_id = 1);
SET @round_only  = (SELECT sr.sample_round_id FROM sample_rounds sr
                      JOIN styles st ON st.style_id = sr.style_id
                     WHERE st.style_no = 'ONLY-RD-JAN-11' AND sr.round_number = 1 AND sr.company_id = 1);
SET @round_fit_1 = (SELECT sr.sample_round_id FROM sample_rounds sr
                      JOIN styles st ON st.style_id = sr.style_id
                     WHERE st.style_no = 'VMSALLY-24-POLO' AND sr.round_number = 1 AND sr.company_id = 1);
SET @round_fit_2 = (SELECT sr.sample_round_id FROM sample_rounds sr
                      JOIN styles st ON st.style_id = sr.style_id
                     WHERE st.style_no = 'VMSALLY-24-POLO' AND sr.round_number = 2 AND sr.company_id = 1);
SET @merch_user  = (SELECT user_id FROM users WHERE email = 'merch@linkin.ai');

INSERT IGNORE INTO sample_approvals
       (sample_round_id, decision, decision_date, buyer_reference, remarks, next_round_id, recorded_by)
VALUES (@round_tammy, 'Approved', CURDATE() - INTERVAL 19 DAY, 'ECI comments 12 Jun',
        NULL, NULL, @merch_user),
       (@round_only,  'Approved', CURDATE() - INTERVAL 22 DAY, 'Only development meeting',
        NULL, NULL, @merch_user),
       (@round_fit_1, 'Rejected', CURDATE() - INTERVAL 9 DAY, 'Fit comments 2nd round',
        'Front length from HSP 2.5 cm over the 1 cm tolerance. Remake and resubmit.',
        @round_fit_2, @merch_user);

-- The VeroModa sheet is run by a designer who has a login, so those rows carry
-- a real user. The rest keep only the typed name — which is the other half of
-- how the board works, and worth being able to see on a demo.
UPDATE sample_rounds sr
  JOIN users d ON d.email = 'design@linkin.ai'
   SET sr.designer_id = d.user_id
 WHERE sr.company_id = 1
   AND sr.brand = 'VEROMODA'
   AND sr.designer_id IS NULL;

-- The rejected fit sample's second round supersedes the first. A rejection is
-- the start of the next sample, and the board should read that way.
UPDATE sample_rounds
   SET previous_round_id = @round_fit_1
 WHERE sample_round_id = @round_fit_2
   AND previous_round_id IS NULL;
