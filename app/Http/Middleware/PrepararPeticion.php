<?php
declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Dga\Clock;
use Dga\Config;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Gancho SOLO de pruebas: con dga.test.permitir_reloj = true, la cabecera X-DGA-Now fija la hora de la petición (ver Dga\Clock). */
final class PrepararPeticion
{
    public function handle(Request $request, Closure $next): Response
    {
        Clock::fijar(null);
        $ahora = $request->headers->get('x-dga-now');
        if ($ahora !== null && (bool) Config::actual()->get('test.permitir_reloj', false)) {
            Clock::fijar(new \DateTimeImmutable((string) $ahora));
        }
        return $next($request);
    }
}
