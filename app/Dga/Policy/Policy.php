<?php
declare(strict_types=1);

namespace Dga\Policy;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Schema\Tabla;

/**
 * Motor de permisos. Lee config/dga_politicas.php y decide por tabla, comando y rol. Deny by default.
 * Semántica = RLS de Postgres: reglas permisivas combinadas con OR; en UPDATE la fila vieja debe cumplir `donde` (USING)
 * y la nueva `check` (WITH CHECK, por omisión igual a `donde`).
 */
final class Policy
{
    /** @var array<string,mixed> */
    private array $tablas;

    /** @param array<string,mixed> $config contenido de config/dga_politicas.php */
    public function __construct(array $config)
    {
        $this->tablas = $config['tablas'] ?? [];
    }

    public static function desdeArchivo(?string $ruta = null): self
    {
        $ruta ??= config_path('dga_politicas.php');
        $c = require $ruta;
        return new self(is_array($c) ? $c : []);
    }

    public function expuesta(string $tabla): bool
    {
        return isset($this->tablas[$tabla]);
    }

    /** @return list<string> */
    public function tablas(): array
    {
        return array_keys($this->tablas);
    }

    /** @return list<string> */
    public function ocultas(string $tabla): array
    {
        return $this->tablas[$tabla]['ocultas'] ?? [];
    }

    /** @return list<array<string,mixed>> */
    public function reglas(string $tabla, string $cmd): array
    {
        return $this->tablas[$tabla][$cmd] ?? [];
    }

    /** ¿La regla aplica al rol de este contexto (sin mirar filas)? */
    private function aplicaRol(Ctx $ctx, array $regla): bool
    {
        $roles = $regla['roles'] ?? [];
        if ($ctx->esAnon()) {
            return in_array('anon', $roles, true);
        }
        return in_array('*', $roles, true) || in_array($ctx->rol, $roles, true);
    }

    /** ¿Algún rol-regla del comando cubre a este usuario? (comprobación barata antes de tocar filas) */
    public function permiteRol(Ctx $ctx, string $tabla, string $cmd): bool
    {
        foreach ($this->reglas($tabla, $cmd) as $r) {
            if ($this->aplicaRol($ctx, $r)) {
                return true;
            }
        }
        return false;
    }

    /** Lanza 401 (sin sesión) o 403 si el rol no tiene ninguna regla para el comando. */
    public function exigirRol(Ctx $ctx, string $tabla, string $cmd): void
    {
        if ($this->permiteRol($ctx, $tabla, $cmd)) {
            return;
        }
        if ($ctx->esAnon()) {
            throw ApiError::noAutenticado('Se requiere iniciar sesión para esta operación.', '42501');
        }
        throw ApiError::prohibido($this->mensaje($tabla, $cmd));
    }

    /**
     * Filtro SQL de lectura para el usuario: lista de alternativas (OR). null = sin filtro (ve todo lo que la consulta pida).
     * @return array{0:string,1:list<mixed>}|null
     */
    public function filtroSelect(Ctx $ctx, string $tabla, Tabla $t): ?array
    {
        $alternativas = [];
        $params = [];
        foreach ($this->reglas($tabla, 'select') as $r) {
            if (!$this->aplicaRol($ctx, $r)) {
                continue;
            }
            $donde = $r['donde'] ?? [];
            if ($donde === []) {
                return null;   // una regla sin condición: ve todo
            }
            $partes = [];
            foreach ($donde as $p) {
                [$sql, $ps] = Predicados::aSql($p, $t);
                $partes[] = $sql;
                array_push($params, ...$ps);
            }
            $alternativas[] = '(' . implode(' AND ', $partes) . ')';
        }
        return ['(' . implode(' OR ', $alternativas) . ')', $params];
    }

    /**
     * ¿Puede insertar esta fila (ya normalizada)? Devuelve la regla que la permite, o lanza 401/403.
     * @param array<string,mixed> $fila
     * @return array<string,mixed>
     */
    public function exigirInsert(Ctx $ctx, string $tabla, array $fila): array
    {
        $this->exigirRol($ctx, $tabla, 'insert');
        foreach ($this->reglas($tabla, 'insert') as $r) {
            if (!$this->aplicaRol($ctx, $r) || !$this->cumple($ctx, $r['donde'] ?? [], $fila)) {
                continue;
            }
            if (isset($r['columnas']) && array_diff(array_keys($fila), $r['columnas']) !== []) {
                continue;
            }
            return $r;
        }
        throw ApiError::prohibido($this->mensaje($tabla, 'insert'), 'new row violates row-level security policy');
    }

