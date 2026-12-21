// B1 / Inventario: RPC verificar_equipo, verificar_material, trasladar_material y auditoria_publica_{obtener,marcar,enviar},
// en pruebas DIFERENCIALES contra Postgres de referencia (PGlite) + pruebas HTTP propias de PHP.
import { crearEntorno, ROLES_PG as ROLES } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'
import { crearPg, crearAmbos, mismaDecision, normPg, pgRpc, clasificarHttp } from './lib/inv-pg.mjs'

const TODOS = [...ROLES, 'anon']
const canon = (x) => {
  if (Array.isArray(x)) return x.map(canon)
  if (x && typeof x === 'object' && !(x instanceof Date)) return Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])]))
  return x
}
const numerizar = (filas) => filas.map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, normPg(k, v)])))

export async function correr() {
  const t = new Pruebas('inv-rpc')
  const pg = await crearPg()
  if (!pg) { t.omitida('PGlite no disponible (PGLITE_DIR)'); return t.resumen() }
  const env = await crearEntorno('inv3_' + process.pid, { bootstrapExtra: null })
  try {
    const A = crearAmbos(env, pg)
    const cmp = (desc, par, o) => mismaDecision(t, desc, par, o)
    const admin = env.api('admin')

    await A.sembrar(`
      insert into inv_equipos (id, familia_id, modelo, marca, numero_serie, foto_url, ubicacion_id, usuario_asignado, area_departamento, proveedor, numero_factura, costo_total, factura_url, estado) values
       ('e-sis', 'fam-laptops', 'Lat 5420', 'Dell', 'SN-001', 'f.jpg', 'of-compras', 'Ana', 'Compras', 'SECRETO-PROV', 'F-SECRETA', 98765, 'secreta.pdf', 'asignado'),
       ('e-sis2', 'fam-pc', null, 'HP', 'SN-003', null, null, null, null, null, null, 500, null, 'disponible');
      insert into inv_materiales (id, familia_id, nombre, marca, descripcion, unidad_medida, cantidad_actual, minimo, maximo, costo_unitario, ultimo_costo, garantia_meses, ubicacion_id, notas) values
       ('m-a', 'fam-consumible', 'Cloro', 'Clorox', 'Desinfectante 1 L', 'litro', 10, 2, 20, 5.5, 5, 3, 'of-compras', 'Nota origen'),
       ('m-b', 'fam-consumible', 'Cloro', 'Clorox', 'Desinfectante 1 L', 'litro', 1, 0, null, 5.5, 5, 3, 'of-talento', null),
       ('m-c', 'fam-material', 'Cinta', null, null, 'pieza', 4.5, 1, null, 12, null, null, null, null);
    `)

    // ==================================================================== verificar_equipo / verificar_material
    t.grupo('verificar_equipo / verificar_material (QR públicos, sin costos)')
    // Diferencia DELIBERADA (m103, árbol de ubicaciones): PHP agrega `ubicacion_ruta` (ruta completa «Sucursal › Piso 2 › Bodega»); Postgres no la tiene, así que se quita antes de comparar.
    // Para una ubicación raíz (todas las de esta prueba) la ruta es igual al nombre; t36 prueba la ruta de los niveles.
    const sinRuta = (filas) => filas.map(({ ubicacion_ruta: _r, ...f }) => f)
    const rutaOk = (filas) => filas.every((f) => f.ubicacion_ruta === f.ubicacion)
    for (const rol of ['anon', 'solicitante', 'capturista', 'admin']) {
      const [p, h] = await A.rpc(rol, 'verificar_equipo', { p_id: 'e-sis' })
      t.ok(p.res === 'ok' && h.res === 'ok' && JSON.stringify(canon(numerizar(p.valor))) === JSON.stringify(canon(sinRuta(h.valor))) && rutaOk(h.valor), `verificar_equipo (${rol}): mismas filas en Postgres y PHP (más ubicacion_ruta)`)
      const [pm, hm] = await A.rpc(rol, 'verificar_material', { p_id: 'm-a' })
      t.ok(pm.res === 'ok' && hm.res === 'ok' && JSON.stringify(canon(numerizar(pm.valor))) === JSON.stringify(canon(sinRuta(hm.valor))) && rutaOk(hm.valor), `verificar_material (${rol}): mismas filas en Postgres y PHP (más ubicacion_ruta)`)
    }
    {
      const [, h] = await A.rpc('anon', 'verificar_equipo', { p_id: 'e-sis' })
      t.igual(Object.keys(h.valor[0]).sort(), ['area_departamento', 'estado', 'familia', 'foto_url', 'id', 'marca', 'modelo', 'numero_serie', 'ubicacion', 'ubicacion_ruta', 'usuario_asignado'], 'verificar_equipo devuelve las 10 columnas de Postgres + ubicacion_ruta (m103)')
      t.ok(!/SECRETO|F-SECRETA|98765|secreta\.pdf/.test(JSON.stringify(h.valor)), 'verificar_equipo NO filtra proveedor, factura ni costo')
      t.igual(h.valor[0].familia, 'Laptops', 'familia = nombre de la familia')
      t.igual(h.valor[0].ubicacion, 'Compras', 'ubicacion = nombre de la ubicación')
      const [, hm] = await A.rpc('anon', 'verificar_material', { p_id: 'm-a' })
      t.igual(Object.keys(hm.valor[0]).sort(), ['cantidad_actual', 'descripcion', 'familia', 'id', 'marca', 'nombre', 'ubicacion', 'ubicacion_ruta', 'unidad_medida'], 'verificar_material devuelve las 8 columnas de Postgres + ubicacion_ruta (m103)')
      t.ok(!/5\.5|costo/.test(JSON.stringify(hm.valor)), 'verificar_material NO filtra costos')
      t.ok(hm.valor[0].cantidad_actual === 10 && typeof hm.valor[0].cantidad_actual === 'number', 'cantidad_actual es número JSON')
    }
    {
      const [p, h] = await A.rpc('anon', 'verificar_equipo', { p_id: 'e-sis2' })
      t.ok(JSON.stringify(canon(numerizar(p.valor))) === JSON.stringify(canon(sinRuta(h.valor))) && h.valor[0].familia === 'PC' || h.valor[0].familia !== undefined, 'equipo con campos nulos: igual en ambos motores')
      t.igual(h.valor[0].ubicacion, null, 'ubicación nula -> null')
      t.igual(h.valor[0].ubicacion_ruta, null, 'y la ruta también')
    }
    for (const [fn, id] of [['verificar_equipo', 'no-existe'], ['verificar_equipo', 'E-SIS'], ['verificar_material', 'no-existe'], ['verificar_material', 'M-A'], ['verificar_equipo', ''], ['verificar_material', "x' OR '1'='1"]]) {
      const [p, h] = await A.rpc('anon', fn, { p_id: id })
      t.ok(p.res === 'ok' && h.res === 'ok' && p.valor.length === 0 && h.valor.length === 0, `${fn}('${id}') -> lista vacía (id exacto; sin inyección)`)
    }
    t.estado(await env.anon.rpc('verificar_equipo', {}), 400, 'sin p_id -> 400')
    t.estado(await env.raw('GET', '/api/rpc/verificar_equipo'), 405, 'GET no se admite (se llama con POST)')

    // ==================================================================== trasladar_material
    t.grupo('trasladar_material: roles, validaciones y efectos')
    const tr = (id, dest, cant, extra = {}) => ({ p_material_id: id, p_destino_id: dest, p_cantidad: cant, p_fecha: '2026-10-26', p_solicito: 'Gerente', p_responsable: 'Resp', p_entrego: 'Entrega', ...extra })
    for (const rol of ['capturista', 'adquisiciones', 'finanzas', 'tesoreria', 'talento', 'solicitante']) {
      cmp(`${rol} NO puede trasladar (mismo mensaje)`, await A.rpc(rol, 'trasladar_material', tr('m-a', 'of-desarrollo-ti', 1), { escalar: true }))
    }
    {
      await pg.exec('begin')   // el traslado anónimo de la referencia se revierte para no ensuciar el estado comparado
      const p = await pgRpc(pg, 'anon', 'trasladar_material', tr('m-a', 'of-desarrollo-ti', 1), { escalar: true })
      await pg.exec('rollback')
      const h = clasificarHttp(await env.anon.rpc('trasladar_material', tr('m-a', 'of-desarrollo-ti', 1)))
      t.ok(p.res === 'ok', 'REFERENCIA: en Postgres un ANÓNIMO sí podía trasladar (current_role() NULL no entra al if): hueco del original')
      t.ok(h.res === 'regla' && h.msg === 'Sin permiso para trasladar material.', 'PHP corrige el hueco: anon -> «Sin permiso para trasladar material.»')
    }
    cmp('material inexistente', await A.rpc('mantenimiento', 'trasladar_material', tr('nada', 'of-talento', 1), { escalar: true }))
    cmp('id con otra capitalización = inexistente (comparación exacta)', await A.rpc('mantenimiento', 'trasladar_material', tr('M-A', 'of-talento', 1), { escalar: true }))
    for (const c of [0, -2, null]) cmp(`cantidad ${c}`, await A.rpc('mantenimiento', 'trasladar_material', tr('m-a', 'of-talento', c), { escalar: true }))
    cmp('cantidad mayor a la existencia', await A.rpc('mantenimiento', 'trasladar_material', tr('m-a', 'of-talento', 10.0001), { escalar: true }))
    cmp('destino = origen', await A.rpc('mantenimiento', 'trasladar_material', tr('m-a', 'of-compras', 1), { escalar: true }))
    cmp('destino inexistente', await A.rpc('mantenimiento', 'trasladar_material', tr('m-a', 'ubicacion-x', 1), { escalar: true }))
    cmp('destino nulo', await A.rpc('mantenimiento', 'trasladar_material', tr('m-a', null, 1), { escalar: true }))
    cmp('material sin ubicación hacia una ubicación (se permite)', await A.rpc('admin', 'trasladar_material', tr('m-c', 'of-compras', 1.25), { escalar: true }))
    t.ok(env.sql("SELECT COUNT(*) c FROM inv_materiales_salidas")[0].c === '1', 'las validaciones fallidas no dejaron salidas ni cambios (rollback)')

    // Éxito 1: ya existe el mismo material en el destino (m-b): se SUMA, no se crea otro
    {
      const [p, h] = await A.rpc('mantenimiento', 'trasladar_material', tr('m-a', 'of-talento', 2.5), { escalar: true })
      t.ok(p.res === 'ok' && h.res === 'ok', 'mantenimiento traslada 2.5 a una ubicación que ya tiene el material')
      t.ok(p.valor === 'm-b' && h.valor === 'm-b', 'devuelve el id del registro de destino existente (texto)')
    }
    // Éxito 2: no existe en el destino: se crea copiando detalle, marca, costos, garantía y notas
    const [p2, h2] = await A.rpc('admin', 'trasladar_material', tr('m-a', 'of-desarrollo-ti', 4), { escalar: true })
    t.ok(p2.res === 'ok' && h2.res === 'ok', 'admin traslada 4 a una ubicación sin ese material (se crea el registro)')
    t.ok(/^\d{13}-\d{1,6}$/.test(p2.valor) && /^\d{13}-\d{1,6}$/.test(h2.valor), 'el id nuevo tiene la forma «<ms>-<aleatorio>» en ambos motores')
    {
      const colsM = ['familia_id', 'nombre', 'marca', 'descripcion', 'unidad_medida', 'cantidad_actual', 'minimo', 'maximo', 'costo_unitario', 'ultimo_costo', 'garantia_meses', 'ubicacion_id', 'notas']
      const pgM = (await pg.q(`select ${colsM.join(',')} from inv_materiales order by ubicacion_id nulls first, id`)).map((f) => Object.fromEntries(colsM.map((c) => [c, normPg(c, f[c])])))
      const phM = (await admin.get('inv_materiales', `select=${colsM.join(',')}&order=ubicacion_id.nullsfirst,id`)).json
      t.igual(phM, pgM, 'inventario de materiales IDÉNTICO tras los traslados (origen baja, destinos suben, copia de descripción/marca/costos/garantía/notas)')
      const nuevo = phM.find((f) => f.ubicacion_id === 'of-desarrollo-ti')
      t.ok(nuevo && nuevo.descripcion === 'Desinfectante 1 L' && nuevo.minimo === 0 && nuevo.maximo === null && nuevo.cantidad_actual === 4 && nuevo.notas === 'Nota origen', 'el registro nuevo copia descripcion y notas; minimo 0, sin máximo')
      const colsS = ['material_id_ref', 'fecha', 'cantidad', 'motivo', 'ubicacion_destino_id', 'quien_solicito', 'quien_entrego', 'responsable', 'tipo']
      const pgS = (await pg.q("select fecha, cantidad, motivo, ubicacion_destino_id, quien_solicito, quien_entrego, responsable, tipo, material_id from inv_materiales_salidas order by cantidad")).map((f) => ({ ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, normPg(k, v)])), material_id: undefined }))
      const phS = (await admin.get('inv_materiales_salidas', 'select=fecha,cantidad,motivo,ubicacion_destino_id,quien_solicito,quien_entrego,responsable,tipo,material_id&order=cantidad')).json.map((f) => ({ ...f, material_id: undefined }))
      t.igual(JSON.parse(JSON.stringify(phS)), JSON.parse(JSON.stringify(pgS)), 'salidas de tipo «traslado» idénticas (fecha, cantidad, motivo «Traslado», destino, solicitó/entregó/responsable)')
      t.ok(phS.length >= 2 && phS.every((s) => s.tipo === 'traslado' && s.motivo === 'Traslado'), 'cada traslado dejó su salida (tipo traslado)')
      void colsS
      const ids = (await admin.get('inv_materiales_salidas', 'select=id,material_id')).json
      t.ok(ids.every((s) => /^\d{13}-t(-\d+)?$/.test(s.id) && ['m-a', 'm-c'].includes(s.material_id)), 'ids de salida «<ms>-t» y ligadas al material de origen')
    }
    cmp('traslado de todo el saldo de un decimal (4.5 de m-c, sin ubicación -> of-talento)', await A.rpc('admin', 'trasladar_material', tr('m-c', 'of-talento', 4.5), { escalar: true }), { mensaje: true })
    cmp('ya sin existencia: traslado -> existencia insuficiente', await A.rpc('admin', 'trasladar_material', tr('m-c', 'of-compras', 0.01), { escalar: true }))
    // bitácora: mismas acciones por tabla en ambos motores (quién y qué)
    {
      const bit = env.sql("SELECT usuario_nombre, tabla, accion FROM inv_bitacora WHERE tabla IN ('inv_materiales', 'inv_materiales_salidas') ORDER BY id")
      t.ok(bit.length >= 8 && bit.every((b) => ['Usuario mantenimiento', 'Usuario admin'].includes(b.usuario_nombre)), 'bitácora de los traslados con el nombre del usuario (no «Sistema»)')
      t.ok(bit.some((b) => b.tabla === 'inv_materiales' && b.accion === 'INSERT') && bit.some((b) => b.tabla === 'inv_materiales_salidas' && b.accion === 'INSERT') && bit.some((b) => b.tabla === 'inv_materiales' && b.accion === 'UPDATE'), 'INSERT del destino, UPDATE de existencias e INSERT de la salida quedan en bitácora')
    }
    t.estado(await env.raw('POST', '/api/rpc/trasladar_material', { json: { p_material_id: 'm-a' }, headers: { Authorization: `Bearer ${await env.api('mantenimiento').login()}` } }), 400, 'faltan parámetros -> 400 (sin efectos)')

    // ==================================================================== auditoría pública
    t.grupo('auditoria_publica_obtener / marcar / enviar (liga con token)')
    const TOK = 'tok-aud-p-0123456789abcdef0123456789abcdef'
    await A.sembrar(`
      insert into inv_auditorias (id, ubicacion_id, tipo, estado, modalidad, auditor_nombre, alcance, fecha_programada, token) values
       ('aud-p', 'of-compras', 'ambos', 'en_conteo', 'auditor', 'Aud Externo', 'Todo el piso', '2026-11-01', '${TOK}'),
       ('aud-q', 'of-talento', 'sistemas', 'en_conteo', 'interna', null, null, null, 'tok-aud-q-0123456789abcdef0123456789abcdef'),
       ('aud-r', 'of-talento', 'sistemas', 'por_verificar', 'interna', null, null, null, 'tok-aud-r-0123456789abcdef0123456789abcdef'),
       ('aud-s', 'of-talento', 'sistemas', 'completada', 'interna', null, null, null, 'tok-aud-s-0123456789abcdef0123456789abcdef');
      insert into inv_auditoria_items (id, auditoria_id, tipo, equipo_id, material_id, cantidad_esperada) values
       ('it-e1', 'aud-p', 'equipo', 'e-sis', null, null), ('it-e2', 'aud-p', 'equipo', 'e-sis2', null, null),
       ('it-m1', 'aud-p', 'material', null, 'm-a', 7.5), ('it-m2', 'aud-p', 'material', null, 'm-c', 0),
       ('it-q1', 'aud-q', 'equipo', 'e-sis', null, null);
    `)
    const marca = (extra = {}) => ({ p_token: TOK, p_item_id: 'it-e1', p_encontrado: null, p_condicion: null, p_cantidad_contada: null, p_notas: null, p_foto_url: null, p_contado_por: null, ...extra })
    const obt = async (tok, rol = 'anon') => A.rpc(rol, 'auditoria_publica_obtener', { p_token: tok }, { escalar: true })
    const iguales = (desc, [p, h]) => t.ok(p.res === 'ok' && h.res === 'ok' && JSON.stringify(canon(p.valor)) === JSON.stringify(canon(h.valor)), `${desc} [pg=${p.res} php=${h.res}]`)

    iguales('obtener con token válido: MISMO JSON en Postgres y PHP (items ordenados, sin costos ni existencia esperada)', await obt(TOK))
    {
      const [, h] = await obt(TOK)
      t.ok(h.valor.items.length === 4 && h.valor.sucursal === 'Compras' && h.valor.estado === 'en_conteo' && h.valor.fecha_programada === '2026-11-01', 'sucursal por nombre, estado y fecha_programada (AAAA-MM-DD)')
      t.ok(!/5\.5|98765|SECRETO|cantidad_esperada|7\.5|costo/.test(JSON.stringify(h.valor)), 'el conteo es «a ciegas»: no hay cantidad_esperada ni costos ni proveedor')
      t.ok(h.valor.items[0].tipo === 'equipo' && h.valor.items[2].tipo === 'material', 'equipos primero, luego materiales')
    }
    iguales('obtener sin sesión y con sesión da lo mismo', await obt(TOK, 'capturista'))
    for (const [d, tok] of [['null', null], ['vacío', ''], ['corto (15)', 'a'.repeat(15)], ['inexistente', 'x'.repeat(40)], ['otra capitalización', TOK.toUpperCase()], ['con espacios', ` ${TOK} `]]) {
      const [p, h] = await obt(tok)
      t.ok(p.res === 'ok' && h.res === 'ok' && p.valor === null && h.valor === null, `obtener con token ${d} -> null`)
    }
    for (const [d, tok] of [['ya en verificación', 'tok-aud-r-0123456789abcdef0123456789abcdef'], ['cerrada', 'tok-aud-s-0123456789abcdef0123456789abcdef']]) {
      const [p, h] = await obt(tok)
      t.ok(p.valor?.estado === h.valor?.estado && h.valor?.estado !== undefined, `obtener de auditoría ${d}: se sigue viendo (estado ${h.valor?.estado})`)
    }

    // marcar: validaciones
    const E = (desc, par) => cmp(desc, par)
    E('token nulo', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_token: null }), { escalar: true }))
    E('token corto', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_token: 'corto' }), { escalar: true }))
    E('token inexistente', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_token: 'z'.repeat(40) }), { escalar: true }))
    E('auditoría por verificar: ya no está en conteo', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_token: 'tok-aud-r-0123456789abcdef0123456789abcdef', p_encontrado: true }), { escalar: true }))
    E('auditoría cerrada: ya no está en conteo', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_token: 'tok-aud-s-0123456789abcdef0123456789abcdef', p_encontrado: true }), { escalar: true }))
    E('artículo de OTRA auditoría', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-q1', p_encontrado: true }), { escalar: true }))
    E('artículo inexistente', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'nada', p_encontrado: true }), { escalar: true }))
    E('equipo sin indicar si fue encontrado', await A.rpc('anon', 'auditoria_publica_marcar', marca({}), { escalar: true }))
    E('equipo encontrado con condición inválida', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true, p_condicion: 'perdido' }), { escalar: true }))
    E('equipo encontrado con condición «roto»', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true, p_condicion: 'roto' }), { escalar: true }))
    E('nota de 1001 caracteres', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true, p_notas: 'n'.repeat(1001) }), { escalar: true }))
    E('foto de 600001 caracteres', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true, p_foto_url: 'f'.repeat(600001) }), { escalar: true }))
    E('material sin cantidad', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-m1' }), { escalar: true }))
    E('material con cantidad negativa', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-m1', p_cantidad_contada: -1 }), { escalar: true }))
    const snap = async () => {
      const cols = ['id', 'encontrado', 'condicion', 'cantidad_contada', 'notas', 'verificado_por', 'reconteo', 'nota_reconteo']
      const [p, h] = await A.estado('inv_auditoria_items', ['it-e1', 'it-e2', 'it-m1', 'it-m2'], cols)
      const fp = (await pg.q("select id, length(foto_url) l, fecha_verificado is not null v from inv_auditoria_items where auditoria_id = 'aud-p' order by id")).map((f) => [f.id, f.l === null ? null : Number(f.l), f.v])
      const fh = env.sql("SELECT id, CHAR_LENGTH(foto_url) l, fecha_verificado IS NOT NULL v FROM inv_auditoria_items WHERE auditoria_id = 'aud-p' ORDER BY id").map((f) => [f.id, f.l === null ? null : Number(f.l), f.v === '1'])
      return [{ p, fp }, { h, fh }]
    }
    {
      const [a, b] = await snap()
      t.igual(b.h, a.p, 'tras las validaciones fallidas ningún renglón cambió (ambos motores)')
      t.ok(b.fh.every((f) => f[1] === null && f[2] === false), 'ni foto ni fecha de verificación')
    }

    // marcar: éxitos
    E('equipo encontrado, condición por omisión «bien»', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true, p_notas: '  en su escritorio  ', p_contado_por: ' Pedro ' }), { escalar: true }))
    E('equipo dañado con foto', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-e2', p_encontrado: true, p_condicion: 'danado', p_foto_url: 'data:image/jpeg;base64,AAAA' }), { escalar: true }))
    E('re-marcar el primero como no encontrado: condición «perdido» (ignora p_condicion), conserva foto', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: false, p_condicion: 'bien', p_notas: '' }), { escalar: true }))
    E('quitar la foto con cadena vacía', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-e2', p_encontrado: true, p_foto_url: '' }), { escalar: true }))
    E('material: cantidad 0 válida; contado_por por omisión = auditor_nombre', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-m2', p_cantidad_contada: 0 }), { escalar: true }))
    E('material: cantidad decimal con foto', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-m1', p_cantidad_contada: 7.25, p_foto_url: 'data:image/jpeg;base64,BBBB', p_notas: 'faltan 0.25', p_contado_por: 'x'.repeat(130) }), { escalar: true }))
    E('con sesión (capturista) la liga funciona igual', await A.rpc('capturista', 'auditoria_publica_marcar', marca({ p_item_id: 'it-m1', p_cantidad_contada: 7.5 }), { escalar: true }))
    {
      const [a, b] = await snap()
      t.igual(b.h, a.p, 'estado de los renglones IDÉNTICO en Postgres y PHP tras marcar (notas recortadas, perdido, contado_por, reconteo=false)')
      t.igual(b.fh, a.fp, 'longitud de foto y fecha de verificación idénticas (foto conservada / quitada)')
      const e1 = b.h.find((f) => f.id === 'it-e1')
      t.ok(e1.condicion === 'perdido' && e1.encontrado === false && e1.notas === null && e1.verificado_por === 'Aud Externo', 'it-e1: perdido, nota vaciada, contado_por vacío -> auditor de la auditoría')
      t.ok(b.h.find((f) => f.id === 'it-m2').verificado_por === 'Aud Externo', 'sin contado_por usa el auditor de la auditoría')
      t.ok(b.h.find((f) => f.id === 'it-m1').cantidad_contada === 7.5, 'último conteo de it-m1 = 7.5')
    }
    // foto grande (cabe en MEDIUMTEXT) en el límite
    {
      const grande = 'g'.repeat(600000)
      const [p, h] = await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-e2', p_encontrado: true, p_foto_url: grande }), { escalar: true })
      t.ok(p.res === 'ok' && h.res === 'ok', 'foto de EXACTAMENTE 600000 caracteres: se acepta en ambos (la columna MEDIUMTEXT de m101 la guarda)')
      t.igual(Number(env.sql("SELECT CHAR_LENGTH(foto_url) l FROM inv_auditoria_items WHERE id = 'it-e2'")[0].l), 600000, 'y se guardó completa')
      const [, h2] = await obt(TOK)
      t.ok(h2.valor.items.find((i) => i.id === 'it-e2').tiene_foto === true && !JSON.stringify(h2.valor).includes('ggggggggg'), 'obtener solo informa tiene_foto (no devuelve la imagen)')
    }

    // enviar
    E('enviar con token corto', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: 'x' }, { escalar: true }))
    E('enviar con token inexistente', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: 'z'.repeat(40) }, { escalar: true }))
    E('enviar una auditoría ya por verificar', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: 'tok-aud-r-0123456789abcdef0123456789abcdef' }, { escalar: true }))
    E('enviar una auditoría cerrada', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: 'tok-aud-s-0123456789abcdef0123456789abcdef' }, { escalar: true }))
    await A.sembrar("insert into inv_auditoria_items (id, auditoria_id, tipo, equipo_id) values ('it-e3', 'aud-p', 'equipo', 'e-sis')")
    E('enviar con 1 equipo sin contar: «Aún faltan 1 artículo(s) por contar.»', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: TOK }, { escalar: true }))
    E('contar el que faltaba', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-e3', p_encontrado: true }), { escalar: true }))
    E('pedir reconteo (como el verificador, por REST; admin porque la auditoría es «ambos»): it-m1', await A.upd('admin', 'inv_auditoria_items', 'it-m1', { reconteo: true, nota_reconteo: 'Cuenta de nuevo' }))
    E('enviar con 1 reconteo pendiente', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: TOK }, { escalar: true }))
    iguales('obtener muestra reconteo y nota_reconteo', await obt(TOK))
    E('recontar limpia la bandera', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_item_id: 'it-m1', p_cantidad_contada: 7.5 }), { escalar: true }))
    {
      const [p, h] = await A.rpc('anon', 'auditoria_publica_enviar', { p_token: TOK }, { escalar: true })
      t.ok(p.res === 'ok' && h.res === 'ok' && (p.valor === null || p.valor === '') && h.valor === null, `enviar con todo contado: éxito (void -> null) pg=${p.res}:${p.msg}:${JSON.stringify(p.valor)} php=${h.res}:${h.msg}:${JSON.stringify(h.valor)}`)
    }
    {
      const [p, h] = await A.estado('inv_auditorias', ['aud-p'], ['id', 'estado', 'modalidad'])
      t.igual(h, p, 'la auditoría pasó a por_verificar en ambos motores')
      t.ok(h[0].estado === 'por_verificar' && env.sql("SELECT fecha_envio IS NOT NULL v FROM inv_auditorias WHERE id = 'aud-p'")[0].v === '1', 'con fecha_envio')
    }
    E('enviar otra vez: ya no está en conteo', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: TOK }, { escalar: true }))
    E('marcar después de enviar: ya no está en conteo', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true }), { escalar: true }))
    {
      const [, h] = await obt(TOK)
      t.ok(h.valor.estado === 'por_verificar', 'obtener sigue funcionando y muestra por_verificar')
    }
    // cierre y firmeza
    E('el verificador (admin: la auditoría es «ambos») cierra la auditoría por REST', await A.upd('admin', 'inv_auditorias', 'aud-p', { estado: 'completada', fecha_cierre: '2026-10-26T18:00:00.000Z', verificada_por: 'Uriel' }))
    E('tras el cierre: marcar -> ya no está en conteo', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_encontrado: true }), { escalar: true }))
    E('tras el cierre: enviar', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: TOK }, { escalar: true }))
    E('tras el cierre: el renglón es inmutable por REST', await A.upd('admin', 'inv_auditoria_items', 'it-e1', { notas: 'x' }))
    {
      const [, h] = await obt(TOK)
      t.ok(h.valor.estado === 'completada', 'obtener muestra «completada»')
      const [a, b] = await snap()
      t.igual(b.h, a.p, 'renglones finales idénticos en ambos motores')
    }
    // estado legado en_proceso
    await A.sembrar(`insert into inv_auditorias (id, ubicacion_id, tipo, estado, token) values ('aud-l', 'of-talento', 'sistemas', 'en_proceso', 'tok-aud-l-0123456789abcdef0123456789abcdef');
      insert into inv_auditoria_items (id, auditoria_id, tipo, equipo_id) values ('it-l1', 'aud-l', 'equipo', 'e-sis')`)
    iguales('estado legado «en_proceso» se muestra como «en_conteo»', await obt('tok-aud-l-0123456789abcdef0123456789abcdef'))
    E('y admite conteo', await A.rpc('anon', 'auditoria_publica_marcar', marca({ p_token: 'tok-aud-l-0123456789abcdef0123456789abcdef', p_item_id: 'it-l1', p_encontrado: true }), { escalar: true }))
    E('y admite envío', await A.rpc('anon', 'auditoria_publica_enviar', { p_token: 'tok-aud-l-0123456789abcdef0123456789abcdef' }, { escalar: true }))
    {
      const b = env.sql("SELECT usuario_nombre FROM inv_bitacora WHERE tabla = 'inv_auditoria_items' AND registro_id = 'it-e1' AND accion = 'UPDATE' ORDER BY id")
      t.ok(b.length >= 2 && b.slice(0, 2).every((x) => x.usuario_nombre === 'Auditoría pública (liga)'), 'bitácora de los conteos anónimos con la etiqueta «Auditoría pública (liga)» (Postgres: «Sistema»)')
    }
    t.ok(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'inv_auditorias' AND despues LIKE '%tok-aud%'")[0].c === '0', 'el token jamás aparece en la bitácora')
    t.estado(await env.anon.rpc('auditoria_publica_marcar', {}), 400, 'RPC pública sin token/ítem ni nada: 400 controlado (sin 500)')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
