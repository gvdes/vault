<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Clock;
use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Rpc\Params;
use Dga\Support\Dec;
use Dga\Writer;

/**
 * trasladar_material (016:6): baja la existencia del material de origen y la SUMA a un registro del mismo material en la
 * ubicación destino (se crea si no existe, copiando catálogo, costos y descripción), y deja la salida de tipo «traslado».
 * Todo en una transacción (la de la RPC). Devuelve el id del registro de destino.
 *
 * Divergencia deliberada: en Postgres la comprobación de rol era `current_role() NOT IN ('admin','mantenimiento')`, que con una
 * sesión anónima da NULL (no entra al `if`) y dejaba pasar a anon si conservaba EXECUTE. Aquí solo admin y mantenimiento.
 */
final class TrasladarMaterial
{
    public static function ejecutar(Ctx $ctx, Params $p): string
    {
        if (!$ctx->tieneRol('admin', 'mantenimiento')) {
            throw ApiError::regla('Sin permiso para trasladar material.');
        }
        $materialId = $p->texto('p_material_id', false, null, 255);
        $destinoId = $p->texto('p_destino_id', false, null, 255);
        $cantidad = $p->numero('p_cantidad');
        $fecha = $p->fecha('p_fecha');
        $solicito = $p->texto('p_solicito', false, null, 255);
        $responsable = $p->texto('p_responsable', false, null, 255);
        $entrego = $p->texto('p_entrego', false, null, 255);

        $src = $materialId === null ? null : Writer::leer($ctx, 'inv_materiales', ['id' => $materialId], true);
        if ($src === null || $src['id'] !== $materialId) {
            throw ApiError::regla('Material no encontrado.');
        }
        if ($cantidad === null || $cantidad <= 0) {
            throw ApiError::regla('La cantidad debe ser mayor a cero.');
        }
        if (Dec::cmp($cantidad, $src['cantidad_actual']) > 0) {
            throw ApiError::regla('No hay suficiente existencia para el traslado.');
        }
        if ($src['ubicacion_id'] === $destinoId) {
            throw ApiError::regla('El destino es la misma ubicación de origen.');
        }
        if ($destinoId === null || $ctx->db->valor('SELECT id FROM inv_ubicaciones WHERE id = ?', [$destinoId]) !== $destinoId) {
            throw ApiError::regla('Ubicación destino no válida.');
        }

        $ahora = Clock::ahora();
        $ts = (int) floor((float) $ahora->format('U.u') * 1000);

        // ¿Ya existe el mismo material (familia + nombre exactos) en el destino?
        $destId = null;
        $candidatos = $ctx->db->todos(
            'SELECT id, familia_id, nombre FROM inv_materiales WHERE ubicacion_id = ? AND id <> ? ORDER BY created_at, id',
            [$destinoId, $src['id']]
        );
        foreach ($candidatos as $c) {
            if ($c['familia_id'] === $src['familia_id'] && $c['nombre'] === $src['nombre']) {
                $destId = $c['id'];
                break;
            }
        }
        if ($destId === null) {
            $destId = $ts . '-' . random_int(0, 999999);
            Writer::insertar($ctx, 'inv_materiales', [
                'id' => $destId,
                'familia_id' => $src['familia_id'],
                'nombre' => $src['nombre'],
                'tipo_articulo' => $src['tipo_articulo'] ?? null,
                'marca' => $src['marca'],
                'descripcion' => $src['descripcion'],
                'unidad_medida' => $src['unidad_medida'],
                'cantidad_actual' => 0,
                'minimo' => 0,
                'costo_unitario' => $src['costo_unitario'],
                'ultimo_costo' => $src['ultimo_costo'],
                'garantia_meses' => $src['garantia_meses'],
                'ubicacion_id' => $destinoId,
                'notas' => $src['notas'],
            ]);
        }

        $iso = Clock::iso($ahora);
        Writer::actualizar($ctx, 'inv_materiales', $src, [
            'cantidad_actual' => Dec::aFloat(Dec::esc($src['cantidad_actual']) - Dec::esc($cantidad)),
            'updated_at' => $iso,
        ]);
        $dest = Writer::leer($ctx, 'inv_materiales', ['id' => $destId], true);
        Writer::actualizar($ctx, 'inv_materiales', $dest, [
            'cantidad_actual' => Dec::aFloat(Dec::esc($dest['cantidad_actual']) + Dec::esc($cantidad)),
            'updated_at' => $iso,
        ]);

        $salidaId = $ts . '-t';
        if ($ctx->db->valor('SELECT id FROM inv_materiales_salidas WHERE id = ?', [$salidaId]) !== null) {
            $salidaId .= '-' . random_int(0, 999999);   // dos traslados en el mismo milisegundo
        }
        Writer::insertar($ctx, 'inv_materiales_salidas', [
            'id' => $salidaId,
            'material_id' => $src['id'],
            'fecha' => $fecha,
            'cantidad' => $cantidad,
            'motivo' => 'Traslado',
            'ubicacion_destino_id' => $destinoId,
            'quien_solicito' => $solicito,
            'quien_entrego' => $entrego,
            'responsable' => $responsable,
            'tipo' => 'traslado',
        ]);
        return (string) $destId;
    }
}
