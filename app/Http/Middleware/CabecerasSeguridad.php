<?php
declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Dga\Config;
use Dga\Http\BolsaCabeceras;
use Dga\Http\Entrada;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Cabeceras de seguridad en TODA respuesta (200, 4xx, 413, 429, 500 y preflight): nosniff, X-Frame-Options, Referrer-Policy, CSP,
 * Cache-Control: no-store (salvo lo que la respuesta ya fije, p. ej. los archivos; ver BolsaCabeceras) y HSTS solo si la petición llegó por HTTPS.
 * Es el middleware más externo: envuelve también al de CORS y a las respuestas de error.
 */
final class CabecerasSeguridad
{
    public function handle(Request $request, Closure $next): Response
    {
        $respuesta = $next($request);
        // Cabeceras sin el ', private' que Symfony añade a Cache-Control (la API contesta exactamente no-store).
        $fijado = (string) $respuesta->headers->get('Cache-Control');   // «no-cache, private» es el valor por omisión de Symfony (nadie lo fijó)
        $fijado = $fijado === 'no-cache, private' ? '' : $fijado;
        $cab =array_filter($respuesta->headers->allPreserveCaseWithoutCookies(), static fn ($n) => strtolower((string) $n) !== 'cache-control', ARRAY_FILTER_USE_KEY);
        $respuesta->headers = new BolsaCabeceras($cab);
        $h = $respuesta->headers;
        if ($fijado !== '') {
            $h->set('Cache-Control', $fijado);
        }
        header_remove('X-Powered-By');
        $h->remove('X-Powered-By');

        $fijas = [
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Content-Security-Policy' => "default-src 'none'; frame-ancestors 'none'",
            'Cross-Origin-Resource-Policy' => 'cross-origin',
        ];
        if (Entrada::esHttps($request, (bool) Config::actual()->get('app.confiar_proxy', false))) {
            $fijas['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';   // solo por HTTPS (en HTTP el navegador la ignoraría)
        }
        foreach ($fijas as $nombre => $valor) {
            if (!$h->has($nombre)) {   // la respuesta puede traer las suyas (p. ej. la CSP «sandbox» de los archivos)
                $h->set($nombre, $valor);
            }
        }
        return $respuesta;
    }
}
