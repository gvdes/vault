<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Ctx;

/**
 * Estado «de sesión» de las reglas de compras. Equivale a los `set_config('cmp.sistema' | 'cmp.comentario' | 'cmp.usuario', ..., true)`
 * que usaban las funciones SECURITY DEFINER de Postgres para hablar con los triggers:
 *   - sistema:    la operación la hace una RPC que ya validó por su cuenta (liga por token, confirmación del solicitante): los guards
 *                 no exigen rol ni columnas por rol (igual que `cmp.sistema = '1'`).
 *   - comentario: motivo/comentario que el guard de cmp_requisiciones sella en cmp_historial al cambiar el estado (`cmp.comentario`).
 *   - usuario:    nombre de quien opera cuando no hay sesión de usuario (`cmp.usuario`); si está vacío se usa el de la sesión.
 * Es estado de PROCESO (PHP atiende una petición por proceso) y SIEMPRE se debe usar con Sesion::con(), que lo restaura en `finally`
 * aunque la RPC falle (en Postgres lo restauraba el rollback de la transacción).
 */
final class Sesion
{
    public static bool $sistema = false;
    public static string $comentario = '';
    public static string $usuario = '';

    /**
     * @template T
     * @param array{sistema?:bool,comentario?:string,usuario?:string} $valores
     * @param callable():T $fn
     * @return T
     */
    public static function con(array $valores, callable $fn): mixed
    {
        $previo = [self::$sistema, self::$comentario, self::$usuario];
        if (array_key_exists('sistema', $valores)) {
            self::$sistema = (bool) $valores['sistema'];
        }
        if (array_key_exists('comentario', $valores)) {
            self::$comentario = (string) $valores['comentario'];
        }
        if (array_key_exists('usuario', $valores)) {
            self::$usuario = (string) $valores['usuario'];
        }
        try {
            return $fn();
        } finally {
            [self::$sistema, self::$comentario, self::$usuario] = $previo;
        }
    }

    /** Equivale a `perform set_config('cmp.comentario', ..., true)` dentro de un Sesion::con(). */
    public static function comentario(string $c): void
    {
        self::$comentario = $c;
    }

    /** Equivale a cmp_usuario_actual(): `cmp.usuario`, o el nombre de la sesión, o «sistema». */
    public static function usuarioActual(Ctx $ctx): string
    {
        if (trim(self::$usuario) !== '') {
            return self::$usuario;
        }
        if ($ctx->actorId !== null && trim((string) $ctx->actorNombre) !== '') {
            return (string) $ctx->actorNombre;
        }
        return 'sistema';
    }

    /** Solo pruebas: deja el estado limpio. */
    public static function reiniciar(): void
    {
        self::$sistema = false;
        self::$comentario = '';
        self::$usuario = '';
    }
}
