<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\DesignConsumptionRequest;
use App\Models\PurchaseOrder;
use App\Support\ActingContext;
use Illuminate\Support\Facades\DB;

/**
 * Merchandising asks Design what one garment takes; Design answers.
 *
 * Four states and three people. Merchandising raises the request, Design fills
 * in the lines and submits, and merchandising approves it or sends it back —
 * and a sheet sent back is not finished work, so it returns to Design's queue
 * exactly as a fresh request does.
 *
 * Revisions are kept rather than overwritten. Sourcing buys against the sheet,
 * and "we ordered 4,200 kilos because it said 1.4" is an answer only while the
 * sheet that said 1.4 still exists. What changes is which revision is current;
 * the others stay, numbered.
 *
 * Nothing here computes a gross consumption. The database generates it from the
 * net figure and the wastage allowance, so a sheet cannot state a total its own
 * two numbers do not support.
 */
class DesignRequestService
{
    /**
     * Merchandising asks for a sheet.
     *
     * One outstanding request per order: asking twice does not get an answer
     * twice, it gets two queues with the same job in both. Where a sheet has
     * already been approved, asking again means asking for a revision, and that
     * is a different method.
     */
    public function raise(int $poId, ?string $remarks = null): DesignConsumptionRequest
    {
        $order = PurchaseOrder::query()->find($poId);

        if (! $order) {
            throw new DomainRuleException('No such order.', 'not_found', 404);
        }

        $existing = DesignConsumptionRequest::query()
            ->where('po_id', $poId)
            ->current()
            ->first();

        if ($existing) {
            throw new DomainRuleException(
                $existing->status === 'Approved'
                    ? 'This order already has an approved consumption sheet. Ask Design to revise '
                      .'it rather than raising a second request.'
                    : "A consumption sheet for this order is already {$existing->state()}.",
                'request_exists',
                409
            );
        }

        $request = new DesignConsumptionRequest;
        $request->fill([
            'po_id' => $poId,
            'revision_no' => 1,
            'is_current' => true,
            'status' => 'Draft',
            'requested_by' => ActingContext::userId(),
            'requested_at' => now(),
            'remarks' => $remarks,
        ]);
        $request->save();

        return $request->refresh();
    }

    /**
     * Design fills in what a garment takes.
     *
     * The lines are replaced whole: a sheet is prepared and reviewed as a
     * document, and patching one line of a submitted sheet would leave nobody
     * sure what was actually approved.
     *
     * An approved sheet is not edited. Correcting one means a revision, which
     * keeps what sourcing already bought against.
     */
    public function replaceLines(DesignConsumptionRequest $request, array $lines): DesignConsumptionRequest
    {
        if ($request->status === 'Approved') {
            throw new DomainRuleException(
                'This sheet has been approved and material may already have been bought against '
                .'it. Revise it instead — the approved figures stay on the record.',
                'already_approved'
            );
        }

        if ($lines === []) {
            throw new DomainRuleException(
                'A consumption sheet with no lines says a garment takes nothing.',
                'lines_required'
            );
        }

        $this->assertNoDuplicates($lines);

        DB::transaction(function () use ($request, $lines) {
            $request->items()->delete();

            foreach ($lines as $line) {
                if ((float) $line['consumption_per_unit'] <= 0) {
                    throw new DomainRuleException(
                        'A material a garment takes none of does not belong on the sheet.',
                        'invalid_consumption'
                    );
                }

                $request->items()->create([
                    'material_id' => $line['material_id'],
                    'colour_id' => $line['colour_id'] ?? null,
                    'size_id' => $line['size_id'] ?? null,
                    'uom_id' => $line['uom_id'],
                    'consumption_per_unit' => $line['consumption_per_unit'],
                    'wastage_pct' => $line['wastage_pct'] ?? 0,
                    'remarks' => $line['remarks'] ?? null,
                ]);
            }

            // Filling in a sheet that was sent back puts it back in play; the
            // rejection reason stays until somebody looks at it again.
            if ($request->status === 'Rejected') {
                $request->forceFill(['status' => 'Draft'])->save();
            }
        });

        return $request->refresh();
    }

