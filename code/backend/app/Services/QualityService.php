<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\DefectType;
use App\Models\QcCheckpoint;
use App\Models\QcInspection;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Support\Facades\DB;

/**
 * Inspections, and the verdicts that follow from them.
 *
 * The rule that shapes this whole class: **an inspector records findings, not
 * conclusions.** Nothing here sets a verdict. An inspection is opened with the
 * counts, its defects are recorded against it, and sp_record_qc_inspection then
 * decides Passed, Passed With Rework or Failed from those counts against the
 * checkpoint's acceptable limits — one critical defect failing the lot whatever
 * the limits say.
 *
 * That matters beyond tidiness. A failed final inspection blocks the shipment
 * it sits behind, and sp_release_shipment reads the verdict. If a verdict could
 * be typed, the gate would be a matter of who was typing.
 *
 * A failure is not final in one direction only: it can be re-inspected, which
 * supersedes it, or released on concession, which records who decided that the
 * goods would ship anyway. Both are recorded; neither is a quiet edit.
 */
class QualityService
{
    /**
     * Open an inspection.
     *
     * The subject is what is being looked at, and exactly one of the subject
     * keys goes with it — a yarn lot, an accessories receipt, a day's output or
     * a shipment. Getting this wrong would put a finding against the wrong
     * thing, so it is checked here rather than left to the foreign keys to
     * catch one at a time.
     */
    public function open(array $input): QcInspection
    {
        $companyId = ActingContext::companyId();

        $subject = $input['subject_type'];
        $key = $this->subjectKey($subject);

        if (empty($input[$key])) {
            throw new DomainRuleException(
                "An inspection of a {$subject} has to say which one: {$key} is missing.",
                'subject_required'
            );
        }

        if ((float) $input['inspected_qty'] > (float) $input['lot_qty'] + 0.001) {
            throw new DomainRuleException(
                'More was inspected than the lot holds. One of the two figures is wrong, and '
                .'the defect rate is worked out from them.',
                'inspected_exceeds_lot'
            );
        }

        $checkpoint = $this->resolveCheckpoint($input);

        return DB::transaction(function () use ($input, $companyId, $checkpoint, $key) {
            $number = $input['inspection_no'] ?? StoredProcedure::callReturning(
                'sp_next_document_no_company',
                [$companyId, 'QC'],
                ['number']
            )['number'];

            $inspection = new QcInspection;
            $inspection->fill([
                'inspection_no' => $number,
                'checkpoint_id' => $checkpoint?->getKey(),
                'inspection_stage' => $input['inspection_stage'],
                'subject_type' => $input['subject_type'],
                $key => $input[$key],
                'po_id' => $input['po_id'] ?? null,
                'prod_stage_id' => $input['prod_stage_id'] ?? $checkpoint?->prod_stage_id,
                'unit_id' => $input['unit_id'] ?? null,
                // Lets a fault that keeps coming back be traced to one machine.
                'machine_id' => $input['machine_id'] ?? null,
                'lot_qty' => $input['lot_qty'],
                'inspected_qty' => $input['inspected_qty'],
                'passed_qty' => $input['passed_qty'] ?? 0,
                'rejected_qty' => $input['rejected_qty'] ?? 0,
                'rework_qty' => $input['rework_qty'] ?? 0,
                'inspected_by' => ActingContext::userId(),
                'inspected_at' => $input['inspected_at'] ?? now(),
                'remarks' => $input['remarks'] ?? null,
            ]);
            $inspection->company_id = $companyId;
            $inspection->save();

            return $inspection->refresh();
        });
    }

    /**
     * Record what was found.
     *
     * Replaces the findings wholesale rather than adding to them, because an
     * inspector correcting a count is correcting the sheet, not finding more
     * faults. The severity counts on the inspection follow these rows through a
     * trigger; nothing sets them here.
     */
    public function recordDefects(QcInspection $inspection, array $defects): QcInspection
    {
        $this->assertOpen($inspection);

        $severities = DefectType::query()
            ->whereIn('defect_type_id', array_column($defects, 'defect_type_id'))
            ->pluck('severity', 'defect_type_id');

        DB::transaction(function () use ($inspection, $defects, $severities) {
            $inspection->defects()->delete();

            foreach ($defects as $defect) {
                $severity = $severities[$defect['defect_type_id']] ?? null;

                if ($severity === null) {
                    throw new DomainRuleException(
                        "Defect type {$defect['defect_type_id']} does not exist.",
                        'unknown_defect_type',
                        404
                    );
                }

                $inspection->defects()->create([
                    'defect_type_id' => $defect['defect_type_id'],
                    'defect_qty' => $defect['defect_qty'],
                    // Copied, not referenced: reclassifying a fault next season
                    // must not rewrite the verdicts already reached.
                    'severity' => $severity,
                    'location' => $defect['location'] ?? null,
                    'colour_id' => $defect['colour_id'] ?? null,
                    'size_id' => $defect['size_id'] ?? null,
                    'responsible_stage_id' => $defect['responsible_stage_id'] ?? null,
                    'action_taken' => $defect['action_taken'] ?? null,
                    'remarks' => $defect['remarks'] ?? null,
                ]);
            }
        });

        return $inspection->refresh();
    }

