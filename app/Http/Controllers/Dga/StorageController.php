<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Audit\Audit;
use Dga\Audit\IntentosBorrado;
use Dga\Config;
use Dga\Errors\ApiError;
use Dga\Http\RateLimit;
use Dga\Storage\Storage;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * /api/storage: POST /{bucket} (multipart `file` + `path`) sube; GET /{bucket}/{ruta} sirve. Nunca se sobrescribe ni se borra:
 * DELETE/PUT/PATCH son 405 (con sesión, el DELETE queda registrado como intento de borrado).
 */
final class StorageController extends Controller
{
    public function atender(Request $request): Response
    {
        $req = $this->entrada($request);
        $ctx = $this->ctx($request);
        $segs = $this->segmentos($req);

        $bucket = $segs[1] ?? '';
        if ($ctx->esAnon() && ($req->metodo === 'GET' || $req->metodo === 'HEAD')) {
            RateLimit::exigirAnonimo($ctx->db, Config::actual(), $req->ip);
        }
        $st = new Storage($ctx);
        if ($req->metodo === 'POST' && count($segs) === 2) {
            Audit::fijarActor($ctx->db, $ctx);
            try {
                return $st->subir($bucket);
            } finally {
                Audit::limpiarActor($ctx->db);
            }
        }
        if (($req->metodo === 'GET' || $req->metodo === 'HEAD') && count($segs) >= 3) {
            return $st->servir($bucket, implode('/', array_map('rawurldecode', array_slice($segs, 2))), $req);
        }
        if (in_array($req->metodo, ['DELETE', 'PUT', 'PATCH'], true)) {
            if ($ctx->esAnon()) {
                throw ApiError::noAutenticado('Se requiere iniciar sesión.', '42501');
            }
            if ($req->metodo === 'DELETE') {
                IntentosBorrado::registrarHttp($ctx, 'storage.objects', $bucket . '/' . implode('/', array_slice($segs, 2)));
            }
            throw new ApiError(405, 'No se permite borrar ni sobrescribir archivos: la evidencia solo se sube.', '42501');
        }
        throw ApiError::noEncontrado('Ruta no encontrada.', 'PGRST404');
    }
}
