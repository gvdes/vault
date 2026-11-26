<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Servicios;

use Dga\Clock;
use Dga\Ctx;
use Dga\Domain\Compras\Aprobadores;
use Dga\Domain\Compras\Cfg;
use Dga\Domain\Compras\Correo\Notificador;
use Dga\Domain\Compras\Correo\Outbox;
use Dga\Domain\Compras\Correo\Plantillas;
use Dga\Domain\Compras\Datos;
use Dga\Domain\Compras\Montos;
use Dga\Domain\Compras\Proveedores;
use Dga\Domain\Compras\Reglas;
use Dga\Domain\Compras\Sesion;
use Dga\Errors\ApiError;
use Dga\Support\Dec;
use Dga\Support\Ids;
use Dga\Writer;

/**
 * Autorización de compras en UN SOLO NIVEL (Finanzas) con TOPE de aprobación por persona (migración 022, que reemplaza la cadena de
 * tres niveles de 019). Equivale a cmp_emitir_aprobacion, cmp_avisar_direccion, cmp_solicitar_autorizacion, cmp_ver_para_aprobar y
 * cmp_aprobar_por_token. Los tokens de las ligas NUNCA se devuelven al navegador: solo viajan en el correo.
 */
final class Autorizacion
{
    public const MSG_NIVEL_VIEJO = 'Esta liga ya no es válida: la autorización la resuelve Finanzas.';
    public const MSG_SIN_ELEGIBLE = 'No hay un aprobador de Finanzas activo con tope suficiente para este monto.';

    /**
     * Emite una liga de un solo uso a cada aprobador de Finanzas ELEGIBLE para el monto y encola su correo. Devuelve cuántos correos salieron.
     * $html puede traer los marcadores {{LIGA_APROBAR}}, {{LIGA_RECHAZAR}}, {{LIGA_AJUSTE}} y {{NOMBRE}}; si es null se arma un correo básico.
     */
    public static function emitir(Ctx $ctx, string $folio, string $nivel, ?string $asunto = null, ?string $html = null): int
    {
        $db = $ctx->db;
        if ($nivel !== 'finanzas') {
            throw ApiError::regla('Dirección y los CEOs ya no aprueban: la autorización la resuelve Finanzas.');
        }
        $monto = Montos::elegido($db, $folio);
        if (!Aprobadores::hayElegible($db, $monto)) {
            throw ApiError::regla(self::MSG_SIN_ELEGIBLE);
        }
        $base = Cfg::urlBase($db);
        $dias = (int) round(Cfg::num($db, 'dias_expira_token', 15));
        $n = 0;
        $aprobadores = $db->todos("SELECT nombre, correo, tope_aprobacion FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"finanzas\"') ORDER BY nombre, id");
        foreach ($aprobadores as $p) {
            $correo = trim((string) $p['correo']);
            if ($correo === '' || !Aprobadores::topeCubre($p['tope_aprobacion'], $monto)) {
                continue;
            }
            $token = Ids::token64();
            $ahora = Clock::ahora();
            Writer::insertar($ctx, 'cmp_tokens', [
                'token' => $token,
                'folio' => $folio,
                'tipo' => 'aprobacion',
                'nivel' => 'finanzas',
                'aprobador_correo' => $p['correo'],
                'aprobador_nombre' => $p['nombre'],
                'expira_at' => Clock::iso($ahora->modify("+{$dias} days")),
                'created_at' => Clock::iso($ahora),
            ]);
            $cuerpo = $html ?? Plantillas::html(
                'Autorización de compra',
                '<p>Hola {{NOMBRE}},</p><p>Se requiere tu decisión sobre esta compra:</p>' . Plantillas::resumenAprobacionHtml($db, $folio),
                'Aprobar',
                '{{LIGA_APROBAR}}',
                'Rechazar',
                '{{LIGA_RECHAZAR}}'
            );
            $cuerpo = str_replace(
                ['{{NOMBRE}}', '{{LIGA_APROBAR}}', '{{LIGA_RECHAZAR}}', '{{LIGA_AJUSTE}}'],
                [
                    Plantillas::esc((string) $p['nombre']),
                    $base . '/compras/aprobar/' . $token . '?d=aprobada',
                    $base . '/compras/aprobar/' . $token . '?d=rechazada',
                    $base . '/compras/aprobar/' . $token . '?d=ajuste',
                ],
                $cuerpo
            );
            Outbox::encolar($db, (string) $p['correo'], (string) $p['nombre'], $asunto ?? ('Autorización requerida · ' . $folio), $cuerpo, 'autorizacion_finanzas', $folio);
            $n++;
        }
        return $n;
    }

