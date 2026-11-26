<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Db;

/**
 * Catálogo de proveedores (cmp_proveedores): validaciones de formato (RFC, CLABE con dígito verificador, CP), qué datos pide cada tipo de
 * proveedor / forma de pago y la compuerta para pedir la autorización. Las mismas reglas viven en el front (quasar-app/src/lib/compras):
 * el backend manda, el front las repite para mostrar el motivo antes de llamar al servidor.
 *
 *   tipo `remision` (se paga en EFECTIVO, Tesorería)  : solo el nombre comercial es obligatorio.
 *   tipo `factura`  (TRANSFERENCIA o TARJETA, Cuentas por pagar): razón social, RFC, dirección fiscal y CP; la CLABE solo si es transferencia.
 */
final class Proveedores
{
    public const MSG_REGISTRAR = 'Registra al proveedor elegido en el catálogo (razón social, RFC, dirección fiscal, CP y CLABE si es transferencia) antes de pedir la autorización.';

    public const TIPOS = ['remision', 'factura'];
    public const FORMAS_PAGO = ['efectivo', 'transferencia', 'tarjeta'];

    /** RFC de persona moral (12) o física (13); los genéricos XAXX010101000 y XEXX010101000 también cumplen el patrón. */
    private const PATRON_RFC = '/^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/u';

    /** Mayúsculas y sin espacios; vacío -> null. */
    public static function normalizarRfc(mixed $v): ?string
    {
        if ($v === null) {
            return null;
        }
        $t = mb_strtoupper((string) preg_replace('/\s+/u', '', (string) $v));
        return $t === '' ? null : $t;
    }

    /** Solo dígitos (se aceptan espacios o guiones al capturar); vacío -> null. */
    public static function normalizarClabe(mixed $v): ?string
    {
        if ($v === null) {
            return null;
        }
        $t = (string) preg_replace('/[\s-]+/u', '', (string) $v);
        return $t === '' ? null : $t;
    }

    public static function rfcValido(string $rfc): bool
    {
        return preg_match(self::PATRON_RFC, $rfc) === 1;
    }

    /** CLABE: 18 dígitos y dígito verificador (pesos 3,7,1 repetidos sobre los primeros 17; control = (10 − (Σ((d·p) mod 10) mod 10)) mod 10). */
    public static function clabeValida(string $clabe): bool
    {
        if (preg_match('/^[0-9]{18}$/', $clabe) !== 1) {
            return false;
        }
        $pesos = [3, 7, 1];
        $suma = 0;
        for ($i = 0; $i < 17; $i++) {
            $suma += (((int) $clabe[$i]) * $pesos[$i % 3]) % 10;
        }
        return ((10 - ($suma % 10)) % 10) === (int) $clabe[17];
    }

    public static function cpValido(string $cp): bool
    {
        return preg_match('/^[0-9]{5}$/', $cp) === 1;
    }

    /** ¿El tipo de proveedor admite esa forma de pago? remisión => efectivo; factura => transferencia o tarjeta. */
    public static function coherente(?string $tipo, ?string $formaPago): bool
    {
        return ($tipo === 'remision' && $formaPago === 'efectivo') || ($tipo === 'factura' && in_array($formaPago, ['transferencia', 'tarjeta'], true));
    }

    /** Rol/área que paga: efectivo -> tesoreria; transferencia o tarjeta -> cuentas_por_pagar. */
    public static function destino(?string $formaPago): string
    {
        return Reglas::areaDePago($formaPago);
    }

    public static function etiquetaTipo(?string $tipo): string
    {
        return $tipo === 'remision' ? 'Remisión (efectivo)' : ($tipo === 'factura' ? 'Factura' : (string) $tipo);
    }

    public static function etiquetaForma(?string $forma): string
    {
        return ['efectivo' => 'Efectivo', 'transferencia' => 'Transferencia', 'tarjeta' => 'Tarjeta'][$forma ?? ''] ?? (string) $forma;
    }

    /**
     * Datos que le faltan al proveedor para pagarle con esa forma de pago (nombres para el usuario). Una remisión (efectivo) no pide nada
     * más que el nombre comercial; una factura pide razón social, RFC, dirección fiscal y CP, y la CLABE solo si se paga por transferencia.
     * @param array<string,mixed> $p fila del proveedor (cualquier representación: texto, null)
     * @return list<string>
     */
    public static function faltantes(array $p, ?string $formaPago): array
    {
        $vacio = static fn (string $c): bool => !isset($p[$c]) || trim((string) $p[$c]) === '';
        $f = [];
        if ($vacio('nombre_comercial')) {
            $f[] = 'nombre comercial';
        }
        if (($p['tipo'] ?? null) === 'factura') {
            foreach (['razon_social' => 'razón social', 'rfc' => 'RFC', 'direccion_fiscal' => 'dirección fiscal', 'cp' => 'CP'] as $c => $n) {
                if ($vacio($c)) {
                    $f[] = $n;
                }
            }
            if ($formaPago === 'transferencia' && $vacio('clabe')) {
                $f[] = 'CLABE';
            }
        }
        return $f;
    }

    /**
     * Compuerta de «en_autorizacion»: null si la requisición ya tiene su proveedor registrado (activo, completo y coherente con la forma
     * de pago de la compra); si no, el texto del problema. Tras la autorización estos datos ya no cambian (Guards/RequisicionesGuard).
     */
    public static function problemaParaAutorizacion(Db $db, string $folio): ?string
    {
        $r = $db->uno('SELECT proveedor_id, forma_pago FROM cmp_requisiciones WHERE folio = ?', [$folio]);
        if ($r === null || $r['proveedor_id'] === null || (string) $r['proveedor_id'] === '') {
            return self::MSG_REGISTRAR;
        }
        $p = $db->uno('SELECT * FROM cmp_proveedores WHERE id = ?', [(string) $r['proveedor_id']]);
        if ($p === null) {
            return self::MSG_REGISTRAR;
        }
        $forma = (string) $r['forma_pago'];
        $nombre = '«' . $p['nombre_comercial'] . '»';
        if ((int) $p['activo'] !== 1) {
            return "El proveedor $nombre está dado de baja en el catálogo: elige o registra otro proveedor antes de pedir la autorización.";
        }
        if (!self::coherente((string) $p['tipo'], $forma)) {
            return 'La forma de pago de la compra (' . self::etiquetaForma($forma) . ") no corresponde al proveedor $nombre (" . self::etiquetaTipo((string) $p['tipo'])
                . '): una remisión se paga en efectivo y una factura por transferencia o tarjeta.';
        }
        $falta = self::faltantes($p, $forma);
        if ($p['rfc'] !== null && !self::rfcValido((string) $p['rfc'])) {
            $falta[] = 'RFC con formato válido';
        }
        if ($p['clabe'] !== null && !self::clabeValida((string) $p['clabe'])) {
            $falta[] = 'CLABE válida';
        }
        if ($p['cp'] !== null && !self::cpValido((string) $p['cp'])) {
            $falta[] = 'CP de 5 dígitos';
        }
        if ($falta !== []) {
            return self::MSG_REGISTRAR . " Falta en $nombre: " . implode(', ', $falta) . '.';
        }
        return null;
    }
}
