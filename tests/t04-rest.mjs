// REST genérico: select, filtros (eq neq gt gte lt lte like ilike in is not cs cd or and), orden, paginación, Content-Range,
// objeto único, cast de tipos, POST masivo, upsert, PATCH, validaciones, errores en formato {message, code, details, hint},
// atomicidad por petición e intentos de inyección SQL.
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

export async function correr() {
  const t = new Pruebas('rest')
  const env = await crearEntorno('rest')
  try {
    const admin = env.api('admin')
    const famSis = env.sql("SELECT id FROM inv_familias WHERE tipo = 'sistemas' LIMIT 1")[0].id
    const nTablas = () => env.sql("SELECT COUNT(*) c FROM information_schema.tables WHERE table_schema = DATABASE()")[0].c

    // ------------------------------------------------------------------------------------------
    t.grupo('select, columnas y filtros (sobre cmp_catalogo: 118 productos sembrados)')
    const todos = await admin.get('cmp_catalogo', 'limit=1000')
    t.ok(todos.status === 200 && todos.json.length === 118, 'GET sin filtros devuelve los 118 productos')
    t.igual(Object.keys(todos.json[0]).sort(), ['activo', 'categoria_id', 'costo_referencia', 'id', 'producto', 'proveedor_sugerido', 'unidad'], 'select=* devuelve todas las columnas con sus nombres')
    t.igual(Object.keys((await admin.get('cmp_catalogo', 'select=id,producto&limit=1')).json[0]), ['id', 'producto'], 'select=id,producto')
    t.estado(await admin.get('cmp_catalogo', 'select=id,noexiste'), 400, 'columna inexistente en select -> 400')
    t.estado(await admin.get('cmp_catalogo', 'select=*,cmp_categorias(nombre)'), 400, 'recursos embebidos no soportados -> 400 (mensaje claro)')
    const eq = await admin.get('cmp_catalogo', 'id=eq.prod-001')
    t.igual(eq.json.map((x) => x.id), ['prod-001'], 'eq')
    const fam = await admin.get('cmp_catalogo', 'categoria_id=eq.cat-papeleria&limit=1000')
    const nFam = Number(env.sql("SELECT COUNT(*) c FROM cmp_catalogo WHERE categoria_id = 'cat-papeleria'")[0].c)
    t.ok(fam.json.length === nFam && nFam > 5, `eq sobre categoría (${nFam} filas)`)
    t.igual((await admin.get('cmp_catalogo', 'categoria_id=neq.cat-papeleria&limit=1000')).json.length, 118 - nFam, 'neq')
    t.igual((await admin.get('cmp_catalogo', 'id=in.(prod-001,prod-002,prod-003)&order=id')).json.map((x) => x.id), ['prod-001', 'prod-002', 'prod-003'], 'in.(a,b,c)')
    t.igual((await admin.get('cmp_catalogo', 'id=in.("prod-001","prod-004")&order=id')).json.map((x) => x.id), ['prod-001', 'prod-004'], 'in con valores entre comillas')
    t.igual((await admin.get('cmp_catalogo', 'id=not.in.(prod-001,prod-002)&limit=1000')).json.length, 116, 'not.in')
    t.igual((await admin.get('cmp_catalogo', 'id=gte.prod-010&id=lt.prod-013&order=id')).json.map((x) => x.id), ['prod-010', 'prod-011', 'prod-012'], 'dos filtros sobre la MISMA columna (gte y lt) se combinan con AND')
    const lk = await admin.get('cmp_catalogo', 'producto=ilike.*cinta*&limit=1000')
    t.ok(lk.json.length > 0 && lk.json.every((x) => /cinta/i.test(x.producto)), 'ilike con * como comodín')
    t.igual((await admin.get('cmp_catalogo', 'producto=like.Cinta*&limit=1000')).json.every((x) => /^cinta/i.test(x.producto)), true, 'like con prefijo')
    t.igual((await admin.get('cmp_catalogo', 'costo_referencia=is.null&limit=1000')).json.length, 118, 'is.null')
    t.igual((await admin.get('cmp_catalogo', 'costo_referencia=not.is.null&limit=1000')).json.length, 0, 'not.is.null')
    t.igual((await admin.get('cmp_catalogo', 'activo=is.true&limit=1000')).json.length, 118, 'is.true sobre booleano')
    t.igual((await admin.get('cmp_catalogo', 'activo=eq.false')).json.length, 0, 'eq.false sobre booleano')
    const or = await admin.get('cmp_catalogo', 'or=(id.eq.prod-001,id.eq.prod-002)&order=id')
    t.igual(or.json.map((x) => x.id), ['prod-001', 'prod-002'], 'or=(a,b)')
    const anidado = await admin.get('cmp_catalogo', 'or=(id.eq.prod-001,and(categoria_id.eq.cat-papeleria,id.lte.prod-010))&order=id&limit=1000')
    const esperado = env.sql("SELECT id FROM cmp_catalogo WHERE id = 'prod-001' OR (categoria_id = 'cat-papeleria' AND id <= 'prod-010') ORDER BY id").map((r) => r.id)
    t.igual(anidado.json.map((x) => x.id), esperado, 'or con and anidado (comparado contra SQL directo)')
    t.igual((await admin.get('cmp_catalogo', 'and=(id.gte.prod-001,id.lte.prod-003)&order=id')).json.length, 3, 'and=(...)')
    t.igual((await admin.get('cmp_catalogo', 'not.or=(id.eq.prod-001,id.eq.prod-002)&limit=1000')).json.length, 116, 'not.or')
    t.estado(await admin.get('cmp_catalogo', 'id=foo.1'), 400, 'operador desconocido -> 400')
    t.estado(await admin.get('cmp_catalogo', 'id=1'), 400, 'filtro sin operador -> 400')
    t.estado(await admin.get('cmp_catalogo', 'noexiste=eq.1'), 400, 'columna inexistente en filtro -> 400')
    t.estado(await admin.get('cmp_catalogo', 'costo_referencia=gt.abc'), 400, 'valor de tipo incorrecto (texto en DECIMAL) -> 400')
    t.estado(await admin.get('cmp_catalogo', 'activo=eq.talvez'), 400, 'booleano inválido -> 400')

    t.grupo('orden, paginación y Content-Range')
    const asc = await admin.get('cmp_catalogo', 'order=producto.asc&limit=5')
    t.igual(asc.json.map((x) => x.id), env.sql('SELECT id FROM cmp_catalogo ORDER BY producto, id LIMIT 5').map((r) => r.id), 'order=producto.asc (igual que SQL directo)')
    const desc = await admin.get('cmp_catalogo', 'order=producto.desc&limit=5')
    t.igual(desc.json.map((x) => x.id), env.sql('SELECT id FROM cmp_catalogo ORDER BY producto DESC, id LIMIT 5').map((r) => r.id), 'order=producto.desc')
    t.igual((await admin.get('cmp_catalogo', 'order=categoria_id.desc,id.asc&limit=3')).json.map((x) => x.id), env.sql('SELECT id FROM cmp_catalogo ORDER BY categoria_id DESC, id ASC LIMIT 3').map((r) => r.id), 'orden por varias columnas')
    const p1 = await admin.get('cmp_catalogo', 'order=id&limit=10&offset=0', { Prefer: 'count=exact' })
    t.igual(p1.cab('content-range'), '0-9/118', 'Content-Range 0-9/118 con Prefer: count=exact')
    t.igual((await admin.get('cmp_catalogo', 'order=id&limit=10&offset=115', { Prefer: 'count=exact' })).cab('content-range'), '115-117/118', 'última página parcial 115-117/118')
    t.igual((await admin.get('cmp_catalogo', 'order=id&limit=10&offset=500', { Prefer: 'count=exact' })).cab('content-range'), '*/118', 'más allá del final: */118')
    t.igual((await admin.get('cmp_catalogo', 'order=id&limit=3')).cab('content-range'), '0-2/*', 'sin count: 0-2/*')
    t.igual((await admin.get('cmp_catalogo', 'categoria_id=eq.cat-papeleria', { Prefer: 'count=exact' })).cab('content-range'), `0-${nFam - 1}/${nFam}`, 'count=exact respeta los filtros')
    const pag = []
    for (let o = 0; o < 118; o += 50) pag.push(...(await admin.get('cmp_catalogo', `order=id&limit=50&offset=${o}`)).json.map((x) => x.id))
    t.ok(pag.length === 118 && new Set(pag).size === 118, 'paginar de 50 en 50 recorre las 118 filas sin repetir ni saltar')
    const dflt = await admin.get('cmp_catalogo')
    t.ok(dflt.json.length === 118, 'sin limit devuelve hasta max_filas (1000)')
    t.estado(await admin.get('cmp_catalogo', 'limit=abc'), 400, 'limit no numérico -> 400')
    t.estado(await admin.get('cmp_catalogo', 'offset=-1'), 400, 'offset negativo -> 400')
    // nulos (semántica de Postgres: ASC nulos al final, DESC nulos primero)
    for (const [id, tel] of [['pa', '3'], ['pb', null], ['pc', '1']]) await env.api('adquisiciones').post('inv_proveedores', { id, nombre: 'Prov ' + id, telefono: tel })
    t.igual((await admin.get('inv_proveedores', 'id=in.(pa,pb,pc)&order=telefono.asc')).json.map((x) => x.id), ['pc', 'pa', 'pb'], 'ASC: nulos al final (como Postgres)')
    t.igual((await admin.get('inv_proveedores', 'id=in.(pa,pb,pc)&order=telefono.desc')).json.map((x) => x.id), ['pb', 'pa', 'pc'], 'DESC: nulos primero (como Postgres)')
    t.igual((await admin.get('inv_proveedores', 'id=in.(pa,pb,pc)&order=telefono.asc.nullsfirst')).json.map((x) => x.id), ['pb', 'pc', 'pa'], 'asc.nullsfirst')
    t.igual((await admin.get('inv_proveedores', 'id=in.(pa,pb,pc)&order=telefono.desc.nullslast')).json.map((x) => x.id), ['pa', 'pc', 'pb'], 'desc.nullslast')

    t.grupo('objeto único')
    const unico = await admin.get('cmp_catalogo', 'id=eq.prod-001', { Accept: 'application/vnd.pgrst.object+json' })
    t.ok(unico.status === 200 && !Array.isArray(unico.json) && unico.json.id === 'prod-001', 'Accept: application/vnd.pgrst.object+json -> objeto')
    t.estado(await admin.get('cmp_catalogo', 'id=eq.no-existe', { Accept: 'application/vnd.pgrst.object+json' }), 406, 'single sin filas -> 406 (PGRST116)')
    t.estado(await admin.get('cmp_catalogo', 'limit=5', { Accept: 'application/vnd.pgrst.object+json' }), 406, 'single con varias filas -> 406')
    t.igual((await admin.get('cmp_catalogo', 'id=eq.no-existe&__maybe=1')).json, null, '__maybe=1 sin filas -> null')
    t.igual((await admin.get('cmp_catalogo', 'id=eq.prod-002&__single=1')).json.id, 'prod-002', '__single=1 (parámetro propio)')

    // ------------------------------------------------------------------------------------------
    t.grupo('cast de tipos (DECIMAL, bool, JSON, DATETIME, DATE)')
    const ins = await env.api('adquisiciones').post('inv_equipos', {
      id: 'eq-t1', familia_id: famSis, modelo: 'ThinkPad', costo_total: 12345.67, fecha_compra: '2026-03-05T10:00:00Z', garantia_meses: 24, notas: 'ñandú 😀 áéíóú',
    })
    t.estado(ins, 201, 'alta de equipo con tipos mixtos')
    const e1 = ins.json[0]
    t.ok(typeof e1.costo_total === 'number' && e1.costo_total === 12345.67, 'DECIMAL -> number (12345.67)')
    t.ok(e1.garantia_meses === 24 && typeof e1.garantia_meses === 'number', 'INT -> number')
    t.igual(e1.fecha_compra, '2026-03-05', 'DATE -> "AAAA-MM-DD" (aunque se envíe con hora)')
    t.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e1.created_at), 'DATETIME -> ISO-8601 con milisegundos y Z')
    t.igual(e1.estado, 'disponible', 'los defaults de la BD se aplican (estado = disponible)')
    t.igual(e1.notas, 'ñandú 😀 áéíóú', 'UTF-8 completo (acentos y emoji de 4 bytes) viaja sin pérdida')
    t.ok(!('numero_serie_uq' in e1), 'la columna generada de apoyo no se expone')
    const p = await admin.post('cmp_participantes', { id: 'pt1', nombre: 'Ana', correo: 'ana@ejemplo.mx', roles: ['solicitante', 'comprador'], tope_aprobacion: 5000.5 })
    t.estado(p, 201, 'alta de participante con JSON y decimal')
    t.igual(p.json[0].roles, ['solicitante', 'comprador'], 'JSON (arreglo) viaja como arreglo')
    t.ok(p.json[0].activo === true && typeof p.json[0].activo === 'boolean', 'TINYINT(1) -> boolean')
    t.igual(p.json[0].tope_aprobacion, 5000.5, 'DECIMAL(16,2) -> 5000.5')
    t.igual(p.json[0].area, null, 'NULL -> null')
    const csr = await admin.get('cmp_participantes', 'roles=cs.{comprador}')
    t.igual(csr.json.map((x) => x.id), ['pt1'], 'cs.{comprador} sobre columna JSON')
    t.igual((await admin.get('cmp_participantes', 'roles=cs.{tesoreria}')).json.length, 0, 'cs sin coincidencias')
    t.igual((await admin.get('cmp_participantes', 'roles=cs.["solicitante","comprador"]')).json.length, 1, 'cs con JSON explícito')
    t.igual((await admin.get('cmp_participantes', 'roles=cd.{solicitante,comprador,finanzas}')).json.length, 1, 'cd (contenido en)')
    // fechas con zona horaria -> UTC
    const z = await admin.patch('cmp_participantes', 'id=eq.pt1', { baja_at: '2026-03-05T10:00:00-06:00' })
    t.igual(z.json[0].baja_at, '2026-03-05T16:00:00.000Z', 'fecha con offset -06:00 se guarda y devuelve en UTC (16:00Z)')
    t.igual(env.sql("SELECT baja_at b FROM cmp_participantes WHERE id = 'pt1'")[0].b, '2026-03-05 16:00:00.000', 'en la BD queda UTC')
    t.estado(await admin.patch('cmp_participantes', 'id=eq.pt1', { baja_at: 'ayer' }), 400, 'fecha inválida -> 400')
    t.estado(await admin.patch('cmp_participantes', 'id=eq.pt1', { baja_at: '2026-02-30' }), 400, 'fecha imposible (30 de febrero) -> 400')
    // objeto JSON vacío no se convierte en []
    env.sql(`INSERT INTO cmp_requisiciones (folio, solicitante_id, solicitante_nombre, solicitante_correo, token) VALUES ('REQ-20260101-000009', 'pt1', 'Ana', 'ana@ejemplo.mx', 'tk9')`)
    env.sql(`INSERT INTO cmp_partidas (id, folio, num, categoria_id, producto, cantidad) VALUES ('pp1', 'REQ-20260101-000009', 1, 'cat-limpieza', 'Escoba', 1.5)`)
    const pp = await admin.get('cmp_partidas', 'id=eq.pp1')
    t.ok(pp.texto.includes('"distribucion":{}'), 'JSON de objeto vacío sale como {} (no como [])')
    t.igual(pp.json[0].cantidad, 1.5, 'DECIMAL(16,4) -> 1.5')
    const pp2 = await admin.patch('cmp_partidas', 'id=eq.pp1', { distribucion: { 'suc-bolivia': 2, 'suc-brasil-1': 3 } })
    t.igual(pp2.json[0].distribucion, { 'suc-bolivia': 2, 'suc-brasil-1': 3 }, 'JSON de objeto con datos')
    t.igual(env.sql("SELECT JSON_UNQUOTE(JSON_EXTRACT(distribucion, '$.\"suc-bolivia\"')) d FROM cmp_partidas WHERE id = 'pp1'")[0].d, '2', 'y en la BD es JSON de verdad')
    const pp3 = await admin.patch('cmp_partidas', 'id=eq.pp1', { distribucion: {} })
    t.ok(pp3.texto.includes('"distribucion":{}'), 'escribir {} y leerlo devuelve {}')
    t.igual(env.sql("SELECT distribucion d FROM cmp_partidas WHERE id = 'pp1'")[0].d, '{}', 'y se guarda como {}')

    // ------------------------------------------------------------------------------------------
    t.grupo('POST masivo, return=minimal y upsert')
    const bulk = await env.api('adquisiciones').post('inv_proveedores', [{ id: 'b1', nombre: 'Uno' }, { id: 'b2', nombre: 'Dos' }, { id: 'b3', nombre: 'Tres' }])
    t.ok(bulk.status === 201 && bulk.json.length === 3 && bulk.json.map((x) => x.id).join() === 'b1,b2,b3', 'POST con arreglo devuelve las 3 filas creadas')
    const min = await env.api('adquisiciones').post('inv_proveedores', { id: 'b4', nombre: 'Cuatro' }, '', { Prefer: 'return=minimal' })
    t.ok(min.status === 201 && min.texto === '', 'Prefer: return=minimal -> 201 sin cuerpo')
    // atomicidad: la 3.ª fila falla (nombre NULL) y no debe quedar ninguna
    const mala = await env.api('adquisiciones').post('inv_proveedores', [{ id: 'a1', nombre: 'A1' }, { id: 'a2', nombre: 'A2' }, { id: 'a3' }])
    t.estado(mala, 400, 'una fila inválida en el arreglo rechaza la petición')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE id IN ('a1','a2','a3')")[0].c, '0', 'transacción por petición: no se insertó NINGUNA de las filas previas')
    const up = await admin.post('cmp_config', { clave: 'umbral_cotizacion_simple', valor: 2500, descripcion: 'Editado' }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' })
    t.ok(up.status === 201 && up.json[0].valor === 2500 && up.json[0].descripcion === 'Editado', 'upsert: on_conflict=clave con merge actualiza la fila existente')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_config WHERE clave = 'umbral_cotizacion_simple'")[0].c, '1', 'sin duplicados')
    const up2 = await admin.post('cmp_config', { clave: 'clave_nueva_x', valor: { a: [1, 2] }, descripcion: 'Nueva' }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' })
    t.ok(up2.status === 201 && up2.json[0].valor.a[1] === 2, 'upsert: si no existe, inserta (valor JSON anidado)')
    const up3 = await admin.post('cmp_config', { clave: 'umbral_cotizacion_simple', valor: 9999 }, 'on_conflict=clave', { Prefer: 'resolution=ignore-duplicates' })
    t.ok(up3.status === 201 && up3.json.length === 0, 'ignore-duplicates: no toca la fila existente')
    t.igual(env.sql("SELECT valor v FROM cmp_config WHERE clave = 'umbral_cotizacion_simple'")[0].v, '2500', 'y el valor sigue siendo 2500')
    t.estado(await admin.post('cmp_config', { valor: 1 }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' }), 400, 'upsert sin el valor de la columna de conflicto -> 400')
    t.estado(await admin.post('cmp_config', { clave: 'x', valor: 1 }, 'on_conflict=noexiste'), 400, 'on_conflict con columna inexistente -> 400')
    t.estado(await env.api('adquisiciones').post('cmp_config', { clave: 'umbral_cotizacion_simple', valor: 1 }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' }), 403, 'upsert sin permiso de escritura en cmp_config -> 403')

    // JSON literal null: en Postgres «valor jsonb not null» acepta el JSON null (distinto del NULL de SQL); el front lo manda en guardarConfirmadas(null)
    t.grupo('JSON null en columna JSON NOT NULL (cmp_config.valor)')
    const jn = await admin.post('cmp_config', { clave: 'reglas_confirmadas', valor: null, descripcion: 'Reglas confirmadas' }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' })
    t.ok(jn.status === 201 && jn.json.length === 1 && jn.json[0].valor === null && jn.json[0].clave === 'reglas_confirmadas', 'upsert con {valor: null} (clave nueva) -> 201 y la fila vuelve con valor null [HTTP ' + jn.status + ' ' + jn.texto.slice(0, 120) + ']')
    t.igual(env.sql("SELECT valor v, JSON_TYPE(valor) = 'NULL' tipo, valor IS NULL esnulo FROM cmp_config WHERE clave = 'reglas_confirmadas'")[0], { v: 'null', tipo: '1', esnulo: '0' }, 'en la BD queda el literal JSON null (no NULL de SQL)')
    t.igual((await admin.get('cmp_config', 'clave=eq.reglas_confirmadas')).json.map((x) => x.valor), [null], 'GET devuelve null')
    const jn2 = await admin.post('cmp_config', { clave: 'reglas_confirmadas', valor: { a: 1 } }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' })
    t.ok(jn2.status === 201 && jn2.json[0].valor.a === 1, 'se puede reemplazar por un valor normal')
    const jn3 = await admin.post('cmp_config', { clave: 'reglas_confirmadas', valor: null }, 'on_conflict=clave', { Prefer: 'resolution=merge-duplicates' })
    t.ok(jn3.status === 201 && jn3.json[0].valor === null, 'y volver a null con upsert (merge sobre fila existente)')
    t.igual(env.sql("SELECT JSON_TYPE(valor) = 'NULL' tipo FROM cmp_config WHERE clave = 'reglas_confirmadas'")[0].tipo, '1', 'literal JSON null tras el merge')
    const jn4 = await admin.patch('cmp_config', 'clave=eq.umbral_cotizacion_simple', { valor: null })
    t.ok(jn4.status === 200 && jn4.json[0].valor === null, 'PATCH {valor: null} también guarda el JSON null')
    const jn5 = await admin.post('cmp_config', { clave: 'otra_clave_null', valor: null })
    t.estado(jn5, 201, 'POST simple con valor null')
    // distinguir null JSON de columna ausente: sin «valor» la columna NOT NULL sin default sigue siendo error
    t.estado(await admin.post('cmp_config', { clave: 'sin_valor_x', descripcion: 'sin valor' }), 400, 'columna JSON NOT NULL AUSENTE (sin default) -> 400, no se inventa un null')
    // no-JSON: el null real sigue rechazándose
    const nn = await admin.post('cmp_config', { clave: null, valor: 1 })
    t.ok(nn.status === 400 && nn.json?.code === '23502', 'null en columna NOT NULL no-JSON (clave) -> 400 23502 (sigue rechazado)')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3', { nombre: null }), 400, 'NOT NULL no-JSON en PATCH sigue dando 400')
    // columna JSON que SÍ admite NULL: null = NULL de SQL
    const pn = await admin.patch('cmp_participantes', 'id=eq.pt1', { roles: null })
    t.ok(pn.status === 400 || (pn.status === 200 && pn.json[0].roles === null), 'columna JSON: comportamiento con null definido (400 si NOT NULL, null si admite NULL)')

    t.grupo('PATCH')
    t.estado(await admin.patch('inv_proveedores', '', { notas: 'x' }), 400, 'PATCH sin filtro -> 400 (no se actualiza toda la tabla)')
    const pt = await admin.patch('inv_proveedores', 'id=in.(b1,b2)', { contacto: 'Juan' })
    t.ok(pt.status === 200 && pt.json.length === 2 && pt.json.every((x) => x.contacto === 'Juan'), 'PATCH sobre varias filas devuelve las filas actualizadas')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores WHERE contacto = 'Juan'")[0].c, '2', 'y solo esas 2 cambiaron')
    t.igual((await admin.patch('inv_proveedores', 'id=eq.no-existe', { contacto: 'x' })).json, [], 'PATCH sin coincidencias -> 200 []')
    const pm = await admin.patch('inv_proveedores', 'id=eq.b3', { contacto: 'Pedro' }, { Prefer: 'return=minimal' })
    t.ok(pm.status === 204, 'PATCH con return=minimal -> 204')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3', { id: 'otro' }), 400, 'cambiar la clave primaria -> 400')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3', { noexiste: 1 }), 400, 'columna inexistente -> 400')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3', []), 400, 'cuerpo que no es objeto -> 400')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3', {}), 400, 'cuerpo vacío -> 400')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3', { nombre: null }), 400, 'NOT NULL violado -> 400')
    t.estado(await admin.patch('inv_equipos', 'id=eq.eq-t1', { numero_serie_uq: 'x' }), 400, 'escribir una columna generada -> 400')
    t.estado(await admin.patch('inv_proveedores', 'id=eq.b3&noexiste=eq.1', { contacto: 'x' }), 400, 'filtro con columna inexistente -> 400')

    // ------------------------------------------------------------------------------------------
    t.grupo('validaciones y errores (formato {message, code, details, hint})')
    const adq = env.api('adquisiciones')
    const unk = await adq.post('inv_proveedores', { id: 'v1', nombre: 'x', columna_rara: 1 })
    t.ok(unk.status === 400 && ['message', 'code', 'details', 'hint'].every((k) => k in unk.json), 'columna desconocida -> 400 con el formato de error')
    t.estado(await adq.post('inv_proveedores', { id: 'v2', nombre: 'x'.repeat(300) }), 400, 'texto más largo que la columna -> 400')
    t.estado(await adq.post('inv_proveedores', { id: 'v3', nombre: { a: 1 } }), 400, 'objeto en columna de texto -> 400')
    t.estado(await adq.post('inv_proveedores', { id: 'v4', nombre: 'x', activo: 'quizá' }), 400, 'booleano inválido -> 400')
    t.estado(await adq.post('inv_proveedores', { id: 'v5', nombre: 'a\u0000b' }), 400, 'carácter NUL -> 400')
    t.estado(await adq.post('inv_proveedores', 'esto no es un objeto'), 400, 'cuerpo JSON que no es objeto ni arreglo -> 400')
    t.estado(await adq.raw('POST', '/api/rest/inv_proveedores', { body: '{"id":', headers: { 'Content-Type': 'application/json' } }), 400, 'JSON truncado -> 400')
    t.estado(await adq.post('inv_proveedores', { id: 'b1', nombre: 'dup' }), 409, 'llave primaria duplicada -> 409')
    const dup = await adq.post('inv_proveedores', { id: 'b1', nombre: 'dup' })
    t.ok(dup.json.code === '23505' && /Ya existe/.test(dup.json.message), 'código 23505 y mensaje en español')
    t.estado(await env.api('adquisiciones').post('inv_equipos', { id: 'x1', familia_id: 'no-existe' }), 409, 'FK inexistente -> 409 (23503)')
    t.estado(await env.api('capturista').post('inv_equipos', { id: 'x2', familia_id: famSis, estado: 'roto' }), 400, 'CHECK (estado fuera de lista) -> 400 (23514)')
    t.estado(await env.api('adquisiciones').post('inv_equipos', { id: 'x3' }), 400, 'NOT NULL sin default (familia_id) -> 400 (23502)')
    t.estado(await env.api('capturista').post('inv_equipos', { id: 'x4', familia_id: famSis, garantia_meses: 'muchos' }), 400, 'entero inválido -> 400')
    t.estado(await env.api('capturista').post('inv_equipos', { id: 'x5', familia_id: famSis, costo_total: 'caro' }), 400, 'decimal inválido -> 400')
    t.estado(await env.api('capturista').post('inv_equipos', { id: 'x6', familia_id: famSis, fecha_compra: '31/12/2026' }), 400, 'fecha en formato no ISO -> 400')
    // número de serie único (sin importar mayúsculas ni espacios), «PENDIENTE-» repetible, NULL repetible
    const cap = env.api('capturista')
    t.estado(await cap.post('inv_equipos', { id: 's1', familia_id: famSis, numero_serie: 'ABC-123' }), 201, 'número de serie nuevo')
    t.estado(await cap.post('inv_equipos', { id: 's2', familia_id: famSis, numero_serie: ' abc-123 ' }), 409, 'mismo número de serie con otras mayúsculas y espacios -> 409 (índice único)')
    t.estado(await cap.post('inv_equipos', { id: 's3', familia_id: famSis, numero_serie: 'PENDIENTE-1' }), 201, 'PENDIENTE-x permitido…')
    t.estado(await cap.post('inv_equipos', { id: 's4', familia_id: famSis, numero_serie: 'PENDIENTE-1' }), 201, '…y repetible (no entra al índice único)')
    t.estado(await cap.post('inv_equipos', { id: 's5', familia_id: famSis }), 201, 'sin número de serie…')
    t.estado(await cap.post('inv_equipos', { id: 's6', familia_id: famSis, numero_serie: '' }), 201, '…o vacío: repetible')
    t.estado(await cap.post('inv_equipos', { id: 's7', familia_id: famSis, compra_ref: 'C-1' }), 201, 'compra_ref nueva')
    t.estado(await cap.post('inv_equipos', { id: 's8', familia_id: famSis, compra_ref: 'C-1' }), 409, 'compra_ref duplicada -> 409')
    t.estado(await env.api('admin').get('schema_migraciones'), 404, 'tabla existente pero no expuesta (schema_migraciones) -> 404')
    t.estado(await env.api('admin').get('auth_intentos'), 404, 'auth_intentos no expuesta')
    t.estado(await env.api('admin').get('inv_intentos_borrado_log'), 404, 'inv_intentos_borrado_log no expuesta')
    t.estado(await env.api('admin').get('cmp_emisor_claves'), 404, 'cmp_emisor_claves no expuesta')
    t.estado(await env.api('admin').get('NO_EXISTE'), 404, 'nombre en mayúsculas/inexistente -> 404')
    t.estado(await env.raw('GET', '/api/rest/'), 404, 'sin nombre de tabla -> 404')

    // ------------------------------------------------------------------------------------------
    t.grupo('inyección SQL (parámetros + lista blanca de identificadores)')
    const antes = nTablas()
    const ataques = [
      "order=id;DROP TABLE inv_proveedores",
      "order=id`;DROP TABLE inv_proveedores;--",
      "order=(SELECT SLEEP(5))",
      "select=id;DROP TABLE inv_proveedores",
      "select=id,(SELECT password_hash FROM profiles)",
      "select=`id`",
      "id=eq.1' OR '1'='1",
      "id=eq.1;DROP TABLE inv_proveedores",
      "id=in.(1,2)) OR (1=1",
      "or=(id.eq.1),id.eq.2);DROP TABLE inv_proveedores;--",
      "or=(id.eq.1' OR '1'='1)",
      "id`=eq.1",
      "id%60%3Beq.1=eq.1",
      "limit=1;DROP TABLE inv_proveedores",
      "limit=1 UNION SELECT 1",
      "offset=1,2",
      "nombre=like.%' OR 1=1 --",
    ]
    for (const q of ataques) {
      const r = await admin.get('inv_proveedores', q)
      const inocuo = r.status === 400 || (r.status === 200 && Array.isArray(r.json) && r.json.every((x) => typeof x === 'object'))
      t.ok(inocuo && !/SQL|syntax|mysql/i.test(r.texto), `inyección rechazada o inocua: ?${q.slice(0, 50)} -> ${r.status}`)
    }
    const r1 = await admin.get('inv_proveedores', "id=eq.1' OR '1'='1")
    t.igual(r1.json, [], "id=eq.1' OR '1'='1 se trata como VALOR literal (0 filas, no «todas»)")
    t.igual(nTablas(), antes, 'ninguna tabla fue eliminada ni creada')
    t.ok(Number(env.sql('SELECT COUNT(*) c FROM inv_proveedores')[0].c) >= 6, 'los datos siguen intactos')
    const raro = "x'); DROP TABLE inv_proveedores; --"
    const ri = await adq.post('inv_proveedores', { id: 'inj1', nombre: raro, notas: '"; DELETE FROM inv_proveedores; #' })
    t.ok(ri.status === 201 && ri.json[0].nombre === raro, 'un valor con comillas y SQL se guarda literal')
    t.igual((await admin.get('inv_proveedores', 'id=eq.inj1')).json[0].nombre, raro, 'y se lee idéntico')
    t.igual((await admin.get('inv_proveedores', 'nombre=eq.' + encodeURIComponent(raro))).json.length, 1, 'filtrar por ese valor funciona (parámetro)')
    t.estado(await env.raw('GET', '/api/rest/inv_proveedores;drop?x=1'), 404, 'nombre de tabla con ; -> 404')
    t.estado(await env.raw('GET', '/api/rest/information_schema.tables'), 404, 'information_schema no es accesible')
    t.estado(await env.raw('GET', '/api/rest/inv_proveedores%2F..%2Fprofiles'), 404, 'ruta con ..%2F codificado -> 404')
    t.estado(await env.raw('GET', '/api/rest/inv_proveedores%00'), 404, 'byte nulo en la ruta -> 404')
    t.igual(nTablas(), antes, 'y el esquema sigue idéntico al terminar')
    t.ok(!/Fatal|Warning|Notice|Stack/i.test(env.logServidor), 'el servidor PHP no emitió errores/avisos durante las pruebas: ' + env.logServidor.slice(0, 200))
  } finally {
    await env.detener()
  }
  return t.resumen()
}
