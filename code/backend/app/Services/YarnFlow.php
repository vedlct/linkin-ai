<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Support\ActingContext;
use App\Support\Notify;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Illuminate\Support\Facades\DB;

/**
 * The yarn department's workflow, as Yarn_Department_Workflow_v3 sets it out,
 * each stage done by the person the workflow gives it to:
 *
 *   3  merchandiser   requirement = sample consumption × confirmed order qty
 *   4  merchandiser   dyeing order to the vendor
 *   5  merchandiser   hands the vendor PI to the yarn controller, who records it
 *   6  controller     receives the lot: Delivery Ref + allocation rows;
 *                     the merchandiser is informed, QC is notified
 *   7  QC team        inspected / accepted / rejected, status, remarks, date —
 *                     per delivery, each re-inspection a new revision
 *   8  controller     confirms the final accepted qty; the merchandiser is updated
 *   9  inventory      QC-accepted, confirmed qty only
 *
 * PI qty, factory received, QC accepted, QC rejected and outstanding are five
 * separate figures (rule D). Outstanding is PI qty minus the total received.
 */
class YarnFlow
{
    public const QC_STATUSES = ['Passed', 'Partially Accepted', 'Rejected'];

    /** Design's units, to KG. */
    private const TO_KG = ['KG' => 1.0, 'GM' => 0.001, 'LBS' => 0.45359237];

    public function company(): int
    {
        $company = ActingContext::companyId();

        abort_if($company === null, 403, 'No company is selected.');

        return $company;
    }

    // ------------------------------------------------- stage 3: requirement

    /**
     * Total Required Yarn = Sample Yarn Consumption × Confirmed Order Quantity,
     * style-wise and composition-wise, with the colour ways taken from the PO.
     */
    public function requirement(int $poId): array
    {
        $po = DB::table('purchase_orders as po')
            ->leftJoin('styles as s', 's.style_id', '=', 'po.style_id')
            ->leftJoin('buyers as b', 'b.buyer_id', '=', 'po.buyer_id')
            ->where('po.company_id', $this->company())
            ->whereNull('po.deleted_at')
            ->where('po.po_id', $poId)
            ->first(['po.po_id', 'po.po_number', 'po.order_qty', 'po.confirmed_qty', 'po.schedule_buyer_label', 's.style_no', 's.style_name', 'b.buyer_name']);

        abort_if($po === null, 404);

        // The buyer's confirmed quantity. An order entered from the buyer's PO
        // keeps it as the order quantity until a separate confirmation is
        // given, the same way Design reads it.
        $confirmed = (float) $po->confirmed_qty > 0 ? (float) $po->confirmed_qty : (float) $po->order_qty;

        // The PO's colour ways with their confirmed quantity. Where the PO
        // confirms only a total, it is shared as the PO splits its order qty.
        $items = DB::table('po_items as i')
            ->leftJoin('colours as c', 'c.colour_id', '=', 'i.colour_id')
            ->where('i.po_id', $poId)
            ->groupBy('i.colour_id', 'c.colour_name')
            ->selectRaw('i.colour_id, c.colour_name, SUM(i.order_qty) AS qty, SUM(i.confirmed_qty) AS confirmed')
            ->get()
            ->filter(fn ($c) => (float) $c->qty > 0 || (float) $c->confirmed > 0)
            ->values();
        $byItem = (float) $items->sum('confirmed') > 0;
        $split = (float) $items->sum('qty');
        // A colour way's share: its own confirmed qty, else the confirmed total
        // split as the PO splits its order qty.
        $ways = $items->isEmpty()
            ? collect([(object) ['colour_id' => null, 'colour' => '', 'qty' => $confirmed]])
            : $items->map(fn ($c) => (object) [
                'colour_id' => $c->colour_id,
                'colour' => (string) $c->colour_name,
                'qty' => $byItem ? (float) $c->confirmed : ($split > 0 ? round($confirmed * (float) $c->qty / $split, 2) : 0.0),
            ]);

        // Design's sample consumption: the order's own current sheet, or else
        // its style's — once Design has returned it.
        $sheet = DesignRequestService::sheetsFor([$poId])->get($poId);
        $returned = $sheet !== null && in_array($sheet->status, ['Submitted', 'Approved'], true);

        $consumption = ! $returned ? collect() : DB::table('design_consumption_items as i')
            ->join('materials as m', 'm.material_id', '=', 'i.material_id')
            ->join('units_of_measure as u', 'u.uom_id', '=', 'i.uom_id')
            ->leftJoin('colours as c', 'c.colour_id', '=', 'i.colour_id')
            ->where('i.request_id', $sheet->request_id)
            ->where('m.material_category', 'Yarn')
            ->get([
                'i.item_id', 'i.colour_id', 'i.size_id', 'c.colour_name', 'i.consumption_per_unit', 'i.wastage_pct',
                'i.combo_name', 'i.yarn_colour_name', 'i.yarn_colour_code', 'i.yarn_composition',
                'u.uom_code', 'u.uom_family', 'u.factor_to_base', 'i.yarn_count', 'm.material_name',
                'm.composition', 'm.count_or_spec',
            ]);

        $ordered = DB::table('yarn_dyeing_order_lines')->where('po_id', $poId)
            ->groupBy('composition', 'colour')->selectRaw('composition, colour, SUM(order_qty) AS qty')->get()
            ->mapWithKeys(fn ($r) => [mb_strtolower($r->composition."\u{0}".$r->colour) => (float) $r->qty]);

        $lines = [];
        $usesCombos = $consumption->contains(fn ($line) => filled($line->combo_name));
        $quantities = $usesCombos ? YarnConsumptionSheet::quantitiesFor((int) $sheet->request_id, $po->po_number) : null;
        $calculationQty = $quantities === null ? null : YarnConsumptionSheet::pieceCount($consumption, $quantities);
        $hasBreakdown = $usesCombos && YarnConsumptionSheet::hasCompleteQuantities($consumption, $quantities)
            && $calculationQty > 0;

        foreach ($usesCombos ? [] : $consumption as $item) {
            $composition = trim(($item->composition ?: $item->material_name).' '.($item->yarn_count ?: $item->count_or_spec ?: ''));
            $toKg = self::TO_KG[strtoupper((string) $item->uom_code)] ?? null;
            $perPc = (float) $item->consumption_per_unit;

            // A line for one colour way takes that colour; a line for every
            // colour is worked out for each of the PO's colour ways.
            $forWays = $item->colour_id
                ? $ways->filter(fn ($w) => (int) $w->colour_id === (int) $item->colour_id)->values()
                : $ways;

            if ($item->colour_id && $forWays->isEmpty()) {
                $forWays = collect([(object) ['colour' => (string) $item->colour_name, 'qty' => 0.0]]);
            }

            foreach ($forWays as $way) {
                $lines[] = [
                    'composition' => $composition,
                    'colour' => $way->colour,
                    'sample_consumption' => $perPc,
                    'unit' => (string) $item->uom_code,
                    'confirmed_qty' => (float) $way->qty,
                    'required_qty' => $toKg === null ? null : round($perPc * $toKg * (float) $way->qty, 3),
                    'ordered_qty' => $ordered[mb_strtolower($composition."\u{0}".$way->colour)] ?? 0.0,
                ];
            }
        }

        if ($usesCombos && $hasBreakdown) {
            $lines = $this->comboRequirementLines($consumption, $quantities, $ordered);
        }

        $blocked = match (true) {
            $confirmed <= 0 => 'not_confirmed',
            ! $returned => 'no_consumption',
            $usesCombos && ! $hasBreakdown => 'no_breakdown',
            $lines === [] => 'no_yarn',
            default => null,
        };

        return [
            'po_id' => (int) $po->po_id,
            'po_no' => $po->po_number,
            'style' => $po->style_no ?? $po->style_name ?? '',
            'buyer' => $po->buyer_name ?? $po->schedule_buyer_label ?? '',
            'confirmed_qty' => $confirmed,
            'calculation_qty' => $hasBreakdown ? $calculationQty : null,
            'design' => $sheet?->status,
            // Why no requirement can be worked out yet, if it cannot.
            'blocked' => $blocked,
            'lines' => $lines,
        ];
    }

