<?php
declare(strict_types=1);

/**
 * MOTOR DE PERMISOS (reemplaza a las políticas RLS de Postgres). Derivado línea por línea de reference/pg-schema.json
 * (pg_policies, estado FINAL tras las migraciones 001..022). Regla de oro: lo que no está aquí NO se expone por la API
 * REST (deny by default); un rol sin regla para un comando recibe 403; DELETE no existe para nadie (405).
 *
 * Formato por tabla:
 *   'select' | 'insert' | 'update' => lista de reglas (se combinan con OR, igual que las políticas PERMISSIVE de Postgres)
 *   regla = [
 *     'roles'    => ['admin', ...]   roles que la usan; '*' = cualquier usuario con sesión; 'anon' = sin sesión
 *     'donde'    => [predicado, ...] (AND) condición sobre la fila: en select/update-USING la fila existente; en insert la nueva
 *     'check'    => [predicado, ...] solo update: condición sobre la fila NUEVA (WITH CHECK). Si falta, es igual a 'donde'
 *                                    (así se comporta Postgres cuando with_check es NULL)
 *     'columnas' => ['a','b']        columnas que esta regla permite escribir (omitida = todas)
 *   ]
 *   'ocultas' => columnas que la API nunca devuelve ni acepta (secretos)
 *
 * Predicados (ver src/Policy/Predicados.php):
 *   ['siempre'] ['nunca'] ['igual', col, valor] ['en', col, [valores]] ['no_like', col, 'patron%']
 *   ['area_familia', col]        inv_area_permitida(rol, familia_id)          (010)
 *   ['area_equipo', col]         inv_equipo_area_permitida(rol, equipo_id)    (010)
 *   ['nulo_o_area_equipo', col]  equipo_id IS NULL OR inv_equipo_area_permitida
 *   ['tipo_auditoria', col]      inv_auditoria_tipo_permitido(rol, tipo)      (010)
 *   ['area_auditoria', col]      inv_auditoria_area_permitida(rol, auditoria_id)
 *   ['tipo_solicitud', col]      inv_solicitud_area_permitida(rol, tipo)
 *   ['propio_pendiente']         creado_por = auth.uid() AND estado = 'pendiente'
 *
 * NOTA: las restricciones que en Postgres eran TRIGGERS (guards por columna de equipos/materiales/participantes/perfiles,
 * bloqueo de cotizaciones tras autorizar, etc.) NO están aquí: son de las fases B (src/Guards). Ver ARQUITECTURA.md §Triggers.
 */

$AUTH = ['*'];                                                         // cualquier usuario con sesión (rol cualquiera)
$TODOS_CMP = ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'capturista', 'mantenimiento', 'talento'];
$OPERADORES = ['admin', 'adquisiciones', 'capturista', 'mantenimiento'];
$ADMIN_ADQ = ['admin', 'adquisiciones'];
$ADMIN_ADQ_MTTO = ['admin', 'adquisiciones', 'mantenimiento'];
$ADMIN_MTTO = ['admin', 'mantenimiento'];
$ADMIN = ['admin'];
$CMP_LECT_PARTIDAS = ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'capturista', 'mantenimiento'];

/** Atajo: tabla con select/insert/update por listas de roles (sin condiciones de fila). */
$simple = static fn (array $sel, array $ins, array $upd): array => [
    'select' => [['roles' => $sel]],
    'insert' => $ins ? [['roles' => $ins]] : [],
    'update' => $upd ? [['roles' => $upd]] : [],
];

