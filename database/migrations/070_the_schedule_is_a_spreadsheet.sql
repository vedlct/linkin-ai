-- =============================================================================
--  Linkin AI ERP  ·  Migration 070  ·  The Schedule Is A Spreadsheet
-- -----------------------------------------------------------------------------
--  The master schedule screen drew the client's workbook: the same columns, the
--  same colours, cells that could be typed into. It still was not the workbook.
--  A planner could not write a formula, merge two cells, widen a column, colour
--  one cell, leave a note, add a row under the totals or start a sheet of their
--  own — all of which they do in Excel without thinking about it, and all of
--  which the screen answered with "not here".
--
--  So the screen becomes a spreadsheet, and a spreadsheet has to be kept as
--  one. An order is twenty-seven fields; a sheet is whatever somebody made of
--  it — formulas, borders, a block of arithmetic in the corner — and none of
--  that has a column to live in. It is kept whole, as the workbook the screen
--  hands back when it saves.
--
--  The orders stay where they are. A row of a month sheet is tied to its order,
--  what is typed into it is written to the order, and what changes on the order
--  anywhere else is written into the row the next time the sheet opens. Saved
--  alongside the workbook is what each side last agreed on, which is what makes
--  that safe in both directions: a change is told apart from a difference in
--  how the two happen to write the same thing.
--
--  `version` is there because two people can have the sheet open. A save names
--  the version it started from, and one that started from a stale copy is
--  refused rather than allowed to wipe out the other person's work.
--
--  Depends  : 069
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS schedule_workbooks (
    workbook_id   INT UNSIGNED NOT NULL AUTO_INCREMENT,
    workbook_key  VARCHAR(40)  NOT NULL COMMENT 'Which workbook; there is one, called master',
    document      LONGBLOB     NULL     COMMENT 'The workbook as the spreadsheet saves it, with what each tied row and its order last agreed on: JSON, gzipped',
    version       INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Goes up by one on every save',
    updated_by    BIGINT UNSIGNED NULL,
    created_at    TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (workbook_id),
    UNIQUE KEY uq_schedule_workbooks_key (workbook_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The master schedule kept as a spreadsheet';

SELECT COUNT(*) AS workbooks_kept FROM schedule_workbooks;
