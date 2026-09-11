-- =============================================================================
--  Linkin AI ERP  ·  Migration 037  ·  The Sample Development Cycle
-- -----------------------------------------------------------------------------
--  WHAT THE CLIENT ACTUALLY DOES
--
--  The buyer gives the merchandiser a design idea. The merchandiser passes it to
--  the designer team. The designer team makes a sample and hands it back. The
--  merchandiser sends it to the buyer. The buyer comments. Round two begins.
--
--  When a design finally settles, that design is the DEVELOPMENT DESIGN. From it
--  the SMS product is made and sent to the buyer as a sample in its own right,
--  and the buyer comments on that too — but the designer team has no part in
--  this second conversation. Sampling then carries on, in further categories,
--  right up until the goods ship.
--
--  Three things were missing from the model, and this migration adds them.
--
--  1. PHASES — SAMPLING IS NOT ONE CONVERSATION
--     Migration 018 modelled rounds as a single sequence per style. In practice
--     there are several conversations one after another: development, then SMS,
--     then the pre-production samples, then what is retained against the
--     shipment. Each has its own round 1. Numbering them in one run would put
--     "round 9" on a PP sample whose own conversation had barely started, and no
--     report could then say how long development took.
--
--     Phases are records, not an enum, because which categories a factory runs —
--     and which of them the designer team touches — is a business fact that will
--     change without a release.
--
--  2. CUSTODY — WHERE THE SAMPLE IS RIGHT NOW
--     "Where is it?" was unanswerable. The status said Planned or Submitted; it
--     could not say the sample had been with the designer for nine days. Custody
--     records who holds it now, and sample_handovers records every pass between
--     hands — merchandiser to designer, designer back to merchandiser,
--     merchandiser to buyer — so the days lost are attributable to a leg of the
--     journey rather than to the round as a whole.
--
--  3. FEEDBACK ON THE THREE THINGS THE BUYER ACTUALLY JUDGES
--     Style, size and colour. A single remarks box could hold "colour ok, size
--     too long" but nothing could count it, and the next round began without
--     anyone able to say which of the three was still open. Each aspect now
--     carries its own verdict and its own words, kept for every round until the
--     order ships.
--
--  WHAT IS DELIBERATELY NOT HERE
--  No buyer portal. The buyer sends comments the way they always have — by mail,
--  by marked-up photograph — and a merchandiser records them. The client asked
--  for the record, not for a login to give away.
--
--  Depends  : 018, 026, 033, 034, 036
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  sample_phases — the categories sampling runs through, in order
-- -----------------------------------------------------------------------------
CREATE TABLE sample_phases (
    phase_id        TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    phase_code      VARCHAR(20)       NOT NULL,
    phase_name      VARCHAR(60)       NOT NULL,
    sequence_order  TINYINT UNSIGNED  NOT NULL              COMMENT 'The order the phases run in',
    made_by         ENUM('Designer','Sample Section')
                                      NOT NULL DEFAULT 'Sample Section'
                                      COMMENT 'Which team the merchandiser hands the work to. Only development goes to the designer',
    description     VARCHAR(200)          NULL,
    is_active       BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (phase_id),
    UNIQUE KEY uq_sample_phase_code (phase_code),
    UNIQUE KEY uq_sample_phase_order (sequence_order),
    KEY idx_sample_phase_active (is_active, sequence_order)
) ENGINE = InnoDB
  COMMENT = 'Sampling runs in phases, each its own conversation with the buyer.';

INSERT INTO sample_phases (phase_code, phase_name, sequence_order, made_by, description) VALUES
    ('DEVELOPMENT', 'Development',      10, 'Designer',
     'The buyer''s idea worked into a design. Runs with the designer team until the design settles.'),
    ('SMS',         'SMS / Sales',      20, 'Sample Section',
     'Made from the approved development design for the buyer''s salesmen and meetings. No designer involvement.'),
    ('PRE_PROD',    'Pre-Production',   30, 'Sample Section',
     'Fit, size set, PP and approval samples, in the actual yarn and trims.'),
    ('PRODUCTION',  'Production',       40, 'Sample Section',
     'Samples raised while bulk runs — a size set against a running order, a replacement approval.'),
    ('SHIPMENT',    'Shipment',         50, 'Sample Section',
     'Retained and shipping samples. Sampling does not stop until the goods leave.');


