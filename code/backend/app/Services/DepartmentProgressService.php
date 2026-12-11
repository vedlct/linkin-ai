<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\PurchaseOrder;
use App\Models\User;
use App\Support\ActingContext;
use App\Support\Notify;
use Illuminate\Support\Facades\DB;

/**
 * Each department's own block of the PO list, kept from its own page.
 *
 * The PO list shows Design, Yarn and Store columns beside every order. On the
 * client's orders those were blank: nothing had gone through the supplier
 * orders, lots and inspections they were read from. Each department now says
 * where its part of an order stands — Design the totals, Yarn and the Store
 * the supplier, the arrival, the inspection and the quantities — and the PO
 * list reads it wherever the department's transactions say nothing.
 */
class DepartmentProgressService
{
    public const BLOCKS = ['design', 'yarn', 'store'];

    /** The statuses an order is with each department in. */
    public const WITH = [
        'design' => ['SENT_TO_DESIGN', 'DESIGN_COMPLETED'],
        'yarn' => ['SENT_TO_YARN', 'YARN_PROCESSING', 'YARN_READY'],
        'store' => ['SENT_TO_STORE', 'STORE_PROCESSING', 'STORE_READY'],
    ];

    /** Whose moves each department's page offers. */
    public const ROLE = ['design' => 'design_user', 'yarn' => 'yarn_user', 'store' => 'store_user'];

    public const YARN_INSPECTION = ['Pending', 'Accepted', 'Partially Accepted', 'Rejected', 'Hold'];

    public const STORE_INSPECTION = ['Pending', 'Received', 'Inspected', 'Approved', 'Partially Approved', 'Rejected'];

    public const LABEL = ['design' => 'Design', 'yarn' => 'Yarn', 'store' => 'Store'];

    public static function canRead(?User $user, string $block): bool
    {
        if ($user === null) {
            return false;
        }

        $permissions = $user->modulePermissions();

        return ($permissions[$block]['read'] ?? false) || ($permissions['schedule']['write'] ?? false)
            || ($permissions['merchandise']['read'] ?? false);
    }

    public static function canWrite(?User $user, string $block): bool
    {
        return $user !== null && ($user->canWriteModule($block) || $user->canWriteModule('schedule'));
    }

    /** @return array<string, list<string>> */
    public static function rules(string $block): array
    {
        return match ($block) {
            'design' => [
                'total_yarn_kg' => ['nullable', 'numeric', 'min:0', 'max:9999999'],
                'total_fabric_kg' => ['nullable', 'numeric', 'min:0', 'max:9999999'],
                'total_accessories_qty' => ['nullable', 'numeric', 'min:0', 'max:99999999'],
            ],
            'yarn' => [
                'supplier' => ['nullable', 'string', 'max:150'],
                'eta' => ['nullable', 'date'],
                'inspection_status' => ['nullable', 'in:'.implode(',', self::YARN_INSPECTION)],
                'inspection_date' => ['nullable', 'date'],
                'received_qty' => ['nullable', 'numeric', 'min:0', 'max:9999999'],
                'issued_qty' => ['nullable', 'numeric', 'min:0', 'max:9999999'],
                'remarks' => ['nullable', 'string', 'max:500'],
            ],
            'store' => [
                'supplier' => ['nullable', 'string', 'max:150'],
                'eta' => ['nullable', 'date'],
                'inspection_status' => ['nullable', 'in:'.implode(',', self::STORE_INSPECTION)],
                'inspection_date' => ['nullable', 'date'],
                'received_qty' => ['nullable', 'numeric', 'min:0', 'max:99999999'],
                'issued_qty' => ['nullable', 'numeric', 'min:0', 'max:99999999'],
                'remarks' => ['nullable', 'string', 'max:500'],
            ],
        };
    }

    /**
     * What each department has written by hand, keyed by po_id.
     *
     * @param  list<int>  $poIds
     * @return array<int, object>
     */
    public function forOrders(array $poIds): array
    {
        if ($poIds === []) {
            return [];
        }

        return DB::table('po_material_progress')
            ->whereIn('po_id', $poIds)
            ->get()
            ->keyBy(fn ($row) => (int) $row->po_id)
            ->all();
    }

    /**
     * One department's word on an order. Fields left out are left as they
     * were; a field sent empty is cleared.
     *
     * @param  array<string, mixed>  $data
     */
    public function update(PurchaseOrder $po, string $block, array $data): void
    {
        if ($block !== 'design') {
            $kept = DB::table('po_material_progress')->where('po_id', $po->po_id)->first();
            $unit = $block === 'yarn' ? 'kg' : 'qty';
            $received = array_key_exists('received_qty', $data) ? $data['received_qty'] : $kept?->{"{$block}_received_{$unit}"};
            $issued = array_key_exists('issued_qty', $data) ? $data['issued_qty'] : $kept?->{"{$block}_issued_{$unit}"};

            if ($issued !== null && (float) $issued > (float) ($received ?? 0)) {
                throw new DomainRuleException('More cannot be issued than was received.', 'issued_over_received');
            }
        }

        DB::transaction(function () use ($po, $block, $data) {
            $now = now();
            $who = ActingContext::userId();

            if ($block === 'design') {
                if ($data !== []) {
                    DB::table('purchase_orders')->where('po_id', $po->po_id)->update($data);
                }
            }

            $columns = $block === 'design' ? [] : collect($data)->mapWithKeys(fn ($value, $field) => [
                match ($field) {
                    'received_qty' => $block === 'yarn' ? 'yarn_received_kg' : 'store_received_qty',
                    'issued_qty' => $block === 'yarn' ? 'yarn_issued_kg' : 'store_issued_qty',
                    default => "{$block}_{$field}",
                } => $value === '' ? null : $value,
            ])->all();

            DB::table('po_material_progress')->upsert(
                [['po_id' => $po->po_id] + $columns + ["{$block}_updated_by" => $who, "{$block}_updated_at" => $now]],
                ['po_id'],
                array_merge(array_keys($columns), ["{$block}_updated_by", "{$block}_updated_at"]),
            );
        });

        // The merchandiser who answers for the order hears what changed.
        $owner = $po->created_by === null ? null : (int) $po->created_by;

        if ($owner !== null && $owner !== ActingContext::userId()) {
            $name = DB::table('styles')->where('style_id', $po->style_id)->value('style_no') ?: $po->po_number;
            Notify::user($owner, self::LABEL[$block].' updated',
                self::LABEL[$block].' updated '.$name.': '.$this->describe($data),
                '/merchandise', (int) $po->po_id, 'info');
        }
    }

    /** @param  array<string, mixed>  $data */
    private function describe(array $data): string
    {
        $named = [
            'total_yarn_kg' => 'yarn kg', 'total_fabric_kg' => 'fabric kg', 'total_accessories_qty' => 'accessories',
            'supplier' => 'supplier', 'eta' => 'ETA', 'inspection_status' => 'inspection', 'inspection_date' => 'inspected',
            'received_qty' => 'received', 'issued_qty' => 'issued', 'remarks' => 'remarks',
        ];

        return collect($data)
            ->filter(fn ($value) => $value !== null && $value !== '')
            ->map(fn ($value, $field) => ($named[$field] ?? $field).' '.$value)
            ->take(4)
            ->implode(', ') ?: 'cleared';
    }
}
