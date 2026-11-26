<?php
declare(strict_types=1);

namespace Dga\Domain\Compras;

use Dga\Db;
use Dga\Support\Dec;

/**
 * Reglas del ciclo de vida de una requisición (cmp_transicion_valida, cmp_rol_puede_estado, cmp_requisitos_estado, cmp_desde_autorizacion,
 * cmp_nivel_aprobado, cmp_niveles_para/_de). Espejo de ESTADOS_TRANSICIONES / requisitoFaltante() del front.
 */
final class Reglas
{
    /** «Menos infinito»: ninguna fecha de la base es anterior a esta. */
    public const SIEMPRE = '1000-01-01 00:00:00.000';

    /** @var array<string,list<string>> */
    private const TRANSICIONES = [
        'recibida' => ['en_cotizacion', 'en_espera', 'cancelada'],
        'en_cotizacion' => ['en_autorizacion', 'en_espera', 'cancelada'],
        'en_autorizacion' => ['autorizada', 'rechazada', 'en_cotizacion', 'en_espera', 'cancelada'],
        'autorizada' => ['fondeada', 'en_espera', 'cancelada'],
        'fondeada' => ['comprada', 'en_espera', 'cancelada'],
        'comprada' => ['entregada', 'cancelada'],
        'en_espera' => ['recibida', 'en_cotizacion', 'en_autorizacion', 'autorizada', 'fondeada', 'cancelada', 'rechazada'],
    ];

    /** Qué rol puede llevar una requisición a cada estado (separación de funciones). @var array<string,list<string>> */
    private const ROLES_POR_ESTADO = [
        'recibida' => ['admin', 'adquisiciones'],
        'en_cotizacion' => ['admin', 'adquisiciones', 'finanzas'],
        'en_autorizacion' => ['admin', 'adquisiciones'],
        'autorizada' => ['admin', 'finanzas'],
        'rechazada' => ['admin', 'finanzas'],
        // fondeada: Tesorería entrega el efectivo; Cuentas por pagar registra la transferencia o el pago con tarjeta (ver rolPuedeEstado()).
        'fondeada' => ['admin', 'tesoreria', 'cuentas_por_pagar'],
        'comprada' => ['admin', 'adquisiciones'],
        'entregada' => ['admin', 'adquisiciones', 'capturista', 'mantenimiento'],
        'en_espera' => ['admin', 'adquisiciones', 'finanzas'],
        'cancelada' => ['admin', 'adquisiciones', 'finanzas'],
    ];

    public static function transicionValida(?string $de, ?string $a): bool
    {
        return $de !== null && $a !== null && in_array($a, self::TRANSICIONES[$de] ?? [], true);
    }

    /**
     * ¿Puede el rol llevar la requisición al estado? Con $formaPago (la de la requisición) «fondeada» se rutea: efectivo -> Tesorería;
     * transferencia o tarjeta -> Cuentas por pagar (admin siempre puede). Sin $formaPago se acepta a cualquiera de las dos áreas.
     */
    public static function rolPuedeEstado(?string $rol, ?string $a, ?string $formaPago = null): bool
    {
        if ($rol === null || $a === null || !in_array($rol, self::ROLES_POR_ESTADO[$a] ?? [], true)) {
            return false;
        }
        if ($a === 'fondeada' && $formaPago !== null && $rol !== 'admin') {
            return $rol === self::areaDePago($formaPago);
        }
        return true;
    }

    /** Rol que registra el pago según la forma de pago de la compra: efectivo -> tesoreria; transferencia o tarjeta -> cuentas_por_pagar. */
    public static function areaDePago(?string $formaPago): string
    {
        return $formaPago === 'efectivo' || $formaPago === null ? 'tesoreria' : 'cuentas_por_pagar';
    }

    /** Tipo de movimiento de cmp_dinero que prueba que el pago se hizo, según la forma de pago. */
    public static function tipoDePago(?string $formaPago): string
    {
        return match ($formaPago) {
            'transferencia' => 'transferencia',
            'tarjeta' => 'pago_tarjeta',
            default => 'entrega_efectivo',
        };
    }

