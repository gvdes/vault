// «Registro de compra menor» (migración m204): compra < umbral_sin_cotizacion (por omisión $100) SIN cotización. (La regla de las 3 cotizaciones a
// partir de $1,000, migración m205, se prueba en t34; m205 REEMPLAZÓ el «mínimo una cotización para todo» que dejó m204.)
//   - valores de fábrica (umbral_sin_cotizacion = 100; y los de m205: cotizaciones_minimas = 3, umbral_cotizacion_simple = 1000) tras `artisan migrate` limpio y tras install_completo.sql;
//   - el UPDATE de la migración NO pisa un cotizaciones_minimas que Finanzas ya cambió;
//   - registro (es_registro = 1): 99.99 pasa a autorización y se autoriza con el flujo normal; 100.00 y más, rechazado; con IVA sumado cuenta el total;
//     precio de TODAS las partidas; una sola por requisición y excluyente con las cotizaciones normales (en ambos sentidos);
//   - es_registro solo lo escriben Adquisiciones y admin; congelado desde la autorización;
//   - RPC pública cmp_ver_para_aprobar trae esRegistro; el correo de solicitud lleva la leyenda con el umbral REAL; el seguimiento público no expone nada.
// Datos 100 % ficticios (@ejemplo.mx).
import fs from 'node:fs'
import path from 'node:path'
import { Pruebas } from './lib/t.mjs'
import { RAIZ, mysql, crearEntorno } from './lib/harness.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq } from './fixtures/compras-lib.mjs'

const LEYENDA = 'Compra menor (menos de $100): sin cotización, solo registro'

