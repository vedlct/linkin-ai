-- =============================================================================
--  Linkin AI ERP  ·  Migration 040  ·  What Went Where, and When
-- -----------------------------------------------------------------------------
--  WHAT WAS MISSING
--
--  A purchase order has kept a dated trail of every status it passed through
--  since migration 003 — po_workflow_history, written by a trigger, append-only.
--  A sample round has kept nothing of the kind. Its status moved from Planned to
--  In Development to Submitted to Approved and each move overwrote the last, so
--  the only answer the system had to "when did this go to the buyer?" was
--  whatever single date happened to be stored on the row.
--
--  That is the wrong shape for the question the client actually asks, which is
--  never "what is the status" but "how long has it been like that, and what did
--  it do before". A merchandiser chasing a late sample needs the dates; a
--  manager asking why a style took eleven weeks needs the dates; a buyer
--  disputing a delay needs the dates. All three were being answered from memory.
--
--  WHAT THIS ADDS
--
--  sample_status_history, written by a trigger on every change, in the same
--  shape and for the same reasons as po_workflow_history: the status it came
--  from, the status it went to, who moved it, when, and how long it had been
--  sitting in the status it left. That last column is what turns a list of dates
--  into an answer — eleven weeks in Development is a sentence a manager can act
--  on, eleven dates is not.
--
--  Written by a trigger rather than by the application, for the reason every
--  other rule here lives in the database: an import, a correction run by hand or
--  a second client would all otherwise write a status without a trail, and a
--  trail with holes in it is worse than none because it looks complete.
--
--  A view puts the two trails side by side, so a style's whole life — its
--  samples and the order that came out of them — reads as one sequence.
--
--  Depends  : 003, 018, 037
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  sample_status_history
-- -----------------------------------------------------------------------------
CREATE TABLE sample_status_history (
    history_id       BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    sample_round_id  BIGINT UNSIGNED  NOT NULL,

    from_status      VARCHAR(30)          NULL
                     COMMENT 'NULL on the row written when the round is opened',
    to_status        VARCHAR(30)      NOT NULL,

    -- Custody moves independently of status: a sample can go to the designer
    -- and come back without its status changing at all. Both are recorded, so
    -- the trail reads as the journey rather than as a list of words.
    from_custody     VARCHAR(20)          NULL,
    to_custody       VARCHAR(20)          NULL,

    changed_by       BIGINT UNSIGNED      NULL,
    changed_at       DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    duration_seconds INT UNSIGNED         NULL
                     COMMENT 'Time spent in from_status. What turns a list of dates into "eleven weeks in development"',
    remarks          VARCHAR(500)         NULL,

    PRIMARY KEY (history_id),
    KEY idx_ssh_round_time (sample_round_id, changed_at)
        COMMENT 'Renders one round timeline in order',
    KEY idx_ssh_status (to_status, changed_at),
    KEY idx_ssh_user (changed_by),

    CONSTRAINT fk_ssh_round
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_ssh_user
        FOREIGN KEY (changed_by) REFERENCES users (user_id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Append-only log of every sample round status and custody change.';


-- -----------------------------------------------------------------------------
--  The triggers that write it
-- -----------------------------------------------------------------------------
DELIMITER $$

-- A round is opened: the first row of its trail.
DROP TRIGGER IF EXISTS trg_sample_round_history_insert$$
CREATE TRIGGER trg_sample_round_history_insert
AFTER INSERT ON sample_rounds
FOR EACH ROW
BEGIN
    INSERT INTO sample_status_history
           (sample_round_id, from_status, to_status, from_custody, to_custody,
            changed_by, changed_at, duration_seconds, remarks)
    VALUES (NEW.sample_round_id, NULL, NEW.status, NULL, NEW.custody,
            NULLIF(@app_user_id, 0), COALESCE(NEW.requested_at, NOW()), NULL, 'Round opened');
END$$

-- Anything that moves it afterwards.
DROP TRIGGER IF EXISTS trg_sample_round_history_update$$
CREATE TRIGGER trg_sample_round_history_update
AFTER UPDATE ON sample_rounds
FOR EACH ROW
BEGIN
    DECLARE v_last DATETIME;

    -- Only a real move. A merchandiser filling in a yarn position touches this
    -- row several times a week and none of it is a status change.
    IF NOT (NEW.status <=> OLD.status) OR NOT (NEW.custody <=> OLD.custody) THEN

        SELECT MAX(changed_at) INTO v_last
          FROM sample_status_history
         WHERE sample_round_id = NEW.sample_round_id;

        INSERT INTO sample_status_history
               (sample_round_id, from_status, to_status, from_custody, to_custody,
                changed_by, changed_at, duration_seconds, remarks)
        VALUES (NEW.sample_round_id, OLD.status, NEW.status, OLD.custody, NEW.custody,
                NULLIF(@app_user_id, 0), NOW(),
                -- How long it sat in what it just left.
                IF(v_last IS NULL, NULL, GREATEST(TIMESTAMPDIFF(SECOND, v_last, NOW()), 0)),
                NULL);
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  Backfill: the trail the rounds already on file would have had
--
--  Reconstructed from what was recorded at the time — when the round was opened,
--  every handover, and the buyer's decision. It is a reconstruction and says so:
--  every row's remarks name where it came from, so nobody mistakes it for
--  something that was watched as it happened.
-- -----------------------------------------------------------------------------

-- 1. Every round's opening.
--
--  Dated from the earliest thing known about the round rather than from
--  requested_at alone: a round imported last week whose first handover was in
--  June was not opened last week, and an opening row dated after the handovers
--  it precedes makes the trail read backwards.
INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, remarks)
SELECT sr.sample_round_id, NULL, 'Planned', NULL, 'Merchandiser', sr.created_by,
       LEAST(
           COALESCE(sr.requested_at, sr.created_at),
           COALESCE((SELECT MIN(h.handed_at) FROM sample_handovers h
                      WHERE h.sample_round_id = sr.sample_round_id),
                    COALESCE(sr.requested_at, sr.created_at))
       ),
       'Reconstructed from the round record'
  FROM sample_rounds sr
 WHERE NOT EXISTS (SELECT 1 FROM sample_status_history h WHERE h.sample_round_id = sr.sample_round_id);

-- 2. Every handover, as the move it was.
--
--  The status is read from the hands it went into rather than copied from the
--  round's status today: a sample handed to the sample section in June was in
--  development that day, whatever the buyer decided in August.
INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, remarks)
SELECT h.sample_round_id,
       NULL,
       CASE
           WHEN h.handed_to IN ('Designer', 'Sample Section') THEN 'In Development'
           WHEN h.handed_to = 'Buyer'                         THEN 'Submitted'
           WHEN h.handed_from = 'Buyer'                       THEN 'Submitted'
           ELSE 'In Development'
       END,
       h.handed_from, h.handed_to,
       h.handed_by, h.handed_at,
       CONCAT('Reconstructed from the handover record', IFNULL(CONCAT(' — ', h.remarks), ''))
  FROM sample_handovers h;

