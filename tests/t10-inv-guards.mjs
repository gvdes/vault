// B1 / Inventario: GUARDS (triggers de 010 y 015) y restricciones por área, en pruebas DIFERENCIALES contra Postgres de referencia
// (PGlite con supabase/migrations 001..022): misma operación, mismo rol, ambos motores -> misma decisión y mismo mensaje.
import { crearEntorno, ROLES_PG as ROLES } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'
import { crearPg, crearAmbos, mismaDecision } from './lib/inv-pg.mjs'

const TODOS = [...ROLES, 'anon']

export async function correr() {
  const t = new Pruebas('inv-guards')
  const pg = await crearPg()
  if (!pg) { t.omitida('PGlite no disponible (PGLITE_DIR): no se corren las pruebas diferenciales'); return t.resumen() }
  const env = await crearEntorno('inv1_' + process.pid, { bootstrapExtra: null })
  try {
    const A = crearAmbos(env, pg)
    const cmp = (desc, par, o) => mismaDecision(t, desc, par, o)

    // ------------------------------------------------------------------ datos comunes (mismo SQL en ambos motores)
    await A.sembrar(`
      insert into inv_equipos (id, familia_id, modelo, marca, numero_serie, foto_url, ubicacion_id, proveedor, fecha_compra, numero_factura, costo_total, factura_url, garantia_meses, qr_code, compra_ref, estado) values
       ('e-sis', 'fam-laptops', 'Lat 5420', 'Dell', 'SN-001', 'f.jpg', 'of-compras', 'Prov', '2026-01-10', 'F-1', 1000, 'u.pdf', 12, 'qr1', 'CR-1', 'disponible'),
       ('e-sis2', 'fam-pc', 'PC torre', 'HP', 'SN-003', null, 'of-compras', null, null, null, 500, null, null, null, 'CR-3', 'disponible'),
       ('e-mtt', 'fam-herramienta', 'Taladro', 'Bosch', 'SN-002', 'g.jpg', 'of-compras', 'Prov2', '2026-02-01', 'F-2', 800, 'v.pdf', 6, 'qr2', 'CR-2', 'disponible');
      insert into inv_materiales (id, familia_id, nombre, marca, unidad_medida, cantidad_actual, minimo, maximo, costo_unitario, ultimo_costo, garantia_meses, ubicacion_id, notas, descripcion) values
       ('m-a', 'fam-consumible', 'Cloro', 'Clorox', 'litro', 10, 2, 20, 5, 5, 0, 'of-compras', 'n0', 'Desinfectante');
    `)

    // ==================================================================== 1. inv_equipos_guard_operadores
    t.grupo('guard inv_equipos_guard_operadores: operadores no tocan datos de compra')
    const protegidas = {
      familia_id: 'fam-pc', modelo: 'Otro modelo', marca: 'Lenovo', numero_serie: 'SN-NUEVA', foto_url: 'otra.jpg', proveedor: 'Otro prov',
      fecha_compra: '2026-03-03', numero_factura: 'F-9', costo_total: 1001, factura_url: 'otra.pdf', garantia_meses: 24, qr_code: 'qr9', compra_ref: 'CR-9',
    }
    for (const [col, val] of Object.entries(protegidas)) {
      cmp(`capturista cambia ${col} de su equipo (Sistemas)`, await A.upd('capturista', 'inv_equipos', 'e-sis', { [col]: val }))
    }
    cmp('capturista: foto_url -> null (también es un cambio de datos de compra)', await A.upd('capturista', 'inv_equipos', 'e-sis', { foto_url: null }))
    cmp('capturista: costo_total con el MISMO valor no es cambio', await A.upd('capturista', 'inv_equipos', 'e-sis', { costo_total: 1000 }))
    cmp('capturista: modelo con el mismo texto no es cambio', await A.upd('capturista', 'inv_equipos', 'e-sis', { modelo: 'Lat 5420' }))
    cmp('capturista: modelo con otra capitalización SÍ es cambio (Postgres compara exacto)', await A.upd('capturista', 'inv_equipos', 'e-sis', { modelo: 'lat 5420' }))
    for (const [col, val] of Object.entries({ ubicacion_id: 'of-talento', usuario_asignado: 'Ana', puesto: 'Analista', area_departamento: 'Compras', fecha_asignacion: '2026-10-01', estado: 'asignado', notas: 'asignada', responsiva_url: 'r.pdf' })) {
      cmp(`capturista SÍ puede asignar: ${col}`, await A.upd('capturista', 'inv_equipos', 'e-sis', { [col]: val }))
    }
    cmp('capturista: asignación completa en un solo PATCH (como updateEquipo del front)', await A.upd('capturista', 'inv_equipos', 'e-sis', { ubicacion_id: 'of-compras', usuario_asignado: 'Beto', estado: 'asignado', fecha_asignacion: '2026-10-02', updated_at: '2026-10-26T10:00:00.000Z' }))
    cmp('capturista: protegida + permitida juntas -> rechaza todo', await A.upd('capturista', 'inv_equipos', 'e-sis', { notas: 'x', costo_total: 5 }))
    cmp('capturista NO puede tocar equipo de Mantenimiento (política por área)', await A.upd('capturista', 'inv_equipos', 'e-mtt', { notas: 'x' }))
    cmp('capturista tampoco los datos de compra de un equipo de Mantenimiento', await A.upd('capturista', 'inv_equipos', 'e-mtt', { costo_total: 1 }))
    for (const [col, val] of Object.entries({ modelo: 'Otro', numero_serie: 'SN-MTT-2', costo_total: 801, factura_url: 'w.pdf' })) {
      cmp(`mantenimiento cambia ${col} de su equipo`, await A.upd('mantenimiento', 'inv_equipos', 'e-mtt', { [col]: val }))
    }
    cmp('mantenimiento SÍ puede asignar su equipo', await A.upd('mantenimiento', 'inv_equipos', 'e-mtt', { ubicacion_id: 'of-talento', usuario_asignado: 'Carlos', estado: 'asignado', notas: 'ok' }))
    cmp('mantenimiento NO puede tocar equipo de Sistemas', await A.upd('mantenimiento', 'inv_equipos', 'e-sis', { notas: 'x' }))
    cmp('admin SÍ cambia datos de compra (Sistemas)', await A.upd('admin', 'inv_equipos', 'e-sis', { modelo: 'Lat 5430', costo_total: 1100, numero_factura: 'F-1b' }))
    cmp('admin SÍ cambia datos de compra (Mantenimiento) y mueve de familia', await A.upd('admin', 'inv_equipos', 'e-mtt', { costo_total: 850, familia_id: 'fam-equipo-mtto' }))
    cmp('adquisiciones SÍ cambia datos de compra en ambos dominios', await A.upd('adquisiciones', 'inv_equipos', 'e-sis2', { proveedor: 'CDW', costo_total: 520, garantia_meses: 36 }))
    cmp('adquisiciones cambia compra de equipo de Mantenimiento', await A.upd('adquisiciones', 'inv_equipos', 'e-mtt', { proveedor: 'Truper' }))
    for (const rol of ['finanzas', 'tesoreria', 'talento', 'solicitante', 'anon']) {
      cmp(`${rol} NO puede modificar equipos (protegida)`, await A.upd(rol, 'inv_equipos', 'e-sis', { costo_total: 1 }))
      cmp(`${rol} NO puede modificar equipos (permitida)`, await A.upd(rol, 'inv_equipos', 'e-sis', { notas: 'x' }))
    }
    {
      const cols = ['id', 'familia_id', 'modelo', 'marca', 'numero_serie', 'foto_url', 'ubicacion_id', 'area_departamento', 'usuario_asignado', 'puesto', 'fecha_asignacion', 'proveedor', 'fecha_compra', 'numero_factura', 'costo_total', 'factura_url', 'estado', 'qr_code', 'notas', 'marca', 'garantia_meses', 'responsiva_url', 'compra_ref']
      const [p, h] = await A.estado('inv_equipos', ['e-sis', 'e-sis2', 'e-mtt'], [...new Set(cols)])
      t.igual(h, p, 'estado final de los 3 equipos IDÉNTICO en Postgres y en PHP tras toda la secuencia')
    }

    // ------------------------------------------------------------------ alta (INSERT): sin guard de compra, sí política por área
    t.grupo('altas de equipo por rol y área (INSERT)')
    let n = 0
    const nuevo = (fam, extra = {}) => ({ id: `n-${++n}`, familia_id: fam, modelo: 'Nuevo', numero_serie: `ALTA-${n}`, costo_total: 100 + n, estado: 'disponible', ...extra })
    for (const rol of TODOS) {
      cmp(`${rol} da de alta un equipo de Sistemas`, await A.ins(rol, 'inv_equipos', nuevo('fam-laptops')))
      cmp(`${rol} da de alta un equipo de Mantenimiento`, await A.ins(rol, 'inv_equipos', nuevo('fam-herramienta')))
    }
    cmp('alta con todos los datos de compra por capturista (se permite: es un registro nuevo)', await A.ins('capturista', 'inv_equipos', nuevo('fam-celulares', { proveedor: 'P', fecha_compra: '2026-05-05', numero_factura: 'X-1', factura_url: 'f.pdf', garantia_meses: 12, qr_code: 'qq', compra_ref: 'CR-ALTA' })))
    cmp('familia inexistente -> error de FK en ambos', await A.ins('admin', 'inv_equipos', nuevo('fam-no-existe')))
    cmp('estado inválido -> CHECK en ambos', await A.ins('admin', 'inv_equipos', nuevo('fam-laptops', { estado: 'perdido' })))

    // ==================================================================== 2. serie duplicada
    t.grupo('serie única: índice inv_equipos_numero_serie_uq')
    cmp('serie igual a otra (exacta) -> duplicado', await A.ins('capturista', 'inv_equipos', nuevo('fam-laptops', { numero_serie: 'SN-001' })))
    cmp('serie con espacios y otra capitalización -> duplicado', await A.ins('capturista', 'inv_equipos', nuevo('fam-laptops', { numero_serie: '  sn-001 ' })))
    cmp('misma serie en otro dominio (Mantenimiento) -> duplicado (la regla es global)', await A.ins('mantenimiento', 'inv_equipos', nuevo('fam-herramienta', { numero_serie: 'sn-003' })))
    cmp('serie vacía repetida -> permitida (1)', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: '' })))
    cmp('serie vacía repetida -> permitida (2)', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: '' })))
    cmp('serie solo espacios -> permitida', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: '   ' })))
    cmp('serie NULL repetida -> permitida', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: null })))
    cmp('PENDIENTE-1 (1)', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: 'PENDIENTE-1' })))
    cmp('PENDIENTE-1 repetida -> permitida (provisional)', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: 'PENDIENTE-1' })))
    cmp('pendiente-1 en minúsculas también exenta', await A.ins('capturista', 'inv_equipos', nuevo('fam-mouse', { numero_serie: 'pendiente-1' })))
    cmp('admin cambia la serie de un equipo a una repetida -> duplicado', await A.upd('admin', 'inv_equipos', 'e-sis2', { numero_serie: 'SN-002' }))
    cmp('admin cambia la serie a una libre -> permitido', await A.upd('admin', 'inv_equipos', 'e-sis2', { numero_serie: 'SN-003-B' }))
    cmp('admin cambia la capitalización de SU propia serie -> permitido', await A.upd('admin', 'inv_equipos', 'e-sis2', { numero_serie: 'sn-003-b' }))
    cmp('adquisiciones cambia a una serie repetida -> duplicado', await A.upd('adquisiciones', 'inv_equipos', 'e-sis2', { numero_serie: ' SN-001' }))
    cmp('capturista cambia la serie (aunque sea repetida): el guard de operadores va primero', await A.upd('capturista', 'inv_equipos', 'e-sis', { numero_serie: 'SN-002' }))
    cmp('compra_ref repetida -> duplicado (índice único parcial)', await A.ins('admin', 'inv_equipos', nuevo('fam-laptops', { compra_ref: 'CR-1' })))
    {
      const r = await env.api('admin').post('inv_equipos', nuevo('fam-laptops', { numero_serie: 'sn-001' }))
      t.ok(r.status === 409 && r.json.code === '23505' && r.json.message === 'La serie "sn-001" ya está registrada en otro equipo. Cada pieza debe tener un número de serie único.', 'PHP: mensaje claro en español (el mismo que el front) con HTTP 409 / 23505')
      t.igual(env.sql("SELECT COUNT(*) c FROM inv_equipos WHERE LOWER(TRIM(numero_serie)) = 'sn-001'")[0].c, '1', 'no quedó la fila duplicada')
      const r2 = await env.api('admin').post('inv_equipos', [nuevo('fam-laptops', { numero_serie: 'LOTE-1' }), nuevo('fam-laptops', { numero_serie: 'lote-1' })])
      t.ok(r2.status === 409, 'dos series iguales en el MISMO lote -> 409 (lo atrapa el índice de la BD) y nada queda a medias')
      t.igual(env.sql("SELECT COUNT(*) c FROM inv_equipos WHERE LOWER(numero_serie) = 'lote-1'")[0].c, '0', 'rollback del lote completo')
    }
    {
      const [p, h] = await A.estado('inv_equipos', ['e-sis', 'e-sis2', 'e-mtt'], ['id', 'numero_serie', 'compra_ref'])
      t.igual(h, p, 'series y compra_ref de los equipos base idénticas en ambos motores')
    }

    // ==================================================================== 3. inv_materiales_guard_operadores
    t.grupo('guard inv_materiales_guard_operadores: catálogo y costos')
    const catalogo = { familia_id: 'fam-material', nombre: 'Cloro 2', marca: 'Otra', unidad_medida: 'galón', minimo: 3, maximo: 30, garantia_meses: 3 }
    for (const [col, val] of Object.entries(catalogo)) {
      cmp(`mantenimiento cambia ${col} del material`, await A.upd('mantenimiento', 'inv_materiales', 'm-a', { [col]: val }))
    }
    cmp('mantenimiento: maximo -> null (cambio de catálogo)', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { maximo: null }))
    cmp('mantenimiento: costo_unitario con la MISMA existencia -> regla', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { costo_unitario: 6 }))
    cmp('mantenimiento: costo con existencia que BAJA -> regla', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { costo_unitario: 6, cantidad_actual: 9 }))
    cmp('mantenimiento: ultimo_costo con la misma existencia -> regla', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { ultimo_costo: 7 }))
    cmp('mantenimiento: costo con existencia que SUBE (entrada) -> permitido', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { costo_unitario: 6, ultimo_costo: 6, cantidad_actual: 15 }))
    cmp('mantenimiento: solo ultimo_costo con existencia que sube -> permitido', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { ultimo_costo: 7, cantidad_actual: 16.5 }))
    cmp('mantenimiento: existencia sola (salida)', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { cantidad_actual: 14 }))
    cmp('mantenimiento: ubicación, notas y detalle (descripcion) no son catálogo', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { ubicacion_id: 'of-talento', notas: 'n1', descripcion: 'Otro detalle' }))
    cmp('mantenimiento: updated_at (como el front)', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { updated_at: '2026-10-26T12:00:00.000Z', cantidad_actual: 13.25 }))
    cmp('mantenimiento: costo con existencia igual pero decimales distintos -> regla', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { costo_unitario: 6.5, cantidad_actual: 13.25 }))
    cmp('mantenimiento: costo con 0.25 más de existencia -> permitido', await A.upd('mantenimiento', 'inv_materiales', 'm-a', { costo_unitario: 6.5, cantidad_actual: 13.5 }))
    for (const rol of ['capturista', 'finanzas', 'tesoreria', 'talento', 'solicitante', 'anon']) {
      cmp(`${rol} NO modifica materiales`, await A.upd(rol, 'inv_materiales', 'm-a', { notas: 'x' }))
    }
    cmp('admin cambia el catálogo', await A.upd('admin', 'inv_materiales', 'm-a', { nombre: 'Cloro 3', minimo: 4, maximo: 40, unidad_medida: 'pieza', marca: 'Z', garantia_meses: 1 }))
    cmp('adquisiciones cambia catálogo y costos sin tocar la existencia', await A.upd('adquisiciones', 'inv_materiales', 'm-a', { nombre: 'Cloro 4', costo_unitario: 9, ultimo_costo: 9, familia_id: 'fam-material' }))
    cmp('insert de material por mantenimiento', await A.ins('mantenimiento', 'inv_materiales', { id: 'm-b', familia_id: 'fam-material', nombre: 'Guantes', unidad_medida: 'par', cantidad_actual: 4, costo_unitario: 20 }))
    cmp('insert de material por capturista -> denegado', await A.ins('capturista', 'inv_materiales', { id: 'm-c', familia_id: 'fam-material', nombre: 'X' }))
    cmp('insert de material por adquisiciones', await A.ins('adquisiciones', 'inv_materiales', { id: 'm-d', familia_id: 'fam-consumible', nombre: 'Y', costo_unitario: 1 }))
    {
      const cols = ['id', 'familia_id', 'nombre', 'marca', 'unidad_medida', 'cantidad_actual', 'minimo', 'maximo', 'costo_unitario', 'ultimo_costo', 'garantia_meses', 'ubicacion_id', 'notas', 'descripcion']
      const [p, h] = await A.estado('inv_materiales', ['m-a', 'm-b', 'm-d'], cols)
      t.igual(h, p, 'estado final de los materiales idéntico en Postgres y en PHP')
    }

    // ==================================================================== 4. auditorías inmutables (015)
    t.grupo('guards inv_auditorias_inmutable / inv_auditoria_items_inmutable')
    await A.sembrar(`
      insert into inv_auditorias (id, ubicacion_id, tipo, estado, token) values
       ('aud-a', 'of-compras', 'sistemas', 'en_conteo', 'tokenAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'),
       ('aud-b', 'of-compras', 'mantenimiento', 'en_conteo', 'tokenBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'),
       ('aud-c', 'of-compras', 'ambos', 'por_verificar', 'tokenCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
      insert into inv_auditoria_items (id, auditoria_id, tipo, equipo_id) values
       ('it-a1', 'aud-a', 'equipo', 'e-sis'), ('it-a2', 'aud-a', 'equipo', 'e-sis2'), ('it-b1', 'aud-b', 'equipo', 'e-mtt'), ('it-c1', 'aud-c', 'equipo', 'e-sis');
    `)
    cmp('capturista edita notas de una auditoría de Sistemas', await A.upd('capturista', 'inv_auditorias', 'aud-a', { notas: 'n1' }))
    cmp('mantenimiento NO edita auditoría de Sistemas', await A.upd('mantenimiento', 'inv_auditorias', 'aud-a', { notas: 'x' }))
    cmp('capturista NO edita auditoría «ambos»', await A.upd('capturista', 'inv_auditorias', 'aud-c', { notas: 'x' }))
    cmp('mantenimiento NO edita auditoría «ambos»', await A.upd('mantenimiento', 'inv_auditorias', 'aud-c', { notas: 'x' }))
    cmp('admin edita auditoría «ambos»', await A.upd('admin', 'inv_auditorias', 'aud-c', { notas: 'ok' }))
    for (const rol of ['adquisiciones', 'finanzas', 'tesoreria', 'talento', 'solicitante', 'anon']) {
      cmp(`${rol} NO edita auditorías`, await A.upd(rol, 'inv_auditorias', 'aud-a', { notas: 'x' }))
    }
    cmp('capturista crea auditoría de Sistemas (sin token: lo genera el servidor)', await A.ins('capturista', 'inv_auditorias', { id: 'aud-n1', ubicacion_id: 'of-talento', tipo: 'sistemas', modalidad: 'auditor', auditor_nombre: 'Aud', sorpresa: true }))
    cmp('capturista NO crea auditoría de Mantenimiento', await A.ins('capturista', 'inv_auditorias', { id: 'aud-n2', ubicacion_id: 'of-talento', tipo: 'mantenimiento' }))
    cmp('capturista NO crea auditoría «ambos»', await A.ins('capturista', 'inv_auditorias', { id: 'aud-n3', ubicacion_id: 'of-talento', tipo: 'ambos' }))
    cmp('mantenimiento crea auditoría de Mantenimiento con token del cliente (como el front)', await A.ins('mantenimiento', 'inv_auditorias', { id: 'aud-n4', ubicacion_id: 'of-talento', tipo: 'mantenimiento', token: 'c'.repeat(48) }))
    cmp('token duplicado -> unico', await A.ins('admin', 'inv_auditorias', { id: 'aud-n5', ubicacion_id: 'of-talento', tipo: 'sistemas', token: 'c'.repeat(48) }))
    cmp('admin crea auditoría «ambos»', await A.ins('admin', 'inv_auditorias', { id: 'aud-n6', ubicacion_id: 'of-talento', tipo: 'ambos' }))
    cmp('estado inválido -> CHECK', await A.upd('admin', 'inv_auditorias', 'aud-n6', { estado: 'archivada' }))
    cmp('modalidad inválida -> CHECK', await A.ins('admin', 'inv_auditorias', { id: 'aud-n7', ubicacion_id: 'of-talento', tipo: 'sistemas', modalidad: 'otra' }))
    {
      const tok = (await env.api('admin').get('inv_auditorias', 'id=eq.aud-n1&select=token')).json[0].token
      const tokPg = (await pg.q("select token from inv_auditorias where id = 'aud-n1'"))[0].token
      t.ok(/^[0-9a-f]{64}$/.test(tok) && /^[0-9a-f]{64}$/.test(tokPg), 'token generado por el servidor: 64 hex en ambos motores')
      t.ok(!JSON.stringify(env.sql("SELECT despues FROM inv_bitacora WHERE tabla = 'inv_auditorias' AND registro_id = 'aud-n1'")).includes(tok), 'el token no se guarda en la bitácora')
    }
    cmp('capturista agrega un renglón a su auditoría abierta', await A.ins('capturista', 'inv_auditoria_items', { id: 'it-a3', auditoria_id: 'aud-a', tipo: 'material', material_id: 'm-a', cantidad_esperada: 5 }))
    cmp('mantenimiento NO agrega renglón a auditoría de Sistemas', await A.ins('mantenimiento', 'inv_auditoria_items', { id: 'it-x', auditoria_id: 'aud-a', tipo: 'equipo', equipo_id: 'e-sis' }))
    cmp('mantenimiento agrega renglón a auditoría de Mantenimiento', await A.ins('mantenimiento', 'inv_auditoria_items', { id: 'it-b2', auditoria_id: 'aud-b', tipo: 'equipo', equipo_id: 'e-mtt' }))
    cmp('capturista marca un equipo (verificación)', await A.upd('capturista', 'inv_auditoria_items', 'it-a1', { encontrado: true, condicion: 'bien', verificado_por: 'Uriel', fecha_verificado: '2026-10-26T10:00:00.000Z' }))
    cmp('condición inválida -> CHECK', await A.upd('capturista', 'inv_auditoria_items', 'it-a1', { condicion: 'roto' }))
    cmp('capturista cuenta un material', await A.upd('capturista', 'inv_auditoria_items', 'it-a3', { cantidad_contada: 4.5 }))
    cmp('capturista pasa su auditoría a por_verificar', await A.upd('capturista', 'inv_auditorias', 'aud-a', { estado: 'por_verificar', fecha_envio: '2026-10-26T11:00:00.000Z' }))
    cmp('capturista pide reconteo (regresa a en_conteo)', await A.upd('capturista', 'inv_auditorias', 'aud-a', { estado: 'en_conteo' }))
    cmp('capturista cierra su auditoría', await A.upd('capturista', 'inv_auditorias', 'aud-a', { estado: 'completada', fecha_cierre: '2026-10-26T12:00:00.000Z', verificada_por: 'Uriel', notas: 'Cerrada' }))
    cmp('auditoría cerrada: cambiar notas -> regla', await A.upd('capturista', 'inv_auditorias', 'aud-a', { notas: 'otra' }))
    cmp('auditoría cerrada: reabrir -> regla', await A.upd('capturista', 'inv_auditorias', 'aud-a', { estado: 'en_conteo' }))
    cmp('auditoría cerrada: ni admin la reabre', await A.upd('admin', 'inv_auditorias', 'aud-a', { estado: 'en_conteo' }))
    cmp('auditoría cerrada: PATCH sin cambios reales también se rechaza (el trigger dispara igual)', await A.upd('admin', 'inv_auditorias', 'aud-a', { estado: 'completada' }))
    cmp('auditoría cerrada: mantenimiento -> denegado por área (antes que la regla)', await A.upd('mantenimiento', 'inv_auditorias', 'aud-a', { notas: 'x' }))
    cmp('renglón de auditoría cerrada: modificar -> regla («sus artículos son inmutables»)', await A.upd('capturista', 'inv_auditoria_items', 'it-a1', { notas: 'x' }))
    cmp('renglón de auditoría cerrada: admin tampoco', await A.upd('admin', 'inv_auditoria_items', 'it-a2', { encontrado: false }))
    cmp('renglón de auditoría cerrada: pedir reconteo', await A.upd('capturista', 'inv_auditoria_items', 'it-a1', { reconteo: true }))
    cmp('agregar renglón a auditoría cerrada -> regla', await A.ins('capturista', 'inv_auditoria_items', { id: 'it-a4', auditoria_id: 'aud-a', tipo: 'equipo', equipo_id: 'e-sis2' }))
    cmp('agregar renglón a auditoría cerrada (admin) -> regla', await A.ins('admin', 'inv_auditoria_items', { id: 'it-a5', auditoria_id: 'aud-a', tipo: 'equipo', equipo_id: 'e-sis2' }))
    cmp('mover un renglón abierto a una auditoría cerrada -> regla', await A.upd('admin', 'inv_auditoria_items', 'it-c1', { auditoria_id: 'aud-a' }))
    cmp('renglón de otra auditoría abierta se sigue modificando', await A.upd('mantenimiento', 'inv_auditoria_items', 'it-b1', { encontrado: true, condicion: 'danado', notas: 'golpeado' }))
    cmp('renglón con auditoría inexistente -> FK', await A.ins('admin', 'inv_auditoria_items', { id: 'it-z', auditoria_id: 'no-existe', tipo: 'equipo', equipo_id: 'e-sis' }))
    cmp('auditoría de «ambos» por_verificar: admin cierra', await A.upd('admin', 'inv_auditorias', 'aud-c', { estado: 'completada', fecha_cierre: '2026-10-26T13:00:00.000Z' }))
    cmp('«ambos» cerrada: renglón inmutable', await A.upd('admin', 'inv_auditoria_items', 'it-c1', { notas: 'x' }))
    {
      const [p, h] = await A.estado('inv_auditorias', ['aud-a', 'aud-b', 'aud-c', 'aud-n1', 'aud-n4', 'aud-n6'], ['id', 'ubicacion_id', 'tipo', 'estado', 'notas', 'modalidad', 'auditor_nombre', 'sorpresa', 'verificada_por'])
      t.igual(h, p, 'estado final de las auditorías idéntico en ambos motores')
      const [p2, h2] = await A.estado('inv_auditoria_items', ['it-a1', 'it-a2', 'it-a3', 'it-b1', 'it-b2', 'it-c1'], ['id', 'auditoria_id', 'tipo', 'equipo_id', 'material_id', 'encontrado', 'condicion', 'cantidad_esperada', 'cantidad_contada', 'notas', 'verificado_por', 'reconteo'])
      t.igual(h2, p2, 'estado final de los renglones idéntico en ambos motores')
    }
    t.ok(Number(env.sql("SELECT COUNT(*) c FROM inv_bitacora WHERE tabla = 'inv_auditorias' AND registro_id = 'aud-a' AND accion = 'UPDATE'")[0].c) >= 3, 'la bitácora registró los cambios de la auditoría (también el cierre)')
  } finally {
    await env.detener()
  }
  return t.resumen()
}