export async function correr() {
  const t = new Pruebas('t33-compras-compra-menor')
  const env = await entorno('t33')
  let envOld = null
  const dbB = 'dga_t_t33b'
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      ...[0, 1, 2].map((n) => ({ id: `p-s${n}`, nombre: `Solicitante ${n}`, correo: `sol${n}@ejemplo.mx`, area: 'Mantenimiento', roles: ['solicitante'] })),
      { id: 'p-com', nombre: 'Comprador Demo', correo: 'comprador@ejemplo.mx', area: 'Compras', roles: ['comprador'] },
      { id: 'p-fin', nombre: 'Aprobador Finanzas', correo: 'finanzas@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
    ])
    ligar(env, 'finanzas', 'p-fin')

    // ------------------------------------------------------------------------------------------------------------------ apoyo
    let seq = 0
    const folioDe = (f) => f.folio
    /** Requisición en «en_cotizacion» con `n` partidas (la 1.ª de cantidad 1, la 2.ª de cantidad 2). Devuelve { folio, parts: [ids] }. */
    async function nueva(n = 1) {
      seq++
      const partidas = [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }, { categoriaId: 'cat-limpieza', producto: 'Escoba', cantidad: 2 }].slice(0, n)
      const folio = folioDe(await x.crear({ solicitanteId: `p-s${seq % 3}`, ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas }))
      const parts = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(folio)} ORDER BY num`).map((r) => r.id)
      const r = await x.cambiar('adquisiciones', folio, 'en_cotizacion')
      if (r.status >= 300) throw new Error(`a cotización: ${r.status} ${r.texto}`)
      return { folio, parts }
    }
    /** Cotización (normal o de registro) con precio para cada partida de `precios` ([p1, p2...], null = sin precio). Devuelve la respuesta del alta. */
    async function cotiza(api, { folio, parts }, id, precios, extra = {}) {
      const r = await api.post('cmp_cotizaciones', { id, folio, proveedor: `Proveedor ${id}`, elegida: true, ...extra })
      if (r.status >= 300) return r
      for (let i = 0; i < parts.length; i++) {
        if (precios[i] === null || precios[i] === undefined) continue
        const ri = await api.post('cmp_cotizacion_items', { cotizacion_id: id, partida_id: parts[i], precio_unitario: precios[i] })
        if (ri.status >= 300) throw new Error(`precio ${id}: ${ri.status} ${ri.texto}`)
      }
      return r
    }
    const registro = (api, rq, id, precios, extra = {}) => cotiza(api, rq, id, precios, { es_registro: true, ...extra })
    const aAutorizacion = (folio) => x.cambiar('adquisiciones', folio, 'en_autorizacion')
    const estado = (folio) => x.estado(folio)
    const token = (folio) => env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(folio)} AND usado_at IS NULL LIMIT 1`)[0].token
    const aprobar = (folio) => anon.rpc('cmp_aprobar_por_token', { p_token: token(folio), p_decision: 'aprobada', p_comentario: null })
    const solicitar = (folio, html = null) => adq.rpc('cmp_solicitar_autorizacion', { p_folio: folio, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: html })
    const reg = (id) => env.sql(`SELECT es_registro, elegida, activo FROM cmp_cotizaciones WHERE id = ${sq(id)}`)[0]
    const cfg = (clave) => env.sql(`SELECT valor FROM cmp_config WHERE clave = ${sq(clave)}`)[0]?.valor

    // ------------------------------------------------------------------------------------------------------------------ valores de fábrica
    t.grupo('valores de fábrica tras artisan migrate limpio')
    t.igual(cfg('cotizaciones_minimas'), '3', 'cotizaciones_minimas = 3 (m204 lo dejó en 1 y m205 lo devuelve a 3: regla de las 3 cotizaciones)')
    t.igual(cfg('umbral_sin_cotizacion'), '100', 'umbral_sin_cotizacion = 100 (JSON numérico)')
    t.igual(cfg('umbral_cotizacion_simple'), '1000', 'umbral_cotizacion_simple = 1000 (m205: bajo este monto basta 1 cotización)')
    const desc = (clave) => env.sql(`SELECT descripcion d FROM cmp_config WHERE clave = ${sq(clave)}`)[0].d
    t.ok(/MENOR a este valor/.test(desc('umbral_sin_cotizacion')) && /solo el registro/.test(desc('umbral_sin_cotizacion')) && /autorización de Finanzas/.test(desc('umbral_sin_cotizacion')), 'la descripción del umbral nuevo explica la regla y que sigue pidiendo a Finanzas')
    t.ok(/proveedores distintos/.test(desc('cotizaciones_minimas')) && !/EJEMPLO/.test(desc('umbral_cotizacion_simple')), 'las descripciones de cotizaciones_minimas y umbral_cotizacion_simple son las de m205 (sin «EJEMPLO por confirmar»)')
    const col = env.sql("SELECT column_type ty, is_nullable n, column_default d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cmp_cotizaciones' AND column_name = 'es_registro'")[0]
    t.ok(col && col.ty === 'tinyint(1)' && col.n === 'NO' && col.d === '0', 'cmp_cotizaciones.es_registro TINYINT(1) NOT NULL DEFAULT 0')
    t.igual(env.sql('SELECT COUNT(*) c FROM cmp_config')[0].c, '20', 'cmp_config: 20 claves (17 + umbral_sin_cotizacion de m204 + inv_responsiva_clausula e inv_dias_adeudo_alerta de m105)')

    t.grupo('valores de fábrica tras importar install_completo.sql')
    mysql(`DROP DATABASE IF EXISTS \`${dbB}\`; CREATE DATABASE \`${dbB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    const imp = mysql(fs.readFileSync(path.join(RAIZ, 'database', 'install_completo.sql'), 'utf8'), { db: dbB, ignorarError: true })
    t.ok(imp.status === 0, 'install_completo.sql se importa sin errores' + (imp.status === 0 ? '' : ': ' + String(imp.error).slice(0, 200)))
    const valB = (clave) => mysql(`SELECT valor FROM cmp_config WHERE clave = ${sq(clave)}`, { db: dbB })[0]?.valor
    t.igual([valB('cotizaciones_minimas'), valB('umbral_sin_cotizacion'), valB('umbral_cotizacion_simple')], ['3', '100', '1000'], 'cotizaciones_minimas = 3, umbral_sin_cotizacion = 100 y umbral_cotizacion_simple = 1000')
    t.igual(mysql("SELECT column_type ty FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cmp_cotizaciones' AND column_name = 'es_registro'", { db: dbB })[0]?.ty, 'tinyint(1)', 'el instalador también crea es_registro')
    t.igual(mysql('SELECT COUNT(*) c FROM cmp_config', { db: dbB })[0].c, '20', 'y trae las 20 claves de configuración')

    t.grupo('la migración NO pisa un cotizaciones_minimas que Finanzas ya cambió')
    envOld = await crearEntorno('t33m', { usuarios: false, servidor: false, migrar: false })
    const dirViejas = path.join(envOld.tmp, 'migs-previas')
    fs.mkdirSync(dirViejas)
    const previas = fs.readdirSync(path.join(RAIZ, 'database', 'migrations')).filter((f) => f.endsWith('.php') && !f.includes('m204_') && !f.includes('m205_'))
    for (const f of previas) fs.copyFileSync(path.join(RAIZ, 'database', 'migrations', f), path.join(dirViejas, f))
    const rPrev = envOld.migrar(['--realpath', `--path=${dirViejas}`])
    t.ok(rPrev.status === 0, `base «de antes» con las ${previas.length} migraciones previas a m204 y m205` + (rPrev.status === 0 ? '' : ': ' + rPrev.out.slice(0, 300)))
    t.igual(envOld.sql("SELECT valor FROM cmp_config WHERE clave = 'cotizaciones_minimas'")[0].valor, '3', 'antes de m204 el mínimo era 3 (valor de fábrica anterior)')
    t.igual(envOld.sql("SELECT COUNT(*) c FROM cmp_config WHERE clave = 'umbral_sin_cotizacion'")[0].c, '0', 'y no existía el umbral nuevo')
    envOld.sql("UPDATE cmp_config SET valor = '2' WHERE clave = 'cotizaciones_minimas'")   // Finanzas lo había cambiado a 2
    const rM = envOld.migrar()
    t.ok(rM.status === 0 && /m204_compras_compra_menor\s+\.+\s+\S+\s+DONE/.test(rM.out), 'artisan migrate aplica m204')
    t.igual(envOld.sql("SELECT valor FROM cmp_config WHERE clave = 'cotizaciones_minimas'")[0].valor, '2', 'cotizaciones_minimas sigue en 2: los UPDATE de m204 (3 → 1) y m205 (1 → 3) solo cambian el valor de fábrica de su momento')
    t.igual(envOld.sql("SELECT valor FROM cmp_config WHERE clave = 'umbral_sin_cotizacion'")[0].valor, '100', 'pero el umbral nuevo sí se crea (100)')
    t.igual(envOld.sql('SELECT COUNT(*) c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = \'cmp_cotizaciones\' AND column_name = \'es_registro\'')[0].c, '1', 'y la columna es_registro existe')
    // y sobre una base con el valor de fábrica anterior (3) sí baja a 1: ya lo prueba el resto de la suite con la base limpia; aquí el caso contrario
    envOld.sql("UPDATE cmp_config SET valor = '3' WHERE clave = 'cotizaciones_minimas'")
    envOld.sql(fs.readFileSync(path.join(RAIZ, 'database', 'sql', 'm204_compras_compra_menor.sql'), 'utf8').split('\n').filter((l) => /^UPDATE `cmp_config` SET `valor`/.test(l)).join('\n'))
    t.igual(envOld.sql("SELECT valor FROM cmp_config WHERE clave = 'cotizaciones_minimas'")[0].valor, '1', 'con el valor de fábrica anterior (3) el UPDATE de la migración sí lo baja a 1')

    // ------------------------------------------------------------------------------------------------------------------ registro < 100
    t.grupo('registro de compra menor: 99.99 pasa a autorización y se autoriza con el flujo normal')
    const r1 = await nueva()
    t.estado(await registro(adq, r1, 'rg-1', [99.99]), 201, 'Adquisiciones captura el registro (es_registro) con el precio de la única partida: 99.99')
    t.ok(reg('rg-1').es_registro === '1' && reg('rg-1').elegida === '1', 'queda es_registro = 1 y elegida')
    t.estado(await aAutorizacion(r1.folio), 200, 'pasa a «en_autorización» (99.99 < 100)')
    t.igual(estado(r1.folio), 'en_autorizacion', 'estado en_autorizacion')
    t.estado(await solicitar(r1.folio), 200, 'se solicita la autorización (correo armado por el servidor)')
    const cuerpo = env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(r1.folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0].cuerpo_html
    t.ok(cuerpo.includes(LEYENDA), 'el correo de solicitud lleva la leyenda «' + LEYENDA + '»')
    t.ok(cuerpo.includes('99.99'), 'y el monto de la compra (99.99)')
    const ver = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(r1.folio) })).json
    t.ok(Array.isArray(ver.cotizaciones) && ver.cotizaciones.length === 1 && ver.cotizaciones[0].esRegistro === true && ver.cotizaciones[0].elegida === true, 'cmp_ver_para_aprobar: UNA cotización con esRegistro = true (booleano) y elegida')
    t.ok(ver.umbralSinCotizacion === 100 && ver.monto === 99.99 && ver.valida === true, 'cmp_ver_para_aprobar trae además umbralSinCotizacion = 100 (para la leyenda) y el monto 99.99')
    t.estado(await aprobar(r1.folio), 200, 'Finanzas aprueba por su liga (flujo normal)')
    t.igual(estado(r1.folio), 'autorizada', 'la requisición queda autorizada')
    // congelado desde la autorización: ni siquiera es_registro se puede tocar
    await esperaError(t, adq.patch('cmp_cotizaciones', 'id=eq.rg-1', { es_registro: false }), 'autorizada: no se cambia es_registro (cotizaciones congeladas)', 'ya no admite cambios')
    t.igual(reg('rg-1').es_registro, '1', 'es_registro sigue en 1')

    // una cotización NORMAL bajo $1,000 no cambia: basta una, sin leyenda de compra menor
    t.grupo('una cotización normal bajo $1,000 sigue igual (basta una; sin leyenda de compra menor)')
    const n1 = await nueva()
    t.estado(await cotiza(adq, n1, 'nm-1', [50]), 201, 'cotización normal de $50')
    t.ok(reg('nm-1').es_registro === '0', 'es_registro = 0 por omisión')
    t.estado(await aAutorizacion(n1.folio), 200, 'pasa a autorización con UNA sola cotización normal')
    t.estado(await solicitar(n1.folio), 200, 'solicitud de autorización')
    t.ok(!env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(n1.folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0].cuerpo_html.includes('Compra menor'), 'el correo NO lleva la leyenda de compra menor')
    const verN = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(n1.folio) })).json
    t.ok(verN.cotizaciones[0].esRegistro === false, 'cmp_ver_para_aprobar: esRegistro = false en una cotización normal')
    // (la cotización normal de $1,000 o más se prueba en t34: exige 3 proveedores distintos o excepción documentada)

    // ------------------------------------------------------------------------------------------------------------------ registro >= 100
    t.grupo('registro de compra menor: desde 100.00 se rechaza (estrictamente menor)')
    const MSG = 'únicamente por debajo de $100'
    for (const [precio, id] of [[100, 'rg-100'], [100.01, 'rg-10001'], [250, 'rg-250'], [5000, 'rg-5000']]) {
      const rq = await nueva()
      t.estado(await registro(adq, rq, id, [precio]), 201, `se captura el registro de ${precio}`)
      await esperaError(t, aAutorizacion(rq.folio), `${precio.toFixed(2)}: NO pasa a autorización`, MSG)
      t.igual(estado(rq.folio), 'en_cotizacion', `${precio.toFixed(2)}: la requisición sigue en cotización`)
    }
    const rm = await nueva()
    await registro(adq, rm, 'rg-msg', [100])
    const mensaje = msg(await aAutorizacion(rm.folio))
    t.igual(mensaje, 'Una compra menor (solo registro) aplica únicamente por debajo de $100; para este monto registra una cotización completa.', 'el mensaje es el del SPEC, con el umbral formateado')
    // con una cotización completa de ese mismo monto sí pasa (descartando el registro: son excluyentes)
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.rg-msg', { activo: false, elegida: false }), 200, 'se descarta el registro')
    t.estado(await cotiza(adq, rm, 'nm-msg', [100]), 201, 'se captura una cotización completa de 100')
    t.estado(await aAutorizacion(rm.folio), 200, 'con la cotización completa sí pasa a autorización')

    t.grupo('el monto que cuenta es el total comparable (IVA sumado si no viene incluido)')
    const iva = await nueva()
    t.estado(await registro(adq, iva, 'rg-iva', [90], { iva_incluido: false }), 201, 'registro de 90 con IVA aparte (total 104.40)')
    await esperaError(t, aAutorizacion(iva.folio), '90 + 16% = 104.40 >= 100: rechazado', MSG)
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.rg-iva', { iva_incluido: true }), 200, 'con IVA incluido el total es 90')
    t.estado(await aAutorizacion(iva.folio), 200, '90 < 100: pasa')

    t.grupo('el registro necesita el precio de TODAS las partidas')
    const dos = await nueva(2)
    t.estado(await registro(adq, dos, 'rg-parcial', [10, null]), 201, 'registro con precio solo en la 1.ª de 2 partidas')
    await esperaError(t, aAutorizacion(dos.folio), 'no pasa con precios a medias (el monto subestimaría la compra)', 'Captura el precio de cada partida')
    t.estado(await adq.post('cmp_cotizacion_items', { cotizacion_id: 'rg-parcial', partida_id: dos.parts[1], precio_unitario: 20 }), 201,'se captura el precio de la 2.ª partida (2 × 20 = 40)')
    t.estado(await aAutorizacion(dos.folio), 200, 'con todos los precios (10 + 40 = 50) pasa')
    const sinPrecio = await nueva()
    t.estado(await registro(adq, sinPrecio, 'rg-sinprecio', [null]), 201, 'registro sin ningún precio')
    await esperaError(t, aAutorizacion(sinPrecio.folio), 'no pasa sin precios', 'Captura el precio de cada partida')

    t.grupo('el umbral es el de cmp_config (no un 100 fijo)')
    env.sql("UPDATE cmp_config SET valor = '250.5' WHERE clave = 'umbral_sin_cotizacion'")
    const u1 = await nueva()
    await registro(adq, u1, 'rg-u1', [250.5])
    await esperaError(t, aAutorizacion(u1.folio), 'con umbral 250.50: 250.50 NO pasa', 'únicamente por debajo de $250.50')
    t.estado(await adq.patch('cmp_cotizacion_items', `cotizacion_id=eq.rg-u1&partida_id=eq.${u1.parts[0]}`, { precio_unitario: 250.49 }), 200, 'se corrige el precio a 250.49')
    t.estado(await aAutorizacion(u1.folio), 200, 'con umbral 250.50: 250.49 SÍ pasa')
    t.estado(await solicitar(u1.folio), 200, 'solicitud de autorización')
    t.ok(env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(u1.folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0].cuerpo_html.includes('Compra menor (menos de $250.50): sin cotización, solo registro'), 'la leyenda del correo usa el umbral REAL ($250.50)')
    env.sql("UPDATE cmp_config SET valor = '100' WHERE clave = 'umbral_sin_cotizacion'")

    // ------------------------------------------------------------------------------------------------------------------ exclusión mutua
    t.grupo('una sola cotización de registro y excluyente con las cotizaciones normales')
    const e1 = await nueva()
    t.estado(await registro(adq, e1, 'ex-r1', [50]), 201, 'primer registro')
    await esperaError(t, registro(adq, e1, 'ex-r2', [40]), 'un SEGUNDO registro activo se rechaza', 'solo puede haber uno')
    await esperaError(t, cotiza(adq, e1, 'ex-n1', [60], { elegida: false }), 'una cotización normal con un registro activo se rechaza', 'no se mezcla con cotizaciones completas')
    t.igual(env.sql(`SELECT COUNT(*) c FROM cmp_cotizaciones WHERE folio = ${sq(e1.folio)}`)[0].c, '1', 'las rechazadas no dejaron fila')
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.ex-r1', { activo: false, elegida: false }), 200, 'se descarta el registro (activo = false; nada se borra)')
    t.estado(await cotiza(adq, e1, 'ex-n1', [60], { elegida: false }), 201, 'ahora sí cabe una cotización normal')
    await esperaError(t, registro(adq, e1, 'ex-r3', [40]), 'y un registro con una cotización normal activa se rechaza', 'ya tiene cotizaciones completas')
    t.estado(await cotiza(adq, e1, 'ex-n2', [70], { elegida: false }), 201, 'varias cotizaciones normales conviven (como siempre)')
    // reactivar el registro descartado con normales activas también se rechaza
    await esperaError(t, adq.patch('cmp_cotizaciones', 'id=eq.ex-r1', { activo: true }), 'reactivar el registro descartado con normales activas se rechaza', 'ya tiene cotizaciones completas')
    // convertir una cotización normal en registro (o al revés) pasa por la misma regla
    await esperaError(t, adq.patch('cmp_cotizaciones', 'id=eq.ex-n1', { es_registro: true }), 'convertir una normal en registro con otra normal activa se rechaza', 'ya tiene cotizaciones completas')
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.ex-n2', { activo: false }), 200, 'se descarta una normal')
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.ex-n1', { es_registro: true }), 200, 'con una sola activa, convertirla en registro se permite (el servidor revisa el monto al pasar a autorización)')
    // dos registros descartados no estorban
    const e2 = await nueva()
    await registro(adq, e2, 'ex2-a', [10])
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.ex2-a', { activo: false, elegida: false }), 200, 'registro descartado')
    t.estado(await registro(adq, e2, 'ex2-b', [20]), 201, 'se captura otro registro (el anterior está descartado)')
    t.estado(await aAutorizacion(e2.folio), 200, 'y esa requisición pasa a autorización (20 < 100)')

    // ------------------------------------------------------------------------------------------------------------------ quién escribe es_registro
    t.grupo('es_registro solo lo escriben Adquisiciones y admin')
    const p = await nueva()
    t.estado(await A('admin').post('cmp_cotizaciones', { id: 'pm-admin', folio: p.folio, proveedor: 'Alta de Dirección', es_registro: true }), 201, 'admin crea un registro')
    t.ok(reg('pm-admin').es_registro === '1', 'admin: es_registro = 1 guardado')
    t.estado(await A('admin').patch('cmp_cotizaciones', 'id=eq.pm-admin', { activo: false }), 200, 'admin modifica')
    t.estado(await A('admin').patch('cmp_cotizaciones', 'id=eq.pm-admin', { es_registro: false }), 200, 'admin cambia es_registro')
    const q = await nueva()
    t.estado(await registro(adq, q, 'pm-adq', [10]), 201, 'Adquisiciones crea un registro')
    for (const rol of ['finanzas', 'tesoreria', 'cuentas_por_pagar', 'capturista', 'mantenimiento', 'talento', 'solicitante']) {
      t.estado(await A(rol).post('cmp_cotizaciones', { id: `pm-${rol}`, folio: q.folio, proveedor: 'X', es_registro: true }), 403, `${rol} NO crea cotizaciones ni registros (403)`)
      t.estado(await A(rol).patch('cmp_cotizaciones', 'id=eq.pm-adq', { es_registro: false }), 403, `${rol} NO cambia es_registro (403)`)
    }
    t.estado(await anon.post('cmp_cotizaciones', { id: 'pm-anon', folio: q.folio, proveedor: 'X', es_registro: true }), 401, 'anónimo NO crea (401)')
    t.estado(await anon.patch('cmp_cotizaciones', 'id=eq.pm-adq', { es_registro: false }), 401, 'anónimo NO modifica (401)')
    t.igual(env.sql("SELECT COUNT(*) c FROM cmp_cotizaciones WHERE id LIKE 'pm-%' AND id NOT IN ('pm-admin', 'pm-adq')")[0].c, '0', 'las altas denegadas no dejaron fila')
    t.igual(reg('pm-adq').es_registro, '1', 'es_registro del registro de Adquisiciones intacto')
    t.estado(await A('finanzas').get('cmp_cotizaciones', 'id=eq.pm-adq'), 200, 'Finanzas SÍ lee la cotización (ve esRegistro para decidir)')
    t.ok((await A('finanzas').get('cmp_cotizaciones', 'id=eq.pm-adq')).json?.[0]?.es_registro === true, 'y la API devuelve es_registro como booleano')

    // ------------------------------------------------------------------------------------------------------------------ seguimiento público
    t.grupo('el seguimiento público no expone nada nuevo')
    const sp = await x.crear({ solicitanteId: 'p-s1', ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })
    const cons = await anon.rpc('cmp_consultar_requisicion', { p_folio: sp.folio, p_token: sp.token })
    t.estado(cons, 200, 'cmp_consultar_requisicion responde')
    t.ok(!/es_?registro|umbral|cotizaciones/i.test(cons.texto), 'su respuesta no incluye es_registro / esRegistro, umbrales ni cotizaciones')
  } finally {
    try { mysql(`DROP DATABASE IF EXISTS \`${dbB}\``) } catch { /* ya no está */ }
    if (envOld) await envOld.detener()
    await env.detener()
  }
  return t.resumen()
}