    /**
     * Aviso INFORMATIVO a Dirección (sin botones, sin token, sin liga de aprobación): solo si el monto es MAYOR a umbral_direccion y
     * UNA vez por envío a autorización. Devuelve cuántos correos encoló.
     */
    public static function avisarDireccion(Ctx $ctx, string $folio): int
    {
        $db = $ctx->db;
        $monto = Montos::elegido($db, $folio);
        $umbral = Cfg::num($db, 'umbral_direccion', 50000);
        if (!(Dec::cmp($monto, $umbral, 2) > 0)) {
            return 0;
        }
        // Una sola vez por envío: si ya hay un aviso desde la última entrada a «En autorización», no se repite.
        if ($db->valor(
            "SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ? AND tipo = 'aviso_direccion' AND created_at >= ? LIMIT 1",
            [$folio, Reglas::desdeAutorizacion($db, $folio)]
        ) !== null) {
            return 0;
        }
        $n = 0;
        foreach ($db->todos("SELECT nombre, correo FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"direccion\"') ORDER BY nombre, id") as $p) {
            if (trim((string) $p['correo']) === '') {
                continue;
            }
            $html = Plantillas::html(
                'Compra mayor a $' . number_format($umbral, 0, '.', ',') . ': aviso informativo',
                '<p>Hola ' . Plantillas::esc((string) $p['nombre']) . ',</p>'
                . '<p><b>Para tu conocimiento:</b> esta compra de <b>$' . Montos::moneda($monto) . ' MXN</b> la autoriza Finanzas; no requiere tu autorización.</p>'
                . Plantillas::resumenAprobacionHtml($db, $folio)
            );
            Outbox::encolar($db, (string) $p['correo'], (string) $p['nombre'], 'Para tu conocimiento: compra de $' . Montos::moneda($monto) . ' · ' . $folio, $html, 'aviso_direccion', $folio);
            $n++;
        }
        return $n;
    }

    /**
     * Aviso INFORMATIVO a Dirección cuando la compra entra a autorización AMPARADA EN UNA EXCEPCIÓN de cotizaciones (monto >= umbral_cotizacion_simple
     * con menos cotizaciones completas de proveedores distintos que las exigidas, y excepción válida). Sin token ni botones: Dirección no autoriza.
     * Una sola vez por envío a autorización (como el aviso de > umbral_direccion). Solo participantes ACTIVOS con rol «direccion».
     * Lleva folio, monto, proveedor, solicitante y área, tipo de excepción, quién la instruyó y la justificación (la leyenda y el resumen de
     * Plantillas); NUNCA CLABE ni dirección fiscal. Devuelve cuántos correos encoló.
     */
    public static function avisarExcepcionCotizaciones(Ctx $ctx, string $folio): int
    {
        $db = $ctx->db;
        $monto = Montos::elegido($db, $folio);
        if (!Reglas::excepcionAplicada($db, $folio, $monto)) {
            return 0;
        }
        if ($db->valor(
            "SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ? AND tipo = 'aviso_excepcion_cotizaciones' AND created_at >= ? LIMIT 1",
            [$folio, Reglas::desdeAutorizacion($db, $folio)]
        ) !== null) {
            return 0;
        }
        $n = 0;
        foreach ($db->todos("SELECT nombre, correo FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, '\"direccion\"') ORDER BY nombre, id") as $p) {
            if (trim((string) $p['correo']) === '') {
                continue;
            }
            $html = Plantillas::html(
                'Compra con excepción de cotizaciones: aviso informativo',
                '<p>Hola ' . Plantillas::esc((string) $p['nombre']) . ',</p>'
                . '<p><b>Para tu conocimiento:</b> esta compra de <b>$' . Montos::moneda($monto) . ' MXN</b> se envió a autorización con menos de '
                . Reglas::cotizacionesRequeridas($db, $folio, $monto) . ' cotizaciones, amparada en una excepción documentada. La autoriza Finanzas; no requiere tu autorización.</p>'
                . Plantillas::resumenAprobacionHtml($db, $folio)
            );
            Outbox::encolar($db, (string) $p['correo'], (string) $p['nombre'], 'Para tu conocimiento: excepción de cotizaciones en compra de $' . Montos::moneda($monto) . ' · ' . $folio, $html, 'aviso_excepcion_cotizaciones', $folio);
            $n++;
        }
        return $n;
    }

