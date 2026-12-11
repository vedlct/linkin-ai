-- =============================================================================
--  Linkin AI ERP  ·  Migration 064  ·  The Schedule Keeps Its Colours
-- -----------------------------------------------------------------------------
--  The master schedule was imported in full — every sheet, every column — with
--  one thing left behind: the colour of each row. On the client's workbook that
--  colour is not decoration. Every month sheet prints the key in its own third
--  row:
--
--      HIGHLIGHTS: GREEN- FOLLOW UP NEEDED; GREY- PRE-BOOKING;
--      YELLOW- NEW INSERT; BLUE- AMENDMENT+COMMENTS; RED- CANCELLED;
--      LETTERING RED- AWARENESS
--
--  Six meanings, and the planners read them before they read the figures. An
--  order book reproduced without them is a different document.
--
--  So the colour becomes a field. Five of the six are states of the row and go
--  in one column; the sixth is red lettering, which sits on top of any of the
--  others rather than replacing it, and gets a flag of its own.
--
--  Where the colour can be worked out from the record it is — a cancelled order
--  is red whether or not anybody coloured it — and where it cannot, a person
--  sets it. `schedule_highlight_is_manual` is what keeps the two apart: once
--  somebody has chosen, the system stops overruling them.
--
--  Depends  : 063
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
--  1. The colour, as a field
-- -----------------------------------------------------------------------------
ALTER TABLE purchase_orders
    ADD COLUMN schedule_highlight ENUM('follow-up','pre-booking','new-insert','amendment','cancelled')
        NULL DEFAULT NULL
        COMMENT 'The row colour on the master schedule, by the key the sheets print'
        AFTER schedule_key,
    ADD COLUMN schedule_highlight_is_manual BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'A person chose this colour; the automatic rules leave it alone'
        AFTER schedule_highlight,
    ADD COLUMN schedule_awareness BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'Red lettering on the sheet: read this row before acting on it'
        AFTER schedule_highlight_is_manual,
    ADD COLUMN schedule_note VARCHAR(400) NULL DEFAULT NULL
        COMMENT 'Why the row is coloured, where the colour alone does not say'
        AFTER schedule_awareness;

ALTER TABLE purchase_orders
    ADD KEY ix_po_schedule_highlight (schedule_month, schedule_highlight);


-- -----------------------------------------------------------------------------
--  2. What each colour means, kept where the interface can read it
--
--  Written down rather than compiled into the application, because the key
--  belongs to the client's workbook and the day they add a colour the screen
--  should follow without a release.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_highlight_key (
    highlight    VARCHAR(20)  NOT NULL,
    meaning      VARCHAR(80)  NOT NULL COMMENT 'As the sheet itself words it',
    fill_hex     CHAR(7)      NOT NULL COMMENT 'The colour Excel fills the row with',
    text_hex     CHAR(7)      NOT NULL DEFAULT '#000000',
    is_automatic BOOLEAN      NOT NULL DEFAULT 0
        COMMENT 'The system can work this one out from the record itself',
    sort_order   TINYINT UNSIGNED NOT NULL DEFAULT 10,

    PRIMARY KEY (highlight)
) ENGINE = InnoDB
  COMMENT = 'The colour key printed on every month sheet of the master schedule.';

INSERT INTO schedule_highlight_key (highlight, meaning, fill_hex, text_hex, is_automatic, sort_order)
VALUES
    ('follow-up',   'Follow up needed',     '#92D050', '#000000', 0, 10),
    ('pre-booking', 'Pre-booking',          '#BFBFBF', '#000000', 1, 20),
    ('new-insert',  'New insert',           '#FFFF00', '#000000', 1, 30),
    ('amendment',   'Amendment + comments', '#BDD7EE', '#000000', 0, 40),
    ('cancelled',   'Cancelled',            '#FF0000', '#FFFFFF', 1, 50),
    ('awareness',   'Awareness',            '#FFFFFF', '#FF0000', 0, 60)
ON DUPLICATE KEY UPDATE
    meaning      = VALUES(meaning),
    fill_hex     = VALUES(fill_hex),
    text_hex     = VALUES(text_hex),
    is_automatic = VALUES(is_automatic),
    sort_order   = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  3. The two colours the record already knows
--
--  A cancelled order is red and a pre-booking is grey whether or not anybody
--  reached for the fill button. Set here for what is already in the system;
--  kept true afterwards by the application, which leaves alone any row a person
--  has coloured by hand.
-- -----------------------------------------------------------------------------
UPDATE purchase_orders
   SET schedule_highlight = 'cancelled'
 WHERE is_cancelled = 1
   AND schedule_highlight_is_manual = 0;


-- -----------------------------------------------------------------------------
--  4. The screen
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/admin/master-schedule', 'Master Schedule', NULL, 30
FROM modules m
WHERE m.module_key = 'admin'
ON DUPLICATE KEY UPDATE
    screen_name = VALUES(screen_name),
    sort_order  = VALUES(sort_order);

-- Every role denied the whole of the admin module before today stays denied.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT denied.role_id, fresh.screen_id, 0
FROM (
    SELECT rs.role_id, s.module_id
    FROM role_screens rs
    JOIN screens s ON s.screen_id = rs.screen_id
    WHERE s.route <> '/admin/master-schedule'
    GROUP BY rs.role_id, s.module_id
    HAVING SUM(rs.is_allowed = 0) = COUNT(*)
       AND COUNT(*) = (
            SELECT COUNT(*) FROM screens older
            WHERE older.module_id = s.module_id AND older.route <> '/admin/master-schedule'
       )
) AS denied
JOIN screens fresh
  ON fresh.module_id = denied.module_id
 AND fresh.route = '/admin/master-schedule'
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);


-- -----------------------------------------------------------------------------
--  5. What it comes to
-- -----------------------------------------------------------------------------
SELECT
    (SELECT COUNT(*) FROM schedule_highlight_key)                             AS colours_in_the_key,
    (SELECT COUNT(*) FROM purchase_orders WHERE schedule_highlight IS NOT NULL) AS rows_coloured,
    (SELECT COUNT(*) FROM screens WHERE route = '/admin/master-schedule')     AS screen_added;
