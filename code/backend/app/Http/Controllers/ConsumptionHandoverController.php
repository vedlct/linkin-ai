<?php

namespace App\Http\Controllers;

use App\Services\ConsumptionHandover;
use App\Support\ApiResponse;
use Illuminate\Http\Request;

class ConsumptionHandoverController extends Controller
{
    public function __construct(private readonly ConsumptionHandover $flow) {}

    public function index()
    {
        return ApiResponse::ok($this->flow->listing());
    }

    public function send(Request $request, int $id)
    {
        $input = $request->validate(['po_number' => ['required', 'string', 'max:40']]);

        return ApiResponse::created($this->flow->send($id, $input['po_number']));
    }

    public function receive(Request $request, int $id)
    {
        $input = $request->validate([
            'remarks' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1', 'max:300'],
            'rows.*.source_item_id' => ['nullable', 'integer'],
            'rows.*.category' => ['required', 'in:Yarn,Accessory'],
            'rows.*.name' => ['required', 'string', 'max:150'],
            'rows.*.unit' => ['required', 'in:KG,LBS,GM,PCS,SET,MTR,DOZ,ROLL'],
            'rows.*.received' => ['required', 'numeric', 'min:0.00001', 'max:999999999'],
            'rows.*.lot_no' => ['nullable', 'string', 'max:100'],
        ]);

        return ApiResponse::ok($this->flow->receive($id, $input));
    }

    public function inspect(Request $request, int $id)
    {
        $input = $request->validate([
            'status' => ['required', 'in:Pass,Fail,Conditional'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1', 'max:300'],
            'rows.*.index' => ['required', 'integer', 'min:0', 'distinct'],
            'rows.*.accepted' => ['required', 'numeric', 'min:0', 'max:999999999'],
            'rows.*.rejected' => ['required', 'numeric', 'min:0', 'max:999999999'],
        ]);

        return ApiResponse::ok($this->flow->inspect($id, $input));
    }

    public function share(int $id)
    {
        return ApiResponse::ok($this->flow->share($id));
    }
}