    /** cmp_solicitar_autorizacion (con sesión): emite las ligas a los elegibles y avisa a Dirección si el monto lo amerita o si hay excepción de cotizaciones. */
    public static function solicitar(Ctx $ctx, string $folio, ?string $nivel, ?string $asunto, ?string $html): int
    {
        if ($nivel !== 'finanzas') {
            throw ApiError::regla('Solo Finanzas autoriza: Dirección recibe un aviso informativo y los CEOs ya no participan.');
        }
        if (!in_array($ctx->rol, ['admin', 'adquisiciones'], true)) {
            throw ApiError::regla('Solo Adquisiciones o Dirección pueden solicitar la autorización.');
        }
        if (mb_strlen($html ?? '') > 200000) {
            throw ApiError::regla('El correo es demasiado largo.');
        }
        $r = Writer::leer($ctx, 'cmp_requisiciones', ['folio' => $folio], true);
        if ($r === null) {
            throw ApiError::regla("Requisición $folio no encontrada.");
        }
        if ($r['estado'] !== 'en_autorizacion') {
            throw ApiError::regla('La requisición no está en autorización (estado: ' . $r['estado'] . ').');
        }
        $n = self::emitir($ctx, $folio, 'finanzas', $asunto, $html);
        self::avisarDireccion($ctx, $folio);
        self::avisarExcepcionCotizaciones($ctx, $folio);
        return $n;
    }

