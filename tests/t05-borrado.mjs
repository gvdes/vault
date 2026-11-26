// «Nada se borra»: (1) API: DELETE -> 405 y fila intacta, con registro en bitácora y aviso a Dirección;
// (2) BD: triggers BEFORE DELETE en todas las tablas de datos y BEFORE UPDATE en las append-only; el truco MyISAM
//     (el intento queda registrado aunque la transacción se revierta); cron que lo pasa a bitácora + correo;
// (3) con --sin-triggers la API sigue protegiendo.
import { crearEntorno, php } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'
import { requisicionEnAutorizacion } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('borrado')
  const env = await crearEntorno('borr')
  try {
    const admin = env.api('admin')
    const adq = env.api('adquisiciones')
    // Dirección: participante activo con rol «direccion» (recibe las alertas de seguridad)
    env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, roles) VALUES ('p-dir', 'Ricardo Dirección', 'ricardo@ejemplo.mx', '["direccion"]'), ('p-dir2', 'Dirección Baja', 'baja@ejemplo.mx', '["direccion"]')`)
    env.sql(`UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-dir2'`)
    t.estado(await adq.post('inv_proveedores', { id: 'pv1', nombre: 'Proveedor Uno' }), 201, 'alta de un proveedor por Adquisiciones (Mauricio)')

    // ------------------------------------------------------------------------------------------ API
    t.grupo('API: DELETE no existe para nadie (405), se registra y se avisa a Dirección')
    const cuenta = () => env.sql('SELECT COUNT(*) c FROM inv_proveedores')[0].c
    const antes = cuenta()
    const d1 = await adq.delete('inv_proveedores', 'id=eq.pv1')
    t.estado(d1, 405, 'DELETE como adquisiciones -> 405')
    t.ok(/nada se borra/.test(d1.json.message) && d1.json.code === '42501', 'mensaje en español y código 42501')
    t.ok(/DELETE/.test(d1.cab('allow') || '') === false && /GET/.test(d1.cab('allow') || ''), 'cabecera Allow sin DELETE')
    t.igual(cuenta(), antes, 'la fila sigue ahí')
    t.igual(env.sql("SELECT nombre FROM inv_proveedores WHERE id = 'pv1'")[0].nombre, 'Proveedor Uno', 'y sin cambios')
    const bit = env.sql("SELECT usuario_nombre, tabla, registro_id, accion, despues FROM inv_bitacora WHERE accion = 'intento_borrado' ORDER BY id")
    t.igual(bit.length, 1, 'un registro «intento_borrado» en la bitácora')
    t.ok(bit[0]?.usuario_nombre === 'Usuario adquisiciones' && bit[0]?.tabla === 'inv_proveedores' && bit[0]?.registro_id === 'pv1', 'con quién, tabla y registro')
    const det = JSON.parse(bit[0].despues)
    t.ok(det.rol === 'adquisiciones' && det.via === 'http' && det.agrupado === false && det.avisados === 1, 'detalle: rol, vía http, avisados = 1 (solo el participante ACTIVO con rol direccion)')
    const al = env.sql("SELECT para_correo, tipo, asunto, cuerpo_html, estado FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")
    t.igual(al.length, 1, 'un correo «alerta_seguridad» encolado')
    t.ok(al[0].para_correo === 'ricardo@ejemplo.mx' && al[0].estado === 'pendiente', 'para Dirección (el participante dado de baja no recibe)')
    t.ok(/Usuario adquisiciones/.test(al[0].cuerpo_html) && /inv_proveedores/.test(al[0].cuerpo_html) && /pv1/.test(al[0].cuerpo_html) && !/token/i.test(al[0].cuerpo_html), 'el correo dice quién, tabla y registro; sin ligas de aprobación')
    const d2 = await adq.delete('inv_proveedores', 'id=eq.pv1')
    t.estado(d2, 405, 'segundo intento seguido -> 405')
    const bit2 = env.sql("SELECT despues FROM inv_bitacora WHERE accion = 'intento_borrado' ORDER BY id")
    t.ok(bit2.length === 2 && JSON.parse(bit2[1].despues).agrupado === true && JSON.parse(bit2[1].despues).avisados === 0, 'cada intento queda en bitácora, el segundo marcado «agrupado» (ventana de 5 min)')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")[0].c, '1', 'pero NO hay un segundo correo (sin alertas masivas)')
    t.estado(await admin.delete('inv_proveedores', 'id=eq.pv1'), 405, 'DELETE como admin (Dirección) también -> 405: nada se borra ni siquiera para Dirección')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")[0].c, '2', 'otro usuario = otro correo')
    t.estado(await admin.delete('inv_proveedores'), 405, 'DELETE sin filtro (vaciar la tabla) -> 405')
    t.estado(await admin.delete('cmp_catalogo', 'id=neq.x'), 405, 'DELETE masivo sobre el catálogo -> 405')
    t.igual(env.sql('SELECT COUNT(*) c FROM cmp_catalogo')[0].c, '118', 'el catálogo sigue completo')
    const nAnon = env.sql('SELECT COUNT(*) c FROM inv_bitacora')[0].c
    t.estado(await env.anon.delete('inv_proveedores', 'id=eq.pv1'), 401, 'DELETE anónimo -> 401')
    t.igual(env.sql('SELECT COUNT(*) c FROM inv_bitacora')[0].c, nAnon, 'el anónimo NO llena la bitácora ni los correos (evita inundar a Dirección)')
    t.estado(await admin.delete('schema_migraciones', 'nombre=eq.x'), 404, 'DELETE en tabla no expuesta -> 404')
    t.estado(await admin.raw('PUT', '/api/rest/inv_proveedores?id=eq.pv1', { json: { nombre: 'x' } }), 405, 'PUT -> 405')
    t.estado(await admin.raw('DELETE', '/api/storage/inventario-fotos/algo/foto.jpg'), 405, 'DELETE de un archivo -> 405')
    t.estado(await admin.raw('PUT', '/api/storage/inventario-fotos/algo/foto.jpg'), 405, 'PUT (sobrescribir) de un archivo -> 405')
    t.estado(await admin.raw('DELETE', '/api/rpc/ejemplo_eco'), 405, 'DELETE en RPC -> 405')
    t.estado(await admin.patch('inv_bitacora', 'id=eq.1', { accion: 'x' }), 403, 'la bitácora no se modifica por la API (403)')
    t.estado(await admin.delete('inv_bitacora', 'id=eq.1'), 405, 'ni se borra (405)')
    t.igual(env.sql("SELECT COUNT(*) c FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND delete_rule IN ('CASCADE', 'SET NULL', 'SET DEFAULT')")[0].c, '0', 'ninguna FK tiene ON DELETE CASCADE/SET NULL (nada se borra en cascada)')

    // ------------------------------------------------------------------------------------------ triggers
    t.grupo('triggers en la BD: BEFORE DELETE en todas las tablas de datos, BEFORE UPDATE en las append-only')
    const tablasDatos = env.sql("SELECT table_name n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND (table_name LIKE 'inv\\_%' OR table_name LIKE 'cmp\\_%' OR table_name = 'profiles') AND table_name <> 'inv_intentos_borrado_log'").map((r) => r.n)
    t.igual(tablasDatos.length, 37, '37 tablas de datos (36 + cmp_proveedores, m202)')
    const trg = env.sql("SELECT trigger_name n, event_object_table t, action_timing tm, event_manipulation ev FROM information_schema.triggers WHERE trigger_schema = DATABASE()")
    const sinDelete = tablasDatos.filter((n) => !trg.some((x) => x.t === n && x.tm === 'BEFORE' && x.ev === 'DELETE'))
    t.igual(sinDelete, [], 'TODAS las tablas de datos tienen su trigger BEFORE DELETE')
    t.igual(trg.filter((x) => x.ev === 'UPDATE' && x.n.startsWith('trg_au_')).map((x) => x.t).sort(), ['cmp_aprobaciones', 'cmp_dinero', 'cmp_historial', 'inv_bitacora'], 'BEFORE UPDATE «append-only» (m004, trg_au_*) solo en cmp_aprobaciones, cmp_dinero, cmp_historial e inv_bitacora')
    t.igual(trg.filter((x) => x.ev === 'UPDATE' && !x.n.startsWith('trg_au_')).map((x) => x.t).sort(), ['cmp_cotizacion_items', 'cmp_cotizaciones', 'cmp_partidas', 'cmp_requisiciones', 'cmp_tokens'], 'los demás BEFORE UPDATE son las reglas de Compras de m201 (no son append-only: esas tablas SÍ se actualizan según su estado)')
    t.igual(trg.filter((x) => x.ev === 'DELETE').length, 37, '37 triggers BEFORE DELETE (36 de m004 + trg_bd_cmp_proveedores de m203)')
    t.ok(trg.every((x) => x.tm === 'BEFORE'), 'todos son BEFORE')

    // Preparar filas en las tablas append-only
    env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, roles) VALUES ('p1', 'Sol', 'sol@ejemplo.mx', '["solicitante"]')`)
    env.sql(`INSERT INTO cmp_requisiciones (folio, solicitante_id, solicitante_nombre, solicitante_correo, token) VALUES ('REQ-20260101-000001', 'p1', 'Sol', 'sol@ejemplo.mx', 'tok-secreto-1')`)
    // Aprobación REAL: el guard de Compras exige una requisición en «en_autorizacion» con aprobador elegible (la fixture de arriba está «recibida»)
    const aut = await requisicionEnAutorizacion(env)
    t.estado(await env.api('finanzas').post('cmp_aprobaciones', { id: 'ap1', folio: aut.folio, nivel: 'finanzas', decision: 'aprobada', aprobador_nombre: 'Fin', via: 'app' }), 201, 'se agrega una aprobación válida (requisición real en autorización): insertar sí se puede')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_aprobaciones WHERE id = 'ap1'")[0].c, '1', 'la fila de cmp_aprobaciones existe (las pruebas de append-only de abajo actúan sobre una fila REAL)')
    t.estado(await admin.post('cmp_dinero', { id: 'di1', folio: 'REQ-20260101-000001', tipo: 'devolucion_cambio', monto: 10 }), 201, 'se agrega un movimiento de dinero')
    env.sql(`INSERT INTO cmp_historial (id, folio, a_estado) VALUES ('hi1', 'REQ-20260101-000001', 'recibida')`)
    env.sql(`INSERT INTO cmp_proveedores (id, nombre_comercial, tipo, forma_pago) VALUES ('prv-borrado', 'Proveedor de borrado (ejemplo)', 'remision', 'efectivo')`)

    t.grupo('DELETE directo en la BD: SIGNAL + el intento queda en el log MyISAM (sobrevive al rollback)')
    const borrables = [['inv_ubicaciones', 'id'], ['inv_familias', 'id'], ['cmp_categorias', 'id'], ['cmp_catalogo', 'id'], ['cmp_config', 'clave'], ['inv_proveedores', 'id'],
      ['cmp_participantes', 'id'], ['cmp_proveedores', 'id'], ['cmp_requisiciones', 'folio'], ['cmp_aprobaciones', 'id'], ['cmp_dinero', 'id'], ['cmp_historial', 'id'], ['inv_bitacora', 'id'], ['profiles', 'username'], ['cmp_emisor_control', 'id']]
    for (const [tabla, pk] of borrables) {
      const n0 = env.sql(`SELECT COUNT(*) c FROM ${tabla}`)[0].c
      const r = env.sql(`SET @actor_nombre = 'Prueba SQL'; DELETE FROM ${tabla} WHERE ${pk} IN (SELECT ${pk} FROM (SELECT ${pk} FROM ${tabla} LIMIT 1) x);`, { ignorarError: true })
      t.ok(r.status !== 0 && /1644.*nada se borra/.test(r.error), `DELETE en ${tabla}: error 45001 «nada se borra»`)
      t.igual(env.sql(`SELECT COUNT(*) c FROM ${tabla}`)[0].c, n0, `${tabla}: la fila sigue ahí`)
    }
    const log = env.sql('SELECT tabla, registro_id, accion, actor_nombre, db_usuario, antes_json FROM inv_intentos_borrado_log ORDER BY id')
    t.ok(log.length >= borrables.length, `el log MyISAM tiene ${log.length} intentos (uno por DELETE fallido)`)
    t.ok(log.every((l) => l.accion === 'DELETE' && l.actor_nombre === 'Prueba SQL' && /dga@/.test(l.db_usuario)), 'cada fila guarda tabla, registro, acción, actor (@actor_nombre) y usuario de BD')
    const lreq = log.find((l) => l.tabla === 'cmp_requisiciones')
    const jreq = lreq ? JSON.parse(lreq.antes_json) : {}
    t.ok(lreq && /^REQ-[0-9]{8}-[0-9]{6}$/.test(lreq.registro_id) && jreq.folio === lreq.registro_id && ['p1', 'p-apoyo-sol'].includes(jreq.solicitante_id), 'guarda el registro (JSON) que se intentó borrar: el folio y el solicitante de la fila (hay dos requisiciones: la fixture y la real de apoyo)')
    t.ok(!/tok-secreto-1|"token"/.test(lreq.antes_json), 'sin campos sensibles (token)')
    t.ok(!/password|\$2y\$/.test(log.find((l) => l.tabla === 'profiles').antes_json), 'sin password_hash en el log de profiles')

    // transacción explícita: el INSERT se revierte, el log NO
    const nLog0 = env.sql('SELECT COUNT(*) c FROM inv_intentos_borrado_log')[0].c
    env.sql(`SET @actor_nombre = 'Tx rollback';
