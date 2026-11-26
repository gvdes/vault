// Anti abuso: límite de tasa por IP en las RPC públicas (y lecturas anónimas de REST/archivos), 429 con Retry-After,
// conteo ANTES de la transacción (los rechazos cuentan), tope global, IPv6 por /64, sin efecto sobre usuarios con sesión.
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

const FIJA = '2031-03-05T12:30:10.000Z'

export async function correr() {
  const t = new Pruebas('limite-tasa')
  const env = await crearEntorno('tasa', {
    configExtra: {
      // app.confiar_proxy: la IP sale de X-Forwarded-For (así la prueba simula varias IP desde 127.0.0.1)
      app: { confiar_proxy: true },
      limites: { tasa: { activo: true, por_defecto: [5, 60], por_rpc: { cmp_crear_requisicion: [3, 600] }, global: { cmp_crear_requisicion: [5, 3600] }, rest_anon: [8, 60] } },
    },
  })
  try {
    // TODAS las llamadas llevan la hora fijada (mitad de ventana de 1 min, 10 min y 1 h) para que la prueba no dependa de cuándo cae el cambio de ventana
    const desde = (ip, extra = {}) => ({ 'X-Forwarded-For': ip, 'X-DGA-Now': FIJA, ...extra })
    const rpc = (api, nombre, ip, params = {}, extra = {}) => api.raw('POST', `/api/rpc/${nombre}`, { json: params, headers: desde(ip, extra) })
    const ahoraMas = (s) => new Date(Date.parse(FIJA) + s * 1000).toISOString()

    t.grupo('RPC pública anónima: tope por IP (5 por minuto en la prueba)')
    for (let i = 1; i <= 5; i++) t.estado(await rpc(env.anon, 'cmp_formulario_publico', '203.0.113.10'), 200, `llamada ${i} de 5`)
    const r6 = await rpc(env.anon, 'cmp_formulario_publico', '203.0.113.10')
    t.estado(r6, 429, 'la 6.ª se rechaza con 429')
    t.ok(r6.json?.code === 'too_many_requests' && /Demasiadas solicitudes/.test(r6.json?.message || ''), 'mensaje en español y código too_many_requests')
    const ra = Number(r6.cab('retry-after'))
    t.ok(ra >= 1 && ra <= 60, `Retry-After entre 1 y 60 s (${ra})`)
    t.ok(['message', 'code', 'details', 'hint'].every((k) => k in r6.json), 'formato de error {message, code, details, hint}')
    t.estado(await rpc(env.anon, 'cmp_formulario_publico', '203.0.113.11'), 200, 'otra IP no se ve afectada')
    t.estado(await rpc(env.anon, 'cmp_directorio_publico', '203.0.113.10'), 200, 'otra RPC de la misma IP tiene su propio contador')
    t.estado(await rpc(env.anon, 'cmp_formulario_publico', '203.0.113.10', {}, { 'X-DGA-Now': ahoraMas(30) }), 429, 'a los 30 s (misma ventana) sigue bloqueada')
    t.estado(await rpc(env.anon, 'cmp_formulario_publico', '203.0.113.10', {}, { 'X-DGA-Now': ahoraMas(125) }), 200, 'pasada la ventana (reloj inyectado) vuelve a funcionar')

    t.grupo('quién NO se limita')
    for (let i = 0; i < 9; i++) t.estado(await env.api('admin').raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: { 'X-Forwarded-For': '203.0.113.50' } }), 200, `usuario con sesión, llamada ${i + 1}: sin límite`)
    for (let i = 0; i < 8; i++) t.estado(await rpc(env.anon, 'cmp_cambiar_estado', '203.0.113.51', { p_folio: 'x', p_a: 'y' }), 401, `RPC privada sin sesión: 401 (no cuenta ni da 429) ${i + 1}`)
    t.estado(await env.anon.raw('POST', '/api/rpc/no_existe_x', { json: {}, headers: desde('203.0.113.52') }), 404, 'RPC inexistente: 404')

    t.grupo('los intentos RECHAZADOS también cuentan (se cuenta antes de la transacción)')
    // cmp_crear_requisicion con payload inválido falla con 400 y revierte su transacción; el contador no debe revertirse
    for (let i = 1; i <= 3; i++) t.estado(await rpc(env.anon, 'cmp_crear_requisicion', '198.51.100.1', { payload: 'basura' }), 400, `crear con payload inválido ${i} de 3 -> 400`)
    t.estado(await rpc(env.anon, 'cmp_crear_requisicion', '198.51.100.1', { payload: 'basura' }), 429, 'la 4.ª ya es 429 (regla propia 3 por 10 min): los rechazos cuentan')

    t.grupo('tope global entre todas las IP (cmp_crear_requisicion: 5 en la prueba)')
    // 3 de la IP .1 ya contaron (la 4.ª se frenó por IP antes del global); faltan 2
    t.estado(await rpc(env.anon, 'cmp_crear_requisicion', '198.51.100.2', { payload: 'basura' }), 400, 'otra IP: 400 (global 4 de 5)')
    t.estado(await rpc(env.anon, 'cmp_crear_requisicion', '198.51.100.2', { payload: 'basura' }), 400, 'otra IP: 400 (global 5 de 5)')
    const g = await rpc(env.anon, 'cmp_crear_requisicion', '198.51.100.3', { payload: 'basura' })
    t.ok(g.status === 429 && Number(g.cab('retry-after')) > 60, 'la siguiente, desde una IP nueva, se rechaza por el tope global (Retry-After largo)')

    t.grupo('IPv6 se agrupa por /64')
    for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:ffff:0:0:9', '2001:db8:1:2:abcd::5', '2001:db8:1:2::7', '2001:db8:1:2:1:2:3:4']) t.estado(await rpc(env.anon, 'cmp_directorio_publico', ip), 200, `IPv6 ${ip}`)
    t.estado(await rpc(env.anon, 'cmp_directorio_publico', '2001:db8:1:2:9::1'), 429, 'la 6.ª dentro del mismo /64 -> 429')
    t.estado(await rpc(env.anon, 'cmp_directorio_publico', '2001:db8:1:3::1'), 200, 'otro /64 no se ve afectado')

    t.grupo('lecturas anónimas de REST y archivos (8 por minuto en la prueba)')
    for (let i = 1; i <= 8; i++) t.estado(await env.anon.raw('GET', '/api/rest/inv_ubicaciones?limit=1', { headers: desde('192.0.2.7') }), 200, `GET anónimo ${i} de 8`)
    const rr = await env.anon.raw('GET', '/api/rest/inv_ubicaciones?limit=1', { headers: desde('192.0.2.7') })
    t.ok(rr.status === 429 && Number(rr.cab('retry-after')) >= 1, 'el 9.º GET anónimo -> 429 con Retry-After')
    t.estado(await env.anon.raw('GET', '/api/storage/inventario-fotos/x/y.png', { headers: desde('192.0.2.7') }), 429, 'los archivos comparten el mismo tope anónimo')
    t.estado(await env.anon.raw('GET', '/api/rest/inv_ubicaciones?limit=1', { headers: desde('192.0.2.8') }), 200, 'otra IP sí')
    for (let i = 0; i < 10; i++) { const r = await env.api('admin').raw('GET', '/api/rest/inv_ubicaciones?limit=1', { headers: { 'X-Forwarded-For': '192.0.2.7' } }); if (r.status !== 200) t.ok(false, `con sesión no se limita (HTTP ${r.status})`) }
    t.ok(true, 'con sesión: 10 lecturas desde la IP bloqueada, ninguna limitada')
    t.estado(await env.anon.raw('POST', '/api/auth/login', { json: { username: 'admin', password: 'x' }, headers: desde('192.0.2.7') }), 401, 'el login sigue con su propia lógica (no usa este límite)')

    t.grupo('privacidad y mantenimiento del contador')
    const filas = env.sql('SELECT clave, grupo, n FROM auth_limite_tasa')
    t.ok(filas.length >= 8, `hay contadores (${filas.length})`)
    t.ok(filas.every((f) => /^[0-9a-f]{64}$/.test(f.clave)) && !filas.some((f) => /\d+\.\d+\.\d+\.\d+|2001/.test(f.grupo)), 'la IP no se guarda en claro (clave = sha256 y el grupo no la incluye)')
    t.ok(!/203\.0\.113|198\.51\.100/.test(env.log()), 'ni en el registro de la aplicación')
  } finally {
    await env.detener()
  }

  // ---- apagado por configuración (limites.tasa.activo = false): nada se limita
  t.grupo('límite apagado por configuración')
  const env2 = await crearEntorno('tasa2', { configExtra: { limites: { tasa: { activo: false, por_defecto: [2, 60] } } } })
  try {
    for (let i = 0; i < 6; i++) t.estado(await env2.anon.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: { 'X-DGA-Now': FIJA } }), 200, `activo=false: llamada ${i + 1} sin límite`)
  } finally {
    await env2.detener()
  }

  // ---- valores de fábrica (sin configuración de tasa): la RPC pública normal aguanta mucho más que 5 y sí hay límite alto
  t.grupo('valores de fábrica (sin configurar)')
  const env3 = await crearEntorno('tasa3', { configExtra: { limites: { tasa: { activo: true } } } })
  try {
    let ultimo = 0
    for (let i = 0; i < 40; i++) ultimo = (await env3.anon.raw('POST', '/api/rpc/cmp_formulario_publico', { json: {}, headers: { 'X-DGA-Now': FIJA } })).status
    t.estado({ status: ultimo }, 200, '40 llamadas seguidas a una RPC de lectura pasan con los límites de fábrica (300 por minuto)')
    // crear: 30 por 10 min por IP (de fábrica)
    let ult = 0
    let n429 = 0
    for (let i = 0; i < 32; i++) { const r = await env3.anon.raw('POST', '/api/rpc/cmp_crear_requisicion', { json: { payload: 'x' }, headers: { 'X-DGA-Now': FIJA } }); ult = r.status; if (r.status === 429) n429++ }
    t.ok(ult === 429 && n429 === 2, `cmp_crear_requisicion: de fábrica 30 por 10 min por IP (las llamadas 31 y 32 dieron 429: ${n429})`)
  } finally {
    await env3.detener()
  }
  return t.resumen()
}
