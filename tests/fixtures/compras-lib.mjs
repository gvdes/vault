// Utilidades comunes de las suites t2x (Compras): entorno con semilla, usuarios extra, atajos de API y comprobación de errores.
import path from 'node:path'
import { crearEntorno, RAIZ, clave } from '../lib/harness.mjs'

export const BOOT_T2 = path.join(RAIZ, 'tests', 'fixtures', 't2-bootstrap.php')
export { clave }

/** SQL de un texto (comillas simples escapadas). */
export const sq = (s) => (s === null || s === undefined ? 'NULL' : `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`)

/**
 * Crea el entorno de pruebas de Compras: BD fresca con los 8 usuarios por rol, `usuariosExtra` = [[usuario, rol], ...]
 * y la URL base de los correos. NO inserta participantes (cada suite define los suyos con `participantes()`).
 */
export async function entorno(nombre, { usuariosExtra = [], configExtra = {}, urlBase = 'https://app.ejemplo.mx' } = {}) {
  const env = await crearEntorno(nombre, { bootstrapExtra: BOOT_T2, configExtra })
  for (const [u, rol] of usuariosExtra) {
    const r = env.usuario(['crear', u, `--nombre=Usuario ${u}`, `--rol=${rol}`], clave(u))
    if (r.status !== 0) { await env.detener(); throw new Error(`usuario.php falló (${u}):\n${r.out}`) }
  }
  env.sql(`UPDATE cmp_config SET valor = ${sq(JSON.stringify(urlBase))} WHERE clave = 'url_base'`)
  return env
}

/** Inserta participantes: [{id, nombre, correo, area, ubicacion_id, roles:[...], tope, activo}] */
export function participantes(env, lista) {
  for (const p of lista) {
    env.sql(`INSERT INTO cmp_participantes (id, nombre, correo, area, ubicacion_id, roles, tope_aprobacion, activo) VALUES (${sq(p.id)}, ${sq(p.nombre)}, ${sq(p.correo)}, ${sq(p.area ?? null)}, ${sq(p.ubicacion_id ?? null)}, ${sq(JSON.stringify(p.roles))}, ${p.tope === undefined || p.tope === null ? 'NULL' : Number(p.tope)}, ${p.activo === false ? 0 : 1})`)
  }
}

/** Liga un usuario de la plataforma con un participante del directorio (profiles.participante_id). */
export function ligar(env, usuario, participanteId) {
  env.sql(`UPDATE profiles SET participante_id = ${sq(participanteId)} WHERE username = ${sq(usuario)}`)
}

/** Texto de error (message) de una respuesta HTTP. */
export const msg = (r) => (r && r.json && typeof r.json.message === 'string' ? r.json.message : r ? r.texto : '')

/**
 * Aserción de error: la respuesta debe ser de error (>= 400) y su mensaje contener `needle` (sin distinguir mayúsculas), como `expectErr` de las
 * suites de PGlite. `estados` opcional: HTTP esperado(s).
 */
export async function esperaError(t, promesa, descripcion, needle, estados) {
  const r = await promesa
  const err = r.status >= 400
  const m = msg(r)
  const buen = !needle || m.toLowerCase().includes(String(needle).toLowerCase())
  const buenEstado = !estados || [].concat(estados).includes(r.status)
  const ok = err && buen && buenEstado
  t.ok(ok, ok ? `${descripcion} -> ${m.slice(0, 100)}` : `${descripcion} (esperado error con «${needle}»${estados ? ' HTTP ' + [].concat(estados).join('/') : ''}; real HTTP ${r.status}: ${(r.texto || '').slice(0, 200)})`)
  return r
}

/** POST de una RPC con la hora fijada (cabecera X-DGA-Now; solo en pruebas). */
export function rpcEn(api, nombre, params, iso) {
  return api.raw('POST', `/api/rpc/${nombre}`, { json: params, headers: { 'X-DGA-Now': iso } })
}

/**
 * CLABE de prueba con dígito verificador VÁLIDO: pesos 3,7,1 sobre los 17 primeros dígitos; control = (10 − (Σ((d·p) mod 10) mod 10)) mod 10.
 * Sin base usa 17 dígitos de ejemplo (ficticios; no corresponden a ninguna cuenta real).
 */
