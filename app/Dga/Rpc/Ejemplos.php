<?php
declare(strict_types=1);

namespace Dga\Rpc;

use Dga\Clock;
use Dga\Ctx;
use Dga\Writer;

/**
 * RPC de ejemplo (solo se registran si la config trae rpc.ejemplos = true; el harness de pruebas lo activa).
 * Sirven de plantilla para las fases B y para probar el mecanismo (público / por rol / transacción / Writer).
 */
final class Ejemplos
{
    public static function registrar(): void
    {
        // Pública: sin sesión. Devuelve la forma de un `returns jsonb`.
        Rpc::registrar('ejemplo_eco', static function (Ctx $ctx, Params $p): array {
            return [
                'mensaje' => $p->texto('p_mensaje', true, null, 200),
                'suma' => $p->numero('p_a', false, 0.0) + $p->numero('p_b', false, 0.0),
                'actor' => $ctx->actorNombre,
                'rol' => $ctx->rol,
                'ahora' => Clock::iso(),
            ];
        }, ['publico' => true]);

        // Solo admin: escribe con Writer (guards + bitácora) dentro de la transacción de la RPC.
        Rpc::registrar('ejemplo_crear_proveedor', static function (Ctx $ctx, Params $p): array {
            $fila = Writer::insertar($ctx, 'inv_proveedores', [
                'id' => $p->texto('p_id', true, null, 64),
                'nombre' => $p->texto('p_nombre', true, null, 255),
            ]);
            if ($p->booleano('p_fallar', false)) {
                throw \Dga\Errors\ApiError::regla('Falla provocada: la transacción de la RPC se revierte completa.');
            }
            return ['id' => $fila['id'], 'activo' => $fila['activo']];
        }, ['roles' => ['admin']]);

        // Muestra las variables de sesión de auditoría que fija la API (@actor_*) tal como las verían los triggers de la BD.
        Rpc::registrar('ejemplo_actor_bd', static function (Ctx $ctx, Params $p): array {
            $f = $ctx->db->uno('SELECT @actor_id AS actor_id, @actor_nombre AS actor_nombre, @actor_rol AS actor_rol, @actor_via AS actor_via');
            return $f ?? [];
        }, ['publico' => true]);

        // Devuelve null (como una función `void`).
        Rpc::registrar('ejemplo_vacia', static fn (Ctx $ctx, Params $p) => null, ['roles' => ['admin', 'capturista']]);
    }
}
