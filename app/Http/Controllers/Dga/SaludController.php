<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Db;
use Dga\Http\Salida;
use Symfony\Component\HttpFoundation\Response;

/** GET /api/salud: comprueba que la base responde. */
final class SaludController extends Controller
{
    public function __invoke(): Response
    {
        Db::conectar()->valor('SELECT 1');
        return Salida::json(200, ['ok' => true]);
    }
}
