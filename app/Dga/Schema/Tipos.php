<?php
declare(strict_types=1);

namespace Dga\Schema;

use Dga\Errors\ApiError;

/**
 * Conversión de tipos entre MySQL y JSON, como lo hace PostgREST:
 * DECIMAL -> number, TINYINT(1) -> bool, JSON -> estructura, DATETIME -> ISO-8601 UTC con «Z», DATE -> 'YYYY-MM-DD'.
 * En sentido inverso valida y normaliza lo que manda el cliente (fechas con zona -> UTC, booleanos, números).
 */
final class Tipos
{
    /**
     * De valor de la base (PDO) a valor JSON-izable.
     * @param bool $asoc true: los JSON se devuelven como arreglos asociativos (guards); false: objetos stdClass (conserva «{}» al re-serializar)
     */
    public static function deDb(Col $c, mixed $v, bool $asoc = false): mixed
    {
        if ($v === null) {
            return null;
        }
        switch ($c->tipo) {
            case 'bool':
                return (int) $v === 1;
            case 'int':
                return (int) $v;
            case 'decimal':
            case 'float':
                return (float) $v;
            case 'json':
                $d = json_decode((string) $v, $asoc);
                return (json_last_error() === JSON_ERROR_NONE) ? $d : (string) $v;
            case 'datetime':
                $s = (string) $v;
                if (preg_match('/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?/', $s, $m)) {
                    return $m[1] . 'T' . $m[2] . '.' . str_pad(substr($m[3] ?? '0', 0, 3), 3, '0') . 'Z';
                }
                return $s;
            default:
                return (string) $v;
        }
    }

    /**
     * Valor del cliente -> parámetro SQL.
     * @throws ApiError 400 si el valor no es válido para el tipo de la columna
     */
    public static function aDb(Tabla $t, Col $c, mixed $v): mixed
    {
        if ($v === null) {
            // En Postgres el literal JSON `null` es un valor jsonb válido (distinto del NULL de SQL). Una columna JSON NOT NULL a la que el
            // cliente manda `null` (clave presente; la ausente ni llega aquí) guarda el literal 'null'. En columnas JSON que admiten NULL y
            // en las que no son JSON, `null` sigue siendo NULL de SQL (y una columna NOT NULL no-JSON sigue rechazándolo, 23502).
            return ($c->tipo === 'json' && !$c->nulo) ? 'null' : null;
        }
        $nombre = $c->nombre;
        $malo = static fn (string $esperado) => ApiError::pedidoInvalido(
            "Valor inválido para «{$nombre}»: se esperaba $esperado.",
            '22P02'
        );
        switch ($c->tipo) {
            case 'bool':
                if (is_bool($v)) {
                    return $v ? 1 : 0;
                }
                if ($v === 1 || $v === 0 || $v === '1' || $v === '0') {
                    return (int) $v;
                }
                if (is_string($v) && in_array(strtolower($v), ['true', 'false', 't', 'f'], true)) {
                    return in_array(strtolower($v), ['true', 't'], true) ? 1 : 0;
                }
                throw $malo('verdadero/falso');
            case 'int':
                if (is_int($v)) {
                    return $v;
                }
                if (is_float($v) && floor($v) === $v && abs($v) < 9.0e18) {
                    return (int) $v;
                }
                if (is_string($v) && preg_match('/^-?\d{1,18}$/', $v)) {
                    return (int) $v;
                }
                throw $malo('un entero');
            case 'decimal':
            case 'float':
                if (is_int($v) || (is_float($v) && is_finite($v))) {
                    return $v;
                }
                if (is_string($v) && preg_match('/^-?\d+(\.\d+)?$/', $v) && strlen($v) <= 40) {
                    return $v;
                }
                throw $malo('un número');
            case 'json':
                $j = json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
                if ($j === false) {
                    throw $malo('JSON válido');
                }
                if ($v === [] && $c->jsonObjeto) {
                    return '{}';
                }
                return $j;
            case 'datetime':
                return self::fechaHora($v, $nombre);
            case 'date':
                if (is_string($v) && preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/', $v, $m) && checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
                    return "$m[1]-$m[2]-$m[3]";
                }
                throw ApiError::pedidoInvalido("Valor inválido para «{$nombre}»: se esperaba una fecha AAAA-MM-DD.", '22007');
            case 'time':
                if (is_string($v) && preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $v)) {
                    return $v;
                }
                throw $malo('una hora HH:MM:SS');
            default:
                if (is_int($v) || is_float($v) || is_bool($v)) {
                    $v = is_bool($v) ? ($v ? 'true' : 'false') : (string) $v;
                }
                if (!is_string($v)) {
                    throw $malo('un texto');
                }
                if (str_contains($v, "\0")) {
                    throw ApiError::pedidoInvalido("El campo «{$nombre}» contiene caracteres no permitidos.", '22021');
                }
                if ($c->largo !== null && mb_strlen($v) > $c->largo) {
                    throw ApiError::pedidoInvalido("El texto de «{$nombre}» es demasiado largo (máximo {$c->largo} caracteres).", '22001');
                }
                return $v;
        }
    }

    /** ISO-8601 (con o sin zona) o 'AAAA-MM-DD HH:MM:SS[.fff]' (se asume UTC) -> 'Y-m-d H:i:s.v' en UTC. */
    public static function fechaHora(mixed $v, string $col = 'fecha'): string
    {
        if (is_string($v) && strlen($v) <= 40 && preg_match('/^(\d{4})-(\d{2})-(\d{2})([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/i', $v, $m) && checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            try {
                $dt = new \DateTimeImmutable($v, new \DateTimeZone('UTC'));
                return $dt->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
            } catch (\Throwable) {
            }
        }
        throw ApiError::pedidoInvalido("Valor inválido para «{$col}»: se esperaba fecha y hora ISO-8601.", '22007');
    }

    /** Representación «de guard» de un valor DECIMAL como cadena canónica (para comparaciones exactas). */
    public static function decimalCadena(float|int|string $v, int $escala = 4): string
    {
        return number_format((float) $v, $escala, '.', '');
    }
}
