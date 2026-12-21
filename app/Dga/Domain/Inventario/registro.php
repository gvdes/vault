<?php
declare(strict_types=1);

/**
 * FASE B1 (Inventario). Lo carga el arranque en cada petición (DgaServiceProvider). Registra:
 *   - los guards equivalentes a los triggers de Postgres (010 y 015) sobre inv_equipos, inv_materiales, inv_auditorias e
 *     inv_auditoria_items (el orden de registro es el orden de ejecución);
 *   - los de la Fase 1 «solo inventario»: árbol de ubicaciones, responsable ligado al Directorio, candado de baja de personal y cargos por pérdida;
 *   - las RPC de inventario: verificar_equipo, verificar_material, trasladar_material y auditoria_publica_{obtener,marcar,enviar}.
 * Las restricciones por dominio/área de 010 que eran POLÍTICAS (RLS) viven en config/dga_politicas.php (Policy\Predicados).
 */

use Dga\Domain\Inventario\AuditoriaItemsInmutableGuard;
use Dga\Domain\Inventario\AuditoriaPublica;
use Dga\Domain\Inventario\AuditoriasInmutableGuard;
use Dga\Domain\Inventario\CargosPerdidaGuard;
use Dga\Domain\Inventario\EquiposOperadoresGuard;
use Dga\Domain\Inventario\EquiposResponsableGuard;
use Dga\Domain\Inventario\EquiposSerieGuard;
use Dga\Domain\Inventario\MaterialesOperadoresGuard;
use Dga\Domain\Inventario\ParticipantesBajaGuard;
use Dga\Domain\Inventario\ResponsivasResponsableGuard;
use Dga\Domain\Inventario\TrasladarMaterial;
use Dga\Domain\Inventario\UbicacionesGuard;
use Dga\Domain\Inventario\VerificarQr;
use Dga\Guards\Guards;
use Dga\Rpc\Rpc;

// ---- Guards (triggers BEFORE de Postgres) ------------------------------------------------------------------------------
Guards::registrar('inv_equipos', new EquiposOperadoresGuard());      // inv_equipos_guard_operadores (010)
Guards::registrar('inv_equipos', new EquiposSerieGuard());           // inv_equipos_numero_serie_uq (010 §5), con mensaje claro
Guards::registrar('inv_equipos', new EquiposResponsableGuard());      // responsable ligado al Directorio (m104): existe y activo, nombre/puesto sincronizados, asignado exige responsable
Guards::registrar('inv_responsivas', new ResponsivasResponsableGuard()); // responsable_id de la responsiva (m104)
Guards::registrar('inv_ubicaciones', new UbicacionesGuard());        // árbol de ubicaciones (m103)
Guards::registrar('inv_cargos_perdida', new CargosPerdidaGuard());   // estado del cobro, valor calculado inmutable y aviso por correo (m105)
Guards::registrar('cmp_participantes', new ParticipantesBajaGuard()); // candado: no se da de baja a quien tiene equipos sin devolver ni cargo (m104)
Guards::registrar('inv_materiales', new MaterialesOperadoresGuard()); // inv_materiales_guard_operadores (010)
Guards::registrar('inv_auditorias', new AuditoriasInmutableGuard());  // inv_auditorias_inmutable (015)
Guards::registrar('inv_auditoria_items', new AuditoriaItemsInmutableGuard()); // inv_auditoria_items_inmutable (015)

// ---- RPC públicas (sin sesión) --------------------------------------------------------------------------------------------
Rpc::registrar('verificar_equipo', [VerificarQr::class, 'equipo'], ['publico' => true]);
Rpc::registrar('verificar_material', [VerificarQr::class, 'material'], ['publico' => true]);
Rpc::registrar('auditoria_publica_obtener', [AuditoriaPublica::class, 'obtener'], ['publico' => true]);
Rpc::registrar('auditoria_publica_marcar', [AuditoriaPublica::class, 'marcar'], ['publico' => true]);
Rpc::registrar('auditoria_publica_enviar', [AuditoriaPublica::class, 'enviar'], ['publico' => true]);

// ---- RPC con rol: admin y mantenimiento (el rol se valida dentro para devolver el mismo mensaje de Postgres) ---------------
Rpc::registrar('trasladar_material', [TrasladarMaterial::class, 'ejecutar'], ['publico' => true]);
