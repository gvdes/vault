// PRUEBA DIFERENCIAL: la MISMA secuencia de operaciones contra Postgres (PGlite con las migraciones 001..022 originales) y contra la API PHP,
// comparando punto por punto: resultados de las RPC (forma JSON y valores), mensajes de error en español, estados resultantes y el
// contenido de las tablas (historial, aprobaciones, dinero, cuerpo HTML de cada correo encolado...). Los folios, tokens y fechas se
// normalizan (son aleatorios o dependen del reloj). Si PGlite no está instalado (DGA_PGLITE_DIR) la suite se omite.
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, sq, asegurarProveedor } from './fixtures/compras-lib.mjs'
import { crearPg, pgliteDisponible } from './fixtures/pg-driver.mjs'

const PARTICIPANTES = [
  { id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] },
  { id: 'p-uriel', nombre: 'Uriel Demo', correo: 'uriel@ejemplo.mx', area: 'Infraestructura', ubicacion_id: 'of-soporte-infraestructura', roles: ['solicitante', 'infraestructura'] },
  { id: 'p-baja', nombre: 'Solicitante Baja', correo: 'baja@ejemplo.mx', area: 'Ventas', roles: ['solicitante'], activo: false },
  { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', area: 'Compras', ubicacion_id: 'of-compras', roles: ['comprador'] },
  { id: 'p-f1', nombre: 'Aprobador Sin Tope', correo: 'f1@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
  { id: 'p-f2', nombre: 'Aprobador Tope 10k', correo: 'f2@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'], tope: 10000 },
  { id: 'p-f3', nombre: 'Aprobador Baja', correo: 'f3@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'], activo: false },
  { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', area: 'Tesorería', roles: ['tesoreria'] },
  { id: 'p-dir', nombre: 'Direccion Uno', correo: 'dir@ejemplo.mx', area: 'Dirección', roles: ['direccion'] },
  { id: 'p-dir2', nombre: 'Direccion Baja', correo: 'dirbaja@ejemplo.mx', area: 'Dirección', roles: ['direccion'], activo: false },
  { id: 'p-ceo1', nombre: 'CEO Uno (legado)', correo: 'ceo1@ejemplo.mx', area: 'Dirección', roles: ['ceo'] },
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `p-s${n}`, nombre: `Solicitante ${n}`, correo: `s${n}@ejemplo.mx`, area: 'Mantenimiento & <Más>', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] })),
]
const URL_BASE = 'https://app.ejemplo.mx'

// --------------------------------------------------------------------------------------------------------------------- normalización
function normalizador() {
  const folios = new Map(); const tokens = new Map()
  const f = (m) => { if (!folios.has(m)) folios.set(m, `<F${folios.size + 1}>`); return folios.get(m) }
  const k = (m) => { if (!tokens.has(m)) tokens.set(m, `<T${tokens.size + 1}>`); return tokens.get(m) }
  const ordenar = (v) => {
    if (Array.isArray(v)) return v.map(ordenar)
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((c) => [c, ordenar(v[c])]))
    return v
  }
  return {
    /** Valor cualquiera -> cadena JSON canónica con folios, tokens y fechas normalizados. */
    n(v) {
      const s = JSON.stringify(ordenar(v === undefined ? null : v))
        .replace(/REQ-\d{8}-\d{6}/g, f)
        .replace(/\b[0-9a-f]{64}\b/g, k)
        .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d(:?\d\d)?)?/g, '<ts>')
      return s
    },
    folio: f,
  }
}

/** Convierte una fila (de PG o de MySQL por el cliente de línea de comandos) a tipos comparables según el mapa de tipos. */
function fila(r, tipos) {
  const o = {}
  for (const [c, v] of Object.entries(r)) {
    const t = tipos[c] || 's'
    if (v === null || v === undefined) o[c] = null
    else if (t === 'b') o[c] = v === true || v === '1' || v === 1
    else if (t === 'n') o[c] = Number(v)
    else if (t === 'a') o[c] = typeof v === 'string' ? JSON.parse(v) : v
    else o[c] = String(v)
  }
  return o
}

