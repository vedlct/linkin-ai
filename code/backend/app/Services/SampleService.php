<?php

namespace App\Services;

use App\Exceptions\DomainRuleException;
use App\Models\BuyerBrand;
use App\Models\SampleApproval;
use App\Models\SampleFeedback;
use App\Models\SamplePhase;
use App\Models\SampleAttachment;
use App\Models\SampleRound;
use App\Support\ActingContext;
use App\Support\StoredProcedure;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Sample rounds and the buyer's verdict on each.
 *
 * Opening a round goes through sp_open_sample_round, which numbers it, links it
 * to the round it supersedes, and reports back when a style has passed the
 * configured range. Numbering a round here instead would race: two
 * merchandisers opening a round for the same style at the same moment would
 * both read the same last number.
 */
class SampleService
{
    /**
     * Where attachments are kept.
     *
     * A setting, not a constant: the architecture puts files in object storage
     * with a checksum, which is a deployment decision — development writes to
     * the private local disk, production points the same code at a bucket.
     * Never the public disk. A buyer's marked-up photograph of an unreleased
     * garment is not something to leave on a guessable URL, so every read goes
     * through the download route, which asks the same company scope everything
     * else does.
     */
    private function disk(): string
    {
        return (string) config('erp.attachment_disk', 'local');
    }

    /**
     * Open a round, optionally as the successor to one that was rejected or
     * sent back for revision.
     *
     * @param  array<string, mixed>  $board  status-board columns — who is
     *                                       chasing it, yarn and trims
     *                                       position, dates, priority
     * @return array{round: SampleRound, warning: ?string}
     */
    public function openRound(
        int $buyerId,
        int $styleId,
        ?string $sampleName,
        float $quantity,
        ?int $previousRoundId,
        array $items = [],
        array $board = [],
        ?int $phaseId = null,
    ): array {
        // A style belongs to the buyer it was designed for. A round opened under
        // one buyer for another buyer's style files the sample, its feedback and
        // the approval the bulk order waits on under the wrong buyer — and the
        // round is numbered before anything else is checked, so ask first.
        $styleBuyer = \Illuminate\Support\Facades\DB::table('styles')->where('style_id', $styleId)->value('buyer_id');

        if ($styleBuyer !== null && (int) $styleBuyer !== $buyerId) {
            throw new DomainRuleException(
                'That style belongs to another buyer. Choose one of this buyer\'s styles.',
                'style_not_of_buyer'
            );
        }

        // Not wrapped in DB::transaction(): sp_open_sample_round commits its
        // own, and MySQL does not nest transactions. The procedure is already
        // atomic — the round is either numbered and written or it is not. The
        // items are added afterwards; if that fails the round survives with no
        // lines, which a merchandiser can fill in, rather than a numbered round
        // being lost.
        $result = StoredProcedure::callReturning('sp_open_sample_round', [
            ActingContext::companyId(),
            $buyerId,
            $styleId,
            // No phase given means the first one — a sample starts in
            // development, which is where the buyer's idea goes.
            $phaseId,
            $sampleName,
            $quantity,
            $previousRoundId,
            ActingContext::userId(),
        ], ['round_id', 'warning']);

        $round = SampleRound::query()->findOrFail($result['round_id']);

        // The procedure knows how to number a round and nothing else; the board
        // columns are written here rather than widening its signature every
        // time the status sheet grows a column.
        $board = $this->boardAttributes($board);

        // Whoever raises a sample is chasing it until they say otherwise. Asked
        // for every time, the field would be left blank on a busy afternoon and
        // the board would show a sample nobody owns.
        if (($board['merchandiser_id'] ?? null) === null && ($board['merchandiser_name'] ?? null) === null) {
            $board['merchandiser_id'] = ActingContext::userId();
        }

        $this->assertBrandBelongsToBuyer($round, $board);

        if ($board !== []) {
            $round->forceFill($board)->save();
        }

        foreach ($items as $item) {
            $round->items()->create([
                'colour_id' => $item['colour_id'] ?? null,
                'size_id' => $item['size_id'] ?? null,
                'quantity' => $item['quantity'] ?? 1,
                'remarks' => $item['remarks'] ?? null,
            ]);
        }

        return [
            'round' => $round->refresh()->load($this->cycleRelations()),
            'warning' => $result['warning'] ?: null,
        ];
    }