    /**
     * ¿Puede pasar de $viejo a $nuevo? $cambiadas = columnas que el pedido modifica.
     * @param array<string,mixed> $viejo
     * @param array<string,mixed> $nuevo
     * @param list<string> $cambiadas
     * @return array<string,mixed> regla que lo permite
     */
    public function exigirUpdate(Ctx $ctx, string $tabla, array $viejo, array $nuevo, array $cambiadas): array
    {
        $this->exigirRol($ctx, $tabla, 'update');
        foreach ($this->reglas($tabla, 'update') as $r) {
            if (!$this->aplicaRol($ctx, $r)) {
                continue;
            }
            $donde = $r['donde'] ?? [];
            $check = $r['check'] ?? $donde;
            if (!$this->cumple($ctx, $donde, $viejo) || !$this->cumple($ctx, $check, $nuevo)) {
                continue;
            }
            if (isset($r['columnas']) && array_diff($cambiadas, $r['columnas']) !== []) {
                continue;
            }
            return $r;
        }
        throw ApiError::prohibido($this->mensaje($tabla, 'update'), 'row-level security policy');
    }


    /**
     * Pre-chequeo de UPDATE sobre la fila EXISTENTE (equivale al USING de Postgres): se hace antes de los guards para no
     * revelar reglas de negocio a quien ni siquiera puede tocar la fila. La comprobación completa (WITH CHECK) va en exigirUpdate().
     * @param array<string,mixed> $viejo
     */
    public function exigirUsing(Ctx $ctx, string $tabla, array $viejo): void
    {
        $this->exigirRol($ctx, $tabla, 'update');
        foreach ($this->reglas($tabla, 'update') as $r) {
            if ($this->aplicaRol($ctx, $r) && $this->cumple($ctx, $r['donde'] ?? [], $viejo)) {
                return;
            }
        }
        throw ApiError::prohibido($this->mensaje($tabla, 'update'), 'row-level security policy');
    }

    /** ¿Puede este usuario VER esta fila (políticas de select)? Se usa para decidir qué filas devolver tras escribir. @param array<string,mixed> $fila */
    public function puedeVer(Ctx $ctx, string $tabla, array $fila): bool
    {
        foreach ($this->reglas($tabla, 'select') as $r) {
            if ($this->aplicaRol($ctx, $r) && $this->cumple($ctx, $r['donde'] ?? [], $fila)) {
                return true;
            }
        }
        return false;
    }

    /** @param list<list<mixed>> $predicados @param array<string,mixed> $fila */
    private function cumple(Ctx $ctx, array $predicados, array $fila): bool
    {
        foreach ($predicados as $p) {
            if (!Predicados::evaluar($ctx, $p, $fila)) {
                return false;
            }
        }
        return true;
    }

    private function mensaje(string $tabla, string $cmd): string
    {
        $verbo = ['select' => 'consultar', 'insert' => 'agregar registros en', 'update' => 'modificar'][$cmd] ?? $cmd;
        return "Su rol no tiene permiso para $verbo «{$tabla}».";
    }

    /**
     * Resumen para pruebas/diagnóstico: roles con al menos una regla para el comando y si alguna es condicional.
     * @return array{roles:list<string>,condicional:bool}
     */
    public function resumen(string $tabla, string $cmd, array $todosLosRoles): array
    {
        $roles = [];
        $cond = false;
        foreach ($this->reglas($tabla, $cmd) as $r) {
            $esCond = ($r['donde'] ?? []) !== [] || ($r['check'] ?? []) !== [];
            foreach (array_merge($todosLosRoles, ['anon']) as $rol) {
                $aplica = $rol === 'anon' ? in_array('anon', $r['roles'], true) : (in_array('*', $r['roles'], true) || in_array($rol, $r['roles'], true));
                if ($aplica) {
                    $roles[$rol] = true;
                    $cond = $cond || $esCond;
                }
            }
        }
        return ['roles' => array_keys($roles), 'condicional' => $cond];
    }
}
