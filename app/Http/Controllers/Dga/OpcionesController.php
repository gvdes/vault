<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Http\Salida;
use Symfony\Component\HttpFoundation\Response;

/** OPTIONS que no es preflight de CORS (sin Access-Control-Request-Method): 204 vacío, como siempre. El preflight real lo contesta el middleware de CORS. */
final class OpcionesController extends Controller
{
    public function __invoke(): Response
    {
        return Salida::vacia(204);
    }
}
