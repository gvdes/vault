<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Guards;

use Dga\Clock;
use Dga\Ctx;
use Dga\Domain\Compras\Aprobadores;
use Dga\Domain\Compras\Datos;
use Dga\Domain\Compras\Montos;
use Dga\Domain\Compras\Sesion;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/**
 * Equivale a cmp_aprobaciones_antes_insert (022) y cmp_aprobaciones_despues_insert (013).
 * Append-only (el UPDATE lo rechaza m004_triggers.sql). Solo decide Finanzas: nivel finanzas; en la app, solo el rol finanzas ligado
 * a un aprobador ELEGIBLE (activo, con rol finanzas y tope que cubra el monto). El servidor fija monto, nombre, vía y correo.
 */
final class AprobacionesGuard extends BaseGuard
{
    public function beforeInsert(Ctx $ctx, array $fila): array
    {
        $db = $ctx->db;
        $sistema = Sesion::$sistema;
        $folio = (string) ($fila['folio'] ?? '');
        $r = Datos::fila($ctx, 'cmp_requisiciones', 'folio = ?', [$folio]);
        if ($r === null) {
            throw ApiError::regla('Requisición no encontrada.');
        }
        if (!in_array($r['estado'], ['en_autorizacion', 'comprada'], true)) {
            throw ApiError::regla('Solo se registran aprobaciones en autorización (o para autorizar una diferencia después de la compra). Estado actual: ' . $r['estado'] . '.');
        }
        if (($fila['nivel'] ?? null) !== 'finanzas') {
            throw ApiError::regla('Solo Finanzas decide: Dirección recibe un aviso informativo y los CEOs ya no participan en la autorización.');
        }
        if ($r['estado'] === 'en_autorizacion') {
            $fila['monto'] = Montos::elegido($db, $folio);
        }
        if (!$sistema) {
            $fila['aprobador_nombre'] = Sesion::usuarioActual($ctx);
            $fila['via'] = 'app';
            // Usuarios con sesión: deben ser un aprobador de Finanzas elegible (sin liga a un participante => no pueden decidir).
            if ($ctx->actorId !== null) {
                if ($ctx->rol !== 'finanzas') {
                    throw ApiError::regla('Solo el rol Finanzas puede registrar decisiones de autorización (Dirección solo consulta y recibe avisos).');
                }
                $pid = $db->valor('SELECT participante_id FROM profiles WHERE id = ?', [$ctx->actorId]);
                if ($pid === null) {
                    throw ApiError::regla('Tu usuario no está ligado a un aprobador de Finanzas del directorio: no puedes decidir. Pide a Dirección que lo ligue.');
                }
                $part = Datos::fila($ctx, 'cmp_participantes', 'id = ?', [(string) $pid]);
                if ($part === null || $part['activo'] !== true || !in_array('finanzas', is_array($part['roles']) ? $part['roles'] : [], true)) {
                    throw ApiError::regla('Tu aprobador del directorio está inactivo o ya no tiene el rol Finanzas: no puedes decidir.');
                }
                // Monto de referencia: el de la cotización elegida; tras la compra (diferencia), el mayor entre lo capturado y lo realmente comprado.
                $monto = $r['estado'] === 'en_autorizacion'
                    ? (float) ($fila['monto'] ?? 0)
                    : max((float) ($fila['monto'] ?? 0), Montos::comprado($db, $folio));
                if (!Aprobadores::topeCubre($part['tope_aprobacion'], $monto)) {
                    throw ApiError::regla('Tu tope de aprobación ($' . Montos::moneda($part['tope_aprobacion']) . ') no cubre esta compra de $' . Montos::moneda($monto) . ': la decide un aprobador con tope suficiente.');
                }
                $fila['aprobador_correo'] = $part['correo'];
            }
        }
        if (in_array($fila['decision'] ?? null, ['rechazada', 'ajuste'], true) && trim((string) ($fila['comentario'] ?? '')) === '') {
            throw ApiError::regla('El comentario es obligatorio al rechazar o pedir ajuste.');
        }
        $fila['fecha'] = Clock::iso();
        return $fila;
    }

    /** Una decisión (de cualquiera del nivel) consume las ligas pendientes de ese nivel: basta UNO. */
    public function afterWrite(Ctx $ctx, string $op, ?array $viejo, array $nuevo): void
    {
        if ($op === 'insert') {
            RequisicionesGuard::cerrarLigas($ctx, (string) $nuevo['folio'], (string) $nuevo['nivel']);
        }
    }
}