    /** Combine yarn of the same composition and colour after applying each combo's quantity. */
    private function comboRequirementLines(Collection $consumption, array $quantities, Collection $ordered): array
    {
        $groups = [];
        foreach ($consumption as $item) {
            $combo = YarnConsumptionSheet::quantityKey($item->combo_name, null, null);
            $quantity = YarnConsumptionSheet::lineQuantity($item, $quantities) ?? 0;
            if ($quantity <= 0 || $item->uom_family !== 'weight') {
                continue;
            }

            $composition = YarnConsumptionSheet::compositionLabel(
                $item->yarn_composition ?: ($item->composition ?: $item->material_name),
                $item->yarn_count ?: ($item->count_or_spec ?? ''),
            );
            $colour = YarnConsumptionSheet::colourLabel(
                $item->yarn_colour_name ?: ($item->colour_name ?? ''), $item->yarn_colour_code ?? '',
            );
            $key = mb_strtolower($composition."\u{0}".$colour);
            $groups[$key] ??= ['composition' => $composition, 'colour' => $colour, 'combos' => [], 'required' => 0.0];
            $groups[$key]['combos'][$combo] = max($groups[$key]['combos'][$combo] ?? 0, $quantity);
            $net = (float) $item->consumption_per_unit * (float) $item->factor_to_base * $quantity;
            $groups[$key]['required'] += $net * (1 + (float) $item->wastage_pct / 100);
        }

        $lines = [];
        foreach ($groups as $key => $group) {
            $quantity = array_sum($group['combos']);
            $lines[] = [
                'composition' => $group['composition'],
                'colour' => $group['colour'],
                'sample_consumption' => round($group['required'] / $quantity, 5),
                'unit' => 'KG',
                'confirmed_qty' => $quantity,
                'required_qty' => round($group['required'], 3),
                'ordered_qty' => $ordered[$key] ?? 0.0,
            ];
        }

        return $lines;
    }

