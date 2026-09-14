-- =============================================================================
--  Linkin AI ERP  ·  Migration 047  ·  The Money Modules, On The Menu
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Migration 017 created the budget, sourcing and commercial modules; 019, 020
--  and 021 built what they hold: requirements and their stock cover, ceilings
--  per buyer and style with the Performa Invoices that meet them, and the
--  credits, payments and goods receipts that follow an approval — with the
--  procedures and triggers that keep the money figures honest.
--
--  All of it unreachable. The modules existed and their tables were full of
--  rules, but no screen pointed at any of them, so the control the client called
--  "the real control, not a procedural signature" could not be exercised by
--  anybody.
--
--  1. THE SCREENS
--     Five for the budget module, three for sourcing and four for commercial,
--     keyed by route the way 044 does it. A screen registered here is one a
--     permission can name; a route the interface offers and this table lacks
--     cannot be permissioned, which is the failure worth avoiding.
--
--  2. WHO SEES THEM, AND WHY NOTHING IS GRANTED HERE
--     Nothing. role_screens holds exceptions, not grants — no row means the
--     module decides — and the modules were already granted in 017: GM Boss
--     writes the budget, management reads it, merchandising and sourcing both
--     write sourcing, and the commercial user writes commercial. Adding rows
--     here would change who sees what without anybody asking for it.
--
--  3. THE SEPARATION THE ROUTES REST ON
--     The document and the decision are deliberately in different modules. A
--     merchandiser raises a Performa Invoice under sourcing and can no longer
--     touch it once it is submitted; GM Boss decides under budget and never
--     needs a merchandiser's screens. Opening the budget module still is not
--     authority to approve — approval_authorities answers that, inside the
--     procedure, and refuses an approver who holds none or whose ceiling the
--     invoice exceeds.
--
--  Depends  : 017, 019, 020, 021, 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  The budget module's screens
--
--  Ordered as the work is done: what the money looks like, what the ceilings
--  are, what is waiting on a decision, what has been decided, and the rates a
--  foreign invoice is read at.
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT '/budget/dashboard'      AS route, 'Dashboard'       AS screen_name, NULL AS parent_route, 10 AS sort_order
    UNION ALL SELECT '/budget/ceilings',      'Budgets',         NULL, 20
    UNION ALL SELECT '/budget/approvals',     'PI Approvals',    NULL, 30
    UNION ALL SELECT '/budget/decisions',     'Decision Record', NULL, 40
    UNION ALL SELECT '/budget/exchange-rates', 'Exchange Rates', NULL, 50
) AS s
JOIN modules m ON m.module_key = 'budget'
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  The sourcing module's screens
--
--  In the order the work happens, which is the order Q17 puts it in: what the
--  order needs, what the store covers, and only then what has to be bought.
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT '/sourcing/dashboard'    AS route, 'Dashboard'         AS screen_name, NULL AS parent_route, 10 AS sort_order
    UNION ALL SELECT '/sourcing/requirements', 'Requirements',     NULL, 20
    UNION ALL SELECT '/sourcing/invoices',     'Performa Invoices', NULL, 30
) AS s
JOIN modules m ON m.module_key = 'sourcing'
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  The commercial module's screens
--
--  What happens after the price is approved: the money out, under a credit or
--  by transfer, and the goods in against the invoice.
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT '/commercial/dashboard'  AS route, 'Dashboard'          AS screen_name, NULL AS parent_route, 10 AS sort_order
    UNION ALL SELECT '/commercial/payments',          'Payments',           NULL, 20
    UNION ALL SELECT '/commercial/letters-of-credit', 'Letters of Credit',  NULL, 30
    UNION ALL SELECT '/commercial/goods-receipts',    'Goods Receipts',     NULL, 40
    UNION ALL SELECT '/commercial/exports',           'Exports',            NULL, 50
) AS s
JOIN modules m ON m.module_key = 'commercial'
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);
