// RPC (registro, acceso por rol, transacción, forma del resultado), Guards (before/after/rollback), contexto de auditoría
// (@actor_*), reloj inyectable y bitácora escrita desde PHP.
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

export async function correr() {
  const t = new Pruebas('rpc-guards')
  const env = await crearEntorno('rpc')
  try {
    const admin = env.api('admin')
    const adq = env.api('adquisiciones')
    const idDe = (u) => env.sql(`SELECT id FROM profiles WHERE username = '${u}'`)[0].id

    t.grupo('RPC: registro, acceso y forma del resultado')
    const eco = await env.anon.rpc('ejemplo_eco', { p_mensaje: 'hola', p_a: 2, p_b: 3.5 })
    t.estado(eco, 200, 'RPC pública sin sesión')
    t.ok(eco.json.mensaje === 'hola' && eco.json.suma === 5.5 && eco.json.actor === null && eco.json.rol === 'anon', 'devuelve el objeto JSON (forma de un `returns jsonb`)')
    t.ok((await env.anon.rpc('ejemplo_eco', { p_mensaje: 'x', p_a: '2', p_b: '3' })).json.suma === 5, 'los números como texto se aceptan (p_a: "2")')
    t.estado(await env.anon.rpc('ejemplo_eco', { p_a: 1 }), 400, 'falta un parámetro obligatorio -> 400')
    t.ok(/Falta el parámetro «p_mensaje»/.test((await env.anon.rpc('ejemplo_eco', {})).json.message), 'mensaje en español con el nombre del parámetro')
    t.estado(await env.anon.rpc('ejemplo_eco', { p_mensaje: 'x', p_a: 'abc' }), 400, 'parámetro de tipo incorrecto -> 400')
    t.estado(await env.anon.rpc('ejemplo_eco', { p_mensaje: { a: 1 } }), 400, 'objeto donde va texto -> 400')
    t.estado(await env.anon.rpc('no_existe'), 404, 'RPC inexistente -> 404')
    t.estado(await env.anon.rpc('Ejemplo-Eco'), 404, 'nombre con formato inválido -> 404')
    t.estado(await env.raw('GET', '/api/rpc/ejemplo_eco'), 405, 'GET -> 405 (las funciones se llaman con POST)')
    t.estado(await env.raw('POST', '/api/rpc/ejemplo_eco', { json: [1, 2] }), 400, 'parámetros que no son objeto -> 400')
    t.estado(await env.raw('POST', '/api/rpc/ejemplo_eco', { body: '{', headers: { 'Content-Type': 'application/json' } }), 400, 'JSON inválido -> 400')
    const conSesion = await env.api('finanzas').rpc('ejemplo_eco', { p_mensaje: 'x' })
    t.ok(conSesion.json.actor === 'Usuario finanzas' && conSesion.json.rol === 'finanzas', 'una RPC pública con sesión ve al usuario (nombre y rol)')
    const reloj = await env.raw('POST', '/api/rpc/ejemplo_eco', { json: { p_mensaje: 'x' }, headers: { 'X-DGA-Now': '2030-01-02T03:04:05Z' } })
    t.igual(reloj.json.ahora, '2030-01-02T03:04:05.000Z', 'reloj inyectable: X-DGA-Now fija la hora de la petición (solo en pruebas)')
    t.ok(Math.abs(Date.parse((await env.anon.rpc('ejemplo_eco', { p_mensaje: 'x' })).json.ahora) - Date.now()) < 5000, 'sin cabecera, la hora es la real')
    t.estado(await env.anon.rpc('ejemplo_crear_proveedor', { p_id: 'x', p_nombre: 'x' }), 401, 'RPC de rol sin sesión -> 401')
    t.estado(await env.api('capturista').rpc('ejemplo_crear_proveedor', { p_id: 'x', p_nombre: 'x' }), 403, 'RPC de admin con otro rol -> 403')
    t.estado(await env.api('finanzas').rpc('ejemplo_vacia'), 403, 'RPC por lista de roles: finanzas no está')
    const vacia = await env.api('capturista').rpc('ejemplo_vacia')
    t.ok(vacia.status === 200 && vacia.json === null && vacia.texto === 'null', 'RPC `void` -> null')

    t.grupo('RPC: transacción y escritura con Writer')
    const ok = await admin.rpc('ejemplo_crear_proveedor', { p_id: 'rp1', p_nombre: 'Por RPC' })
    t.ok(ok.status === 200 && ok.json.id === 'rp1' && ok.json.activo === true, 'RPC que escribe con Writer devuelve su resultado')
    t.igual(env.sql("SELECT nombre FROM inv_proveedores WHERE id = 'rp1'")[0].nombre, 'Por RPC', 'y la fila existe')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_auditoria WHERE entidad_id = 'rp1' AND accion = 'guard_insert'")[0].c, '1', 'los guards se aplican también en el camino de las RPC (como los triggers en las funciones SECURITY DEFINER)')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'inv_proveedores' AND registro_id = 'rp1'")[0].c, '1', 'y la bitácora')
    const fallo = await admin.rpc('ejemplo_crear_proveedor', { p_id: 'rp2', p_nombre: 'Se revierte', p_fallar: true })
    t.estado(fallo, 400, 'una RPC que lanza un error de negocio -> 400 con su mensaje')
    t.ok(/se revierte completa/.test(fallo.json.message) && fallo.json.code === 'P0001', 'mensaje en español y código P0001 (como un `raise exception`)')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id = 'rp2'")[0].c, '0', 'ROLLBACK: la fila no quedó')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_auditoria WHERE entidad_id = 'rp2'")[0].c, '0', 'ni lo que escribió el guard afterWrite')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE registro_id = 'rp2'")[0].c, '0', 'ni la bitácora')
    t.estado(await admin.rpc('ejemplo_crear_proveedor', { p_id: 'rp1', p_nombre: 'Duplicada' }), 409, 'un error de BD dentro de la RPC (llave duplicada) -> 409')

    t.grupo('contexto de auditoría: @actor_id, @actor_nombre, @actor_rol, @actor_via')
    const a1 = (await admin.rpc('ejemplo_actor_bd')).json
    t.ok(a1.actor_id === idDe('admin') && a1.actor_nombre === 'Usuario admin' && a1.actor_rol === 'admin' && a1.actor_via === 'rpc', 'dentro de una RPC con sesión: las 4 variables de sesión MySQL están fijadas')
    const a2 = (await env.anon.rpc('ejemplo_actor_bd')).json
    t.ok(a2.actor_id === null && a2.actor_nombre === null && a2.actor_rol === 'anon' && a2.actor_via === 'rpc', 'RPC anónima: id y nombre NULL, rol «anon»')
    await adq.post('inv_proveedores', { id: 'ac1', nombre: 'Actor REST' })
    const det = JSON.parse(env.sql("SELECT detalle FROM inv_auditoria WHERE entidad_id = 'ac1'")[0].detalle)
    t.ok(det.id === idDe('adquisiciones') && det.nombre === 'Usuario adquisiciones' && det.rol === 'adquisiciones' && det.via === 'api', 'en una escritura REST las variables llegan a la BD antes del INSERT (via = api)')
    const trasRest = (await env.anon.rpc('ejemplo_actor_bd')).json
    t.ok(trasRest.actor_id === null, 'cada petición usa su propia conexión: nada se «arrastra» a la siguiente')

    // ------------------------------------------------------------------------------------------ guards
    t.grupo('guards: beforeInsert / beforeUpdate / afterWrite')
    const rp = await adq.post('inv_proveedores', { id: 'g1', nombre: 'PROHIBIDO' })
    t.estado(rp, 400, 'beforeInsert rechaza con ApiError -> 400')
    t.ok(rp.json.message === 'El nombre PROHIBIDO no está permitido (guard de prueba).' && rp.json.code === 'P0001', 'el mensaje en español llega TAL CUAL al cliente (código P0001)')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id = 'g1'")[0].c, '0', 'no se insertó')
    const au = await adq.post('inv_proveedores', { id: 'g2', nombre: 'auto-uno' })
    t.ok(au.status === 201 && au.json[0].notas === 'puesto por el guard', 'beforeInsert puede MODIFICAR la fila (la respuesta ya trae lo que puso el guard)')
    t.igual(env.sql("SELECT notas FROM inv_proveedores WHERE id = 'g2'")[0].notas, 'puesto por el guard', 'y eso es lo que se guardó')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_auditoria WHERE entidad_id = 'g2' AND accion = 'guard_insert'")[0].c, '1', 'afterWrite escribió en otra tabla (Writer) dentro de la misma transacción')
    const bulk = await adq.post('inv_proveedores', [{ id: 'g3', nombre: 'Bien' }, { id: 'g4', nombre: 'PROHIBIDO' }])
    t.estado(bulk, 400, 'un guard que rechaza una fila de un arreglo rechaza TODA la petición')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id IN ('g3', 'g4')")[0].c, '0', 'y no deja la primera fila')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_auditoria WHERE entidad_id IN ('g3', 'g4')")[0].c, '0', 'ni lo que su afterWrite había escrito (rollback de todo)')
    t.estado(await adq.patch('inv_proveedores', 'id=eq.g2', { nombre: 'NUEVO-PROHIBIDO' }), 400, 'beforeUpdate rechaza el renombrado')
    t.igual(env.sql("SELECT nombre FROM inv_proveedores WHERE id = 'g2'")[0].nombre, 'auto-uno', 'la fila no cambió')
    await adq.post('inv_proveedores', { id: 'g7', nombre: 'Siete' })
    const des = await adq.patch('inv_proveedores', 'id=eq.g7', { activo: false })
    t.ok(des.status === 400 && /escriba un motivo/.test(des.json.message), 'beforeUpdate compara viejo y nuevo: desactivar sin motivo -> 400')
    t.estado(await adq.patch('inv_proveedores', 'id=eq.g2', { activo: false, notas: 'Ya no surte' }), 200, 'con motivo se permite')
    t.igual(env.sql("SELECT activo FROM inv_proveedores WHERE id = 'g2'")[0].activo, '0', 'y se desactivó (no se borra)')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_auditoria WHERE entidad_id = 'g2' AND accion = 'guard_update'")[0].c, '1', 'afterWrite también corre en UPDATE')
    await adq.post('inv_proveedores', [{ id: 'g5', nombre: 'Cinco' }, { id: 'g6', nombre: 'Seis' }])
    const multi = await adq.patch('inv_proveedores', 'id=in.(g5,g6)', { activo: false })
    t.estado(multi, 400, 'PATCH sobre varias filas: el guard rechaza')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id IN ('g5','g6') AND activo = 1")[0].c, '2', 'y ninguna cambió (atómico)')
    const noop = await adq.patch('inv_proveedores', 'id=eq.g5', { nombre: 'Cinco' })
    t.estado(noop, 200, 'PATCH sin cambios reales -> 200')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_auditoria WHERE entidad_id = 'g5' AND accion = 'guard_update'")[0].c, '0', 'y no dispara afterWrite')
    const ups = await env.api('adquisiciones').post('inv_proveedores', { id: 'g5', nombre: 'NUEVO-PROHIBIDO' }, 'on_conflict=id', { Prefer: 'resolution=merge-duplicates' })
    t.estado(ups, 400, 'el upsert que actualiza también pasa por beforeUpdate')

    // ------------------------------------------------------------------------------------------ bitácora
    t.grupo('bitácora de altas y cambios escrita desde PHP (Writer)')
    const bi = env.sql("SELECT usuario_id, usuario_nombre, tabla, registro_id, accion, antes, despues FROM inv_bitacora WHERE tabla = 'inv_proveedores' AND registro_id = 'ac1' ORDER BY id")
    t.ok(bi.length === 1 && bi[0].accion === 'INSERT' && bi[0].usuario_id === idDe('adquisiciones') && bi[0].usuario_nombre === 'Usuario adquisiciones' && bi[0].antes === null, 'INSERT: quién (id y nombre), tabla, registro, antes = null')
    t.igual(JSON.parse(bi[0].despues).nombre, 'Actor REST', 'despues trae la fila completa')
    await adq.patch('inv_proveedores', 'id=eq.ac1', { telefono: '555-1234' })
    const bu = env.sql("SELECT antes, despues FROM inv_bitacora WHERE tabla = 'inv_proveedores' AND registro_id = 'ac1' AND accion = 'UPDATE'")
    t.ok(bu.length === 1 && JSON.parse(bu[0].antes).telefono === null && JSON.parse(bu[0].despues).telefono === '555-1234', 'UPDATE: antes y después')
    await adq.patch('inv_proveedores', 'id=eq.ac1', { telefono: '555-1234' })
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE registro_id = 'ac1' AND accion = 'UPDATE'")[0].c, '1', 'un UPDATE sin cambios reales no se registra')
    await admin.post('inv_auditorias', { id: 'au1', ubicacion_id: env.sql('SELECT id FROM inv_ubicaciones LIMIT 1')[0].id, tipo: 'sistemas' })
    t.ok(!/token/.test(env.sql("SELECT despues FROM inv_bitacora WHERE registro_id = 'au1'")[0].despues), 'campos sensibles (token) se quitan antes de guardar el JSON (bitacora_limpiar)')
    await admin.post('cmp_config', { clave: 'clave_bit', valor: 'x' }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' })
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'cmp_config' AND registro_id = 'clave_bit' AND accion = 'INSERT'")[0].c, '1', 'registro_id usa la PK cuando no hay «id» (cmp_config.clave)')
    const n0 = env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'cmp_notificaciones'")[0].c
    await env.api('tesoreria').post('cmp_notificaciones', { id: 'nb1', para_correo: 'a@x.mx', asunto: 'a', cuerpo_html: 'b', tipo: 'x' })
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'cmp_notificaciones'")[0].c, n0, 'cmp_notificaciones NO genera bitácora (igual que en Postgres)')
    await admin.patch('profiles', 'username=eq.capturista', { display_name: 'Renombrado' })
    t.ok(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'profiles' AND accion = 'UPDATE'")[0].c === '1', 'profiles: solo se registran los UPDATE (cambios de nombre/rol)')
    t.ok(!/password/.test(env.sql("SELECT antes, despues FROM inv_bitacora WHERE tabla = 'profiles' AND accion = 'UPDATE'").map((r) => r.antes + r.despues).join('')), 'sin hashes en la bitácora de profiles')
    const hora = new Date(Date.now() + 3600 * 1000)
    await env.raw('POST', '/api/rest/inv_proveedores', { json: { id: 'rel1', nombre: 'Con reloj' }, headers: { Authorization: `Bearer ${await adq.login()}`, 'X-DGA-Now': hora.toISOString() } })
    t.igual(env.sql("SELECT fecha f FROM inv_bitacora WHERE registro_id = 'rel1'")[0]?.f, hora.toISOString().replace('T', ' ').replace('Z', ''), 'reloj inyectable: la bitácora usa Clock (no NOW() de SQL)')
  } finally {
    await env.detener()
  }

  t.grupo('bitacora.en_php = false (cuando la bitácora la hacen triggers de BD)')
  const env2 = await crearEntorno('rpc2', { configExtra: { bitacora: { en_php: false } }, bootstrapExtra: null })
  try {
    const n0 = env2.sql('SELECT COUNT(*) c FROM inv_bitacora')[0].c
    await env2.api('adquisiciones').post('inv_proveedores', { id: 'z1', nombre: 'Sin bitácora PHP' })
    t.igual(env2.sql('SELECT COUNT(*) c FROM inv_bitacora')[0].c, n0, 'con la opción apagada, Writer no escribe bitácora')
    t.igual(env2.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id = 'z1'")[0].c, '1', 'pero la escritura sí ocurre')
  } finally {
    await env2.detener()
  }
  return t.resumen()
}
