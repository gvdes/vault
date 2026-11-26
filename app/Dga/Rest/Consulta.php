<?php
declare(strict_types=1);

namespace Dga\Rest;

use Dga\Db;
use Dga\Errors\ApiError;
use Dga\Http\Entrada;
use Dga\Schema\Tabla;
use Dga\Schema\Tipos;

/**
 * Parser del subconjunto de PostgREST: select, filtros (eq neq gt gte lt lte like ilike in is cs cd, `not.`, or/and anidados),
 * order, limit, offset, on_conflict. TODO identificador sale de la lista blanca de la tabla (Tabla::col) y todo valor va
 * como parámetro: no existe ninguna concatenación de texto del cliente en el SQL.
 */
final class Consulta
{
    private const RESERVADAS = ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and', 'not.or', 'not.and', '__single', '__maybe'];
    private const OPS = ['eq' => '=', 'neq' => '<>', 'gt' => '>', 'gte' => '>=', 'lt' => '<', 'lte' => '<=', 'like' => 'LIKE', 'ilike' => 'LIKE'];

    /** @var list<string> */
    public array $columnas = [];
    /** @var list<array{0:string,1:list<mixed>}> cláusulas AND (SQL, parámetros) */
    public array $donde = [];
    /** @var list<array{0:string,1:string,2:?string}> columna, ASC|DESC, FIRST|LAST|null */
    public array $orden = [];
    public ?int $limite = null;
    public int $desplazamiento = 0;
    /** @var list<string> */
    public array $enConflicto = [];
    public bool $unico = false;
    public bool $quizaUno = false;

    /** @param array<string,mixed> $opts ['max_filas'=>int] */
    public static function desde(Entrada $req, Tabla $t, int $maxFilas): self
    {
        $c = new self();
        $c->columnas = $t->visibles();
        foreach ($req->query as [$k, $v]) {
            switch ($k) {
                case 'select':
                    $c->columnas = self::parseSelect($t, $v);
                    break;
                case 'order':
                    $c->orden = self::parseOrder($t, $v);
                    break;
                case 'limit':
                    $c->limite = self::entero($v, 'limit');
                    break;
                case 'offset':
                    $c->desplazamiento = self::entero($v, 'offset');
                    break;
                case 'on_conflict':
                    $c->enConflicto = self::parseConflicto($t, $v);
                    break;
                case 'columns':
                    break;   // se ignora (PostgREST lo usa para acotar columnas del cuerpo)
                case 'or':
                case 'and':
                case 'not.or':
                case 'not.and':
                    $neg = str_starts_with($k, 'not.');
                    $logico = str_ends_with($k, 'or') ? 'OR' : 'AND';
                    [$sql, $ps] = self::parseGrupo($t, $logico, $v);
                    $c->donde[] = [$neg ? "NOT $sql" : $sql, $ps];
                    break;
                case '__single':
                    $c->unico = $v !== '0' && $v !== 'false';
                    break;
                case '__maybe':
                    $c->quizaUno = $v !== '0' && $v !== 'false';
                    break;
                default:
                    $c->donde[] = self::parseFiltroColumna($t, $k, $v);
            }
        }
        if ($c->limite === null) {
            $c->limite = $maxFilas;
        }
        $c->limite = min($c->limite, $maxFilas);
        return $c;
    }

    /** ¿Hay al menos un filtro por columna/grupo? (PATCH lo exige). */
    public function tieneFiltros(): bool
    {
        return $this->donde !== [];
    }

    /** @return array{0:string,1:list<mixed>} */
    public function sqlDonde(?array $extra = null): array
    {
        $partes = [];
        $params = [];
        foreach ($this->donde as [$sql, $ps]) {
            $partes[] = "($sql)";
            array_push($params, ...$ps);
        }
        if ($extra !== null) {
            $partes[] = "({$extra[0]})";
            array_push($params, ...$extra[1]);
        }
        return [$partes ? implode(' AND ', $partes) : '1=1', $params];
    }