-- 3. The buyer's decision, on the day it was made.
INSERT INTO sample_status_history
       (sample_round_id, from_status, to_status, from_custody, to_custody, changed_by, changed_at, remarks)
SELECT a.sample_round_id,
       'Submitted', a.decision, 'Buyer', 'Merchandiser',
       a.recorded_by, COALESCE(a.decision_date, a.recorded_at),
       CONCAT('Reconstructed from the approval record', IFNULL(CONCAT(' — ', a.remarks), ''))
  FROM sample_approvals a
 WHERE a.decision IN ('Approved', 'Rejected', 'Revision Requested');

-- The reconstruction wrote the rows in three passes rather than in the order
-- they happened. Each row's "from" and its duration are worked out here, from
-- the row that actually preceded it.
UPDATE sample_status_history h
  JOIN (
        SELECT h1.history_id,
               -- Compared as a pair, not on the date alone: a round opened
               -- and handed on the same day has two rows at the same minute,
               -- and a strict date comparison leaves the second with nothing
               -- before it.
               (SELECT h2.to_status
                  FROM sample_status_history h2
                 WHERE h2.sample_round_id = h1.sample_round_id
                   AND (h2.changed_at, h2.history_id) < (h1.changed_at, h1.history_id)
                 ORDER BY h2.changed_at DESC, h2.history_id DESC
                 LIMIT 1) AS previous_status,
               TIMESTAMPDIFF(SECOND,
                   (SELECT MAX(h3.changed_at)
                      FROM sample_status_history h3
                     WHERE h3.sample_round_id = h1.sample_round_id
                       AND h3.changed_at < h1.changed_at),
                   h1.changed_at) AS seconds
          FROM sample_status_history h1
       ) AS worked ON worked.history_id = h.history_id
   SET h.from_status      = COALESCE(h.from_status, worked.previous_status),
       h.duration_seconds = GREATEST(COALESCE(worked.seconds, 0), 0)
 WHERE worked.previous_status IS NOT NULL OR worked.seconds IS NOT NULL;