    // ------------------------------------------------ stage 4: dyeing order

    public function placeDyeingOrder(array $input, int $merchandiserId): array
    {
        $company = $this->company();
        $doNo = trim($input['do_no']);
        $supplier = trim($input['supplier']);

        if (DB::table('yarn_dyeing_orders')->where('company_id', $company)->where('do_no', $doNo)->exists()) {
            throw new DomainRuleException("Dyeing order {$doNo} already exists.", 'do_exists');
        }

        // Each line is checked against the requirement worked out here, so the
        // figures on the dyeing order are the stage 3 figures.
        $rows = [];
        $needs = [];

        foreach ($input['lines'] as $i => $line) {
            $poId = (int) $line['po_id'];
            $needs[$poId] ??= $this->requirement($poId);
            $need = $needs[$poId];

            if ($need['blocked'] !== null) {
                throw new DomainRuleException("{$need['po_no']}: the yarn requirement cannot be worked out yet.", 'requirement_missing');
            }

            $match = collect($need['lines'])->first(fn ($l) => mb_strtolower($l['composition']) === mb_strtolower(trim($line['composition']))
                && mb_strtolower($l['colour']) === mb_strtolower(trim((string) $line['colour'])));

            if ($match === null || $match['required_qty'] === null) {
                throw new DomainRuleException("{$need['po_no']}, line ".($i + 1).': this composition and colour are not in the requirement.', 'line_not_required');
            }

            $rows[] = [
                'po_id' => $poId,
                'po_no' => $need['po_no'],
                'buyer_name' => $need['buyer'],
                'style' => $need['style'],
                'composition' => $match['composition'],
                'colour' => $match['colour'],
                'sample_consumption' => $match['sample_consumption'],
                'consumption_unit' => $match['unit'],
                'confirmed_qty' => $match['confirmed_qty'],
                'required_qty' => $match['required_qty'],
                'order_qty' => $line['order_qty'],
            ];
        }

        $id = DB::transaction(function () use ($input, $company, $doNo, $supplier, $merchandiserId, $rows) {
            $id = DB::table('yarn_dyeing_orders')->insertGetId([
                'company_id' => $company,
                'do_no' => $doNo,
                'do_date' => $input['do_date'],
                'supplier_name' => $supplier,
                'supplier_id' => DB::table('suppliers')->whereNull('deleted_at')->where('supplier_name', $supplier)->value('supplier_id'),
                'merchandiser_id' => $merchandiserId,
                'remarks' => $input['remarks'] ?? null,
            ]);

            foreach ($rows as $row) {
                DB::table('yarn_dyeing_order_lines')->insert($row + ['dyeing_order_id' => $id]);
            }

            return $id;
        });

        return ['id' => $id, 'do_no' => $doNo];
    }

    // ------------------------------------------------ stage 5: PI handover

    public function handOver(array $input, int $merchandiserId, ?UploadedFile $file = null): array
    {
        $company = $this->company();
        $piNo = trim($input['pi_no']);
        $supplier = trim($input['supplier']);

        if (DB::table('yarn_pis')->where('company_id', $company)->where('pi_no', $piNo)->exists()) {
            throw new DomainRuleException("PI {$piNo} has already been handed over.", 'pi_exists');
        }

        $ids = collect($input['lines'])->pluck('do_line_id')->map(fn ($id) => (int) $id);
        $doLines = DB::table('yarn_dyeing_order_lines as l')
            ->join('yarn_dyeing_orders as d', 'd.dyeing_order_id', '=', 'l.dyeing_order_id')
            ->where('d.company_id', $company)
            ->whereIn('l.do_line_id', $ids)
            ->get(['l.*', 'd.supplier_name', 'd.do_no'])
            ->keyBy('do_line_id');

        if ($doLines->count() !== $ids->unique()->count()) {
            throw new DomainRuleException('A dyeing order line on this PI could not be found.', 'do_line_missing');
        }

        // The vendor issues the PI against its own dyeing order.
        $foreign = $doLines->first(fn ($l) => mb_strtolower(trim($l->supplier_name)) !== mb_strtolower($supplier));
        if ($foreign !== null) {
            throw new DomainRuleException("Dyeing order {$foreign->do_no} was placed with {$foreign->supplier_name}, not {$supplier}.", 'do_other_vendor');
        }

        // The PI document goes on the private disk; it is handed back through
        // the API, behind the same company check as the PI.
        $stored = null;
        if ($file !== null) {
            $stored = $file->storeAs(
                sprintf('yarn-pis/%d', $company),
                sprintf('%s.%s', Str::uuid(), strtolower($file->getClientOriginalExtension() ?: 'bin')),
                (string) config('erp.attachment_disk', 'local')
            );

            if ($stored === false) {
                throw new DomainRuleException('The PI file could not be saved. Try again.', 'file_not_stored');
            }
        }

        $piId = DB::transaction(function () use ($input, $company, $piNo, $supplier, $merchandiserId, $doLines, $stored, $file) {
            $piId = DB::table('yarn_pis')->insertGetId([
                'company_id' => $company,
                'pi_no' => $piNo,
                'pi_date' => $input['pi_date'] ?? null,
                'expected_date' => $input['expected_date'] ?? null,
                'supplier_name' => $supplier,
                'merchandiser_id' => $merchandiserId,
                'remarks' => $input['remarks'] ?? null,
                'file_path' => $stored ?: null,
                'file_name' => $stored ? mb_substr($file->getClientOriginalName(), 0, 255) : null,
                'handed_over_at' => now(),
            ]);

            foreach ($input['lines'] as $line) {
                $do = $doLines[(int) $line['do_line_id']];
                DB::table('yarn_pi_lines')->insert([
                    'pi_id' => $piId,
                    'do_line_id' => $do->do_line_id,
                    'po_id' => $do->po_id,
                    'po_no' => $do->po_no,
                    'style' => $do->style,
                    'composition' => $do->composition,
                    'colour' => $do->colour,
                    'pi_qty' => $line['pi_qty'],
                ]);
            }

            return $piId;
        });

        $merch = DB::table('users')->where('user_id', $merchandiserId)->value('full_name');
        $describe = collect($input['lines'])->map(function ($line) use ($doLines) {
            $do = $doLines[(int) $line['do_line_id']];

            return "{$do->po_no} · {$do->style} · {$do->composition} · {$do->colour}: ".$this->kg($line['pi_qty']).' KG';
        })->implode('; ');

        $expected = empty($input['expected_date']) ? '' : ' Expected delivery '.date('d M Y', strtotime($input['expected_date'])).'.';

        Notify::role('yarn_user', "PI handed over · {$piNo}", "{$merch} handed over PI {$piNo} from {$supplier}. {$describe}.{$expected} Record it and wait for the delivery.", '/yarn/pis');

        return ['pi_id' => $piId, 'pi_no' => $piNo];
    }