    /**
     * Revise the status board for a round that is already open.
     *
     * This is the daily work the client's status workbook exists to record —
     * the yarn came in, the buyer moved the date, the sample went back for a
     * measurement. It is deliberately separate from decide(): a position report
     * is not a verdict, and a round the buyer has already ruled on still needs
     * its comment and its receiving date filled in afterwards.
     *
     * @param  array<string, mixed>  $board
     */
    public function updateBoard(SampleRound $round, array $board): SampleRound
    {
        $attributes = $this->boardAttributes($board);

        if ($attributes === []) {
            return $round;
        }

        $this->assertBrandBelongsToBuyer($round, $attributes);

        $round->forceFill($attributes)->save();

        return $round->refresh()->load($this->cycleRelations());
    }

    /**
     * Everything a round needs to read as a cycle rather than as ids.
     *
     * @return array<int, string>
     */
    private function cycleRelations(): array
    {
        return [
            'items', 'buyer', 'style', 'phase', 'sampleType', 'brandRecord',
            'merchandiser', 'merchandiser2', 'designer', 'designer2',
            'attachments', 'handovers', 'feedback', 'approval',
        ];
    }

    /**
     * Pass the sample to the next pair of hands.
     *
     * This is the cycle the client described, written down: the merchandiser
     * hands the buyer's idea to the designer team, the designer team hands a
     * sample back, the merchandiser sends it to the buyer. The procedure moves
     * custody and writes the handover in one transaction, because a handover
     * recorded without custody moving would leave the board saying the sample is
     * in two places at once.
     *
     * The refusals live in the database for the same reason every other rule
     * does — an import or a second client must meet them too. Chief among them:
     * the designer team is part of development and of nothing else.
     */
    public function handOver(
        SampleRound $round,
        string $to,
        ?int $receivedBy = null,
        ?string $remarks = null,
    ): SampleRound {
        StoredProcedure::call('sp_hand_over_sample', [
            $round->getKey(),
            $to,
            ActingContext::userId(),
            $receivedBy,
            $remarks,
        ]);

        return $round->refresh()->load($this->cycleRelations());
    }

    /**
     * Record what the buyer said about style, size and colour.
     *
     * Written as one row per aspect, so the next round knows which of the three
     * is still open and a season can be asked what keeps failing. Replacing an
     * aspect's verdict is allowed — a buyer who clarifies on the telephone what
     * they wrote in an e-mail has not created a second sample round — but the
     * round's own verdict, once given, is not editable: that is decide().
     *
     * @param  array<int, array{aspect: string, verdict: string, comment?: ?string}>  $aspects
     * @return array<int, SampleFeedback>
     */
    public function recordFeedback(SampleRound $round, array $aspects, ?string $receivedOn = null): array
    {
        if ($aspects === []) {
            throw new DomainRuleException(
                'Say what the buyer commented on. Feedback with no aspect cannot be acted on.',
                'feedback_empty'
            );
        }

        $saved = DB::transaction(function () use ($round, $aspects, $receivedOn) {
            $rows = [];

            foreach ($aspects as $aspect) {
                $rows[] = SampleFeedback::query()->updateOrCreate(
                    [
                        'sample_round_id' => $round->getKey(),
                        'aspect' => $aspect['aspect'],
                    ],
                    [
                        'verdict' => $aspect['verdict'],
                        'comment' => $aspect['comment'] ?? null,
                        'received_on' => $receivedOn ?? now()->toDateString(),
                        'recorded_by' => ActingContext::userId(),
                    ]
                );
            }

            // The sample came back from the buyer the moment they commented on
            // it. Custody follows the fact rather than waiting to be told.
            if ($round->custody === 'Buyer') {
                $round->forceFill([
                    'custody' => 'Merchandiser',
                    'custody_since' => now(),
                ])->save();
            }

            return $rows;
        });

        return $saved;
    }

    /**
     * The phase that follows the one just approved, if sampling goes further.
     *
     * An approved development design is not the end of sampling — it is what the
     * SMS product is made from. This says which conversation opens next; opening
     * it is a decision for a merchandiser, not something to do behind their back.
     */
    public function nextPhaseAfter(SampleRound $round): ?SamplePhase
    {
        return $round->phase?->next();
    }

