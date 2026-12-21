<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Config;
use Dga\Db;
use Dga\Modulos;
use Dga\Http\Salida;
use Symfony\Component\HttpFoundation\Response;

/** GET /api/salud (público): comprueba que la base responde y publica qué módulos están activos (solo eso; nada sensible). */
final class SaludController extends Controller
{
    public function __invoke(): Response
    {
        Db::conectar()->valor('SELECT 1');
        return Salida::json(200, ['ok' => true, 'modulos' => Modulos::estado(Config::actual())]);
    }
}
