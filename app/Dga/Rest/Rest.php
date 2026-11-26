<?php
declare(strict_types=1);

namespace Dga\Rest;

use Dga\Ctx;
use Dga\Db;
use Dga\Errors\ApiError;
use Dga\Http\Entrada;
use Dga\Http\Salida;
use Symfony\Component\HttpFoundation\Response;
use Dga\Policy\Policy;
use Dga\Schema\Schema;
use Dga\Schema\Tabla;
use Dga\Schema\Tipos;
use Dga\Writer;

/**
 * REST genérico (subconjunto de PostgREST) sobre las tablas declaradas en config/dga_politicas.php.
 * Orden de cada operación: tabla en lista blanca -> permisos por rol (401/403) -> parseo de filtros -> transacción ->
 * Writer (tipos, guards, SQL parametrizado, bitácora). Las escrituras corren en UNA transacción por petición.
 */
final class Rest
{
    public function __construct(
        private readonly Ctx $ctx,
        private readonly Schema $schema,
        private readonly Policy $policy,
        private readonly Entrada $req,
    ) {
    }

    private function tabla(string $nombre): Tabla
    {
        $t = $this->policy->expuesta($nombre) ? $this->schema->tabla($nombre) : null;
        if ($t === null) {
            throw ApiError::noEncontrado("No se encontró la tabla «{$nombre}».", 'PGRST205');
        }
        $t->ocultas = $this->policy->ocultas($nombre);
        return $t;
    }

    private function maxFilas(): int
    {
        return max(1, (int) $this->ctx->cfg->get('limites.max_filas', 1000));
    }

    // ------------------------------------------------------------------ GET

