-- =============================================================================
--  Linkin AI ERP  ·  Migration 038  ·  Demo Data — The Sample Cycle
-- -----------------------------------------------------------------------------
--  DEMO DATA. Excluded from the production installer.
--
--  Migration 037 built the cycle — phases, custody, handovers and the buyer's
--  verdict on style, size and colour. The demonstration board from 035 predates
--  all of it, so every one of its rounds sat in development with nobody ever
--  having passed it anywhere, and the two new screens installed empty.
--
--  This walks the demonstration samples through the cycle the client described,
--  so what is shown is a conversation rather than a list:
--
--    · a development round that went to the designer, came back, went to the
--      buyer, was commented on and settled — and the SMS round made from it
--    · a fit sample the buyer sent back on size while accepting style and colour
--    · a sample sitting with the designer for long enough to be worth chasing
--    · a sample with the buyer, waiting on a comment
--
--  Depends  : 035, 037
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


SET @merch      = (SELECT user_id FROM users WHERE email = 'merch@linkin.ai');
SET @designer   = (SELECT user_id FROM users WHERE email = 'design@linkin.ai');
SET @dev_phase  = (SELECT phase_id FROM sample_phases WHERE phase_code = 'DEVELOPMENT');
SET @sms_phase  = (SELECT phase_id FROM sample_phases WHERE phase_code = 'SMS');
SET @pre_phase  = (SELECT phase_id FROM sample_phases WHERE phase_code = 'PRE_PROD');

-- The rounds seeded in 035, by the style they belong to.
SET @tammy  = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'VMTAMMY-LS-ONECK' AND sr.round_number = 1 AND sr.company_id = 1);
SET @keira  = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'VMKEIRA-LS-BOAT'  AND sr.round_number = 1 AND sr.company_id = 1);
SET @fit_1  = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'VMSALLY-24-POLO'  AND sr.round_number = 1 AND sr.company_id = 1);
SET @fit_2  = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'VMSALLY-24-POLO'  AND sr.round_number = 2 AND sr.company_id = 1);
SET @alva   = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'JJXX-ALVA-CREW'   AND sr.round_number = 1 AND sr.company_id = 1);
SET @mila   = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'JJXX-MILA-CARDI'  AND sr.round_number = 1 AND sr.company_id = 1);
SET @only_1 = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'ONLY-RD-JAN-11'   AND sr.round_number = 1 AND sr.company_id = 1);
SET @only_2 = (SELECT sr.sample_round_id FROM sample_rounds sr JOIN styles st ON st.style_id = sr.style_id
                WHERE st.style_no = 'ONLY-RD-JAN-16'   AND sr.round_number = 1 AND sr.company_id = 1);


-- -----------------------------------------------------------------------------
--  Which conversation each demonstration round belongs to
--
--  035 seeded them all as development because that is where a sample starts.
--  Two of them are further along than that, and the board reads better for
--  saying so.
-- -----------------------------------------------------------------------------
UPDATE sample_rounds SET phase_id = @sms_phase WHERE sample_round_id = @tammy;

-- An SMS product is made from an approved development design, and saying which
-- one is what lets a later sample be read back to the design the buyer settled
-- on. The demonstration board should show that link rather than leave it empty.
UPDATE sample_rounds SET development_round_id = @only_1 WHERE sample_round_id = @tammy;
UPDATE sample_rounds SET phase_id = @pre_phase WHERE sample_round_id IN (@fit_1, @fit_2, @keira, @alva);