    /** cmp_niveles_para / cmp_niveles_de: desde la migración 022 el único nivel de decisión es Finanzas, sea cual sea el monto. @return list<string> */
    public static function niveles(): array
    {
        return ['finanzas'];
    }

    /**
     * cmp_desde_autorizacion: momento en que la requisición entró a «En autorización» por última vez (las aprobaciones anteriores
     * ya no cuentan). Texto DATETIME(3) en UTC; SIEMPRE («-infinity») si nunca entró.
     */
    public static function desdeAutorizacion(Db $db, string $folio): string
    {
        $v = $db->valor("SELECT MAX(fecha) FROM cmp_historial WHERE folio = ? AND a_estado = 'en_autorizacion'", [$folio]);
        return $v === null ? self::SIEMPRE : (string) $v;
    }

    /** cmp_nivel_aprobado: ¿hay una aprobación de ese nivel desde $desde? */
    public static function nivelAprobado(Db $db, string $folio, string $nivel, ?string $desde): bool
    {
        return $db->valor(
            "SELECT 1 FROM cmp_aprobaciones WHERE folio = ? AND nivel = ? AND decision = 'aprobada' AND fecha >= ? LIMIT 1",
            [$folio, $nivel, $desde ?? self::SIEMPRE]
        ) !== null;
    }

    /** Pesos para los textos («$100», «$1,000», «$250.50»): sin decimales si es entero. */
    public static function pesosTexto(float $u): string
    {
        return '$' . number_format($u, floor($u) === $u ? 0 : 2, '.', ',');
    }

    /** umbral_sin_cotizacion en pesos para los textos. */
    public static function umbralSinCotizacionTexto(Db $db): string
    {
        return self::pesosTexto(Cfg::num($db, 'umbral_sin_cotizacion', 100));
    }

    /** Tipos de excepción de cotizaciones y sus etiquetas (las del correo y la liga de Finanzas). @var array<string,string> */
    public const EXCEPCIONES = ['especializado' => 'Producto o servicio especializado', 'adjudicacion_directa' => 'Adjudicación directa', 'urgencia' => 'Urgencia'];
    /** Quién puede instruir una adjudicación directa. @var array<string,string> */
    public const INSTRUYEN = ['ceo' => 'CEO', 'dga' => 'DGA'];
    public const JUSTIFICACION_MIN = 15;

    /** Nombre de proveedor comparable: sin mayúsculas, sin acentos y sin espacios sobrantes («  Papelería  del Centro » = «papeleria del centro»). */
    public static function claveProveedor(string $nombre): string
    {
        $n = mb_strtolower(trim($nombre), 'UTF-8');
        $n = strtr($n, ['á' => 'a', 'à' => 'a', 'ä' => 'a', 'â' => 'a', 'é' => 'e', 'è' => 'e', 'ë' => 'e', 'ê' => 'e', 'í' => 'i', 'ì' => 'i', 'ï' => 'i', 'î' => 'i',
            'ó' => 'o', 'ò' => 'o', 'ö' => 'o', 'ô' => 'o', 'ú' => 'u', 'ù' => 'u', 'ü' => 'u', 'û' => 'u', 'ñ' => 'n']);
        return (string) preg_replace('/\s+/u', ' ', $n);
    }

    /**
     * Cotizaciones ACTIVAS y COMPLETAS (precio en todas las partidas) de PROVEEDORES DISTINTOS de la requisición.
     * Un registro de compra menor (es_registro) no cuenta: no es una cotización.
     */
    public static function cotizacionesCompletas(Db $db, string $folio): int
    {
        $partidas = (int) $db->valor('SELECT COUNT(*) FROM cmp_partidas WHERE folio = ?', [$folio]);
        $distintos = [];
        if ($partidas === 0) {
            return 0;
        }
        $filas = $db->todos(
            'SELECT c.proveedor, (SELECT COUNT(*) FROM cmp_cotizacion_items i WHERE i.cotizacion_id = c.id) AS n FROM cmp_cotizaciones c WHERE c.folio = ? AND c.activo = 1 AND c.es_registro = 0',
            [$folio]
        );
        foreach ($filas as $f) {
            if ((int) $f['n'] >= $partidas) {
                $distintos[self::claveProveedor((string) $f['proveedor'])] = true;
            }
        }
        return count($distintos);
    }

