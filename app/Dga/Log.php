<?php
declare(strict_types=1);

namespace Dga;

use Illuminate\Support\Facades\Log as LaravelLog;

/**
 * Registro de la aplicación: delega en el canal `dga` de Laravel (storage/logs/app-AAAA-MM-DD.log; ver config/logging.php).
 * Nunca lanza excepciones: si no se puede escribir, usa error_log.
 */
final class Log
{
    /** @param array<string,mixed> $contexto */
    public static function escribir(string $nivel, string $mensaje, array $contexto = []): void
    {
        try {
            LaravelLog::channel('dga')->log(
                $nivel === 'aviso' ? 'warning' : $nivel,
                str_replace(["\r", "\n"], ' ', $mensaje),
                self::saneado($contexto)
            );
        } catch (\Throwable) {
            error_log(trim(sprintf('%s [%s] %s', gmdate('Y-m-d\TH:i:s\Z'), strtoupper($nivel), str_replace(["\r", "\n"], ' ', $mensaje))));
        }
    }

    /** El contexto solo lleva escalares y arreglos simples (nunca objetos ni excepciones con trazas que pudieran traer argumentos). @param array<string,mixed> $c @return array<string,mixed> */
    private static function saneado(array $c): array
    {
        return array_map(static fn ($v) => is_scalar($v) || $v === null || is_array($v) ? $v : get_debug_type($v), $c);
    }

    /** @param array<string,mixed> $c */
    public static function error(string $m, array $c = []): void
    {
        self::escribir('error', $m, $c);
    }

    /** @param array<string,mixed> $c */
    public static function aviso(string $m, array $c = []): void
    {
        self::escribir('aviso', $m, $c);
    }

    /** @param array<string,mixed> $c */
    public static function info(string $m, array $c = []): void
    {
        self::escribir('info', $m, $c);
    }
}
