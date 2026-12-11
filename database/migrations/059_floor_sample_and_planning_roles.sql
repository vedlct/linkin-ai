-- =============================================================================
--  Linkin AI ERP  ·  Migration 059  ·  The Roles The Factory Was Missing
-- -----------------------------------------------------------------------------
--  Ten roles shipped with the system, and between them they cover everything an
--  order passes through except the part where it is actually made.
--
--  An order walks from merchandising to design, yarn and the store, and then to
--  knitting, linking and finishing — nine workflow steps that no role owns. The
--  production module is readable by merchandising, management and the GM, and
--  writable by nobody but the administrator, so today the knitting floor's
--  progress is recorded by whoever has the admin password. The same is true of
--  the sample room, which has its own module and no role, and of the planners
--  who own the master schedule and the capacity board.
--
--  Six roles close that:
--
--    production_user   The production manager, across all three floors
--    knitting_user     The knitting in-charge, and his screens only
--    linking_user      The linking in-charge
--    finishing_user    Finishing and packing
--    sample_user       The sample room
--    planning_user     Capacity planning and the master schedule
--
--  The three floor roles are the same grant with different screens, which is
--  how the product was meant to be cut: role_screens rows are exceptions, and a
--  0 keeps a role off a screen its module would otherwise open. So the knitting
--  in-charge signs in to knitting, and the linking pages are not there — not
--  greyed, not refused on click, not in the menu at all.
--
--  Nothing is taken away from an existing role, and no workflow step changes
--  hands: the nine production steps still name no role, which the server reads
--  as "anyone who may write to the production module" — and from here, that is
--  the floors rather than only the administrator.
--
--  Depends  : 046 (the production module and its screens), 058
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  1. Two pages the menu offers that the screens table never listed
-- -----------------------------------------------------------------------------
--  Floor hand-overs and the stock ledger cut across the three floors rather
--  than belonging to one. They have been in the menu and in the router since
--  046; without a row here no role can be kept off them, and no role can be let
--  on to them either, because the session's screen list is built from this
--  table.
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/production/transfers', 'Floor Hand-overs', NULL, 80
FROM modules m
WHERE m.module_key = 'production'
  AND NOT EXISTS (SELECT 1 FROM screens s WHERE s.route = '/production/transfers');

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, '/production/ledger', 'Stock Ledger', NULL, 81
FROM modules m
WHERE m.module_key = 'production'
  AND NOT EXISTS (SELECT 1 FROM screens s WHERE s.route = '/production/ledger');


-- -----------------------------------------------------------------------------
--  2. The roles
-- -----------------------------------------------------------------------------
INSERT INTO roles (role_code, role_name, description, is_system_role) VALUES
    ('production_user', 'Production Manager',
     'Runs knitting, linking and finishing: daily progress, requisitions, hand-overs', 1),
    ('knitting_user', 'Knitting In-charge',
     'The knitting floor: planning, requisition, issuance and daily progress', 1),
    ('linking_user', 'Linking In-charge',
     'The linking floor: requisition, store issue and hand-over', 1),
    ('finishing_user', 'Finishing In-charge',
     'Finishing and packing, and the orders that leave from there', 1),
    ('sample_user', 'Sample Room User',
     'Opens and closes sample rounds and keeps the sample cycle moving', 1),
    ('planning_user', 'Planning User',
     'Capacity planning, pre-booking and the master schedule the factory runs on', 1)
ON DUPLICATE KEY UPDATE role_name = VALUES(role_name), description = VALUES(description);


-- -----------------------------------------------------------------------------
--  3. What each one may open
-- -----------------------------------------------------------------------------
--  Read where a department needs to see somebody else's work to do its own —
--  the sample room needs the buyer and the style, the planner needs the orders
--  the capacity is booked against — and write only on what the department is
--  answerable for.
INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, g.can_read, g.can_write
FROM (
    SELECT 'production_user' AS role_code, 'dashboard'   AS module_key, 1 AS can_read, 0 AS can_write
    UNION ALL SELECT 'production_user', 'production',  1, 1
    UNION ALL SELECT 'production_user', 'merchandise', 1, 0
    UNION ALL SELECT 'production_user', 'capacity',    1, 0

    UNION ALL SELECT 'knitting_user',   'dashboard',   1, 0
    UNION ALL SELECT 'knitting_user',   'production',  1, 1

    UNION ALL SELECT 'linking_user',    'dashboard',   1, 0
    UNION ALL SELECT 'linking_user',    'production',  1, 1

    UNION ALL SELECT 'finishing_user',  'dashboard',   1, 0
    UNION ALL SELECT 'finishing_user',  'production',  1, 1

    UNION ALL SELECT 'sample_user',     'dashboard',   1, 0
    UNION ALL SELECT 'sample_user',     'sample',      1, 1
    -- The sample screens look styles, buyers and orders up through the
    -- merchandise module; reading it is what makes those lists work.
    UNION ALL SELECT 'sample_user',     'merchandise', 1, 0
    UNION ALL SELECT 'sample_user',     'design',      1, 0

    UNION ALL SELECT 'planning_user',   'dashboard',   1, 0
    UNION ALL SELECT 'planning_user',   'capacity',    1, 1
    UNION ALL SELECT 'planning_user',   'merchandise', 1, 0
    UNION ALL SELECT 'planning_user',   'production',  1, 0
    UNION ALL SELECT 'planning_user',   'reports',     1, 0
) AS g
JOIN roles r ON r.role_code = g.role_code
JOIN modules m ON m.module_key = g.module_key
ON DUPLICATE KEY UPDATE can_read = VALUES(can_read), can_write = VALUES(can_write);


-- -----------------------------------------------------------------------------
--  4. One floor each
-- -----------------------------------------------------------------------------
--  The production module opens ten screens. Each floor in-charge keeps his own
--  and the two that cross all three, and is kept off the others.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON s.route LIKE '/production/%'
-- The hand-over and the ledger belong to all three: a floor that cannot record
-- what it passed on cannot hand anything over.
WHERE s.route NOT IN ('/production/transfers', '/production/ledger')
  AND (
       (r.role_code = 'knitting_user'  AND s.route NOT LIKE '/production/knitting%')
    OR (r.role_code = 'linking_user'   AND s.route NOT LIKE '/production/linking%')
    OR (r.role_code = 'finishing_user' AND s.route NOT LIKE '/production/finishing%')
  )
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);