export function clabeDe(base17 = '00201007777777777') {
  const pesos = [3, 7, 1]
  const suma = [...base17].reduce((a, d, i) => a + ((Number(d) * pesos[i % 3]) % 10), 0)
  return base17 + String((10 - (suma % 10)) % 10)
}
export const CLABE_OK = clabeDe()

/**
 * Proveedor del catálogo por SQL (apoyo de las suites que NO prueban el catálogo: se salta el guard a propósito; el catálogo se prueba en t29).
 * Por omisión, un proveedor por REMISIÓN (efectivo): no cambia el ruteo de Tesorería que prueban las demás suites. Idempotente por id.
 */
export function proveedorSql(env, { id = 'prv-apoyo', nombre = 'Proveedor de Apoyo (ejemplo)', tipo = 'remision', forma = 'efectivo', rfc = null, clabe = null, razon = null, dir = null, cp = null, activo = 1 } = {}) {
  if (!env.sql(`SELECT id FROM cmp_proveedores WHERE id = ${sq(id)}`).length) {
    env.sql(`INSERT INTO cmp_proveedores (id, nombre_comercial, razon_social, tipo, forma_pago, rfc, clabe, direccion_fiscal, cp, activo, motivo_baja) VALUES (${sq(id)}, ${sq(nombre)}, ${sq(razon)}, ${sq(tipo)}, ${sq(forma)}, ${sq(rfc)}, ${sq(clabe)}, ${sq(dir)}, ${sq(cp)}, ${activo}, ${activo ? 'NULL' : "'baja de prueba'"})`)
  }
  return id
}

/** Liga una requisición a un proveedor del catálogo por SQL (si aún no tiene uno) para que pueda pasar a «en_autorizacion» (compuerta del catálogo). */
export function asegurarProveedor(env, folio, prov = {}) {
  const f = env.sql(`SELECT proveedor_id FROM cmp_requisiciones WHERE folio = ${sq(folio)}`)[0]
  if (!f || f.proveedor_id) return
  const id = proveedorSql(env, prov)
  const nombre = env.sql(`SELECT nombre_comercial n FROM cmp_proveedores WHERE id = ${sq(id)}`)[0].n
  env.sql(`UPDATE cmp_requisiciones SET proveedor_id = ${sq(id)}, proveedor_elegido = ${sq(nombre)} WHERE folio = ${sq(folio)}`)
}

/**
 * Excepción de cotizaciones por SQL (apoyo de las suites que NO prueban la regla de las 3 cotizaciones: se salta el guard a propósito; la regla se
 * prueba en t34). Con monto ≥ umbral_cotizacion_simple y una sola cotización, el servidor exige la excepción documentada: aquí se le da
 * «producto especializado» con una justificación válida. Idempotente.
 */
