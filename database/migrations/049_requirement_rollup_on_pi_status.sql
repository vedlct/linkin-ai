-- =============================================================================
--  Linkin AI ERP  ·  Migration 049  ·  An Order Nobody Counted
-- -----------------------------------------------------------------------------
--  WHAT WAS WRONG
--
--  A requirement's ordered_qty is the roll-up of the invoice lines raised
--  against it, counting only invoices that have left the merchandiser's hands:
--
--      AND p.status NOT IN ('Rejected','Cancelled','Draft')
--
--  Migration 025 keeps that figure with two triggers, trg_pi_line_ai and
--  trg_pi_line_au — both on supplier_pi_lines. Neither fires when the invoice's
--  own status changes, and that is the only moment the condition above can turn
--  from false to true.
--
--  So the sequence a merchandiser actually performs never counted:
--
--      raise the invoice          → status Draft, lines inserted → excluded, 0
--      send it for a decision     → status Submitted             → nothing fires
--      GM Boss approves it        → status Approved              → nothing fires
--
--  The requirement went on reporting nothing ordered and its uncovered_qty went
--  on showing the whole shortfall — so a merchandiser reading "still to buy"
--  would buy it a second time. The figure only ever corrected itself if
--  somebody happened to edit a line afterwards.
--
--  THE FIX
--
--  A third trigger, on the invoice rather than its lines, recomputing the same
--  two figures for every requirement the invoice touches whenever its status
--  moves. The arithmetic is copied from 025 deliberately: three places writing
--  one figure must write it the same way.
--
--  A rejection or a cancellation runs through the same path, so an invoice that
--  is refused releases the quantity it was holding — which is the other half of
--  the same fault, and would have left a requirement looking covered by an
--  order that had been turned down.
--
--  Existing rows are corrected below, once.
--
--  Depends  : 019, 020, 025
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

DELIMITER $$

DROP TRIGGER IF EXISTS trg_pi_status_au$$
CREATE TRIGGER trg_pi_status_au
AFTER UPDATE ON supplier_pis
FOR EACH ROW
BEGIN
    IF NEW.status <> OLD.status THEN
        UPDATE raw_material_requirements r
           SET r.ordered_qty  = (SELECT COALESCE(SUM(l.quantity), 0)
                                   FROM supplier_pi_lines l
                                   JOIN supplier_pis p ON p.pi_id = l.pi_id
                                  WHERE l.requirement_id = r.requirement_id
                                    AND p.status NOT IN ('Rejected','Cancelled','Draft')),
               r.received_qty = (SELECT COALESCE(SUM(l.received_qty), 0)
                                   FROM supplier_pi_lines l
                                  WHERE l.requirement_id = r.requirement_id)
         WHERE r.requirement_id IN (SELECT DISTINCT l.requirement_id
                                      FROM supplier_pi_lines l
                                     WHERE l.pi_id = NEW.pi_id
                                       AND l.requirement_id IS NOT NULL);
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  Requirements whose ordered quantity was never counted
--
--  Recalculated from the invoice lines themselves, which were always right —
--  the fault was in when the roll-up ran, not in what it summed.
-- -----------------------------------------------------------------------------
UPDATE raw_material_requirements r
   SET r.ordered_qty  = (SELECT COALESCE(SUM(l.quantity), 0)
                           FROM supplier_pi_lines l
                           JOIN supplier_pis p ON p.pi_id = l.pi_id
                          WHERE l.requirement_id = r.requirement_id
                            AND p.status NOT IN ('Rejected','Cancelled','Draft')),
       r.received_qty = (SELECT COALESCE(SUM(l.received_qty), 0)
                           FROM supplier_pi_lines l
                          WHERE l.requirement_id = r.requirement_id)
 WHERE r.requirement_id IN (SELECT DISTINCT l.requirement_id
                              FROM supplier_pi_lines l
                             WHERE l.requirement_id IS NOT NULL);
