<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Support\Dec;

/**
 * inv_materiales_guard_operadores (010:260), BEFORE UPDATE. La existencia y la ubicación sí se mueven (entradas, salidas,
 * traslados). El catálogo del material (familia, nombre, marca, unidad, mínimo, máximo, garantía) solo lo cambian Dirección o
 * Adquisiciones. Excepción: costo_unitario / ultimo_costo pueden cambiar en el MISMO UPDATE en que la existencia SUBE (así una
 * Entrada registra su último costo; la compra queda documentada e inmutable en inv_materiales_entradas).
 */
final class MaterialesOperadoresGuard extends BaseGuard
{
    public const COLUMNAS_CATALOGO = ['familia_id', 'nombre', 'marca', 'unidad_medida', 'minimo', 'maximo', 'garantia_meses'];

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if (!$ctx->tieneRol('capturista', 'mantenimiento')) {
            return $nuevo;
        }
        $catalogo = Comparar::algunaDistinta(self::COLUMNAS_CATALOGO, $viejo, $nuevo);
        $costoSinEntrada = Comparar::algunaDistinta(['costo_unitario', 'ultimo_costo'], $viejo, $nuevo)
            && Dec::cmp($nuevo['cantidad_actual'] ?? 0, $viejo['cantidad_actual'] ?? 0) <= 0;
        if ($catalogo || $costoSinEntrada) {
            throw ApiError::regla('Los datos de compra y el catálogo del material (nombre, unidad, mínimos, costos…) solo cambian por Dirección o Adquisiciones; tú puedes registrar entradas, salidas, traslados y ubicación.');
        }
        return $nuevo;
    }
}