    /**
     * Settle the inspection.
     *
     * The verdict comes out of the procedure, not out of this method and not
     * out of the caller. Where the counts have been left at zero the rates are
     * zero and the lot passes, which is the right answer for an inspection that
     * genuinely found nothing.
     */
    public function decide(QcInspection $inspection): QcInspection
    {
        $this->assertOpen($inspection);

        if ((float) $inspection->inspected_qty <= 0) {
            throw new DomainRuleException(
                'Nothing was inspected, so there is nothing to reach a verdict on. The defect '
                .'rate is worked out against the inspected quantity.',
                'nothing_inspected'
            );
        }

        StoredProcedure::callReturning('sp_record_qc_inspection', [
            $inspection->getKey(),
            ActingContext::userId(),
        ], ['verdict']);

        return $inspection->refresh()->load('defects.defectType');
    }

    /**
     * Look at a failed lot again.
     *
     * The new inspection points back at the one it supersedes, so the history
     * shows a lot that failed and was re-worked rather than a lot that was
     * quietly passed. A re-inspection that passes clears the original for the
     * shipment gate — which reads exactly that chain.
     */
    public function reinspect(QcInspection $failed, array $input): QcInspection
    {
        if ($failed->verdict !== 'Failed') {
            throw new DomainRuleException(
                "Only a failed inspection is looked at again; this one is {$failed->verdict}.",
                'not_failed'
            );
        }

        $carried = [
            'inspection_stage' => $failed->inspection_stage,
            'subject_type' => $failed->subject_type,
            'checkpoint_id' => $failed->checkpoint_id,
            'po_id' => $failed->po_id,
            'prod_stage_id' => $failed->prod_stage_id,
            'unit_id' => $failed->unit_id,
            'machine_id' => $failed->machine_id,
            'lot_qty' => $failed->lot_qty,
            $this->subjectKey($failed->subject_type) => $failed->{$this->subjectKey($failed->subject_type)},
        ];

        $inspection = $this->open(array_merge($carried, $input));

        $inspection->forceFill([
            'reinspection_of' => $failed->getKey(),
            'attempt_no' => (int) $failed->attempt_no + 1,
        ])->save();

        return $inspection->refresh();
    }

    /**
     * Ship it anyway.
     *
     * The client's architecture is explicit that this is allowed and that it is
     * a concession on the record rather than a rule skipped. It needs a reason
     * and it names who decided — which is the whole difference between a
     * documented business decision and a quality system that can be talked out
     * of its answer.
     */
    public function releaseOnConcession(QcInspection $inspection, string $reason): QcInspection
    {
        if ($inspection->verdict !== 'Failed') {
            throw new DomainRuleException(
                'A concession is for a lot that failed. This one did not.',
                'not_failed'
            );
        }

        if ($inspection->approved_by !== null) {
            throw new DomainRuleException(
                'This lot has already been released on concession.',
                'already_conceded'
            );
        }

        if (trim($reason) === '') {
            throw new DomainRuleException(
                'Say why the goods are going out against a failed inspection. That sentence is '
                .'what the decision will be read by if the buyer complains.',
                'reason_required'
            );
        }

        $inspection->forceFill([
            'approved_by' => ActingContext::userId(),
            'approved_at' => now(),
            'remarks' => trim(($inspection->remarks ? $inspection->remarks.' · ' : '').'Concession: '.$reason),
        ])->save();

        return $inspection->refresh();
    }

    /**
     * The checkpoint that applies, by id or by the stage being inspected.
     */
    private function resolveCheckpoint(array $input): ?QcCheckpoint
    {
        if (! empty($input['checkpoint_id'])) {
            $checkpoint = QcCheckpoint::query()->find($input['checkpoint_id']);

            if (! $checkpoint) {
                throw new DomainRuleException('No such checkpoint.', 'not_found', 404);
            }

            return $checkpoint;
        }

        // Without one the procedure falls back to the system-wide limits, which
        // is a reasonable answer rather than a failure.
        return QcCheckpoint::query()
            ->active()
            ->where('inspection_stage', $input['inspection_stage'])
            ->when(
                $input['prod_stage_id'] ?? null,
                fn ($q, $v) => $q->where('prod_stage_id', $v)
            )
            ->orderByRaw('prod_stage_id IS NULL')
            ->first();
    }

    /** Which column carries the subject, for each kind of subject. */
    private function subjectKey(string $subjectType): string
    {
        return match ($subjectType) {
            'yarn_batch' => 'yarn_batch_id',
            'accessory_receipt' => 'store_receipt_id',
            'production_output' => 'progress_id',
            'shipment' => 'shipment_id',
            default => throw new DomainRuleException(
                "'{$subjectType}' is not something the register inspects.",
                'unknown_subject'
            ),
        };
    }

    private function assertOpen(QcInspection $inspection): void
    {
        if (! $inspection->isDecided()) {
            return;
        }

        throw new DomainRuleException(
            "This inspection is {$inspection->verdict}. A finding recorded afterwards would "
            .'change a verdict that has already been acted on — inspect the lot again instead.',
            'inspection_decided'
        );
    }
}