    /** Hand back the PI document, for this company's PIs only. */
    public function piFile(int $piId): StreamedResponse
    {
        $pi = DB::table('yarn_pis')->where('company_id', $this->company())->where('pi_id', $piId)->first(['file_path', 'file_name']);
        $disk = Storage::disk((string) config('erp.attachment_disk', 'local'));

        abort_if($pi === null || $pi->file_path === null || ! $disk->exists($pi->file_path), 404);

        return $disk->download($pi->file_path, $pi->file_name ?: basename($pi->file_path));
    }

    /** The yarn controller records the PI and waits for delivery. */
    public function record(int $piId): void
    {
        $pi = DB::table('yarn_pis')->where('company_id', $this->company())->where('pi_id', $piId)->first();

        abort_if($pi === null, 404);

        if ($pi->recorded_at !== null) {
            return;
        }

        DB::table('yarn_pis')->where('pi_id', $piId)->update(['recorded_by' => ActingContext::userId(), 'recorded_at' => now()]);

        Notify::user($pi->merchandiser_id ? (int) $pi->merchandiser_id : null, "PI recorded · {$pi->pi_no}",
            "The yarn controller recorded PI {$pi->pi_no} ({$pi->supplier_name}) and is waiting for the delivery.", '/merchandise/yarn-pi');
    }

    // ----------------------------------------------- stage 6: receiving

    public function receive(array $input): string
    {
        $company = $this->company();
        $supplier = trim($input['supplier']);
        $lineIds = collect($input['rows'])->pluck('line_id')->map(fn ($id) => (int) $id)->all();

        $lines = DB::table('yarn_pi_lines as l')
            ->join('yarn_pis as p', 'p.pi_id', '=', 'l.pi_id')
            ->where('p.company_id', $company)
            ->whereIn('l.line_id', $lineIds)
            ->get(['l.line_id', 'l.po_id', 'l.po_no', 'l.style', 'l.composition', 'l.colour', 'p.pi_no', 'p.supplier_name', 'p.merchandiser_id', 'p.recorded_at'])
            ->keyBy('line_id');

        if ($lines->count() !== count($lineIds)) {
            throw new DomainRuleException('A PI line on this delivery could not be found.', 'line_missing');
        }
        if ($lines->contains(fn ($l) => $l->recorded_at === null)) {
            throw new DomainRuleException('Record the PI before receiving against it.', 'pi_not_recorded');
        }
        if ($lines->contains(fn ($l) => mb_strtolower(trim($l->supplier_name)) !== mb_strtolower($supplier))) {
            throw new DomainRuleException("Every PI on this delivery must be from {$supplier}.", 'pi_other_vendor');
        }

        $ref = DB::transaction(function () use ($input, $company, $supplier) {
            // Locks this company's deliveries so two people saving at once do
            // not take the same Delivery Ref.
            DB::table('yarn_deliveries')->where('company_id', $company)->lockForUpdate()->count();
            $ref = $this->nextRef($company);

            $deliveryId = DB::table('yarn_deliveries')->insertGetId([
                'company_id' => $company,
                'delivery_ref' => $ref,
                'receive_date' => $input['receive_date'],
                'supplier_name' => $supplier,
                'challan_no' => $input['challan_no'] ?? null,
                'remarks' => $input['remarks'] ?? null,
                'received_by' => ActingContext::userId(),
            ]);

            foreach ($input['rows'] as $row) {
                DB::table('yarn_delivery_rows')->insert([
                    'delivery_id' => $deliveryId,
                    'line_id' => $row['line_id'],
                    'received_qty' => $row['qty'],
                    'lot_no' => $row['lot_no'] ?? null,
                ]);
            }

            return $ref;
        });

        $qtyOf = collect($input['rows'])->keyBy('line_id');
        $describe = fn ($group) => $group->map(fn ($l) => "{$l->pi_no} · {$l->po_no} · {$l->style} · {$l->colour}: ".$this->kg($qtyOf[$l->line_id]['qty']).' KG')->implode('; ');

        // The controller informs the merchandiser (stage 6)…
        foreach ($lines->groupBy('merchandiser_id') as $merchId => $group) {
            if ($merchId) {
                Notify::user((int) $merchId, "Yarn arrived · {$ref}", "{$supplier} delivered: ".$describe($group).'. Sent to QC.', '/merchandise/yarn-pi', (int) $group->first()->po_id);
            }
        }

        // …and notifies QC right after receipt (stage 7).
        Notify::role('qc_user', "Yarn to inspect · {$ref}", "{$supplier}, challan ".($input['challan_no'] ?? '—').': '.$describe($lines).'.', '/quality/yarn', null, 'warning');

        return $ref;
    }