    /**
     * Design hands the sheet over for approval.
     */
    public function submit(DesignConsumptionRequest $request): DesignConsumptionRequest
    {
        if ($request->status === 'Submitted') {
            throw new DomainRuleException('This sheet is already with merchandising.', 'already_submitted');
        }

        if ($request->status === 'Approved') {
            throw new DomainRuleException('This sheet has already been approved.', 'already_approved');
        }

        if ($request->items()->count() === 0) {
            throw new DomainRuleException(
                'There is nothing on this sheet to approve.',
                'lines_required'
            );
        }

        $request->forceFill([
            'status' => 'Submitted',
            'prepared_by' => ActingContext::userId(),
            'submitted_at' => now(),
            'rejection_reason' => null,
        ])->save();

        return $request->refresh();
    }

    /**
     * Merchandising accepts the sheet.
     *
     * From here the figures are what sourcing buys against, which is why
     * editing stops and revising begins.
     */
    public function approve(DesignConsumptionRequest $request): DesignConsumptionRequest
    {
        if ($request->status !== 'Submitted') {
            throw new DomainRuleException(
                "This sheet is {$request->state()} — only a submitted sheet can be approved.",
                'not_submitted'
            );
        }

        $request->forceFill([
            'status' => 'Approved',
            'approved_by' => ActingContext::userId(),
            'approved_at' => now(),
            'rejection_reason' => null,
        ])->save();

        return $request->refresh();
    }

    /**
     * Merchandising sends it back.
     *
     * With a reason, always: "rejected" on its own tells Design to guess, and
     * the next version comes back wrong in a different way.
     */
    public function reject(DesignConsumptionRequest $request, string $reason): DesignConsumptionRequest
    {
        if ($request->status !== 'Submitted') {
            throw new DomainRuleException(
                "This sheet is {$request->state()} — only a submitted sheet can be sent back.",
                'not_submitted'
            );
        }

        if (! filled($reason)) {
            throw new DomainRuleException(
                'Say what is wrong with it. "Rejected" on its own tells Design to guess.',
                'reason_required'
            );
        }

        $request->forceFill([
            'status' => 'Rejected',
            'rejection_reason' => $reason,
        ])->save();

        return $request->refresh();
    }

    /**
     * Ask for a corrected sheet, keeping the one that was approved.
     *
     * The new revision starts from the old one's lines, because a correction is
     * usually one figure in twelve and retyping the other eleven is how the
     * other eleven change too.
     */
    public function revise(DesignConsumptionRequest $request, string $reason): DesignConsumptionRequest
    {
        if ($request->status !== 'Approved') {
            throw new DomainRuleException(
                'Only an approved sheet is revised. This one can still be corrected where it is.',
                'not_approved'
            );
        }

        if (! filled($reason)) {
            throw new DomainRuleException(
                'Say why the approved figures are being replaced — sourcing may have bought '
                .'against them.',
                'reason_required'
            );
        }

        return DB::transaction(function () use ($request, $reason) {
            // The approved revision stops being current but stays exactly as it
            // was: it is what somebody bought against.
            $request->forceFill(['is_current' => false])->save();

            $revision = new DesignConsumptionRequest;
            $revision->fill([
                'po_id' => $request->po_id,
                'revision_no' => (int) $request->revision_no + 1,
                'is_current' => true,
                'status' => 'Draft',
                'requested_by' => ActingContext::userId(),
                'requested_at' => now(),
                'remarks' => $reason,
            ]);
            $revision->save();

            foreach ($request->items as $item) {
                $revision->items()->create([
                    'material_id' => $item->material_id,
                    'colour_id' => $item->colour_id,
                    'size_id' => $item->size_id,
                    'uom_id' => $item->uom_id,
                    'consumption_per_unit' => $item->consumption_per_unit,
                    'wastage_pct' => $item->wastage_pct,
                    'remarks' => $item->remarks,
                ]);
            }

            return $revision->refresh();
        });
    }

    /**
     * One material, one colour, one size, one line.
     *
     * The table's unique index says the same thing; checking here means the
     * refusal names the problem rather than arriving as a constraint violation
     * half way through a replace.
     */
    private function assertNoDuplicates(array $lines): void
    {
        $keys = array_map(
            fn ($line) => implode('|', [
                $line['material_id'] ?? '',
                $line['colour_id'] ?? '',
                $line['size_id'] ?? '',
            ]),
            $lines
        );

        if (count($keys) !== count(array_unique($keys))) {
            throw new DomainRuleException(
                'The same material appears twice for the same colour and size. Put it on one line '
                .'— two would be added together by everything downstream.',
                'duplicate_line'
            );
        }
    }
}
