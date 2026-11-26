<?php
declare(strict_types=1);

namespace Dga\Guards;

use Dga\Ctx;

/** Implementación vacía de TableGuard: extienda y sobrescriba solo lo que necesite. */
abstract class BaseGuard implements TableGuard
{
    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        return $nuevo;
    }

    public function afterWrite(Ctx $ctx, string $op, ?array $viejo, array $nuevo): void
    {
    }
}
