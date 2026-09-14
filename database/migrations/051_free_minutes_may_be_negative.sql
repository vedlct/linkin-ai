-- =============================================================================
--  Linkin AI ERP  ·  Migration 051  ·  A Month That Cannot Admit It Is Overbooked
-- -----------------------------------------------------------------------------
--  WHAT WAS WRONG
--
--  machine_capacities.free_minutes is declared INT — signed — and its own
--  comment says "Negative means the month is overbooked". The expression behind
--  it could never produce a negative:
--
--      FLOOR(total_minutes * efficiency_pct / 100) - booked_minutes
--
--  total_minutes and booked_minutes are both INT UNSIGNED, so MySQL evaluates
--  the subtraction in unsigned arithmetic. The moment booked exceeds available
--  the statement does not produce a negative number — it fails outright:
--
--      SQLSTATE[22003]: BIGINT UNSIGNED value is out of range
--
--  The failure is not in a report. It is on any UPDATE of the row, because the
--  stored column is recalculated on write. So a month that has been overbooked
--  cannot be edited at all: the planner cannot add a shift to rescue it, cannot
--  correct the machine count, cannot even change the remark. And the trigger
--  that rolls up allocations writes to this table too.
--
--  The case is not exotic. It is the one the architecture names — "allocation
--  beyond the available pool is refused, and an overbooked month raises an
--  alert" — and the ordinary way in is not a greedy booking at all: a month is
--  booked comfortably, two machines go into maintenance, the pool halves, and
--  the bookings stay where they are.
--
--  THE FIX
--
--  Both operands cast to signed, so the subtraction is done in signed
--  arithmetic and a negative result is a number rather than an error.
--  utilisation_pct is left alone — it divides rather than subtracts, and its
--  LEAST() already caps the overbooked case.
--
--  Stored generated columns are recomputed for every row by the ALTER, so the
--  existing figures correct themselves; no data statement is needed.
--
--  Depends  : 024
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

ALTER TABLE machine_capacities
    MODIFY COLUMN free_minutes INT
        GENERATED ALWAYS AS (
            CAST(FLOOR(total_minutes * efficiency_pct / 100) AS SIGNED)
            - CAST(booked_minutes AS SIGNED)
        ) STORED
        COMMENT 'Negative means the month is overbooked';
