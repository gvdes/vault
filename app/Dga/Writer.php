<?php
declare(strict_types=1);

namespace Dga;

use Dga\Audit\Audit;
use Dga\Errors\ApiError;
use Dga\Guards\Guards;
use Dga\Schema\Col;
use Dga\Schema\Schema;
use Dga\Schema\Tabla;
use Dga\Schema\Tipos;
use Dga\Support\Defaults;

/**
 * CAMINO ÚNICO DE ESCRITURA. Equivale a «INSERT/UPDATE con todos los triggers de Postgres activos»:
 *   normaliza y valida tipos -> valores por omisión de PHP -> guards (before*) -> chequeo de permisos opcional ->
 *   SQL parametrizado -> guards (afterWrite) -> bitácora.
 * La API REST lo usa DESPUÉS de comprobar permisos (RLS); las RPC de las fases B lo usan directamente (las funciones SECURITY
 * DEFINER de Postgres saltaban RLS pero NO los triggers: aquí igual, se saltan permisos pero no guards).
 * Nunca hay DELETE: no existe un método para borrar.
 *
 * Las filas que entran y salen están en representación de API (ver Dga\Schema\Tipos y Dga\Guards\TableGuard).
 */
final class Writer
{
    /**
     * @param array<string,mixed> $fila valores del cliente (representación de API)
     * @param null|callable(array<string,mixed>):void $chequeo se invoca con la fila FINAL (tras los guards) antes del INSERT; debe lanzar ApiError si no se permite
     * @return array<string,mixed> la fila tal como quedó guardada
     */
    public static function insertar(Ctx $ctx, string $tabla, array $fila, ?callable $chequeo = null): array
    {
        $t = self::tabla($ctx, $tabla);
        $nueva = self::normalizar($t, $fila, true);
        foreach (Defaults::de($tabla) as $col => $fn) {
            if (!array_key_exists($col, $nueva) && $t->col($col) !== null) {
                $nueva[$col] = self::normalizarValor($t, $t->columnas[$col], $fn());
            }
        }
        foreach (Guards::de($tabla) as $g) {
            $nueva = self::normalizar($t, $g->beforeInsert($ctx, $nueva), true);
        }
        if ($chequeo !== null) {
            $chequeo($nueva);
        }
        if ($nueva === []) {
            $sql = 'INSERT INTO ' . Db::id($tabla) . ' () VALUES ()';
            $params = [];
        } else {
            $cols = array_keys($nueva);
            $sql = 'INSERT INTO ' . Db::id($tabla) . ' (' . implode(', ', array_map([Db::class, 'id'], $cols)) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')';
            $params = array_map(static fn ($c) => Tipos::aDb($t, $t->columnas[$c], $nueva[$c]), $cols);
        }
        try {
            $ctx->db->ejecutar($sql, $params);
        } catch (\PDOException $e) {
            throw Db::traducir($e);
        }
        $pk = [];
        foreach ($t->pk as $c) {
            if (array_key_exists($c, $nueva) && $nueva[$c] !== null) {
                $pk[$c] = $nueva[$c];
            } elseif ($t->columnas[$c]->auto) {
                $pk[$c] = (int) $ctx->db->idInsertado();
            } else {
                throw new \LogicException("No se pudo determinar la clave primaria de «{$tabla}».");
            }
        }
        $guardada = self::leer($ctx, $t, $pk);
        foreach (Guards::de($tabla) as $g) {
            $g->afterWrite($ctx, 'insert', null, $guardada);
        }
        Audit::bitacoraEscritura($ctx, $t, 'insert', null, $guardada);
        return $guardada;
    }

