<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Auth\Auth;
use Dga\Clock;
use Dga\Config;
use Dga\Db;
use Dga\Errors\ApiError;
use Dga\Http\Salida;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Autenticación propia (JWT): login, session, refresh y logout. La lógica vive en Dga\Auth\Auth. */
final class AuthController extends Controller
{
    public function login(Request $request): Response
    {
        $e = $this->entrada($request);
        $db = Db::conectar();
        $b = $e->json();
        if (!($b instanceof \stdClass) || !is_string($b->username ?? null) || !is_string($b->password ?? null)) {
            throw ApiError::pedidoInvalido('Indique usuario y contraseña.');
        }
        return Salida::json(200, Auth::login($db, Config::actual(), $b->username, $b->password, $e->ip));
    }

    public function session(Request $request): Response
    {
        $e = $this->entrada($request);
        $db = Db::conectar();
        $token = $e->token();
        if ($token === null) {
            throw ApiError::noAutenticado();
        }
        $ctx = Auth::desdeToken($db, Config::actual(), $token, $e->ip);
        $f = $db->uno('SELECT id, username, display_name, role, participante_id FROM profiles WHERE id = ?', [$ctx->actorId]);
        return Salida::json(200, ['user' => Auth::usuarioPublico($f ?? []), 'ahora' => Clock::iso()]);
    }

    /** Renovación: exige un token válido (no se renueva uno expirado, revocado o de un usuario desactivado). */
    public function refresh(Request $request): Response
    {
        $e = $this->entrada($request);
        $db = Db::conectar();
        $token = $e->token();
        if ($token === null) {
            throw ApiError::noAutenticado();
        }
        return Salida::json(200, Auth::refrescar($db, Config::actual(), $token));
    }

    public function logout(Request $request): Response
    {
        $e = $this->entrada($request);
        $db = Db::conectar();
        $token = $e->token();
        if ($token !== null) {
            Auth::revocar($db, Config::actual(), $token);
        }
        return Salida::json(200, ['ok' => true]);
    }
}
