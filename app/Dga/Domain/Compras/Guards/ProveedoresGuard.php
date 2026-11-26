<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Clock;
use Dga\Ctx;
use Dga\Domain\Compras\Datos;
use Dga\Domain\Compras\Proveedores;
use Dga\Domain\Compras\Sesion;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Support\Ids;

/**
 * Catálogo de proveedores (cmp_proveedores): control de A QUIÉN y CON QUÉ CUENTA se paga.
 *   - Formato: RFC (12/13 caracteres), CLABE de 18 dígitos con dígito verificador, CP de 5 dígitos; mayúsculas y sin espacios.
 *   - Obligatoriedad por tipo y forma de pago: remisión (efectivo) solo pide el nombre comercial; factura pide razón social, RFC, dirección
 *     fiscal y CP, y la CLABE si se paga por transferencia.
 *   - RFC único (un proveedor se REUTILIZA, no se duplica). Baja = activo 0 con motivo obligatorio (nada se borra).
 *   - Separación de funciones: Adquisiciones (quien compra) NO cambia razón social, RFC, CLABE, tipo, forma de pago ni la baja de un
 *     proveedor que ya existe; lo corrige Cuentas por pagar, Finanzas o Dirección. (La política de columnas es la segunda barrera.)
 * Los cambios quedan en la bitácora inmutable con el antes y el después de cada columna (Writer), CLABE y RFC incluidos.
 */
