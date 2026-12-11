-- =============================================================================
--  Linkin AI ERP  ·  Migration 068  ·  The Heading Each Month Sheet Gives Itself
-- -----------------------------------------------------------------------------
--  Row 1 of a month sheet is its own title, merged across the width, and it is
--  not the tab name: September calls itself CONFIRMED/BOOKED QTY OF SEPTEMBER
--  while January calls itself CONFIRMED QTY MONTH JANUARY. The difference is
--  the client's, and reproducing the sheet means reproducing it rather than
--  tidying the thirteen into one wording.
--
--  Kept in the same table as the worked sheets' cells, at row 1 where it sits.
--
--  Depends  : 067
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

DELETE FROM schedule_sheet_cells WHERE row_no = 1 AND sheet_key REGEXP '^[0-9]{4}-[0-9]{2}$';

INSERT INTO schedule_sheet_cells (sheet_key, row_no, col_no, value_text, is_number, is_bold, align) VALUES
    ('2026-01', 1, 1, 'CONFIRMED QTY MONTH JANUARY', 0, 1, 'center'),
    ('2026-02', 1, 1, 'CONFIRMED/BOOKED QTY OF FEBRUARY', 0, 1, 'center'),
    ('2026-03', 1, 1, 'CONFIRMED/BOOKED QTY OF MARCH', 0, 1, 'center'),
    ('2026-04', 1, 1, 'CONFIRMED/BOOKED QTY OF APRIL', 0, 1, 'center'),
    ('2026-05', 1, 1, 'CONFIRMED/BOOKED QTY OF MAY', 0, 1, 'center'),
    ('2026-06', 1, 1, 'CONFIRMED/BOOKED QTY OF JUNE', 0, 1, 'center'),
    ('2026-07', 1, 1, 'CONFIRMED/BOOKED QTY OF JULY', 0, 1, 'center'),
    ('2026-08', 1, 1, 'CONFIRMED/BOOKED QTY OF AUGUST', 0, 1, 'center'),
    ('2026-09', 1, 1, 'CONFIRMED/BOOKED QTY OF SEPTEMBER', 0, 1, 'center'),
    ('2026-10', 1, 1, 'CONFIRMED/BOOKED QTY OF OCTOBER', 0, 1, 'center'),
    ('2026-11', 1, 1, 'CONFIRMED/BOOKED QTY OF NOVEMBER', 0, 1, 'center'),
    ('2026-12', 1, 1, 'CONFIRMED/BOOKED QTY OF DECEMBER', 0, 1, 'center'),
    ('2027-01', 1, 1, 'CONFIRMED QTY MONTH JANUARY', 0, 1, 'center');

SELECT sheet_key, value_text FROM schedule_sheet_cells
 WHERE row_no = 1 AND sheet_key REGEXP '^[0-9]{4}-[0-9]{2}$' ORDER BY sheet_key;
