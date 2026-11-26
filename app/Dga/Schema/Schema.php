<?php
declare(strict_types=1);

namespace Dga\Schema;

use Dga\Config;
use Dga\Db;

/**
 * Introspección del esquema (information_schema) con caché en archivo. Es la LISTA BLANCA de identificadores: una tabla o
 * columna que no esté aquí jamás llega a una sentencia SQL. migrate.php borra la caché al terminar.
 */
final class Schema
{
    private static ?self $memo = null;

    /** @param array<string,Tabla> $tablas */
    private function __construct(private array $tablas)
    {
    }

    public static function cargar(Db $db, Config $cfg): self
    {
        return self::$memo ??= self::cargarSinMemo($db, $cfg);
    }

    /** Olvida la instancia en memoria (pruebas y tras migrar dentro del mismo proceso). */
    public static function olvidar(): void
    {
        self::$memo = null;
    }

    private static function cargarSinMemo(Db $db, Config $cfg): self
    {
        $dir = (string) $cfg->get('storage.cache', '');
        $archivo = $dir !== '' ? rtrim($dir, '/\\') . '/schema-' . preg_replace('/\W/', '_', (string) $cfg->get('db.name', 'db')) . '.json' : null;
        $ttl = (int) $cfg->get('schema.cache_ttl', 600);
        if ($archivo !== null && $ttl > 0 && is_file($archivo) && (time() - (int) filemtime($archivo)) < $ttl) {
            $datos = json_decode((string) file_get_contents($archivo), true);
            if (is_array($datos) && ($datos['v'] ?? null) === 1) {
                return self::desdeArreglo($datos['tablas']);
            }
        }
        $schema = self::introspeccionar($db);
        if ($archivo !== null && $ttl > 0) {
            if (!is_dir($dir)) {
                @mkdir($dir, 0750, true);
            }
            @file_put_contents($archivo, json_encode(['v' => 1, 'tablas' => $schema->aArreglo()]), LOCK_EX);
        }
        return $schema;
    }

    /** Borra la caché (la usa migrate.php). */
    public static function invalidar(Config $cfg): void
    {
        $dir = (string) $cfg->get('storage.cache', '');
        if ($dir !== '') {
            foreach (glob(rtrim($dir, '/\\') . '/schema-*.json') ?: [] as $f) {
                @unlink($f);
            }
        }
    }

    public static function introspeccionar(Db $db): self
    {
        $cols = $db->todos(
            'SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS dt, COLUMN_TYPE AS ct, IS_NULLABLE AS nn, COLUMN_DEFAULT AS df, '
            . 'EXTRA AS ex, CHARACTER_MAXIMUM_LENGTH AS ln FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() '
            . 'ORDER BY TABLE_NAME, ORDINAL_POSITION'
        );
        $pks = [];
        foreach ($db->todos("SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'PRIMARY' ORDER BY TABLE_NAME, SEQ_IN_INDEX") as $r) {
            $pks[$r['t']][] = $r['c'];
        }
        // MariaDB: las columnas JSON son LONGTEXT con CHECK (json_valid(col)). En MySQL esta consulta falla (sin TABLE_NAME) y se ignora.
        $jsonMaria = [];
        try {
            foreach ($db->todos('SELECT TABLE_NAME AS t, CHECK_CLAUSE AS cl FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()') as $r) {
                if (preg_match('/json_valid\(`?([A-Za-z0-9_]+)`?\)/i', (string) $r['cl'], $m)) {
                    $jsonMaria[$r['t'] . '.' . $m[1]] = true;
                }
            }
        } catch (\Throwable) {
        }

        $tablas = [];
        foreach ($cols as $r) {
            $dt = strtolower((string) $r['dt']);
            $ct = strtolower((string) $r['ct']);
            $tipo = match (true) {
                $dt === 'json' => 'json',
                isset($jsonMaria[$r['t'] . '.' . $r['c']]) => 'json',
                $dt === 'tinyint' && $ct === 'tinyint(1)' => 'bool',
                in_array($dt, ['tinyint', 'smallint', 'mediumint', 'int', 'integer', 'bigint'], true) => 'int',
                in_array($dt, ['decimal', 'numeric'], true) => 'decimal',
                in_array($dt, ['float', 'double'], true) => 'float',
                in_array($dt, ['datetime', 'timestamp'], true) => 'datetime',
                $dt === 'date' => 'date',
                $dt === 'time' => 'time',
                default => 'string',
            };
            $extra = strtolower((string) $r['ex']);
            $def = $r['df'] !== null ? strtolower((string) $r['df']) : '';
            $jsonObjeto = $tipo === 'json' && (str_contains($def, '{}') || str_contains($def, 'json_object'));
            $tablas[$r['t']][$r['c']] = new Col(
                (string) $r['c'],
                $tipo,
                $r['nn'] === 'YES',
                $r['df'] !== null || str_contains($extra, 'auto_increment') || str_contains($extra, 'generated'),
                str_contains($extra, 'auto_increment'),
                str_contains($extra, 'virtual generated') || str_contains($extra, 'stored generated'),
                $r['ln'] !== null ? (int) $r['ln'] : null,
                $jsonObjeto,
                $ct,
            );
        }
        $res = [];
        foreach ($tablas as $t => $cs) {
            $res[$t] = new Tabla($t, $cs, $pks[$t] ?? []);
        }
        return new self($res);
    }

    public function tabla(string $nombre): ?Tabla
    {
        return $this->tablas[$nombre] ?? null;
    }

    /** @return list<string> */
    public function nombres(): array
    {
        return array_keys($this->tablas);
    }

    /** @return array<string,array<string,mixed>> */
    private function aArreglo(): array
    {
        $r = [];
        foreach ($this->tablas as $n => $t) {
            $r[$n] = ['pk' => $t->pk, 'cols' => array_map(static fn (Col $c) => $c->aArreglo(), $t->columnas)];
        }
        return $r;
    }

    /** @param array<string,array<string,mixed>> $a */
    private static function desdeArreglo(array $a): self
    {
        $r = [];
        foreach ($a as $n => $t) {
            $cols = [];
            foreach ($t['cols'] as $cn => $c) {
                $cols[$cn] = Col::desdeArreglo($c);
            }
            $r[$n] = new Tabla($n, $cols, $t['pk']);
        }
        return new self($r);
    }
}