    // ------------------------------------------------------ stage 7: QC

    /** QC's report on one delivery. Every report is a new revision. */
    public function qcReport(int $deliveryId, array $input): int
    {
        $delivery = $this->delivery($deliveryId);
        $rows = DB::table('yarn_delivery_rows')->where('delivery_id', $deliveryId)->get()->keyBy('row_id');
        $given = collect($input['rows'])->keyBy(fn ($r) => (int) $r['row_id']);

        if ($given->keys()->sort()->values()->all() !== $rows->keys()->map(fn ($k) => (int) $k)->sort()->values()->all()) {
            throw new DomainRuleException('The QC report must give every allocation row of this delivery.', 'qc_rows');
        }

        foreach ($given as $rowId => $r) {
            $received = (float) $rows[$rowId]->received_qty;
            $inspected = (float) $r['inspected'];

            if ($inspected > $received + 0.0005) {
                throw new DomainRuleException('Inspected cannot be more than the received qty ('.$this->kg($received).' KG).', 'qc_over');
            }
            if ((float) $r['accepted'] + (float) $r['rejected'] > $inspected + 0.0005) {
                throw new DomainRuleException('Accepted + Rejected cannot be more than the inspected qty.', 'qc_over');
            }
        }

        $rev = DB::transaction(function () use ($deliveryId, $input, $given) {
            $rev = (int) DB::table('yarn_qc_reports')->where('delivery_id', $deliveryId)->lockForUpdate()->max('rev_no') + 1;
            $qcId = DB::table('yarn_qc_reports')->insertGetId([
                'delivery_id' => $deliveryId,
                'rev_no' => $rev,
                'qc_date' => $input['qc_date'],
                'qc_status' => $input['qc_status'],
                'remarks' => $input['remarks'] ?? null,
                'inspected_by' => ActingContext::userId(),
            ]);

            foreach ($given as $rowId => $r) {
                DB::table('yarn_qc_report_rows')->insert([
                    'qc_id' => $qcId,
                    'row_id' => $rowId,
                    'inspected_qty' => $r['inspected'],
                    'accepted_qty' => $r['accepted'],
                    'rejected_qty' => $r['rejected'],
                ]);
            }

            return $rev;
        });

        $accepted = $given->sum(fn ($r) => (float) $r['accepted']);
        $rejected = $given->sum(fn ($r) => (float) $r['rejected']);

        Notify::role('yarn_user', "QC report · {$delivery->delivery_ref}".($rev > 1 ? " (rev {$rev})" : ''),
            "{$input['qc_status']}: accepted ".$this->kg($accepted).' KG, rejected '.$this->kg($rejected).' KG'.(! empty($input['remarks']) ? " ({$input['remarks']})" : '').'. Review and confirm the final accepted qty.',
            '/yarn/inspection', null, $rejected > 0 ? 'warning' : 'info');

        return $rev;
    }

    // -------------------------------------------- stage 8: confirmation

