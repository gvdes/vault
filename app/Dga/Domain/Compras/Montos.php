<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Db;
use Dga\Support\Dec;

/**
 * Dinero de las cotizaciones (cmp_subtotal_cotizacion, cmp_monto_cotizacion, cmp_monto_elegido). Los cálculos se hacen en SQL con
 * DECIMAL exacto (nunca con float) y se redondean a centavos como el `round(numeric, 2)` de Postgres (mitad hacia afuera):
 *   total comparable = (Σ precio unitario × cantidad − descuento + flete) × (1 + IVA si iva_incluido = 0)
 * La tasa de IVA vive en cmp_config «iva_pct» (16 por omisión). Misma fórmula que totalComparableDe() del front.
 */
final class Montos
{
    /** Σ precio × cantidad de las partidas con precio, como texto decimal; null si la cotización aún no tiene ningún precio. */
    public static function subtotalTexto(Db $db, string $cotizacionId): ?string
    {
        $v = $db->valor(
            'SELECT SUM(i.precio_unitario * p.cantidad) FROM cmp_cotizacion_items i JOIN cmp_partidas p ON p.id = i.partida_id WHERE i.cotizacion_id = ?',
            [$cotizacionId]
        );
        return $v === null ? null : (string) $v;
    }

    public static function subtotal(Db $db, string $cotizacionId): ?float
    {
        $t = self::subtotalTexto($db, $cotizacionId);
        return $t === null ? null : (float) $t;
    }

    /** Total comparable de una cotización (0 si no existe o no tiene precios), redondeado a centavos. */
    public static function cotizacion(Db $db, string $cotizacionId): float
    {
        $iva = Cfg::numTexto($db, 'iva_pct', '16') ?? '16';
        $v = $db->valor(
            'SELECT ROUND((GREATEST(s.sub - c.descuento_monto, 0) + c.flete) * IF(c.iva_incluido = 1, 1, 1 + CAST(? AS DECIMAL(12,6)) / 100), 2) '
            . 'FROM cmp_cotizaciones c JOIN (SELECT i.cotizacion_id AS cid, SUM(i.precio_unitario * p.cantidad) AS sub '
            . 'FROM cmp_cotizacion_items i JOIN cmp_partidas p ON p.id = i.partida_id WHERE i.cotizacion_id = ? GROUP BY i.cotizacion_id) s ON s.cid = c.id '
            . 'WHERE c.id = ?',
            [$iva, $cotizacionId, $cotizacionId]
        );
        return $v === null ? 0.0 : round((float) $v, 2);
    }

    /** Monto de la cotización elegida y activa del folio (el mayor si hubiera más de una); 0 si no hay. */
    public static function elegido(Db $db, string $folio): float
    {
        $max = 0.0;
        foreach ($db->todos('SELECT id FROM cmp_cotizaciones WHERE folio = ? AND elegida = 1 AND activo = 1', [$folio]) as $c) {
            $m = self::cotizacion($db, (string) $c['id']);
            if (Dec::cmp($m, $max, 2) > 0) {
                $max = $m;
            }
        }
        return $max;
    }

    /** Lo realmente comprado: Σ cantidad_comprada × costo_unitario_real del folio. */
    public static function comprado(Db $db, string $folio): float
    {
        $v = $db->valor('SELECT COALESCE(SUM(cantidad_comprada * costo_unitario_real), 0) FROM cmp_compras WHERE folio = ?', [$folio]);
        return round((float) $v, 2);
    }

    /** to_char(x, 'FM999,999,990.00'). */
    public static function moneda(float|int|string|null $x): string
    {
        return number_format((float) ($x ?? 0), 2, '.', ',');
    }
}
