<?php
declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Dga\Config;
use Dga\Errors\ApiError;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Límite del cuerpo JSON (limites.max_cuerpo, 2 MB): rechaza con 413 por Content-Length antes de abrir la base. No se aplica a las
 * subidas de archivos (multipart: su tope es storage.max_bytes). Dga\Http\Entrada vuelve a comprobar el tamaño real al leerlo.
 */
final class LimitarCuerpo
{
    public function handle(Request $request, Closure $next): Response
    {
        $max = (int) Config::actual()->get('limites.max_cuerpo', 2097152);
        if ((int) $request->headers->get('content-length', '0') > $max) {
            throw new ApiError(413, 'El cuerpo de la petición es demasiado grande.', 'PGRST413');
        }
        return $next($request);
    }
}
