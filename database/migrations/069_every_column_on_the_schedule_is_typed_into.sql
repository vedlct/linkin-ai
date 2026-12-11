-- =============================================================================
--  Linkin AI ERP  ·  Migration 069  ·  Every Column On The Schedule Is Typed Into
-- -----------------------------------------------------------------------------
--  Nineteen of the twenty-seven columns on a month sheet are fields of the
--  order and were editable from the day the screen was built. The other eight
--  are not fields of the order — they are the style's number, the gauge's code,
--  the factory's name, a generated total — and were left read-only because
--  writing to them means writing to something else.
--
--  Left read-only is not an answer on a sheet somebody works in. So each of the
--  eight now writes to whatever actually holds it, and the only thing this
--  migration adds is the one place there was nowhere to write at all: the
--  serial column. SL is the row's position on the sheet, and a person who types
--  into it is moving the row. Until now the position was read off the line the
--  import came from, which cannot be changed and does not exist for anything
--  raised since.
--
--  Seeded from that same line, so the sheet opens in exactly the order it is in
--  today, and anything raised since sits after it.
--
--  Depends  : 068
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

ALTER TABLE purchase_orders
    ADD COLUMN schedule_line INT UNSIGNED NULL DEFAULT NULL
        COMMENT 'Where the row sits on its month sheet; the SL column'
        AFTER schedule_yarn_composition;

ALTER TABLE purchase_orders
    ADD KEY ix_po_schedule_line (schedule_month, schedule_line);

-- The line each row came in on. Everything else keeps a null and falls in at
-- the bottom, which is where a new line goes in the workbook too.
UPDATE purchase_orders
   SET schedule_line = CAST(SUBSTRING_INDEX(source_ref, ' row ', -1) AS UNSIGNED)
 WHERE source_ref REGEXP ' row [0-9]+$';

SELECT
    COUNT(schedule_line)                                  AS rows_placed,
    MIN(schedule_line)                                    AS first_line,
    MAX(schedule_line)                                    AS last_line,
    (SELECT COUNT(*) FROM purchase_orders
      WHERE schedule_line IS NULL AND deleted_at IS NULL) AS rows_at_the_bottom
FROM purchase_orders;
