<?php

namespace App\Http\Controllers;

use App\Models\SupplierPayment;
use App\Models\SupplierPi;
use App\Services\CommercialService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Paying suppliers.
 *
 * Q21 — instalments, so an advance and a balance are two records against one
 * invoice. Q23 — an RTGS transfer needs no second signature, because GM Boss
 * approving the price was the authority; the commercial user releases it.
 *
 * Planning a payment and releasing it are separate calls on purpose. A planned
 * instalment is what a treasury needs a week before the money moves; releasing
 * is the moment the budget is actually spent, and it is not reversible.
 */
class SupplierPaymentController extends Controller
{
    public function __construct(private readonly CommercialService $commercial) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'pi_id' => ['nullable', 'integer'],
            'supplier_id' => ['nullable', 'integer'],
            'lc_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'string', 'max:20'],
            'payment_method' => ['nullable', 'in:LC,RTGS,TT,Cash'],
            'outstanding_only' => ['nullable', 'boolean'],
            'search' => ['nullable', 'string', 'max:60'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $page = SupplierPayment::query()
            ->with([
                'pi:pi_id,pi_no,total_amount,currency_code,status',
                'supplier:supplier_id,supplier_name,country',
                'letterOfCredit:lc_id,lc_number',
                'bank:bank_id,bank_name',
                'paidBy:user_id,full_name',
            ])
            ->when($filters['pi_id'] ?? null, fn ($q, $v) => $q->where('pi_id', $v))
            ->when($filters['supplier_id'] ?? null, fn ($q, $v) => $q->where('supplier_id', $v))
            ->when($filters['lc_id'] ?? null, fn ($q, $v) => $q->where('lc_id', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['payment_method'] ?? null, fn ($q, $v) => $q->where('payment_method', $v))
            ->when($filters['outstanding_only'] ?? false, fn ($q) => $q->outstanding())
            ->when($filters['search'] ?? null, function ($q, $v) {
                $q->where(function ($w) use ($v) {
                    $w->where('payment_no', 'like', "%{$v}%")
                        ->orWhere('bank_ref_no', 'like', "%{$v}%")
                        ->orWhereHas('pi', fn ($p) => $p->where('pi_no', 'like', "%{$v}%"))
                        ->orWhereHas('supplier', fn ($s) => $s->where('supplier_name', 'like', "%{$v}%"));
                });
            })
            ->orderByRaw('payment_date IS NULL, payment_date DESC')
            ->orderByDesc('payment_id')
            ->paginate($filters['per_page'] ?? 100);

        return ApiResponse::paginated(
            $page,
            collect($page->items())->map(fn ($p) => $this->present($p))->values()
        );
    }

    /**
     * What is owed and what has been paid, invoice by invoice — the screen a
     * commercial user works from.
     */
    public function pipeline(): JsonResponse
    {
        $invoices = SupplierPi::query()
            ->whereIn('status', ['Approved', 'Payment In Progress', 'Paid', 'Received'])
            ->with(['supplier:supplier_id,supplier_name,country', 'style:style_id,style_no'])
            ->withSum(
                ['payments as paid_total' => fn ($q) => $q->where('status', 'Paid')],
                'amount'
            )
            ->withSum(
                ['payments as planned_total' => fn ($q) => $q->whereIn('status', ['Planned', 'Initiated'])],
                'amount'
            )
            ->orderByDesc('pi_id')
            ->get();

        return ApiResponse::ok($invoices->map(function (SupplierPi $pi) {
            $paid = (float) ($pi->paid_total ?? 0);
            $planned = (float) ($pi->planned_total ?? 0);

            return [
                'pi_id' => $pi->pi_id,
                'pi_no' => $pi->pi_no,
                'supplier' => $pi->supplier?->supplier_name,
                // Which way this one is paid, decided the same way the approval
                // screen decides it: a foreign supplier under a credit, a local
                // one by transfer.
                'method' => $pi->supplier?->isForeign() ? 'LC' : 'RTGS',
                'style_no' => $pi->style?->style_no,
                'currency' => $pi->currency_code,
                'invoice_amount' => (float) $pi->total_amount,
                'paid' => $paid,
                'planned' => $planned,
                'outstanding' => round((float) $pi->total_amount - $paid - $planned, 2),
                'status' => $pi->status,
                'expected_delivery' => $pi->expected_delivery?->toDateString(),
            ];
        })->values());
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'pi_id' => ['required', 'integer'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'payment_method' => ['nullable', 'in:LC,RTGS,TT,Cash'],
            'payment_type' => ['nullable', 'in:Advance,Partial,Balance,Full'],
            'lc_id' => ['nullable', 'integer'],
            'account_id' => ['nullable', 'integer'],
            'bank_id' => ['nullable', 'integer'],
            'bank_ref_no' => ['nullable', 'string', 'max:60'],
            'currency_code' => ['nullable', 'string', 'size:3'],
            'bank_charge' => ['nullable', 'numeric', 'min:0'],
            'payment_date' => ['nullable', 'date'],
            'value_date' => ['nullable', 'date'],
            'remarks' => ['nullable', 'string', 'max:500'],
        ]);

        $payment = $this->commercial->planPayment($data);

        return ApiResponse::created($this->present($this->load($payment->getKey())));
    }