    public function confirm(int $deliveryId): int
    {
        $delivery = $this->delivery($deliveryId);
        $report = DB::table('yarn_qc_reports')->where('delivery_id', $deliveryId)->orderByDesc('rev_no')->first();

        if ($report === null) {
            throw new DomainRuleException('QC has not reported on this delivery yet.', 'qc_missing');
        }
        if ($report->confirmed_at !== null) {
            return (int) $report->rev_no;
        }

        DB::table('yarn_qc_reports')->where('qc_id', $report->qc_id)->update(['confirmed_by' => ActingContext::userId(), 'confirmed_at' => now()]);

        // The merchandiser is updated with the qty and the QC status.
        $rows = DB::table('yarn_qc_report_rows as q')
            ->join('yarn_delivery_rows as r', 'r.row_id', '=', 'q.row_id')
            ->join('yarn_pi_lines as l', 'l.line_id', '=', 'r.line_id')
            ->join('yarn_pis as p', 'p.pi_id', '=', 'l.pi_id')
            ->where('q.qc_id', $report->qc_id)
            ->get(['q.accepted_qty', 'q.rejected_qty', 'r.received_qty', 'l.line_id', 'l.po_id', 'l.po_no', 'l.style', 'l.colour', 'p.pi_no', 'p.merchandiser_id']);
        $outstanding = $this->lines()->keyBy('id');

        foreach ($rows->groupBy('merchandiser_id') as $merchId => $group) {
            if (! $merchId) {
                continue;
            }
            $text = $group->map(fn ($r) => "{$r->pi_no} · {$r->po_no} · {$r->style} · {$r->colour}: received ".$this->kg($r->received_qty)
                .', final accepted '.$this->kg($r->accepted_qty).', rejected '.$this->kg($r->rejected_qty)
                .' KG, outstanding '.$this->kg($outstanding[(int) $r->line_id]['outstanding'] ?? 0).' KG')->implode('; ');

            Notify::user((int) $merchId, "Final qty · {$delivery->delivery_ref}", "QC status {$report->qc_status}. {$text}.", '/merchandise/yarn-pi',
                (int) $group->first()->po_id, (float) $group->sum('rejected_qty') > 0 ? 'warning' : 'success');
        }

        return (int) $report->rev_no;
    }

    // --------------------------------------------------------- reading

    public function dyeingOrders(?int $merchandiserId = null): Collection
    {
        $heads = DB::table('yarn_dyeing_orders as d')
            ->leftJoin('users as u', 'u.user_id', '=', 'd.merchandiser_id')
            ->where('d.company_id', $this->company())
            ->when($merchandiserId, fn ($q, $id) => $q->where('d.merchandiser_id', $id))
            ->orderByDesc('d.dyeing_order_id')
            ->get(['d.*', 'u.full_name as merchandiser']);

        $lines = DB::table('yarn_dyeing_order_lines as l')
            ->leftJoin(DB::raw('(SELECT do_line_id, SUM(pi_qty) AS pi_qty FROM yarn_pi_lines GROUP BY do_line_id) AS pi'), 'pi.do_line_id', '=', 'l.do_line_id')
            ->whereIn('l.dyeing_order_id', $heads->pluck('dyeing_order_id'))
            ->orderBy('l.do_line_id')
            ->get(['l.*', 'pi.pi_qty'])
            ->groupBy('dyeing_order_id');

        return $heads->map(fn ($d) => [
            'id' => (int) $d->dyeing_order_id,
            'do_no' => $d->do_no,
            'do_date' => $d->do_date,
            'supplier' => $d->supplier_name,
            'merchandiser_id' => $d->merchandiser_id ? (int) $d->merchandiser_id : null,
            'merchandiser' => $d->merchandiser,
            'remarks' => $d->remarks,
            'lines' => ($lines[$d->dyeing_order_id] ?? collect())->map(fn ($l) => [
                'id' => (int) $l->do_line_id,
                'po_id' => (int) $l->po_id,
                'po_no' => $l->po_no,
                'buyer' => $l->buyer_name,
                'style' => $l->style,
                'composition' => $l->composition,
                'colour' => $l->colour,
                'sample_consumption' => (float) $l->sample_consumption,
                'unit' => $l->consumption_unit,
                'confirmed_qty' => (float) $l->confirmed_qty,
                'required_qty' => (float) $l->required_qty,
                'order_qty' => (float) $l->order_qty,
                'pi_qty' => round((float) $l->pi_qty, 3),
            ])->values()->all(),
        ])->values();
    }

