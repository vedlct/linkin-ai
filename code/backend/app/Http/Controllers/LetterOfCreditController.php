<?php

namespace App\Http\Controllers;

use App\Models\LetterOfCredit;
use App\Services\CommercialService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Letters of credit.
 *
 * Opened for a foreign supplier once its price is approved. One credit may
 * cover several invoices (Q20), and it is amended rather than replaced (Q24) —
 * so the two things this module has to show are what is left on a credit and
 * how it got to its current value.
 */
class LetterOfCreditController extends Controller
{
    public function __construct(private readonly CommercialService $commercial) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'supplier_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:30'],
            'open_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = LetterOfCredit::query()
            ->with([
                'supplier:supplier_id,supplier_code,supplier_name,country',
                'issuingBank:bank_id,bank_name',
            ])
            ->withCount(['amendments', 'payments'])
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['open_only'] ?? false, fn ($q) => $q->open())
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('lc_number', 'like', "%{$v}%")
                        ->orWhereHas('supplier', fn ($s) => $s->where('supplier_name', 'like', "%{$v}%"));
                });
            })
            ->orderByRaw('expiry_date IS NULL, expiry_date')
            ->orderByDesc('lc_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($lc) => $this->summary($lc))->values()
        );
    }

    public function show(int $id): JsonResponse
    {
        $credit = LetterOfCredit::query()
            ->with([
                'supplier', 'issuingBank', 'advisingBank', 'account.bank',
                'amendments.requestedBy:user_id,full_name',
                'invoices:pi_id,pi_no,total_amount,currency_code,status',
                'payments.paidBy:user_id,full_name',
                'createdBy:user_id,full_name',
            ])
            ->findOrFail($id);

        return ApiResponse::ok($this->detail($credit));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'supplier_id' => ['required', 'integer'],
            'currency_code' => ['required', 'string', 'size:3'],
            'lc_amount' => ['required', 'numeric', 'gt:0'],
            'lc_number' => ['nullable', 'string', 'max:60'],
            'lc_type' => ['nullable', 'in:Sight,Usance,Deferred,Revolving'],
            'issuing_bank_id' => ['nullable', 'integer'],
            'advising_bank_id' => ['nullable', 'integer'],
            'account_id' => ['nullable', 'integer'],
            'tolerance_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'application_date' => ['nullable', 'date'],
            'issue_date' => ['nullable', 'date'],
            'expiry_date' => ['nullable', 'date', 'after_or_equal:issue_date'],
            'latest_shipment_date' => ['nullable', 'date', 'before_or_equal:expiry_date'],
            'tenor_days' => ['nullable', 'integer', 'min:0'],
            'incoterm' => ['nullable', 'string', 'max:20'],
            'port_of_loading' => ['nullable', 'string', 'max:120'],
            'port_of_discharge' => ['nullable', 'string', 'max:120'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'invoices' => ['nullable', 'array'],
            'invoices.*.pi_id' => ['required_with:invoices', 'integer'],
            'invoices.*.covered_amount' => ['required_with:invoices', 'numeric', 'gt:0'],
        ]);

        $invoices = $data['invoices'] ?? [];
        unset($data['invoices']);

        $credit = $this->commercial->openCredit($data, $invoices);

        return ApiResponse::created($this->detail($this->load($credit->getKey())));
    }

    /** Q20 — put another invoice under this credit. */
    public function link(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'pi_id' => ['required', 'integer'],
            'covered_amount' => ['required', 'numeric', 'gt:0'],
        ]);

        $credit = LetterOfCredit::query()->findOrFail($id);

        $this->commercial->linkInvoice($credit, $data['pi_id'], (float) $data['covered_amount']);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    /** Q24 — amend it, and keep the amendment. */
    public function amend(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'amendment_type' => ['required', 'in:Amount,Expiry,Shipment Date,Terms,Quantity,Other'],
            'reason' => ['required', 'string', 'max:500'],
            'amendment_date' => ['nullable', 'date'],
            'new_amount' => ['nullable', 'numeric', 'gt:0'],
            'new_expiry' => ['nullable', 'date'],
            'new_shipment_date' => ['nullable', 'date'],
            'bank_charge' => ['nullable', 'numeric', 'min:0'],
            'status' => ['nullable', 'in:Applied,Accepted,Rejected'],
        ]);

        $credit = LetterOfCredit::query()->findOrFail($id);

        $this->commercial->amend($credit, $data);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    public function setStatus(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', 'in:Applied,Issued,Expired,Closed,Cancelled'],
        ]);

        $credit = LetterOfCredit::query()->findOrFail($id);

        $this->commercial->setCreditStatus($credit, $data['status']);

        return ApiResponse::ok($this->detail($this->load($id)));
    }

    private function load(int $id): LetterOfCredit
    {
        return LetterOfCredit::query()
            ->with([
                'supplier', 'issuingBank', 'advisingBank', 'account.bank',
                'amendments.requestedBy:user_id,full_name',
                'invoices:pi_id,pi_no,total_amount,currency_code,status',
                'payments.paidBy:user_id,full_name',
                'createdBy:user_id,full_name',
            ])
            ->findOrFail($id);
    }

    private function summary(LetterOfCredit $lc): array
    {
        return [
            'id' => $lc->lc_id,
            'lc_number' => $lc->lc_number,
            'supplier' => $lc->supplier?->supplier_name,
            'supplier_id' => $lc->supplier_id,
            'issuing_bank' => $lc->issuingBank?->bank_name,
            'lc_type' => $lc->lc_type,
            'currency' => $lc->currency_code,
            'lc_amount' => (float) $lc->lc_amount,
            // What the bank first issued, beside what it is now — the pair is
            // the whole point of keeping amendments.
            'original_amount' => (float) $lc->original_amount,
            'utilised' => (float) $lc->utilised_amount,
            'available' => (float) $lc->available_amount,
            'issue_date' => $lc->issue_date?->toDateString(),
            'expiry_date' => $lc->expiry_date?->toDateString(),
            'latest_shipment_date' => $lc->latest_shipment_date?->toDateString(),
            'status' => $lc->status,
            'expiry_flag' => $lc->expiryFlag(),
            'amendment_count' => $lc->amendments_count ?? $lc->amendment_count,
            'payment_count' => $lc->payments_count ?? null,
        ];
    }

    private function detail(LetterOfCredit $lc): array
    {
        return $this->summary($lc) + [
            'advising_bank' => $lc->advisingBank?->bank_name,
            'account' => $lc->account
                ? trim(($lc->account->bank?->bank_name ?? '').' · '.$lc->account->account_no, ' ·')
                : null,
            'tolerance_pct' => (float) $lc->tolerance_pct,
            'tenor_days' => $lc->tenor_days,
            'incoterm' => $lc->incoterm,
            'port_of_loading' => $lc->port_of_loading,
            'port_of_discharge' => $lc->port_of_discharge,
            'application_date' => $lc->application_date?->toDateString(),
            'remarks' => $lc->remarks,
            'created_by' => $lc->createdBy?->full_name,
            'invoices' => $lc->invoices->map(fn ($pi) => [
                'pi_id' => $pi->pi_id,
                'pi_no' => $pi->pi_no,
                'amount' => (float) $pi->total_amount,
                'currency' => $pi->currency_code,
                'status' => $pi->status,
                'covered_amount' => (float) $pi->pivot->covered_amount,
            ])->values(),
            'amendments' => $lc->amendments->map(fn ($a) => [
                'id' => $a->amendment_id,
                'amendment_no' => $a->amendment_no,
                'type' => $a->amendment_type,
                'date' => $a->amendment_date?->toDateString(),
                'previous_amount' => $a->previous_amount === null ? null : (float) $a->previous_amount,
                'new_amount' => $a->new_amount === null ? null : (float) $a->new_amount,
                'previous_expiry' => $a->previous_expiry?->toDateString(),
                'new_expiry' => $a->new_expiry?->toDateString(),
                'previous_shipment_date' => $a->previous_shipment_date?->toDateString(),
                'new_shipment_date' => $a->new_shipment_date?->toDateString(),
                'reason' => $a->reason,
                'bank_charge' => $a->bank_charge === null ? null : (float) $a->bank_charge,
                'status' => $a->status,
                'requested_by' => $a->requestedBy?->full_name,
            ])->values(),
            'payments' => $lc->payments->map(fn ($p) => [
                'id' => $p->payment_id,
                'payment_no' => $p->payment_no,
                'instalment_no' => $p->instalment_no,
                'amount' => (float) $p->amount,
                'currency' => $p->currency_code,
                'status' => $p->status,
                'payment_date' => $p->payment_date?->toDateString(),
                'paid_by' => $p->paidBy?->full_name,
            ])->values(),
        ];
    }
}
