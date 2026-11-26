<?php
declare(strict_types=1);

namespace Dga\Rpc;

use Dga\Ctx;
use Dga\Errors\ApiError;

/**
 * Registro de funciones RPC (equivalente a las funciones de Postgres que el front llama con supabase.rpc()).
 *
 *   Rpc::registrar('cmp_cambiar_estado', function (Ctx $ctx, Params $p) { ...; return null; }, ['roles' => ['admin', 'adquisiciones']]);
 *   Rpc::registrar('verificar_equipo', fn (Ctx $ctx, Params $p) => [...], ['publico' => true]);
 *
 * Opciones: 'publico' => true: la puede llamar cualquiera, con o sin sesión (como las funciones concedidas a anon).
 *           'roles'   => [...]: solo esos roles con sesión. Sin 'publico' ni 'roles': cualquier usuario con sesión.
 * Las públicas llamadas SIN sesión pasan por el límite de tasa por IP (Http/RateLimit.php; 429).
 * El resultado debe tener LA MISMA FORMA JSON que devolvía la función de Postgres: jsonb -> arreglo/objeto; `returns table` ->
 * lista de objetos; `void` -> null; escalar -> el valor. Los nombres de parámetros son los mismos `p_*` / `payload` de hoy.
 * Cada RPC corre en UNA transacción, con el contexto de auditoría ya fijado. Para escribir use Writer (aplica guards y bitácora).
 * Las RPC públicas que escriben deben fijar una etiqueta de actor: $ctx = $ctx->conEtiqueta('Auditor externo') (app.actor).
 */
final class Rpc
{
    /** @var array<string,array{fn:callable,publico:bool,roles:list<string>}> */
    private static array $mapa = [];

    /** @param array{publico?:bool,roles?:list<string>} $opciones */
    public static function registrar(string $nombre, callable $fn, array $opciones = []): void
    {
        if (!preg_match('/^[a-z][a-z0-9_]{0,62}$/', $nombre)) {
            throw new \InvalidArgumentException("Nombre de RPC inválido: $nombre");
        }
        self::$mapa[$nombre] = [
            'fn' => $fn,
            'publico' => (bool) ($opciones['publico'] ?? false),
            'roles' => array_values($opciones['roles'] ?? []),
        ];
    }

    public static function esPublica(string $nombre): bool
    {
        return (self::$mapa[$nombre]['publico'] ?? false) === true;
    }


    /** @return list<string> */
    public static function nombres(): array
    {
        return array_keys(self::$mapa);
    }

    public static function existe(string $nombre): bool
    {
        return isset(self::$mapa[$nombre]);
    }

    /** Solo para pruebas. */
    public static function vaciar(): void
    {
        self::$mapa = [];
    }

    /**
     * Comprueba acceso y ejecuta (la transacción la abre el llamador HTTP).
     * @param array<string,mixed> $params
     */
    public static function ejecutar(Ctx $ctx, string $nombre, array $params): mixed
    {
        $r = self::$mapa[$nombre] ?? null;
        if ($r === null) {
            throw ApiError::noEncontrado("No se encontró la función «{$nombre}».", 'PGRST202');
        }
        if (!$r['publico']) {
            if ($ctx->esAnon()) {
                throw ApiError::noAutenticado('Se requiere iniciar sesión para esta función.', '42501');
            }
            if ($r['roles'] !== [] && !in_array($ctx->rol, $r['roles'], true)) {
                throw ApiError::prohibido("Su rol no puede ejecutar «{$nombre}».");
            }
        }
        return ($r['fn'])($ctx, new Params($params));
    }
}