-- -----------------------------------------------------------------------------
--  The journeys
-- -----------------------------------------------------------------------------
INSERT INTO sample_handovers (sample_round_id, handed_from, handed_to, handed_at, handed_by, received_by, remarks)
VALUES
    -- Settled and shipped to the buyer, who approved it.
    (@tammy, 'Merchandiser', 'Sample Section', NOW() - INTERVAL 34 DAY, @merch, NULL, 'Made from the approved development design'),
    (@tammy, 'Sample Section', 'Merchandiser',  NOW() - INTERVAL 28 DAY, @merch, NULL, 'Ready, checked against the tech pack'),
    (@tammy, 'Merchandiser', 'Buyer',           NOW() - INTERVAL 26 DAY, @merch, NULL, 'Couriered with the meeting set'),
    (@tammy, 'Buyer',        'Merchandiser',    NOW() - INTERVAL 21 DAY, @merch, NULL, 'Comments received'),

    -- Came back on size; the second round is being made now.
    (@fit_1, 'Merchandiser', 'Sample Section',  NOW() - INTERVAL 20 DAY, @merch, NULL, NULL),
    (@fit_1, 'Sample Section','Merchandiser',   NOW() - INTERVAL 16 DAY, @merch, NULL, NULL),
    (@fit_1, 'Merchandiser', 'Buyer',           NOW() - INTERVAL 15 DAY, @merch, NULL, 'First fit sent'),
    (@fit_1, 'Buyer',        'Merchandiser',    NOW() - INTERVAL 11 DAY, @merch, NULL, 'Measurement comments'),
    (@fit_2, 'Merchandiser', 'Sample Section',  NOW() - INTERVAL 9 DAY,  @merch, NULL, 'Remake to the revised measurements'),

    -- With the buyer, waiting.
    (@keira, 'Merchandiser', 'Sample Section',  NOW() - INTERVAL 12 DAY, @merch, NULL, NULL),
    (@keira, 'Sample Section','Merchandiser',   NOW() - INTERVAL 6 DAY,  @merch, NULL, NULL),
    (@keira, 'Merchandiser', 'Buyer',           NOW() - INTERVAL 5 DAY,  @merch, NULL, 'Sent for comments'),

    -- Sitting with the people making it for longer than anyone would like.
    (@alva,  'Merchandiser', 'Sample Section',  NOW() - INTERVAL 11 DAY, @merch, NULL, 'Fire urgent — buyer needs it this week'),

    -- Development, which is the one conversation the designer team works in:
    -- the buyer's idea goes to them, a sample comes back, the buyer sees it.
    (@only_1, 'Merchandiser', 'Designer',      NOW() - INTERVAL 44 DAY, @merch, @designer, 'Buyer''s idea — leopard cardigan'),
    (@only_1, 'Designer',     'Merchandiser',  NOW() - INTERVAL 33 DAY, @designer, @merch, 'Development sample ready'),
    (@only_1, 'Merchandiser', 'Buyer',         NOW() - INTERVAL 31 DAY, @merch, NULL, 'Sent with the January development set'),
    (@only_1, 'Buyer',        'Merchandiser',  NOW() - INTERVAL 24 DAY, @merch, NULL, 'Approved at the development meeting'),

    -- Still with the designer, and long enough to be worth chasing.
    (@only_2, 'Merchandiser', 'Designer',      NOW() - INTERVAL 10 DAY, @merch, @designer, 'Second development idea');

UPDATE sample_rounds SET custody = 'Merchandiser',   custody_since = NOW() - INTERVAL 21 DAY WHERE sample_round_id = @tammy;
UPDATE sample_rounds SET custody = 'Merchandiser',   custody_since = NOW() - INTERVAL 11 DAY WHERE sample_round_id = @fit_1;
UPDATE sample_rounds SET custody = 'Sample Section', custody_since = NOW() - INTERVAL 9 DAY  WHERE sample_round_id = @fit_2;
UPDATE sample_rounds SET custody = 'Buyer',          custody_since = NOW() - INTERVAL 5 DAY  WHERE sample_round_id = @keira;
UPDATE sample_rounds SET custody = 'Sample Section', custody_since = NOW() - INTERVAL 11 DAY WHERE sample_round_id = @alva;
UPDATE sample_rounds SET custody = 'Merchandiser',   custody_since = NOW() - INTERVAL 2 DAY  WHERE sample_round_id = @mila;
UPDATE sample_rounds SET custody = 'Merchandiser',   custody_since = NOW() - INTERVAL 24 DAY WHERE sample_round_id = @only_1;
UPDATE sample_rounds SET custody = 'Designer',       custody_since = NOW() - INTERVAL 10 DAY WHERE sample_round_id = @only_2;


-- -----------------------------------------------------------------------------
--  What the buyer said, on the three things they judge
-- -----------------------------------------------------------------------------
INSERT INTO sample_feedback (sample_round_id, aspect, verdict, comment, received_on, recorded_by)
VALUES
    (@tammy, 'Style',  'Accepted',         NULL,                                                     CURDATE() - INTERVAL 21 DAY, @merch),
    (@tammy, 'Size',   'Accepted',         NULL,                                                     CURDATE() - INTERVAL 21 DAY, @merch),
    (@tammy, 'Colour', 'Accepted',         NULL,                                                     CURDATE() - INTERVAL 21 DAY, @merch),

    (@fit_1, 'Style',  'Accepted',         NULL,                                                     CURDATE() - INTERVAL 11 DAY, @merch),
    (@fit_1, 'Size',   'Change Requested', 'Front length from HSP 2.5 cm over the 1 cm tolerance.',   CURDATE() - INTERVAL 11 DAY, @merch),
    (@fit_1, 'Colour', 'Accepted',         NULL,                                                     CURDATE() - INTERVAL 11 DAY, @merch),

    (@only_1, 'Style',  'Accepted',        'Leopard placement as shown.',                            CURDATE() - INTERVAL 24 DAY, @merch),
    (@only_1, 'Size',   'Accepted',        NULL,                                                     CURDATE() - INTERVAL 24 DAY, @merch),
    (@only_1, 'Colour', 'Change Requested','Ground shade one step warmer for the SMS.',              CURDATE() - INTERVAL 24 DAY, @merch);
