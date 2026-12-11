<?php

namespace App\Services;

use App\Support\ActingContext;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What each order's materials are doing, read from the departments that own them.
 *
 * The PO list shows a merchandiser two blocks of columns beside every order —
 * the yarn for it and the accessories for it: who is supplying, when it is
 * expected, whether it passed inspection, how much arrived, how much went to
 * the floor, what is left.
 *
 * Those figures used to be worked out in the browser from a pile of mock
 * deliveries and stock movements, with two of the inputs read out of the
 * viewer's own localStorage. That made them one person's numbers: a second
 * merchandiser at the next desk saw different ones for the same order, and
 * neither matched what yarn and the store were looking at.
 *
 * They are read here instead, from the rows those departments actually work on.
 * The quantities come from stock_items, whose received, issued and on-hand
 * columns the ledger keeps — so this is not a second opinion about the stock,
 * it is the stock.
 */
class OrderMaterialViewService
{
    /**
     * Keyed by po_id, so the list can look each order up as it draws a row.
     *
     * Every order asked about gets an entry, including the ones nothing has
     * happened to yet. A missing key and a zero are different answers, and a
     * screen cannot tell them apart once they arrive as the same blank.
     *
     * @param  list<int>  $poIds
     * @return array<int, array<string, mixed>>
     */
    public function forOrders(array $poIds): array
    {
        if ($poIds === []) {
            return [];
        }

        $stock = $this->stockByOrder($poIds);
        $yarnOrders = $this->latestYarnOrders($poIds);
        $yarnInspections = $this->latestYarnInspections($poIds);
        $receipts = $this->latestAccessoryReceipts($poIds);
        $storeInspections = $this->latestStoreInspections($poIds);

        // What each department has written by hand, for the orders its own
        // transactions say nothing about.
        $kept = app(DepartmentProgressService::class)->forOrders($poIds);

        $out = [];

        foreach ($poIds as $poId) {
            $hand = $kept[$poId] ?? null;
            $yarnStock = $stock[$poId]['Yarn'] ?? $this->byHand($hand?->yarn_received_kg, $hand?->yarn_issued_kg);
            $storeStock = $stock[$poId]['Accessory'] ?? $this->byHand($hand?->store_received_qty, $hand?->store_issued_qty);

            $out[$poId] = [
                'po_id' => $poId,
                'yarn' => [
                    'supplier' => $yarnOrders[$poId]->supplier ?? $hand?->yarn_supplier,
                    'eta' => $yarnOrders[$poId]->expected_arrival ?? $hand?->yarn_eta,
                    'order_status' => $yarnOrders[$poId]->status ?? null,
                    'inspection_status' => $yarnInspections[$poId]->verdict ?? $hand?->yarn_inspection_status,
                    'inspection_date' => $yarnInspections[$poId]->inspected_at ?? $hand?->yarn_inspection_date,
                    'received_qty' => $yarnStock['received'],
                    'issued_qty' => $yarnStock['issued'],
                    'stock_balance' => $yarnStock['balance'],
                    'remarks' => $hand?->yarn_remarks,
                    'updated_at' => $hand?->yarn_updated_at,
                ],
                'accessories' => [
                    'supplier' => $receipts[$poId]->supplier ?? $hand?->store_supplier,
                    'eta' => $receipts[$poId]->receive_date ?? $hand?->store_eta,
                    'inspection_status' => $storeInspections[$poId]->inspection_status ?? $hand?->store_inspection_status,
                    'inspection_date' => $storeInspections[$poId]->inspected_at ?? $hand?->store_inspection_date,
                    'received_qty' => $storeStock['received'],
                    'issued_qty' => $storeStock['issued'],
                    'stock_balance' => $storeStock['balance'],
                    'remarks' => $hand?->store_remarks,
                    'updated_at' => $hand?->store_updated_at,
                ],
            ];
        }

        return $out;
    }

    /** @return array{received: float, issued: float, balance: float} */
    private function byHand(mixed $received, mixed $issued): array
    {
        $received = (float) ($received ?? 0);
        $issued = (float) ($issued ?? 0);

        return ['received' => $received, 'issued' => $issued, 'balance' => round($received - $issued, 3)];
    }

