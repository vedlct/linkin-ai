-- =============================================================================
--  Linkin AI ERP  ·  Migration 052  ·  The Planning Board, On The Menu
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Migration 017 created the capacity module; 024 built what it holds —
--  machines tied to a gauge, the minutes each gauge has in each month, the
--  standard allowed minutes per style, and the allocations that book one
--  against the other. 026 added sp_allocate_capacity, which refuses a booking
--  the month cannot take.
--
--  None of it was reachable. The client's Q26 asked whether gauge-wise
--  machine-minute planning was in the first release; the tables answered yes
--  and nothing pointed at them.
--
--  1. THE SCREEN
--     One: the planning board. Pools are read by month and gauge, and a month
--     is opened, revised and booked against from the same screen, because a
--     planner deciding whether March can take an order is doing all three.
--
--  2. WHY THE MODULE'S BASE ROUTE IS /capacity/planning
--     Set that way in 017 and kept: this module has a board rather than a
--     dashboard. There is no summary worth reading that is not the board itself.
--
--  Depends  : 017, 024, 026, 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT '/capacity/planning' AS route, 'Planning Board' AS screen_name, NULL AS parent_route, 10 AS sort_order
) AS s
JOIN modules m ON m.module_key = 'capacity'
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);
