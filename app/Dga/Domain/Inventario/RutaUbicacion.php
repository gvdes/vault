<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Db;

/** Ruta completa de una ubicación del árbol: «Sucursal Centro › Piso 2 › Bodega». */
final class RutaUbicacion
{
    public const SEPARADOR = ' › ';

    /** null si la ubicación no existe (o el id es null). Tope de 12 saltos: protege de una jerarquía dañada. */
    public static function de(Db $db, ?string $id): ?string
    {
        $partes = [];
        $visto = [];
        for ($i = 0; $id !== null && $i < 12; $i++) {
            if (isset($visto[mb_strtolower($id)])) {
                break;
            }
            $visto[mb_strtolower($id)] = true;
            $f = $db->uno('SELECT nombre, padre_id FROM inv_ubicaciones WHERE id = ?', [$id]);
            if ($f === null) {
                break;
            }
            array_unshift($partes, (string) $f['nombre']);
            $id = $f['padre_id'] !== null ? (string) $f['padre_id'] : null;
        }
        return $partes === [] ? null : implode(self::SEPARADOR, $partes);
    }
}
