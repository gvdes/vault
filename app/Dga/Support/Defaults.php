<?php
declare(strict_types=1);

namespace Dga\Support;

/**
 * Valores por omisión que Postgres calculaba con funciones (gen_random_uuid, etc.) y que MySQL/MariaDB no pueden expresar
 * de forma portable. Writer los aplica al insertar cuando la columna no viene. Las fases B pueden registrar más.
 */
final class Defaults
{
    /** @var array<string,array<string,callable():mixed>> */
    private static array $mapa = [];
    private static bool $inicial = false;

    public static function registrar(string $tabla, string $columna, callable $fn): void
    {
        self::iniciar();
        self::$mapa[$tabla][$columna] = $fn;
    }

    /** @return array<string,callable():mixed> */
    public static function de(string $tabla): array
    {
        self::iniciar();
        return self::$mapa[$tabla] ?? [];
    }

    private static function iniciar(): void
    {
        if (self::$inicial) {
            return;
        }
        self::$inicial = true;
        // inv_auditorias.token (liga pública de conteo): replace(uuid,'-','') || replace(uuid,'-','') = 64 hex
        self::$mapa['inv_auditorias']['token'] = static fn () => Ids::token64();
    }
}