    /** Cotizaciones que exige la regla para este monto: 0 si la elegida es un registro de compra menor, 1 bajo el umbral, cotizaciones_minimas desde el umbral. */
    public static function cotizacionesRequeridas(Db $db, string $folio, float $monto): int
    {
        if ($db->valor('SELECT 1 FROM cmp_cotizaciones WHERE folio = ? AND es_registro = 1 AND elegida = 1 AND activo = 1 LIMIT 1', [$folio]) !== null) {
            return 0;
        }
        if (Dec::cmp($monto, Cfg::num($db, 'umbral_cotizacion_simple', 1000), 2) < 0) {
            return 1;
        }
        return max(1, (int) round(Cfg::num($db, 'cotizaciones_minimas', 3)));
    }

    /**
     * ¿La compra va amparada en una excepción de cotizaciones? Sí cuando no es registro, el monto llega al umbral, hay menos cotizaciones completas de
     * proveedores distintos que las exigidas y la excepción documentada es válida (si hay 3 cotizaciones, o el monto es menor, la excepción no se usa).
     */
    public static function excepcionAplicada(Db $db, string $folio, float $monto): bool
    {
        if (Dec::cmp($monto, Cfg::num($db, 'umbral_cotizacion_simple', 1000), 2) < 0) {
            return false;
        }
        $requeridas = self::cotizacionesRequeridas($db, $folio, $monto);
        if ($requeridas === 0 || self::cotizacionesCompletas($db, $folio) >= $requeridas) {
            return false;
        }
        $r = $db->uno('SELECT excepcion_tipo, excepcion_instruida_por, excepcion_cotizaciones FROM cmp_requisiciones WHERE folio = ?', [$folio]);
        return $r !== null && $r['excepcion_tipo'] !== null && self::problemaExcepcion(
            (string) $r['excepcion_tipo'],
            $r['excepcion_instruida_por'] !== null ? (string) $r['excepcion_instruida_por'] : null,
            $r['excepcion_cotizaciones'] !== null ? (string) $r['excepcion_cotizaciones'] : null
        ) === null;
    }

    /**
     * Problema de una excepción de cotizaciones, o null si es válida: tipo del catálogo (especializado, adjudicacion_directa, urgencia), justificación de al menos 15 caracteres y, si es
     * adjudicación directa, quién la instruyó (CEO o DGA).
     */
    public static function problemaExcepcion(?string $tipo, ?string $instruidaPor, ?string $justificacion): ?string
    {
        if ($tipo === null || !isset(self::EXCEPCIONES[$tipo])) {
            return 'Elige el tipo de excepción: producto o servicio especializado, adjudicación directa de CEO/DGA o urgencia.';
        }
        if ($tipo === 'adjudicacion_directa' && ($instruidaPor === null || !isset(self::INSTRUYEN[$instruidaPor]))) {
            return 'La adjudicación directa debe indicar quién la instruyó: CEO o DGA.';
        }
        if (mb_strlen(trim((string) $justificacion), 'UTF-8') < self::JUSTIFICACION_MIN) {
            return 'La excepción de cotizaciones necesita una justificación escrita de al menos ' . self::JUSTIFICACION_MIN . ' caracteres.';
        }
        return null;
    }