const TABLAS = {
  cmp_requisiciones: { cols: 'folio, estado, monto_autorizado, requiere_direccion, requiere_ceo, proveedor_elegido, urgencia, area, para_quien, forma_pago, solicitante_nombre, solicitante_correo, notas, ubicaciones, familia_gasto, folio_caja_chica, receptor_efectivo', orden: 'created_at, folio', tipos: { monto_autorizado: 'n', requiere_direccion: 'b', requiere_ceo: 'b', ubicaciones: 'a' } },
  cmp_historial: { cols: 'folio, de_estado, a_estado, usuario, comentario', orden: 'fecha, id', tipos: {} },
  cmp_aprobaciones: { cols: 'folio, nivel, decision, aprobador_nombre, aprobador_correo, via, comentario, monto', orden: 'fecha, id', tipos: { monto: 'n' } },
  cmp_dinero: { cols: 'folio, tipo, monto, notas, registrado_por, folio_caja_chica, familia_gasto, receptor', orden: 'fecha, id', tipos: { monto: 'n' } },
  cmp_partidas: { cols: 'folio, num, categoria_id, producto, cantidad, descripcion, modelo_marca, comentario, imagen_url, distribucion', orden: 'folio, num', tipos: { cantidad: 'n', num: 'n', distribucion: 'a' } },
  cmp_cotizaciones: { cols: 'folio, proveedor, elegida, activo, justificacion, descuento_monto, flete, iva_incluido, garantia_meses, dias_credito', orden: 'created_at, id', tipos: { elegida: 'b', activo: 'b', descuento_monto: 'n', flete: 'n', iva_incluido: 'b', garantia_meses: 'n', dias_credito: 'n' } },
  cmp_tokens: { cols: 'folio, nivel, aprobador_correo, (usado_at is not null) as usado', orden: 'folio, aprobador_correo, created_at', tipos: { usado: 'b' } },
  cmp_notificaciones: { cols: 'requisicion_id, tipo, para_correo, para_nombre, asunto, cuerpo_html, estado', orden: 'created_at, id', tipos: {} },
}

// --------------------------------------------------------------------------------------------------------------------- controladores
function driverPhp(env) {
  const api = (who) => (who === 'anon' ? env.anon : env.api(who))
  const res = (r) => (r.status >= 200 && r.status < 300 ? { ok: true, data: r.json } : { ok: false, error: r.json?.message ?? r.texto })
  return {
    nombre: 'php',
    rpc: async (who, nombre, params = {}) => {
      // DIFERENCIA DE DISEÑO (catálogo de proveedores, m202): Postgres no tiene la compuerta del proveedor. Para que el escenario siga siendo comparable, antes de pedir la
      // autorización se liga por SQL (solo del lado PHP) un proveedor del catálogo cuyo nombre es el que la requisición ya traía (proveedor_elegido). Las reglas nuevas
      // (compuerta, ruteo a Cuentas por pagar, inmutabilidad) NO existen en Postgres y se prueban en t29, no aquí.
      // Solo cuando ya hay una cotización elegida (si no, Postgres y PHP rechazan antes por «cotización ganadora» y no debe tocarse proveedor_elegido).
      let propio = null
      if (nombre === 'cmp_cambiar_estado' && params.p_a === 'en_autorizacion') {
        const c = env.sql(`SELECT r.proveedor_elegido pe, c.proveedor cp FROM cmp_requisiciones r JOIN cmp_cotizaciones c ON c.folio = r.folio AND c.elegida = 1 AND c.activo = 1 WHERE r.folio = ${sq(params.p_folio)} LIMIT 1`)[0]
        if (c) { const n = c.pe ?? c.cp; asegurarProveedor(env, params.p_folio, { id: 'prv-dif-' + n.replace(/[^a-z0-9]/gi, ''), nombre: n }) }
        propio = c ?? null
        // Igual con la regla de las 3 cotizaciones (m205): Postgres no la tiene; se documenta una excepción de apoyo SOLO del lado PHP mientras dura la llamada (así el monto
        // no exige 3 proveedores) y se quita al terminar, para que el resto del escenario (liga, correo) quede como en Postgres. La regla se prueba en t34.
        if (c) env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = 'especializado', excepcion_cotizaciones = 'Producto especializado (apoyo del diferencial)' WHERE folio = ${sq(params.p_folio)} AND excepcion_tipo IS NULL`)
      }
      const r = res(await api(who).rpc(nombre, params))
      if (propio) env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = NULL, excepcion_cotizaciones = NULL WHERE folio = ${sq(params.p_folio)} AND excepcion_cotizaciones = 'Producto especializado (apoyo del diferencial)'`)
      // el proveedor de apoyo solo sirve para pasar la compuerta: se quita para que el texto proveedor_elegido (que el guard sincroniza) quede como en Postgres
      if (propio) env.sql(`UPDATE cmp_requisiciones SET proveedor_id = NULL, proveedor_elegido = ${sq(propio.pe)} WHERE folio = ${sq(params.p_folio)}`)
      // `proveedor` (catálogo) es un campo NUEVO de la liga que Postgres no tiene: se omite aquí y se prueba en t29.
      // Igual con `esRegistro` (por cotización) y `umbralSinCotizacion` (compra menor, m204): campos NUEVOS que Postgres no tiene; se prueban en t33.
      if (nombre === 'cmp_ver_para_aprobar' && r.ok && r.data && typeof r.data === 'object') {
        delete r.data.proveedor
        delete r.data.umbralSinCotizacion
        // m205 (tres cotizaciones): campos NUEVOS de la liga; excepcionCotizaciones pasó de texto a objeto|null (Postgres no la usa: null en ambos). Se prueban en t34.
        delete r.data.cotizacionesCompletas
        delete r.data.cotizacionesRequeridas
        delete r.data.umbralCotizacionSimple
        for (const c of Array.isArray(r.data.cotizaciones) ? r.data.cotizaciones : []) delete c.esRegistro
      }
      return r
    },
    insert: async (who, tabla, filaN) => { const r = await api(who).post(tabla, filaN); return res(r) },
    update: async (who, tabla, donde, parche) => {
      const q = Object.entries(donde).map(([c, v]) => `${c}=eq.${v}`).join('&')
      const r = await api(who).patch(tabla, q, parche)
      return r.status === 200 ? { ok: true } : { ok: false, error: r.json?.message ?? r.texto }
    },
    async sembrar() {
      participantes(env, PARTICIPANTES)
      ligar(env, 'finanzas', 'p-f2'); ligar(env, 'finA', 'p-f1')
    },
    tokens: async (folio) => env.sql(`SELECT token, aprobador_correo AS correo, nivel FROM cmp_tokens WHERE folio = ${sq(folio)} AND usado_at IS NULL ORDER BY aprobador_correo`),
    setPart: async (id, p) => { env.sql(`UPDATE cmp_participantes SET ${Object.entries(p).map(([c, v]) => `${c} = ${v === null ? 'NULL' : typeof v === 'boolean' ? (v ? 1 : 0) : Number(v)}`).join(', ')} WHERE id = ${sq(id)}`) },
    tokenViejo: async (token, folio, nivel, correo, nombre) => { env.sql(`INSERT INTO cmp_tokens (token, folio, tipo, nivel, aprobador_correo, aprobador_nombre, expira_at) VALUES (${sq(token)}, ${sq(folio)}, 'aprobacion', ${sq(nivel)}, ${sq(correo)}, ${sq(nombre)}, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`) },
    async tabla(nombre) {
      const d = TABLAS[nombre]
      return env.sql(`SELECT ${d.cols} FROM ${nombre} ORDER BY ${d.orden}`).map((r) => fila(r, d.tipos))
    },
    async cerrar() {},
  }
}