return [
    'version' => 1,
    'roles' => ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'talento', 'solicitante'],
    'tablas' => [
        // ------------------------------------------------------------------ catálogos de inventario
        // Árbol de ubicaciones (m103): los custodios (admin, capturista = TI, mantenimiento) dan de alta, editan, mueven, dan de baja y reactivan.
        // Las reglas (raíz/hijo por tipo, profundidad 6, sin ciclos, hermanos únicos, baja con motivo y vacía, lat/lng solo en sitios) las aplica
        // Domain/Inventario/UbicacionesGuard. Lee cualquiera (también sin sesión: el formulario público de solicitudes elige sucursal).
        'inv_ubicaciones' => [
            'select' => [['roles' => ['anon', '*']]],
            // Talento abre y cierra sucursales (igual que el alta y baja de personal); el inventario sigue siendo de solo lectura para él.
            'insert' => [['roles' => ['admin', 'capturista', 'mantenimiento', 'talento']]],
            'update' => [['roles' => ['admin', 'capturista', 'mantenimiento', 'talento']]],
        ],
        'inv_familias' => [
            'select' => [['roles' => ['anon', '*']]],
            'insert' => [['roles' => ['admin', 'capturista']]],
            'update' => [['roles' => ['admin', 'capturista']]],
        ],
        'inv_proveedores' => $simple($AUTH, $ADMIN_ADQ_MTTO, $ADMIN_ADQ_MTTO),

        // ------------------------------------------------------------------ inventario de Sistemas (equipo serializado)
        'inv_equipos' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [['roles' => $OPERADORES, 'donde' => [['area_familia', 'familia_id']]]],
            'update' => [['roles' => $OPERADORES, 'donde' => [['area_familia', 'familia_id']]]],
            // Triggers (B1): inv_equipos_guard_operadores (los operadores no tocan evidencia de compra).
        ],
        'inv_equipos_movimientos' => $simple($AUTH, $OPERADORES, $ADMIN),
        'inv_responsivas' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [
                ['roles' => ['admin']],
                ['roles' => ['capturista', 'mantenimiento'], 'donde' => [['area_equipo', 'equipo_id']]],
            ],
            'update' => [
                ['roles' => ['admin']],
                ['roles' => ['capturista', 'mantenimiento'], 'donde' => [['area_equipo', 'equipo_id']]],
            ],
        ],
        'inv_cargos_perdida' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [
                ['roles' => ['admin']],
                ['roles' => ['capturista', 'mantenimiento'], 'donde' => [['nulo_o_area_equipo', 'equipo_id']]],
            ],
            // Talento da seguimiento al cobro de las bajas con adeudo: solo el estado del cobro, su resolución y el valor cobrado (y valor_calculado
            // nunca se edita: lo impone Domain/Inventario/CargosPerdidaGuard, igual que quién puede cambiar cada columna).
            'update' => [
                ['roles' => ['admin']],
                ['roles' => ['talento'], 'columnas' => ['valor_cobrado', 'estado_cobro', 'fecha_resolucion', 'resuelto_por', 'motivo_resolucion']],
            ],
        ],

        // ------------------------------------------------------------------ inventario de Mantenimiento (por cantidad)
        'inv_materiales' => $simple($AUTH, $ADMIN_ADQ_MTTO, $ADMIN_ADQ_MTTO),   // Trigger (B1): inv_materiales_guard_operadores
        'inv_materiales_entradas' => $simple($AUTH, $ADMIN_ADQ_MTTO, $ADMIN),
        'inv_materiales_salidas' => $simple($AUTH, $ADMIN_MTTO, $ADMIN),
        'inv_mantenimientos_programados' => $simple($AUTH, $ADMIN_MTTO, $ADMIN_MTTO),
        'inv_mantenimientos_historial' => $simple($AUTH, $ADMIN_MTTO, $ADMIN_MTTO),
        'inv_valuacion_snapshots' => $simple($AUTH, ['admin', 'capturista', 'mantenimiento'], $ADMIN),

        // ------------------------------------------------------------------ auditorías físicas
        'inv_auditorias' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [['roles' => $AUTH, 'donde' => [['tipo_auditoria', 'tipo']]]],
            'update' => [['roles' => $AUTH, 'donde' => [['tipo_auditoria', 'tipo']]]],   // Trigger (B1): inv_auditorias_inmutable
        ],
        'inv_auditoria_items' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [['roles' => $AUTH, 'donde' => [['area_auditoria', 'auditoria_id']]]],
            'update' => [['roles' => $AUTH, 'donde' => [['area_auditoria', 'auditoria_id']]]],   // Trigger (B1): inv_auditoria_items_inmutable
        ],
        'inv_auditoria' => [   // bitácora ligera del front (singular)
            'select' => [['roles' => ['admin', 'capturista', 'mantenimiento']]],
            'insert' => [['roles' => $AUTH]],
            'update' => [],
        ],

        // ------------------------------------------------------------------ solicitudes (formulario abierto)
        'inv_solicitudes' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [['roles' => ['anon', '*']]],
            'update' => [
                ['roles' => $AUTH, 'donde' => [['propio_pendiente']]],            // sus propias solicitudes pendientes
                ['roles' => $AUTH, 'donde' => [['tipo_solicitud', 'tipo']]],       // el operador de su dominio y admin
            ],
        ],

        // ------------------------------------------------------------------ bitácora (solo se lee; la escriben los triggers/servicios)
        'inv_bitacora' => [
            'select' => [['roles' => ['admin', 'finanzas']]],
            'insert' => [],
            'update' => [],
        ],

        // ------------------------------------------------------------------ perfiles (cuentas)
        'profiles' => [
            'select' => [['roles' => $AUTH]],
            'insert' => [],   // las cuentas las crea Desarrollo con `php artisan dga:usuario` (no hay registro público)
            // Postgres permitía a admin editar cualquier columna (incluido `role`). Aquí solo nombre visible y ligadura al
            // directorio: roles y contraseñas se cambian únicamente con `php artisan dga:usuario` (menos superficie de escalamiento).
            'update' => [['roles' => ['admin'], 'columnas' => ['display_name', 'participante_id']]],   // Trigger (B2): profiles_participante_guard
            'ocultas' => ['password_hash', 'token_valido_desde'],
        ],

        // ------------------------------------------------------------------ COMPRAS
        'cmp_categorias' => $simple($TODOS_CMP, $ADMIN_ADQ, $ADMIN_ADQ),
        'cmp_catalogo' => $simple($TODOS_CMP, $ADMIN_ADQ, $ADMIN_ADQ),
        'cmp_config' => $simple($TODOS_CMP, $ADMIN, $ADMIN),
        // Adquisiciones (Hugo, Rubén y Mauricio) da de alta, cambia de sucursal y da de baja SOLO a los solicitantes (líderes de área): lo impone
        // ParticipantesGuard (roles viejos y nuevos exactamente ['solicitante']). Mantenimiento (Fase 1 «solo inventario») administra a los
        // COLABORADORES (roles [] o ['solicitante']) para asignarles equipos: lo impone el mismo guard. Quién LEE no cambia. La baja de una persona
        // con equipos sin devolver la bloquea Domain/Inventario/ParticipantesBajaGuard.
        'cmp_participantes' => $simple($TODOS_CMP, ['admin', 'talento', 'capturista', 'adquisiciones', 'mantenimiento'], ['admin', 'talento', 'capturista', 'adquisiciones', 'mantenimiento']),   // Trigger (B2): cmp_participantes_guard
        'cmp_requisiciones' => $simple($CMP_LECT_PARTIDAS, $OPERADORES, $CMP_LECT_PARTIDAS),   // Triggers (B2): antes_update / despues_insert
        'cmp_partidas' => $simple($CMP_LECT_PARTIDAS, $OPERADORES, $ADMIN_ADQ),                // Trigger (B2): cmp_partidas_bloqueo
        'cmp_cotizaciones' => $simple(['admin', 'adquisiciones', 'finanzas'], $ADMIN_ADQ, $ADMIN_ADQ),             // Trigger (B2): cmp_cotizaciones_bloqueo
        'cmp_cotizacion_items' => $simple(['admin', 'adquisiciones', 'finanzas'], $ADMIN_ADQ, $ADMIN_ADQ),          // Trigger (B2): cmp_cotizacion_items_bloqueo
        'cmp_compras' => $simple(['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar'], $ADMIN_ADQ, $ADMIN_ADQ),
        'cmp_recepciones' => [
            'select' => [['roles' => ['admin', 'adquisiciones', 'finanzas', 'capturista', 'mantenimiento']]],
            'insert' => [['roles' => $ADMIN_ADQ]],
            'update' => [
                ['roles' => ['admin']],
                ['roles' => ['capturista'], 'donde' => [['igual', 'destino', 'ti']]],                 // custodio de TI
                ['roles' => ['mantenimiento'], 'donde' => [['igual', 'destino', 'mantenimiento']]],   // custodio de Mantenimiento
            ],
        ],
        'cmp_dinero' => [   // append-only (trigger BD): sin update
            'select' => [['roles' => ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar']]],
            'insert' => [
                ['roles' => ['admin', 'adquisiciones', 'finanzas'], 'donde' => [['igual', 'tipo', 'solicitud']]],
                // Efectivo: Tesorería. Transferencia y tarjeta: SOLO Cuentas por pagar (Tesorería ya no registra transferencias).
                // Que el tipo coincida con la forma de pago de la requisición lo exige Guards/DineroGuard.
                ['roles' => ['admin', 'tesoreria'], 'donde' => [['en', 'tipo', ['entrega_efectivo', 'devolucion_cambio']]]],
                ['roles' => ['admin', 'cuentas_por_pagar'], 'donde' => [['en', 'tipo', ['transferencia', 'pago_tarjeta']]]],
                ['roles' => ['admin', 'adquisiciones', 'tesoreria'], 'donde' => [['igual', 'tipo', 'comprobacion']]],
            ],
            'update' => [],
        ],
        'cmp_aprobaciones' => [   // append-only (trigger BD): solo Finanzas aprueba desde la app; las de correo/ligas las escribe una RPC
            'select' => [['roles' => ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar']]],
            'insert' => [['roles' => ['finanzas'], 'donde' => [['igual', 'via', 'app'], ['igual', 'nivel', 'finanzas']]]],   // Triggers (B2): antes/despues_insert
            'update' => [],
        ],
        'cmp_historial' => [      // append-only (trigger BD): lo escriben las RPC y guards, nunca el cliente
            'select' => [['roles' => $CMP_LECT_PARTIDAS]],
            'insert' => [],
            'update' => [],
        ],
        'cmp_tokens' => [         // las ligas de un solo uso jamás se leen desde la API (policy: using false)
            'select' => [],
            'insert' => [],
            'update' => [],
        ],
        'cmp_notificaciones' => [
            'select' => [['roles' => ['admin'], 'donde' => [['no_like', 'tipo', 'autorizacion%']]]],
            'insert' => [['roles' => ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'capturista', 'mantenimiento']]],
            'update' => [['roles' => ['admin'], 'donde' => [['no_like', 'tipo', 'autorizacion%']]]],
        ],
        // Catálogo de proveedores (solo el proveedor ELEGIDO para una compra): a quién se le paga y con qué cuenta. Lo lee quien interviene en la
        // compra y el pago (también ven la CLABE: «select» filtra filas, no columnas). Adquisiciones registra y completa lo comercial
        // (nombre, dirección, CP, notas), pero NO cambia razón social, RFC, CLABE, tipo, forma de pago ni la baja de un proveedor ya
        // existente (quien compra no decide a quién se le paga): eso es de Cuentas por pagar, Finanzas y Dirección. Lo mismo lo exige
        // Guards/ProveedoresGuard con un mensaje claro; aquí queda como segunda barrera por columna. Sin DELETE (nada se borra).
        'cmp_proveedores' => [
            'select' => [['roles' => ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar']]],
            'insert' => [['roles' => ['admin', 'adquisiciones', 'cuentas_por_pagar']]],
            'update' => [
                ['roles' => ['admin', 'finanzas', 'cuentas_por_pagar']],
                ['roles' => ['adquisiciones'], 'columnas' => ['nombre_comercial', 'direccion_fiscal', 'cp', 'notas', 'updated_at', 'actualizado_por']],
            ],
        ],
        // cmp_emisor_claves y cmp_emisor_control: sin políticas en Postgres => NO expuestas.
    ],
];
