<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Audit\Audit;
use Dga\Config;
use Dga\Errors\ApiError;
use Dga\Http\RateLimit;
use Dga\Http\Salida;
use Dga\Rpc\Rpc;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** POST /api/rpc/{nombre}: ejecuta una función registrada (Dga\Rpc\Rpc) dentro de una transacción con el contexto de auditoría fijado. */
final class RpcController extends Controller
{
    public function ejecutar(Request $request): Response
    {
        $req = $this->entrada($request);
        $ctx = $this->ctx($request);
        $segs = $this->segmentos($req);

        $nombre = $segs[1] ?? '';
        if ($nombre === '' || count($segs) > 2) {
            throw ApiError::noEncontrado('Ruta no encontrada.', 'PGRST404');
        }
        if ($req->metodo !== 'POST') {
            throw new ApiError(405, 'Las funciones se llaman con POST.', 'PGRST117');
        }
        if (!Rpc::existe($nombre)) {
            throw ApiError::noEncontrado("No se encontró la función «{$nombre}».", 'PGRST202');
        }
        // Anti abuso: las funciones públicas llamadas sin sesión tienen límite de tasa por IP (antes de leer el cuerpo ni abrir transacción).
        if ($ctx->esAnon() && Rpc::esPublica($nombre)) {
            RateLimit::exigirRpc($ctx->db, Config::actual(), $nombre, $req->ip);
        }
        $b = $req->json();
        if ($b !== null && !($b instanceof \stdClass)) {
            throw ApiError::pedidoInvalido('Los parámetros de la función deben ser un objeto JSON.', 'PGRST102');
        }
        $params = $b === null ? [] : get_object_vars($b);
        Audit::fijarActor($ctx->db, $ctx->conVia('rpc'));
        try {
            $r = $ctx->db->tx(static fn () => Rpc::ejecutar($ctx->conVia('rpc'), $nombre, $params));
        } finally {
            Audit::limpiarActor($ctx->db);
        }
        return Salida::json(200, $r);
    }
}