final class ProveedoresGuard extends BaseGuard
{
    /** Columnas que Adquisiciones no puede cambiar en un proveedor ya registrado (lo fiscal/bancario, el tipo y la baja). */
    private const RESERVADAS_A_PAGOS = ['razon_social', 'rfc', 'clabe', 'tipo', 'forma_pago', 'activo', 'motivo_baja'];

    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $fila = $this->normalizar($fila);
        if (!isset($fila['id']) || trim((string) $fila['id']) === '') {
            $fila['id'] = 'prv-' . Ids::nuevo();
        }
        if (($fila['tipo'] ?? null) === 'remision' && ($fila['forma_pago'] ?? null) === null) {
            $fila['forma_pago'] = 'efectivo';   // una remisión siempre se paga en efectivo
        }
        $this->validar($fila, true);
        $this->exigirRfcUnico($ctx, $fila, null);
        $this->exigirBaja($fila);
        $ahora = Clock::iso();
        $quien = Sesion::usuarioActual($ctx);
        $fila['created_at'] = $ahora;
        $fila['updated_at'] = $ahora;
        $fila['creado_por'] = $quien;
        $fila['actualizado_por'] = $quien;
        return $fila;
    }

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if (!Datos::iguales($nuevo['created_at'] ?? null, $viejo['created_at'] ?? null) || !Datos::iguales($nuevo['creado_por'] ?? null, $viejo['creado_por'] ?? null)) {
            throw ApiError::regla('No se pueden modificar la fecha de alta ni quién registró al proveedor.');
        }
        $nuevo = $this->normalizar($nuevo);
        if (!Sesion::$sistema && $ctx->rol === 'adquisiciones' && Datos::difiere($nuevo, $viejo, array_diff(array_keys($nuevo + $viejo), self::RESERVADAS_A_PAGOS))) {
            throw ApiError::regla('Adquisiciones no cambia la razón social, el RFC, la CLABE, el tipo ni la baja de un proveedor ya registrado (quien compra no decide a quién se le paga): pide la corrección a Cuentas por pagar o a Finanzas.');
        }
        $this->validar($nuevo, Datos::difiere($nuevo, $viejo, ['nombre_comercial', 'notas', 'updated_at', 'actualizado_por', 'motivo_baja', 'activo']));
        if (!Datos::iguales($nuevo['rfc'] ?? null, $viejo['rfc'] ?? null)) {
            $this->exigirRfcUnico($ctx, $nuevo, (string) $viejo['id']);
        }
        $this->exigirBaja($nuevo);
        if (($nuevo['activo'] ?? true) === true) {
            $nuevo['motivo_baja'] = null;   // reactivado: el motivo de la baja queda en la bitácora
        }
        $nuevo['updated_at'] = Clock::iso();
        $nuevo['actualizado_por'] = Sesion::usuarioActual($ctx);
        return $nuevo;
    }

    /**
     * Texto recortado, vacío -> null, RFC en mayúsculas sin espacios y CLABE solo con dígitos.
     * @param array<string,mixed> $f
     * @return array<string,mixed>
     */
    private function normalizar(array $f): array
    {
        foreach (['nombre_comercial', 'razon_social', 'direccion_fiscal', 'cp', 'motivo_baja', 'notas'] as $c) {
            if (array_key_exists($c, $f) && is_string($f[$c])) {
                $t = trim($f[$c]);
                $f[$c] = $t === '' ? null : $t;
            }
        }
        if (array_key_exists('rfc', $f)) {
            $f['rfc'] = Proveedores::normalizarRfc($f['rfc']);
        }
        if (array_key_exists('clabe', $f)) {
            $f['clabe'] = Proveedores::normalizarClabe($f['clabe']);
        }
        return $f;
    }

    /**
     * Formato de lo capturado y, con $completo, que no falte ningún dato del tipo / forma de pago.
     * @param array<string,mixed> $f
     */
    private function validar(array $f, bool $completo): void
    {
        $nombre = (string) ($f['nombre_comercial'] ?? '');
        if ($nombre === '') {
            throw ApiError::regla('Captura el nombre comercial del proveedor.');
        }
        $tipo = $f['tipo'] ?? null;
        if (!in_array($tipo, Proveedores::TIPOS, true)) {
            throw ApiError::regla('Elige el tipo de proveedor: por remisión (efectivo) o con factura (transferencia o tarjeta).');
        }
        $forma = $f['forma_pago'] ?? null;
        if (!in_array($forma, Proveedores::FORMAS_PAGO, true)) {
            throw ApiError::regla($tipo === 'factura' ? 'Elige la forma de pago del proveedor con factura: transferencia o tarjeta.' : 'La forma de pago no es válida.');
        }
        if (!Proveedores::coherente($tipo, $forma)) {
            throw ApiError::regla($tipo === 'remision'
                ? 'Un proveedor por remisión se paga siempre en efectivo.'
                : 'Un proveedor con factura se paga por transferencia o con tarjeta, no en efectivo.');
        }
        if (($f['rfc'] ?? null) !== null && !Proveedores::rfcValido((string) $f['rfc'])) {
            throw ApiError::regla('El RFC no es válido: debe tener 12 o 13 caracteres (3 o 4 letras, 6 dígitos de fecha y 3 de homoclave), por ejemplo XAXX010101000.');
        }
        if (($f['clabe'] ?? null) !== null && !Proveedores::clabeValida((string) $f['clabe'])) {
            throw ApiError::regla('La CLABE no es válida: debe tener 18 dígitos y su dígito verificador correcto. Revisa que no falte ni sobre ningún número.');
        }
        if (($f['cp'] ?? null) !== null && !Proveedores::cpValido((string) $f['cp'])) {
            throw ApiError::regla('El código postal debe tener 5 dígitos.');
        }
        if ($completo) {
            $falta = Proveedores::faltantes($f, $forma);
            if ($falta !== []) {
                throw ApiError::regla('Faltan datos del proveedor «' . $nombre . '»: ' . implode(', ', $falta) . '.'
                    . ($tipo === 'factura' ? ' Un proveedor con factura necesita razón social, RFC, dirección fiscal y CP, y la CLABE si se le paga por transferencia.' : ''));
            }
        }
    }

    /** @param array<string,mixed> $f */
    private function exigirRfcUnico(Ctx $ctx, array $f, ?string $propioId): void
    {
        $rfc = $f['rfc'] ?? null;
        if ($rfc === null) {
            return;
        }
        $otro = $ctx->db->uno('SELECT id, nombre_comercial, activo FROM cmp_proveedores WHERE rfc = ?' . ($propioId !== null ? ' AND id <> ?' : '') . ' LIMIT 1', $propioId !== null ? [$rfc, $propioId] : [$rfc]);
        if ($otro !== null) {
            throw ApiError::conflicto('Ya existe un proveedor con el RFC ' . $rfc . ': «' . $otro['nombre_comercial'] . '»' . ((int) $otro['activo'] === 1 ? '' : ' (dado de baja)')
                . '. Búscalo en el catálogo y reutilízalo en lugar de registrarlo otra vez.', '23505');
        }
    }

    /**
     * Baja = activo 0 con motivo. @param array<string,mixed> $f
     */
    private function exigirBaja(array $f): void
    {
        if (($f['activo'] ?? true) === false && trim((string) ($f['motivo_baja'] ?? '')) === '') {
            throw ApiError::regla('Escribe el motivo de la baja del proveedor (es obligatorio: nada se borra, solo se da de baja con su motivo).');
        }
    }
}