    /**
     * @param array<string,mixed> $viejo fila actual completa (representación de API, JSON como arreglos)
     * @param array<string,mixed> $parche columnas a cambiar
     * @param null|callable(array<string,mixed>,array<string,mixed>,list<string>):void $chequeo (viejo, nuevo final, columnas cambiadas)
     * @return array<string,mixed> la fila como quedó
     */
    public static function actualizar(Ctx $ctx, string $tabla, array $viejo, array $parche, ?callable $chequeo = null): array
    {
        $t = self::tabla($ctx, $tabla);
        $p = self::normalizar($t, $parche, false);
        foreach ($t->pk as $c) {
            if (array_key_exists($c, $p) && $p[$c] != $viejo[$c]) {
                throw ApiError::pedidoInvalido("No se permite modificar la clave primaria («{$c}») de «{$tabla}».", '42P10');
            }
            unset($p[$c]);
        }
        $nuevo = array_merge($viejo, $p);
        foreach (Guards::de($tabla) as $g) {
            $nuevo = self::normalizar($t, $g->beforeUpdate($ctx, $viejo, $nuevo), false) + $viejo;
        }
        $cambiadas = [];
        foreach ($nuevo as $c => $v) {
            if (!array_key_exists($c, $viejo) || !self::iguales($viejo[$c], $v)) {
                $cambiadas[] = $c;
            }
        }
        if ($chequeo !== null) {
            $chequeo($viejo, $nuevo, $cambiadas);
        }
        $pk = [];
        foreach ($t->pk as $c) {
            $pk[$c] = $viejo[$c];
        }
        if ($cambiadas === []) {
            return $viejo;
        }
        $sets = implode(', ', array_map(static fn ($c) => Db::id($c) . ' = ?', $cambiadas));
        $params = array_map(static fn ($c) => Tipos::aDb($t, $t->columnas[$c], $nuevo[$c]), $cambiadas);
        foreach ($pk as $v) {
            $params[] = $v;
        }
        $donde = implode(' AND ', array_map(static fn ($c) => Db::id($c) . ' = ?', $t->pk));
        try {
            $ctx->db->ejecutar('UPDATE ' . Db::id($tabla) . " SET $sets WHERE $donde", $params);
        } catch (\PDOException $e) {
            throw Db::traducir($e);
        }
        $guardada = self::leer($ctx, $t, $pk);
        foreach (Guards::de($tabla) as $g) {
            $g->afterWrite($ctx, 'update', $viejo, $guardada);
        }
        Audit::bitacoraEscritura($ctx, $t, 'update', $viejo, $guardada);
        return $guardada;
    }

    /** Lee una fila por clave primaria (todas las columnas no generadas, representación de API con JSON asociativo). @param array<string,mixed> $pk */
    public static function leer(Ctx $ctx, Tabla|string $tabla, array $pk, bool $paraActualizar = false): ?array
    {
        $t = $tabla instanceof Tabla ? $tabla : self::tabla($ctx, $tabla);
        $cols = self::columnasLeibles($t);
        $donde = implode(' AND ', array_map(static fn ($c) => Db::id($c) . ' = ?', array_keys($pk)));
        $fila = $ctx->db->uno(
            'SELECT ' . implode(', ', array_map([Db::class, 'id'], $cols)) . ' FROM ' . Db::id($t->nombre) . " WHERE $donde" . ($paraActualizar ? ' FOR UPDATE' : ''),
            array_values($pk)
        );
        return $fila === null ? null : self::deFila($t, $fila, true);
    }

    /** @return list<string> */
    public static function columnasLeibles(Tabla $t): array
    {
        $r = [];
        foreach ($t->columnas as $n => $c) {
            if (!$c->generada) {
                $r[] = $n;
            }
        }
        return $r;
    }

    /** Fila de PDO -> representación de API. @param array<string,mixed> $fila @return array<string,mixed> */
    public static function deFila(Tabla $t, array $fila, bool $asoc = false): array
    {
        $r = [];
        foreach ($fila as $c => $v) {
            $r[$c] = Tipos::deDb($t->columnas[$c], $v, $asoc);
        }
        return $r;
    }

    /**
     * Valida nombres de columna y normaliza valores (cliente -> representación canónica).
     * @param array<string,mixed> $fila
     * @return array<string,mixed>
     */
    private static function normalizar(Tabla $t, array $fila, bool $insertar): array
    {
        $r = [];
        foreach ($fila as $c => $v) {
            $col = $t->col((string) $c);
            if ($col === null) {
                throw ApiError::pedidoInvalido("No se encontró la columna «{$c}» en «{$t->nombre}».", 'PGRST204');
            }
            if ($col->generada) {
                throw ApiError::pedidoInvalido("La columna «{$c}» es calculada y no se puede escribir.", '428C9');
            }
            $r[$col->nombre] = self::normalizarValor($t, $col, $v);
        }
        return $r;
    }

    private static function normalizarValor(Tabla $t, Col $col, mixed $v): mixed
    {
        if ($v instanceof \stdClass) {
            $v = json_decode(json_encode($v), true);   // objetos del cuerpo -> arreglos
        }
        return Tipos::deDb($col, Tipos::aDb($t, $col, $v), true);
    }

    private static function iguales(mixed $a, mixed $b): bool
    {
        if (is_float($a) || is_float($b)) {
            return is_numeric($a) && is_numeric($b) && abs((float) $a - (float) $b) < 1.0e-9;
        }
        return $a === $b || (is_array($a) && is_array($b) && $a == $b);
    }

    private static function tabla(Ctx $ctx, string $nombre): Tabla
    {
        $t = Schema::cargar($ctx->db, $ctx->cfg)->tabla($nombre);
        if ($t === null) {
            throw new \InvalidArgumentException("La tabla «{$nombre}» no existe.");
        }
        return $t;
    }
}
