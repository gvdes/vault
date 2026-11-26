<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

/**
 * Comparación «IS DISTINCT FROM» de Postgres para valores en representación de API: NULL = NULL, números por valor
 * (100 = 100.00), texto exacto (sensible a mayúsculas, como Postgres; MySQL es insensible, por eso se compara en PHP).
 */
final class Comparar
{
    public static function distinto(mixed $a, mixed $b): bool
    {
        if ($a === null || $b === null) {
            return $a !== $b;
        }
        if (is_bool($a) || is_bool($b)) {
            return (bool) $a !== (bool) $b;
        }
        if ((is_int($a) || is_float($a)) && (is_int($b) || is_float($b))) {
            return abs((float) $a - (float) $b) >= 1.0e-9;
        }
        if (is_array($a) || is_array($b)) {
            return $a != $b;
        }
        return (string) $a !== (string) $b;
    }

    /**
     * ¿Alguna de las columnas es distinta entre las dos filas?
     * @param list<string> $columnas
     * @param array<string,mixed> $viejo
     * @param array<string,mixed> $nuevo
     */
    public static function algunaDistinta(array $columnas, array $viejo, array $nuevo): bool
    {
        foreach ($columnas as $c) {
            if (self::distinto($viejo[$c] ?? null, $nuevo[$c] ?? null)) {
                return true;
            }
        }
        return false;
    }
}