    /**
     * Release it. This is the call that spends the budget.
     */
    public function pay(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'bank_ref_no' => ['nullable', 'string', 'max:60'],
            'payment_date' => ['nullable', 'date'],
            'value_date' => ['nullable', 'date'],
            'bank_charge' => ['nullable', 'numeric', 'min:0'],
        ]);

        $payment = SupplierPayment::query()->findOrFail($id);

        $this->commercial->markPaid($payment, $data);

        return ApiResponse::ok($this->present($this->load($id)));
    }

    public function cancel(int $id, Request $request): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $payment = SupplierPayment::query()->findOrFail($id);

        $this->commercial->cancelPayment($payment, $data['reason'] ?? null);

        return ApiResponse::ok($this->present($this->load($id)));
    }

    private function load(int $id): SupplierPayment
    {
        return SupplierPayment::query()
            ->with([
                'pi:pi_id,pi_no,total_amount,currency_code,status',
                'supplier:supplier_id,supplier_name,country',
                'letterOfCredit:lc_id,lc_number',
                'bank:bank_id,bank_name',
                'paidBy:user_id,full_name',
            ])
            ->findOrFail($id);
    }

    private function present(SupplierPayment $p): array
    {
        return [
            'id' => $p->payment_id,
            'payment_no' => $p->payment_no,
            'pi_id' => $p->pi_id,
            'pi_no' => $p->pi?->pi_no,
            'supplier' => $p->supplier?->supplier_name,
            'method' => $p->payment_method,
            'type' => $p->payment_type,
            'instalment_no' => $p->instalment_no,
            'lc_id' => $p->lc_id,
            'lc_number' => $p->letterOfCredit?->lc_number,
            'bank' => $p->bank?->bank_name,
            'bank_ref_no' => $p->bank_ref_no,
            'currency' => $p->currency_code,
            'amount' => (float) $p->amount,
            'fx_rate_used' => $p->fx_rate_used === null ? null : (float) $p->fx_rate_used,
            // What the budget is charged. Null means no rate was on file, and
            // that is worth seeing rather than hiding behind a zero.
            'amount_usd' => $p->amount_usd === null ? null : (float) $p->amount_usd,
            'bank_charge' => $p->bank_charge === null ? null : (float) $p->bank_charge,
            'payment_date' => $p->payment_date?->toDateString(),
            'value_date' => $p->value_date?->toDateString(),
            'status' => $p->status,
            'paid_by' => $p->paidBy?->full_name,
            'remarks' => $p->remarks,
        ];
    }
}
