<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Clock;
use Dga\Ctx;
use Dga\Domain\Compras\Aprobadores;
use Dga\Domain\Compras\Datos;
use Dga\Domain\Compras\Montos;
use Dga\Domain\Compras\Reglas;
use Dga\Domain\Compras\Sesion;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;
use Dga\Support\Dec;
use Dga\Support\Ids;
use Dga\Writer;

/**
 * Equivale a los triggers cmp_requisiciones_antes_update (022) y cmp_requisiciones_despues_insert (013):
 * valida transición legal + rol por estado + requisitos de datos + columnas permitidas por rol, y sella cmp_historial.
 */
final class RequisicionesGuard extends BaseGuard
{
    /** Columnas que cada rol de etapa puede modificar (admin y adquisiciones: todas). @var array<string,list<string>> */
    private const COLUMNAS_POR_ROL = [
        'finanzas' => ['estado', 'updated_at', 'monto_autorizado', 'requiere_direccion', 'requiere_ceo'],
        // forma_pago ya no la cambia Tesorería: la fija Adquisiciones al registrar al proveedor y es inmutable desde que se pide la autorización.
        'tesoreria' => ['estado', 'updated_at', 'familia_gasto', 'folio_caja_chica', 'receptor_efectivo'],
        // Cuentas por pagar solo lleva la requisición a «fondeada» (registra la transferencia o el pago con tarjeta en cmp_dinero).
        'cuentas_por_pagar' => ['estado', 'updated_at'],
        'capturista' => ['estado', 'updated_at'],
        'mantenimiento' => ['estado', 'updated_at'],
    ];

    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        $db = $ctx->db;
        $rol = in_array($ctx->rol, ['anon', 'sistema'], true) ? '' : $ctx->rol;   // coalesce(current_role(), '')
        $sistema = Sesion::$sistema;
        $com = trim(Sesion::$comentario);

        foreach (['folio', 'token', 'created_at', 'solicitante_id', 'solicitante_nombre', 'solicitante_correo'] as $c) {
            if (!Datos::iguales($nuevo[$c] ?? null, $viejo[$c] ?? null)) {
                throw ApiError::regla('El folio, el token, el solicitante y la fecha de creación no se pueden modificar.');
            }
        }

        // Guarda por columna según el rol (las RPC del sistema quedan exentas; ya validan por su cuenta).
        if (!$sistema && !in_array($rol, ['admin', 'adquisiciones'], true)) {
            $permitidas = self::COLUMNAS_POR_ROL[$rol] ?? null;
            if ($permitidas === null) {
                throw ApiError::regla('Tu rol no puede modificar requisiciones.');
            }
            if (Datos::difiere($nuevo, $viejo, $permitidas)) {
                throw ApiError::regla('Tu rol solo puede modificar los campos de su etapa en la requisición.');
            }
        }

        // Proveedor y forma de pago: los fija Adquisiciones mientras cotiza; desde que se pide la autorización (y para siempre tras
        // autorizar) ya no cambian: Finanzas aprobó A ESE proveedor y por ESE canal de pago. Si hay que corregirlos, la requisición
        // regresa a cotización (ajuste) y se vuelve a pedir la autorización.
        $cambiaProveedor = !Datos::iguales($nuevo['proveedor_id'] ?? null, $viejo['proveedor_id'] ?? null);
        if (($cambiaProveedor || !Datos::iguales($nuevo['forma_pago'] ?? null, $viejo['forma_pago'] ?? null))
            && !in_array((string) $viejo['estado'], ['recibida', 'en_cotizacion'], true)) {
            throw ApiError::regla('El proveedor y la forma de pago ya no se pueden cambiar desde que se pide la autorización. Si hay que corregirlos, regresa la requisición a cotización y vuelve a pedir la autorización.');
        }
        if ($cambiaProveedor && ($nuevo['proveedor_id'] ?? null) !== null) {
            $prov = $db->uno('SELECT nombre_comercial, activo FROM cmp_proveedores WHERE id = ?', [(string) $nuevo['proveedor_id']]);
            if ($prov === null) {
                throw ApiError::regla('El proveedor elegido no existe en el catálogo.');
            }
            if ((int) $prov['activo'] !== 1) {
                throw ApiError::regla('El proveedor «' . $prov['nombre_comercial'] . '» está dado de baja en el catálogo: elige o registra otro proveedor.');
            }
        }

        // Excepción de cotizaciones (≥ umbral_cotizacion_simple con menos de 3 cotizaciones): tipo, quién instruyó la adjudicación directa y
        // justificación. Solo la escriben Adquisiciones y admin (los demás roles ya no pasan la política de columnas de arriba) y, como el
        // proveedor, quedan congelados desde que se pide la autorización: Finanzas aprobó CON esa excepción.
        $camposExcepcion = ['excepcion_tipo', 'excepcion_instruida_por', 'excepcion_cotizaciones'];
        $cambiaExcepcion = false;
        foreach ($camposExcepcion as $c) {
            $cambiaExcepcion = $cambiaExcepcion || !Datos::iguales($nuevo[$c] ?? null, $viejo[$c] ?? null);
        }
        if ($cambiaExcepcion) {
            foreach ($camposExcepcion as $c) {   // texto recortado; vacío = sin dato
                if (array_key_exists($c, $nuevo) && is_string($nuevo[$c])) {
                    $t = trim($nuevo[$c]);
                    $nuevo[$c] = $t === '' ? null : $t;
                }
            }
            if (!in_array((string) $viejo['estado'], ['recibida', 'en_cotizacion'], true)) {
                throw ApiError::regla('La excepción de cotizaciones ya no se puede cambiar desde que se pide la autorización. Si hay que corregirla, regresa la requisición a cotización y vuelve a pedir la autorización.');
            }
            $tipo = $nuevo['excepcion_tipo'] ?? null;
            if ($tipo === null || $tipo !== 'adjudicacion_directa') {
                $nuevo['excepcion_instruida_por'] = null;   // solo la adjudicación directa lleva quién la instruyó
            }
            if ($tipo !== null) {
                $err = Reglas::problemaExcepcion((string) $tipo, $nuevo['excepcion_instruida_por'] ?? null, $nuevo['excepcion_cotizaciones'] ?? null);
                if ($err !== null) {
                    throw ApiError::regla($err);
                }
            }
        }

