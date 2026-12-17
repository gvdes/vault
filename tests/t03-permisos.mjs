// Motor de permisos: (1) matriz generada desde pg_policies (todas las tablas x select/insert/update x 9 roles) y
// (2) casos manuales de las políticas con condición de fila (áreas de 010, via/nivel, tipo de movimiento de dinero, custodia...).
import { crearEntorno, ROLES } from './lib/harness.mjs'
import { generarMatriz } from './lib/matriz.mjs'
import { Pruebas } from './lib/t.mjs'
import { requisicionEnAutorizacion } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('permisos')
  const env = await crearEntorno('perm')
  try {
    const M = generarMatriz()
    const quien = (rol) => (rol === 'anon' ? env.anon : env.api(rol))

    // ------------------------------------------------------------------------------------------ matriz
    t.grupo('matriz generada desde pg_policies')
    let permitir = 0; let denegar = 0; let cond = 0
    const casos = []
    for (const [tn, info] of Object.entries(M.tablas)) {
      for (const [cmd, porRol] of Object.entries(info.cmds)) {
        for (const rol of M.roles) casos.push({ tn, info, cmd, rol, v: porRol[rol] })
      }
    }
    for (const c of casos) {
      if (c.v === 'condicional') { cond++; continue }
      const api = quien(c.rol)
      let r
      if (c.cmd === 'select') r = await api.get(c.tn, 'limit=1')
      else if (c.cmd === 'insert') r = await api.post(c.tn, {})
      else {
        const col = c.tn === 'profiles' ? 'display_name' : c.info.columnas.find((x) => x !== c.info.pk) || c.info.pk
        r = await api.patch(c.tn, `${c.info.pk}=eq.__no_existe__`, { [col]: c.tn === 'profiles' ? 'x' : null })
      }
      const etiqueta = `${c.tn} ${c.cmd.toUpperCase()} como ${c.rol}`
      if (c.v === 'permitir') {
        permitir++
        const bien = c.cmd === 'select' ? r.status === 200 : (r.status !== 401 && r.status !== 403 && r.status < 500)
        t.ok(bien, `PERMITIDO ${etiqueta} (HTTP ${r.status}${bien ? '' : ' :: ' + (r.texto || '').slice(0, 150)})`)
      } else {
        denegar++
        const esperado = c.rol === 'anon' ? 401 : 403
        t.ok(r.status === esperado, `DENEGADO ${etiqueta} -> ${esperado} (HTTP ${r.status}${r.status === esperado ? '' : ' :: ' + (r.texto || '').slice(0, 150)})`)
      }
    }
    for (const tn of M.noExpuestas) {
      for (const rol of M.roles) {
        const api = quien(rol)
        for (const r of [await api.get(tn, 'limit=1'), await api.post(tn, {}), await api.patch(tn, 'id=eq.x', { id: 'x' })]) {
          t.ok(r.status === 404, `tabla sin políticas «${tn}» no expuesta (404) para ${rol}`)
        }
      }
    }
    console.log(`  matriz: ${casos.length} combinaciones tabla x comando x rol = ${permitir} permitir + ${denegar} denegar verificadas por HTTP, ${cond} condicionales (cubiertas abajo); ${M.noExpuestas.length} tablas sin políticas -> 404 (${M.noExpuestas.length * M.roles.length * 3} casos)`)
    t.matrizResumen = { combinaciones: casos.length, permitir, denegar, condicionales: cond, noExpuestas: M.noExpuestas.length }

    // ------------------------------------------------------------------------------------------ fixtures
    const famSis = env.sql("SELECT id FROM inv_familias WHERE tipo = 'sistemas' LIMIT 1")[0].id
    const famMtt = env.sql("SELECT id FROM inv_familias WHERE tipo = 'mantenimiento' LIMIT 1")[0].id
    env.sql(`INSERT INTO inv_equipos (id, familia_id, modelo) VALUES ('eq-sis', '${famSis}', 'Laptop'), ('eq-mtt', '${famMtt}', 'Taladro')`)
    env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, roles) VALUES ('p1', 'Sol Uno', 'sol1@ejemplo.mx', '["solicitante"]')`)
    env.sql(`INSERT INTO cmp_requisiciones (folio, solicitante_id, solicitante_nombre, solicitante_correo, token) VALUES ('REQ-20260101-000001', 'p1', 'Sol Uno', 'sol1@ejemplo.mx', 'tok1')`)
    env.sql(`INSERT INTO cmp_partidas (id, folio, num, categoria_id, producto, cantidad) VALUES ('pa1', 'REQ-20260101-000001', 1, 'cat-limpieza', 'Trapeador', 2)`)
    env.sql(`INSERT INTO cmp_recepciones (id, folio, partida_id, destino, cantidad) VALUES ('rec-ti', 'REQ-20260101-000001', 'pa1', 'ti', 1), ('rec-mtt', 'REQ-20260101-000001', 'pa1', 'mantenimiento', 1)`)
    const FOLIO = 'REQ-20260101-000001'

    // ------------------------------------------------------------------------------------------ áreas (010)
    t.grupo('alcance por área (inv_area_permitida)')
    const eq = (id, fam) => ({ id, familia_id: fam })
    t.estado(await env.api('capturista').post('inv_equipos', eq('n1', famSis)), 201, 'capturista da de alta equipo de Sistemas')
    t.estado(await env.api('capturista').post('inv_equipos', eq('n2', famMtt)), 403, 'capturista NO da de alta equipo de Mantenimiento')
    t.estado(await env.api('mantenimiento').post('inv_equipos', eq('n3', famMtt)), 201, 'mantenimiento da de alta equipo de Mantenimiento')
    t.estado(await env.api('mantenimiento').post('inv_equipos', eq('n4', famSis)), 403, 'mantenimiento NO da de alta equipo de Sistemas')
    t.estado(await env.api('adquisiciones').post('inv_equipos', eq('n5', famSis)), 201, 'adquisiciones da de alta en cualquier dominio (Sistemas)')
    t.estado(await env.api('adquisiciones').post('inv_equipos', eq('n6', famMtt)), 201, 'adquisiciones da de alta en cualquier dominio (Mantenimiento)')
    t.estado(await env.api('admin').post('inv_equipos', eq('n7', famMtt)), 201, 'admin en cualquier dominio')
    t.estado(await env.api('solicitante').post('inv_equipos', eq('n8', famSis)), 403, 'solicitante NO inserta en inv_equipos')
    t.estado(await env.api('finanzas').post('inv_equipos', eq('n9', famSis)), 403, 'finanzas NO inserta en inv_equipos')
    t.estado(await env.anon.post('inv_equipos', eq('n10', famSis)), 401, 'anon NO inserta (401)')
    t.estado(await env.api('capturista').patch('inv_equipos', 'id=eq.eq-sis', { notas: 'ok' }), 200, 'capturista modifica equipo de Sistemas')
    t.estado(await env.api('capturista').patch('inv_equipos', 'id=eq.eq-mtt', { notas: 'no' }), 403, 'capturista NO modifica equipo de Mantenimiento')
    t.estado(await env.api('capturista').patch('inv_equipos', 'id=eq.eq-sis', { familia_id: famMtt }), 400, 'capturista NO puede mover su equipo a otra área (el guard de operadores —trigger BEFORE de 010— rechaza antes que el WITH CHECK; verificado contra Postgres)')
    t.estado(await env.api('mantenimiento').patch('inv_equipos', 'id=eq.eq-mtt', { notas: 'ok' }), 200, 'mantenimiento modifica equipo de Mantenimiento')
    t.igual(env.sql("SELECT notas FROM inv_equipos WHERE id = 'eq-mtt'")[0].notas, 'ok', 'el cambio permitido sí se guardó')
    t.igual(env.sql("SELECT notas FROM inv_equipos WHERE id = 'eq-sis'")[0].notas, 'ok', 'y el de Sistemas también')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_equipos WHERE id = 'n2'")[0].c, '0', 'el insert denegado no dejó fila')

    t.grupo('responsivas y cargos por pérdida (área del equipo)')
    const resp = (id, eqid) => ({ id, equipo_id: eqid, folio: 'RESP-' + id })
    t.estado(await env.api('capturista').post('inv_responsivas', resp('r1', 'eq-sis')), 201, 'capturista: responsiva de equipo de Sistemas')
    t.estado(await env.api('capturista').post('inv_responsivas', resp('r2', 'eq-mtt')), 403, 'capturista NO: responsiva de equipo de Mantenimiento')
    t.estado(await env.api('mantenimiento').post('inv_responsivas', resp('r3', 'eq-mtt')), 201, 'mantenimiento: responsiva de su equipo')
    t.estado(await env.api('admin').post('inv_responsivas', resp('r4', 'eq-sis')), 201, 'admin: cualquiera')
    t.estado(await env.api('adquisiciones').post('inv_responsivas', resp('r5', 'eq-sis')), 403, 'adquisiciones NO firma responsivas')
    t.estado(await env.api('capturista').post('inv_cargos_perdida', { id: 'c1', valor_calculado: 100, valor_cobrado: 50 }), 201, 'cargo sin equipo: capturista puede')
    t.estado(await env.api('capturista').post('inv_cargos_perdida', { id: 'c2', equipo_id: 'eq-mtt', valor_calculado: 100, valor_cobrado: 50 }), 403, 'cargo sobre equipo de otra área: capturista NO')
    t.estado(await env.api('capturista').patch('inv_cargos_perdida', 'id=eq.c1', { notas: 'x' }), 403, 'solo admin modifica cargos')
    t.estado(await env.api('admin').patch('inv_cargos_perdida', 'id=eq.c1', { notas: 'x' }), 200, 'admin modifica cargos')

    t.grupo('auditorías (tipo permitido) y solicitudes')
    const ub = env.sql('SELECT id FROM inv_ubicaciones LIMIT 1')[0].id
    t.estado(await env.api('capturista').post('inv_auditorias', { id: 'a1', ubicacion_id: ub, tipo: 'sistemas' }), 201, 'capturista audita Sistemas')
    t.estado(await env.api('capturista').post('inv_auditorias', { id: 'a2', ubicacion_id: ub, tipo: 'mantenimiento' }), 403, 'capturista NO audita Mantenimiento')
    t.estado(await env.api('capturista').post('inv_auditorias', { id: 'a3', ubicacion_id: ub, tipo: 'ambos' }), 403, 'una auditoría «ambos» solo la corre admin')
    t.estado(await env.api('admin').post('inv_auditorias', { id: 'a4', ubicacion_id: ub, tipo: 'ambos' }), 201, 'admin corre «ambos»')
    t.ok(/^[0-9a-f]{64}$/.test(env.sql("SELECT token FROM inv_auditorias WHERE id = 'a1'")[0].token), 'el token público de la auditoría se genera solo (64 hex)')
    t.estado(await env.api('adquisiciones').post('inv_auditorias', { id: 'a5', ubicacion_id: ub, tipo: 'sistemas' }), 403, 'adquisiciones NO audita')
    t.estado(await env.api('capturista').post('inv_auditoria_items', { id: 'i1', auditoria_id: 'a1', tipo: 'equipo', equipo_id: 'eq-sis' }), 201, 'capturista agrega ítems a SU auditoría')
    t.estado(await env.api('capturista').post('inv_auditoria_items', { id: 'i2', auditoria_id: 'a4', tipo: 'equipo', equipo_id: 'eq-sis' }), 403, 'capturista NO agrega ítems a una auditoría «ambos»')
    t.estado(await env.api('capturista').patch('inv_auditoria_items', 'id=eq.i1', { encontrado: true }), 200, 'capturista actualiza ítems de su auditoría')

    const sol = (id, tipo, extra = {}) => ({ id, tipo, subtipo: 'material', solicitante_nombre: 'Alguien', descripcion: 'Necesito algo', ...extra })
    const solId = env.sql("SELECT id FROM profiles WHERE username = 'solicitante'")[0].id
    const otroId = env.sql("SELECT id FROM profiles WHERE username = 'finanzas'")[0].id
    const ra = await env.anon.post('inv_solicitudes', sol('s-anon', 'sistemas'))
    t.estado(ra, 201, 'anon crea una solicitud (formulario abierto)')
    t.igual(env.sql("SELECT estado FROM inv_solicitudes WHERE id = 's-anon'")[0].estado, 'pendiente', 'la solicitud nace pendiente (default)')
    t.estado(await env.anon.get('inv_solicitudes'), 401, 'anon NO lee solicitudes')
    t.estado(await env.api('solicitante').post('inv_solicitudes', sol('s-1', 'sistemas', { creado_por: solId })), 201, 'solicitante crea su solicitud')
    t.estado(await env.api('solicitante').patch('inv_solicitudes', 'id=eq.s-1', { notas: 'detalle extra' }), 200, 'solicitante edita su solicitud PENDIENTE')
    t.estado(await env.api('solicitante').patch('inv_solicitudes', 'id=eq.s-1', { estado: 'cancelada' }), 403, 'solicitante NO cambia el estado (WITH CHECK: debe seguir pendiente)')
    env.sql(`INSERT INTO inv_solicitudes (id, tipo, subtipo, solicitante_nombre, descripcion, creado_por) VALUES ('s-otro', 'sistemas', 'material', 'Otro', 'x', '${otroId}')`)
    t.estado(await env.api('solicitante').patch('inv_solicitudes', 'id=eq.s-otro', { notas: 'x' }), 403, 'solicitante NO edita solicitudes ajenas')
    t.estado(await env.api('capturista').patch('inv_solicitudes', 'id=eq.s-otro', { estado: 'asignado' }), 200, 'capturista resuelve solicitudes de Sistemas')
    env.sql(`INSERT INTO inv_solicitudes (id, tipo, subtipo, solicitante_nombre, descripcion) VALUES ('s-mtt', 'mantenimiento', 'material', 'Otro', 'x')`)
    t.estado(await env.api('capturista').patch('inv_solicitudes', 'id=eq.s-mtt', { estado: 'asignado' }), 403, 'capturista NO resuelve solicitudes de Mantenimiento')
    t.estado(await env.api('mantenimiento').patch('inv_solicitudes', 'id=eq.s-mtt', { estado: 'asignado' }), 200, 'mantenimiento sí')
    t.estado(await env.api('admin').patch('inv_solicitudes', 'id=eq.s-1', { estado: 'completada' }), 200, 'admin resuelve cualquiera')
    t.estado(await env.anon.patch('inv_solicitudes', 'id=eq.s-1', { notas: 'x' }), 401, 'anon NO edita solicitudes')

    // ------------------------------------------------------------------------------------------ compras
    t.grupo('compras: aprobaciones (solo Finanzas, vía app, nivel finanzas; sin update)')
    // Contexto VÁLIDO (el guard de Compras rechaza lo demás igual que el trigger de Postgres): una requisición REAL en «en_autorizacion» con
    // cotización elegida y ronda de ligas vigente, y el usuario «finanzas» ligado a un aprobador de Finanzas elegible.
    const aut = await requisicionEnAutorizacion(env)
    const FOLIO_AUT = aut.folio
    t.igual(env.sql("SELECT estado FROM cmp_requisiciones WHERE folio = '" + FOLIO_AUT + "'")[0].estado, 'en_autorizacion', 'contexto: la requisición de apoyo está realmente en «en_autorizacion»')
    t.ok(Number(env.sql("SELECT COUNT(*) c FROM cmp_tokens WHERE folio = '" + FOLIO_AUT + "' AND usado_at IS NULL")[0].c) >= 1, 'y tiene su ronda de ligas vigente (aprobador elegible con liga sin usar)')
    const ap = (id, extra = {}) => ({ id, folio: FOLIO_AUT, nivel: 'finanzas', decision: 'aprobada', aprobador_nombre: 'Fin', via: 'app', ...extra })
    // 1) Lo que decide la POLÍTICA por rol (403 aunque el contexto sea válido). OJO: el guard de Compras (BEFORE INSERT, como el trigger 022 de
    //    Postgres) corrige vía/nombre/monto ANTES de que se evalúe la política, así que «vía correo» ya no se puede plantar (ver el paso 3).
    t.estado(await env.api('admin').post('cmp_aprobaciones', ap('ap3')), 403, 'admin (Dirección) NO aprueba desde la app (regla de 022)')
    t.estado(await env.api('adquisiciones').post('cmp_aprobaciones', ap('ap4')), 403, 'adquisiciones NO aprueba')
    for (const rol of ['capturista', 'mantenimiento', 'tesoreria', 'talento', 'solicitante']) t.estado(await env.api(rol).post('cmp_aprobaciones', ap('ap5-' + rol)), 403, rol + ' NO aprueba')
    t.estado(await env.anon.post('cmp_aprobaciones', ap('ap6')), 401, 'anon NO aprueba (401)')
    // 2) Lo que pasa la política y rechaza el guard de negocio (400: no es un permiso, es una regla)
    const noEnc = await env.api('finanzas').post('cmp_aprobaciones', ap('ap0', { folio: 'REQ-99999999-999999' }))
    t.ok(noEnc.status === 400 && /Requisición no encontrada/.test(noEnc.json?.message || ''), 'finanzas con vía app y nivel finanzas PASA la política; el guard rechaza un folio inexistente (400 «Requisición no encontrada.», no 403) [HTTP ' + noEnc.status + ']')
    const malEstado = await env.api('finanzas').post('cmp_aprobaciones', ap('ap0b', { folio: FOLIO }))   // FOLIO (fixture) sigue en «recibida»
    t.ok(malEstado.status === 400 && /Solo se registran aprobaciones en autorización/.test(malEstado.json?.message || ''), 'sobre una requisición que no está en autorización pasa la política y el guard responde 400 [HTTP ' + malEstado.status + ']')
    t.estado(await env.api('finanzas').post('cmp_aprobaciones', ap('ap0c', { decision: 'rechazada' })), 400, 'rechazar sin comentario: el guard lo exige (400), no la política')
    const dir = await env.api('finanzas').post('cmp_aprobaciones', ap('ap0d', { nivel: 'direccion' }))
    t.ok(dir.status === 400 && /Solo Finanzas decide/.test(dir.json?.message || ''), 'nivel «direccion»: lo rechaza el guard (400 «Solo Finanzas decide…»), que corre antes que la política [HTTP ' + dir.status + ']')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_aprobaciones WHERE folio IN ('" + FOLIO_AUT + "', '" + FOLIO + "')")[0].c, '0', 'ningún rechazo (política o guard) dejó fila')
    // 3) Insert permitido y valores que fija el SERVIDOR (aunque el cliente mande vía «correo», nombre falso y monto falso)
    const ok = await env.api('finanzas').post('cmp_aprobaciones', ap('ap-ok', { aprobador_nombre: 'Nombre falso', via: 'correo', aprobador_correo: 'otro@ejemplo.mx', monto: 1 }))
    t.estado(ok, 201, 'finanzas registra una aprobación válida (contexto real: requisición en autorización, aprobador elegible)')
    const fila = env.sql("SELECT aprobador_nombre n, via v, aprobador_correo c, monto m FROM cmp_aprobaciones WHERE id = 'ap-ok'")[0]
    t.ok(fila?.n === 'Usuario finanzas' && fila?.v === 'app' && fila?.c === 'apoyo-fin@ejemplo.mx' && Number(fila?.m) === 1500, 'el servidor fija nombre, vía «app», correo del aprobador del directorio y monto de la cotización elegida (no lo que mandó el cliente)')
    // 4) UPDATE: ninguno permitido ni denegado «en seco»: contra una fila REAL (antes la fila no existía y el 403 no probaba nada)
    t.estado(await env.api('adquisiciones').patch('cmp_aprobaciones', 'id=eq.ap-ok', { comentario: 'x' }), 403, 'adquisiciones no actualiza cmp_aprobaciones')
    t.estado(await env.api('finanzas').patch('cmp_aprobaciones', 'id=eq.ap-ok', { comentario: 'x' }), 403, 'nadie actualiza cmp_aprobaciones (append-only): ni finanzas')
    t.estado(await env.api('admin').patch('cmp_aprobaciones', 'id=eq.ap-ok', { comentario: 'x' }), 403, 'ni admin')
    t.estado(await env.anon.patch('cmp_aprobaciones', 'id=eq.ap-ok', { comentario: 'x' }), 401, 'ni anon (401)')
    t.igual(env.sql("SELECT comentario c FROM cmp_aprobaciones WHERE id = 'ap-ok'")[0].c, null, 'y la fila real quedó intacta (comentario sigue NULL)')
    for (const rol of ['finanzas', 'admin', 'adquisiciones']) t.estado(await env.api(rol).delete('cmp_aprobaciones', 'id=eq.ap-ok'), 405, 'DELETE de la aprobación real como ' + rol + ' -> 405 (nada se borra)')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_aprobaciones WHERE id = 'ap-ok'")[0].c, '1', 'y la fila sigue ahí')
    // 5) lectura
    t.estado(await env.api('tesoreria').get('cmp_aprobaciones'), 200, 'tesorería las lee')
    t.estado(await env.api('finanzas').get('cmp_aprobaciones'), 200, 'finanzas las lee')
    t.estado(await env.api('capturista').get('cmp_aprobaciones'), 403, 'capturista no las lee')
    t.estado(await env.anon.get('cmp_aprobaciones'), 401, 'anon no las lee')

    t.grupo('compras: dinero por tipo de movimiento')
    const din = (id, tipo) => ({ id, folio: FOLIO, tipo, monto: 100 })
    t.estado(await env.api('tesoreria').post('cmp_dinero', din('d1', 'solicitud')), 403, 'tesorería NO registra «solicitud»')
    t.estado(await env.api('finanzas').post('cmp_dinero', din('d2', 'solicitud')), 201, 'finanzas registra «solicitud»')
    // CAMBIO DE DISEÑO (catálogo de proveedores): la transferencia y el pago con tarjeta ya no son de Tesorería sino de Cuentas por pagar
    // (antes: 'tesorería registra «transferencia»' -> 201). Tesorería conserva efectivo y devolución de cambio.
    t.estado(await env.api('cuentas_por_pagar').post('cmp_dinero', din('d4c', 'entrega_efectivo')), 403, 'cuentas por pagar NO registra «entrega_efectivo» (es de Tesorería)')
    for (const tipo of ['solicitud', 'comprobacion', 'devolucion_cambio']) t.estado(await env.api('cuentas_por_pagar').post('cmp_dinero', din('d4d-' + tipo, tipo)), 403, 'cuentas por pagar NO registra «' + tipo + '»')
    // las requisiciones de transferencia y de tarjeta (la forma de pago la fija Adquisiciones con el proveedor; aquí, por SQL)
    for (const [i, forma] of [[2, 'transferencia'], [3, 'tarjeta']]) env.sql(`INSERT INTO cmp_requisiciones (folio, solicitante_id, solicitante_nombre, solicitante_correo, token, forma_pago) VALUES ('REQ-20260101-00000${i}', 'p1', 'Sol Uno', 'sol1@ejemplo.mx', 'tok${i}', '${forma}')`)
    const dinF = (id, folio, tipo, extra = {}) => ({ id, folio, tipo, monto: 100, referencia: tipo === 'pago_tarjeta' ? '4242' : 'REF-001', archivo_url: 'comprobante.pdf', ...extra })
    t.estado(await env.api('adquisiciones').post('cmp_dinero', dinF('d3', 'REQ-20260101-000002', 'transferencia')), 403, 'adquisiciones NO registra «transferencia» (compra por transferencia: la política la niega)')
    t.estado(await env.api('tesoreria').post('cmp_dinero', dinF('d4', 'REQ-20260101-000002', 'transferencia')), 403, 'tesorería YA NO registra «transferencia» (es de Cuentas por pagar; la política la niega: la forma de pago coincide, así que no es el guard)')
    t.estado(await env.api('tesoreria').post('cmp_dinero', dinF('d4b', 'REQ-20260101-000003', 'pago_tarjeta')), 403, 'tesorería NO registra «pago_tarjeta»')
    t.estado(await env.api('cuentas_por_pagar').post('cmp_dinero', dinF('d4e', 'REQ-20260101-000002', 'transferencia')), 201, 'cuentas por pagar registra «transferencia» de una compra por transferencia')
    t.estado(await env.api('cuentas_por_pagar').post('cmp_dinero', dinF('d4f', 'REQ-20260101-000003', 'pago_tarjeta')), 201, 'cuentas por pagar registra «pago_tarjeta» de una compra con tarjeta')
    t.estado(await env.api('cuentas_por_pagar').post('cmp_dinero', dinF('d4g', FOLIO, 'transferencia')), 400, 'y NO una transferencia sobre una compra de efectivo (lo rechaza el guard, no la política)')
    t.estado(await env.api('cuentas_por_pagar').post('cmp_dinero', dinF('d4h', 'REQ-20260101-000003', 'transferencia')), 400, 'ni una transferencia sobre una compra con tarjeta')
    t.estado(await env.api('tesoreria').post('cmp_dinero', dinF('d4i', 'REQ-20260101-000002', 'entrega_efectivo')), 400, 'tesorería NO entrega efectivo de una compra por transferencia (guard: la forma de pago manda)')
    t.estado(await env.api('admin').post('cmp_dinero', dinF('d4j', 'REQ-20260101-000003', 'transferencia')), 400, 'ni siquiera admin salta la forma de pago de la compra')
    t.estado(await env.api('tesoreria').post('cmp_dinero', din('d5', 'entrega_efectivo')), 201, 'tesorería registra «entrega_efectivo»')
    t.estado(await env.api('adquisiciones').post('cmp_dinero', din('d6', 'comprobacion')), 201, 'adquisiciones registra «comprobacion»')
    t.estado(await env.api('finanzas').post('cmp_dinero', din('d7', 'comprobacion')), 403, 'finanzas NO registra «comprobacion»')
    t.estado(await env.api('admin').post('cmp_dinero', din('d8', 'devolucion_cambio')), 201, 'admin registra cualquiera')
    t.estado(await env.api('admin').patch('cmp_dinero', 'id=eq.d2', { monto: 1 }), 403, 'cmp_dinero no se actualiza (append-only)')

    t.grupo('compras: tokens, notificaciones, config, participantes, recepciones')
    t.estado(await env.api('admin').get('cmp_tokens'), 403, 'ni admin lee cmp_tokens (las ligas de un solo uso)')
    t.estado(await env.anon.get('cmp_tokens'), 401, 'anon tampoco')
    env.sql(`INSERT INTO cmp_notificaciones (id, para_correo, asunto, cuerpo_html, tipo) VALUES ('n-1', 'a@x.mx', 'Hola', '<p>x</p>', 'requisicion_recibida'), ('n-2', 'b@x.mx', 'Aprueba', '<p>liga</p>', 'autorizacion_finanzas')`)
    const nots = await env.api('admin').get('cmp_notificaciones')
    t.igual(nots.json.filter((n) => /^n-/.test(n.id)).map((n) => n.id), ['n-1'], 'admin ve las notificaciones SALVO las de tipo «autorizacion%» (llevan ligas de aprobación)')
    t.ok(nots.json.length >= 2 && nots.json.every((n) => !/^autorizacion/.test(n.tipo)), 'y ninguna de las que ve (incluidas las reales que generó el flujo de Compras) es de tipo autorización [' + nots.json.length + ' visibles]')
    t.ok(Number(env.sql("SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo LIKE 'autorizacion%'")[0].c) >= 2, 'aunque en la bandeja SÍ existen (n-2 y las ligas reales de la ronda)')
    t.estado(await env.api('finanzas').get('cmp_notificaciones'), 403, 'finanzas no lee la bandeja')
    t.estado(await env.api('tesoreria').post('cmp_notificaciones', { id: 'n-3', para_correo: 'c@x.mx', asunto: 'a', cuerpo_html: 'b', tipo: 'x' }), 201, 'tesorería puede encolar un correo')
    t.estado(await env.api('cuentas_por_pagar').post('cmp_notificaciones', { id: 'n-3b', para_correo: 'c@x.mx', asunto: 'a', cuerpo_html: 'b', tipo: 'pago_pendiente' }), 201, 'cuentas por pagar puede encolar un correo (tipo pago_pendiente incluido)')
    t.estado(await env.api('cuentas_por_pagar').get('cmp_notificaciones'), 403, 'cuentas por pagar no lee la bandeja')
    t.estado(await env.api('admin').patch('cmp_notificaciones', 'id=eq.n-1', { estado: 'enviado' }), 200, 'admin actualiza notificaciones normales')
    t.estado(await env.api('admin').patch('cmp_notificaciones', 'id=eq.n-2', { estado: 'enviado' }), 403, 'admin NO toca las de autorización (fila fuera de la política)')
    t.igual(env.sql("SELECT estado FROM cmp_notificaciones WHERE id = 'n-2'")[0].estado, 'pendiente', 'y la fila quedó intacta')
    t.estado(await env.api('admin').patch('cmp_config', 'clave=eq.url_base', { valor: 'https://app.ejemplo.mx' }), 200, 'admin edita cmp_config (JSON string)')
    t.igual((await env.api('admin').get('cmp_config', 'clave=eq.url_base')).json[0].valor, 'https://app.ejemplo.mx', 'el valor JSON vuelve como string')
    t.estado(await env.api('adquisiciones').patch('cmp_config', 'clave=eq.url_base', { valor: 'x' }), 403, 'adquisiciones NO edita cmp_config')
    t.estado(await env.api('solicitante').get('cmp_config'), 403, 'solicitante no lee cmp_config')
    t.estado(await env.api('talento').get('cmp_config'), 200, 'talento sí la lee')
    t.estado(await env.api('talento').post('cmp_participantes', { id: 'p2', nombre: 'Nuevo', correo: 'nuevo@ejemplo.mx', roles: ['solicitante'] }), 201, 'talento da de alta participantes')
    // Adquisiciones ahora SÍ escribe participantes, pero solo solicitantes (ParticipantesGuard); el detalle se prueba en t35
    t.estado(await env.api('adquisiciones').post('cmp_participantes', { id: 'p3', nombre: 'N', correo: 'n3@ejemplo.mx', roles: ['solicitante'] }), 201, 'adquisiciones da de alta a un SOLICITANTE')
    t.estado(await env.api('adquisiciones').post('cmp_participantes', { id: 'p3b', nombre: 'N', correo: 'n3b@ejemplo.mx' }), 400, 'adquisiciones sin rol de solicitante -> 400 (solo administra solicitantes)')
    t.estado(await env.api('tesoreria').post('cmp_participantes', { id: 'p3c', nombre: 'N', correo: 'n3c@ejemplo.mx', roles: ['solicitante'] }), 403, 'tesorería NO')
    t.estado(await env.api('talento').post('cmp_participantes', { id: 'p4', nombre: 'N', correo: 'NUEVO@ejemplo.mx' }), 409, 'correo duplicado (sin distinguir mayúsculas) -> 409')
    t.estado(await env.api('talento').post('cmp_participantes', { id: 'p5', nombre: 'N', correo: 'n5@ejemplo.mx', roles: ['rol-inventado'] }), 400, 'un rol fuera de la lista del CHECK -> 400')
    t.estado(await env.api('capturista').patch('cmp_recepciones', 'id=eq.rec-ti', { estado: 'confirmada' }), 200, 'custodio de TI (capturista) confirma recepción destino «ti»')
    t.estado(await env.api('capturista').patch('cmp_recepciones', 'id=eq.rec-mtt', { estado: 'confirmada' }), 403, 'capturista NO confirma destino «mantenimiento»')
    t.estado(await env.api('mantenimiento').patch('cmp_recepciones', 'id=eq.rec-mtt', { estado: 'confirmada' }), 200, 'custodio de Mantenimiento sí')
    t.estado(await env.api('mantenimiento').patch('cmp_recepciones', 'id=eq.rec-ti', { cantidad: 5 }), 403, 'mantenimiento NO toca destino «ti»')
    t.estado(await env.api('capturista').patch('cmp_recepciones', 'id=eq.rec-ti', { destino: 'mantenimiento' }), 403, 'el custodio no puede reasignar el destino (WITH CHECK)')
    t.estado(await env.api('capturista').post('cmp_recepciones', { id: 'rx', folio: FOLIO, partida_id: 'pa1', destino: 'ti', cantidad: 1 }), 403, 'capturista no crea recepciones')
    t.estado(await env.api('capturista').post('cmp_historial', { id: 'h1', folio: FOLIO, a_estado: 'recibida' }), 403, 'nadie escribe cmp_historial por la API')
    t.estado(await env.api('admin').post('cmp_historial', { id: 'h1', folio: FOLIO, a_estado: 'recibida' }), 403, 'ni admin')

    t.grupo('inventario: resto de tablas y bitácora')
    t.estado(await env.api('admin').get('inv_bitacora', 'limit=1'), 200, 'admin lee la bitácora')
    t.estado(await env.api('finanzas').get('inv_bitacora', 'limit=1'), 200, 'finanzas lee la bitácora')
    t.estado(await env.api('capturista').get('inv_bitacora', 'limit=1'), 403, 'capturista NO lee la bitácora')
    t.estado(await env.api('admin').post('inv_bitacora', { tabla: 'x', accion: 'y' }), 403, 'nadie escribe la bitácora por la API')
    t.estado(await env.api('adquisiciones').post('inv_materiales', { id: 'm1', familia_id: famMtt, nombre: 'Tornillo' }), 201, 'adquisiciones da de alta material')
    t.estado(await env.api('finanzas').post('inv_materiales', { id: 'm2', familia_id: famMtt, nombre: 'X' }), 403, 'finanzas NO')
    t.estado(await env.api('adquisiciones').post('inv_materiales_entradas', { id: 'e1', material_id: 'm1', cantidad: 10 }), 201, 'adquisiciones registra entradas')
    t.estado(await env.api('adquisiciones').patch('inv_materiales_entradas', 'id=eq.e1', { cantidad: 11 }), 403, 'solo admin corrige entradas')
    t.estado(await env.api('capturista').post('inv_materiales_salidas', { id: 's1', material_id: 'm1', cantidad: 1 }), 403, 'capturista NO registra salidas de material')
    t.estado(await env.api('mantenimiento').post('inv_materiales_salidas', { id: 's1', material_id: 'm1', cantidad: 1 }), 201, 'mantenimiento sí')
    t.estado(await env.api('capturista').post('inv_valuacion_snapshots', { id: 'v1', label: 'x', tipo: 'sistemas', valor_total: 1 }), 201, 'capturista registra snapshot de valuación')
    t.estado(await env.api('solicitante').get('inv_equipos'), 200, 'solicitante lee inventario (solo lectura)')
    t.estado(await env.anon.get('inv_ubicaciones'), 200, 'anon lee ubicaciones')
    t.estado(await env.anon.get('inv_familias'), 200, 'anon lee familias')
    t.estado(await env.anon.post('inv_ubicaciones', { id: 'x', nombre: 'x', tipo: 'oficina' }), 401, 'anon no escribe ubicaciones')
    t.estado(await env.api('mantenimiento').patch('inv_ubicaciones', 'id=eq.' + ub, { lat: 1 }), 200, 'mantenimiento SÍ edita ubicaciones (custodio del árbol, m103; antes 403)')
    t.estado(await env.api('capturista').patch('inv_ubicaciones', 'id=eq.' + ub, { lat: 19.4326, lng: -99.1332 }), 200, 'capturista sí (mapa)')
    const u = (await env.api('capturista').get('inv_ubicaciones', 'id=eq.' + ub)).json[0]
    t.ok(u.lat === 19.4326 && u.lng === -99.1332, 'lat/lng vuelven como números')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
