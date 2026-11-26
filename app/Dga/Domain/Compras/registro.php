<?php
declare(strict_types=1);

/**
 * FASE B2 (Compras indirectas). Este archivo lo carga el arranque en cada petición (DgaServiceProvider). Aquí se REGISTRAN:
 *   - los guards equivalentes a los triggers cmp_* de Postgres (ver Guards/);
 *   - las RPC cmp_* (ver Servicios/): públicas (formulario, directorio, crear, consultar, confirmar recibido, ver y aprobar por token)
 *     y con sesión (cambiar estado, solicitar autorización).
 * Las funciones internas de reglas (elegibilidad, topes, montos, emisión de ligas, correos) NO son RPC: son clases de este módulo
 * (Aprobadores, Montos, Reglas, Servicios\Autorizacion, Correo\Plantillas, Correo\Outbox).
 * Las migraciones propias van en database/migrations/m2xx_compras_*.sql. Ver ARQUITECTURA.md.
 */

use Dga\Ctx;
use Dga\Domain\Compras\Guards\AprobacionesGuard;
use Dga\Domain\Compras\Guards\BloqueoGuard;
use Dga\Domain\Compras\Guards\CotizacionesGuard;
use Dga\Domain\Compras\Guards\DineroGuard;
use Dga\Domain\Compras\Guards\ParticipantesGuard;
use Dga\Domain\Compras\Guards\ProfilesGuard;
use Dga\Domain\Compras\Guards\ProveedoresGuard;
use Dga\Domain\Compras\Guards\RequisicionesGuard;
use Dga\Domain\Compras\Guards\TokensGuard;
use Dga\Domain\Compras\Servicios\Autorizacion;
use Dga\Domain\Compras\Servicios\Requisiciones;
use Dga\Guards\Guards;
use Dga\Rpc\Params;
use Dga\Rpc\Rpc;

// ------------------------------------------------------------------------------------------------ guards (triggers de Postgres)
Guards::registrar('cmp_requisiciones', new RequisicionesGuard());     // antes_update (022) + despues_insert (013)
Guards::registrar('cmp_aprobaciones', new AprobacionesGuard());       // antes_insert (022) + despues_insert (013)
Guards::registrar('cmp_partidas', new BloqueoGuard('cmp_partidas'));                    // cmp_bloquear_si_autorizada
Guards::registrar('cmp_cotizaciones', new CotizacionesGuard());       // bloqueo (cmp_bloquear_si_autorizada) + registro de compra menor (excluyente, uno por requisición)
Guards::registrar('cmp_cotizacion_items', new BloqueoGuard('cmp_cotizacion_items'));
Guards::registrar('cmp_tokens', new TokensGuard());                   // cmp_tokens_antes_update
Guards::registrar('cmp_participantes', new ParticipantesGuard());     // cmp_participantes_guard (022)
Guards::registrar('profiles', new ProfilesGuard());                   // profiles_participante_guard (022)
Guards::registrar('cmp_proveedores', new ProveedoresGuard());       // catálogo de proveedores: formato, obligatoriedad, RFC único, baja con motivo, separación de funciones
Guards::registrar('cmp_dinero', new DineroGuard());                 // el canal de pago (efectivo / transferencia / tarjeta) sigue la forma de pago de la requisición

// ------------------------------------------------------------------------------------------------ RPC públicas (anon + sesión)
Rpc::registrar('cmp_directorio_publico', static fn (Ctx $ctx, Params $p): array => Requisiciones::directorioPublico($ctx), ['publico' => true]);
Rpc::registrar('cmp_formulario_publico', static fn (Ctx $ctx, Params $p): array => Requisiciones::formularioPublico($ctx), ['publico' => true]);
Rpc::registrar('cmp_crear_requisicion', static fn (Ctx $ctx, Params $p): array => Requisiciones::crear($ctx, $p->todos()['payload'] ?? null), ['publico' => true]);
Rpc::registrar('cmp_consultar_requisicion', static fn (Ctx $ctx, Params $p): ?array => Requisiciones::consultar($ctx, $p->texto('p_folio'), $p->texto('p_token')), ['publico' => true]);
Rpc::registrar('cmp_confirmar_recibido', static fn (Ctx $ctx, Params $p): array => Requisiciones::confirmarRecibido($ctx, $p->texto('p_folio'), $p->texto('p_token')), ['publico' => true]);
Rpc::registrar('cmp_ver_para_aprobar', static fn (Ctx $ctx, Params $p): ?array => Autorizacion::verParaAprobar($ctx, $p->texto('p_token')), ['publico' => true]);
Rpc::registrar('cmp_aprobar_por_token', static fn (Ctx $ctx, Params $p): array => Autorizacion::aprobarPorToken($ctx, $p->texto('p_token'), $p->texto('p_decision'), $p->texto('p_comentario')), ['publico' => true]);

// ------------------------------------------------------------------------------------------------ RPC con sesión (cualquier rol: las reglas por rol las aplican los guards, como en Postgres)
Rpc::registrar('cmp_cambiar_estado', static function (Ctx $ctx, Params $p): mixed {
    Requisiciones::cambiarEstado($ctx, (string) $p->texto('p_folio', true), (string) $p->texto('p_a', true), $p->texto('p_comentario'));
    return null;
});
Rpc::registrar('cmp_solicitar_autorizacion', static fn (Ctx $ctx, Params $p): int => Autorizacion::solicitar(
    $ctx,
    (string) $p->texto('p_folio', true),
    $p->texto('p_nivel'),
    $p->texto('p_asunto'),
    $p->texto('p_html', false, null, 5000000)   // el límite de negocio (200,000) lo valida Autorizacion::solicitar con el mensaje original
));
