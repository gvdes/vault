<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * cmp_cotizaciones: el bloqueo de siempre (BloqueoGuard: solo se tocan mientras la requisición está en «recibida» o «en_cotizacion») MÁS
 * las reglas del REGISTRO DE COMPRA MENOR (es_registro = 1: compra por debajo de cmp_config.umbral_sin_cotizacion que no pide cotización,
 * solo el registro del proveedor y el precio de cada partida):
 *   - una sola cotización de registro ACTIVA por requisición;
 *   - el registro es EXCLUYENTE: no convive con cotizaciones normales activas (ni al revés). Para cambiar de una a otra, se descarta
 *     (activo = 0) la que estorba: nada se borra.
 * Que el monto sea menor al umbral lo exige Reglas::requisitosEstado al pasar a «en_autorizacion» (el precio se captura después de crear
 * la cotización, así que aquí todavía no se puede juzgar).
 * Quién puede escribir es_registro lo decide la política de la tabla (config/dga_politicas.php): solo admin y adquisiciones.
 */
final class CotizacionesGuard extends BaseGuard
{
    private readonly BloqueoGuard $bloqueo;

    public function __construct()
    {
        $this->bloqueo = new BloqueoGuard('cmp_cotizaciones');
    }

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $fila = $this->bloqueo->beforeInsert($ctx, $fila);
        $this->revisarRegistro($ctx, $fila);
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $nuevo = $this->bloqueo->beforeUpdate($ctx, $viejo, $nuevo);
        $this->revisarRegistro($ctx, $nuevo);
        return $nuevo;
    }

    /** @param array<string,mixed> $fila */
    private function revisarRegistro(Ctx $ctx, array $fila): void
    {
        // Una cotización descartada no cuenta: puede quedar en cualquier combinación.
        if (!self::verdad($fila['activo'] ?? true)) {
            return;
        }
        $folio = (string) ($fila['folio'] ?? '');
        $id = (string) ($fila['id'] ?? '');
        $db = $ctx->db;
        // Serializa las altas simultáneas de la misma requisición (dos registros a la vez no se pisan).
        $db->valor('SELECT folio FROM cmp_requisiciones WHERE folio = ? FOR UPDATE', [$folio]);
        $esRegistro = self::verdad($fila['es_registro'] ?? false);
        $otrosRegistros = (int) $db->valor('SELECT COUNT(*) FROM cmp_cotizaciones WHERE folio = ? AND activo = 1 AND es_registro = 1 AND id <> ?', [$folio, $id]);
        $otrasNormales = (int) $db->valor('SELECT COUNT(*) FROM cmp_cotizaciones WHERE folio = ? AND activo = 1 AND es_registro = 0 AND id <> ?', [$folio, $id]);
        if ($esRegistro) {
            if ($otrosRegistros > 0) {
                throw ApiError::regla('Esta requisición ya tiene un registro de compra menor (solo registro): solo puede haber uno. Descarta el anterior si necesitas capturar otro.');
            }
            if ($otrasNormales > 0) {
                throw ApiError::regla('Esta requisición ya tiene cotizaciones completas: un registro de compra menor (solo registro) no se mezcla con ellas. Descártalas primero o captura una cotización más.');
            }
        } elseif ($otrosRegistros > 0) {
            throw ApiError::regla('Esta requisición está registrada como compra menor (solo registro), que no se mezcla con cotizaciones completas. Descarta el registro primero si quieres cotizar.');
        }
    }

    private static function verdad(mixed $v): bool
    {
        return $v === true || $v === 1 || $v === '1';
    }
}
