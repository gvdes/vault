<?php
declare(strict_types=1);

/**
 * Extensión de PRUEBA de las suites t2x (Compras): la carga el harness con config.bootstrap_extra. NO forma parte de la aplicación.
 * Expone, SOLO en pruebas, dos RPC de apoyo:
 *   - t2_writer:  escribe con Writer tal como lo haría una RPC SECURITY DEFINER de Postgres: se SALTA el motor de permisos (Policy)
 *                 pero NO los guards. Sirve para comprobar que los guards bastan por sí solos (aunque alguien llegara por otra puerta).
 *   - t2_interna: llama a las funciones internas de reglas (que en Postgres no eran ejecutables por la API) para probarlas una a una.
 * Se pueden llamar con o sin sesión (publico) para poder probar con cualquier rol, anónimo incluido.
 */

use Dga\Clock;
use Dga\Ctx;
use Dga\Domain\Compras\Aprobadores;
use Dga\Domain\Compras\Cfg;
use Dga\Domain\Compras\Correo\Notificador;
use Dga\Domain\Compras\Correo\Outbox;
use Dga\Domain\Compras\Correo\Plantillas;
use Dga\Domain\Compras\Datos;
use Dga\Domain\Compras\Montos;
use Dga\Domain\Compras\Reglas;
use Dga\Domain\Compras\Sesion;
use Dga\Domain\Compras\Servicios\Autorizacion;
use Dga\Errors\ApiError;
use Dga\Rpc\Params;
use Dga\Rpc\Rpc;
use Dga\Writer;

Rpc::registrar('t2_writer', static function (Ctx $ctx, Params $p): mixed {
    $tabla = (string) $p->texto('p_tabla', true);
    $op = (string) $p->texto('p_op', true);
    $sistema = $p->booleano('p_sistema', false) === true;
    $com = $p->texto('p_comentario') ?? '';
    return Sesion::con(['sistema' => $sistema, 'comentario' => $com], static function () use ($ctx, $p, $tabla, $op): mixed {
        $fila = json_decode((string) json_encode($p->todos()['p_fila'] ?? new \stdClass()), true);
        if ($op === 'insertar') {
            return Writer::insertar($ctx, $tabla, $fila);
        }
        $donde = json_decode((string) json_encode($p->todos()['p_donde'] ?? new \stdClass()), true);
        $viejo = Writer::leer($ctx, $tabla, $donde, true);
        if ($viejo === null) {
            throw ApiError::regla('t2_writer: fila no encontrada.');
        }
        return Writer::actualizar($ctx, $tabla, $viejo, $fila);
    });
}, ['publico' => true]);

Rpc::registrar('t2_interna', static function (Ctx $ctx, Params $p): mixed {
    $db = $ctx->db;
    $fn = (string) $p->texto('p_fn', true);
    $a = json_decode((string) json_encode($p->todos()['p_args'] ?? []), true);
    $a = is_array($a) ? array_values($a) : [];
    $sis = Ctx::sistema($db, $ctx->cfg, 'Prueba interna');
    switch ($fn) {
        case 'tope_cubre':
            return Aprobadores::topeCubre($a[0] ?? null, $a[1] ?? null);
        case 'participante_elegible':
            return Aprobadores::participanteElegible($db, $a[0] ?? null, (float) ($a[1] ?? 0));
        case 'hay_elegible':
            return Aprobadores::hayElegible($db, (float) ($a[0] ?? 0));
        case 'usuario_puede_aprobar':
            return Aprobadores::usuarioPuedeAprobar($ctx, (float) ($a[0] ?? 0));
        case 'aprobacion_valida':
            return Aprobadores::aprobacionValida($db, $a[0] ?? null, $a[1] ?? null, (float) ($a[2] ?? 0));
        case 'niveles':
            return Reglas::niveles();
        case 'monto_cotizacion':
            return Montos::cotizacion($db, (string) $a[0]);
        case 'subtotal_cotizacion':
            return Montos::subtotal($db, (string) $a[0]);
        case 'monto_elegido':
            return Montos::elegido($db, (string) $a[0]);
        case 'transicion_valida':
            return Reglas::transicionValida($a[0] ?? null, $a[1] ?? null);
        case 'rol_puede_estado':
            return Reglas::rolPuedeEstado($a[0] ?? null, $a[1] ?? null, $a[2] ?? null);
        case 'requisitos_estado':
            return Reglas::requisitosEstado($db, (string) $a[0], (string) $a[1]);
        case 'emitir_aprobacion':
            return Autorizacion::emitir($sis, (string) $a[0], (string) $a[1], $a[2] ?? null, $a[3] ?? null);
        case 'avisar_direccion':
            return Autorizacion::avisarDireccion($sis, (string) $a[0]);
        case 'notificar_rol':
            return Notificador::rol($db, $a[0] ?? null, (string) $a[1], (string) $a[2], (string) $a[3], (string) $a[4]);
        case 'encolar':
            return Outbox::encolar($db, (string) $a[0], $a[1] ?? null, (string) $a[2], (string) $a[3], (string) $a[4], $a[5] ?? null);
        case 'cfg_num':
            return Cfg::num($db, (string) $a[0], (float) $a[1]);
        case 'cfg_texto':
            return Cfg::texto($db, (string) $a[0], (string) $a[1]);
        case 'cfg_lista':
            return Cfg::lista($db, (string) $a[0]);
        case 'url_base':
            return Cfg::urlBase($db);
        case 'esc':
            return Plantillas::esc($a[0] ?? null);
        case 'html':
            return Plantillas::html((string) $a[0], $a[1] ?? null, $a[2] ?? null, $a[3] ?? null, $a[4] ?? null, $a[5] ?? null);
        case 'estado_label':
            return Plantillas::estadoLabel($a[0] ?? null);
        case 'nivel_label':
            return Plantillas::nivelLabel($a[0] ?? null);
        case 'partidas_html':
            return Plantillas::partidasHtml($db, (string) $a[0]);
        case 'cadena_aprobacion_html':
            return Plantillas::cadenaAprobacionHtml($db, (string) $a[0]);
        case 'comparativo_html':
            return Plantillas::comparativoHtml($db, (string) $a[0]);
        case 'resumen_aprobacion_html':
            return Plantillas::resumenAprobacionHtml($db, (string) $a[0]);
        case 'desde_autorizacion':
            return Reglas::desdeAutorizacion($db, (string) $a[0]);
        case 'nivel_aprobado':
            return Reglas::nivelAprobado($db, (string) $a[0], (string) $a[1], $a[2] ?? null);
        case 'ahora':
            return Clock::iso();
    }
    throw ApiError::regla("t2_interna: función desconocida «$fn».");
}, ['publico' => true]);
