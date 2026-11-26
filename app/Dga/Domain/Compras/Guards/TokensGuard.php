<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Domain\Compras\Datos;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/** Equivale a cmp_tokens_antes_update: de un token solo se puede estampar `usado_at`, y una sola vez. */
final class TokensGuard extends BaseGuard
{
    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if (Datos::difiere($nuevo, $viejo, ['usado_at']) || ($viejo['usado_at'] ?? null) !== null) {
            throw ApiError::regla('Los tokens de aprobación no se modifican.');
        }
        return $nuevo;
    }
}
