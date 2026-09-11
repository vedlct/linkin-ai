-- =============================================================================
--  Linkin AI ERP  ·  Migration 041  ·  Demo Data — Dated Journeys
-- -----------------------------------------------------------------------------
--  DEMO DATA. Excluded from the production installer.
--
--  The four demonstration purchase orders were all sitting at Created with a
--  single history row apiece, which is what an order looks like on the day it is
--  raised and not what one looks like ever again. Shown to somebody, it proved
--  the screen drew a status; it proved nothing about tracking one.
--
--  This walks them through the workflow the factory actually runs, on dates that
--  make sense against their own delivery dates, so the trail reads as a season:
--
--    · one order shipped, its whole journey behind it
--    · one in knitting, the sampling long settled
--    · one waiting on yarn, which is where orders sit longest
--    · one just released to design, a week old
--
--  Every row is dated backwards from today, so a demonstration given in any
--  month reads as the current season rather than as a fixed history that ages.
--
--  Depends  : 032, 038, 040
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


SET @merch    = (SELECT user_id FROM users WHERE email = 'merch@linkin.ai');
SET @design   = (SELECT user_id FROM users WHERE email = 'design@linkin.ai');
SET @admin    = (SELECT user_id FROM users WHERE email = 'admin@linkin.ai');

-- The four demonstration orders, oldest first.
SET @po1 = (SELECT po_id FROM purchase_orders ORDER BY po_id LIMIT 1);
SET @po2 = (SELECT po_id FROM purchase_orders ORDER BY po_id LIMIT 1 OFFSET 1);
SET @po3 = (SELECT po_id FROM purchase_orders ORDER BY po_id LIMIT 1 OFFSET 2);
SET @po4 = (SELECT po_id FROM purchase_orders ORDER BY po_id LIMIT 1 OFFSET 3);

SET @s_draft   = (SELECT status_id FROM po_statuses WHERE status_code = 'DRAFT');
SET @s_created = (SELECT status_id FROM po_statuses WHERE status_code = 'CREATED');
SET @s_design  = (SELECT status_id FROM po_statuses WHERE status_code = 'SENT_TO_DESIGN');
SET @s_dcomp   = (SELECT status_id FROM po_statuses WHERE status_code = 'DESIGN_COMPLETED');
SET @s_yarn    = (SELECT status_id FROM po_statuses WHERE status_code = 'SENT_TO_YARN');
SET @s_yproc   = (SELECT status_id FROM po_statuses WHERE status_code = 'YARN_PROCESSING');
SET @s_yready  = (SELECT status_id FROM po_statuses WHERE status_code = 'YARN_READY');
SET @s_store   = (SELECT status_id FROM po_statuses WHERE status_code = 'SENT_TO_STORE');
SET @s_sready  = (SELECT status_id FROM po_statuses WHERE status_code = 'STORE_READY');
SET @s_knit    = (SELECT status_id FROM po_statuses WHERE status_code = 'SENT_TO_KNITTING');
SET @s_kprog   = (SELECT status_id FROM po_statuses WHERE status_code = 'KNITTING_IN_PROGRESS');
SET @s_kdone   = (SELECT status_id FROM po_statuses WHERE status_code = 'KNITTING_COMPLETED');
SET @s_link    = (SELECT status_id FROM po_statuses WHERE status_code = 'SENT_TO_LINKING');
SET @s_ldone   = (SELECT status_id FROM po_statuses WHERE status_code = 'LINKING_COMPLETED');
SET @s_finish  = (SELECT status_id FROM po_statuses WHERE status_code = 'SENT_TO_FINISHING');
SET @s_ship    = (SELECT status_id FROM po_statuses WHERE status_code = 'READY_TO_SHIP');
SET @s_done    = (SELECT status_id FROM po_statuses WHERE status_code = 'COMPLETED');


-- -----------------------------------------------------------------------------
--  The journeys
--
--  The history is written first and the order's own status set to match at the
--  end, so the two agree. Written directly rather than through
--  sp_advance_po_status because that procedure stamps NOW() — which is right for
--  a move happening today and useless for laying down a season that already
--  happened.
-- -----------------------------------------------------------------------------
-- The order's own status is set first, and the trail cleared afterwards.
--
-- Setting the status trips the trigger that records status changes, which is
-- exactly what it is for — but it stamps today, and a demonstration order that
-- jumps from Store Ready to Completed this afternoon reads as a bug. Both that
-- row and the single "Order created" row the earlier seed left behind are
-- cleared, and the journey below is written in their place.
UPDATE purchase_orders SET status_id = @s_done   WHERE po_id = @po1;
UPDATE purchase_orders SET status_id = @s_kprog  WHERE po_id = @po2;
UPDATE purchase_orders SET status_id = @s_yproc  WHERE po_id = @po3;
UPDATE purchase_orders SET status_id = @s_design WHERE po_id = @po4;

