<?php
declare(strict_types=1);

namespace Dga\Support;

/**
 * Aritmética decimal sin bcmath (que puede no estar en el hosting): trabaja con enteros escalados (4 decimales por omisión).
 * Usar para sumas/comparaciones de dinero y cantidades en guards y RPC (los float de PHP acumulan error binario).
 */
final class Dec
{
    public static function esc(int|float|string|null $v, int $escala = 4): int
    {
        return (int) round(((float) ($v ?? 0)) * (10 ** $escala));
    }

    public static function aFloat(int $e, int $escala = 4): float
    {
        return $e / (10 ** $escala);
    }

    /** @param list<int|float|string|null> $vs */
    public static function suma(array $vs, int $escala = 4): float
    {
        $t = 0;
        foreach ($vs as $v) {
            $t += self::esc($v, $escala);
        }
        return self::aFloat($t, $escala);
    }

    public static function igual(int|float|string|null $a, int|float|string|null $b, int $escala = 4): bool
    {
        return self::esc($a, $escala) === self::esc($b, $escala);
    }

    /** -1, 0, 1 */
    public static function cmp(int|float|string|null $a, int|float|string|null $b, int $escala = 4): int
    {
        return self::esc($a, $escala) <=> self::esc($b, $escala);
    }

    public static function redondear(int|float|string|null $v, int $decimales = 2): float
    {
        return round((float) ($v ?? 0), $decimales, PHP_ROUND_HALF_UP);
    }
}