    /**
     * Carry a settled category into the next one.
     *
     * This is the half of the client's description that opening a round on its
     * own does not cover. "When the design finally settles, that design is the
     * development design. From it the SMS product is made and sent to the buyer
     * again" — and after SMS come the pre-production samples, and sampling does
     * not stop until the goods ship. Each of those is a fresh conversation with
     * its own round 1, and each of them descends from the one before.
     *
     * What it carries across is what stays true of the style: the buyer, the
     * brand, who is chasing it, and the development design the sample is made
     * from. What it does not carry is anything the new category must decide for
     * itself — its dates, its priority, its yarn and trims position.
     *
     * The designer team is deliberately not carried forward. They work in
     * development; the SMS product and everything after it is made without
     * them, and copying their names onto a PP sample would put a claim on the
     * board that the client says is not true.
     *
     * @param  array<string, mixed>  $board
     * @return array{round: SampleRound, warning: ?string}
     */
    public function advanceToNextPhase(
        SampleRound $round,
        ?int $phaseId = null,
        ?string $sampleName = null,
        ?float $quantity = null,
        array $board = [],
    ): array {
        // A category is finished when the buyer says so. Opening the next one
        // off an unsettled sample would make an SMS product from a design that
        // is still being argued about.
        if ($round->status !== 'Approved') {
            throw new DomainRuleException(
                'This sample has not been approved yet, so the next category cannot be opened from it. '
                .'Record the buyer\'s approval first.',
                'phase_not_settled',
            );
        }

        $target = $phaseId !== null
            ? SamplePhase::query()->findOrFail($phaseId)
            : $this->nextPhaseAfter($round);

        if ($target === null) {
            throw new DomainRuleException(
                'This is the last sampling category; there is nothing after it to open.',
                'sampling_complete',
            );
        }

        // Forwards only. A PP sample cannot reopen development — that would put
        // the design back in question after the buyer had settled it, and the
        // round numbering would then read backwards on the cycle.
        if ($round->phase && $target->sequence_order <= $round->phase->sequence_order) {
            throw new DomainRuleException(
                'Sampling runs forwards. '.$target->phase_name.' does not come after '
                .$round->phase->phase_name.'. To repeat a category, open another round inside it.',
                'phase_not_forward',
            );
        }

        // The design the buyer settled on is stamped on by sp_open_sample_round,
        // which reads the style's approved development round itself. Setting it
        // again here would be a second implementation of a rule the database
        // already owns, and the two would drift.
        $carried = array_filter([
            'brand' => $round->brand,
            'brand_id' => $round->brand_id,
            'merchandiser_id' => $round->merchandiser_id,
            'merchandiser_2_id' => $round->merchandiser_2_id,
            'merchandiser_name' => $round->merchandiser_name,
        ], fn ($value) => $value !== null);

        // previous_round_id stays null on purpose. This is not the successor to
        // a rejected sample — it is round 1 of the next conversation, and the
        // link that matters between them is the development design.
        return $this->openRound(
            (int) $round->buyer_id,
            (int) $round->style_id,
            $sampleName,
            $quantity ?? (float) $round->sample_qty,
            null,
            [],
            // Anything the caller says wins over what is carried across — they
            // are looking at the sample and the board is not.
            [...$carried, ...$board],
            (int) $target->phase_id,
        );
    }

    /**
     * A brand belongs to a buyer, so a sample may only wear its buyer's.
     *
     * Without this, one buyer's sheet could be filed under another buyer's
     * brand — and the status board is cut by brand, so the row would print on a
     * sheet that goes to the wrong people.
     *
     * @param  array<string, mixed>  $attributes
     */
    private function assertBrandBelongsToBuyer(SampleRound $round, array $attributes): void
    {
        $brandId = $attributes['brand_id'] ?? null;

        if ($brandId === null) {
            return;
        }

        $belongs = BuyerBrand::query()
            ->where('brand_id', $brandId)
            ->where('buyer_id', $round->buyer_id)
            ->exists();

        if (! $belongs) {
            throw new DomainRuleException(
                'That brand belongs to another buyer. Choose one of this buyer\'s brands.',
                'brand_not_of_buyer'
            );
        }
    }

