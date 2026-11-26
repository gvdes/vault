<?php
declare(strict_types=1);

namespace App\Http\Controllers\Dga;

use App\Http\Controllers\Controller;
use Dga\Audit\Audit;
use Dga\Audit\IntentosBorrado;
use Dga\Config;
use Dga\Errors\ApiError;
use Dga\Http\RateLimit;
use Dga\Policy\Policy;
use Dga\Rest\Rest;
use Dga\Schema\Schema;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * /api/rest/{tabla}: REST genérico (subconjunto de PostgREST). GET/POST/PATCH los atiende Dga\Rest\Rest; DELETE, PUT y cualquier
 * otro verbo son 405 (nada se borra): con sesión se registra el intento en la bitácora y se avisa a Dirección.
 */
final class RestController extends Controller
{
    public function atender(Request $request): Response
    {
        $req = $this->entrada($request);
        $ctx = $this->ctx($request);
        $cfg = Config::actual();
        $db = $ctx->db;
        $segs = $this->segmentos($req);

        $tabla = $segs[1] ?? '';
        if ($tabla === '' || count($segs) > 2 || !preg_match('/^[a-z][a-z0-9_]{0,63}$/', $tabla)) {
            throw ApiError::noEncontrado('Ruta no encontrada.', 'PGRST404');
        }
        if ($ctx->esAnon() && ($req->metodo === 'GET' || $req->metodo === 'HEAD')) {
            RateLimit::exigirAnonimo($db, $cfg, $req->ip);   // lecturas anónimas: tope generoso por IP
        }
        $schema = Schema::cargar($db, $cfg);
        $policy = Policy::desdeArchivo();
        $rest = new Rest($ctx, $schema, $policy, $req);
        switch ($req->metodo) {
            case 'GET':
                return $rest->get($tabla);
            case 'POST':
            case 'PATCH':
                Audit::fijarActor($db, $ctx);
                try {
                    return $req->metodo === 'POST' ? $rest->post($tabla) : $rest->patch($tabla);
                } finally {
                    Audit::limpiarActor($db);
                }
            default:
                // DELETE (y cualquier otro verbo): nada se borra. Se registra y se avisa a Dirección (solo si hay sesión).
                if (!$policy->expuesta($tabla) || $schema->tabla($tabla) === null) {
                    throw ApiError::noEncontrado("No se encontró la tabla «{$tabla}».", 'PGRST205');
                }
                if ($ctx->esAnon()) {
                    throw ApiError::noAutenticado('Se requiere iniciar sesión.', '42501');
                }
                if ($req->metodo === 'DELETE') {
                    $id = null;
                    foreach ($req->query as [$k, $v]) {
                        if (in_array($k, ['id', 'folio', 'clave', 'token'], true) && str_starts_with($v, 'eq.') && $k !== 'token') {
                            $id = substr($v, 3);
                        }
                    }
                    IntentosBorrado::registrarHttp($ctx, $tabla, $id);
                }
                throw new ApiError(405, 'No se permite borrar registros: en esta plataforma nada se borra (use baja, cancelación o desactivación).', '42501');
        }
    }
}
