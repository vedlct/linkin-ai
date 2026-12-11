-- =============================================================================
--  Linkin AI ERP  ·  Migration 091  ·  Each Person Reads And Clears Their Own Alerts
-- -----------------------------------------------------------------------------
--  An alert addressed to a role — "Order sent to Yarn", "Change waiting for
--  approval" — was one row with one is_read flag. The first merchandiser to
--  open it marked it read for all twenty-one of them, and "Mark all read" did
--  the same to everybody else's bell. And nothing could be cleared: a read
--  alert stayed in the list for ever.
--
--  notification_reads keeps, for each person, which alerts they have read and
--  which they have cleared from their bell. The alert itself is untouched and
--  stays in the record. A role alert read before this migration stays read, as
--  it was; from now on reading one is each person's own.
--
--  "Order waiting for review" went to every merchandiser whenever anyone read
--  a buyer PO. Buyer POs are read on My PO now, by the person who uploads
--  them, and there is no queue to review: the rule is switched off and the
--  alerts it left are expired (kept, not deleted).
--
--  Depends  : 029, 056
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS notification_reads (
    notification_id BIGINT UNSIGNED NOT NULL,
    user_id         BIGINT UNSIGNED NOT NULL,
    read_at         DATETIME NULL COMMENT 'When this person read it',
    cleared_at      DATETIME NULL COMMENT 'When this person cleared it from their bell',
    PRIMARY KEY (notification_id, user_id),
    KEY idx_notification_reads_user (user_id, cleared_at),
    CONSTRAINT fk_notification_reads_alert FOREIGN KEY (notification_id) REFERENCES notifications (notification_id) ON DELETE CASCADE,
    CONSTRAINT fk_notification_reads_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Per person: which alerts they have read, and which they have cleared from their bell.';

UPDATE notification_rules SET is_active = 0 WHERE event_key = 'ingestion.pending';

UPDATE notifications
   SET expires_at = NOW()
 WHERE category = 'ingestion' AND title = 'Order waiting for review' AND expires_at IS NULL;

SELECT 'notification_reads' AS made, COUNT(*) AS rows_now FROM notification_reads
UNION ALL
SELECT 'review alerts expired', COUNT(*) FROM notifications WHERE category = 'ingestion' AND expires_at IS NOT NULL;
