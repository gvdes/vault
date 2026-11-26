<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * inv_auditoria_items_inmutable (015:73), BEFORE INSERT/UPDATE: los renglones de una auditoría cerrada no se agregan ni se
 * modifican (ni se pueden mover a otra auditoría cerrada).
 */
final class AuditoriaItemsInmutableGuard extends BaseGuard
{
    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $this->exigirAbierta($ctx, $fila['auditoria_id'] ?? null, 'La auditoría está cerrada: no se pueden agregar ni modificar artículos.');
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $this->exigirAbierta($ctx, $viejo['auditoria_id'] ?? null, 'La auditoría está cerrada: sus artículos son inmutables.');
        $this->exigirAbierta($ctx, $nuevo['auditoria_id'] ?? null, 'La auditoría está cerrada: no se pueden agregar ni modificar artículos.');
        return $nuevo;
    }

    private function exigirAbierta(Ctx $ctx, mixed $auditoriaId, string $mensaje): void
    {
        if (!is_string($auditoriaId)) {
            return;
        }
        if ($ctx->db->valor('SELECT estado FROM inv_auditorias WHERE id = ?', [$auditoriaId]) === 'completada') {
            throw ApiError::regla($mensaje);
        }
    }
}
