<?php
declare(strict_types=1);

namespace Dga\Guards;

/** Registro de guards por tabla (varios por tabla, se ejecutan en orden de registro). */
final class Guards
{
    /** @var array<string,list<TableGuard>> */
    private static array $mapa = [];

    public static function registrar(string $tabla, TableGuard $guard): void
    {
        self::$mapa[$tabla][] = $guard;
    }

    /** @return list<TableGuard> */
    public static function de(string $tabla): array
    {
        return self::$mapa[$tabla] ?? [];
    }

    /** Solo para pruebas. */
    public static function vaciar(): void
    {
        self::$mapa = [];
    }
}
