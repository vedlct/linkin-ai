<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\DesignConsumptionRequest;
use App\Support\ActingContext;
use Illuminate\Support\Facades\DB;

/** Direct sheet receipt/testing; deliberately does not post PI stock or financial entries. */
class ConsumptionHandover
{
    public function listing(): array
    {
        return $this->query()->orderByDesc('handover_id')->limit(500)->get()
            ->map(fn ($row) => $this->present($row))->all();
    }

    private function query()
    {
        abort_unless(ActingContext::companyId(), 403);

        return DB::table('consumption_handovers')->where('company_id', ActingContext::companyId());
    }

    public function send(int $requestId, string $poNumber): array
    {
        return DB::transaction(function () use ($requestId, $poNumber) {
            $sheet = DesignConsumptionRequest::query()->lockForUpdate()->findOrFail($requestId);
            if (! $sheet->is_current || $sheet->status !== 'Approved') {
                throw new DomainRuleException('Approve the current sheet before sending it to Yarn.', 'not_approved');
            }
            $poNumber = trim($poNumber);
            $saved = DB::table('design_consumption_breakdowns')->where('request_id', $requestId)->where('po_number', $poNumber)->first();
            if ($poNumber === '' || ! $saved) {
                throw new DomainRuleException('Save a named PO breakdown with the final quantities first.', 'no_breakdown');
            }
            if ($this->query()->where('request_id', $requestId)->where('po_number', $poNumber)->exists()) {
                throw new DomainRuleException('This PO breakdown has already been sent. Open its handover.', 'already_sent', 409);
            }
            $quantities = json_decode($saved->quantities, true, flags: JSON_THROW_ON_ERROR);
            $suppliers = json_decode($saved->suppliers, true, flags: JSON_THROW_ON_ERROR);
            $items = $sheet->items()->with(['material', 'uom', 'colour'])->get();
            $keys = $items->map(fn ($i) => YarnConsumptionSheet::quantityKey($i->combo_name, $i->colour_id, $i->size_id))->unique();
            if ($keys->isEmpty() || $keys->contains(fn ($key) => ! array_key_exists($key, $quantities)) || array_sum($quantities) <= 0) {
                throw new DomainRuleException('Enter final quantities for every combo; at least one must be positive.', 'incomplete_quantities');
            }
            $lines = $items->map(function ($item) use ($quantities, $suppliers) {
                $key = YarnConsumptionSheet::quantityKey($item->combo_name, $item->colour_id, $item->size_id);
                $pieces = $quantities[$key];
                $weight = $item->uom?->uom_family === 'weight' ? (float) $item->uom->factor_to_base / 0.45359237 : null;
                $perPiece = (float) $item->consumption_per_unit;
                $net = $perPiece * $pieces;
                $gross = $net * (1 + (float) $item->wastage_pct / 100);

                return [
                    'source_item_id' => (int) $item->getKey(), 'combo' => $item->combo_name,
                    'name' => $item->material?->material_name, 'category' => $item->material?->material_category,
                    'colour' => YarnConsumptionSheet::colourLabel($item->yarn_colour_name ?: ($item->colour?->colour_name ?? ''), $item->yarn_colour_code ?? ''),
                    'composition' => YarnConsumptionSheet::compositionLabel($item->yarn_composition ?: ($item->material?->composition ?? ''), $item->yarn_count ?? ''),
                    'supplier' => $suppliers[$item->getKey()] ?? '', 'pieces' => $pieces,
                    'per_piece' => $perPiece, 'wastage_pct' => (float) $item->wastage_pct,
                    'unit' => $item->uom?->uom_code, 'required_qty' => round($gross, 5),
                    'dozen_lbs' => $weight === null ? null : $perPiece * $weight * 12,
                    'net_lbs' => $weight === null ? null : $net * $weight,
                    'gross_lbs' => $weight === null ? null : $gross * $weight,
                ];
            })->all();
            $sheet->loadMissing(['style', 'style.buyer', 'order.style', 'order.buyer']);
            $id = DB::table('consumption_handovers')->insertGetId([
                'company_id' => ActingContext::companyId(), 'request_id' => $requestId,
                'po_number' => $poNumber, 'sent_by' => ActingContext::userId(),
                'snapshot' => json_encode([
                    'style' => $sheet->style?->style_no ?? $sheet->order?->style?->style_no,
                    'buyer' => $sheet->style?->buyer?->buyer_name ?? $sheet->order?->buyer?->buyer_name,
                    'revision' => $sheet->revision_no, 'pieces' => $keys->sum(fn ($key) => $quantities[$key]),
                    'sheet_details' => $sheet->sheet_details, 'lines' => $lines,
                ], JSON_THROW_ON_ERROR),
            ]);
            $this->notifyRole('yarn_user', 'Consumption sent to Yarn', "{$poNumber}: final quantities and the approved recipe are ready.", '/yarn/consumption');

            return $this->present($this->query()->where('handover_id', $id)->first());
        }, 3);
    }