function driverPg(pg) {
  return {
    nombre: 'postgres',
    rpc: (who, nombre, params) => pg.rpc(who, nombre, params),
    insert: (who, tabla, filaN) => pg.insert(who, tabla, filaN),
    update: (who, tabla, donde, parche) => pg.update(who, tabla, donde, parche),
    async sembrar() {
      for (const p of PARTICIPANTES) {
        await pg.sx(`insert into public.cmp_participantes (id, nombre, correo, area, ubicacion_id, roles, tope_aprobacion, activo) values (${sq(p.id)}, ${sq(p.nombre)}, ${sq(p.correo)}, ${sq(p.area ?? null)}, ${sq(p.ubicacion_id ?? null)}, '{${p.roles.join(',')}}'::text[], ${p.tope === undefined ? 'null' : p.tope}, ${p.activo === false ? 'false' : 'true'})`)
      }
      await pg.sx(`update public.cmp_config set valor = '"${URL_BASE}"' where clave = 'url_base'`)
      await pg.sx(`update public.profiles set participante_id = 'p-f2' where username = 'finanzas'; update public.profiles set participante_id = 'p-f1' where username = 'finA'`)
    },
    tokens: async (folio) => (await pg.q(`select token, aprobador_correo as correo, nivel from public.cmp_tokens where folio = $1 and usado_at is null order by aprobador_correo`, [folio])),
    setPart: async (id, p) => { await pg.sx(`update public.cmp_participantes set ${Object.entries(p).map(([c, v]) => `${c} = ${v === null ? 'null' : typeof v === 'boolean' ? v : Number(v)}`).join(', ')} where id = ${sq(id)}`) },
    tokenViejo: async (token, folio, nivel, correo, nombre) => { await pg.sx(`insert into public.cmp_tokens (token, folio, tipo, nivel, aprobador_correo, aprobador_nombre, expira_at) values (${sq(token)}, ${sq(folio)}, 'aprobacion', ${sq(nivel)}, ${sq(correo)}, ${sq(nombre)}, now() + interval '1 day')`) },
    async tabla(nombre) {
      const d = TABLAS[nombre]
      return (await pg.q(`select ${d.cols} from public.${nombre} order by ${d.orden}`)).map((r) => fila(r, d.tipos))
    },
    cerrar: () => pg.cerrar(),
  }
}

