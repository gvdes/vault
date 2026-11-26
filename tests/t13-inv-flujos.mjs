// B1 / Inventario: FLUJOS del front (quasar-app/src/lib/inventario/*.js) reproducidos como la misma secuencia de POST/PATCH,
// en ambos motores (PGlite de referencia y API PHP): alta/asignación/baja de equipos, responsivas, cargos por pérdida, entradas y
// salidas de material, solicitudes (resolverConEquipo / resolverConMaterial / cancelar), snapshots de valuación, mantenimiento
// programado, y la BITÁCORA (quién / qué / antes / después) que dejan.
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'
import { crearPg, crearAmbos, mismaDecision, UID } from './lib/inv-pg.mjs'

export async function correr() {
  const t = new Pruebas('inv-flujos')
  const pg = await crearPg()
  if (!pg) { t.omitida('PGlite no disponible (PGLITE_DIR)'); return t.resumen() }
  const env = await crearEntorno('inv4_' + process.pid, { bootstrapExtra: null })
  try {
    const A = crearAmbos(env, pg)
    const cmp = (desc, par, o) => mismaDecision(t, desc, par, o)
    const ok = (desc, par) => t.ok(par[0].res === 'ok' && par[1].res === 'ok', `${desc} [pg=${par[0].res} php=${par[1].res}]`)
    let seq = 0
    const id = (p) => `${p}-${++seq}`
    // Las bitácoras de las siembras (PG las crea con 'Sistema') no cuentan: se compara solo lo hecho por usuarios.
    await A.sembrar(`
      insert into inv_materiales (id, familia_id, nombre, unidad_medida, cantidad_actual, minimo, costo_unitario, ubicacion_id, descripcion) values
       ('m-1', 'fam-consumible', 'Cloro', 'litro', 10, 3, 5, 'of-compras', 'Desinfectante');
      insert into inv_proveedores (id, nombre) values ('pv-1', 'Proveedor Uno');
    `)

    // ==================================================================== equipos: alta, asignación, baja
    t.grupo('equipos: addEquipo / updateEquipo / baja (secuencias del front)')
    const eq = { id: 'f-e1', familia_id: 'fam-laptops', modelo: 'Lat 5420', marca: 'Dell', numero_serie: 'FL-001', ubicacion_id: 'of-compras', proveedor: 'CDW', fecha_compra: '2026-09-01', numero_factura: 'A-77', costo_total: 15999.5, garantia_meses: 12, estado: 'disponible', qr_code: 'f-e1' }
    ok('capturista da de alta un equipo de Sistemas', await A.ins('capturista', 'inv_equipos', eq))
    ok('...y registra el movimiento «asignacion» (Alta de equipo)', await A.ins('capturista', 'inv_equipos_movimientos', { id: 'f-m1', equipo_id: 'f-e1', fecha: '2026-10-26T09:00:00.000Z', tipo: 'asignacion', ubicacion_nueva_id: 'of-compras', estado_nuevo: 'disponible', motivo: 'Alta de equipo', registrado_por: 'Uriel' }))
    cmp('misma serie en otro equipo -> duplicado', await A.ins('capturista', 'inv_equipos', { ...eq, id: 'f-e1b', qr_code: 'x' }))
    ok('asignar: PATCH ubicación, usuario, estado y fecha (updated_at del cliente)', await A.upd('capturista', 'inv_equipos', 'f-e1', { ubicacion_id: 'of-talento', usuario_asignado: 'Ana López', puesto: 'Analista', estado: 'asignado', fecha_asignacion: '2026-10-26', updated_at: '2026-10-26T09:05:00.000Z' }))
    ok('...movimiento «reasignacion»', await A.ins('capturista', 'inv_equipos_movimientos', { id: 'f-m2', equipo_id: 'f-e1', fecha: '2026-10-26T09:05:00.000Z', tipo: 'reasignacion', ubicacion_anterior_id: 'of-compras', ubicacion_nueva_id: 'of-talento', usuario_nuevo: 'Ana López', estado_anterior: 'disponible', estado_nuevo: 'asignado' }))
    ok('cambio de estado a en_reparacion', await A.upd('capturista', 'inv_equipos', 'f-e1', { estado: 'en_reparacion', updated_at: '2026-10-26T10:00:00.000Z' }))
    ok('...movimiento «cambio_estado»', await A.ins('capturista', 'inv_equipos_movimientos', { id: 'f-m3', equipo_id: 'f-e1', fecha: '2026-10-26T10:00:00.000Z', tipo: 'cambio_estado', estado_anterior: 'asignado', estado_nuevo: 'en_reparacion' }))
    cmp('capturista NO corrige el costo de lo ya registrado', await A.upd('capturista', 'inv_equipos', 'f-e1', { costo_total: 1 }))
    ok('adquisiciones SÍ corrige el costo y la factura', await A.upd('adquisiciones', 'inv_equipos', 'f-e1', { costo_total: 16100, numero_factura: 'A-77-bis' }))
    ok('baja del equipo (estado baja)', await A.upd('capturista', 'inv_equipos', 'f-e1', { estado: 'baja', updated_at: '2026-10-26T11:00:00.000Z' }))
    ok('...movimiento «baja»', await A.ins('capturista', 'inv_equipos_movimientos', { id: 'f-m4', equipo_id: 'f-e1', fecha: '2026-10-26T11:00:00.000Z', tipo: 'baja', estado_anterior: 'en_reparacion', estado_nuevo: 'baja', motivo: 'Pérdida' }))
    cmp('movimientos: tipo inválido -> CHECK', await A.ins('capturista', 'inv_equipos_movimientos', { id: 'f-m5', equipo_id: 'f-e1', tipo: 'robo' }))
    cmp('movimientos: equipo inexistente -> FK', await A.ins('capturista', 'inv_equipos_movimientos', { id: 'f-m6', equipo_id: 'nada', tipo: 'baja' }))
    cmp('movimientos: nadie los corrige salvo admin (capturista)', await A.upd('capturista', 'inv_equipos_movimientos', 'f-m4', { motivo: 'x' }))
    ok('movimientos: admin sí', await A.upd('admin', 'inv_equipos_movimientos', 'f-m4', { motivo: 'Pérdida confirmada' }))
    const eqM = { id: 'f-e2', familia_id: 'fam-herramienta', modelo: 'Taladro', numero_serie: 'FL-002', estado: 'disponible', costo_total: 2000 }
    ok('mantenimiento da de alta una herramienta serializada', await A.ins('mantenimiento', 'inv_equipos', eqM))
    cmp('capturista NO puede dar de baja la herramienta (otro dominio)', await A.upd('capturista', 'inv_equipos', 'f-e2', { estado: 'baja' }))
    ok('mantenimiento la asigna', await A.upd('mantenimiento', 'inv_equipos', 'f-e2', { estado: 'asignado', usuario_asignado: 'Luis', ubicacion_id: 'of-compras' }))

    // ==================================================================== responsivas y cargos por pérdida
    t.grupo('responsivas y cargos por pérdida')
    const resp = (rid, eid, extra = {}) => ({ id: rid, equipo_id: eid, folio: `RESP-2026-${rid}`, fecha: '2026-10-26', tipo: 'entrega', responsable: 'Ana López', puesto: 'Analista', ubicacion_id: 'of-talento', entregado_por: 'Uriel', estado_equipo: 'asignado', ...extra })
    ok('capturista registra la responsiva de un equipo de Sistemas', await A.ins('capturista', 'inv_responsivas', resp('r1', 'f-e1')))
    cmp('capturista NO registra responsiva de equipo de Mantenimiento', await A.ins('capturista', 'inv_responsivas', resp('r2', 'f-e2')))
    ok('mantenimiento sí la de su herramienta', await A.ins('mantenimiento', 'inv_responsivas', resp('r3', 'f-e2')))
    ok('adjuntar el documento firmado (PATCH)', await A.upd('capturista', 'inv_responsivas', 'r1', { documento_url: 'http://x/doc.pdf' }))
    cmp('estado_equipo inválido -> CHECK', await A.ins('capturista', 'inv_responsivas', resp('r4', 'f-e1', { estado_equipo: 'roto' })))
    ok('devolución', await A.ins('capturista', 'inv_responsivas', resp('r5', 'f-e1', { tipo: 'devolucion' })))
    ok('responsiva_url del equipo (PATCH permitido a operadores)', await A.upd('capturista', 'inv_equipos', 'f-e1', { responsiva_url: 'http://x/r.pdf' }))
    const cargo = (cid, eid, extra = {}) => ({ id: cid, equipo_id: eid, usuario_afectado: 'Ana López', valor_calculado: 8000.4, valor_cobrado: 4000.2, motivo: 'Pérdida', autorizado_por: 'Dirección', ...extra })
    ok('capturista registra cargo por pérdida de equipo de Sistemas', await A.ins('capturista', 'inv_cargos_perdida', cargo('c1', 'f-e1')))
    cmp('capturista NO registra cargo sobre equipo de Mantenimiento', await A.ins('capturista', 'inv_cargos_perdida', cargo('c2', 'f-e2')))
    ok('mantenimiento registra el de su equipo', await A.ins('mantenimiento', 'inv_cargos_perdida', cargo('c3', 'f-e2')))
    cmp('solo admin corrige un cargo', await A.upd('capturista', 'inv_cargos_perdida', 'c1', { valor_cobrado: 0 }))
    ok('admin corrige un cargo', await A.upd('admin', 'inv_cargos_perdida', 'c1', { valor_cobrado: 5000, notas: 'ajustado' }))

    // ==================================================================== materiales: alta, entrada, salida
    t.grupo('materiales: addMaterial / registrarEntrada / registrarSalida')
    ok('mantenimiento da de alta un material', await A.ins('mantenimiento', 'inv_materiales', { id: 'm-n', familia_id: 'fam-material', nombre: 'Cinta aislante', unidad_medida: 'rollo', cantidad_actual: 0, minimo: 5, costo_unitario: 0, ubicacion_id: 'of-compras', descripcion: 'Cinta eléctrica negra' }))
    ok('registrarEntrada: INSERT de la entrada (con factura)', await A.ins('mantenimiento', 'inv_materiales_entradas', { id: 'en1', material_id: 'm-n', fecha: '2026-10-26', cantidad: 20, costo_unitario: 18.5, proveedor: 'Truper', proveedor_id: null, numero_factura: 'F-100', quien_recibio: 'Luis' }))
    ok('...y PATCH del material: existencia sube y se anota el costo', await A.upd('mantenimiento', 'inv_materiales', 'm-n', { cantidad_actual: 20, ultimo_costo: 18.5, costo_unitario: 18.5, updated_at: '2026-10-26T12:00:00.000Z' }))
    ok('segunda entrada con el MISMO costo (el PATCH solo sube existencia)', await A.ins('mantenimiento', 'inv_materiales_entradas', { id: 'en2', material_id: 'm-n', fecha: '2026-10-26', cantidad: 5.5, costo_unitario: 18.5 }))
    ok('...PATCH', await A.upd('mantenimiento', 'inv_materiales', 'm-n', { cantidad_actual: 25.5, ultimo_costo: 18.5, costo_unitario: 18.5 }))
    cmp('entrada con compra_ref duplicada -> duplicado', await A.ins('mantenimiento', 'inv_materiales_entradas', { id: 'en3', material_id: 'm-n', cantidad: 1, compra_ref: 'CR-1' }).then(async () => A.ins('mantenimiento', 'inv_materiales_entradas', { id: 'en4', material_id: 'm-n', cantidad: 1, compra_ref: 'CR-1' })))
    cmp('capturista NO registra entradas', await A.ins('capturista', 'inv_materiales_entradas', { id: 'en5', material_id: 'm-n', cantidad: 1 }))
    ok('adquisiciones SÍ registra entradas (carga stock)', await A.ins('adquisiciones', 'inv_materiales_entradas', { id: 'en6', material_id: 'm-n', cantidad: 3 }))
    cmp('mantenimiento NO corrige una entrada ya hecha (solo admin)', await A.upd('mantenimiento', 'inv_materiales_entradas', 'en1', { numero_factura: 'OTRA' }))
    ok('admin corrige el número de factura de la entrada', await A.upd('admin', 'inv_materiales_entradas', 'en1', { numero_factura: 'F-100-A' }))
    ok('registrarSalida: INSERT de la salida', await A.ins('mantenimiento', 'inv_materiales_salidas', { id: 'sa1', material_id: 'm-n', fecha: '2026-10-26', cantidad: 4.25, motivo: 'Uso en sucursal', ubicacion_destino_id: 'of-talento', quien_solicito: 'Gerente', quien_entrego: 'Luis', tipo: 'consumo' }))
    ok('...PATCH: baja la existencia', await A.upd('mantenimiento', 'inv_materiales', 'm-n', { cantidad_actual: 21.25 }))
    cmp('salida: tipo inválido -> CHECK', await A.ins('mantenimiento', 'inv_materiales_salidas', { id: 'sa2', material_id: 'm-n', cantidad: 1, tipo: 'regalo' }))
    cmp('capturista NO registra salidas', await A.ins('capturista', 'inv_materiales_salidas', { id: 'sa3', material_id: 'm-n', cantidad: 1 }))
    cmp('mantenimiento NO puede cambiar el costo en una salida (existencia baja)', await A.upd('mantenimiento', 'inv_materiales', 'm-n', { cantidad_actual: 20, costo_unitario: 1 }))
    cmp('mantenimiento NO renombra el material', await A.upd('mantenimiento', 'inv_materiales', 'm-n', { nombre: 'Otra cosa' }))
    ok('mantenimiento edita el detalle (descripcion) y la ubicación', await A.upd('mantenimiento', 'inv_materiales', 'm-n', { descripcion: 'Cinta de 19 mm', ubicacion_id: 'of-talento' }))
    ok('proveedores: mantenimiento da de alta y edita', await A.ins('mantenimiento', 'inv_proveedores', { id: 'pv-2', nombre: 'Truper', contacto: 'Juan' }))
    ok('proveedores: edita', await A.upd('mantenimiento', 'inv_proveedores', 'pv-2', { telefono: '555-1', activo: false }))
    cmp('proveedores: capturista NO escribe', await A.ins('capturista', 'inv_proveedores', { id: 'pv-3', nombre: 'X' }))

    // ==================================================================== solicitudes
    t.grupo('solicitudes: crearSolicitud / resolver / cancelar')
    const sol = (sid, extra = {}) => ({ id: sid, tipo: 'sistemas', subtipo: 'equipo_nuevo', familia_id: 'fam-laptops', ubicacion_id: 'of-talento', solicitante_nombre: 'Gerente Talento', descripcion: 'Laptop para nuevo ingreso', cantidad: 1, estado: 'pendiente', fecha_solicitud: '2026-10-26T08:00:00.000Z', ...extra })
    ok('formulario abierto (anon) crea una solicitud de Sistemas', await A.ins('anon', 'inv_solicitudes', sol('s1')))
    ok('formulario abierto (anon) crea una solicitud de material', await A.ins('anon', 'inv_solicitudes', sol('s2', { tipo: 'mantenimiento', subtipo: 'material', familia_id: 'fam-consumible', cantidad: 2.5, descripcion: 'Cloro' })))
    ok('anon no deja a nombre de otro usuario? (sin creado_por)', await A.ins('anon', 'inv_solicitudes', sol('s3', { subtipo: 'reparacion' })))
    ok('capturista: marcarPendienteCompra', await A.upd('capturista', 'inv_solicitudes', 's3', { estado: 'pendiente_compra', fecha_estimada: '2026-11-15', atendido_por: 'Uriel' }))
    // resolverConEquipo: el equipo disponible se asigna y la solicitud pasa a asignado (PATCH con la fila completa, como persist())
    ok('equipo disponible para asignar', await A.ins('capturista', 'inv_equipos', { id: 'f-e3', familia_id: 'fam-laptops', modelo: 'Lat 3420', numero_serie: 'FL-003', estado: 'disponible', costo_total: 12000 }))
    ok('resolverConEquipo: PATCH del equipo (asignado a la ubicación y al solicitante)', await A.upd('capturista', 'inv_equipos', 'f-e3', { estado: 'asignado', ubicacion_id: 'of-talento', usuario_asignado: 'Gerente Talento', fecha_asignacion: '2026-10-26' }))
    ok('...PATCH de la solicitud con TODAS las columnas (como persist)', await A.upd('capturista', 'inv_solicitudes', 's1', { id: 's1', tipo: 'sistemas', subtipo: 'equipo_nuevo', familia_id: 'fam-laptops', ubicacion_id: 'of-talento', solicitante_nombre: 'Gerente Talento', creado_por: null, descripcion: 'Laptop para nuevo ingreso', cantidad: 1, estado: 'asignado', equipo_id: 'f-e3', material_id: null, fecha_solicitud: '2026-10-26T08:00:00.000Z', fecha_estimada: null, fecha_cierre: '2026-10-26T13:00:00.000Z', atendido_por: 'Uriel', notas: null }))
    cmp('mantenimiento NO resuelve solicitudes de Sistemas', await A.upd('mantenimiento', 'inv_solicitudes', 's3', { estado: 'completada' }))
    cmp('capturista NO resuelve solicitudes de Mantenimiento', await A.upd('capturista', 'inv_solicitudes', 's2', { estado: 'completada' }))
    ok('resolverConMaterial: salida + PATCH existencia + solicitud completada', await A.ins('mantenimiento', 'inv_materiales_salidas', { id: 'sa-s2', material_id: 'm-1', fecha: '2026-10-26', cantidad: 2.5, motivo: 'Solicitud: Cloro', ubicacion_destino_id: 'of-talento', quien_solicito: 'Gerente Talento', quien_entrego: 'Luis' }))
    ok('...existencia', await A.upd('mantenimiento', 'inv_materiales', 'm-1', { cantidad_actual: 7.5 }))
    ok('...solicitud completada', await A.upd('mantenimiento', 'inv_solicitudes', 's2', { estado: 'completada', material_id: 'm-1', atendido_por: 'Luis', fecha_cierre: '2026-10-26T14:00:00.000Z' }))
    ok('admin cancela cualquiera', await A.upd('admin', 'inv_solicitudes', 's3', { estado: 'cancelada', fecha_cierre: '2026-10-26T15:00:00.000Z' }))
    cmp('estado de solicitud inválido -> CHECK', await A.upd('admin', 'inv_solicitudes', 's3', { estado: 'perdida' }))

    // ==================================================================== valuación y mantenimiento programado
    t.grupo('snapshots de valuación y calendario preventivo')
    for (const rol of ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'finanzas']) {
      cmp(`${rol} guarda un snapshot de valuación`, await A.ins(rol, 'inv_valuacion_snapshots', { id: id('v'), label: 'Oct 2026', tipo: 'total', valor_total: 1234567.89 }))
    }
    cmp('snapshot: tipo inválido -> CHECK', await A.ins('admin', 'inv_valuacion_snapshots', { id: id('v'), label: 'x', tipo: 'otro', valor_total: 1 }))
    cmp('solo admin corrige un snapshot (mantenimiento)', await A.upd('mantenimiento', 'inv_valuacion_snapshots', 'v-1', { label: 'x' }))
    ok('programar mantenimiento preventivo (mantenimiento)', await A.ins('mantenimiento', 'inv_mantenimientos_programados', { id: 'mp1', nombre: 'Revisión de aires', ubicacion_id: 'of-compras', frecuencia_meses: 6, proxima_fecha: '2026-12-01', responsable: 'Luis' }))
    cmp('capturista NO programa mantenimientos', await A.ins('capturista', 'inv_mantenimientos_programados', { id: 'mp2', nombre: 'x', frecuencia_meses: 1, proxima_fecha: '2026-12-01' }))
    ok('registrar el mantenimiento hecho (historial)', await A.ins('mantenimiento', 'inv_mantenimientos_historial', { id: 'mh1', programado_id: 'mp1', fecha_realizado: '2026-10-26', realizado_por: 'Luis', notas: 'ok' }))
    ok('reprogramar la próxima fecha', await A.upd('mantenimiento', 'inv_mantenimientos_programados', 'mp1', { proxima_fecha: '2027-04-26' }))
    cmp('historial con programado inexistente -> FK', await A.ins('mantenimiento', 'inv_mantenimientos_historial', { id: 'mh2', programado_id: 'nada', fecha_realizado: '2026-10-26' }))

    // ==================================================================== estado final idéntico
    t.grupo('estado final de datos idéntico en ambos motores')
    const comparar = async (tabla, ids, cols) => { const [p, h] = await A.estado(tabla, ids, cols); t.igual(h, p, `${tabla}: filas idénticas en Postgres y PHP`) }
    await comparar('inv_equipos', ['f-e1', 'f-e2', 'f-e3'], ['id', 'familia_id', 'modelo', 'numero_serie', 'ubicacion_id', 'usuario_asignado', 'puesto', 'fecha_asignacion', 'estado', 'costo_total', 'numero_factura', 'responsiva_url', 'compra_ref'])
    await comparar('inv_equipos_movimientos', ['f-m1', 'f-m2', 'f-m3', 'f-m4'], ['id', 'equipo_id', 'tipo', 'ubicacion_anterior_id', 'ubicacion_nueva_id', 'usuario_nuevo', 'estado_anterior', 'estado_nuevo', 'motivo', 'registrado_por'])
    await comparar('inv_responsivas', ['r1', 'r3', 'r5'], ['id', 'equipo_id', 'folio', 'fecha', 'tipo', 'responsable', 'estado_equipo', 'documento_url'])
    await comparar('inv_cargos_perdida', ['c1', 'c3'], ['id', 'equipo_id', 'usuario_afectado', 'valor_calculado', 'valor_cobrado', 'notas'])
    await comparar('inv_materiales', ['m-1', 'm-n'], ['id', 'familia_id', 'nombre', 'cantidad_actual', 'costo_unitario', 'ultimo_costo', 'ubicacion_id', 'descripcion'])
    await comparar('inv_materiales_entradas', ['en1', 'en2', 'en6'], ['id', 'material_id', 'cantidad', 'costo_unitario', 'numero_factura', 'proveedor'])
    await comparar('inv_materiales_salidas', ['sa1', 'sa-s2'], ['id', 'material_id', 'cantidad', 'motivo', 'tipo', 'ubicacion_destino_id'])
    await comparar('inv_solicitudes', ['s1', 's2', 's3'], ['id', 'tipo', 'subtipo', 'estado', 'equipo_id', 'material_id', 'atendido_por', 'cantidad', 'fecha_estimada'])
    await comparar('inv_mantenimientos_programados', ['mp1'], ['id', 'nombre', 'frecuencia_meses', 'proxima_fecha'])
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_equipos WHERE estado = 'baja'")[0].c, '1', 'el equipo dado de baja SIGUE en la tabla (nada se borra)')
    t.estado(await env.api('admin').delete('inv_equipos', 'id=eq.f-e1'), 405, 'DELETE de un equipo -> 405')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_equipos WHERE id = 'f-e1'")[0].c, '1', 'y no se borró')

    // ==================================================================== bitácora
    t.grupo('bitácora de las acciones de inventario (quién / qué / antes / después)')
    const nombres = (rol) => `Usuario ${rol}`
    // En Postgres las filas sembradas por superusuario salen como «Sistema»; se comparan solo las de usuarios.
    const bitPg = (await pg.q("select tabla, registro_id, accion, usuario_nombre from inv_bitacora where usuario_nombre <> 'Sistema' and tabla like 'inv\\_%' escape '\\' order by tabla, registro_id, accion, id")).map((r) => `${r.tabla}|${r.registro_id}|${r.accion}|${r.usuario_nombre}`)
    const bitPhp = env.sql("SELECT tabla, registro_id, accion, usuario_nombre FROM inv_bitacora WHERE tabla LIKE 'inv\\_%' AND usuario_nombre <> 'Sistema' AND accion <> 'intento_borrado' ORDER BY tabla, registro_id, accion, id").map((r) => `${r.tabla}|${r.registro_id}|${r.accion}|${r.usuario_nombre}`)
    t.igual([Number((await pg.q("select count(*)::int c from inv_bitacora where tabla = 'inv_solicitudes' and accion = 'INSERT' and usuario_nombre = 'Sistema' and registro_id in ('s1','s2','s3')"))[0].c), Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'inv_solicitudes' AND accion = 'INSERT' AND usuario_nombre = 'Sistema' AND registro_id IN ('s1','s2','s3')")[0].c)], [3, 3], 'las solicitudes del formulario abierto (anon) quedan en bitácora como «Sistema» en ambos motores')
    t.ok(Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE accion = 'intento_borrado' AND tabla = 'inv_equipos' AND registro_id = 'f-e1'")[0].c) === 1, 'el intento de DELETE quedó registrado como «intento_borrado»')
    const sinAuditoriaTabla = (l) => l.filter((x) => !x.startsWith('inv_auditoria|'))
    t.ok(bitPhp.length > 40, `la bitácora PHP tiene ${bitPhp.length} asientos de inventario`)
    {
      const cuenta = (l) => l.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {})
      const cp = cuenta(sinAuditoriaTabla(bitPhp)); const cg = cuenta(sinAuditoriaTabla(bitPg))
      const dif = [...new Set([...Object.keys(cp), ...Object.keys(cg)])].filter((k) => cp[k] !== cg[k]).map((k) => `${k} php=${cp[k] || 0} pg=${cg[k] || 0}`)
      t.ok(dif.length === 0, 'MISMA lista de asientos (tabla, registro, INSERT/UPDATE, usuario) que los triggers de Postgres: ' + dif.join('; '))
    }
    {
      const a = env.sql("SELECT usuario_id, usuario_nombre, antes, despues FROM inv_bitacora WHERE tabla = 'inv_equipos' AND registro_id = 'f-e1' AND accion = 'UPDATE' ORDER BY id")
      t.ok(a.length === 5, 'f-e1 tiene 5 UPDATE (asignar, reparación, corrección de costo, baja, responsiva_url) y ningún asiento por los PATCH rechazados')
      const antes = JSON.parse(a[0].antes); const despues = JSON.parse(a[0].despues)
      t.ok(antes.estado === 'disponible' && despues.estado === 'asignado' && despues.usuario_asignado === 'Ana López' && antes.usuario_asignado === null, 'UPDATE: «antes» y «después» con los valores anteriores y nuevos')
      const pgA = (await pg.q("select antes, despues from inv_bitacora where tabla = 'inv_equipos' and registro_id = 'f-e1' and accion = 'UPDATE' order by id"))[0]
      t.ok(pgA.antes.estado === antes.estado && pgA.despues.estado === despues.estado && pgA.despues.ubicacion_id === despues.ubicacion_id && pgA.despues.costo_total == despues.costo_total, 'mismos valores en la bitácora de Postgres (estado, ubicación, costo)')
      t.ok(a[0].usuario_nombre === nombres('capturista') && a[0].usuario_id === env.sql("SELECT id FROM profiles WHERE username = 'capturista'")[0].id, 'usuario_id y usuario_nombre del capturista que operó')
      t.ok(a[2].usuario_nombre === nombres('adquisiciones'), 'la corrección de costo quedó a nombre de Adquisiciones')
    }
    {
      const i = env.sql("SELECT usuario_nombre, antes, despues FROM inv_bitacora WHERE tabla = 'inv_equipos' AND registro_id = 'f-e1' AND accion = 'INSERT'")
      t.ok(i.length === 1 && i[0].antes === null && JSON.parse(i[0].despues).modelo === 'Lat 5420', 'INSERT: antes nulo y la fila completa en «después»')
      t.igual(Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'inv_equipos' AND registro_id = 'f-e1' AND accion = 'UPDATE' AND despues LIKE '%\"costo_total\": 1,%'")[0].c), 0, 'el PATCH rechazado por el guard no dejó asiento (la transacción se revierte completa)')
    }
    void UID
  } finally {
    await env.detener()
  }
  return t.resumen()
}