    /**
     * Regla de cotizaciones al pedir la autorización (SPEC «tres cotizaciones»); texto del problema o null.
     *   - la cotización elegida debe traer precio en todas las partidas (con precios a medias el monto subestimaría la compra);
     *   - monto menor a umbral_cotizacion_simple: basta esa cotización;
     *   - monto igual o mayor: cotizaciones_minimas completas de proveedores distintos, salvo excepción documentada válida (especializado, adjudicación directa de CEO/DGA o urgencia; entonces basta la elegida).
     * Un registro de compra menor se rige por problemaRegistro().
     */
    public static function problemaCotizaciones(Db $db, string $folio, float $monto): ?string
    {
        if ($db->valor('SELECT 1 FROM cmp_cotizaciones WHERE folio = ? AND es_registro = 1 AND elegida = 1 AND activo = 1 LIMIT 1', [$folio]) !== null) {
            return null;
        }
        $partidas = (int) $db->valor('SELECT COUNT(*) FROM cmp_partidas WHERE folio = ?', [$folio]);
        foreach ($db->todos('SELECT id FROM cmp_cotizaciones WHERE folio = ? AND elegida = 1 AND activo = 1', [$folio]) as $e) {
            if ((int) $db->valor('SELECT COUNT(*) FROM cmp_cotizacion_items WHERE cotizacion_id = ?', [(string) $e['id']]) < $partidas) {
                return 'La cotización elegida debe traer el precio de todas las partidas.';
            }
        }
        $umbral = Cfg::num($db, 'umbral_cotizacion_simple', 1000);
        if (Dec::cmp($monto, $umbral, 2) < 0) {
            return null;
        }
        $requeridas = self::cotizacionesRequeridas($db, $folio, $monto);
        $hay = self::cotizacionesCompletas($db, $folio);
        if ($hay >= $requeridas) {
            return null;
        }
        $r = $db->uno('SELECT excepcion_tipo, excepcion_instruida_por, excepcion_cotizaciones FROM cmp_requisiciones WHERE folio = ?', [$folio]);
        $tipo = $r !== null && $r['excepcion_tipo'] !== null ? (string) $r['excepcion_tipo'] : null;
        if ($tipo !== null) {
            return self::problemaExcepcion(
                $tipo,
                $r['excepcion_instruida_por'] !== null ? (string) $r['excepcion_instruida_por'] : null,
                $r['excepcion_cotizaciones'] !== null ? (string) $r['excepcion_cotizaciones'] : null
            );
        }
        return 'Para compras de ' . self::pesosTexto($umbral) . ' o más se requieren ' . $requeridas . ' cotizaciones de proveedores distintos (hay ' . $hay . '). '
            . 'Registra las faltantes o documenta la excepción (producto especializado, adjudicación directa de CEO/DGA o urgencia).';
    }

    /**
     * Control del REGISTRO DE COMPRA MENOR (cotización con es_registro = 1) antes de pedir la autorización; texto del problema o null.
     *   - no se mezcla con cotizaciones normales activas (defensa: CotizacionesGuard ya lo impide al escribir);
     *   - necesita el precio de TODAS las partidas (con precios a medias el monto subestimaría la compra y se colaría bajo el umbral);
     *   - el monto elegido debe ser ESTRICTAMENTE menor a cmp_config.umbral_sin_cotizacion (por omisión 100).
     * Se evalúa sobre el monto de la cotización elegida (Montos::elegido: total comparable, con IVA si no viene incluido).
     */
    public static function problemaRegistro(Db $db, string $folio, float $monto): ?string
    {
        $registro = $db->valor('SELECT id FROM cmp_cotizaciones WHERE folio = ? AND es_registro = 1 AND elegida = 1 AND activo = 1 LIMIT 1', [$folio]);
        if ($registro === null) {
            return null;
        }
        $umbral = Cfg::num($db, 'umbral_sin_cotizacion', 100);
        if (Dec::cmp($monto, $umbral, 2) >= 0) {
            return 'Una compra menor (solo registro) aplica únicamente por debajo de ' . self::umbralSinCotizacionTexto($db) . '; para este monto registra una cotización completa.';
        }
        if ($db->valor('SELECT 1 FROM cmp_cotizaciones WHERE folio = ? AND activo = 1 AND es_registro = 0 LIMIT 1', [$folio]) !== null) {
            return 'Una compra menor (solo registro) no se mezcla con cotizaciones completas: descarta una de las dos.';
        }
        $partidas = (int) $db->valor('SELECT COUNT(*) FROM cmp_partidas WHERE folio = ?', [$folio]);
        $conPrecio = (int) $db->valor('SELECT COUNT(*) FROM cmp_cotizacion_items WHERE cotizacion_id = ?', [(string) $registro]);
        if ($conPrecio < $partidas) {
            return 'Captura el precio de cada partida en el registro de compra menor.';
        }
        return null;
    }