-- -----------------------------------------------------------------------------
--  The trail is append-only
--
--  Written last, after the backfill above has finished, because the backfill
--  works in three passes and pairs the rows up afterwards — which this refuses.
--  From here on a trail row is a fact about a day that has happened, and neither
--  an application nor an administrator gets to revise it. po_workflow_history has
--  been guarded this way since migration 012; an audit trail that can be edited
--  is a document, not an audit trail.
-- -----------------------------------------------------------------------------
DELIMITER $$

DROP TRIGGER IF EXISTS trg_sample_status_history_no_update$$
CREATE TRIGGER trg_sample_status_history_no_update
BEFORE UPDATE ON sample_status_history
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'sample_status_history is append-only and cannot be modified.';
END$$

DROP TRIGGER IF EXISTS trg_sample_status_history_no_delete$$
CREATE TRIGGER trg_sample_status_history_no_delete
BEFORE DELETE ON sample_status_history
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'sample_status_history is append-only and cannot be deleted from.';
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  vw_sample_status_trail — one round's journey, readable
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sample_status_trail AS
SELECT
    h.history_id,
    h.sample_round_id,
    sr.company_id,
    sr.buyer_id,
    b.buyer_name,
    sr.style_id,
    st.style_no,
    p.phase_name,
    sr.round_number,
    h.from_status,
    h.to_status,
    h.from_custody,
    h.to_custody,
    h.changed_at,
    DATE(h.changed_at)                       AS changed_on,
    u.full_name                              AS changed_by_name,
    h.duration_seconds,
    ROUND(h.duration_seconds / 86400, 1)     AS days_in_previous,
    h.remarks
  FROM sample_status_history h
  JOIN sample_rounds sr ON sr.sample_round_id = h.sample_round_id
  LEFT JOIN buyers b    ON b.buyer_id = sr.buyer_id
  LEFT JOIN styles st   ON st.style_id = sr.style_id
  LEFT JOIN sample_phases p ON p.phase_id = sr.phase_id
  LEFT JOIN users u     ON u.user_id = h.changed_by;


-- -----------------------------------------------------------------------------
--  vw_status_timeline — samples and orders in one sequence
--
--  A style's life does not stop being one story because it crosses from the
--  sample module into the order module. Read together, the eleven weeks of
--  sampling and the six weeks of production are the answer to "why is this
--  shipping in November"; read apart, they are two shrugs.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_status_timeline AS
SELECT
    -- Collated explicitly: a bare literal in a UNION takes the connection's
    -- collation while the columns beside it take the schema's, and a later
    -- comparison against this column then fails on the mix.
    CONVERT('Sample' USING utf8mb4) COLLATE utf8mb4_unicode_ci AS record_kind,
    h.sample_round_id                        AS record_id,
    sr.company_id,
    sr.buyer_id,
    b.buyer_name,
    sr.style_id,
    st.style_no,
    CONCAT(COALESCE(p.phase_name, 'Sample'), ' round ', sr.round_number) AS record_label,
    h.from_status,
    h.to_status,
    h.changed_at,
    DATE(h.changed_at)                       AS changed_on,
    u.full_name                              AS changed_by_name,
    h.duration_seconds,
    h.remarks
  FROM sample_status_history h
  JOIN sample_rounds sr ON sr.sample_round_id = h.sample_round_id
  LEFT JOIN buyers b    ON b.buyer_id = sr.buyer_id
  LEFT JOIN styles st   ON st.style_id = sr.style_id
  LEFT JOIN sample_phases p ON p.phase_id = sr.phase_id
  LEFT JOIN users u     ON u.user_id = h.changed_by

UNION ALL

SELECT
    CONVERT('Purchase Order' USING utf8mb4) COLLATE utf8mb4_unicode_ci AS record_kind,
    w.po_id                                  AS record_id,
    po.company_id,
    po.buyer_id,
    b.buyer_name,
    po.style_id,
    st.style_no,
    CONCAT('PO ', po.po_number)              AS record_label,
    fs.status_label                          AS from_status,
    ts.status_label                          AS to_status,
    w.changed_at,
    DATE(w.changed_at)                       AS changed_on,
    u.full_name                              AS changed_by_name,
    w.duration_seconds,
    w.remarks
  FROM po_workflow_history w
  JOIN purchase_orders po ON po.po_id = w.po_id
  LEFT JOIN buyers b      ON b.buyer_id = po.buyer_id
  LEFT JOIN styles st     ON st.style_id = po.style_id
  LEFT JOIN po_statuses fs ON fs.status_id = w.from_status_id
  LEFT JOIN po_statuses ts ON ts.status_id = w.to_status_id
  LEFT JOIN users u       ON u.user_id = w.changed_by;
