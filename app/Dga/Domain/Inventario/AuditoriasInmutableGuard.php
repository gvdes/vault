<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/** inv_auditorias_inmutable (015:55), BEFORE UPDATE: una auditoría cerrada ('completada') no se modifica ni se reabre. */
final class AuditoriasInmutableGuard extends BaseGuard
{
    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if (($viejo['estado'] ?? null) === 'completada') {
            throw ApiError::regla('La auditoría está cerrada: es inmutable, no puede modificarse ni reabrirse.');
        }
        return $nuevo;
    }
}