    /**
     * cmp_requisitos_estado: requisito de datos para ENTRAR a un estado; texto del problema, o null si se cumple.
     * (p_req_dir y p_req_ceo de la firma original ya no condicionan nada desde 022.)
     */
    public static function requisitosEstado(Db $db, string $folio, string $a): ?string
    {
        $desde = self::desdeAutorizacion($db, $folio);
        $monto = Montos::elegido($db, $folio);
        switch ($a) {
            case 'en_autorizacion':
                if ($db->valor('SELECT 1 FROM cmp_partidas WHERE folio = ? LIMIT 1', [$folio]) === null) {
                    return 'La requisición no tiene partidas.';
                }
                if ($db->valor('SELECT 1 FROM cmp_cotizaciones WHERE folio = ? AND elegida = 1 AND activo = 1 LIMIT 1', [$folio]) === null) {
                    return 'Elige una cotización ganadora antes de enviar a autorización.';
                }
                // Compra menor (registro sin cotización): solo por debajo del umbral y con todas las partidas con precio.
                $reg = self::problemaRegistro($db, $folio, $monto);
                if ($reg !== null) {
                    return $reg;
                }
                // Regla de cotizaciones por monto: 1 bajo el umbral; desde el umbral, 3 de proveedores distintos o excepción documentada.
                $cot = self::problemaCotizaciones($db, $folio, $monto);
                if ($cot !== null) {
                    return $cot;
                }
                // Compuerta del catálogo: el proveedor elegido debe estar registrado, activo y completo ANTES de pedir la autorización.
                $prov = Proveedores::problemaParaAutorizacion($db, $folio);
                if ($prov !== null) {
                    return $prov;
                }
                if (!Aprobadores::hayElegible($db, $monto)) {
                    return 'No hay un aprobador de Finanzas activo con tope suficiente para este monto.';
                }
                return null;
            case 'autorizada':
                // Basta UNA aprobación de Finanzas de la ronda vigente, de un aprobador cuyo tope cubra el monto.
                $ap = $db->todos("SELECT aprobador_correo, via FROM cmp_aprobaciones WHERE folio = ? AND nivel = 'finanzas' AND decision = 'aprobada' AND fecha >= ?", [$folio, $desde]);
                foreach ($ap as $x) {
                    if (Aprobadores::aprobacionValida($db, $x['aprobador_correo'] !== null ? (string) $x['aprobador_correo'] : null, (string) $x['via'], $monto)) {
                        return null;
                    }
                }
                return 'Falta la aprobación de Finanzas (de un aprobador cuyo tope cubra el monto).';
            case 'fondeada':
                // El pago que prueba el fondeo depende de la forma de pago: efectivo -> entrega de Tesorería; transferencia o tarjeta ->
                // el pago que registra Cuentas por pagar.
                $forma = $db->valor('SELECT forma_pago FROM cmp_requisiciones WHERE folio = ?', [$folio]);
                $tipo = self::tipoDePago($forma !== null ? (string) $forma : null);
                if ($db->valor('SELECT 1 FROM cmp_dinero WHERE folio = ? AND tipo = ? LIMIT 1', [$folio, $tipo]) === null) {
                    return match ($tipo) {
                        'transferencia' => 'Cuentas por pagar aún no registra la transferencia.',
                        'pago_tarjeta' => 'Cuentas por pagar aún no registra el pago con tarjeta.',
                        default => 'Tesorería aún no registra la entrega del dinero.',
                    };
                }
                return null;
            case 'comprada':
                if ($db->valor('SELECT 1 FROM cmp_compras WHERE folio = ? LIMIT 1', [$folio]) === null) {
                    return 'Registra primero lo que se compró (partidas, costo real y comprobante).';
                }
                return null;
        }
        return null;
    }
}