-- -----------------------------------------------------------------------------
--  sample_types belong to a phase, so choosing the type settles the phase
-- -----------------------------------------------------------------------------
ALTER TABLE sample_types
    ADD COLUMN phase_id TINYINT UNSIGNED NULL
        COMMENT 'The conversation this kind of sample belongs to' AFTER type_name,
    ADD KEY idx_sample_type_phase (phase_id),
    ADD CONSTRAINT fk_sample_type_phase
        FOREIGN KEY (phase_id) REFERENCES sample_phases (phase_id)
        ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE sample_types t
  JOIN sample_phases p ON p.phase_code = CASE t.type_code
      WHEN 'DEVELOPMENT' THEN 'DEVELOPMENT'
      WHEN 'PROTO'       THEN 'DEVELOPMENT'
      WHEN 'SMS'         THEN 'SMS'
      WHEN 'OFFER'       THEN 'SMS'
      WHEN 'MARKETING'   THEN 'SMS'
      WHEN 'FIT'         THEN 'PRE_PROD'
      WHEN 'SIZE_SET'    THEN 'PRE_PROD'
      WHEN 'PP'          THEN 'PRE_PROD'
      WHEN 'APPROVAL'    THEN 'PRE_PROD'
      WHEN 'LC'          THEN 'SHIPMENT'
      WHEN 'SHIPPING'    THEN 'SHIPMENT'
      ELSE 'PRE_PROD'
  END
   SET t.phase_id = p.phase_id;


