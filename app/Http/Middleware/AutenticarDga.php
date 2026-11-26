<?php
declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Dga\Auth\Auth;
use Dga\Config;
use Dga\Ctx;
use Dga\Db;
use Dga\Http\Entrada;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Construye el contexto del usuario (Dga\Ctx) a partir del JWT: sin cabecera Authorization queda como «anon»; con ella se valida la
 * firma, la vigencia y la revocación, y el rol y `activo` se LEEN DE LA BASE en cada petición. El controlador lo recibe en
 * $request->attributes['dga.ctx'] (ver Controller::ctx()).
 */
final class AutenticarDga
{
    public function handle(Request $request, Closure $next): Response
    {
        $cfg = Config::actual();
        $entrada = Entrada::desde($request, $cfg);
        $db = Db::conectar();
        $token = $entrada->token();
        $ctx = $token === null
            ? new Ctx($db, $cfg, null, null, 'anon', null, 'api', $entrada->ip)
            : Auth::desdeToken($db, $cfg, $token, $entrada->ip);
        $request->attributes->set('dga.ctx', $ctx);
        return $next($request);
    }
}