    /** cmp_ver_para_aprobar (pública): lo que ve quien abre su liga (aquí SÍ se ven proveedor y montos). null si la liga no existe. */
    public static function verParaAprobar(Ctx $ctx, ?string $token): ?array
    {
        $db = $ctx->db;
        if ($token === null) {
            return null;
        }
        $t = Datos::fila($ctx, 'cmp_tokens', "token = ? AND tipo = 'aprobacion'", [$token]);
        if ($t === null) {
            return null;
        }
        $r = Datos::fila($ctx, 'cmp_requisiciones', 'folio = ?', [$t['folio']]);
        if ($r === null) {
            return null;
        }
        $folio = (string) $r['folio'];
        $monto = Montos::elegido($db, $folio);
        $nPartidas = (int) $db->valor('SELECT COUNT(*) FROM cmp_partidas WHERE folio = ?', [$folio]);
        // Validez de la liga para decidir: solo nivel finanzas y el dueño sigue siendo aprobador elegible para el monto vigente.
        $valida = true;
        $motivo = null;
        if ($t['nivel'] !== 'finanzas') {
            $valida = false;
            $motivo = self::MSG_NIVEL_VIEJO;
        } elseif (!Aprobadores::aprobacionValida($db, $t['aprobador_correo'], 'correo', $monto)) {
            $valida = false;
            $motivo = self::motivoTope();
        }
        $pesos = Cfg::valor($db, 'cotizador_pesos');
        $cotizaciones = [];
        foreach (Datos::filas($ctx, 'cmp_cotizaciones', 'folio = ? AND activo = 1', [$folio], 'created_at, id') as $c) {
            $id = (string) $c['id'];
            $sub = Montos::subtotal($db, $id);
            $items = (int) $db->valor('SELECT COUNT(*) FROM cmp_cotizacion_items WHERE cotizacion_id = ?', [$id]);
            $cotizaciones[] = [
                'proveedor' => $c['proveedor'],
                'total' => Montos::cotizacion($db, $id),
                'subtotal' => $sub ?? 0.0,
                'sinPrecios' => $sub === null,
                'completa' => $nPartidas > 0 && $items === $nPartidas,
                'tiempoEntregaDias' => $c['tiempo_entrega_dias'],
                'descuentoMonto' => $c['descuento_monto'],
                'flete' => $c['flete'],
                'ivaIncluido' => $c['iva_incluido'],
                'garantiaMeses' => $c['garantia_meses'],
                'garantiaResponsable' => $c['garantia_responsable'],
                'diasCredito' => $c['dias_credito'],
                'anticipoPct' => $c['anticipo_pct'],
                'distribuidorAutorizado' => $c['distribuidor_autorizado'],
                'soporteTecnico' => $c['soporte_tecnico'],
                'vigenciaHasta' => $c['vigencia_hasta'],
                'aceptaDevoluciones' => $c['acepta_devoluciones'],
                'calificacionProveedor' => $c['calificacion_proveedor'],
                'elegida' => $c['elegida'],
                'esRegistro' => (bool) $c['es_registro'],   // compra menor: solo registro, sin cotización
                'justificacion' => $c['justificacion'],
            ];
        }
        $partidas = [];
        foreach ($db->todos('SELECT num, producto, cantidad FROM cmp_partidas WHERE folio = ? ORDER BY num', [$folio]) as $p) {
            $partidas[] = ['num' => (int) $p['num'], 'producto' => $p['producto'], 'cantidad' => (float) $p['cantidad']];
        }
        $aprobaciones = [];
        foreach (Datos::filas($ctx, 'cmp_aprobaciones', 'folio = ?', [$folio], 'fecha, id') as $a) {
            $aprobaciones[] = ['nivel' => $a['nivel'], 'decision' => $a['decision'], 'aprobador' => $a['aprobador_nombre'], 'fecha' => $a['fecha'], 'comentario' => $a['comentario']];
        }
        return [
            'folio' => $r['folio'],
            'nivel' => $t['nivel'],
            'aprobador' => $t['aprobador_nombre'],
            'usado' => $t['usado_at'] !== null,
            'expirado' => self::expirada($t['expira_at']),
            'valida' => $valida,
            'motivoNoValida' => $motivo,
            'estado' => $r['estado'],
            'solicitante' => $r['solicitante_nombre'],
            'area' => $r['area'],
            'urgencia' => $r['urgencia'],
            'paraQuien' => $r['para_quien'],
            'avisaDireccion' => Dec::cmp($monto, Cfg::num($db, 'umbral_direccion', 50000), 2) > 0,
            'niveles' => Reglas::niveles(),
            'proveedorElegido' => $r['proveedor_elegido'],
            'proveedor' => self::proveedorParaLiga($db, $r),
            'monto' => $monto,
            // Excepción de cotizaciones documentada por Adquisiciones (solo cuando hay tipo); null si no hay.
            'excepcionCotizaciones' => $r['excepcion_tipo'] === null ? null : [
                'tipo' => $r['excepcion_tipo'],
                'instruidaPor' => $r['excepcion_instruida_por'],
                'justificacion' => $r['excepcion_cotizaciones'],
            ],
            'cotizacionesCompletas' => Reglas::cotizacionesCompletas($db, $folio),
            'cotizacionesRequeridas' => Reglas::cotizacionesRequeridas($db, $folio, $monto),
            'umbralCotizacionSimple' => Cfg::num($db, 'umbral_cotizacion_simple', 1000),
            'ivaPct' => Cfg::num($db, 'iva_pct', 16),
            'umbralSinCotizacion' => Cfg::num($db, 'umbral_sin_cotizacion', 100),   // para la leyenda «Compra menor (menos de $X)» de la pantalla pública
            'pesos' => $pesos ?? ['precio' => 40, 'garantia' => 15, 'entrega' => 10, 'credito' => 10, 'respaldo' => 15, 'condiciones' => 5, 'calificacion' => 5],
            'partidas' => $partidas,
            'cotizaciones' => $cotizaciones,
            'aprobaciones' => $aprobaciones,
        ];
    }