export function asegurarExcepcion(env, folio) {
  env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = 'especializado', excepcion_instruida_por = NULL, excepcion_cotizaciones = 'Producto especializado (apoyo de la prueba)' WHERE folio = ${sq(folio)} AND excepcion_tipo IS NULL`)
}

/**
 * cmp_cambiar_estado a «en_autorizacion» con los apoyos de las suites que no prueban el catálogo ni la regla de las 3 cotizaciones: da el proveedor
 * del catálogo y, SOLO si el servidor pide la excepción (monto ≥ umbral con menos de 3 cotizaciones de proveedores distintos), la excepción
 * «especializado»; reintenta una vez. Cualquier otro rechazo se devuelve tal cual.
 */
export async function aAutorizacionConApoyos(env, api, folio, comentario = null) {
  asegurarProveedor(env, folio)
  const llama = () => api.rpc('cmp_cambiar_estado', { p_folio: folio, p_a: 'en_autorizacion', p_comentario: comentario })
  const r = await llama()
  if (r.status >= 400 && /cotizaciones de proveedores distintos/.test(msg(r))) {
    asegurarExcepcion(env, folio)
    return llama()
  }
  return r
}

/** Atajos sobre el harness para una suite. */
export function atajos(env) {
  const anon = env.anon
  const A = (u) => env.api(u)
  return {
    anon,
    A,
    /** cmp_crear_requisicion como anónimo. Devuelve { folio, token } o lanza. */
    async crear(payload) {
      const r = await anon.rpc('cmp_crear_requisicion', { payload })
      if (r.status !== 200) throw new Error(`crear falló: ${r.status} ${r.texto}`)
      return r.json
    },
    estado: (folio) => env.sql(`SELECT estado FROM cmp_requisiciones WHERE folio = ${sq(folio)}`)[0]?.estado,
    // Antes de pedir la autorización la requisición debe tener su proveedor del catálogo (compuerta): aquí se le da uno por SQL.
    cambiar: (u, folio, a, com = null) => (a === 'en_autorizacion'
      ? aAutorizacionConApoyos(env, A(u), folio, com)
      : A(u).rpc('cmp_cambiar_estado', { p_folio: folio, p_a: a, p_comentario: com })),
    cuenta: (sql) => Number(env.sql(`SELECT COUNT(*) c FROM (${sql}) x`)[0].c),
    num: (sql) => Number(env.sql(sql)[0].v),
  }
}

/**
 * Contexto válido para probar cmp_aprobaciones desde otras suites (permisos, borrado): lleva una requisición REAL, creada por la RPC pública,
 * hasta «en_autorizacion» con una cotización elegida (monto `monto`), crea (si faltan) un solicitante, un comprador y un aprobador de
 * Finanzas elegible (sin tope) y liga a él el usuario de la plataforma `usuarioFinanzas`. Pide a `solicitar` la ronda de ligas vigente.
 * Devuelve { folio, partidaId, aprobadorId }. Una aprobación válida es entonces:
 *   env.api('finanzas').post('cmp_aprobaciones', { id, folio, nivel: 'finanzas', decision: 'aprobada', aprobador_nombre: 'x', via: 'app' })   // el servidor fija nombre, vía y monto
 */
export async function requisicionEnAutorizacion(env, { monto = 1500, usuarioFinanzas = 'finanzas', conRonda = true } = {}) {
  const x = atajos(env)
  const adq = x.A('adquisiciones')
  const hay = (id) => env.sql(`SELECT id FROM cmp_participantes WHERE id = ${sq(id)}`).length > 0
  const nuevos = [
    { id: 'p-apoyo-sol', nombre: 'Solicitante de Apoyo', correo: 'apoyo-sol@ejemplo.mx', area: 'Mantenimiento', roles: ['solicitante'] },
    { id: 'p-apoyo-com', nombre: 'Comprador de Apoyo', correo: 'apoyo-com@ejemplo.mx', area: 'Compras', roles: ['comprador'] },
    { id: 'p-apoyo-fin', nombre: 'Aprobador de Apoyo', correo: 'apoyo-fin@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
  ].filter((p) => !hay(p.id))
  if (nuevos.length) participantes(env, nuevos)
  ligar(env, usuarioFinanzas, 'p-apoyo-fin')
  const folio = (await x.crear({ solicitanteId: 'p-apoyo-sol', ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })).folio
  const partidaId = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(folio)}`)[0].id
  const paso = async (r, que) => { if (r.status >= 300) throw new Error(`${que} falló: ${r.status} ${r.texto}`); return r }
  await paso(await x.cambiar('adquisiciones', folio, 'en_cotizacion'), 'pasar a cotización')
  const cid = 'c-apoyo-' + folio.slice(-6)
  await paso(await adq.post('cmp_cotizaciones', { id: cid, folio, proveedor: 'Proveedor de Apoyo SA', registrado_por: 'Apoyo' }), 'cotización')
  await paso(await adq.post('cmp_cotizacion_items', { cotizacion_id: cid, partida_id: partidaId, precio_unitario: monto }), 'renglón de cotización')
  await paso(await adq.patch('cmp_cotizaciones', `id=eq.${cid}`, { elegida: true }), 'elegir cotización')
  await paso(await x.cambiar('adquisiciones', folio, 'en_autorizacion'), 'pasar a autorización')
  if (conRonda) {
    await paso(await adq.rpc('cmp_solicitar_autorizacion', { p_folio: folio, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: '<p>{{NOMBRE}} <a href="{{LIGA_APROBAR}}">Revisar</a></p>' }), 'solicitar autorización (ronda de ligas)')
  }
  return { folio, partidaId, aprobadorId: 'p-apoyo-fin' }
}
