-- =============================================================================
--  Linkin AI ERP  ·  Migration 048  ·  A Credit Counted Twice
-- -----------------------------------------------------------------------------
--  WHAT WAS WRONG
--
--  trg_payment_au (migration 025) draws a payment down against its letter of
--  credit and then decides whether the credit is now fully used:
--
--      SET utilised_amount = utilised_amount + NEW.amount,
--          status = CASE WHEN utilised_amount + NEW.amount >= lc_amount - 0.01
--                        THEN 'Fully Utilised' ELSE 'Partially Utilised' END
--
--  MySQL evaluates the assignments in a single UPDATE left to right, and a
--  later expression sees the value an earlier assignment has already written.
--  So by the time the CASE runs, utilised_amount is already
--  "old + NEW.amount" — and adding NEW.amount again counts the payment twice.
--
--  A 25,000 credit drawn on once for 20,000 was therefore marked 'Fully
--  Utilised' with 5,000 still on it (20,000 + 20,000 >= 25,000). The credit is
--  then closed to further payments — LetterOfCredit::isDrawable() refuses one —
--  so the remaining 5,000 could never be drawn, and the balance on screen and
--  the status beside it said different things.
--
--  Any single payment covering more than half a credit hit this.
--
--  THE FIX
--
--  The new total is worked out into a variable first and used for both the
--  column and the status, so neither depends on the order MySQL happens to
--  evaluate a SET list in. The budget half of the trigger is unchanged; it
--  never had the problem, because it reads committed_amount and spent_amount
--  once each.
--
--  Nothing else changes, and no data is rewritten: a credit already mismarked
--  'Fully Utilised' is corrected below, once, from its own figures.
--
--  Depends  : 021, 025
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

DELIMITER $$

DROP TRIGGER IF EXISTS trg_payment_au$$
CREATE TRIGGER trg_payment_au
AFTER UPDATE ON supplier_payments
FOR EACH ROW
BEGIN
    DECLARE v_budget_id    BIGINT UNSIGNED;
    DECLARE v_usd          DECIMAL(16,2);
    DECLARE v_utilised     DECIMAL(16,2);
    DECLARE v_face_value   DECIMAL(16,2);

    IF NEW.status = 'Paid' AND OLD.status <> 'Paid' THEN
        SELECT budget_id INTO v_budget_id FROM supplier_pis WHERE pi_id = NEW.pi_id;
        SET v_usd = COALESCE(NEW.amount_usd, NEW.amount);

        IF v_budget_id IS NOT NULL THEN
            UPDATE budgets
               SET committed_amount = GREATEST(committed_amount - v_usd, 0),
                   spent_amount     = spent_amount + v_usd
             WHERE budget_id = v_budget_id;
        END IF;

        IF NEW.lc_id IS NOT NULL THEN
            -- Worked out once, and used for both the balance and the status, so
            -- the two cannot disagree about the same payment.
            SELECT utilised_amount + NEW.amount, lc_amount
              INTO v_utilised, v_face_value
              FROM letters_of_credit
             WHERE lc_id = NEW.lc_id
             FOR UPDATE;

            UPDATE letters_of_credit
               SET utilised_amount = v_utilised,
                   status = CASE
                                WHEN v_utilised >= v_face_value - 0.01 THEN 'Fully Utilised'
                                ELSE 'Partially Utilised'
                            END
             WHERE lc_id = NEW.lc_id;
        END IF;
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  Credits already mismarked
--
--  Only the status is corrected. utilised_amount was always right — the fault
--  was in reading it, not in writing it — so the figures need no repair and the
--  payments behind them are untouched.
-- -----------------------------------------------------------------------------
UPDATE letters_of_credit
   SET status = 'Partially Utilised'
 WHERE status = 'Fully Utilised'
   AND utilised_amount > 0
   AND utilised_amount < lc_amount - 0.01;