    /**
     * Proveedor elegido para la liga pública de aprobación: nombre comercial, razón social, RFC, tipo, forma de pago de la compra y destino del
     * pago. NUNCA la CLABE ni la dirección fiscal (una liga es un token portable). null si la requisición no tiene proveedor del catálogo.
     * @param array<string,mixed> $r requisición en representación de API
     * @return array<string,mixed>|null
     */
    private static function proveedorParaLiga(\Dga\Db $db, array $r): ?array
    {
        if ($r['proveedor_id'] === null) {
            return null;
        }
        $p = $db->uno('SELECT nombre_comercial, razon_social, rfc, tipo FROM cmp_proveedores WHERE id = ?', [(string) $r['proveedor_id']]);
        if ($p === null) {
            return null;
        }
        return [
            'nombreComercial' => $p['nombre_comercial'],
            'razonSocial' => $p['razon_social'],
            'rfc' => $p['rfc'],
            'tipo' => $p['tipo'],
            'formaPago' => $r['forma_pago'],
            'destino' => Proveedores::destino((string) $r['forma_pago']),
        ];
    }

    /** ¿Ya venció la liga? (expira_at < ahora, con milisegundos y reloj inyectable) */
    private static function expirada(mixed $expiraIso): bool
    {
        return (new \DateTimeImmutable((string) $expiraIso)) < Clock::ahora();
    }

    private static function motivoTope(?float $monto = null): string
    {
        if ($monto === null) {
            return 'Esta liga ya no es válida: el monto de la compra rebasa tu tope de aprobación (o tu usuario ya no es aprobador de Finanzas). La decide otro aprobador de Finanzas.';
        }
        return 'Esta liga ya no es válida: el monto de la compra ($' . Montos::moneda($monto) . ') rebasa tu tope de aprobación, o tu usuario ya no es aprobador de Finanzas. La decide otro aprobador de Finanzas.';
    }