    /** PI lines with the five figures (rule D). */
    public function lines(?int $merchandiserId = null): Collection
    {
        $accepted = $this->confirmedRows();

        return DB::table('yarn_pi_lines as l')
            ->join('yarn_pis as p', 'p.pi_id', '=', 'l.pi_id')
            ->join('yarn_dyeing_order_lines as dl', 'dl.do_line_id', '=', 'l.do_line_id')
            ->join('yarn_dyeing_orders as d', 'd.dyeing_order_id', '=', 'dl.dyeing_order_id')
            ->leftJoin('users as u', 'u.user_id', '=', 'p.merchandiser_id')
            ->leftJoin('yarn_delivery_rows as r', 'r.line_id', '=', 'l.line_id')
            ->leftJoinSub($accepted, 'qc', 'qc.row_id', '=', 'r.row_id')
            ->where('p.company_id', $this->company())
            ->when($merchandiserId, fn ($q, $id) => $q->where('p.merchandiser_id', $id))
            ->groupBy('l.line_id')
            ->orderBy('l.po_no')->orderBy('l.style')->orderBy('l.composition')->orderBy('l.line_id')
            ->selectRaw('l.line_id, l.pi_id, l.po_id, l.po_no, l.style, l.composition, l.colour, l.pi_qty,
                ANY_VALUE(dl.buyer_name) AS buyer, ANY_VALUE(dl.required_qty) AS required_qty, ANY_VALUE(dl.confirmed_qty) AS order_qty,
                ANY_VALUE(dl.sample_consumption) AS sample_consumption, ANY_VALUE(dl.consumption_unit) AS consumption_unit, ANY_VALUE(p.expected_date) AS expected_date, ANY_VALUE(d.do_no) AS do_no,
                ANY_VALUE(p.pi_no) AS pi_no, ANY_VALUE(p.pi_date) AS pi_date, ANY_VALUE(p.supplier_name) AS supplier,
                ANY_VALUE(p.merchandiser_id) AS merchandiser_id, ANY_VALUE(u.full_name) AS merchandiser, ANY_VALUE(p.recorded_at) AS recorded_at,
                COALESCE(SUM(r.received_qty), 0) AS received,
                COALESCE(SUM(qc.accepted_qty), 0) AS accepted,
                COALESCE(SUM(qc.rejected_qty), 0) AS rejected')
            ->get()
            ->map(fn ($l) => [
                'id' => (int) $l->line_id,
                'pi_id' => (int) $l->pi_id,
                'pi_no' => $l->pi_no,
                'pi_date' => $l->pi_date,
                'do_no' => $l->do_no,
                'supplier' => $l->supplier,
                'merchandiser_id' => $l->merchandiser_id ? (int) $l->merchandiser_id : null,
                'merchandiser' => $l->merchandiser,
                'recorded' => $l->recorded_at !== null,
                'po_id' => (int) $l->po_id,
                'po_no' => $l->po_no,
                'buyer' => $l->buyer,
                'style' => $l->style,
                'composition' => $l->composition,
                'colour' => $l->colour,
                'order_qty' => (float) $l->order_qty,
                'sample_consumption' => (float) $l->sample_consumption,
                'unit' => $l->consumption_unit,
                'required_qty' => (float) $l->required_qty,
                'expected_date' => $l->expected_date,
                'pi_qty' => (float) $l->pi_qty,
                'received' => round((float) $l->received, 3),
                'accepted' => round((float) $l->accepted, 3),
                'rejected' => round((float) $l->rejected, 3),
                'outstanding' => max(round((float) $l->pi_qty - (float) $l->received, 3), 0),
            ])->values();
    }

    /** One row per PI. */
    public function pis(?int $merchandiserId = null): Collection
    {
        $lines = $this->lines($merchandiserId)->groupBy('pi_id');
        $heads = DB::table('yarn_pis as p')
            ->leftJoin('users as m', 'm.user_id', '=', 'p.merchandiser_id')
            ->leftJoin('users as c', 'c.user_id', '=', 'p.recorded_by')
            ->where('p.company_id', $this->company())
            ->when($merchandiserId, fn ($q, $id) => $q->where('p.merchandiser_id', $id))
            ->orderByDesc('p.pi_id')
            ->get(['p.*', 'm.full_name as merchandiser', 'c.full_name as recorded_by_name']);

        return $heads->map(function ($p) use ($lines) {
            $group = ($lines[(int) $p->pi_id] ?? collect())->values();
            $received = round($group->sum('received'), 3);
            $outstanding = round($group->sum('outstanding'), 3);

            return [
                'id' => (int) $p->pi_id,
                'pi_no' => $p->pi_no,
                'pi_date' => $p->pi_date,
                'expected_date' => $p->expected_date,
                'supplier' => $p->supplier_name,
                'remarks' => $p->remarks,
                'file_name' => $p->file_name,
                'has_file' => $p->file_path !== null,
                'merchandiser_id' => $p->merchandiser_id ? (int) $p->merchandiser_id : null,
                'merchandiser' => $p->merchandiser,
                'handed_over_at' => $p->handed_over_at,
                'recorded_at' => $p->recorded_at,
                'recorded_by' => $p->recorded_by_name,
                'pi_qty' => round($group->sum('pi_qty'), 3),
                'received' => $received,
                'accepted' => round($group->sum('accepted'), 3),
                'rejected' => round($group->sum('rejected'), 3),
                'outstanding' => $outstanding,
                'state' => $p->recorded_at === null ? 'Handed over'
                    : ($received <= 0 ? 'Waiting for delivery' : ($outstanding > 0 ? 'Partly delivered' : 'Delivered')),
                'lines' => $group->all(),
            ];
        })->values();
    }

    /** Deliveries with their allocation rows and every QC revision. */
    public function deliveries(?int $merchandiserId = null): Collection
    {
        $rows = DB::table('yarn_delivery_rows as r')
            ->join('yarn_deliveries as d', 'd.delivery_id', '=', 'r.delivery_id')
            ->join('yarn_pi_lines as l', 'l.line_id', '=', 'r.line_id')
            ->join('yarn_pis as p', 'p.pi_id', '=', 'l.pi_id')
            ->join('yarn_dyeing_order_lines as dl', 'dl.do_line_id', '=', 'l.do_line_id')
            ->leftJoin('users as u', 'u.user_id', '=', 'p.merchandiser_id')
            ->where('d.company_id', $this->company())
            ->when($merchandiserId, fn ($q, $id) => $q->where('p.merchandiser_id', $id))
            ->orderBy('r.row_id')
            ->get(['r.row_id', 'r.delivery_id', 'r.line_id', 'r.received_qty', 'r.lot_no', 'l.po_id', 'l.po_no', 'l.style', 'l.composition', 'l.colour',
                'dl.buyer_name', 'p.pi_no', 'u.full_name as merchandiser'])
            ->groupBy('delivery_id');

        $heads = DB::table('yarn_deliveries as d')
            ->leftJoin('users as u', 'u.user_id', '=', 'd.received_by')
            ->whereIn('d.delivery_id', $rows->keys())
            ->orderByDesc('d.delivery_id')
            ->get(['d.*', 'u.full_name as received_by_name']);

        $reports = DB::table('yarn_qc_reports as q')
            ->leftJoin('users as i', 'i.user_id', '=', 'q.inspected_by')
            ->leftJoin('users as c', 'c.user_id', '=', 'q.confirmed_by')
            ->whereIn('q.delivery_id', $rows->keys())
            ->orderBy('q.rev_no')
            ->get(['q.*', 'i.full_name as inspector', 'c.full_name as confirmer']);
        $reportRows = DB::table('yarn_qc_report_rows')->whereIn('qc_id', $reports->pluck('qc_id'))->get()->groupBy('qc_id');
        $reports = $reports->groupBy('delivery_id');

        return $heads->map(function ($d) use ($rows, $reports, $reportRows) {
            $mine = $rows[$d->delivery_id];
            $ids = $mine->pluck('row_id')->map(fn ($id) => (int) $id)->all();

            $qc = ($reports[$d->delivery_id] ?? collect())->map(fn ($q) => [
                'rev' => (int) $q->rev_no,
                'date' => $q->qc_date,
                'status' => $q->qc_status,
                'remarks' => $q->remarks,
                'inspected_by' => $q->inspector,
                'confirmed_by' => $q->confirmer,
                'confirmed_at' => $q->confirmed_at,
                'rows' => ($reportRows[$q->qc_id] ?? collect())
                    ->filter(fn ($r) => in_array((int) $r->row_id, $ids, true))
                    ->mapWithKeys(fn ($r) => [(int) $r->row_id => [
                        'inspected' => (float) $r->inspected_qty,
                        'accepted' => (float) $r->accepted_qty,
                        'rejected' => (float) $r->rejected_qty,
                    ]])->all(),
            ])->values();
            $latest = $qc->last();

            return [
                'id' => (int) $d->delivery_id,
                'ref' => $d->delivery_ref,
                'date' => $d->receive_date,
                'supplier' => $d->supplier_name,
                'challan' => $d->challan_no,
                'remarks' => $d->remarks,
                'received_by' => $d->received_by_name,
                'stage' => $latest === null ? 'Waiting for QC' : ($latest['confirmed_at'] === null ? 'To confirm' : 'Confirmed'),
                'rows' => $mine->map(fn ($r) => [
                    'id' => (int) $r->row_id,
                    'line_id' => (int) $r->line_id,
                    'pi_no' => $r->pi_no,
                    'po_id' => (int) $r->po_id,
                    'po_no' => $r->po_no,
                    'buyer' => $r->buyer_name,
                    'style' => $r->style,
                    'composition' => $r->composition,
                    'colour' => $r->colour,
                    'received' => (float) $r->received_qty,
                    'lot' => $r->lot_no,
                    'merchandiser' => $r->merchandiser,
                ])->values()->all(),
                'qc' => $qc->all(),
                'confirmed' => $qc->whereNotNull('confirmed_at')->last(),
            ];
        })->values();
    }

    public function nextRef(int $company): string
    {
        $last = DB::table('yarn_deliveries')->where('company_id', $company)
            ->selectRaw('MAX(CAST(SUBSTRING(delivery_ref, 5) AS UNSIGNED)) AS n')->value('n');

        return 'DEL-'.str_pad((string) (((int) $last) + 1), 4, '0', STR_PAD_LEFT);
    }

    public function kg($value): string
    {
        return rtrim(rtrim(number_format((float) $value, 3, '.', ','), '0'), '.');
    }

    // ---------------------------------------------------------- internals

    private function delivery(int $deliveryId): object
    {
        $delivery = DB::table('yarn_deliveries')->where('company_id', $this->company())->where('delivery_id', $deliveryId)->first();

        abort_if($delivery === null, 404);

        return $delivery;
    }

    /** Per allocation row: the figures of the latest QC report the controller confirmed. */
    private function confirmedRows()
    {
        return DB::table('yarn_qc_report_rows as qr')
            ->join('yarn_qc_reports as q', 'q.qc_id', '=', 'qr.qc_id')
            ->join(DB::raw('(SELECT delivery_id, MAX(rev_no) AS rev_no FROM yarn_qc_reports WHERE confirmed_at IS NOT NULL GROUP BY delivery_id) AS m'), function ($j) {
                $j->on('m.delivery_id', '=', 'q.delivery_id')->on('m.rev_no', '=', 'q.rev_no');
            })
            ->select(['qr.row_id', 'qr.accepted_qty', 'qr.rejected_qty']);
    }
}