    /** ORDER BY con la semántica de nulos de Postgres (ASC: nulos al final; DESC: nulos primero) y la PK como desempate. */
    public function sqlOrden(Tabla $t): string
    {
        $partes = [];
        $usadas = [];
        foreach ($this->orden as [$col, $dir, $nulos]) {
            $id = Db::id($col);
            $usadas[$col] = true;
            $nulosPrimero = $nulos === 'FIRST' || ($nulos === null && $dir === 'DESC');
            $partes[] = "($id IS NULL) " . ($nulosPrimero ? 'DESC' : 'ASC') . ", $id $dir";
        }
        foreach ($t->pk as $pk) {
            if (!isset($usadas[$pk])) {
                $partes[] = Db::id($pk) . ' ASC';
            }
        }
        return $partes ? ' ORDER BY ' . implode(', ', $partes) : '';
    }

    // ------------------------------------------------------------------ parsers

    /** @return list<string> */
    private static function parseSelect(Tabla $t, string $v): array
    {
        $v = trim($v);
        if ($v === '' || $v === '*') {
            return $t->visibles();
        }
        $cols = [];
        foreach (explode(',', $v) as $parte) {
            $parte = trim($parte);
            if ($parte === '*') {
                $cols = array_merge($cols, $t->visibles());
                continue;
            }
            if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $parte)) {
                throw ApiError::pedidoInvalido("select no soportado: «{$parte}» (solo nombres de columna o *; sin recursos embebidos ni alias).", 'PGRST100');
            }
            $col = $t->col($parte);
            if ($col === null || $t->esOculta($parte) || $col->generada) {
                throw ApiError::pedidoInvalido("No existe la columna «{$parte}» en «{$t->nombre}».", '42703');
            }
            $cols[] = $parte;
        }
        return array_values(array_unique($cols));
    }

    /** @return list<array{0:string,1:string,2:?string}> */
    private static function parseOrder(Tabla $t, string $v): array
    {
        $r = [];
        foreach (explode(',', $v) as $parte) {
            $p = explode('.', trim($parte));
            $col = $p[0];
            if (!self::colValida($t, $col)) {
                throw ApiError::pedidoInvalido("No se puede ordenar por «{$col}»: columna inexistente.", '42703');
            }
            $dir = 'ASC';
            $nulos = null;
            foreach (array_slice($p, 1) as $m) {
                $m = strtolower($m);
                if ($m === 'asc' || $m === 'desc') {
                    $dir = strtoupper($m);
                } elseif ($m === 'nullsfirst') {
                    $nulos = 'FIRST';
                } elseif ($m === 'nullslast') {
                    $nulos = 'LAST';
                } else {
                    throw ApiError::pedidoInvalido("order inválido: «{$parte}».", 'PGRST100');
                }
            }
            $r[] = [$col, $dir, $nulos];
        }
        return $r;
    }

    /** @return list<string> */
    private static function parseConflicto(Tabla $t, string $v): array
    {
        $cols = [];
        foreach (explode(',', $v) as $c) {
            $c = trim($c);
            if (!self::colValida($t, $c)) {
                throw ApiError::pedidoInvalido("on_conflict: columna inexistente «{$c}».", '42703');
            }
            $cols[] = $c;
        }
        return $cols;
    }

    private static function entero(string $v, string $nombre): int
    {
        if (!preg_match('/^\d{1,9}$/', $v)) {
            throw ApiError::pedidoInvalido("«{$nombre}» debe ser un entero no negativo.", 'PGRST103');
        }
        return (int) $v;
    }

    private static function colValida(Tabla $t, string $c): bool
    {
        $col = $t->col($c);
        return $col !== null && !$t->esOculta($c) && !$col->generada;
    }

    /** @return array{0:string,1:list<mixed>} */
    private static function parseFiltroColumna(Tabla $t, string $columna, string $valor): array
    {
        if (!self::colValida($t, $columna)) {
            throw ApiError::pedidoInvalido("No existe la columna «{$columna}» en «{$t->nombre}».", '42703');
        }
        return self::parseOperacion($t, $columna, $valor);
    }

    /** `[not.]op.operando` sobre una columna. @return array{0:string,1:list<mixed>} */
    private static function parseOperacion(Tabla $t, string $columna, string $valor): array
    {
        $neg = false;
        if (str_starts_with($valor, 'not.')) {
            $neg = true;
            $valor = substr($valor, 4);
        }
        $punto = strpos($valor, '.');
        if ($punto === false) {
            throw ApiError::pedidoInvalido("Filtro inválido para «{$columna}»: use operador.valor (por ejemplo eq.5).", 'PGRST100');
        }
        $op = strtolower(substr($valor, 0, $punto));
        $operando = substr($valor, $punto + 1);
        $col = $t->columnas[$columna];
        $id = Db::id($columna);

        if ($op === 'is') {
            $x = strtolower($operando);
            $sql = match ($x) {
                'null' => "$id IS NULL",
                'not_null' => "$id IS NOT NULL",
                'true' => "$id = 1",
                'false' => "$id = 0",
                'unknown' => "$id IS NULL",
                default => throw ApiError::pedidoInvalido("Valor inválido para is: «{$operando}».", 'PGRST100'),
            };
            if (($x === 'true' || $x === 'false') && $col->tipo !== 'bool') {
                throw ApiError::pedidoInvalido("is.$x solo aplica a columnas booleanas.", 'PGRST100');
            }
            return [$neg ? "NOT ($sql)" : $sql, []];
        }
        if ($op === 'in') {
            $items = self::parseLista($operando);
            if ($items === [] || count($items) > 2000) {
                throw ApiError::pedidoInvalido('La lista de in.(...) debe tener entre 1 y 2000 valores.', 'PGRST100');
            }
            $ps = array_map(fn ($x) => Tipos::aDb($t, $col, $x), $items);
            $sql = "$id IN (" . implode(',', array_fill(0, count($ps), '?')) . ')';
            return [$neg ? "NOT ($sql)" : $sql, $ps];
        }
        if ($op === 'cs' || $op === 'cd') {
            if ($col->tipo !== 'json') {
                throw ApiError::pedidoInvalido("El operador $op solo aplica a columnas JSON/arreglo.", 'PGRST100');
            }
            $json = self::jsonDeOperando($operando);
            $sql = $op === 'cs' ? "JSON_CONTAINS($id, ?)" : "JSON_CONTAINS(?, $id)";
            return [$neg ? "NOT ($sql)" : $sql, [$json]];
        }
        if (!isset(self::OPS[$op])) {
            throw ApiError::pedidoInvalido("Operador no soportado: «{$op}».", 'PGRST100');
        }
        if ($col->tipo === 'json') {
            throw ApiError::pedidoInvalido("Use cs/cd/is para filtrar la columna JSON «{$columna}».", 'PGRST100');
        }
        if ($op === 'like' || $op === 'ilike') {
            if ($col->tipo !== 'string') {
                throw ApiError::pedidoInvalido("$op solo aplica a columnas de texto.", 'PGRST100');
            }
            $sql = "$id LIKE ?";
            return [$neg ? "NOT ($sql)" : $sql, [str_replace('*', '%', $operando)]];
        }
        $param = Tipos::aDb($t, $col, $operando);
        $sql = "$id " . self::OPS[$op] . ' ?';
        return [$neg ? "NOT ($sql)" : $sql, [$param]];
    }

    /** `(a,b,"c d")` -> lista de cadenas. @return list<string> */
    private static function parseLista(string $s): array
    {
        $s = trim($s);
        if (!str_starts_with($s, '(') || !str_ends_with($s, ')')) {
            throw ApiError::pedidoInvalido('in debe escribirse in.(valor1,valor2).', 'PGRST100');
        }
        $s = substr($s, 1, -1);
        $r = [];
        $n = strlen($s);
        $i = 0;
        while ($i < $n) {
            if ($s[$i] === '"') {
                $i++;
                $buf = '';
                while ($i < $n && $s[$i] !== '"') {
                    if ($s[$i] === '\\' && $i + 1 < $n) {
                        $i++;
                    }
                    $buf .= $s[$i++];
                }
                $i++;   // comilla de cierre
                $r[] = $buf;
                if ($i < $n && $s[$i] === ',') {
                    $i++;
                }
            } else {
                $j = strpos($s, ',', $i);
                $j = $j === false ? $n : $j;
                $r[] = substr($s, $i, $j - $i);
                $i = $j + 1;
            }
        }
        return $r;
    }

    /** Operando de cs/cd: `{a,b}` (literal de arreglo de Postgres) o JSON. -> texto JSON */
    private static function jsonDeOperando(string $o): string
    {
        $o = trim($o);
        if (str_starts_with($o, '{') && str_ends_with($o, '}') && !str_contains($o, ':')) {
            $items = $o === '{}' ? [] : self::parseLista('(' . substr($o, 1, -1) . ')');
            return json_encode($items, JSON_UNESCAPED_UNICODE) ?: '[]';
        }
        json_decode($o);
        if (json_last_error() !== JSON_ERROR_NONE) {
            throw ApiError::pedidoInvalido('Operando JSON inválido en cs/cd.', 'PGRST100');
        }
        return $o;
    }

    /** `(a.eq.1,b.eq.2,and(c.gt.1,d.lt.9))` -> grupo SQL. @return array{0:string,1:list<mixed>} */
    private static function parseGrupo(Tabla $t, string $logico, string $v, int $nivel = 0): array
    {
        if ($nivel > 6) {
            throw ApiError::pedidoInvalido('Anidación excesiva en or/and.', 'PGRST100');
        }
        $v = trim($v);
        if (!str_starts_with($v, '(') || !str_ends_with($v, ')')) {
            throw ApiError::pedidoInvalido('or/and debe escribirse (condición,condición).', 'PGRST100');
        }
        $partes = [];
        $params = [];
        foreach (self::partirTopLevel(substr($v, 1, -1)) as $item) {
            if (preg_match('/^(not\.)?(and|or)(\(.*\))$/s', $item, $m)) {
                [$sql, $ps] = self::parseGrupo($t, strtoupper($m[2]), $m[3], $nivel + 1);
                $partes[] = $m[1] !== '' ? "NOT $sql" : $sql;
            } else {
                $p = strpos($item, '.');
                if ($p === false) {
                    throw ApiError::pedidoInvalido("Condición inválida en or/and: «{$item}».", 'PGRST100');
                }
                $col = substr($item, 0, $p);
                if (!self::colValida($t, $col)) {
                    throw ApiError::pedidoInvalido("No existe la columna «{$col}» en «{$t->nombre}».", '42703');
                }
                [$sql, $ps] = self::parseOperacion($t, $col, substr($item, $p + 1));
                $partes[] = $sql;
            }
            array_push($params, ...$ps);
        }
        if ($partes === []) {
            throw ApiError::pedidoInvalido('Grupo or/and vacío.', 'PGRST100');
        }
        return ['(' . implode(" $logico ", $partes) . ')', $params];
    }

    /** Parte por comas de primer nivel, respetando paréntesis y comillas. @return list<string> */
    private static function partirTopLevel(string $s): array
    {
        $r = [];
        $prof = 0;
        $q = false;
        $ini = 0;
        $n = strlen($s);
        for ($i = 0; $i < $n; $i++) {
            $ch = $s[$i];
            if ($ch === '"') {
                $q = !$q;
            } elseif (!$q) {
                if ($ch === '(') {
                    $prof++;
                } elseif ($ch === ')') {
                    $prof--;
                } elseif ($ch === ',' && $prof === 0) {
                    $r[] = trim(substr($s, $ini, $i - $ini));
                    $ini = $i + 1;
                }
            }
        }
        $r[] = trim(substr($s, $ini));
        return array_values(array_filter($r, static fn ($x) => $x !== ''));
    }
}