// --------------------------------------------------------------------------------------------------------------------- escenario
const pl = (extra = {}) => ({ solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia', 'suc-brasil-1'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 4, distribucion: { 'suc-bolivia': 2, 'suc-brasil-1': 2 } }, { categoriaId: 'cat-papeleria', producto: 'Plumones', cantidad: 2 }], ...extra })

/** Corre el escenario completo contra un controlador y devuelve la lista de observaciones [{etiqueta, valor}]. */
async function escenario(D) {
  const N = normalizador()
  const obs = []
  const rec = (etiqueta, valor, modo = 'full') => { obs.push({ etiqueta, valor: modo === 'ok' ? { ok: !!valor.ok } : N.n(valor) }) }
  const rpc = async (etiqueta, who, nombre, params, modo = 'full') => { const r = await D.rpc(who, nombre, params); rec(etiqueta, r, modo); return r }
  const ins = async (etiqueta, who, tabla, filaN, modo = 'ok') => { const r = await D.insert(who, tabla, filaN); rec(etiqueta, { ok: r.ok, error: r.error }, modo); return r }
  const upd = async (etiqueta, who, tabla, donde, parche, modo = 'ok') => { const r = await D.update(who, tabla, donde, parche); rec(etiqueta, { ok: r.ok, error: r.sinFilas ? undefined : r.error }, modo); return r }
  const snap = async (etiqueta) => {
    for (const tb of Object.keys(TABLAS)) {
      let filas = await D.tabla(tb)
      // los correos de una misma transacción comparten created_at: se ordenan por contenido
      if (tb === 'cmp_notificaciones') filas = [...filas].sort((a, b) => (a.requisicion_id + a.tipo + a.para_correo + a.asunto).localeCompare(b.requisicion_id + b.tipo + b.para_correo + b.asunto))
      rec(`${etiqueta} · ${tb}`, filas)
    }
  }

  // ---- públicos
  const dir = await D.rpc('anon', 'cmp_directorio_publico', {})
  rec('directorio público', { ok: dir.ok, data: [...dir.data].sort((a, b) => a.id.localeCompare(b.id)) })
  const fo = await D.rpc('anon', 'cmp_formulario_publico', {})
  rec('formulario público (categorías, catálogo y sucursales por id)', { cat: fo.data.categorias.sort((a, b) => a.id.localeCompare(b.id)), cata: fo.data.catalogo.sort((a, b) => a.id.localeCompare(b.id)), ub: fo.data.ubicaciones.sort((a, b) => a.id.localeCompare(b.id)) })

  // ---- alta: validaciones y mensajes
  const trece = Array.from({ length: 13 }, (_, i) => `suc-x${i}`)
  const invalidos = [
    ['payload arreglo', []], ['payload texto', 'hola'], ['solicitante de otro rol', pl({ solicitanteId: 'p-mau' })], ['solicitante de baja', pl({ solicitanteId: 'p-baja' })],
    ['solicitante inexistente', pl({ solicitanteId: 'zzz' })], ['urgencia mala', pl({ urgencia: 'ya' })], ['sin sucursales', pl({ ubicaciones: [] })], ['13 sucursales', pl({ ubicaciones: trece })],
    ['sucursal inexistente', pl({ ubicaciones: ['no-existe'] })], ['11 proveedores', pl({ proveedoresSugeridos: Array.from({ length: 11 }, (_, i) => ({ n: i })) })],
    ['sin partidas', pl({ partidas: [] })], ['partidas no arreglo', pl({ partidas: { a: 1 } })],
    ['51 partidas', pl({ partidas: Array.from({ length: 51 }, () => ({ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 1 })) })],
    ['producto vacío', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: '  ', cantidad: 1 }] })],
    ['cantidad cero', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 0 }] })],
    ['cantidad negativa', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: -2 }] })],
    ['cantidad enorme', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 100001 }] })],
    ['cantidad texto', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 'abc' }] })],
    ['categoría inexistente', pl({ partidas: [{ categoriaId: 'nada', producto: 'X', cantidad: 1 }] })],
    ['reparto a sucursal no elegida', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 2, distribucion: { 'suc-otra': 2 } }] })],
    ['reparto que no suma', pl({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 4, distribucion: { 'suc-bolivia': 1 } }] })],
    ['TI sin para quién', pl({ solicitanteId: 'p-uriel', partidas: [{ categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 1 }] })],
  ]
  for (const [d, p] of invalidos) await rpc(`alta inválida: ${d}`, 'anon', 'cmp_crear_requisicion', { payload: p })
  const al1 = await rpc('alta válida 1', 'anon', 'cmp_crear_requisicion', { payload: pl() })
  const al2 = await rpc('alta válida 2 (TI, urgente, con para quién)', 'anon', 'cmp_crear_requisicion', { payload: pl({ solicitanteId: 'p-uriel', urgencia: 'urgente', paraQuien: '  Nuevo ingreso <Ventas> ', notas: 'Con "comillas" & más', fechaRequerida: '2027-01-15', partidas: [{ categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 1, imagenUrl: 'javascript:x' }, { categoriaId: 'cat-papeleria', producto: 'Hojas', cantidad: 2.5, imagenUrl: 'https://ejemplo.mx/a.png', descripcion: 'x'.repeat(600) }] }) })
  const al3 = await rpc('alta válida 3 (sucursales repetidas)', 'anon', 'cmp_crear_requisicion', { payload: pl({ solicitanteId: 'p-s1', ubicaciones: ['suc-brasil-1', 'suc-bolivia', 'suc-bolivia'], partidas: [{ categoriaId: 'cat-limpieza', producto: ' Con espacios ', cantidad: 1.25 }] }) })
  const F1 = al1.data.folio; const T1 = al1.data.token; const F2 = al2.data.folio; const F3 = al3.data.folio
  await snap('tras las altas')

  // ---- consulta pública
  await rpc('consultar OK', 'anon', 'cmp_consultar_requisicion', { p_folio: F1, p_token: T1 })
  await rpc('consultar con token ajeno', 'anon', 'cmp_consultar_requisicion', { p_folio: F1, p_token: al2.data.token })
  await rpc('consultar folio inexistente', 'anon', 'cmp_consultar_requisicion', { p_folio: 'REQ-00000000-000000', p_token: T1 })
  await rpc('consultar con sesión (finanzas)', 'finanzas', 'cmp_consultar_requisicion', { p_folio: F2, p_token: al2.data.token })

  // ---- estados: roles y requisitos
  const intentos = [
    ['adquisiciones', F1, 'autorizada', null], ['tesoreria', F1, 'en_cotizacion', null], ['solicitante', F1, 'en_cotizacion', null], ['talento', F1, 'cancelada', 'x'], ['adquisiciones', F1, 'cancelada', null],
    ['adquisiciones', F1, 'cancelada', '   '], ['adquisiciones', F1, 'inventado', null], ['adquisiciones', 'REQ-00000000-000000', 'en_cotizacion', null], ['finanzas', F1, 'en_cotizacion', null],
    ['adquisiciones', F1, 'en_cotizacion', 'Va a cotización'], ['adquisiciones', F1, 'en_autorizacion', null], ['adquisiciones', F1, 'fondeada', null], ['capturista', F1, 'entregada', null],
  ]
  for (const [u, f, a, c] of intentos) await rpc(`cambiar ${u} → ${a}${c ? ` («${c}»)` : ''}`, u, 'cmp_cambiar_estado', { p_folio: f, p_a: a, p_comentario: c })
  await rpc('solicitar autorización fuera de autorización', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: F1, p_nivel: 'finanzas', p_asunto: 'a', p_html: 'b' })

  // ---- cotizaciones (REST) y monto
  const part = async (_f) => null
  void part
  await ins('cotización A', 'adquisiciones', 'cmp_cotizaciones', { id: 'dA', folio: F1, proveedor: 'Proveedor A', tiempo_entrega_dias: 2, descuento_monto: 100, flete: 50, garantia_meses: 12, garantia_responsable: 'proveedor', dias_credito: 30, anticipo_pct: 0, distribuidor_autorizado: true })
  await ins('cotización B (sin IVA)', 'adquisiciones', 'cmp_cotizaciones', { id: 'dB', folio: F1, proveedor: 'Proveedor <B> & Co', iva_incluido: false })
  // los ids de partida dependen del folio de cada implementación: se resuelven por la API
  const ids = async (folio) => [`${folio}-P1`, `${folio}-P2`]
  const [p1, p2] = await ids(F1)
  await ins('precios A', 'adquisiciones', 'cmp_cotizacion_items', { cotizacion_id: 'dA', partida_id: p1, precio_unitario: 1500 })
  await ins('precios A2', 'adquisiciones', 'cmp_cotizacion_items', { cotizacion_id: 'dA', partida_id: p2, precio_unitario: 100 })
  await ins('precios B', 'adquisiciones', 'cmp_cotizacion_items', { cotizacion_id: 'dB', partida_id: p1, precio_unitario: 4000 })
  await ins('precio con rol sin permiso (finanzas)', 'finanzas', 'cmp_cotizacion_items', { cotizacion_id: 'dB', partida_id: p2, precio_unitario: 1 })
  await upd('monto autorizado indebido', 'adquisiciones', 'cmp_requisiciones', { folio: F1 }, { monto_autorizado: 5 }, 'full')
  await upd('elegir cotización A', 'adquisiciones', 'cmp_cotizaciones', { id: 'dA' }, { elegida: true })
  await upd('proveedor elegido en la requisición', 'adquisiciones', 'cmp_requisiciones', { folio: F1 }, { proveedor_elegido: 'Proveedor A' })
  await upd('finanzas no edita notas', 'finanzas', 'cmp_requisiciones', { folio: F1 }, { notas: 'x' }, 'full')
  await rpc('a autorización (monto 6,200 − 100 + 50)', 'adquisiciones', 'cmp_cambiar_estado', { p_folio: F1, p_a: 'en_autorizacion', p_comentario: null })
  await upd('cotización congelada', 'adquisiciones', 'cmp_cotizaciones', { id: 'dA' }, { proveedor: 'X' }, 'full')
  await upd('precio congelado', 'adquisiciones', 'cmp_cotizacion_items', { cotizacion_id: 'dA', partida_id: p1 }, { precio_unitario: 1 }, 'full')
  await ins('cotización tardía', 'adquisiciones', 'cmp_cotizaciones', { id: 'dT', folio: F1, proveedor: 'Tarde' }, 'full')
  await ins('partida tardía', 'adquisiciones', 'cmp_partidas', { id: 'zz', folio: F1, num: 9, categoria_id: 'cat-limpieza', producto: 'X', cantidad: 1 }, 'full')

  // ---- autorización
  const sol = await rpc('solicitar autorización', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: F1, p_nivel: 'finanzas', p_asunto: 'Autorización de prueba', p_html: '<p>Hola {{NOMBRE}}</p><a href="{{LIGA_APROBAR}}">A</a><a href="{{LIGA_RECHAZAR}}">R</a><a href="{{LIGA_AJUSTE}}">J</a>' })
  await rpc('solicitar nivel direccion', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: F1, p_nivel: 'direccion', p_asunto: 'a', p_html: 'b' })
  await rpc('solicitar nivel ceo', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: F1, p_nivel: 'ceo', p_asunto: 'a', p_html: 'b' })
  await rpc('solicitar con talento', 'talento', 'cmp_solicitar_autorizacion', { p_folio: F1, p_nivel: 'finanzas', p_asunto: 'a', p_html: 'b' })
  await rpc('solicitar con html por omisión (null)', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: F1, p_nivel: 'finanzas', p_asunto: null, p_html: null })
  const tk = await D.tokens(F1)
  rec('ligas emitidas (correos y nivel)', tk.map((t) => ({ correo: t.correo, nivel: t.nivel })).sort((a, b) => a.correo.localeCompare(b.correo)))
  const t0 = tk.filter((t) => t.correo === 'f1@ejemplo.mx')[0].token
  const t1 = tk.filter((t) => t.correo === 'f2@ejemplo.mx')[0].token
  await rpc('ver_para_aprobar', 'anon', 'cmp_ver_para_aprobar', { p_token: t0 })
  await rpc('ver_para_aprobar de token inexistente', 'anon', 'cmp_ver_para_aprobar', { p_token: 'nada' })
  await rpc('aprobar con token inexistente', 'anon', 'cmp_aprobar_por_token', { p_token: 'nada', p_decision: 'aprobada', p_comentario: null })
  await rpc('decisión inválida', 'anon', 'cmp_aprobar_por_token', { p_token: t0, p_decision: 'quizás', p_comentario: null })
  await rpc('rechazo sin motivo', 'anon', 'cmp_aprobar_por_token', { p_token: t0, p_decision: 'rechazada', p_comentario: '   ' })
  await rpc('ajuste sin motivo', 'anon', 'cmp_aprobar_por_token', { p_token: t0, p_decision: 'ajuste', p_comentario: null })
  await D.tokenViejo('tok-dir-viejo', F1, 'direccion', 'dir@ejemplo.mx', 'Direccion Uno')
  await rpc('liga vieja de Dirección (ver)', 'anon', 'cmp_ver_para_aprobar', { p_token: 'tok-dir-viejo' })
  await rpc('liga vieja de Dirección (aprobar)', 'anon', 'cmp_aprobar_por_token', { p_token: 'tok-dir-viejo', p_decision: 'aprobada', p_comentario: null })
  await rpc('ver con la liga de f2', 'anon', 'cmp_ver_para_aprobar', { p_token: t1 })
  await snap('antes de aprobar')
  await rpc('aprobar F1 con la liga de f1', 'anon', 'cmp_aprobar_por_token', { p_token: t0, p_decision: 'aprobada', p_comentario: '  Va  ' })
  await rpc('liga ya usada', 'anon', 'cmp_aprobar_por_token', { p_token: t0, p_decision: 'aprobada', p_comentario: null })
  await rpc('liga consumida del otro aprobador', 'anon', 'cmp_aprobar_por_token', { p_token: t1, p_decision: 'aprobada', p_comentario: null })
  await rpc('ver tras usarla', 'anon', 'cmp_ver_para_aprobar', { p_token: t0 })
  await snap('tras autorizar F1')

  // ---- dinero, compra y entrega
  await rpc('fondeada sin dinero', 'tesoreria', 'cmp_cambiar_estado', { p_folio: F1, p_a: 'fondeada', p_comentario: null })
  await ins('adquisiciones no entrega dinero', 'adquisiciones', 'cmp_dinero', { id: 'dx1', folio: F1, tipo: 'entrega_efectivo', monto: 1 })
  await ins('tesorería entrega', 'tesoreria', 'cmp_dinero', { id: 'dx2', folio: F1, tipo: 'entrega_efectivo', monto: 6150, folio_caja_chica: 'CC-1', familia_gasto: 'Limpieza', receptor: 'Mau', registrado_por: 'Omar' })
  await upd('datos de caja chica', 'tesoreria', 'cmp_requisiciones', { folio: F1 }, { folio_caja_chica: 'CC-1', familia_gasto: 'Limpieza', receptor_efectivo: 'Mau' })
  await upd('tesorería no toca el proveedor', 'tesoreria', 'cmp_requisiciones', { folio: F1 }, { proveedor_elegido: 'X' }, 'full')
  await rpc('fondeada', 'tesoreria', 'cmp_cambiar_estado', { p_folio: F1, p_a: 'fondeada', p_comentario: null })
  await rpc('comprada sin compras', 'adquisiciones', 'cmp_cambiar_estado', { p_folio: F1, p_a: 'comprada', p_comentario: null })
  await ins('compra registrada', 'adquisiciones', 'cmp_compras', { id: 'cx1', folio: F1, partida_id: p1, cantidad_comprada: 4, costo_unitario_real: 1500, proveedor: 'Proveedor A' })
  await rpc('comprada', 'adquisiciones', 'cmp_cambiar_estado', { p_folio: F1, p_a: 'comprada', p_comentario: null })
  await rpc('confirmar recibido con token malo', 'anon', 'cmp_confirmar_recibido', { p_folio: F1, p_token: 'x' })
  await rpc('confirmar recibido de otra requisición sin comprar', 'anon', 'cmp_confirmar_recibido', { p_folio: F2, p_token: al2.data.token })
  await rpc('confirmar recibido', 'anon', 'cmp_confirmar_recibido', { p_folio: F1, p_token: T1 })
  await rpc('confirmar recibido otra vez', 'anon', 'cmp_confirmar_recibido', { p_folio: F1, p_token: T1 })
  await snap('tras entregar F1')

  // ---- compra grande (aviso a Dirección), ajuste, rondas y rechazo
  const grande = async (monto) => {
    const r = (await D.rpc('anon', 'cmp_crear_requisicion', { payload: pl({ solicitanteId: 'p-s2', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] }) })).data.folio
    await D.rpc('adquisiciones', 'cmp_cambiar_estado', { p_folio: r, p_a: 'en_cotizacion', p_comentario: null })
    await D.insert('adquisiciones', 'cmp_cotizaciones', { id: `g-${r}`, folio: r, proveedor: 'Prov Grande', registrado_por: 'Mau' })
    await D.insert('adquisiciones', 'cmp_cotizacion_items', { cotizacion_id: `g-${r}`, partida_id: `${r}-P1`, precio_unitario: monto })
    await D.update('adquisiciones', 'cmp_cotizaciones', { id: `g-${r}` }, { elegida: true })
    return r
  }
  const G = await grande(61000.5)
  await rpc('a autorización (61,000.50)', 'adquisiciones', 'cmp_cambiar_estado', { p_folio: G, p_a: 'en_autorizacion', p_comentario: null })
  await rpc('solicitar (con aviso a Dirección)', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: G, p_nivel: 'finanzas', p_asunto: 'Grande', p_html: '{{LIGA_APROBAR}}' })
  await rpc('solicitar otra vez (el aviso no se repite)', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: G, p_nivel: 'finanzas', p_asunto: 'Grande', p_html: '{{LIGA_APROBAR}}' })
  const tg = await D.tokens(G)
  rec('ligas de la compra grande', tg.map((t) => t.correo))
  await rpc('ajuste por liga', 'anon', 'cmp_aprobar_por_token', { p_token: tg[0].token, p_decision: 'ajuste', p_comentario: 'Cotizar con otro proveedor' })
  await rpc('de nuevo a autorización', 'adquisiciones', 'cmp_cambiar_estado', { p_folio: G, p_a: 'en_autorizacion', p_comentario: null })
  await rpc('solicitar nueva ronda (nuevo aviso)', 'adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: G, p_nivel: 'finanzas', p_asunto: 'Grande 2', p_html: null })
  const tg2 = await D.tokens(G)
  await rpc('rechazo por liga', 'anon', 'cmp_aprobar_por_token', { p_token: tg2[0].token, p_decision: 'rechazada', p_comentario: 'Sin presupuesto' })
  await rpc('rechazada es terminal', 'admin', 'cmp_cambiar_estado', { p_folio: G, p_a: 'en_cotizacion', p_comentario: null })
  await snap('tras la compra grande')

  // ---- topes y aprobación dentro de la app
  const M = async (monto, solicitar = true) => {
    const r = await grande(monto)
    await D.rpc('adquisiciones', 'cmp_cambiar_estado', { p_folio: r, p_a: 'en_autorizacion', p_comentario: null })
    if (solicitar) await D.rpc('adquisiciones', 'cmp_solicitar_autorizacion', { p_folio: r, p_nivel: 'finanzas', p_asunto: 'M', p_html: '{{LIGA_APROBAR}}' })
    return r
  }
  const ap = (id, folio, decision = 'aprobada', comentario = null) => ({ id, folio, nivel: 'finanzas', decision, aprobador_nombre: 'Falso', aprobador_correo: 'dir@ejemplo.mx', via: 'correo', comentario, monto: 1 })
  const A1 = await M(61000)
  await ins('admin intenta aprobar en la app', 'admin', 'cmp_aprobaciones', ap('x1', A1), 'ok')
  await ins('adquisiciones intenta aprobar en la app', 'adquisiciones', 'cmp_aprobaciones', ap('x2', A1), 'ok')
  await ins('finX (sin liga) intenta aprobar', 'finX', 'cmp_aprobaciones', ap('x3', A1), 'full')
  await ins('finanzas con tope 10,000 intenta 61,000', 'finanzas', 'cmp_aprobaciones', ap('x4', A1), 'full')
  await ins('finanzas con tope intenta rechazar', 'finanzas', 'cmp_aprobaciones', ap('x5', A1, 'rechazada', 'No'), 'full')
  await ins('finA rechazo sin comentario', 'finA', 'cmp_aprobaciones', ap('x6', A1, 'rechazada'), 'full')
  await rpc('rechazar directo sin tope suficiente', 'finanzas', 'cmp_cambiar_estado', { p_folio: A1, p_a: 'rechazada', p_comentario: 'No' })
  await rpc('rechazar directo con admin', 'admin', 'cmp_cambiar_estado', { p_folio: A1, p_a: 'rechazada', p_comentario: 'No' })
  await rpc('autorizar sin aprobación', 'admin', 'cmp_cambiar_estado', { p_folio: A1, p_a: 'autorizada', p_comentario: null })
  await ins('finA aprueba 61,000 en la app', 'finA', 'cmp_aprobaciones', ap('x7', A1), 'full')
  await upd('finA fija el monto autorizado', 'finA', 'cmp_requisiciones', { folio: A1 }, { monto_autorizado: 61000 })
  await rpc('finA autoriza', 'finA', 'cmp_cambiar_estado', { p_folio: A1, p_a: 'autorizada', p_comentario: 'Autorizada' })
  const A2 = await M(8000)
  await ins('finanzas (tope 10,000) aprueba 8,000', 'finanzas', 'cmp_aprobaciones', ap('x8', A2), 'full')
  await D.setPart('p-f2', { tope_aprobacion: 5000 })
  await rpc('el tope bajó antes de autorizar', 'finanzas', 'cmp_cambiar_estado', { p_folio: A2, p_a: 'autorizada', p_comentario: null })
  await D.setPart('p-f2', { tope_aprobacion: 10000 })
  await upd('monto autorizado 8,000', 'finanzas', 'cmp_requisiciones', { folio: A2 }, { monto_autorizado: 8000 })
  await rpc('autoriza con tope restablecido', 'finanzas', 'cmp_cambiar_estado', { p_folio: A2, p_a: 'autorizada', p_comentario: null })
  // borde exacto del tope y sin elegible
  const B1 = await M(10000)
  rec('ligas a 10,000.00 (borde inclusivo)', (await D.tokens(B1)).map((t) => t.correo))
  const B2 = await M(10000.01)
  rec('ligas a 10,000.01', (await D.tokens(B2)).map((t) => t.correo))
  await D.setPart('p-f1', { activo: false })
  const B3 = await grande(61000)
  await rpc('a autorización sin aprobador elegible', 'adquisiciones', 'cmp_cambiar_estado', { p_folio: B3, p_a: 'en_autorizacion', p_comentario: null })
  await D.setPart('p-f1', { activo: true })
  await snap('al final')
  return obs
}

