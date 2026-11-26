<?php
declare(strict_types=1);

namespace Dga\Rpc;

use Dga\Errors\ApiError;

/**
 * Parámetros de una RPC con validación tipada. Los nombres son los de las funciones de Postgres (`p_folio`, `payload`...).
 * Un parámetro ausente equivale a NULL / a su `default` de plpgsql (use $defecto).
 */
final class Params
{
    /** @param array<string,mixed> $datos cuerpo JSON decodificado (objetos anidados como stdClass) */
    public function __construct(private readonly array $datos)
    {
    }

    public function tiene(string $n): bool
    {
        return array_key_exists($n, $this->datos);
    }

    /** @return array<string,mixed> */
    public function todos(): array
    {
        return $this->datos;
    }

    public function texto(string $n, bool $requerido = false, ?string $defecto = null, int $max = 100000): ?string
    {
        $v = $this->datos[$n] ?? null;
        if ($v === null) {
            if ($requerido) {
                throw ApiError::pedidoInvalido("Falta el parámetro «{$n}».", 'PGRST202');
            }
            return $defecto;
        }
        if (is_int($v) || is_float($v)) {
            $v = (string) $v;
        }
        if (!is_string($v) || mb_strlen($v) > $max) {
            throw ApiError::pedidoInvalido("Parámetro «{$n}» inválido.", '22P02');
        }
        return $v;
    }

    public function numero(string $n, bool $requerido = false, ?float $defecto = null): ?float
    {
        $v = $this->datos[$n] ?? null;
        if ($v === null) {
            if ($requerido) {
                throw ApiError::pedidoInvalido("Falta el parámetro «{$n}».", 'PGRST202');
            }
            return $defecto;
        }
        if (is_string($v) && is_numeric($v)) {
            $v = (float) $v;
        }
        if (!is_int($v) && !is_float($v)) {
            throw ApiError::pedidoInvalido("Parámetro «{$n}» inválido: se esperaba un número.", '22P02');
        }
        return (float) $v;
    }

    public function entero(string $n, bool $requerido = false, ?int $defecto = null): ?int
    {
        $x = $this->numero($n, $requerido, $defecto === null ? null : (float) $defecto);
        if ($x === null) {
            return null;
        }
        if (floor($x) !== $x) {
            throw ApiError::pedidoInvalido("Parámetro «{$n}» inválido: se esperaba un entero.", '22P02');
        }
        return (int) $x;
    }

    public function booleano(string $n, ?bool $defecto = null): ?bool
    {
        $v = $this->datos[$n] ?? null;
        if ($v === null) {
            return $defecto;
        }
        if (is_bool($v)) {
            return $v;
        }
        throw ApiError::pedidoInvalido("Parámetro «{$n}» inválido: se esperaba verdadero/falso.", '22P02');
    }

    /** Fecha 'AAAA-MM-DD'. */
    public function fecha(string $n, bool $requerido = false): ?string
    {
        $v = $this->texto($n, $requerido);
        if ($v === null) {
            return null;
        }
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            throw ApiError::pedidoInvalido("Parámetro «{$n}» inválido: se esperaba AAAA-MM-DD.", '22007');
        }
        return $v;
    }

    /** Parámetro JSON (jsonb): objeto/arreglo como estructura asociativa. @return array<mixed>|null */
    public function json(string $n, bool $requerido = false): ?array
    {
        $v = $this->datos[$n] ?? null;
        if ($v === null) {
            if ($requerido) {
                throw ApiError::pedidoInvalido("Falta el parámetro «{$n}».", 'PGRST202');
            }
            return null;
        }
        $a = json_decode((string) json_encode($v), true);
        if (!is_array($a)) {
            throw ApiError::pedidoInvalido("Parámetro «{$n}» inválido: se esperaba un objeto JSON.", '22P02');
        }
        return $a;
    }
}
