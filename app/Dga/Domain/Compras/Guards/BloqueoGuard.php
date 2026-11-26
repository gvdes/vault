<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Equivale a cmp_bloquear_si_autorizada() (triggers cmp_partidas_bloqueo, cmp_cotizaciones_bloqueo, cmp_cotizacion_items_bloqueo):
 * partidas, cotizaciones y precios solo se pueden tocar (insertar o modificar) mientras la requisición está en «recibida» o
 * «en_cotizacion». Al salir de cotización quedan congeladas. Nada se borra (descartar = activo false, mientras se cotiza).
 */
final class BloqueoGuard extends BaseGuard
{
    public function __construct(private readonly string $tabla)
    {
    }

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $this->revisar($ctx, $fila);
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $this->revisar($ctx, $nuevo);
        return $nuevo;
    }

    /** @param array<string,mixed> $fila */
    private function revisar(Ctx $ctx, array $fila): void
    {
        if ($this->tabla === 'cmp_cotizacion_items') {
            $v = $ctx->db->valor('SELECT folio FROM cmp_cotizaciones WHERE id = ?', [(string) ($fila['cotizacion_id'] ?? '')]);
            $folio = $v === null ? null : (string) $v;
        } else {
            $folio = isset($fila['folio']) ? (string) $fila['folio'] : null;
        }
        $estado = $folio === null ? null : $ctx->db->valor('SELECT estado FROM cmp_requisiciones WHERE folio = ?', [$folio]);
        if ($estado === null) {
            throw ApiError::regla('Requisición ' . ($folio ?? '<NULL>') . ' no encontrada.');
        }
        if (!in_array($estado, ['recibida', 'en_cotizacion'], true)) {
            throw ApiError::regla("La requisición $folio ya no admite cambios en partidas ni cotizaciones (estado: $estado).");
        }
    }
}
