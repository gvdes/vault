<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Ctx;
use Dga\Db;
use Dga\Schema\Schema;
use Dga\Writer;

/** Utilidades de acceso a datos para las reglas de compras (filas en representación de API, comparaciones de valores). */
final class Datos
{
    /**
     * Filas de $tabla que cumplen $donde (fragmento SQL propio, con ? para los parámetros), como arreglos asociativos con tipos de API.
     * @param list<mixed> $params
     * @return list<array<string,mixed>>
     */
    public static function filas(Ctx $ctx, string $tabla, string $donde, array $params = [], string $orden = '', bool $paraActualizar = false): array
    {
        $t = Schema::cargar($ctx->db, $ctx->cfg)->tabla($tabla) ?? throw new \InvalidArgumentException("La tabla «{$tabla}» no existe.");
        $cols = implode(', ', array_map([Db::class, 'id'], Writer::columnasLeibles($t)));
        $sql = 'SELECT ' . $cols . ' FROM ' . Db::id($tabla) . ($donde !== '' ? " WHERE $donde" : '') . ($orden !== '' ? " ORDER BY $orden" : '') . ($paraActualizar ? ' FOR UPDATE' : '');
        $r = [];
        foreach ($ctx->db->todos($sql, $params) as $f) {
            $r[] = Writer::deFila($t, $f, true);
        }
        return $r;
    }

    /** @param list<mixed> $params @return array<string,mixed>|null */
    public static function fila(Ctx $ctx, string $tabla, string $donde, array $params = [], bool $paraActualizar = false): ?array
    {
        return self::filas($ctx, $tabla, $donde, $params, '', $paraActualizar)[0] ?? null;
    }

    /** Igualdad de valores de columna (decimales con tolerancia, arreglos por valor). */
    public static function iguales(mixed $a, mixed $b): bool
    {
        if ($a === null || $b === null) {
            return $a === $b;
        }
        if (is_float($a) || is_float($b)) {
            return is_numeric($a) && is_numeric($b) && abs((float) $a - (float) $b) < 1.0e-9;
        }
        return $a === $b || (is_array($a) && is_array($b) && $a == $b);
    }

    /**
     * ¿Difieren las dos filas en alguna columna que NO esté en $excepto? (equivale a `(to_jsonb(new) - cols) is distinct from (to_jsonb(old) - cols)`).
     * @param array<string,mixed> $a
     * @param array<string,mixed> $b
     * @param list<string> $excepto
     */
    public static function difiere(array $a, array $b, array $excepto): bool
    {
        foreach (array_keys($a + $b) as $c) {
            if (in_array($c, $excepto, true)) {
                continue;
            }
            if (!self::iguales($a[$c] ?? null, $b[$c] ?? null)) {
                return true;
            }
        }
        return false;
    }

    /** ¿Hay elementos en común entre dos listas de texto? (operador && de Postgres) */
    public static function seCruzan(mixed $a, array $b): bool
    {
        return is_array($a) && array_intersect(array_map('strval', $a), $b) !== [];
    }
}