START TRANSACTION;
INSERT INTO inv_proveedores (id, nombre) VALUES ('tx-1', 'Se revierte');
DELETE FROM inv_proveedores WHERE id = 'pv1';
ROLLBACK;`, { ignorarError: true, force: true })
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id = 'tx-1'")[0].c, '0', 'el INSERT de la transacción revertida NO quedó')
    t.igual(env.sql('SELECT COUNT(*) c FROM inv_intentos_borrado_log')[0].c, String(Number(nLog0) + 1), 'EL TRUCO FUNCIONA: el intento SÍ quedó en el log MyISAM tras el ROLLBACK')
    // transacción que continúa tras el error: se confirma lo anterior, el DELETE nunca ocurre
    env.sql(`SET @actor_nombre = 'Tx commit';
START TRANSACTION;
INSERT INTO inv_proveedores (id, nombre) VALUES ('tx-2', 'Se confirma');
DELETE FROM inv_proveedores WHERE id = 'pv1';
COMMIT;`, { ignorarError: true, force: true })
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id IN ('tx-2', 'pv1')")[0].c, '2', 'con COMMIT: el INSERT previo se confirma y el DELETE jamás se aplica')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_intentos_borrado_log WHERE actor_nombre = 'Tx commit'")[0].c, '1', 'y el intento queda registrado')
    // multi-fila: un DELETE de varias filas aborta completo
    const nCat = env.sql('SELECT COUNT(*) c FROM cmp_catalogo')[0].c
    env.sql("DELETE FROM cmp_catalogo WHERE id LIKE 'prod-0%'", { ignorarError: true })
    t.igual(env.sql('SELECT COUNT(*) c FROM cmp_catalogo')[0].c, nCat, 'un DELETE masivo sobre el catálogo no borra ni una fila')

    t.grupo('tablas append-only: UPDATE bloqueado en la BD')
    for (const [tabla, col, val, id] of [['cmp_aprobaciones', 'comentario', "'x'", "id = 'ap1'"], ['cmp_dinero', 'monto', '99', "id = 'di1'"], ['cmp_historial', 'comentario', "'x'", "id = 'hi1'"], ['inv_bitacora', 'accion', "'x'", 'id = 1']]) {
      const r = env.sql(`UPDATE ${tabla} SET ${col} = ${val} WHERE ${id}`, { ignorarError: true })
      t.ok(r.status !== 0 && /1644/.test(r.error), `UPDATE en ${tabla}: bloqueado (inmutable)`)
    }
    t.ok(/solo se agregan registros nuevos/.test(env.sql("UPDATE cmp_dinero SET monto = 1 WHERE id = 'di1'", { ignorarError: true }).error), 'mensaje en español: «solo se agregan registros nuevos»')
    t.ok(/solo escritura/.test(env.sql('UPDATE inv_bitacora SET accion = 1 WHERE id = 1', { ignorarError: true }).error), 'bitácora: «es de solo escritura»')
    t.igual(env.sql("SELECT monto FROM cmp_dinero WHERE id = 'di1'")[0].monto, '10.00', 'el dato no cambió')
    t.ok(env.sql("UPDATE inv_proveedores SET contacto = 'sí se puede' WHERE id = 'pv1'", { ignorarError: true }).status === 0, 'las demás tablas SÍ se pueden actualizar (solo las append-only se bloquean)')
    t.ok(env.sql("INSERT INTO cmp_historial (id, folio, a_estado) VALUES ('hi2', 'REQ-20260101-000001', 'en_cotizacion')", { ignorarError: true }).status === 0, 'y SIEMPRE se puede insertar en las append-only')

    t.grupo('cron: del log MyISAM a bitácora + correo a Dirección')
    const pend = Number(env.sql('SELECT COUNT(*) c FROM inv_intentos_borrado_log WHERE procesado = 0')[0].c)
    const antesBit = Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE accion IN ('intento_borrado', 'intento_modificar')")[0].c)
    const esperadosCorreos = Number(env.sql('SELECT COUNT(*) c FROM (SELECT DISTINCT accion, tabla, actor_id FROM inv_intentos_borrado_log WHERE procesado = 0) x')[0].c)
    const antesCorreos = Number(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")[0].c)
    const cr = env.artisan(['dga:intentos-borrado'])
    t.ok(cr.status === 0 && new RegExp(`procesados: ${pend}`).test(cr.out), `dga:intentos-borrado procesa los ${pend} pendientes`)
    t.igual(env.sql('SELECT COUNT(*) c FROM inv_intentos_borrado_log WHERE procesado = 0')[0].c, '0', 'ninguno queda pendiente')
    const nuevos = Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE accion IN ('intento_borrado', 'intento_modificar')")[0].c) - antesBit
    t.igual(nuevos, pend, 'cada intento pasó a inv_bitacora')
    t.ok(Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE accion = 'intento_modificar'")[0].c) >= 4, 'los UPDATE prohibidos quedan como «intento_modificar»')
    const trig = env.sql("SELECT despues FROM inv_bitacora WHERE accion = 'intento_borrado' AND usuario_nombre = 'Tx commit'")
    t.ok(trig.length === 1 && /trigger:/.test(trig[0].despues), 'la bitácora indica que lo detectó un trigger de la BD')
    const correos = Number(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")[0].c) - antesCorreos
    t.ok(correos === esperadosCorreos && correos < pend, `se encolaron ${correos} correos para ${pend} intentos: uno por (acción, tabla, usuario) dentro de la ventana, no uno por intento`)
    const cr2 = env.artisan(['dga:intentos-borrado'])
    t.ok(/procesados: 0/.test(cr2.out), 'segunda corrida del cron: 0 (idempotente)')
    // ventana = 0 => un correo por intento
    env.sql("UPDATE cmp_config SET valor = '0' WHERE clave = 'alerta_borrado_ventana_minutos'")
    env.sql("SET @actor_nombre = 'Ventana cero'; DELETE FROM inv_proveedores WHERE id = 'pv1';", { ignorarError: true })
    env.sql("SET @actor_nombre = 'Ventana cero'; DELETE FROM inv_proveedores WHERE id = 'pv1';", { ignorarError: true })
    const antesC = Number(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")[0].c)
    env.artisan(['dga:intentos-borrado'])
    t.igual(Number(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad'")[0].c) - antesC, 2, 'con alerta_borrado_ventana_minutos = 0 se manda un correo por intento')

    // ------------------------------------------------------------------------------------------ límite conocido
    t.grupo('límites conocidos (documentados)')
    const r = env.sql('TRUNCATE TABLE inv_proveedores', { ignorarError: true })
    t.ok(r.status !== 0 && /1701/.test(r.error), 'InnoDB rechaza TRUNCATE de una tabla referenciada por FK (protege a las tablas «padre»)')
    env.sql('TRUNCATE TABLE cmp_historial')
    t.igual(env.sql('SELECT COUNT(*) c FROM cmp_historial')[0].c, '0', 'LIMITACIÓN: MySQL no tiene BEFORE TRUNCATE; en una tabla «hoja» (sin FK hacia ella) TRUNCATE NO lo detiene un trigger (se cubre con un usuario de BD para la web SIN privilegio DROP; ver ARQUITECTURA.md)')
  } finally {
    await env.detener()
  }

  // ---------------------------------------------------------------------------------------------- sin triggers
  t.grupo('--sin-triggers: la API SIGUE protegiendo (los triggers son defensa en profundidad)')
  const env2 = await crearEntorno('borr2', { sinTriggers: true })
  try {
    const adq = env2.api('adquisiciones')
    await adq.post('inv_proveedores', { id: 'q1', nombre: 'Sin triggers' })
    t.estado(await adq.delete('inv_proveedores', 'id=eq.q1'), 405, 'sin triggers: DELETE por la API -> 405')
    t.igual(env2.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id = 'q1'")[0].c, '1', 'la fila sigue ahí')
    t.estado(await env2.api('admin').patch('inv_bitacora', 'id=eq.1', { accion: 'x' }), 403, 'sin triggers: la bitácora sigue sin poder editarse por la API')
    t.estado(await env2.api('finanzas').patch('cmp_dinero', 'id=eq.x', { monto: 1 }), 403, 'sin triggers: cmp_dinero sigue sin UPDATE por la API')
    const r = env2.sql("DELETE FROM inv_proveedores WHERE id = 'q1'", { ignorarError: true })
    t.ok(r.status === 0, 'DIFERENCIA ESPERADA: un DELETE directo por SQL (phpMyAdmin) sin triggers SÍ procede; por eso conviene instalar los triggers cuando el hosting lo permita')
    t.igual(env2.sql('SELECT COUNT(*) c FROM information_schema.triggers WHERE trigger_schema = DATABASE()')[0].c, '0', 'confirmado: no hay triggers en este entorno')
  } finally {
    await env2.detener()
  }
  return t.resumen()
}
