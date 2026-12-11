-- =============================================================================
--  Linkin AI ERP  ·  Migration 075  ·  The GM Approves What Reaches The Schedule
-- -----------------------------------------------------------------------------
--  The order form and the master schedule are one record, so whatever anybody
--  typed on the form was on the GM's sheet the moment they saved. The GM keeps
--  that sheet and answers for it, and asked for the sheet to change only when
--  they say so.
--
--  So a change from somebody who does not keep the schedule is held back. The
--  order stays as it was — everywhere, not only on the sheet — and the change
--  waits here, shown on the sheet as a highlighted cell with who asked for it.
--  The GM approves it, corrects it and approves it, or turns it down.
--
--  An order raised by somebody else goes onto its month sheet straight away,
--  highlighted as waiting. Turned down, it comes off the sheet and stays an
--  order — `schedule_hidden` is what keeps it off.
--
--  Depends  : 074
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS schedule_change_requests (
    request_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    po_id         BIGINT UNSIGNED NOT NULL,
    kind          ENUM('cell','new_row') NOT NULL DEFAULT 'cell'
                  COMMENT 'One cell of an order already on the sheet, or a whole order new to it',
    column_key    VARCHAR(40)  NULL COMMENT 'The sheet column, as the schedule names it: order_qty, buyer_name, schedule_month…',
    old_value     TEXT         NULL COMMENT 'What the sheet said when the change was asked for',
    new_value     TEXT         NULL COMMENT 'What it will say once approved, written the way the sheet writes it',
    payload       JSON         NULL COMMENT 'The fields of the order form behind the change, applied as they were sent',
    status        ENUM('pending','approved','rejected','superseded') NOT NULL DEFAULT 'pending',
    requested_by  BIGINT UNSIGNED NULL,
    requested_at  TIMESTAMP    NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by    BIGINT UNSIGNED NULL,
    decided_at    TIMESTAMP    NULL,
    applied_value TEXT         NULL COMMENT 'What the GM put on the sheet, when they corrected the change before approving it',
    PRIMARY KEY (request_id),
    KEY ix_schedule_change_requests_open (status, po_id),
    KEY ix_schedule_change_requests_po (po_id),
    CONSTRAINT fk_schedule_change_requests_po FOREIGN KEY (po_id) REFERENCES purchase_orders (po_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Changes to the master schedule waiting for the GM';

ALTER TABLE purchase_orders
    ADD COLUMN schedule_hidden TINYINT(1) NOT NULL DEFAULT 0
        COMMENT 'Kept off the master schedule: an order the GM turned down for the sheet'
        AFTER schedule_line;

SELECT COUNT(*) AS change_requests FROM schedule_change_requests;
