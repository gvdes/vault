<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Ctx;
use Dga\Domain\Compras\Reglas;
use Dga\Domain\Compras\Sesion;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Movimientos de dinero (cmp_dinero, solo se agregan): el CANAL de pago lo fija la forma de pago de la requisición.
 *   - entrega_efectivo -> solo requisiciones de EFECTIVO (Tesorería);
 *   - transferencia    -> solo requisiciones de TRANSFERENCIA (Cuentas por pagar);
 *   - pago_tarjeta     -> solo requisiciones de TARJETA (Cuentas por pagar): referencia = últimos 4 dígitos (nunca el número completo).
 * Quién puede insertar cada tipo lo decide la política de la tabla (config/dga_politicas.php); aquí, la coherencia con la compra y los
 * datos mínimos del pago: `referencia` (folio de la transferencia o últimos 4 dígitos de la tarjeta) y comprobante (`archivo_url`) son
 * OBLIGATORIOS en transferencia y pago_tarjeta; la fecha del pago es `fecha`.
 */
final class DineroGuard extends BaseGuard
{
    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $tipo = (string) ($fila['tipo'] ?? '');
        if (!in_array($tipo, ['entrega_efectivo', 'transferencia', 'pago_tarjeta'], true)) {
            return $fila;
        }
        $forma = $ctx->db->valor('SELECT forma_pago FROM cmp_requisiciones WHERE folio = ?', [(string) ($fila['folio'] ?? '')]);
        if ($forma === null) {
            return $fila;   // la llave foránea responde «la requisición no existe»
        }
        $esperado = Reglas::tipoDePago((string) $forma);
        if ($tipo !== $esperado) {
            throw ApiError::regla(match ((string) $forma) {
                'efectivo' => 'Esta compra se paga en efectivo: Tesorería registra la entrega de efectivo (no una transferencia ni un pago con tarjeta).',
                'transferencia' => 'Esta compra se paga por transferencia: Cuentas por pagar registra la transferencia (no una entrega de efectivo ni un pago con tarjeta).',
                default => 'Esta compra se paga con tarjeta: Cuentas por pagar registra el pago con tarjeta (no una entrega de efectivo ni una transferencia).',
            });
        }
        if ($tipo === 'entrega_efectivo') {
            return $fila;
        }

        // Transferencia y tarjeta: referencia y comprobante obligatorios (lo que permite conciliar el pago con el banco o el estado de cuenta).
        $ref = trim((string) ($fila['referencia'] ?? ''));
        if ($ref === '') {
            throw ApiError::regla($tipo === 'pago_tarjeta'
                ? 'Captura los últimos 4 dígitos de la tarjeta con la que se pagó.'
                : 'Captura la referencia de la transferencia (folio, clave de rastreo o número de operación).');
        }
        $fila['referencia'] = $ref;
        if ($tipo === 'pago_tarjeta') {
            // Nunca se guarda el número completo de una tarjeta (ni en la referencia ni en las notas ni en ningún otro texto).
            if (preg_match('/^[0-9]{4}$/', $ref) !== 1) {
                throw ApiError::regla('Para pagos con tarjeta registra solo los últimos 4 dígitos.');
            }
            foreach (['notas', 'receptor', 'familia_gasto'] as $c) {
                if (isset($fila[$c]) && self::traeNumeroDeTarjeta((string) $fila[$c])) {
                    throw ApiError::regla('Parece que capturaste un número de tarjeta completo: guarda solo los últimos 4 dígitos (en la referencia). Quita ese número.');
                }
            }
        }
        if (trim((string) ($fila['archivo_url'] ?? '')) === '') {
            throw ApiError::regla('Adjunta el comprobante del pago (captura del banco, estado de cuenta o voucher).');
        }
        // Al registrar el pago, quien lo hizo queda en `registrado_por` (nombre de la sesión) salvo que ya venga uno.
        if (!isset($fila['registrado_por']) || trim((string) $fila['registrado_por']) === '') {
            $fila['registrado_por'] = Sesion::usuarioActual($ctx);
        }
        return $fila;
    }

    /** ¿El texto trae una secuencia de 13 a 19 dígitos (con espacios o guiones) que pase la suma de verificación de Luhn? */
    private static function traeNumeroDeTarjeta(string $texto): bool
    {
        if (preg_match_all('/(?<![0-9])[0-9](?:[ -]?[0-9]){12,18}(?![0-9])/', $texto, $m) < 1) {
            return false;
        }
        foreach ($m[0] as $candidato) {
            $d = (string) preg_replace('/[^0-9]/', '', $candidato);
            $suma = 0;
            $doble = false;
            for ($i = strlen($d) - 1; $i >= 0; $i--) {
                $n = (int) $d[$i];
                if ($doble) {
                    $n *= 2;
                    $n = $n > 9 ? $n - 9 : $n;
                }
                $suma += $n;
                $doble = !$doble;
            }
            if ($suma % 10 === 0) {
                return true;
            }
        }
        return false;
    }
}
