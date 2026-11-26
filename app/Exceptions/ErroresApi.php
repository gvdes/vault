<?php
declare(strict_types=1);

namespace App\Exceptions;

use Dga\Config;
use Dga\Db;
use Dga\Errors\ApiError;
use Dga\Http\Salida;
use Dga\Log;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * Todo error se devuelve como {message, code, details, hint} con el código HTTP del contrato (ARQUITECTURA §4); nunca HTML.
 * Un error no previsto es un 500 genérico: el detalle solo sale si dga.app.entorno != produccion, y el registro (log) lleva el
 * mensaje y el lugar, sin trazas (que podrían incluir argumentos como contraseñas).
 */
final class ErroresApi
{
    /** Convierte cualquier excepción en la respuesta JSON del contrato. */
    public static function responder(\Throwable $e, ?Request $request = null): Response
    {
        $api = self::aApiError($e, $request);
        $cab = [];
        if ($api->status === 429 && $api->detalles !== null) {
            $cab['Retry-After'] = $api->detalles;
        }
        if ($api->status === 401) {
            $cab['WWW-Authenticate'] = 'Bearer';
        }
        if ($api->status === 405) {
            $cab['Allow'] = 'GET, POST, PATCH, OPTIONS';
        }
        return Salida::json($api->status, $api->aArreglo(), $cab);
    }

    /** Qué se escribe en el log: solo lo inesperado (los errores de negocio y de ruta no son fallas del servidor). */
    public static function reportar(\Throwable $e, ?Request $request = null): void
    {
        if ($e instanceof ApiError || $e instanceof \PDOException || $e instanceof QueryException || $e instanceof HttpExceptionInterface
            || $e instanceof ValidationException || $e instanceof AuthenticationException || $e instanceof AuthorizationException) {
            return;
        }
        Log::error('Error no controlado: ' . $e->getMessage(), ['en' => $e->getFile() . ':' . $e->getLine(), 'ruta' => $request?->path()]);
    }

    private static function aApiError(\Throwable $e, ?Request $request): ApiError
    {
        if ($e instanceof ApiError) {
            return $e;
        }
        if ($e instanceof QueryException && $e->getPrevious() instanceof \PDOException) {
            return Db::traducir($e->getPrevious());
        }
        if ($e instanceof \PDOException) {
            return Db::traducir($e);
        }
        if ($e instanceof NotFoundHttpException) {
            return ApiError::noEncontrado('Ruta no encontrada.', 'PGRST404');
        }
        if ($e instanceof MethodNotAllowedHttpException) {
            // Mismo criterio de siempre: login y refresh solo aceptan POST (405); session y logout con otro verbo no existen (404).
            $ruta = $request !== null ? '/' . trim($request->path(), '/') : '';
            return preg_match('#/auth/(login|refresh)$#', $ruta) === 1
                ? new ApiError(405, 'Método no permitido.', 'PGRST117')
                : ApiError::noEncontrado('Ruta no encontrada.', 'PGRST404');
        }
        if ($e instanceof ValidationException) {
            return ApiError::pedidoInvalido((string) (collect($e->errors())->flatten()->first() ?? 'Datos inválidos.'));
        }
        if ($e instanceof AuthenticationException) {
            return ApiError::noAutenticado();
        }
        if ($e instanceof AuthorizationException) {
            return ApiError::prohibido();
        }
        if ($e instanceof HttpExceptionInterface) {
            $s = $e->getStatusCode();
            return match (true) {
                $s === 413 => new ApiError(413, 'El cuerpo de la petición es demasiado grande.', 'PGRST413'),
                $s === 429 => new ApiError(429, 'Demasiadas solicitudes. Espere unos minutos e intente de nuevo.', 'too_many_requests', (string) ($e->getHeaders()['Retry-After'] ?? '60')),
                $s === 503 => new ApiError(503, 'Servicio en mantenimiento. Intente de nuevo en unos minutos.', 'XX000'),
                $s >= 500 => self::interno($e),
                default => new ApiError($s, 'La petición no es válida.', 'PGRST100'),
            };
        }
        return self::interno($e);
    }

    private static function interno(\Throwable $e): ApiError
    {
        $detalle = null;
        try {
            $detalle = Config::actual()->esProduccion() ? null : $e->getMessage();
        } catch (\Throwable) {
            // sin configuración: se responde sin detalle
        }
        return new ApiError(500, 'Error interno del servidor.', 'XX000', $detalle);
    }
}
