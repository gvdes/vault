<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Clock;
use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Support\Ids;
use Dga\Writer;

/**
 * Árbol de ubicaciones (m103). Reglas del servidor sobre inv_ubicaciones (la app es la barrera principal; la política deja escribir a admin,
 * capturista y mantenimiento):
 *   - raíz (sin padre) = SITIO: tipo sucursal, cedis u oficina; con padre: piso, area, bodega, sala, anaquel u otro;
 *   - profundidad máxima 6 niveles (contando el sitio y, al mover, el subárbol completo);
 *   - sin ciclos: una ubicación no puede quedar dentro de sí misma ni de sus descendientes;
 *   - nombre único entre TODOS los hermanos, activos o dados de baja (sin distinguir mayúsculas, acentos ni espacios sobrantes);
 *   - una ubicación activa no puede estar dentro de una dada de baja;
 *   - baja (activo = 0): exige motivo_baja, y que no queden hijos activos, equipos (estado distinto de baja), material con existencia ni
 *     auditorías en curso en ella o en su subárbol; reactivar solo con el padre activo y limpia el motivo;
 *   - latitud y longitud solo en los sitios (raíces).
 * Nada se borra (DELETE = 405 con bitácora y alerta). Los mensajes en español son contrato con el front.
 */
final class UbicacionesGuard extends BaseGuard
{
    public const SITIOS = ['sucursal', 'cedis', 'oficina'];
    public const HIJOS = ['piso', 'area', 'bodega', 'sala', 'anaquel', 'otro'];
    public const PROFUNDIDAD_MAX = 6;

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $fila = $this->normalizar($fila);
        if (!isset($fila['id']) || $fila['id'] === '') {
            $fila['id'] = 'ubi-' . Ids::nuevo();
        }
        $fila['activo'] = array_key_exists('activo', $fila) ? (bool) $fila['activo'] : true;
        if ($fila['activo']) {
            $fila['motivo_baja'] = null;
        }
        $ahora = Clock::iso();
        $fila['created_at'] = $ahora;
        $fila['updated_at'] = $ahora;
        $this->validar($ctx, null, $fila);
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $nuevo = $this->normalizar($nuevo);
        $nuevo['created_at'] = $viejo['created_at'] ?? $nuevo['created_at'] ?? null;
        $cambio = static fn (string ...$cols): bool => self::algunaDistinta($cols, $viejo, $nuevo);
        // Reglas de estructura solo cuando cambia algo que las afecta: un cambio de notas, código u orden no revalida el árbol (datos heredados).
        if ($cambio('nombre', 'tipo', 'padre_id', 'activo', 'lat', 'lng')) {
            $this->validar($ctx, $viejo, $nuevo);
        }
        if (($nuevo['activo'] ?? true) === true) {
            $nuevo['motivo_baja'] = null;   // reactivada (o nunca dada de baja): el motivo anterior queda en la bitácora
        }
        if (self::algunaDistinta(array_diff(array_keys($nuevo + $viejo), ['updated_at']), $viejo, $nuevo)) {
            $nuevo['updated_at'] = Clock::iso();
        }
        return $nuevo;
    }

    // ------------------------------------------------------------------------------------------------------------------ validación

    /** @param array<string,mixed>|null $viejo @param array<string,mixed> $n */
    private function validar(Ctx $ctx, ?array $viejo, array $n): void
    {
        $id = (string) $n['id'];
        $nombre = (string) ($n['nombre'] ?? '');
        $tipo = (string) ($n['tipo'] ?? '');
        $padreId = $n['padre_id'] ?? null;
        $activo = (bool) ($n['activo'] ?? true);

        if ($nombre === '') {
            throw ApiError::regla('El nombre de la ubicación es obligatorio.');
        }
        if ($padreId !== null && strcasecmp((string) $padreId, $id) === 0) {
            throw ApiError::regla('No se puede mover una ubicación dentro de sí misma ni de sus ubicaciones internas: se formaría un ciclo.');
        }
        if (!in_array($tipo, array_merge(self::SITIOS, self::HIJOS), true)) {
            throw ApiError::regla('Tipo de ubicación no válido: usa sucursal, CEDIS u oficina (sitios) o piso, área, bodega, sala, anaquel u otro (dentro de un sitio).');
        }
        if ($padreId === null && !in_array($tipo, self::SITIOS, true)) {
            throw ApiError::regla('Una ubicación sin padre es un sitio y debe ser sucursal, CEDIS u oficina; los pisos, áreas, bodegas, salas, anaqueles y otros van dentro de un sitio.');
        }
        if ($padreId !== null && !in_array($tipo, self::HIJOS, true)) {
            throw ApiError::regla('Dentro de otra ubicación solo puede haber piso, área, bodega, sala, anaquel u otro: la sucursal, el CEDIS y la oficina son sitios y no tienen padre.');
        }
        if ($padreId !== null && ($n['lat'] !== null || $n['lng'] !== null)) {
            throw ApiError::regla('La latitud y la longitud solo se registran en el sitio (sucursal, CEDIS u oficina), no en sus pisos, áreas o bodegas.');
        }

        // Cadena de ascendientes (padre, abuelo...): detecta ciclos y mide el nivel.
        $cadena = [];
        $actual = $padreId;
        while ($actual !== null) {
            if (strcasecmp((string) $actual, $id) === 0) {
                throw ApiError::regla('No se puede mover una ubicación dentro de sí misma ni de sus ubicaciones internas: se formaría un ciclo.');
            }
            $fila = Writer::leer($ctx, 'inv_ubicaciones', ['id' => $actual], true);
            if ($fila === null) {
                throw ApiError::regla($cadena === [] ? 'La ubicación padre no existe.' : 'La jerarquía de ubicaciones está dañada: avisa a Soporte.');
            }
            $cadena[] = $fila;
            if (count($cadena) > self::PROFUNDIDAD_MAX + 4) {
                throw ApiError::regla('La jerarquía de ubicaciones está dañada (demasiados niveles o un ciclo): avisa a Soporte.');
            }
            $actual = $fila['padre_id'];
        }
        $nivel = count($cadena) + 1;
        [$descendientes, $altura] = $viejo !== null ? $this->subarbol($ctx, $id) : [[], 0];
        if ($nivel + $altura > self::PROFUNDIDAD_MAX) {
            throw ApiError::regla('Se superaría el máximo de ' . self::PROFUNDIDAD_MAX . ' niveles de ubicaciones (sitio › piso › área › bodega › anaquel…): '
                . ($altura > 0 ? "con sus ubicaciones internas llegaría al nivel " . ($nivel + $altura) : "quedaría en el nivel $nivel") . '.');
        }

        if ($activo && $cadena !== [] && $cadena[0]['activo'] !== true) {
            throw ApiError::regla('No se puede tener una ubicación activa dentro de «' . $cadena[0]['nombre'] . '», que está dada de baja: reactívala primero o elige otro lugar.');
        }

        if ($viejo === null || self::algunaDistinta(['nombre', 'padre_id', 'activo'], $viejo, $n)) {
            $clave = Nombres::clave($nombre);
            foreach ($ctx->db->todos('SELECT id, nombre, activo FROM inv_ubicaciones WHERE padre_id <=> ? AND id <> ?', [$padreId, $id]) as $h) {
                if (Nombres::clave((string) $h['nombre']) === $clave) {
                    throw ApiError::regla('Ya existe una ubicación llamada «' . $h['nombre'] . '»' . ($h['activo'] ? '' : ' (dada de baja)') . ' en el mismo lugar (el nombre no se distingue por mayúsculas, acentos ni espacios)' . ($h['activo'] ? ': usa otro nombre.' : ': reactívala en lugar de crear otra, o usa otro nombre.'));
                }
            }
        }

        // Baja: con motivo y sin nada adentro.
        $seDaDeBaja = !$activo && ($viejo === null || ($viejo['activo'] ?? true) === true);
        if ($seDaDeBaja) {
            if (($n['motivo_baja'] ?? null) === null) {
                throw ApiError::regla('Para dar de baja una ubicación escribe el motivo (motivo_baja).');
            }
            if ($viejo !== null) {
                $this->exigirVacia($ctx, $nombre, $id, $descendientes);
            }
        }
    }

    /** @param list<string> $descendientes ids del subárbol (sin el propio nodo) */
    private function exigirVacia(Ctx $ctx, string $nombre, string $id, array $descendientes): void
    {
        $hijosActivos = (int) $ctx->db->valor('SELECT COUNT(*) FROM inv_ubicaciones WHERE padre_id = ? AND activo = 1', [$id]);
        if ($hijosActivos > 0) {
            throw ApiError::regla("No se puede dar de baja «{$nombre}»: tiene {$hijosActivos} ubicación(es) interna(s) activa(s). Mueve o da de baja primero las de adentro.");
        }
        $ids = array_merge([$id], $descendientes);
        $in = implode(', ', array_fill(0, count($ids), '?'));
        $equipos = (int) $ctx->db->valor("SELECT COUNT(*) FROM inv_equipos WHERE ubicacion_id IN ($in) AND estado <> 'baja'", $ids);
        $materiales = (int) $ctx->db->valor("SELECT COUNT(*) FROM inv_materiales WHERE ubicacion_id IN ($in) AND cantidad_actual > 0", $ids);
        $auditorias = (int) $ctx->db->valor("SELECT COUNT(*) FROM inv_auditorias WHERE ubicacion_id IN ($in) AND estado <> 'completada'", $ids);
        if ($equipos + $materiales + $auditorias > 0) {
            $partes = [];
            $equipos > 0 && $partes[] = "{$equipos} equipo(s)";
            $materiales > 0 && $partes[] = "{$materiales} material(es) con existencia";
            $auditorias > 0 && $partes[] = "{$auditorias} auditoría(s) en curso";
            throw ApiError::regla("No se puede dar de baja «{$nombre}»: aún tiene " . implode(', ', $partes) . ' en ella o en sus ubicaciones internas. Muévelos o ciérralos antes de dar de baja la ubicación.');
        }
    }

    /**
     * Subárbol de un nodo: ids de todos sus descendientes (activos o no) y la altura (niveles por debajo del nodo; 0 si no tiene hijos).
     * @return array{0:list<string>,1:int}
     */
    private function subarbol(Ctx $ctx, string $id): array
    {
        $todos = [];
        $frontera = [$id];
        $altura = 0;
        while ($frontera !== [] && $altura <= self::PROFUNDIDAD_MAX + 4) {
            $in = implode(', ', array_fill(0, count($frontera), '?'));
            $hijos = array_map(static fn (array $f): string => (string) $f['id'], $ctx->db->todos("SELECT id FROM inv_ubicaciones WHERE padre_id IN ($in)", $frontera));
            $hijos = array_values(array_diff($hijos, $todos, [$id]));
            if ($hijos === []) {
                break;
            }
            $altura++;
            $todos = array_merge($todos, $hijos);
            $frontera = $hijos;
        }
        return [$todos, $altura];
    }

    // ------------------------------------------------------------------------------------------------------------------ utilidades

    /**
     * Texto recortado; vacío -> null en código, notas, motivo y padre.
     * @param array<string,mixed> $f @return array<string,mixed>
     */
    private function normalizar(array $f): array
    {
        if (array_key_exists('nombre', $f) && is_string($f['nombre'])) {
            $f['nombre'] = trim($f['nombre']);
        }
        foreach (['codigo', 'notas', 'motivo_baja', 'padre_id'] as $c) {
            if (array_key_exists($c, $f) && is_string($f[$c])) {
                $t = trim($f[$c]);
                $f[$c] = $t === '' ? null : $t;
            }
        }
        foreach (['padre_id', 'lat', 'lng'] as $c) {
            $f[$c] = $f[$c] ?? null;
        }
        return $f;
    }

    /** @param iterable<string> $cols @param array<string,mixed> $a @param array<string,mixed> $b */
    private static function algunaDistinta(iterable $cols, array $a, array $b): bool
    {
        foreach ($cols as $c) {
            $x = $a[$c] ?? null;
            $y = $b[$c] ?? null;
            if ((is_int($x) || is_float($x)) && (is_int($y) || is_float($y)) ? abs((float) $x - (float) $y) > 1.0e-9 : $x !== $y) {
                return true;
            }
        }
        return false;
    }
}