    /**
     * Received, issued and on hand per order, split by what kind of thing it is.
     *
     * Read from stock_items rather than added up from deliveries. Those columns
     * are the ledger's running totals, and what is on hand is generated from
     * them — so a figure here cannot drift from what the store sees on its own
     * screen, which is the entire reason for reading them.
     *
     * @param  list<int>  $poIds
     * @return array<int, array<string, array<string, float>>>
     */
    private function stockByOrder(array $poIds): array
    {
        $rows = DB::table('stock_items as si')
            ->join('materials as m', 'm.material_id', '=', 'si.material_id')
            ->whereIn('si.po_id', $poIds)
            ->where('m.company_id', ActingContext::companyId())
            ->groupBy('si.po_id', 'm.material_category')
            ->get([
                'si.po_id',
                'm.material_category as category',
                DB::raw('COALESCE(SUM(si.qty_received), 0) as received'),
                DB::raw('COALESCE(SUM(si.qty_issued), 0) as issued'),
                DB::raw('COALESCE(SUM(si.qty_on_hand), 0) as balance'),
            ]);

        $out = [];

        foreach ($rows as $row) {
            $out[(int) $row->po_id][$row->category] = [
                'received' => (float) $row->received,
                'issued' => (float) $row->issued,
                'balance' => (float) $row->balance,
            ];
        }

        return $out;
    }

    /**
     * The most recent yarn order placed against each PO.
     *
     * An order's yarn may be bought more than once — a short delivery is made up
     * by a second order. The list has one column for the supplier, so it shows
     * the latest, which is the one anybody is currently chasing.
     *
     * @param  list<int>  $poIds
     */
    private function latestYarnOrders(array $poIds): Collection
    {
        return DB::table('yarn_supplier_orders as o')
            ->leftJoin('suppliers as s', 's.supplier_id', '=', 'o.supplier_id')
            ->whereIn('o.po_id', $poIds)
            ->where('o.company_id', ActingContext::companyId())
            ->where('o.item_category', 'Yarn')
            // Oldest first, and keyed afterwards: keyBy keeps the last row it
            // sees, so the newest order is the one that survives.
            ->orderBy('o.po_id')
            ->orderBy('o.order_id')
            ->get(['o.po_id', 's.supplier_name as supplier', 'o.expected_arrival', 'o.status'])
            ->keyBy(fn ($row) => (int) $row->po_id);
    }

    /**
     * The most recent yarn inspection for each PO.
     *
     * @param  list<int>  $poIds
     */
    private function latestYarnInspections(array $poIds): Collection
    {
        return DB::table('yarn_batch_inspections as i')
            ->join('yarn_delivery_batches as b', 'b.batch_id', '=', 'i.batch_id')
            ->join('purchase_orders as po', 'po.po_id', '=', 'b.po_id')
            ->whereIn('b.po_id', $poIds)
            ->where('po.company_id', ActingContext::companyId())
            ->orderBy('b.po_id')
            ->orderBy('i.inspected_at')
            ->orderBy('i.inspection_id')
            ->get(['b.po_id', 'i.verdict', 'i.inspected_at'])
            ->keyBy(fn ($row) => (int) $row->po_id);
    }

    /**
     * The most recent accessories delivery against each PO.
     *
     * @param  list<int>  $poIds
     */
    private function latestAccessoryReceipts(array $poIds): Collection
    {
        return DB::table('store_accessory_receipts as r')
            ->leftJoin('suppliers as s', 's.supplier_id', '=', 'r.supplier_id')
            ->whereIn('r.po_id', $poIds)
            ->where('r.company_id', ActingContext::companyId())
            ->orderBy('r.po_id')
            ->orderBy('r.receive_date')
            ->orderBy('r.receipt_id')
            ->get(['r.po_id', 's.supplier_name as supplier', 'r.receive_date'])
            ->keyBy(fn ($row) => (int) $row->po_id);
    }

    /**
     * The most recent accessories inspection for each PO.
     *
     * @param  list<int>  $poIds
     */
    private function latestStoreInspections(array $poIds): Collection
    {
        return DB::table('store_inspections as i')
            ->join('store_accessory_receipts as r', 'r.receipt_id', '=', 'i.receipt_id')
            ->whereIn('r.po_id', $poIds)
            ->where('r.company_id', ActingContext::companyId())
            ->orderBy('r.po_id')
            ->orderBy('i.inspected_at')
            ->orderBy('i.inspection_id')
            ->get(['r.po_id', 'i.inspection_status', 'i.inspected_at'])
            ->keyBy(fn ($row) => (int) $row->po_id);
    }
}