DELETE FROM po_workflow_history WHERE po_id IN (@po1, @po2, @po3, @po4);


INSERT INTO po_workflow_history
       (po_id, from_status_id, to_status_id, changed_by, changed_at, duration_seconds, remarks) VALUES
    -- PO 1 — shipped. Ninety-four days from draft to completion.
    (@po1, NULL,       @s_draft,   @merch,  NOW() - INTERVAL 94 DAY, NULL, 'Order sheet received from the buyer'),
    (@po1, @s_draft,   @s_created, @merch,  NOW() - INTERVAL 92 DAY, 172800, 'Quantities and price confirmed'),
    (@po1, @s_created, @s_design,  @merch,  NOW() - INTERVAL 90 DAY, 172800, 'Released to Design for consumption'),
    (@po1, @s_design,  @s_dcomp,   @design, NOW() - INTERVAL 83 DAY, 604800, 'Consumption sheet approved'),
    (@po1, @s_dcomp,   @s_yarn,    @merch,  NOW() - INTERVAL 82 DAY, 86400, 'Yarn requirement raised'),
    (@po1, @s_yarn,    @s_yproc,   @merch,  NOW() - INTERVAL 74 DAY, 691200, 'Supplier confirmed, dyeing started'),
    (@po1, @s_yproc,   @s_yready,  @merch,  NOW() - INTERVAL 58 DAY, 1382400, 'Yarn in house, lab dips approved'),
    (@po1, @s_yready,  @s_store,   @merch,  NOW() - INTERVAL 57 DAY, 86400, 'Trims and accessories to store'),
    (@po1, @s_store,   @s_sready,  @merch,  NOW() - INTERVAL 52 DAY, 432000, 'Store complete'),
    (@po1, @s_sready,  @s_knit,    @merch,  NOW() - INTERVAL 51 DAY, 86400, 'Released to knitting'),
    (@po1, @s_knit,    @s_kprog,   @merch,  NOW() - INTERVAL 49 DAY, 172800, '18 machines allocated'),
    (@po1, @s_kprog,   @s_kdone,   @merch,  NOW() - INTERVAL 33 DAY, 1382400, 'Knitting complete'),
    (@po1, @s_kdone,   @s_link,    @merch,  NOW() - INTERVAL 32 DAY, 86400, NULL),
    (@po1, @s_link,    @s_ldone,   @merch,  NOW() - INTERVAL 24 DAY, 691200, 'Linking complete'),
    (@po1, @s_ldone,   @s_finish,  @merch,  NOW() - INTERVAL 23 DAY, 86400, NULL),
    (@po1, @s_finish,  @s_ship,    @merch,  NOW() - INTERVAL 14 DAY, 777600, 'Final inspection passed'),
    (@po1, @s_ship,    @s_done,    @merch,  NOW() - INTERVAL 11 DAY, 259200, 'Shipped on the vessel closing'),

    -- PO 2 — on the machines. Sampling settled, yarn took three weeks.
    (@po2, NULL,       @s_draft,   @merch,  NOW() - INTERVAL 71 DAY, NULL, 'Order sheet received from the buyer'),
    (@po2, @s_draft,   @s_created, @merch,  NOW() - INTERVAL 69 DAY, 172800, NULL),
    (@po2, @s_created, @s_design,  @merch,  NOW() - INTERVAL 68 DAY, 86400, 'Released to Design'),
    (@po2, @s_design,  @s_dcomp,   @design, NOW() - INTERVAL 61 DAY, 604800, 'Consumption approved at 312 g/pc'),
    (@po2, @s_dcomp,   @s_yarn,    @merch,  NOW() - INTERVAL 60 DAY, 86400, NULL),
    (@po2, @s_yarn,    @s_yproc,   @merch,  NOW() - INTERVAL 53 DAY, 604800, NULL),
    (@po2, @s_yproc,   @s_yready,  @merch,  NOW() - INTERVAL 32 DAY, 1814400, 'Yarn in house — three weeks, one colour re-dyed'),
    (@po2, @s_yready,  @s_store,   @merch,  NOW() - INTERVAL 31 DAY, 86400, NULL),
    (@po2, @s_store,   @s_sready,  @merch,  NOW() - INTERVAL 26 DAY, 432000, NULL),
    (@po2, @s_sready,  @s_knit,    @merch,  NOW() - INTERVAL 25 DAY, 86400, NULL),
    (@po2, @s_knit,    @s_kprog,   @merch,  NOW() - INTERVAL 21 DAY, 345600, 'Knitting started on 12 machines'),

    -- PO 3 — the one to worry about: nineteen days waiting on yarn.
    (@po3, NULL,       @s_draft,   @merch,  NOW() - INTERVAL 48 DAY, NULL, 'Order sheet received from the buyer'),
    (@po3, @s_draft,   @s_created, @merch,  NOW() - INTERVAL 46 DAY, 172800, NULL),
    (@po3, @s_created, @s_design,  @merch,  NOW() - INTERVAL 45 DAY, 86400, NULL),
    (@po3, @s_design,  @s_dcomp,   @design, NOW() - INTERVAL 34 DAY, 950400, 'Consumption took eleven days — two revisions'),
    (@po3, @s_dcomp,   @s_yarn,    @merch,  NOW() - INTERVAL 33 DAY, 86400, NULL),
    (@po3, @s_yarn,    @s_yproc,   @merch,  NOW() - INTERVAL 19 DAY, 1209600, 'Supplier confirmed late; shade approval outstanding'),

    -- PO 4 — a week old, just with Design.
    (@po4, NULL,       @s_draft,   @merch,  NOW() - INTERVAL 9 DAY, NULL, 'Order sheet received from the buyer'),
    (@po4, @s_draft,   @s_created, @merch,  NOW() - INTERVAL 8 DAY, 86400, NULL),
    (@po4, @s_created, @s_design,  @merch,  NOW() - INTERVAL 7 DAY, 86400, 'Released to Design for consumption');

