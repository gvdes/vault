<?php
declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Dga\Config;
use Dga\Modulos;
use Dga\Rpc\Rpc;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Compuerta central del interruptor DGA_MODULO_COMPRAS (ver Dga\Modulos y config/dga.php -> modulos.compras). Con el módulo apagado, las RPC
 * del proceso de compras (incluidas las públicas) y las escrituras POST/PATCH a sus tablas responden 503 `modulo_inactivo` ANTES de
 * llegar al controlador, sin tocar la base. Con el módulo encendido (por omisión) no hace nada. Se aplica a las rutas rest/* y rpc/*.
 */
final class ModuloCompras
{
    public function handle(Request $request, Closure $next): Response
    {
        $cfg = Config::actual();
        if (!Modulos::comprasActivo($cfg)) {
            $segs = array_values(array_filter(explode('/', trim($request->path(), '/')), static fn ($s) => $s !== ''));
            // $segs = ['api', 'rest'|'rpc', recurso, ...] (Laravel antepone /api a las rutas)
            $i = ($segs[0] ?? '') === 'api' ? 1 : 0;
            $tipo = $segs[$i] ?? '';
            $recurso = $segs[$i + 1] ?? '';
            if ($tipo === 'rest' && $recurso !== '') {
                Modulos::exigirRest($cfg, strtoupper($request->method()), $recurso);
            } elseif ($tipo === 'rpc' && $recurso !== '' && strtoupper($request->method()) === 'POST' && Rpc::existe($recurso)) {
                Modulos::exigirRpc($cfg, $recurso);
            }
        }
        return $next($request);
    }
}
