<?php
declare(strict_types=1);

namespace Dga;

use Dga\Errors\ApiError;
use Illuminate\Support\Facades\DB as ConexionLaravel;
use PDO;
use PDOException;
use PDOStatement;

/**
 * Acceso a MySQL/MariaDB con PDO. Todo SQL va parametrizado (prepares nativos, sin multiconsulta).
 * La conexión trabaja en UTC y con sql_mode estricto (un valor demasiado largo es un error, nunca se trunca en silencio).
 */
final class Db
{
    private static ?self $compartida = null;
    private int $nivel = 0;

    /** Reutiliza el PDO de la conexión `mysql` de Laravel (ya en UTC, utf8mb4, sql_mode estricto y prepares nativos: ver config/database.php). */
    public function __construct(private PDO $pdo)
    {
        // La semántica del motor no debe depender de la configuración: se fija aquí también.
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $pdo->setAttribute(PDO::ATTR_EMULATE_PREPARES, false);
        $pdo->setAttribute(PDO::ATTR_STRINGIFY_FETCHES, false);
    }

    /** Conexión del proceso (una sola por PDO, para que el contador de transacciones anidadas sea único). El parámetro se conserva por compatibilidad. */
    public static function conectar(?Config $cfg = null): self
    {
        $pdo = ConexionLaravel::connection()->getPdo();
        if (self::$compartida === null || self::$compartida->pdo !== $pdo) {
            self::$compartida = new self($pdo);
        }
        return self::$compartida;
    }

    public function pdo(): PDO
    {
        return $this->pdo;
    }

    /** @param list<mixed> $params */
    public function ejecutar(string $sql, array $params = []): PDOStatement
    {
        $st = $this->pdo->prepare($sql);
        $i = 1;
        foreach ($params as $p) {
            if ($p === null) {
                $st->bindValue($i, null, PDO::PARAM_NULL);
            } elseif (is_bool($p)) {
                $st->bindValue($i, $p ? 1 : 0, PDO::PARAM_INT);
            } elseif (is_int($p)) {
                $st->bindValue($i, $p, PDO::PARAM_INT);
            } elseif (is_float($p)) {
                $st->bindValue($i, rtrim(rtrim(sprintf('%.10F', $p), '0'), '.') ?: '0', PDO::PARAM_STR);
            } else {
                $st->bindValue($i, (string) $p, PDO::PARAM_STR);
            }
            $i++;
        }
try {
    $st->execute();
} catch (\PDOException $e) {
    Log::error('SQL FALLIDO EN DB', [
        'sql' => $sql,
        'codigo' => $e->errorInfo[1] ?? null,
        'mensaje' => $e->getMessage(),
    ]);

    throw $e;
}

return $st;
    }

    /**
     * @param list<mixed> $params
     * @return list<array<string,mixed>>
     */
    public function todos(string $sql, array $params = []): array
    {
        return $this->ejecutar($sql, $params)->fetchAll();
    }

    /**
     * @param list<mixed> $params
     * @return array<string,mixed>|null
     */
    public function uno(string $sql, array $params = []): ?array
    {
        $r = $this->ejecutar($sql, $params)->fetch();
        return $r === false ? null : $r;
    }

    /** @param list<mixed> $params */
    public function valor(string $sql, array $params = []): mixed
    {
        $r = $this->ejecutar($sql, $params)->fetch(PDO::FETCH_NUM);
        return $r === false ? null : $r[0];
    }

    /** @param list<mixed> $params filas afectadas */
    public function afectadas(string $sql, array $params = []): int
    {
        return $this->ejecutar($sql, $params)->rowCount();
    }

    public function idInsertado(): string
    {
        return $this->pdo->lastInsertId();
    }

    public function enTransaccion(): bool
    {
        return $this->nivel > 0;
    }

