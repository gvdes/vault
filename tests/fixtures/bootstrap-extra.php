<?php
declare(strict_types=1);

/**
 * Extensión de PRUEBA (la carga el harness con dga.bootstrap_extra (DgaServiceProvider)): registra un guard sobre inv_proveedores para verificar
 * el mecanismo TableGuard (before/after, modificación de la fila, rechazo con ApiError, escritura en otra tabla con Writer).
 * Es también el patrón que seguirán app/Dga/Domain/Inventario/registro.php y app/Dga/Domain/Compras/registro.php.
 */

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Guards\Guards;
use Dga\Writer;

final class GuardProveedorPrueba extends BaseGuard
{
    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        if (($fila['nombre'] ?? '') === 'PROHIBIDO') {
            throw ApiError::regla('El nombre PROHIBIDO no está permitido (guard de prueba).');
        }
        if (str_starts_with((string) ($fila['nombre'] ?? ''), 'auto-')) {
            $fila['notas'] = 'puesto por el guard';
        }
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if (($nuevo['nombre'] ?? '') === 'NUEVO-PROHIBIDO') {
            throw ApiError::regla('No se puede renombrar al proveedor a «NUEVO-PROHIBIDO» (guard de prueba).');
        }
        if (($viejo['activo'] ?? true) === true && ($nuevo['activo'] ?? true) === false && trim((string) ($nuevo['notas'] ?? '')) === '') {
            throw ApiError::regla('Para desactivar un proveedor escriba un motivo en notas (guard de prueba).');
        }
        return $nuevo;
    }

    public function afterWrite(Ctx $ctx, string $op, ?array $viejo, array $nuevo): void
    {
        Writer::insertar($ctx, 'inv_auditoria', [
            'id' => 'g-' . $nuevo['id'] . '-' . $op . '-' . bin2hex(random_bytes(3)),
            'accion' => 'guard_' . $op,
            'entidad' => 'inv_proveedores',
            'entidad_id' => $nuevo['id'],
            'usuario' => $ctx->actorNombre,
            // variables de sesión de auditoría tal como las verían los triggers de la BD
            'detalle' => json_encode($ctx->db->uno('SELECT @actor_id AS id, @actor_nombre AS nombre, @actor_rol AS rol, @actor_via AS via')),
        ]);
    }
}

Guards::registrar('inv_proveedores', new GuardProveedorPrueba());