    /**
     * Keep only the columns the board owns, and only those actually sent.
     *
     * array_key_exists rather than isset, because clearing a date or a comment
     * is a real edit — a sample that is no longer urgent has its priority note
     * removed, and a null must survive the journey to say so.
     *
     * @param  array<string, mixed>  $board
     * @return array<string, mixed>
     */
    private function boardAttributes(array $board): array
    {
        $attributes = [];

        foreach (SampleRound::EDITABLE_ON_THE_BOARD as $column) {
            if (array_key_exists($column, $board)) {
                $attributes[$column] = $board[$column];
            }
        }

        // "IN-HOUSE" written in the position column and the in-house flag left
        // off is the overwhelmingly common case in the source workbook. Reading
        // one from the other keeps a merchandiser from having to say the same
        // thing twice, and keeps the countable flag honest either way.
        foreach (['yarn' => 'yarn_position', 'trims' => 'trims_position'] as $prefix => $column) {
            $flag = $prefix.'_in_house';

            if (array_key_exists($column, $attributes) && ! array_key_exists($flag, $board)) {
                $attributes[$flag] = $this->readsAsInHouse($attributes[$column]);
            }
        }

        return $attributes;
    }

    /**
     * Does this position text mean the material is in the building?
     *
     * True only for a plain statement of it. "YARN WILL INHOUSE 7-2-26" and
     * "ONE COLOR DUE (WILL INHOUSE 2ND FEB)" are promises, not arrivals, and a
     * flag that counted them would report a factory ready to knit when it is
     * waiting on yarn.
     */
    private function readsAsInHouse(mixed $position): bool
    {
        if (! is_string($position) || trim($position) === '') {
            return false;
        }

        $text = strtoupper(preg_replace('/[^A-Z ]+/i', ' ', $position) ?? '');
        $text = trim(preg_replace('/\s+/', ' ', $text) ?? '');

        foreach (['WILL', 'DUE', 'WAITING', 'NEED', 'ORDERED', 'BALANCE', 'NOT', 'EXCEPT', 'REQUESTED', 'ON THE WAY'] as $doubt) {
            if (str_contains($text, $doubt)) {
                return false;
            }
        }

        return (bool) preg_match('/\bIN ?HOUSE[D]?\b|\bSTOCK\b/', $text);
    }

    /**
     * Attach a photograph or a document to a round.
     *
     * The uploaded name is kept for people to read and thrown away for the
     * disk: a buyer's file arrives called "IMG_2451.jpg" or "comments (2).pdf",
     * and letting either become a path invites both collisions and directories
     * nobody meant to create. What lands on disk is generated.
     *
     * Files sit under the company, so a leaked path from one company still
     * cannot be read by the other — the download route checks the round, and
     * the round is company-scoped.
     */
    public function attach(
        SampleRound $round,
        UploadedFile $file,
        string $kind = 'Other',
        ?string $caption = null,
    ): SampleAttachment {
        $extension = strtolower($file->getClientOriginalExtension() ?: 'bin');

        // Taken before the file is moved: afterwards the temporary upload is
        // gone, and a checksum computed from the stored copy would only prove
        // the store agrees with itself.
        $checksum = hash_file('sha256', $file->getRealPath()) ?: null;
        $size = $file->getSize() ?: 0;

        $path = $file->storeAs(
            sprintf('samples/%d/%d', $round->company_id, $round->getKey()),
            sprintf('%s.%s', Str::uuid(), $extension),
            $this->disk()
        );

        if ($path === false) {
            throw new DomainRuleException(
                'The file could not be saved. Try again, or ask an administrator to check the storage.',
                'attachment_not_stored'
            );
        }

        return $round->attachments()->create([
            'kind' => $kind,
            'file_name' => $file->getClientOriginalName(),
            'storage_path' => $path,
            'mime_type' => $file->getClientMimeType(),
            'file_size_bytes' => $size,
            'checksum_sha256' => $checksum,
            'caption' => $caption,
            'uploaded_by' => ActingContext::userId(),
        ]);
    }

    /**
     * Hand the file back.
     *
     * Streamed through the API rather than served from a public folder, so the
     * same company scope that protects the round protects its photographs.
     */
    public function download(SampleAttachment $attachment): StreamedResponse
    {
        if (! Storage::disk($this->disk())->exists($attachment->storage_path)) {
            throw new DomainRuleException(
                'That file is no longer on the server. It may have been removed outside the application.',
                'attachment_missing'
            );
        }

        return Storage::disk($this->disk())->download(
            $attachment->storage_path,
            $attachment->file_name
        );
    }