-- A shipped order was shipped on a date. Left as it was, the completed order
-- has no delivery behind it and the reports read oddly.
UPDATE purchase_orders
   SET delivery_date = DATE(NOW() - INTERVAL 11 DAY)
 WHERE po_id = @po1 AND delivery_date IS NULL;


-- -----------------------------------------------------------------------------
--  A sample that went round three times
--
--  The demonstration sampling data has rounds that settled on the first or
--  second attempt, which is the happy case and not the interesting one. This is
--  a style the buyer sent back twice: the trail is the argument, and the dates
--  are what a merchandiser is asked about.
--
--  The trail this round already has was reconstructed by migration 040 from a
--  round record with no handovers against it, so it amounts to a single opening
--  row dated the day the demonstration data was installed. It is replaced.
--
--  sample_status_history refuses both an update and a delete, deliberately — an
--  audit trail that can be edited is a document. The guards are dropped for the
--  length of this seed and put back at the end of it, which is the one thing a
--  demonstration migration may legitimately do and a production one may not.
--  This migration is excluded from the production installer.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_sample_status_history_no_update;
DROP TRIGGER IF EXISTS trg_sample_status_history_no_delete;

SET @stubborn = (SELECT sr.sample_round_id
                   FROM sample_rounds sr
                   JOIN styles st ON st.style_id = sr.style_id
                  WHERE st.style_no = 'JJXX-MILA-CARDI' AND sr.round_number = 1 AND sr.company_id = 1
                  LIMIT 1);

DELETE FROM sample_status_history WHERE sample_round_id = @stubborn;

-- The round was opened when the buyer's sketch arrived, not when the
-- demonstration data was installed.
INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, NULL, 'Planned', NULL, 'Merchandiser', @merch,
       NOW() - INTERVAL 64 DAY, NULL, 'Round opened — buyer''s development request'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'Planned', 'In Development', 'Merchandiser', 'Designer', @merch,
       NOW() - INTERVAL 63 DAY, NULL, 'Buyer''s sketch passed to the design team'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'In Development', 'In Development', 'Designer', 'Merchandiser', @design,
       NOW() - INTERVAL 49 DAY, 1209600, 'First knit-down ready — fourteen days'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'In Development', 'Submitted', 'Merchandiser', 'Buyer', @merch,
       NOW() - INTERVAL 47 DAY, 172800, 'Couriered to the buyer'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'Submitted', 'Revision Requested', 'Buyer', 'Merchandiser', @merch,
       NOW() - INTERVAL 38 DAY, 777600, 'Cable width and cuff depth both to change — nine days with the buyer'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'Revision Requested', 'In Development', 'Merchandiser', 'Designer', @merch,
       NOW() - INTERVAL 37 DAY, 86400, 'Back to the design team with the buyer''s comments'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'In Development', 'Submitted', 'Merchandiser', 'Buyer', @merch,
       NOW() - INTERVAL 24 DAY, 1123200, 'Second sample sent'
 WHERE @stubborn IS NOT NULL;

INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, duration_seconds, remarks)
SELECT @stubborn, 'Submitted', 'Approved', 'Buyer', 'Merchandiser', @merch,
       NOW() - INTERVAL 16 DAY, 691200, 'Approved at the development meeting — 47 days in all'
 WHERE @stubborn IS NOT NULL;


-- The trail is a record again.
DELIMITER $$

CREATE TRIGGER trg_sample_status_history_no_update
BEFORE UPDATE ON sample_status_history
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'sample_status_history is append-only and cannot be modified.';
END$$

CREATE TRIGGER trg_sample_status_history_no_delete
BEFORE DELETE ON sample_status_history
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'sample_status_history is append-only and cannot be deleted from.';
END$$

DELIMITER ;
