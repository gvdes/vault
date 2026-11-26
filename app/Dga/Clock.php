<?php
declare(strict_types=1);

namespace Dga;

/**
 * Reloj inyectable. TODO el código de negocio debe pedir la hora aquí (no a `new DateTime()` ni a NOW() de SQL) para que
 * las pruebas puedan fijarla. En HTTP, si la config tiene test.permitir_reloj = true (solo en pruebas), la cabecera
 * `X-DGA-Now: <ISO-8601>` fija la hora de esa petición.
 */
final class Clock
{
    private static ?\DateTimeImmutable $fija = null;

    public static function fijar(?\DateTimeImmutable $t): void
    {
        self::$fija = $t?->setTimezone(new \DateTimeZone('UTC'));
    }

    public static function ahora(): \DateTimeImmutable
    {
        if (self::$fija !== null) {
            return self::$fija;
        }
        return (new \DateTimeImmutable('@' . sprintf('%.6F', microtime(true))))->setTimezone(new \DateTimeZone('UTC'));
    }

    /** ISO-8601 UTC con milisegundos y Z (formato de salida de la API). */
    public static function iso(?\DateTimeImmutable $t = null): string
    {
        return ($t ?? self::ahora())->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Formato DATETIME(3) de MySQL (UTC). */
    public static function sql(?\DateTimeImmutable $t = null): string
    {
        return ($t ?? self::ahora())->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
    }
}