    /**
     * cmp_aprobar_por_token (pública): aprueba/rechaza/pide ajuste con la liga de un solo uso (basta UNO). Revalida el tope del dueño de la liga
     * contra el monto vigente. Serializa por requisición (primero la requisición, luego la liga): dos aprobaciones simultáneas no se
     * bloquean entre sí; la segunda ve la liga ya consumida o la requisición ya fuera de autorización.
     *
     * @return array{ok:bool,folio:string,estado:string,mensaje:string}
     */
    public static function aprobarPorToken(Ctx $ctx, ?string $token, ?string $decision, ?string $comentario): array
    {
        $db = $ctx->db;
        $com = $comentario === null ? null : trim($comentario);
        $com = $com === '' ? null : $com;
        if (!in_array($decision, ['aprobada', 'rechazada', 'ajuste'], true)) {
            throw ApiError::regla('Decisión no válida.');
        }
        if ($decision !== 'aprobada' && $com === null) {
            throw ApiError::regla('Escribe el motivo (el comentario es obligatorio al rechazar o pedir ajuste).');
        }
        $folio = $token === null ? null : $db->valor("SELECT folio FROM cmp_tokens WHERE token = ? AND tipo = 'aprobacion'", [$token]);
        if ($folio === null) {
            throw ApiError::regla('La liga no es válida.');
        }
        $folio = (string) $folio;
        // Orden de bloqueo fijo (requisición y luego liga): sin interbloqueos entre aprobaciones simultáneas de la misma requisición.
        $r = Writer::leer($ctx, 'cmp_requisiciones', ['folio' => $folio], true);
        $t = Datos::fila($ctx, 'cmp_tokens', "token = ? AND tipo = 'aprobacion'", [$token], true);
        if ($t === null || $r === null) {
            throw ApiError::regla('La liga no es válida.');
        }
        // Ligas viejas de Dirección o de los CEOs (datos de 019): ya no deciden nada.
        if ($t['nivel'] !== 'finanzas') {
            throw ApiError::regla(self::MSG_NIVEL_VIEJO);
        }
        if ($t['usado_at'] !== null) {
            throw ApiError::regla('Esta liga ya fue utilizada.');
        }
        if (self::expirada($t['expira_at'])) {
            throw ApiError::regla('La liga expiró; pide que te la reenvíen.');
        }
        if ($r['estado'] !== 'en_autorizacion') {
            throw ApiError::regla('La requisición ya no está en autorización (estado: ' . Plantillas::estadoLabel((string) $r['estado']) . ').');
        }
        $monto = Montos::elegido($db, $folio);
        // El dueño de la liga debe seguir siendo un aprobador elegible para el monto VIGENTE (la cotización pudo cambiar).
        if (!Aprobadores::aprobacionValida($db, $t['aprobador_correo'], 'correo', $monto)) {
            throw ApiError::regla(self::motivoTope($monto));
        }

        $nombre = (string) $t['aprobador_nombre'];
        $base = Cfg::urlBase($db);
        $ctxA = $ctx->conEtiqueta('Aprobador (liga de correo): ' . $nombre);
        $umbral = Cfg::num($db, 'umbral_direccion', 50000);
        return Sesion::con(['sistema' => true, 'usuario' => $nombre, 'comentario' => ''], function () use ($ctxA, $db, $r, $t, $decision, $com, $monto, $nombre, $base, $umbral, $token, $folio): array {
            Writer::insertar($ctxA, 'cmp_aprobaciones', [
                'id' => Ids::nuevo(),
                'folio' => $folio,
                'nivel' => $t['nivel'],
                'decision' => $decision,
                'aprobador_nombre' => $nombre,
                'aprobador_correo' => $t['aprobador_correo'],
                'via' => 'correo',
                'comentario' => $com,
                'monto' => $monto,
                'token_usado' => $token,
            ]);
            $solicitanteHtml = static fn (string $titulo, string $cuerpo): string => Plantillas::html($titulo, $cuerpo, 'Ver seguimiento', $base . '/compras/estatus/' . $r['folio'] . '/' . $r['token']);
            $abrir = static fn (string $titulo, string $cuerpo): string => Plantillas::html($titulo, $cuerpo, 'Abrir en la plataforma', $base . '/compras/requisicion/' . $r['folio']);
            $rf = (string) $r['folio'];
            $nSol = Plantillas::esc((string) $r['solicitante_nombre']);
            $nivelTxt = (string) $t['nivel'];
            if ($decision === 'rechazada') {
                Sesion::comentario("Rechazada por $nombre ($nivelTxt): $com");
                Writer::actualizar($ctxA, 'cmp_requisiciones', $r, ['estado' => 'rechazada']);
                $estado = 'rechazada';
                Outbox::encolar($db, (string) $r['solicitante_correo'], (string) $r['solicitante_nombre'], "Tu requisición $rf fue rechazada",
                    Plantillas::html('Requisición rechazada', "<p>Hola $nSol,</p><p>La requisición <b>$rf</b> no fue autorizada.</p><p><b>Motivo:</b> " . Plantillas::esc($com) . '</p>', 'Ver seguimiento', $base . '/compras/estatus/' . $rf . '/' . $r['token']),
                    'estado_solicitante', $rf);
                Notificador::rol($db, $rf, 'comprador', "Requisición $rf rechazada",
                    $abrir('Requisición rechazada', '<p>' . Plantillas::esc($nombre) . " ($nivelTxt) rechazó <b>$rf</b>.</p><p><b>Motivo:</b> " . Plantillas::esc($com) . '</p>'),
                    'estado_comprador');
                $msg = 'Rechazada. Se avisó al solicitante y a Adquisiciones.';
            } elseif ($decision === 'ajuste') {
                Sesion::comentario("Ajuste solicitado por $nombre ($nivelTxt): $com");
                Writer::actualizar($ctxA, 'cmp_requisiciones', $r, ['estado' => 'en_cotizacion']);
                $estado = 'en_cotizacion';
                Notificador::rol($db, $rf, 'comprador', "Ajuste solicitado en $rf",
                    $abrir('Se pidió un ajuste', '<p>' . Plantillas::esc($nombre) . " ($nivelTxt) pidió ajustar la cotización de <b>$rf</b>.</p><p><b>Comentario:</b> " . Plantillas::esc($com) . '</p>'),
                    'estado_comprador');
                $msg = 'Ajuste solicitado. Adquisiciones volverá a cotizar.';
            } else {
                // Un solo aprobador basta: queda autorizada de inmediato (no hay más niveles).
                $actual = Writer::actualizar($ctxA, 'cmp_requisiciones', $r, ['monto_autorizado' => $monto, 'requiere_direccion' => Dec::cmp($monto, $umbral, 2) > 0]);
                Sesion::comentario("Autorizada por $nombre ($nivelTxt) vía liga de correo" . ($com !== null ? ": $com" : ''));
                Writer::actualizar($ctxA, 'cmp_requisiciones', $actual, ['estado' => 'autorizada']);
                $estado = 'autorizada';
                Writer::insertar($ctxA, 'cmp_dinero', [
                    'id' => Ids::nuevo(),
                    'folio' => $folio,
                    'tipo' => 'solicitud',
                    'monto' => $monto,
                    'notas' => $r['forma_pago'] === 'efectivo' ? 'Solicitud automática de fondos al autorizarse la compra' : 'Solicitud automática de pago al autorizarse la compra',
                    'registrado_por' => 'Sistema',
                    'fecha' => Clock::iso(),
                ]);
                $m = Montos::moneda($monto);
                $forma = (string) $r['forma_pago'];
                $efectivo = $forma === 'efectivo';
                if ($efectivo) {
                    // Efectivo -> Tesorería (caja chica).
                    Notificador::rol($db, $rf, 'tesoreria', "Fondos por entregar · $rf",
                        $abrir('Compra autorizada: fondos por entregar',
                            "<p>La requisición <b>$rf</b> fue autorizada. Monto aprobado: <b>\$$m MXN</b>.</p>"
                            . "<p>Solicitante: $nSol · " . Plantillas::esc($r['area'] !== null ? (string) $r['area'] : null) . '. Registra la entrega con tu folio de caja chica y el tipo de gasto.</p>'),
                        'tesoreria_fondos');
                } else {
                    // Transferencia o tarjeta -> Cuentas por pagar. Nunca la CLABE ni la dirección fiscal en el correo (se ven en la plataforma).
                    $prov = $r['proveedor_id'] !== null ? $db->uno('SELECT nombre_comercial, razon_social, rfc FROM cmp_proveedores WHERE id = ?', [(string) $r['proveedor_id']]) : null;
                    $provHtml = $prov === null ? '' : '<p>Proveedor: <b>' . Plantillas::esc((string) $prov['nombre_comercial']) . '</b>'
                        . ($prov['razon_social'] !== null ? ' · ' . Plantillas::esc((string) $prov['razon_social']) : '')
                        . ($prov['rfc'] !== null ? ' · RFC ' . Plantillas::esc((string) $prov['rfc']) : '') . '</p>';
                    Notificador::rol($db, $rf, 'cuentas_por_pagar', "Pago pendiente · $rf",
                        $abrir('Compra autorizada: pago pendiente',
                            "<p>La requisición <b>$rf</b> fue autorizada. Monto aprobado: <b>\$$m MXN</b>. Forma de pago: <b>" . Proveedores::etiquetaForma($forma) . '</b>.</p>'
                            . $provHtml
                            . "<p>Solicitante: $nSol · " . Plantillas::esc($r['area'] !== null ? (string) $r['area'] : null) . '. Registra el pago (referencia, fecha y comprobante) en la pestaña Dinero de la requisición.</p>'),
                        'pago_pendiente');
                }
                Outbox::encolar($db, (string) $r['solicitante_correo'], (string) $r['solicitante_nombre'], "Tu requisición $rf fue autorizada",
                    $solicitanteHtml('Requisición autorizada', "<p>Hola $nSol,</p><p>La requisición <b>$rf</b> fue autorizada. Sigue su avance con la liga de seguimiento.</p>"),
                    'estado_solicitante', $rf);
                Notificador::rol($db, $rf, 'comprador', "Requisición $rf autorizada",
                    $abrir('Requisición autorizada', $efectivo
                        ? "<p><b>$rf</b> fue autorizada por \$$m MXN. Tesorería recibió la solicitud de fondos; podrás comprar cuando el dinero esté entregado.</p>"
                        : "<p><b>$rf</b> fue autorizada por \$$m MXN. Cuentas por pagar recibió la solicitud de pago; podrás comprar cuando el pago esté registrado.</p>"),
                    'estado_comprador');
                $msg = $efectivo ? 'Autorizada. Se solicitó el dinero a Tesorería.' : 'Autorizada. Se envió el pago a Cuentas por pagar.';
            }
            return ['ok' => true, 'folio' => $rf, 'estado' => $estado, 'mensaje' => $msg];
        });
    }
}
