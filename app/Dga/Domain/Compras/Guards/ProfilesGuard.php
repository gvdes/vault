<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Domain\Compras\Datos;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Equivale a profiles_participante_guard (022): solo Dirección (admin), o un proceso sin sesión de usuario (CLI php artisan dga:usuario),
 * liga un usuario con su participante del directorio (profiles.participante_id). Segunda barrera por columna: la política de
 * profiles ya limita el UPDATE a admin.
 */
final class ProfilesGuard extends BaseGuard
{
    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        if ($ctx->actorId !== null && $ctx->rol !== 'admin' && ($fila['participante_id'] ?? null) !== null) {
            throw ApiError::regla('Solo Dirección liga un usuario con su aprobador del directorio (profiles.participante_id).');
        }
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if ($ctx->actorId !== null && $ctx->rol !== 'admin' && !Datos::iguales($nuevo['participante_id'] ?? null, $viejo['participante_id'] ?? null)) {
            throw ApiError::regla('Solo Dirección liga un usuario con su aprobador del directorio (profiles.participante_id).');
        }
        return $nuevo;
    }
}
