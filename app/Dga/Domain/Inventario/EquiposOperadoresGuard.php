<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * inv_equipos_guard_operadores (010:232), BEFORE UPDATE. Los operadores (capturista = Sistemas, mantenimiento) pueden dar de alta,
 * asignar y mover, pero NO cambiar los datos de compra / identidad de un equipo ya registrado: eso solo lo hacen Dirección
 * (admin) o Adquisiciones. Cualquier otro rol que llegue a escribir (admin, adquisiciones, sistema/cron) no se restringe aquí.
 */
final class EquiposOperadoresGuard extends BaseGuard
{
    /** Columnas de compra/identidad que los operadores no pueden modificar (mismas que el trigger). */
    public const COLUMNAS = [
        'familia_id', 'modelo', 'marca', 'numero_serie', 'foto_url', 'proveedor', 'fecha_compra',
        'numero_factura', 'costo_total', 'factura_url', 'garantia_meses', 'qr_code', 'compra_ref',
    ];

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if ($ctx->tieneRol('capturista', 'mantenimiento') && Comparar::algunaDistinta(self::COLUMNAS, $viejo, $nuevo)) {
            throw ApiError::regla('Los datos de compra (modelo, serie, proveedor, factura, costo…) solo cambian por Dirección o Adquisiciones; tú puedes asignar ubicación, usuario, estado y notas.');
        }
        return $nuevo;
    }
}