    public function get(string $nombre): Response
    {
        $t = $this->tabla($nombre);
        $this->policy->exigirRol($this->ctx, $nombre, 'select');
        $q = Consulta::desde($this->req, $t, $this->maxFilas());
        $filtro = $this->policy->filtroSelect($this->ctx, $nombre, $t);
        [$where, $params] = $q->sqlDonde($filtro);

        $cols = implode(', ', array_map([Db::class, 'id'], $q->columnas));
        $unico = $this->pideUnico($q);
        $limite = $unico ? 2 : $q->limite;
        $sql = "SELECT $cols FROM " . Db::id($nombre) . " WHERE $where" . $q->sqlOrden($t) . ' LIMIT ' . (int) $limite . ' OFFSET ' . (int) $q->desplazamiento;
        $filas = [];
        foreach ($this->ctx->db->todos($sql, $params) as $f) {
            $filas[] = $this->aApi($t, $f);
        }

        if ($unico) {
            if (count($filas) === 1) {
                return Salida::json(200, $filas[0]);
            }
            if ($filas === [] && $q->quizaUno) {
                return Salida::json(200, null);
            }
            throw new ApiError(406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116', 'The result contains ' . count($filas) . ' rows');
        }

        $total = '*';
        if (str_contains(strtolower((string) $this->req->cab('prefer')), 'count=exact')) {
            $total = (string) $this->ctx->db->valor("SELECT COUNT(*) FROM " . Db::id($nombre) . " WHERE $where", $params);
        }
        $n = count($filas);
        $rango = $n === 0 ? "*/$total" : $q->desplazamiento . '-' . ($q->desplazamiento + $n - 1) . "/$total";
        return Salida::json(200, $filas, ['Content-Range' => $rango]);
    }

    private function pideUnico(Consulta $q): bool
    {
        return $q->unico || $q->quizaUno || str_contains((string) $this->req->cab('accept'), 'application/vnd.pgrst.object+json');
    }

    // ------------------------------------------------------------------ POST (insert / upsert)

    public function post(string $nombre): Response
    {
        $t = $this->tabla($nombre);
        $this->policy->exigirRol($this->ctx, $nombre, 'insert');
        $q = Consulta::desde($this->req, $t, $this->maxFilas());
        $cuerpo = $this->req->json();
        $filas = $this->filasDelCuerpo($cuerpo);
        if (count($filas) > (int) $this->ctx->cfg->get('limites.max_filas_escritura', 1000)) {
            throw ApiError::pedidoInvalido('Demasiadas filas en una sola petición.', 'PGRST100');
        }
        $prefer = strtolower((string) $this->req->cab('prefer'));
        $ignorar = str_contains($prefer, 'resolution=ignore-duplicates');
        $minimo = str_contains($prefer, 'return=minimal');

        $guardadas = $this->ctx->db->tx(function () use ($nombre, $t, $filas, $q, $ignorar) {
            $r = [];
            foreach ($filas as $fila) {
                $g = $q->enConflicto !== [] ? $this->upsert($nombre, $t, $fila, $q->enConflicto, $ignorar) : $this->insertar($nombre, $fila);
                if ($g !== null) {
                    $r[] = $g;
                }
            }
            return $r;
        });

        if ($minimo) {
            return Salida::vacia(201);
        }
        $visibles = [];
        foreach ($guardadas as $g) {
            if ($this->policy->puedeVer($this->ctx, $nombre, $g)) {
                $visibles[] = $this->aApiDesdeNormalizada($t, $g);
            }
        }
        if ($this->pideUnico($q)) {
            if (count($visibles) !== 1) {
                throw new ApiError(406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116');
            }
            return Salida::json(201, $visibles[0]);
        }
        return Salida::json(201, $visibles);
    }

    /** @param array<string,mixed> $fila @return array<string,mixed> */
    private function insertar(string $nombre, array $fila): array
    {
        $this->rechazarOcultas($nombre, $fila);
        return Writer::insertar($this->ctx, $nombre, $fila, fn (array $final) => $this->policy->exigirInsert($this->ctx, $nombre, $final));
    }

    /**
     * Upsert (on_conflict): si existe una fila con los mismos valores de las columnas de conflicto, se mezcla (UPDATE) salvo
     * que Prefer pida ignorar duplicados; si no, se inserta. Como en Postgres, mezclar exige permiso de INSERT y de UPDATE.
     * @param array<string,mixed> $fila
     * @param list<string> $conflicto
     * @return array<string,mixed>|null
     */
    private function upsert(string $nombre, Tabla $t, array $fila, array $conflicto, bool $ignorar): ?array
    {
        $this->rechazarOcultas($nombre, $fila);
        $this->policy->exigirRol($this->ctx, $nombre, 'update');
        $condiciones = [];
        $params = [];
        foreach ($conflicto as $c) {
            if (!array_key_exists($c, $fila) || $fila[$c] === null) {
                throw ApiError::pedidoInvalido("Falta el valor de «{$c}» (columna de on_conflict).", 'PGRST100');
            }
            $condiciones[] = Db::id($c) . ' = ?';
            $params[] = Tipos::aDb($t, $t->columnas[$c], $fila[$c] instanceof \stdClass ? json_decode(json_encode($fila[$c]), true) : $fila[$c]);
        }
        $cols = implode(', ', array_map([Db::class, 'id'], Writer::columnasLeibles($t)));
        $existente = $this->ctx->db->uno("SELECT $cols FROM " . Db::id($nombre) . ' WHERE ' . implode(' AND ', $condiciones) . ' LIMIT 1 FOR UPDATE', $params);
        if ($existente === null) {
            return $this->insertar($nombre, $fila);
        }
        if ($ignorar) {
            return null;
        }
        $viejo = Writer::deFila($t, $existente, true);
        $this->policy->exigirUsing($this->ctx, $nombre, $viejo);
        $parche = $fila;
        foreach ($t->pk as $c) {
            unset($parche[$c]);   // la clave primaria no se reescribe en un merge
        }
        return Writer::actualizar($this->ctx, $nombre, $viejo, $parche, function (array $v, array $n, array $cambiadas) use ($nombre) {
            $this->policy->exigirInsert($this->ctx, $nombre, $n);
            $this->policy->exigirUpdate($this->ctx, $nombre, $v, $n, $cambiadas);
        });
    }

    // ------------------------------------------------------------------ PATCH

    public function patch(string $nombre): Response
    {
        $t = $this->tabla($nombre);
        $this->policy->exigirRol($this->ctx, $nombre, 'update');
        $q = Consulta::desde($this->req, $t, $this->maxFilas());
        if (!$q->tieneFiltros()) {
            throw ApiError::pedidoInvalido('PATCH requiere al menos un filtro (por ejemplo ?id=eq.valor): no se actualiza toda la tabla.', 'PGRST100');
        }
        $cuerpo = $this->req->json();
        if (!($cuerpo instanceof \stdClass)) {
            throw ApiError::pedidoInvalido('El cuerpo de PATCH debe ser un objeto JSON.', 'PGRST102');
        }
        $parche = $this->aArreglo($cuerpo);
        if ($parche === []) {
            throw ApiError::pedidoInvalido('El cuerpo de PATCH no trae columnas.', 'PGRST102');
        }
        $this->rechazarOcultas($nombre, $parche);
        $minimo = str_contains(strtolower((string) $this->req->cab('prefer')), 'return=minimal');
        $tope = (int) $this->ctx->cfg->get('limites.max_filas_escritura', 1000);

        $guardadas = $this->ctx->db->tx(function () use ($nombre, $t, $q, $parche, $tope) {
            [$where, $params] = $q->sqlDonde();
            $cols = implode(', ', array_map([Db::class, 'id'], Writer::columnasLeibles($t)));
            $filas = $this->ctx->db->todos("SELECT $cols FROM " . Db::id($nombre) . " WHERE $where" . $q->sqlOrden($t) . ' LIMIT ' . ($tope + 1) . ' FOR UPDATE', $params);
            if (count($filas) > $tope) {
                throw ApiError::pedidoInvalido('El filtro alcanza demasiadas filas para una sola actualización.', 'PGRST100');
            }
            $r = [];
            foreach ($filas as $f) {
                $viejo = Writer::deFila($t, $f, true);
                $this->policy->exigirUsing($this->ctx, $nombre, $viejo);
                $r[] = Writer::actualizar(
                    $this->ctx,
                    $nombre,
                    $viejo,
                    $parche,
                    fn (array $v, array $n, array $cambiadas) => $this->policy->exigirUpdate($this->ctx, $nombre, $v, $n, $cambiadas)
                );
            }
            return $r;
        });

        if ($minimo) {
            return Salida::vacia(204);
        }
        $visibles = [];
        foreach ($guardadas as $g) {
            if ($this->policy->puedeVer($this->ctx, $nombre, $g)) {
                $visibles[] = $this->aApiDesdeNormalizada($t, $g);
            }
        }
        if ($this->pideUnico($q)) {
            if (count($visibles) !== 1) {
                throw new ApiError(406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116');
            }
            return Salida::json(200, $visibles[0]);
        }
        return Salida::json(200, $visibles);
    }

    // ------------------------------------------------------------------ utilidades

    /** @return list<array<string,mixed>> */
    private function filasDelCuerpo(mixed $cuerpo): array
    {
        if ($cuerpo instanceof \stdClass) {
            return [$this->aArreglo($cuerpo)];
        }
        if (is_array($cuerpo)) {
            $r = [];
            foreach ($cuerpo as $f) {
                if (!($f instanceof \stdClass)) {
                    throw ApiError::pedidoInvalido('Cada elemento del arreglo debe ser un objeto JSON.', 'PGRST102');
                }
                $r[] = $this->aArreglo($f);
            }
            return $r;
        }
        throw ApiError::pedidoInvalido('El cuerpo debe ser un objeto JSON o un arreglo de objetos.', 'PGRST102');
    }

    /** @return array<string,mixed> */
    private function aArreglo(\stdClass $o): array
    {
        $r = [];
        foreach (get_object_vars($o) as $k => $v) {
            $r[(string) $k] = $v;
        }
        return $r;
    }

    /** @param array<string,mixed> $fila */
    private function rechazarOcultas(string $nombre, array $fila): void
    {
        foreach ($this->policy->ocultas($nombre) as $c) {
            if (array_key_exists($c, $fila)) {
                throw ApiError::pedidoInvalido("La columna «{$c}» no se puede escribir por la API.", 'PGRST204');
            }
        }
    }

    /** Fila de PDO -> JSON de API (JSON como objetos para conservar «{}»). @param array<string,mixed> $f @return array<string,mixed> */
    private function aApi(Tabla $t, array $f): array
    {
        $r = [];
        foreach ($f as $c => $v) {
            $r[$c] = Tipos::deDb($t->columnas[$c], $v, false);
        }
        return $r;
    }

    /** Fila ya normalizada (de Writer) -> solo columnas visibles, lista para JSON. @param array<string,mixed> $fila @return array<string,mixed> */
    private function aApiDesdeNormalizada(Tabla $t, array $fila): array
    {
        $r = [];
        foreach ($t->visibles() as $c) {
            if (array_key_exists($c, $fila)) {
                $v = $fila[$c];
                // un arreglo vacío en columna JSON de objeto debe salir como {}
                $r[$c] = ($v === [] && $t->columnas[$c]->tipo === 'json' && $t->columnas[$c]->jsonObjeto) ? new \stdClass() : $v;
            }
        }
        return $r;
    }
}