    /**
     * Ejecuta $fn dentro de una transacción (anidable con SAVEPOINT). Si $fn lanza, revierte y relanza.
     * @template T
     * @param callable():T $fn
     * @return T
     */
    public function tx(callable $fn): mixed
    {
        $nombre = 'dga_sp' . $this->nivel;
        if ($this->nivel === 0) {
            $this->pdo->beginTransaction();
        } else {
            $this->pdo->exec('SAVEPOINT ' . $nombre);
        }
        $this->nivel++;
        try {
            $r = $fn();
        } catch (\Throwable $e) {
            $this->nivel--;
            try {
                if ($this->nivel === 0) {
                    if ($this->pdo->inTransaction()) {
                        $this->pdo->rollBack();
                    }
                } else {
                    $this->pdo->exec('ROLLBACK TO SAVEPOINT ' . $nombre);
                }
            } catch (\Throwable) {
                // la conexión pudo haberse perdido; se relanza el error original
            }
            throw $e;
        }
        $this->nivel--;
        if ($this->nivel === 0) {
            $this->pdo->commit();
        } else {
            $this->pdo->exec('RELEASE SAVEPOINT ' . $nombre);
        }
        return $r;
    }

    /** Escapa un identificador (tabla/columna ya validado contra la lista blanca) con acentos graves. */
    public static function id(string $nombre): string
    {
        if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]{0,63}$/', $nombre)) {
            throw new \InvalidArgumentException('Identificador SQL inválido.');
        }
        return '`' . $nombre . '`';
    }

    private static function verDetalles(): bool
    {
        try {
            return !Config::actual()->esProduccion();
        } catch (\Throwable) {
            return false;
        }
    }

    /** Convierte un error de MySQL en un ApiError con mensaje en español y el código SQLSTATE equivalente de Postgres. */
    public static function traducir(PDOException $e): ApiError
    {
        $info = $e->errorInfo ?? [];
        $estado = (string) ($info[0] ?? $e->getCode());
        $codigo = (int) ($info[1] ?? 0);
        $msg = (string) ($info[2] ?? $e->getMessage());
        $det = self::verDetalles() ? $msg : null;   // en producción el texto crudo de MySQL (nombres internos) no sale al cliente

        // Errores definidos por nosotros con SIGNAL (triggers y reglas)
        if ($estado === '45001') {
            return new ApiError(403, $msg, '42501');
        }
        if ($estado === '45000' || $estado === '45002') {
            return new ApiError(400, $msg, 'P0001');
        }
        $clave = null;
        if (preg_match("/for key '([^']+)'/", $msg, $m)) {
            $clave = preg_replace('/^.*\./', '', $m[1]);
        } elseif (preg_match('/constraint [`\'"]?([A-Za-z0-9_]+)[`\'"]?/i', $msg, $m)) {
            $clave = $m[1];
        }
        switch ($codigo) {
            case 1062:
                return new ApiError(409, 'Ya existe un registro con ese valor (restricción única' . ($clave ? " «{$clave}»" : '') . ').', '23505', $det);
            case 1451:
                return new ApiError(409, 'No se puede modificar: el registro está relacionado con otros datos.', '23503', $det);
            case 1452:
                return new ApiError(409, 'Referencia inválida: el registro relacionado no existe' . ($clave ? " («{$clave}»)" : '') . '.', '23503', $det);
            case 1048:
            case 1364:
                $col = preg_match("/[`'\"]([A-Za-z0-9_]+)[`'\"]/", $msg, $m) ? $m[1] : null;
                return new ApiError(400, 'Falta un valor obligatorio' . ($col ? ": $col" : '') . '.', '23502', $det);
            case 3819:
            case 4025:
                return new ApiError(400, 'Un valor no cumple una regla de la base de datos' . ($clave ? " («{$clave}»)" : '') . '.', '23514', $det);
            case 1406:
                return new ApiError(400, 'Un texto es demasiado largo para su campo.', '22001', $det);
            case 1264:
                return new ApiError(400, 'Un número está fuera de rango.', '22003', $det);
            case 1265:
            case 1292:
            case 1366:
            case 1411:
                return new ApiError(400, 'Un valor tiene un formato inválido.', '22P02', $det);
            case 1213:
                return new ApiError(409, 'Conflicto de concurrencia: intente de nuevo.', '40001', $det);
            case 1205:
                return new ApiError(503, 'La base de datos está ocupada: intente de nuevo.', '55P03', $det);
        }
        // Log::error('Error de base de datos', ['estado' => $estado, 'codigo' => $codigo, 'mensaje' => $msg]);
        Log::error('Error de base de datos', [
    'estado' => $estado,
    'codigo' => $codigo,
    'mensaje' => $msg,
    'archivo' => $e->getFile(),
    'linea' => $e->getLine(),
    'traza' => $e->getTraceAsString(),
]);
        return new ApiError(500, 'Error interno del servidor.', 'XX000');
    }
}
