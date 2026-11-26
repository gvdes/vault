<?php
declare(strict_types=1);

namespace App\Http\Controllers;

use Dga\Config;
use Dga\Ctx;
use Dga\Http\Entrada;
use Illuminate\Http\Request;

abstract class Controller
{
    protected function entrada(Request $request): Entrada
    {
        return Entrada::desde($request, Config::actual());
    }

    /** Contexto del usuario armado por el middleware AutenticarDga. */
    protected function ctx(Request $request): Ctx
    {
        $ctx = $request->attributes->get('dga.ctx');
        if (!$ctx instanceof Ctx) {
            throw new \LogicException('Falta el contexto del usuario (middleware dga.auth).');
        }
        return $ctx;
    }

    /** Segmentos de la ruta (después de /api), igual que los calculaba el despachador original: sin vacíos. @return list<string> */
    protected function segmentos(Entrada $e): array
    {
        return array_values(array_filter(explode('/', $e->ruta), static fn ($s) => $s !== ''));
    }
}
