<?php
declare(strict_types=1);

namespace Dga\Support;

use Dga\Clock;

/** Generadores de identificadores. */
final class Ids
{
    /** UUID v4 en minúsculas (CHAR(36)). */
    public static function uuid(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        $h = bin2hex($b);
        return sprintf('%s-%s-%s-%s-%s', substr($h, 0, 8), substr($h, 8, 4), substr($h, 12, 4), substr($h, 16, 4), substr($h, 20, 12));
    }

    /** Equivalente de cmp_nuevo_id() de Postgres: «<milisegundos epoch>-<aleatorio de hasta 6 dígitos>». Usa el reloj inyectable. */
    public static function nuevo(): string
    {
        $ms = (int) floor((float) Clock::ahora()->format('U.u') * 1000);
        return $ms . '-' . random_int(0, 999999);
    }

    /** Token aleatorio de 64 caracteres hexadecimales (equivale a dos UUID sin guiones). */
    public static function token64(): string
    {
        return bin2hex(random_bytes(32));
    }
}
