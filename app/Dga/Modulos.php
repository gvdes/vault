<?php
declare(strict_types=1);

namespace Dga;

use Dga\Errors\ApiError;

/**
 * Interruptor de módulos (config/dga.php -> `modulos`; .env DGA_MODULO_COMPRAS). Hoy solo existe el módulo «compras»: con él APAGADO la
 * plataforma funciona como administrador de inventarios (Fase 1) y el servidor rechaza con 503 `modulo_inactivo` las RPC y las
 * ESCRITURAS (POST/PATCH) del proceso de compras. La lista de lo bloqueado vive solo en config/dga.php. Lo aplica el middleware
 * App\Http\Middleware\ModuloCompras. No bloquea Directorio, cmp_config, cmp_notificaciones/emisor/alertas, inv_*, auth ni storage.
 */
final class Modulos
{
    public const CODIGO = 'modulo_inactivo';

    public static function comprasActivo(Config $cfg): bool
    {
        return (bool) $cfg->get('modulos.compras.activo', true);
    }

    /** @return array{compras:bool} lo que publica GET /api/salud */
    public static function estado(Config $cfg): array
    {
        return ['compras' => self::comprasActivo($cfg)];
    }

    /** ¿Esta escritura REST (método y tabla) pertenece al proceso de compras? Solo POST y PATCH: el DELETE sigue siendo 405 para todo. @param string $metodo en mayúsculas */
    public static function bloqueaRest(Config $cfg, string $metodo, string $tabla): bool
    {
        return in_array($metodo, ['POST', 'PATCH'], true)
            && in_array(strtolower($tabla), self::lista($cfg, 'tablas_escritura'), true);
    }

    /** ¿Esta RPC pertenece al módulo de compras? */
    public static function bloqueaRpc(Config $cfg, string $nombre): bool
    {
        $n = strtolower($nombre);
        if (in_array($n, self::lista($cfg, 'rpc_permitidas'), true)) {
            return false;
        }
        if (in_array($n, self::lista($cfg, 'rpc_extra'), true)) {
            return true;
        }
        foreach (self::lista($cfg, 'rpc_prefijos') as $p) {
            if ($p !== '' && str_starts_with($n, $p)) {
                return true;
            }
        }
        return false;
    }

    /** Lanza el 503 si el módulo está apagado y la petición es del proceso de compras. */
    public static function exigirRest(Config $cfg, string $metodo, string $tabla): void
    {
        if (!self::comprasActivo($cfg) && self::bloqueaRest($cfg, $metodo, $tabla)) {
            throw self::inactivo($cfg);
        }
    }

    public static function exigirRpc(Config $cfg, string $nombre): void
    {
        if (!self::comprasActivo($cfg) && self::bloqueaRpc($cfg, $nombre)) {
            throw self::inactivo($cfg);
        }
    }

    public static function inactivo(Config $cfg): ApiError
    {
        return new ApiError(503, (string) $cfg->get('modulos.compras.mensaje', 'El módulo de Compras Indirectas no está activo en esta instalación.'), self::CODIGO);
    }

    /** @return list<string> */
    private static function lista(Config $cfg, string $clave): array
    {
        $v = $cfg->get('modulos.compras.' . $clave, []);
        return is_array($v) ? array_values(array_map(static fn ($x) => strtolower((string) $x), $v)) : [];
    }
}