-- -----------------------------------------------------------------------------
--  sample_rounds — which conversation, who holds it, and what it descends from
-- -----------------------------------------------------------------------------
ALTER TABLE sample_rounds
    ADD COLUMN phase_id TINYINT UNSIGNED NULL
        COMMENT 'Which conversation this round belongs to; round_number counts within it'
        AFTER style_id,

    -- "The SMS product is made from the development design." That descent is a
    -- fact worth holding: it is what lets a later sample be read back to the
    -- design the buyer actually settled on.
    ADD COLUMN development_round_id BIGINT UNSIGNED NULL
        COMMENT 'The approved development round this sample was made from'
        AFTER phase_id,

    ADD COLUMN custody ENUM('Merchandiser','Designer','Sample Section','Buyer','Closed')
        NOT NULL DEFAULT 'Merchandiser'
        COMMENT 'Who physically holds the sample right now'
        AFTER status,
    ADD COLUMN custody_since DATETIME NULL
        COMMENT 'When it arrived where it is — the days on one leg of the journey'
        AFTER custody,

    ADD KEY idx_sample_phase (company_id, phase_id, status),
    ADD KEY idx_sample_custody (company_id, custody, custody_since),
    ADD KEY idx_sample_development (development_round_id),

    ADD CONSTRAINT fk_sample_phase
        FOREIGN KEY (phase_id) REFERENCES sample_phases (phase_id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT fk_sample_development
        FOREIGN KEY (development_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE SET NULL ON UPDATE CASCADE;

-- Rounds already on file belong to the phase their type says, and to
-- development where nothing says otherwise — that is where a sample starts.
UPDATE sample_rounds sr
  LEFT JOIN sample_types t ON t.sample_type_id = sr.sample_type_id
   SET sr.phase_id = COALESCE(
        t.phase_id,
        (SELECT phase_id FROM sample_phases WHERE phase_code = 'DEVELOPMENT')
   )
 WHERE sr.phase_id IS NULL;

UPDATE sample_rounds SET custody_since = COALESCE(custody_since, requested_at);

-- Each phase has its own round 1. Counting them in one run would put "round 9"
-- on a PP sample whose conversation had barely started.
ALTER TABLE sample_rounds
    DROP INDEX uq_sample_round,
    ADD UNIQUE KEY uq_sample_round (company_id, buyer_id, style_id, phase_id, round_number);


-- -----------------------------------------------------------------------------
--  sample_handovers — every pass between hands, append-only
-- -----------------------------------------------------------------------------
CREATE TABLE sample_handovers (
    handover_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    sample_round_id BIGINT UNSIGNED   NOT NULL,
    handed_from     ENUM('Merchandiser','Designer','Sample Section','Buyer') NOT NULL,
    handed_to       ENUM('Merchandiser','Designer','Sample Section','Buyer') NOT NULL,
    handed_at       DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    handed_by       BIGINT UNSIGNED       NULL              COMMENT 'The user who recorded the pass',
    received_by     BIGINT UNSIGNED       NULL              COMMENT 'Named where the receiving side is a person on the system',
    remarks         VARCHAR(500)          NULL,
    created_at      TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (handover_id),
    KEY idx_handover_round (sample_round_id, handed_at),
    KEY idx_handover_to (handed_to, handed_at),

    CONSTRAINT fk_handover_round
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_handover_by
        FOREIGN KEY (handed_by)   REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_handover_received_by
        FOREIGN KEY (received_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE,

    -- A sample cannot be handed to the hands already holding it.
    CONSTRAINT chk_handover_moves CHECK (handed_from <> handed_to)
) ENGINE = InnoDB
  COMMENT = 'Who passed the sample to whom, and when. The cycle, as it happened.';


-- -----------------------------------------------------------------------------
--  sample_feedback — the buyer's verdict on the three things they judge
--
--  Style, size and colour are what the buyer comments on; anything else goes
--  under Other rather than being lost. One row per aspect per round, so a report
--  can say what keeps failing — and the next round knows what is still open.
-- -----------------------------------------------------------------------------
CREATE TABLE sample_feedback (
    feedback_id     BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    sample_round_id BIGINT UNSIGNED   NOT NULL,
    aspect          ENUM('Style','Size','Colour','Other') NOT NULL,
    verdict         ENUM('Accepted','Change Requested','Rejected') NOT NULL,
    comment         VARCHAR(1000)         NULL              COMMENT 'The buyer''s own words, as received',
    received_on     DATE                  NULL              COMMENT 'The date the buyer said it, which is not always the date it was keyed',
    recorded_by     BIGINT UNSIGNED       NULL,
    recorded_at     TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (feedback_id),
    UNIQUE KEY uq_feedback_aspect (sample_round_id, aspect),
    KEY idx_feedback_verdict (aspect, verdict),

    CONSTRAINT fk_feedback_round
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_feedback_user
        FOREIGN KEY (recorded_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE,

    -- Anything but a plain acceptance has to say what is wrong; the next sample
    -- is made by someone who was not in the conversation.
    CONSTRAINT chk_feedback_reason
        CHECK (verdict = 'Accepted' OR comment IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'What the buyer said about style, size and colour, round by round.';


-- -----------------------------------------------------------------------------
--  sp_open_sample_round — now numbered within its phase
--
--  Replaces the version in migration 026. A round belongs to a conversation, and
--  each conversation starts at one. The warning threshold applies per phase for
--  the same reason: five rounds of development is ordinary, five PP samples is
--  a problem worth someone's attention.
-- -----------------------------------------------------------------------------
DELIMITER $$

DROP PROCEDURE IF EXISTS sp_open_sample_round$$
CREATE PROCEDURE sp_open_sample_round(
    IN  p_company_id      TINYINT UNSIGNED,
    IN  p_buyer_id        BIGINT UNSIGNED,
    IN  p_style_id        BIGINT UNSIGNED,
    IN  p_phase_id        TINYINT UNSIGNED,
    IN  p_sample_name     VARCHAR(80),
    IN  p_sample_qty      DECIMAL(12,2),
    IN  p_previous_round_id BIGINT UNSIGNED,
    IN  p_user_id         BIGINT UNSIGNED,
    OUT p_round_id        BIGINT UNSIGNED,
    OUT p_warning         VARCHAR(200)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_next        SMALLINT UNSIGNED;
    DECLARE v_threshold   INT;
    DECLARE v_phase_id    TINYINT UNSIGNED;
    DECLARE v_phase_name  VARCHAR(60);
    DECLARE v_development BIGINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    -- No phase given means the first one: a sample starts in development.
    SET v_phase_id = COALESCE(
        p_phase_id,
        (SELECT phase_id FROM sample_phases WHERE is_active = 1 ORDER BY sequence_order LIMIT 1)
    );

    SELECT phase_name INTO v_phase_name FROM sample_phases WHERE phase_id = v_phase_id;

    SELECT COALESCE(MAX(round_number), 0) + 1 INTO v_next
      FROM sample_rounds
     WHERE company_id = p_company_id AND buyer_id = p_buyer_id
       AND style_id = p_style_id     AND phase_id = v_phase_id;

    SELECT CAST(setting_value AS SIGNED) INTO v_threshold
      FROM app_settings WHERE setting_key = 'sample.round_warning_threshold';

    -- Q5: never refused, only flagged.
    SET p_warning = IF(v_next > COALESCE(v_threshold, 5),
                       CONCAT('This is ', v_phase_name, ' round ', v_next,
                              ' for the style — past the usual range.'),
                       NULL);

    -- A sample made after development carries the design it was made from.
    SELECT sample_round_id INTO v_development
      FROM sample_rounds sr
      JOIN sample_phases p ON p.phase_id = sr.phase_id AND p.phase_code = 'DEVELOPMENT'
     WHERE sr.company_id = p_company_id AND sr.buyer_id = p_buyer_id
       AND sr.style_id = p_style_id     AND sr.status = 'Approved'
     ORDER BY sr.round_number DESC LIMIT 1;

    INSERT INTO sample_rounds
           (company_id, buyer_id, style_id, phase_id, development_round_id, round_number,
            sample_name, sample_qty, previous_round_id, status, custody, custody_since, created_by)
    VALUES (p_company_id, p_buyer_id, p_style_id, v_phase_id,
            IF(v_phase_id = (SELECT phase_id FROM sample_phases WHERE phase_code = 'DEVELOPMENT'),
               NULL, v_development),
            v_next, p_sample_name, COALESCE(p_sample_qty, 1), p_previous_round_id,
            'Planned', 'Merchandiser', NOW(), p_user_id);

    SET p_round_id = LAST_INSERT_ID();

    IF p_previous_round_id IS NOT NULL THEN
        UPDATE sample_approvals
           SET next_round_id = p_round_id
         WHERE sample_round_id = p_previous_round_id;
    END IF;

    COMMIT;
END$$


-- =============================================================================
--  sp_hand_over_sample
--  Records a pass between hands and moves the round's custody with it, in one
--  transaction — a handover written without the custody moving would leave the
--  board saying the sample is in two places.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_hand_over_sample$$
CREATE PROCEDURE sp_hand_over_sample(
    IN p_round_id  BIGINT UNSIGNED,
    IN p_to        VARCHAR(20),
    IN p_user_id   BIGINT UNSIGNED,
    IN p_received_by BIGINT UNSIGNED,
    IN p_remarks   VARCHAR(500)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_from    VARCHAR(20);
    DECLARE v_status  VARCHAR(30);
    DECLARE v_made_by VARCHAR(20);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT sr.custody, sr.status, p.made_by
      INTO v_from, v_status, v_made_by
      FROM sample_rounds sr
      JOIN sample_phases p ON p.phase_id = sr.phase_id
     WHERE sr.sample_round_id = p_round_id
       FOR UPDATE;

    IF v_from IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No such sample round.';
    END IF;

    IF v_from = p_to THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'The sample is already there. A handover has to move it.';
    END IF;

    IF v_status IN ('Approved','Cancelled') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This round is closed. Open the next round rather than passing this one on.';
    END IF;

    -- The designer team is part of the development conversation only. Sending an
    -- SMS or a PP sample to them is the mistake this refuses.
    IF p_to = 'Designer' AND v_made_by <> 'Designer' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'The designer team works on development samples. This phase is made by the sample section.';
    END IF;

    INSERT INTO sample_handovers
           (sample_round_id, handed_from, handed_to, handed_by, received_by, remarks)
    VALUES (p_round_id, v_from, p_to, p_user_id, p_received_by, p_remarks);

    UPDATE sample_rounds
       SET custody       = p_to,
           custody_since = NOW(),
           -- Reaching the buyer is what "submitted" has always meant here, and
           -- the date it left is the date it was submitted.
           status        = CASE
                               WHEN p_to = 'Buyer' THEN 'Submitted'
                               WHEN p_to = 'Designer' OR p_to = 'Sample Section' THEN 'In Development'
                               ELSE status
                           END,
           submitted_date = IF(p_to = 'Buyer', COALESCE(submitted_date, CURDATE()), submitted_date)
     WHERE sample_round_id = p_round_id;

    COMMIT;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  vw_sample_status_report — with the phase, the custody and the three verdicts
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sample_status_report AS
SELECT
    sr.sample_round_id,
    sr.company_id,
    c.company_code,
    sr.buyer_id,
    b.buyer_name,
    sr.brand_id,
    COALESCE(br.brand_name, sr.brand)                       AS brand,
    COALESCE(br.brand_name, sr.brand, b.buyer_name)         AS report_group,
    sr.phase_id,
    ph.phase_code,
    ph.phase_name,
    ph.made_by                                              AS phase_made_by,
    sr.development_round_id,
    sr.custody,
    sr.custody_since,
    TIMESTAMPDIFF(DAY, sr.custody_since, NOW())             AS days_in_custody,
    sr.merchandiser_id,
    sr.merchandiser_2_id,
    COALESCE(
        NULLIF(CONCAT_WS(' / ', u1.full_name, u2.full_name), ''),
        sr.merchandiser_name
    )                                                       AS merchandiser,
    sr.designer_id,
    sr.designer_2_id,
    COALESCE(
        NULLIF(CONCAT_WS(' / ', ud.full_name, ud2.full_name), ''),
        sr.designer_name
    )                                                       AS designer,
    sr.style_id,
    st.style_no,
    st.style_name,
    sr.sample_type_id,
    stp.type_name                                           AS sample_type,
    sr.sample_name,
    sr.round_number,
    (SELECT COUNT(*) FROM sample_rounds x
      WHERE x.company_id = sr.company_id
        AND x.buyer_id   = sr.buyer_id
        AND x.style_id   = sr.style_id
        AND x.phase_id   = sr.phase_id)                     AS total_rounds_for_style,
    sr.sample_qty                                           AS qty_required,
    sr.yarn_position,
    sr.yarn_in_house,
    sr.trims_position,
    sr.trims_in_house,
    sr.required_by_date                                     AS required_ex_factory_date,
    sr.tp_sending_date,
    sr.received_date                                        AS receiving_date,
    sr.submitted_date,
    sr.priority,
    sr.priority_note,
    sr.merchandiser_comment,
    sr.remarks,
    sr.status,
    sa.decision,
    sa.decision_date,
    sr.is_final,

    -- The three things the buyer actually judges, on the row itself.
    fs.verdict                                              AS style_verdict,
    fz.verdict                                              AS size_verdict,
    fc.verdict                                              AS colour_verdict,
    fs.comment                                              AS style_comment,
    fz.comment                                              AS size_comment,
    fc.comment                                              AS colour_comment,

    (SELECT COUNT(*) FROM sample_attachments f
      WHERE f.sample_round_id = sr.sample_round_id)         AS attachment_count,

    CASE
        WHEN sr.received_date IS NULL OR sr.required_by_date IS NULL THEN NULL
        ELSE DATEDIFF(sr.received_date, sr.required_by_date)
    END                                                     AS delay_days,

    CASE
        WHEN sr.received_date IS NOT NULL                                   THEN 0
        WHEN sr.status IN ('Approved','Cancelled')                          THEN 0
        WHEN sr.required_by_date IS NULL                                    THEN 0
        WHEN sr.required_by_date < CURDATE()                                THEN 1
        ELSE 0
    END                                                     AS is_overdue
FROM sample_rounds sr
JOIN companies              c   ON c.company_id      = sr.company_id
JOIN buyers                 b   ON b.buyer_id        = sr.buyer_id
JOIN styles                 st  ON st.style_id       = sr.style_id
LEFT JOIN sample_phases     ph  ON ph.phase_id       = sr.phase_id
LEFT JOIN buyer_brands      br  ON br.brand_id       = sr.brand_id
LEFT JOIN users             u1  ON u1.user_id        = sr.merchandiser_id
LEFT JOIN users             u2  ON u2.user_id        = sr.merchandiser_2_id
LEFT JOIN users             ud  ON ud.user_id        = sr.designer_id
LEFT JOIN users             ud2 ON ud2.user_id       = sr.designer_2_id
LEFT JOIN sample_types      stp ON stp.sample_type_id = sr.sample_type_id
LEFT JOIN sample_approvals  sa  ON sa.sample_round_id = sr.sample_round_id
LEFT JOIN sample_feedback   fs  ON fs.sample_round_id = sr.sample_round_id AND fs.aspect = 'Style'
LEFT JOIN sample_feedback   fz  ON fz.sample_round_id = sr.sample_round_id AND fz.aspect = 'Size'
LEFT JOIN sample_feedback   fc  ON fc.sample_round_id = sr.sample_round_id AND fc.aspect = 'Colour';


-- -----------------------------------------------------------------------------
--  vw_sample_cycle
--  One style's whole sampling history, in the order it happened: every phase,
--  every round, who held it, what the buyer said. This is what "keep track of
--  the client's feedback until shipment" means when it is asked of a database.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sample_cycle AS
SELECT
    sr.company_id,
    sr.buyer_id,
    b.buyer_name,
    sr.style_id,
    st.style_no,
    ph.sequence_order                                       AS phase_order,
    ph.phase_code,
    ph.phase_name,
    sr.sample_round_id,
    sr.round_number,
    sr.status,
    sr.custody,
    sr.requested_at,
    sr.submitted_date,
    sr.received_date,
    sa.decision,
    sa.decision_date,
    sa.remarks                                              AS decision_remarks,

    -- How long each leg of the journey actually took.
    (SELECT MIN(h.handed_at) FROM sample_handovers h
      WHERE h.sample_round_id = sr.sample_round_id AND h.handed_to = 'Designer')       AS sent_to_designer_at,
    (SELECT MIN(h.handed_at) FROM sample_handovers h
      WHERE h.sample_round_id = sr.sample_round_id AND h.handed_from = 'Designer')     AS back_from_designer_at,
    (SELECT MIN(h.handed_at) FROM sample_handovers h
      WHERE h.sample_round_id = sr.sample_round_id AND h.handed_to = 'Buyer')          AS sent_to_buyer_at,

    (SELECT COUNT(*) FROM sample_feedback f
      WHERE f.sample_round_id = sr.sample_round_id
        AND f.verdict <> 'Accepted')                        AS aspects_still_open
FROM sample_rounds sr
JOIN buyers             b   ON b.buyer_id  = sr.buyer_id
JOIN styles             st  ON st.style_id = sr.style_id
LEFT JOIN sample_phases ph  ON ph.phase_id = sr.phase_id
LEFT JOIN sample_approvals sa ON sa.sample_round_id = sr.sample_round_id;


INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('sample.designer_phase_code', 'DEVELOPMENT', 'string', 'workflow',
     'The phase the designer team works in. Every other phase is made by the sample section.'),
    ('sample.custody_warning_days', '7', 'integer', 'workflow',
     'Flag a sample that has sat in the same hands longer than this.');
