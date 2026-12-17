<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Domain\Compras\Datos;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Equivale a cmp_participantes_guard (022): los roles que aprueban o mueven dinero (finanzas, tesoreria, cuentas_por_pagar, direccion, ceo, comprador)
 * y el tope de aprobación solo los asigna Dirección (admin). Adquisiciones solo administra a los solicitantes (roles exactamente ['solicitante']).
 * Mantenimiento (Fase 1 «solo inventario») solo administra a los COLABORADORES: participantes cuyos roles son [] o ['solicitante'] (nuevos y viejos), para
 * poder asignarles equipos; nunca roles críticos ni de otro tipo ni tope.
 * Los procesos sin sesión de usuario (CLI, cron) no tienen restricción.
 * La baja de una persona con equipos sin devolver la bloquea Dga\Domain\Inventario\ParticipantesBajaGuard.
 */
final class ParticipantesGuard extends BaseGuard
{
    private const CRITICOS = ['finanzas', 'tesoreria', 'cuentas_por_pagar', 'direccion', 'ceo', 'comprador'];

    /** Contrato con el front (access.js / directorioUtils.js) y con t37: no cambiar el texto sin cambiarlo allí. */
    public const MSG_MANTENIMIENTO_SOLO_COLABORADORES = 'Mantenimiento solo administra a colaboradores y solicitantes (sin otros roles de proceso); los demás perfiles los administra Dirección, Talento o Soporte.';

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

    /** ¿Es un colaborador? Sin roles ([]) o exactamente ['solicitante'] (ni ningún otro rol). */
    private static function soloColaborador(mixed $roles): bool
    {
        if ($roles === null) {
            return true;   // alta sin indicar roles: queda [] (valor por omisión de la columna)
        }
        if (!is_array($roles)) {
            return false;
        }
        $u = array_values(array_unique(array_map('strval', $roles)));
        return $u === [] || $u === ['solicitante'];
    }

    /** ¿Los roles son exactamente ['solicitante']? (ni otros roles, ni vacío, ni repetido con otro). */
    private static function soloSolicitante(mixed $roles): bool
    {
        return is_array($roles) && array_values(array_unique(array_map('strval', $roles))) === ['solicitante'];
    }

    /** @param array<string,mixed>|null $viejo @param array<string,mixed> $nuevo */
    private function revisar(Ctx $ctx, ?array $viejo, array $nuevo): void
    {
        if ($ctx->actorId === null || $ctx->rol === 'admin') {
            return;
        }
        // Adquisiciones solo administra solicitantes (líderes de área): los roles NUEVOS y los VIEJOS deben ser exactamente ['solicitante'].
        // Así no toca a quien tenga cualquier otro rol (ni vacío), ni puede asignar otro rol. Nombre, correo, área, ubicación, puesto y activo sí.
        if ($ctx->rol === 'adquisiciones'
            && (!self::soloSolicitante($nuevo['roles'] ?? null) || ($viejo !== null && !self::soloSolicitante($viejo['roles'] ?? null)))) {
            throw ApiError::regla('Adquisiciones solo administra a los solicitantes (líderes de área); los demás perfiles los administra Dirección, Talento o Soporte.');
        }
        // Mantenimiento solo administra colaboradores (roles [] o ['solicitante']), nuevos y viejos.
        if ($ctx->rol === 'mantenimiento'
            && (!self::soloColaborador($nuevo['roles'] ?? null) || ($viejo !== null && !self::soloColaborador($viejo['roles'] ?? null)))) {
            throw ApiError::regla(self::MSG_MANTENIMIENTO_SOLO_COLABORADORES);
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
