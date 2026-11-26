<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Domain\Compras\Datos;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Equivale a cmp_participantes_guard (022): los roles que aprueban o mueven dinero (finanzas, tesoreria, cuentas_por_pagar, direccion, ceo, comprador)
 * y el tope de aprobación solo los asigna Dirección (admin). Los procesos sin sesión de usuario (CLI, cron) no tienen restricción.
 */
final class ParticipantesGuard extends BaseGuard
{
    private const CRITICOS = ['finanzas', 'tesoreria', 'cuentas_por_pagar', 'direccion', 'ceo', 'comprador'];

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $this->revisar($ctx, null, $fila);
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $this->revisar($ctx, $viejo, $nuevo);
        return $nuevo;
    }

    /** @param array<string,mixed>|null $viejo @param array<string,mixed> $nuevo */
    private function revisar(Ctx $ctx, ?array $viejo, array $nuevo): void
    {
        if ($ctx->actorId === null || $ctx->rol === 'admin') {
            return;
        }
        if (Datos::seCruzan($nuevo['roles'] ?? [], self::CRITICOS) || ($viejo !== null && Datos::seCruzan($viejo['roles'] ?? [], self::CRITICOS))) {
            throw ApiError::regla('Los roles de aprobación, tesorería, cuentas por pagar, dirección y compras solo los administra Dirección.');
        }
        $tope = $nuevo['tope_aprobacion'] ?? null;
        if (($viejo === null && $tope !== null) || ($viejo !== null && !Datos::iguales($tope, $viejo['tope_aprobacion'] ?? null))) {
            throw ApiError::regla('El tope de aprobación solo lo asigna Dirección.');
        }
    }
}