    public function receive(int $id, array $input): array
    {
        return $this->transition($id, 'Sent to Yarn', function ($row) use ($input) {
            $snapshot = json_decode($row->snapshot, true, flags: JSON_THROW_ON_ERROR);
            $sources = collect($snapshot['lines'])->keyBy('source_item_id');
            $used = [];
            $rows = [];
            foreach ($input['rows'] as $entry) {
                $sourceId = $entry['source_item_id'] ?? null;
                if ($entry['category'] === 'Yarn') {
                    $source = $sources->get($sourceId);
                    if (! $source || $source['category'] !== 'Yarn' || isset($used[$sourceId]) || $source['pieces'] <= 0) {
                        throw new DomainRuleException('Choose each yarn row from this handover once.', 'invalid_receipt_row');
                    }
                    $used[$sourceId] = true;
                    if ($entry['unit'] !== $source['unit']) {
                        throw new DomainRuleException('Receive yarn in the unit shown on the approved sheet.', 'receipt_unit');
                    }
                    $entry['name'] = $source['colour'] ?: $source['name'];
                } elseif ($sourceId !== null) {
                    throw new DomainRuleException('Additional accessories must not impersonate a yarn row.', 'invalid_receipt_row');
                }
                $rows[] = array_intersect_key($entry, array_flip(['source_item_id', 'category', 'name', 'unit', 'received', 'lot_no']));
            }
            $expected = $sources->filter(fn ($source) => $source['category'] === 'Yarn' && $source['pieces'] > 0)->keys()->all();
            if (array_diff($expected, array_keys($used))) {
                throw new DomainRuleException('Record the actual receipt of every yarn row on this handover.', 'missing_receipt_row');
            }
            $this->notifyRole('qc_user', 'Consumption delivery ready for QC', "{$row->po_number}: yarn/accessories received; record the test result.", '/quality/consumption');

            return ['stage' => 'With QC', 'receipt' => json_encode(['rows' => $rows, 'remarks' => $input['remarks'] ?? null], JSON_THROW_ON_ERROR),
                'received_by' => ActingContext::userId(), 'received_at' => now()];
        });
    }

    public function inspect(int $id, array $input): array
    {
        return $this->transition($id, 'With QC', function ($row) use ($input) {
            $receipt = json_decode($row->receipt, true, flags: JSON_THROW_ON_ERROR)['rows'];
            $given = collect($input['rows'])->keyBy('index');
            if ($given->count() !== count($receipt) || $given->keys()->sort()->values()->all() !== array_keys($receipt)) {
                throw new DomainRuleException('Report every receipt row exactly once.', 'qc_rows');
            }
            foreach ($receipt as $index => $entry) {
                $result = $given[$index];
                if (abs((float) $result['accepted'] + (float) $result['rejected'] - (float) $entry['received']) > 0.00001) {
                    throw new DomainRuleException('Accepted plus rejected must equal the received quantity for every item.', 'qc_quantity');
                }
                if ($input['status'] === 'Pass' && (float) $result['rejected'] > 0) {
                    throw new DomainRuleException('A Pass report cannot contain rejected quantities.', 'qc_status');
                }
            }
            $this->notifyRole('yarn_user', 'Consumption QC completed', "{$row->po_number}: {$input['status']}. Review and share the final result with merchandising.", '/yarn/consumption');

            return ['stage' => 'QC Complete', 'qc_result' => json_encode($input, JSON_THROW_ON_ERROR),
                'inspected_by' => ActingContext::userId(), 'inspected_at' => now()];
        });
    }

    public function share(int $id): array
    {
        return $this->transition($id, 'QC Complete', function ($row) {
            $result = json_decode($row->qc_result, true, flags: JSON_THROW_ON_ERROR);
            $receipt = json_decode($row->receipt, true, flags: JSON_THROW_ON_ERROR)['rows'];
            $details = collect($result['rows'])->map(fn ($r) => $receipt[$r['index']]['name'].': '.$r['accepted'].' '.$receipt[$r['index']]['unit'].' accepted')->implode('; ');
            DB::table('notifications')->insert([
                'company_id' => $row->company_id, 'user_id' => $row->sent_by,
                'title' => 'Final consumption delivery result', 'message' => mb_substr("{$row->po_number}: {$result['status']}. {$details}", 0, 500),
                'notification_type' => 'success', 'category' => 'workflow', 'link_url' => '/merchandise/consumption', 'created_at' => now(),
            ]);

            return ['stage' => 'Shared final', 'shared_by' => ActingContext::userId(), 'shared_at' => now()];
        });
    }

    private function transition(int $id, string $from, callable $change): array
    {
        return DB::transaction(function () use ($id, $from, $change) {
            $row = $this->query()->where('handover_id', $id)->lockForUpdate()->first();
            abort_if(! $row, 404);
            if ($row->stage !== $from) {
                throw new DomainRuleException("This handover is {$row->stage}; expected {$from}.", 'handover_stage', $row->stage === 'Sent to Yarn' ? 422 : 409);
            }
            $this->query()->where('handover_id', $id)->update($change($row));

            return $this->present($this->query()->where('handover_id', $id)->first());
        }, 3);
    }

    private function present(object $row): array
    {
        $result = (array) $row;
        $result['id'] = (int) $row->handover_id;
        foreach (['snapshot', 'receipt', 'qc_result'] as $field) {
            $result[$field] = $row->$field === null ? null : json_decode($row->$field, true, flags: JSON_THROW_ON_ERROR);
        }

        return $result;
    }

    private function notifyRole(string $role, string $title, string $message, string $link): void
    {
        $roleId = DB::table('roles')->where('role_code', $role)->value('role_id');
        if ($roleId) {
            DB::table('notifications')->insert([
                'company_id' => ActingContext::companyId(), 'role_id' => $roleId, 'title' => $title,
                'message' => mb_substr($message, 0, 500), 'notification_type' => 'info', 'category' => 'workflow',
                'link_url' => $link, 'created_at' => now(),
            ]);
        }
    }
}
