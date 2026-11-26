<?php
declare(strict_types=1);

namespace Dga\Policy;

use Dga\Ctx;
use Dga\Db;
use Dga\Schema\Tabla;

/**
 * Predicados de fila de config/dga_politicas.php. Se evalúan en PHP sobre la fila (representación de API: bool, float,
 * arreglos, fechas ISO). Los que consultan otras tablas (áreas de 010) usan la conexión del contexto, igual que las
 * funciones SECURITY DEFINER de Postgres (inv_area_permitida, etc.).
 */
final class Predicados
{
    /** @param list<mixed> $p @param array<string,mixed> $fila */
    public static function evaluar(Ctx $ctx, array $p, array $fila): bool
    {
        $nombre = (string) ($p[0] ?? '');
        $col = isset($p[1]) && is_string($p[1]) ? $p[1] : '';
        $v = $fila[$col] ?? null;
        switch ($nombre) {
            case 'siempre':
                return true;
            case 'nunca':
                return false;
            case 'igual':
                return $v !== null && (string) $v === (string) $p[2];
            case 'en':
                return $v !== null && in_array((string) $v, array_map('strval', $p[2]), true);
            case 'no_like':
                // NOT LIKE de SQL: un valor NULL da NULL (la fila NO pasa), igual que en Postgres.
                return $v !== null && !self::like((string) $v, (string) $p[2]);
            case 'area_familia':
                return self::areaFamilia($ctx, $ctx->rol, is_string($v) ? $v : null);
            case 'area_equipo':
                return is_string($v) && self::areaEquipo($ctx, $v);
            case 'nulo_o_area_equipo':
                return $v === null || (is_string($v) && self::areaEquipo($ctx, $v));
            case 'tipo_auditoria':
            case 'tipo_solicitud':
                return self::tipoPermitido($ctx->rol, is_string($v) ? $v : null);
            case 'area_auditoria':
                if (!is_string($v)) {
                    return false;
                }
                $tipo = $ctx->db->valor('SELECT tipo FROM inv_auditorias WHERE id = ?', [$v]);
                return is_string($tipo) && self::tipoPermitido($ctx->rol, $tipo);
            case 'propio_pendiente':
                return $ctx->actorId !== null && ($fila['creado_por'] ?? null) === $ctx->actorId && ($fila['estado'] ?? null) === 'pendiente';
        }
        throw new \LogicException("Predicado de política desconocido: $nombre");
    }

    /**
     * Traducción a SQL (solo predicados sin consultas a otras tablas) para filtrar SELECT.
     * @param list<mixed> $p
     * @return array{0:string,1:list<mixed>}
     */
    public static function aSql(array $p, Tabla $t): array
    {
        $nombre = (string) $p[0];
        $col = isset($p[1]) && is_string($p[1]) ? Db::id($p[1]) : '';
        switch ($nombre) {
            case 'siempre':
                return ['1=1', []];
            case 'nunca':
                return ['1=0', []];
            case 'igual':
                return ["$col = ?", [$p[2]]];
            case 'en':
                return ["$col IN (" . implode(',', array_fill(0, count($p[2]), '?')) . ')', array_values($p[2])];
            case 'no_like':
                return ["($col IS NOT NULL AND $col NOT LIKE ?)", [$p[2]]];
        }
        throw new \LogicException("El predicado «{$nombre}» no se puede usar como filtro de lectura.");
    }

    private static function like(string $valor, string $patron): bool
    {
        $re = '/^' . str_replace(['%', '_'], ['.*', '.'], preg_quote($patron, '/')) . '$/isu';
        // preg_quote no escapa % ni _, por eso el reemplazo posterior es seguro
        return preg_match($re, $valor) === 1;
    }

    /** inv_area_permitida(rol, familia_id): admin y adquisiciones en ambos dominios; capturista = sistemas; mantenimiento = mantenimiento. */
    public static function areaFamilia(Ctx $ctx, string $rol, ?string $familiaId): bool
    {
        if (in_array($rol, ['admin', 'adquisiciones'], true)) {
            return true;
        }
        $dominio = match ($rol) {
            'capturista' => 'sistemas',
            'mantenimiento' => 'mantenimiento',
            default => null,
        };
        if ($dominio === null || $familiaId === null) {
            return false;
        }
        return $ctx->db->valor('SELECT 1 FROM inv_familias WHERE id = ? AND tipo = ?', [$familiaId, $dominio]) !== null;
    }

    public static function areaEquipo(Ctx $ctx, string $equipoId): bool
    {
        $fam = $ctx->db->valor('SELECT familia_id FROM inv_equipos WHERE id = ?', [$equipoId]);
        return is_string($fam) && self::areaFamilia($ctx, $ctx->rol, $fam);
    }

    /** inv_auditoria_tipo_permitido / inv_solicitud_area_permitida: admin todo; capturista = sistemas; mantenimiento = mantenimiento. */
    public static function tipoPermitido(string $rol, ?string $tipo): bool
    {
        return match ($rol) {
            'admin' => true,
            'capturista' => $tipo === 'sistemas',
            'mantenimiento' => $tipo === 'mantenimiento',
            default => false,
        };
    }
}
