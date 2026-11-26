<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Ctx;
use Dga\Db;
use Dga\Support\Dec;

/**
 * Elegibilidad de aprobadores de Finanzas con TOPE de aprobación (migración 022):
 *   cmp_tope_cubre, cmp_participante_elegible, cmp_hay_aprobador_elegible, cmp_usuario_puede_aprobar, cmp_aprobacion_valida.
 * Un aprobador es ELEGIBLE para un monto M si está activo, tiene el rol `finanzas` y (`tope_aprobacion` es NULL o M <= tope, inclusive).
 */
final class Aprobadores
{
    /** ¿Un tope cubre un monto? NULL = sin tope. Inclusivo: 10,000.00 sí, 10,000.01 no (con tope 10,000). */
    public static function topeCubre(float|int|string|null $tope, float|int|string|null $monto): bool
    {
        return $tope === null || Dec::cmp($monto ?? 0, $tope, 2) <= 0;
    }

    /** ¿El participante es aprobador ELEGIBLE para ese monto? */
    public static function participanteElegible(Db $db, ?string $id, float $monto): bool
    {
        if ($id === null || $id === '') {
            return false;
        }
        $f = $db->uno("SELECT tope_aprobacion FROM cmp_participantes WHERE id = ? AND activo = 1 AND JSON_CONTAINS(roles, '\"finanzas\"')", [$id]);
        return $f !== null && self::topeCubre($f['tope_aprobacion'], $monto);
    }

    /** ¿Existe al menos un aprobador elegible para ese monto? */
    public static function hayElegible(Db $db, float $monto): bool
    {
        foreach ($db->todos("SELECT tope_aprobacion FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"finanzas\"')") as $p) {
            if (self::topeCubre($p['tope_aprobacion'], $monto)) {
                return true;
            }
        }
        return false;
    }

    /** ¿El usuario con sesión puede decidir una compra de ese monto? (rol finanzas + ligado a un participante elegible; sin liga: NO) */
    public static function usuarioPuedeAprobar(Ctx $ctx, float $monto): bool
    {
        if ($ctx->actorId === null || $ctx->rol !== 'finanzas') {
            return false;
        }
        $pid = $ctx->db->valor('SELECT participante_id FROM profiles WHERE id = ?', [$ctx->actorId]);
        return self::participanteElegible($ctx->db, $pid !== null ? (string) $pid : null, $monto);
    }

    /**
     * ¿La aprobación registrada cuenta? El aprobador (identificado por su correo) debe seguir siendo elegible para el monto vigente.
     * Compatibilidad: una aprobación hecha en la app ANTES de 022 (vía 'app' y sin correo) cuenta.
     */
    public static function aprobacionValida(Db $db, ?string $correo, ?string $via, float $monto): bool
    {
        if ($correo === null || trim($correo) === '') {
            return $via === 'app';
        }
        $f = $db->uno("SELECT tope_aprobacion FROM cmp_participantes WHERE correo = ? AND activo = 1 AND JSON_CONTAINS(roles, '\"finanzas\"')", [$correo]);
        return $f !== null && self::topeCubre($f['tope_aprobacion'], $monto);
    }
}