        $folio = (string) $viejo['folio'];
        if (!Datos::iguales($nuevo['monto_autorizado'] ?? null, $viejo['monto_autorizado'] ?? null) && !$sistema) {
            $m = $nuevo['monto_autorizado'] ?? null;
            if ($m === null || Dec::cmp((float) $m, Montos::elegido($db, $folio), 2) !== 0) {
                throw ApiError::regla('El monto autorizado debe ser el de la cotización elegida.');
            }
        }

        $de = (string) $viejo['estado'];
        $a = (string) $nuevo['estado'];
        if ($a !== $de) {
            if (!Reglas::transicionValida($de, $a)) {
                throw ApiError::regla("Transición de estado no permitida: $de → $a.");
            }
            if (!$sistema && !Reglas::rolPuedeEstado($rol, $a, (string) $viejo['forma_pago'])) {
                if ($a === 'fondeada' && Reglas::rolPuedeEstado($rol, $a)) {
                    // Tesorería y Cuentas por pagar no se pisan: el canal de pago lo fija la forma de pago de la compra.
                    throw ApiError::regla($viejo['forma_pago'] === 'efectivo'
                        ? 'Esta compra se paga en efectivo: la entrega la registra Tesorería, no Cuentas por pagar.'
                        : 'Esta compra se paga por ' . ($viejo['forma_pago'] === 'tarjeta' ? 'tarjeta' : 'transferencia') . ': el pago lo registra Cuentas por pagar, no Tesorería.');
                }
                throw ApiError::regla("Tu rol ($rol) no puede llevar la requisición al estado \"$a\".");
            }
            if (in_array($a, ['rechazada', 'cancelada', 'en_espera'], true) && $com === '') {
                throw ApiError::regla('Escribe el motivo (comentario obligatorio para rechazar, cancelar o poner en espera).');
            }
            // Rechazar en autorización es una decisión: solo un aprobador de Finanzas ligado a su participante y con tope suficiente.
            if ($a === 'rechazada' && $de === 'en_autorizacion' && !$sistema && $ctx->actorId !== null
                && !Aprobadores::usuarioPuedeAprobar($ctx, Montos::elegido($db, $folio))) {
                throw ApiError::regla('Solo un aprobador de Finanzas (ligado a su participante y con tope suficiente para este monto) puede rechazar en autorización.');
            }
            $err = Reglas::requisitosEstado($db, $folio, $a);
            if ($err !== null) {
                throw ApiError::regla($err);
            }
            Writer::insertar($ctx, 'cmp_historial', [
                'id' => Ids::nuevo(),
                'folio' => $folio,
                'de_estado' => $de,
                'a_estado' => $a,
                'usuario' => Sesion::usuarioActual($ctx),
                'comentario' => $com === '' ? null : $com,
                'fecha' => Clock::iso(),
            ]);
            // Al salir de autorización se invalidan las ligas de aprobación que sigan abiertas.
            if ($de === 'en_autorizacion') {
                $this->cerrarLigas($ctx, $folio);
            }
            Sesion::comentario('');
        }

        // El texto proveedor_elegido es el nombre que se muestra: con proveedor del catálogo siempre es su nombre comercial.
        if (($nuevo['proveedor_id'] ?? null) !== null) {
            $nombre = $db->valor('SELECT nombre_comercial FROM cmp_proveedores WHERE id = ?', [(string) $nuevo['proveedor_id']]);
            if ($nombre !== null) {
                $nuevo['proveedor_elegido'] = (string) $nombre;
            }
        }
        $nuevo['updated_at'] = Clock::iso();
        return $nuevo;
    }

    public function afterWrite(Ctx $ctx, string $op, ?array $viejo, array $nuevo): void
    {
        if ($op !== 'insert') {
            return;
        }
        $usuario = trim(Sesion::$usuario) !== '' ? Sesion::$usuario : (string) $nuevo['solicitante_nombre'];
        Writer::insertar($ctx, 'cmp_historial', [
            'id' => Ids::nuevo(),
            'folio' => $nuevo['folio'],
            'de_estado' => null,
            'a_estado' => $nuevo['estado'],
            'usuario' => $usuario,
            'comentario' => 'Requisición creada',
            'fecha' => Clock::iso(),
        ]);
    }

    /** `update cmp_tokens set usado_at = now() where folio = … and usado_at is null` (cada fila pasa por su guard y su bitácora). */
    public static function cerrarLigas(Ctx $ctx, string $folio, ?string $nivel = null): void
    {
        $donde = 'folio = ? AND usado_at IS NULL' . ($nivel !== null ? ' AND nivel = ?' : '');
        $params = $nivel !== null ? [$folio, $nivel] : [$folio];
        foreach (Datos::filas($ctx, 'cmp_tokens', $donde, $params, '', true) as $t) {
            Writer::actualizar($ctx, 'cmp_tokens', $t, ['usado_at' => Clock::iso()]);
        }
    }
}
