-- =============================================================================
--  Linkin AI ERP  ·  Migration 060  ·  A Style Both Factories Knit
-- -----------------------------------------------------------------------------
--  Master data carries a nullable company: a row assigned to one company, or
--  NULL for one both share. That is what lets a supplier both factories buy
--  from be entered once rather than twice and kept in step by hand.
--
--  The master schedule import did not use it. A style was written under the
--  company of whichever order happened to name it first — and the planners run
--  both factories from one workbook, so seventy-two styles are ordered by Best
--  Wool and by Dynamic alike. Each of those belongs to one of them and is
--  invisible to the other, which leaves a hundred and sixteen orders showing a
--  blank where their style should be, on the order list, on the sample board
--  and anywhere else the style is read through the company's own set.
--
--  Nothing is lost by sharing them: the order carries its own company, and the
--  visible set is "this company's, plus the shared ones". A style ordered by
--  one factory only stays that factory's.
--
--  Depends  : 059
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

UPDATE styles s
JOIN (
    SELECT style_id
    FROM purchase_orders
    WHERE deleted_at IS NULL
      AND style_id IS NOT NULL
    GROUP BY style_id
    HAVING COUNT(DISTINCT company_id) > 1
) AS both_of_them ON both_of_them.style_id = s.style_id
SET s.company_id = NULL,
    s.updated_at = CURRENT_TIMESTAMP
WHERE s.company_id IS NOT NULL;