    /**
     * Remove an attachment, and the file with it.
     *
     * The row goes whether or not the file does. A file already gone from disk
     * is not a reason to keep a row pointing at nothing.
     */
    public function detach(SampleAttachment $attachment): void
    {
        Storage::disk($this->disk())->delete($attachment->storage_path);

        $attachment->delete();
    }

    /**
     * Send a round to the buyer.
     */
    public function submit(SampleRound $round, ?string $submittedDate = null): SampleRound
    {
        if ($round->isDecided()) {
            throw new DomainRuleException(
                'The buyer has already decided on this round. Open a new one instead.',
                'round_already_decided'
            );
        }

        $round->forceFill([
            'status' => 'Submitted',
            'submitted_date' => $submittedDate ?? now()->toDateString(),
        ])->save();

        return $round->refresh();
    }

    /**
     * Record the buyer's decision.
     *
     * A rejection and a revision request both open the next round — the buyer
     * saying no is not the end of the conversation, it is the start of the next
     * sample. Only an approval ends the sequence.
     */
    public function decide(
        SampleRound $round,
        string $decision,
        string $decisionDate,
        ?string $remarks,
        ?string $buyerReference,
    ): array {
        if ($round->approval()->exists()) {
            throw new DomainRuleException(
                'A decision has already been recorded for this round. A change of mind is a new round.',
                'already_decided'
            );
        }

        if ($decision !== 'Approved' && ($remarks === null || trim($remarks) === '')) {
            throw new DomainRuleException(
                'Say what the buyer asked to change. A rejection without a reason cannot be acted on.',
                'reason_required'
            );
        }

        // The next round is opened first, so the approval can point at it.
        // Opening goes through a procedure that commits its own transaction, so
        // this sequence cannot be wrapped in one of ours.
        $nextRound = null;
        $warning = null;

        if ($decision !== 'Approved') {
            $opened = $this->openRound(
                $round->buyer_id,
                $round->style_id,
                $round->sample_name,
                (float) $round->sample_qty,
                $round->getKey(),
                [],
                // The next round is the same sample to the same people: who is
                // chasing it and what it is carry over. The dates, the comment
                // and the receiving date do not — they belong to the round the
                // buyer just ruled on, and copying them forward would make a
                // fresh round look already answered.
                [
                    'brand' => $round->brand,
                    'brand_id' => $round->brand_id,
                    'sample_type_id' => $round->sample_type_id,
                    'merchandiser_id' => $round->merchandiser_id,
                    'merchandiser_2_id' => $round->merchandiser_2_id,
                    'merchandiser_name' => $round->merchandiser_name,
                    'designer_id' => $round->designer_id,
                    'designer_2_id' => $round->designer_2_id,
                    'designer_name' => $round->designer_name,
                    'yarn_position' => $round->yarn_position,
                    'yarn_in_house' => $round->yarn_in_house,
                    'trims_position' => $round->trims_position,
                    'trims_in_house' => $round->trims_in_house,
                    'priority' => $round->priority,
                ],
                // The next round continues the same conversation. A rejected
                // development sample does not become an SMS.
                $round->phase_id,
            );
            $nextRound = $opened['round'];
            $warning = $opened['warning'];
        }

        // The verdict and the round's status do move together.
        DB::transaction(function () use ($round, $decision, $decisionDate, $remarks, $buyerReference, $nextRound) {
            SampleApproval::create([
                'sample_round_id' => $round->getKey(),
                'decision' => $decision,
                'decision_date' => $decisionDate,
                'buyer_reference' => $buyerReference,
                'remarks' => $remarks,
                'next_round_id' => $nextRound?->getKey(),
                'recorded_by' => ActingContext::userId(),
            ]);

            $round->forceFill([
                'status' => $decision,
                'is_final' => $decision === 'Approved',
            ])->save();
        });

        return [
            'round' => $round->refresh()->load('approval'),
            'next_round' => $nextRound,
            'warning' => $warning,
        ];
    }

    /**
     * The approved round standing behind a style for a buyer, if there is one.
     *
     * This is what releases a bulk order. The gate itself is enforced by
     * sp_confirm_bulk_order; this only reports what a screen should show.
     */
    public function approvedRoundFor(int $buyerId, int $styleId): ?SampleRound
    {
        return SampleRound::query()
            ->where('buyer_id', $buyerId)
            ->where('style_id', $styleId)
            ->where('status', 'Approved')
            ->orderByDesc('round_number')
            ->first();
    }
}
