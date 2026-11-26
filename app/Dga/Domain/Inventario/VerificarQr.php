<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Rpc\Params;

/**
 * Página pública del QR (sin login): verificar_equipo (007:118) y verificar_material (016:55). Devuelven solo identificación y
 * custodia, NUNCA costos, facturas ni proveedor. `returns table` => lista de objetos (vacía si el id no existe).
 */
final class VerificarQr
{
    /** @return list<array<string,mixed>> */
    public static function equipo(Ctx $ctx, Params $p): array
    {
        $id = $p->texto('p_id', true, null, 255);
        $filas = $ctx->db->todos(
            'SELECT e.id, f.nombre AS familia, e.modelo, e.marca, e.numero_serie, u.nombre AS ubicacion,
                    e.usuario_asignado, e.area_departamento, e.estado, e.foto_url
               FROM inv_equipos e
               LEFT JOIN inv_familias f ON f.id = e.familia_id
               LEFT JOIN inv_ubicaciones u ON u.id = e.ubicacion_id
              WHERE e.id = ?',
            [$id]
        );
        // Postgres compara el id de forma exacta (MySQL es insensible a mayúsculas): se descarta lo que no coincide exactamente.
        return array_values(array_filter($filas, static fn (array $r): bool => $r['id'] === $id));
    }

    /** @return list<array<string,mixed>> */
    public static function material(Ctx $ctx, Params $p): array
    {
        $id = $p->texto('p_id', true, null, 255);
        $filas = $ctx->db->todos(
            'SELECT m.id, f.nombre AS familia, m.nombre, m.marca, m.descripcion, m.unidad_medida, m.cantidad_actual, u.nombre AS ubicacion
               FROM inv_materiales m
               LEFT JOIN inv_familias f ON f.id = m.familia_id
               LEFT JOIN inv_ubicaciones u ON u.id = m.ubicacion_id
              WHERE m.id = ?',
            [$id]
        );
        $r = [];
        foreach ($filas as $f) {
            if ($f['id'] !== $id) {
                continue;
            }
            $f['cantidad_actual'] = (float) $f['cantidad_actual'];
            $r[] = $f;
        }
        return $r;
    }
}
