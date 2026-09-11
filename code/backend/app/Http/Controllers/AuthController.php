<?php

namespace App\Http\Controllers;

use App\Models\UserSession;
use App\Services\AuthService;
use App\Support\ActingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AuthController extends Controller
{
    public function __construct(private readonly AuthService $auth) {}

    public function login(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:160'],
            'password' => ['required', 'string'],
            'company_id' => ['nullable', 'integer'],
        ]);

        $result = $this->auth->login(
            $data['email'],
            $data['password'],
            $data['company_id'] ?? null,
            $request->ip(),
            $request->userAgent(),
        );

        $user = $result['user'];

        return ApiResponse::ok([
            'access_token' => $result['access_token'],
            'refresh_token' => $result['refresh_token'],
            'expires_at' => $result['session']->expires_at?->toIso8601String(),
            'user' => $this->userPayload($user, $result['session']->active_company_id),
        ]);
    }

    public function refresh(Request $request): JsonResponse
    {
        $data = $request->validate([
            'refresh_token' => ['required', 'string'],
        ]);

        $result = $this->auth->refresh($data['refresh_token'], $request->ip());

        return ApiResponse::ok([
            'access_token' => $result['access_token'],
            'expires_at' => $result['session']->expires_at?->toIso8601String(),
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $this->auth->logout($request->attributes->get('session'));

        return ApiResponse::ok(['signed_out' => true]);
    }

    /**
     * The signed-in user, their permissions and the company they are acting in.
     */
    public function me(Request $request): JsonResponse
    {
        $user = ActingContext::user();

        return ApiResponse::ok(
            $this->userPayload($user, ActingContext::companyId())
        );
    }

    /**
     * Move this session into the user's other company.
     */
    public function switchCompany(Request $request): JsonResponse
    {
        $data = $request->validate([
            'company_id' => ['required', 'integer'],
        ]);

        /** @var UserSession $session */
        $session = $request->attributes->get('session');
        $user = ActingContext::user();

        $session = $this->auth->switchCompany($session, $user, $data['company_id']);

        return ApiResponse::ok($this->userPayload($user, $session->active_company_id));
    }

    /**
     * Change your own password.
     *
     * Kept on the auth controller rather than under administration: this is
     * the one password operation that needs no privilege at all, and the one
     * that clears a temporary password an administrator issued.
     */
    public function changePassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'current_password' => ['required', 'string'],
            'password' => ['required', 'string', 'min:8', 'max:100', 'confirmed'],
        ]);

        $user = ActingContext::user();

        $this->auth->changePassword(
            $user,
            $data['current_password'],
            $data['password'],
            $request->attributes->get('session'),
        );

        return ApiResponse::ok($this->userPayload($user->refresh(), ActingContext::companyId()));
    }

    private function userPayload($user, ?int $companyId): array
    {
        $user->loadMissing('role');

        return [
            'user_id' => $user->getKey(),
            'full_name' => $user->full_name,
            'email' => $user->email,
            'employee_code' => $user->employee_code,
            'department' => $user->department,
            'designation' => $user->designation,
            'avatar_url' => $user->avatar_url,
            'role' => [
                'code' => $user->role?->role_code,
                'name' => $user->role?->role_name,
            ],
            'acting_company_id' => $companyId,
            'companies' => $user->companies()->get()->map(fn ($c) => [
                'company_id' => $c->company_id,
                'code' => $c->company_code,
                'name' => $c->company_name,
                'is_default' => (bool) $c->pivot->is_default,
                'is_acting' => $c->company_id === $companyId,
            ])->values(),
            // True while they are still on a password somebody else chose.
            // The interface holds them on the change-password screen until it
            // is false.
            'must_change_password' => (bool) $user->must_change_password,
            'permissions' => $user->modulePermissions(),
            // The menu items they may open. Sent as routes because that is
            // what the interface's own menu is keyed by.
            'screens' => $user->allowedScreenRoutes(),
        ];
    }
}