/** Describe la primera diferencia entre dos valores (cadenas JSON canónicas). */
function primeraDiferencia(a, b) {
  let x; let y
  try { x = JSON.parse(a); y = JSON.parse(b) } catch { x = a; y = b }
  if (Array.isArray(x) && Array.isArray(y)) {
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (JSON.stringify(x[i]) !== JSON.stringify(y[i])) {
        const f = (v) => JSON.stringify(v)
        const sa = f(x[i]) ?? 'undefined'; const sb = f(y[i]) ?? 'undefined'
        let k = 0; while (k < sa.length && sa[k] === sb[k]) k++
        return `      fila ${i} (longitudes ${x.length}/${y.length}); primera diferencia en el carácter ${k}:\n      POSTGRES: …${sa.slice(Math.max(0, k - 80), k + 200)}\n      PHP:      …${sb.slice(Math.max(0, k - 80), k + 200)}`
      }
    }
  }
  return `      POSTGRES: ${String(a).slice(0, 800)}\n      PHP:      ${String(b).slice(0, 800)}`
}

export async function correr() {
  const t = new Pruebas('t27-compras-diferencial')
  if (!pgliteDisponible()) {
    t.omitida('PGlite (referencia en Postgres) no está disponible: defina DGA_PGLITE_DIR')
    return t.resumen()
  }
  const env = await entorno('t27', { usuariosExtra: [['finA', 'finanzas'], ['finX', 'finanzas']] })
  const pgRaw = await crearPg()
  let obsPg; let obsPhp
  try {
    const dPg = driverPg(pgRaw); const dPhp = driverPhp(env)
    t.grupo('Postgres (PGlite): escenario de referencia')
    await dPg.sembrar()
    obsPg = await escenario(dPg)
    t.grupo('PHP + MySQL: el mismo escenario')
    await dPhp.sembrar()
    obsPhp = await escenario(dPhp)
  } finally {
    await pgRaw.cerrar()
    await env.detener()
  }
  t.grupo('Comparación punto por punto')
  t.ok(obsPg.length === obsPhp.length && obsPg.length > 150, `mismo número de observaciones (${obsPg.length} en Postgres, ${obsPhp.length} en PHP)`)
  const n = Math.min(obsPg.length, obsPhp.length)
  let diffs = 0
  for (let i = 0; i < n; i++) {
    const a = obsPg[i]; const b = obsPhp[i]
    const igual = a.etiqueta === b.etiqueta && JSON.stringify(a.valor) === JSON.stringify(b.valor)
    if (!igual) { diffs++ }
    t.ok(igual, igual ? a.etiqueta : `${a.etiqueta}\n${primeraDiferencia(a.valor, b.valor)}`)
  }
  console.log(`  diferencias: ${diffs} de ${n}`)
  return t.resumen()
}
