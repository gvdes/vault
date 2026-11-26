// Regla de cotizaciones por monto (migración m205), que REEMPLAZA al «mínimo una cotización para todo» de m204:
//   - menos de umbral_cotizacion_simple ($1,000): basta 1 cotización (999.99 pasa con 1);
//   - desde $1,000.00 (estricto): 3 cotizaciones COMPLETAS de 3 PROVEEDORES DISTINTOS (sin distinguir mayúsculas, acentos ni espacios), o
//     excepción documentada (especializado | adjudicacion_directa instruida por ceo/dga) con justificación de >= 15 caracteres: entonces basta 1;
//   - la excepción la escriben solo Adquisiciones y admin, solo en «recibida»/«en_cotizacion», y queda congelada desde «en_autorizacion»;
//   - cmp_ver_para_aprobar trae la excepción y los conteos; el correo de solicitud lleva la leyenda; el seguimiento público no muestra nada;
//   - valores de fábrica tras migrate limpio e install_completo.sql; la migración no pisa valores ya cambiados.
//   - tercera excepción «urgencia» (misma justificación obligatoria; «instruida por» solo en la adjudicación directa);
//   - aviso informativo a Dirección (aviso_excepcion_cotizaciones) al enviar a autorización con excepción: una vez por envío, sin token ni botones,
//     solo participantes ACTIVOS con rol direccion; ausente con 3 cotizaciones o bajo $1,000.
// Datos 100 % ficticios (@ejemplo.mx).
import fs from 'node:fs'
import path from 'node:path'
import { Pruebas } from './lib/t.mjs'
import { RAIZ, mysql, crearEntorno } from './lib/harness.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq, asegurarProveedor } from './fixtures/compras-lib.mjs'

const MSG3 = (hay) => `Para compras de $1,000 o más se requieren 3 cotizaciones de proveedores distintos (hay ${hay}). Registra las faltantes o documenta la excepción (producto especializado, adjudicación directa de CEO/DGA o urgencia).`

export async function correr() {
  const t = new Pruebas('t34-compras-tres-cotizaciones')
  const env = await entorno('t34')
  let envOld = null
  const dbB = 'dga_t_t34b'
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      ...[0, 1, 2].map((n) => ({ id: `p-s${n}`, nombre: `Solicitante ${n}`, correo: `sol${n}@ejemplo.mx`, area: 'Mantenimiento', roles: ['solicitante'] })),
      { id: 'p-com', nombre: 'Comprador Demo', correo: 'comprador@ejemplo.mx', area: 'Compras', roles: ['comprador'] },
      { id: 'p-fin', nombre: 'Aprobador Finanzas', correo: 'finanzas@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
      { id: 'p-dir', nombre: 'Dirección Demo', correo: 'direccion@ejemplo.mx', area: 'Dirección', roles: ['direccion'] },
      { id: 'p-dir-baja', nombre: 'Dirección Inactiva', correo: 'direccion-baja@ejemplo.mx', area: 'Dirección', roles: ['direccion'], activo: false },
      { id: 'p-adq2', nombre: 'Otra Área', correo: 'otra@ejemplo.mx', area: 'Compras', roles: ['comprador'] },
    ])
    ligar(env, 'finanzas', 'p-fin')

    // ------------------------------------------------------------------------------------------------------------------ apoyo
    let seq = 0
    /** Requisición en «en_cotizacion» con `n` partidas (la 1.ª de cantidad 1, la 2.ª de cantidad 2). */
    async function nueva(n = 1) {
      seq++
      const partidas = [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }, { categoriaId: 'cat-limpieza', producto: 'Escoba', cantidad: 2 }].slice(0, n)
      const folio = (await x.crear({ solicitanteId: `p-s${seq % 3}`, ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas })).folio
      const parts = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(folio)} ORDER BY num`).map((r) => r.id)
      const r = await adq.rpc('cmp_cambiar_estado', { p_folio: folio, p_a: 'en_cotizacion', p_comentario: null })
      if (r.status >= 300) throw new Error(`a cotización: ${r.status} ${r.texto}`)
      asegurarProveedor(env, folio)   // la compuerta del catálogo no es lo que se prueba aquí
      return { folio, parts }
    }
    /** Cotización de `prov` con un precio por partida (null = sin precio). `elegida` solo la de más monto, la primera. */
    async function cotiza(rq, id, prov, precios, extra = {}) {
      const r = await adq.post('cmp_cotizaciones', { id, folio: rq.folio, proveedor: prov, elegida: false, ...extra })
      if (r.status >= 300) throw new Error(`cotización ${id}: ${r.status} ${r.texto}`)
      for (let i = 0; i < rq.parts.length; i++) {
        if (precios[i] === null || precios[i] === undefined) continue
        const ri = await adq.post('cmp_cotizacion_items', { cotizacion_id: id, partida_id: rq.parts[i], precio_unitario: precios[i] })
        if (ri.status >= 300) throw new Error(`precio ${id}: ${ri.status} ${ri.texto}`)
      }
      return r
    }
    const elegir = async (id) => (await adq.patch('cmp_cotizaciones', `id=eq.${id}`, { elegida: true })).status
    const ir = (folio, a = 'en_autorizacion') => adq.rpc('cmp_cambiar_estado', { p_folio: folio, p_a: a, p_comentario: a === 'en_autorizacion' ? null : 'ajuste' })
    const patchReq = (api, folio, body) => api.patch('cmp_requisiciones', `folio=eq.${folio}`, body)
    const exc = (folio) => env.sql(`SELECT excepcion_tipo t, excepcion_instruida_por i, excepcion_cotizaciones j FROM cmp_requisiciones WHERE folio = ${sq(folio)}`)[0]
    const estado = (folio) => x.estado(folio)
    const token = (folio) => env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(folio)} AND usado_at IS NULL LIMIT 1`)[0].token
    const solicitar = (folio) => adq.rpc('cmp_solicitar_autorizacion', { p_folio: folio, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: null })
    const correo = (folio) => env.sql(`SELECT cuerpo_html c FROM cmp_notificaciones WHERE requisicion_id = ${sq(folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0]?.c ?? ''
    const cfg = (clave) => env.sql(`SELECT valor FROM cmp_config WHERE clave = ${sq(clave)}`)[0]?.valor
    const JUST = 'Proveedor único del equipo'

    // ------------------------------------------------------------------------------------------------------------------ valores de fábrica
    t.grupo('valores de fábrica y esquema tras artisan migrate limpio')
    t.igual([cfg('cotizaciones_minimas'), cfg('umbral_cotizacion_simple'), cfg('umbral_sin_cotizacion')], ['3', '1000', '100'], 'cotizaciones_minimas = 3, umbral_cotizacion_simple = 1000, umbral_sin_cotizacion = 100')
    const desc = (clave) => env.sql(`SELECT descripcion d FROM cmp_config WHERE clave = ${sq(clave)}`)[0].d
    t.ok(!/EJEMPLO|por confirmar/i.test(desc('umbral_cotizacion_simple')) && /MENOR a este valor/.test(desc('umbral_cotizacion_simple')) && /excepción documentada/.test(desc('umbral_cotizacion_simple')), 'la descripción de umbral_cotizacion_simple ya no dice «EJEMPLO por confirmar» y explica la regla')
    t.ok(/proveedores distintos/.test(desc('cotizaciones_minimas')) && /urgencia/.test(desc('cotizaciones_minimas')) && /aviso informativo a Dirección/.test(desc('cotizaciones_minimas')), 'la descripción de cotizaciones_minimas habla de proveedores distintos, de las excepciones (incluida la urgencia) y del aviso a Dirección')
    const cols = env.sql("SELECT column_name n, column_type ty, is_nullable nu FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cmp_requisiciones' AND column_name LIKE 'excepcion%' ORDER BY 1")
    t.igual(cols.map((c) => `${c.n}:${c.ty}:${c.nu}`), ['excepcion_cotizaciones:text:YES', 'excepcion_instruida_por:varchar(10):YES', 'excepcion_tipo:varchar(30):YES'], 'cmp_requisiciones: excepcion_tipo VARCHAR(30) y excepcion_instruida_por VARCHAR(10), ambas NULL (la justificación sigue en excepcion_cotizaciones)')

    t.grupo('valores de fábrica tras importar install_completo.sql')
    mysql(`DROP DATABASE IF EXISTS \`${dbB}\`; CREATE DATABASE \`${dbB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)
    const imp = mysql(fs.readFileSync(path.join(RAIZ, 'database', 'install_completo.sql'), 'utf8'), { db: dbB, ignorarError: true })
    t.ok(imp.status === 0, 'install_completo.sql se importa sin errores' + (imp.status === 0 ? '' : ': ' + String(imp.error).slice(0, 200)))
    const valB = (clave) => mysql(`SELECT valor FROM cmp_config WHERE clave = ${sq(clave)}`, { db: dbB })[0]?.valor
    t.igual([valB('cotizaciones_minimas'), valB('umbral_cotizacion_simple'), valB('umbral_sin_cotizacion')], ['3', '1000', '100'], 'cotizaciones_minimas = 3, umbral_cotizacion_simple = 1000, umbral_sin_cotizacion = 100')
    t.igual(mysql("SELECT column_name n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cmp_requisiciones' AND column_name IN ('excepcion_tipo', 'excepcion_instruida_por') ORDER BY 1", { db: dbB }).map((r) => r.n), ['excepcion_instruida_por', 'excepcion_tipo'], 'el instalador también crea las dos columnas de la excepción')
    const chk = mysql("SELECT constraint_name n FROM information_schema.check_constraints WHERE constraint_schema = DATABASE() AND constraint_name LIKE 'cmp_requisiciones_excepcion%' ORDER BY 1", { db: dbB }).map((r) => r.n)
    t.igual(chk, ['cmp_requisiciones_excepcion_coherencia_check', 'cmp_requisiciones_excepcion_instruida_check', 'cmp_requisiciones_excepcion_tipo_check'], 'y sus 3 CHECK')

    t.grupo('la migración m205 no pisa valores ya cambiados y sí actualiza los de fábrica anteriores')
    envOld = await crearEntorno('t34m', { usuarios: false, servidor: false, migrar: false })
    const dirViejas = path.join(envOld.tmp, 'migs-previas')
    fs.mkdirSync(dirViejas)
    const previas = fs.readdirSync(path.join(RAIZ, 'database', 'migrations')).filter((f) => f.endsWith('.php') && !f.includes('m205_'))
    for (const f of previas) fs.copyFileSync(path.join(RAIZ, 'database', 'migrations', f), path.join(dirViejas, f))
    const rPrev = envOld.migrar(['--realpath', `--path=${dirViejas}`])
    t.ok(rPrev.status === 0, `base «de antes» con las ${previas.length} migraciones previas a m205` + (rPrev.status === 0 ? '' : ': ' + rPrev.out.slice(0, 300)))
    const vOld = (c) => envOld.sql(`SELECT valor FROM cmp_config WHERE clave = '${c}'`)[0].valor
    t.igual([vOld('cotizaciones_minimas'), vOld('umbral_cotizacion_simple')], ['1', '2000'], 'antes de m205: cotizaciones_minimas = 1 (m204) y umbral_cotizacion_simple = 2000')
    envOld.sql("UPDATE cmp_config SET valor = '2' WHERE clave = 'cotizaciones_minimas'; UPDATE cmp_config SET valor = '1500' WHERE clave = 'umbral_cotizacion_simple'")   // Finanzas ya los había cambiado
    const rM = envOld.migrar()
    t.ok(rM.status === 0 && /m205_compras_tres_cotizaciones\s+\.+\s+\S+\s+DONE/.test(rM.out), 'artisan migrate aplica m205')
    t.igual([vOld('cotizaciones_minimas'), vOld('umbral_cotizacion_simple')], ['2', '1500'], 'los valores que Finanzas ya había cambiado (2 y 1500) NO se pisan')
    t.igual(envOld.sql("SELECT COUNT(*) c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cmp_requisiciones' AND column_name IN ('excepcion_tipo', 'excepcion_instruida_por')")[0].c, '2', 'pero las columnas nuevas sí se crean')
    envOld.sql("UPDATE cmp_config SET valor = '1' WHERE clave = 'cotizaciones_minimas'; UPDATE cmp_config SET valor = '2000' WHERE clave = 'umbral_cotizacion_simple'")
    envOld.sql(fs.readFileSync(path.join(RAIZ, 'database', 'sql', 'm205_compras_tres_cotizaciones.sql'), 'utf8').split('\n').filter((l) => /^UPDATE `cmp_config` SET `valor`/.test(l)).join('\n'))
    t.igual([vOld('cotizaciones_minimas'), vOld('umbral_cotizacion_simple')], ['3', '1000'], 'con los valores de fábrica anteriores (1 y 2000) los UPDATE de m205 los llevan a 3 y 1000')

    // ------------------------------------------------------------------------------------------------------------------ bajo el umbral
    t.grupo('menos de $1,000: basta 1 cotización')
    const a = await nueva()
    await cotiza(a, 'a-1', 'Proveedor Uno', [999.99])
    await elegir('a-1')
    t.estado(await ir(a.folio), 200, '999.99 con UNA cotización pasa a autorización (< 1,000)')

    t.grupo('$1,000.00 o más exige 3 cotizaciones de proveedores distintos (el umbral es «menor a» estricto)')
    const b = await nueva()
    await cotiza(b, 'b-1', 'Proveedor Uno', [1000])
    await elegir('b-1')
    await esperaError(t, ir(b.folio), '1,000.00 con UNA cotización: rechazado', MSG3(1))
    t.igual(estado(b.folio), 'en_cotizacion', 'la requisición sigue en cotización')
    t.igual(msg(await ir(b.folio)), MSG3(1), 'el mensaje es el del SPEC, con el umbral y los conteos')
    await cotiza(b, 'b-2', 'Proveedor Dos', [1200])
    await esperaError(t, ir(b.folio), '1,000.00 con DOS cotizaciones: rechazado', MSG3(2))
    await cotiza(b, 'b-3', 'Proveedor Tres', [1100])
    t.estado(await ir(b.folio), 200, 'con TRES cotizaciones de proveedores distintos pasa')
    t.igual(estado(b.folio), 'en_autorizacion', 'queda en autorización')

    t.grupo('las cotizaciones del mismo proveedor (con variantes) no cuentan como distintas')
    const c = await nueva()
    await cotiza(c, 'c-1', 'Papelería del Centro', [1500])
    await elegir('c-1')
    await cotiza(c, 'c-2', 'Papelería del Centro', [1400])
    await cotiza(c, 'c-3', 'papeleria del centro', [1300])
    await esperaError(t, ir(c.folio), '3 cotizaciones del MISMO proveedor (igual y en minúsculas/sin acento): cuentan 1', MSG3(1))
    await cotiza(c, 'c-4', '  PAPELERÍA   DEL  CENTRO ', [1250])
    await esperaError(t, ir(c.folio), 'con mayúsculas, acentos y espacios de más tampoco suma', MSG3(1))
    await cotiza(c, 'c-5', 'Otra Papelería', [1600])
    await esperaError(t, ir(c.folio), 'con un segundo proveedor distinto cuenta 2', MSG3(2))
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.c-5', { activo: false }), 200, 'una cotización descartada (activo = false) no cuenta')
    await esperaError(t, ir(c.folio), 'descartada la 2.ª: vuelve a 1', MSG3(1))
    await cotiza(c, 'c-6', 'Tercer Proveedor', [1700])
    await cotiza(c, 'c-7', 'Cuarto Proveedor', [1800])
    t.estado(await ir(c.folio), 200, 'con 3 proveedores distintos activos (aunque haya duplicados y descartadas) pasa')

    t.grupo('«completa» = precio en todas las partidas')
    const d = await nueva(2)
    await cotiza(d, 'd-1', 'Proveedor Uno', [600, 300])   // 600 + 2*300 = 1,200
    await elegir('d-1')
    await cotiza(d, 'd-2', 'Proveedor Dos', [700, 350])
    await cotiza(d, 'd-3', 'Proveedor Tres', [650, null])   // incompleta: no cuenta
    await esperaError(t, ir(d.folio), 'la cotización con una partida sin precio no cuenta (hay 2)', MSG3(2))
    t.estado(await adq.post('cmp_cotizacion_items', { cotizacion_id: 'd-3', partida_id: d.parts[1], precio_unitario: 330 }), 201, 'se completa su precio')
    t.estado(await ir(d.folio), 200, 'ya con 3 completas pasa')
    const e = await nueva(2)
    await cotiza(e, 'e-1', 'Proveedor Uno', [90, null])
    await elegir('e-1')
    await esperaError(t, ir(e.folio), 'la cotización ELEGIDA debe traer todos los precios (si no, el monto subestima la compra)', 'precio de todas las partidas')

    t.grupo('el monto que cuenta es el total comparable (IVA sumado si no viene incluido)')
    const f = await nueva()
    await cotiza(f, 'f-1', 'Proveedor Uno', [900], { iva_incluido: false })   // 900 * 1.16 = 1,044
    await elegir('f-1')
    await esperaError(t, ir(f.folio), '900 + 16% = 1,044 >= 1,000: pide 3 cotizaciones', MSG3(1))
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.f-1', { iva_incluido: true }), 200, 'con el IVA incluido el total es 900')
    t.estado(await ir(f.folio), 200, '900 < 1,000: basta una')

    // ------------------------------------------------------------------------------------------------------------------ excepciones
    t.grupo('excepción documentada: con ella basta 1 cotización')
    const casos = [
      ['especializado', null, 'Producto especializado, proveedor único'],
      ['adjudicacion_directa', 'ceo', 'Adjudicación instruida por el CEO del grupo'],
      ['adjudicacion_directa', 'dga', 'Adjudicación instruida por la DGA'],
      ['urgencia', null, 'Urgencia: falla del equipo crítico'],
    ]
    const excFolios = []
    for (const [tipo, por, just] of casos) {
      const g = await nueva()
      await cotiza(g, `g-${tipo}-${por}`, 'Proveedor Único', [5000])
      await elegir(`g-${tipo}-${por}`)
      await esperaError(t, ir(g.folio), `${tipo}${por ? ' (' + por + ')' : ''}: sin excepción, 5,000 con una cotización se rechaza`, MSG3(1))
      t.estado(await patchReq(adq, g.folio, { excepcion_tipo: tipo, excepcion_instruida_por: por, excepcion_cotizaciones: just }), 200, `Adquisiciones documenta la excepción ${tipo}${por ? ' instruida por ' + por : ''}`)
      t.igual(exc(g.folio), { t: tipo, i: por, j: just }, 'queda guardada (tipo, quién instruyó y justificación)')
      t.estado(await ir(g.folio), 200, 'con la excepción basta 1 cotización: pasa a autorización')
      excFolios.push([g.folio, tipo, por, just])
    }
    t.grupo('excepción mal documentada se rechaza (guard y servidor)')
    const h = await nueva()
    await cotiza(h, 'h-1', 'Proveedor Único', [5000])
    await elegir('h-1')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'especializado', excepcion_cotizaciones: 'Es el único' }), 'justificación de menos de 15 caracteres', 'al menos 15 caracteres')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'especializado', excepcion_cotizaciones: '     corto     ' }), 'la justificación se mide sin espacios de los lados', 'al menos 15 caracteres')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'especializado' }), 'tipo sin justificación', 'al menos 15 caracteres')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'adjudicacion_directa', excepcion_cotizaciones: JUST }), 'adjudicación directa sin quién la instruyó', 'quién la instruyó')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'adjudicacion_directa', excepcion_instruida_por: 'cfo', excepcion_cotizaciones: JUST }), 'adjudicación instruida por alguien que no es CEO ni DGA', 'CEO o DGA')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'otra', excepcion_cotizaciones: JUST }), 'un tipo fuera del catálogo (especializado, adjudicación directa, urgencia)', 'especializado, adjudicación directa de CEO/DGA o urgencia')
    await esperaError(t, patchReq(adq, h.folio, { excepcion_tipo: 'urgencia', excepcion_cotizaciones: 'Urgente' }), 'la urgencia también exige la justificación de 15 caracteres', 'al menos 15 caracteres')
    t.estado(await patchReq(adq, h.folio, { excepcion_tipo: 'urgencia', excepcion_instruida_por: 'dga', excepcion_cotizaciones: JUST }), 200, 'urgencia con un «instruida por» sobrante: se normaliza')
    t.igual(exc(h.folio), { t: 'urgencia', i: null, j: JUST }, 'la urgencia no lleva «instruida por»')
    t.estado(await patchReq(adq, h.folio, { excepcion_tipo: null, excepcion_cotizaciones: null }), 200, 'se limpia')
    t.igual(exc(h.folio), { t: null, i: null, j: null }, 'ninguna de las rechazadas dejó datos')
    // justificación sin tipo (texto libre de antes): no es una excepción
    t.estado(await patchReq(adq, h.folio, { excepcion_cotizaciones: 'Único proveedor del mercado' }), 200, 'el texto libre de justificación SIN tipo se guarda (compatibilidad), pero no es excepción')
    await esperaError(t, ir(h.folio), 'sin tipo no cuenta como excepción: se piden las 3 cotizaciones', MSG3(1))
    // tipo especializado con «instruida por»: la API lo normaliza (solo la adjudicación directa lo lleva)
    t.estado(await patchReq(adq, h.folio, { excepcion_tipo: 'especializado', excepcion_instruida_por: 'ceo', excepcion_cotizaciones: JUST }), 200, 'especializado con un «instruida por» sobrante se normaliza')
    t.igual(exc(h.folio), { t: 'especializado', i: null, j: JUST }, 'y queda sin «instruida por»')
    t.estado(await patchReq(adq, h.folio, { excepcion_tipo: null }), 200, 'quitar el tipo quita la excepción')
    await esperaError(t, ir(h.folio), 'sin excepción vuelve a pedir las 3 cotizaciones', MSG3(1))
    // defensa del servidor aunque el guard se salte (por SQL): tipo sin justificación / adjudicación sin quién
    env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = 'especializado', excepcion_cotizaciones = NULL WHERE folio = ${sq(h.folio)}`)
    await esperaError(t, ir(h.folio), 'el SERVIDOR revisa la justificación al pasar a autorización (aunque el dato venga sin pasar por el guard)', 'al menos 15 caracteres')
    // CHECK de la base: coherencia entre tipo y quién instruye, y catálogo de tipos
    const mal = (sql) => env.sql(sql, { ignorarError: true }).status !== 0
    t.ok(mal(`UPDATE cmp_requisiciones SET excepcion_tipo = 'adjudicacion_directa', excepcion_instruida_por = NULL WHERE folio = ${sq(h.folio)}`), 'CHECK: adjudicación directa sin «instruida por» no entra a la base')
    t.ok(mal(`UPDATE cmp_requisiciones SET excepcion_tipo = 'especializado', excepcion_instruida_por = 'ceo' WHERE folio = ${sq(h.folio)}`), 'CHECK: «instruida por» sin adjudicación directa no entra a la base')
    t.ok(mal(`UPDATE cmp_requisiciones SET excepcion_tipo = 'otra' WHERE folio = ${sq(h.folio)}`), 'CHECK: un tipo fuera del catálogo no entra a la base')
    t.ok(!mal(`UPDATE cmp_requisiciones SET excepcion_tipo = 'urgencia' WHERE folio = ${sq(h.folio)}`), 'CHECK: el tipo «urgencia» sí es válido')
    env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = 'especializado' WHERE folio = ${sq(h.folio)}`)
    t.ok(mal(`UPDATE cmp_requisiciones SET excepcion_tipo = 'adjudicacion_directa', excepcion_instruida_por = 'cfo' WHERE folio = ${sq(h.folio)}`), 'CHECK: solo ceo o dga instruyen')
    env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = 'adjudicacion_directa', excepcion_instruida_por = 'dga', excepcion_cotizaciones = ${sq(JUST)} WHERE folio = ${sq(h.folio)}`)
    t.estado(await ir(h.folio), 200, 'una excepción completa y válida pasa (adjudicación directa instruida por DGA)')

    // ------------------------------------------------------------------------------------------------------------------ congelada y permisos
    t.grupo('la excepción queda congelada desde en_autorizacion')
    const [fz] = excFolios[0]
    t.igual(estado(fz), 'en_autorizacion', 'la requisición con excepción está en autorización')
    await esperaError(t, patchReq(adq, fz, { excepcion_cotizaciones: 'Otra justificación distinta y larga' }), 'no se cambia la justificación en autorización', 'ya no se puede cambiar')
    await esperaError(t, patchReq(A('admin'), fz, { excepcion_tipo: null }), 'ni siquiera admin quita la excepción en autorización', 'ya no se puede cambiar')
    await esperaError(t, patchReq(adq, fz, { excepcion_tipo: 'adjudicacion_directa', excepcion_instruida_por: 'dga' }), 'ni cambia el tipo', 'ya no se puede cambiar')
    t.igual(exc(fz).t, 'especializado', 'la excepción sigue igual')
    t.estado(await ir(fz, 'en_cotizacion'), 200, 'al regresar a cotización (ajuste) …')
    t.estado(await patchReq(adq, fz, { excepcion_cotizaciones: 'Justificación corregida tras el ajuste' }), 200, '… la excepción se puede editar de nuevo')
    t.estado(await ir(fz), 200, 'y se vuelve a pedir la autorización')

    t.grupo('quién escribe la excepción')
    const p = await nueva()
    await cotiza(p, 'p-1', 'Proveedor Uno', [5000])
    await elegir('p-1')
    t.estado(await patchReq(A('admin'), p.folio, { excepcion_tipo: 'especializado', excepcion_cotizaciones: JUST }), 200, 'admin documenta la excepción')
    t.estado(await patchReq(adq, p.folio, { excepcion_tipo: null, excepcion_cotizaciones: null }), 200, 'Adquisiciones la quita')
    for (const rol of ['finanzas', 'tesoreria', 'cuentas_por_pagar', 'capturista', 'mantenimiento', 'talento', 'solicitante']) {
      const r = await patchReq(A(rol), p.folio, { excepcion_tipo: 'especializado', excepcion_cotizaciones: JUST })
      t.ok(r.status >= 400 && r.status < 500, `${rol} NO escribe la excepción (HTTP ${r.status})`)
    }
    t.estado(await patchReq(anon, p.folio, { excepcion_tipo: 'especializado', excepcion_cotizaciones: JUST }), 401, 'anónimo NO escribe la excepción (401)')
    t.igual(exc(p.folio), { t: null, i: null, j: null }, 'la excepción sigue vacía')

    // ------------------------------------------------------------------------------------------------------------------ parámetros configurables
    t.grupo('el umbral y el mínimo son los de cmp_config (no valores fijos)')
    env.sql("UPDATE cmp_config SET valor = '5000' WHERE clave = 'umbral_cotizacion_simple'; UPDATE cmp_config SET valor = '2' WHERE clave = 'cotizaciones_minimas'")
    const u1 = await nueva()
    await cotiza(u1, 'u-1', 'Proveedor Uno', [4999.99])
    await elegir('u-1')
    t.estado(await ir(u1.folio), 200, 'con umbral 5,000: 4,999.99 con una cotización pasa')
    const u2 = await nueva()
    await cotiza(u2, 'u-2', 'Proveedor Uno', [5000])
    await elegir('u-2')
    await esperaError(t, ir(u2.folio), 'con umbral 5,000: 5,000.00 pide cotizaciones (y el mensaje usa el umbral real)', 'Para compras de $5,000 o más se requieren 2 cotizaciones de proveedores distintos (hay 1)')
    await cotiza(u2, 'u-3', 'Proveedor Dos', [5100])
    t.estado(await ir(u2.folio), 200, 'con mínimo 2: dos proveedores distintos bastan')
    env.sql("UPDATE cmp_config SET valor = '1' WHERE clave = 'cotizaciones_minimas'")
    const u3 = await nueva()
    await cotiza(u3, 'u-4', 'Proveedor Uno', [9000])
    await elegir('u-4')
    t.estado(await ir(u3.folio), 200, 'con mínimo 1 (Finanzas lo bajó) basta una cotización también por encima del umbral')
    env.sql("UPDATE cmp_config SET valor = '1000' WHERE clave = 'umbral_cotizacion_simple'; UPDATE cmp_config SET valor = '3' WHERE clave = 'cotizaciones_minimas'")

    // ------------------------------------------------------------------------------------------------------------------ registro < 100 intacto
    t.grupo('el registro de compra menor (< $100) sigue igual')
    const r1 = await nueva()
    t.estado(await adq.post('cmp_cotizaciones', { id: 'rg-1', folio: r1.folio, proveedor: 'Tienda', es_registro: true, elegida: true }), 201, 'registro')
    await adq.post('cmp_cotizacion_items', { cotizacion_id: 'rg-1', partida_id: r1.parts[0], precio_unitario: 99.99 })
    t.estado(await ir(r1.folio), 200, 'registro de 99.99 pasa sin cotizaciones ni excepción')

    // ------------------------------------------------------------------------------------------------------------------ RPC pública y correo
    t.grupo('cmp_ver_para_aprobar y el correo de solicitud muestran la excepción')
    const [fe, , , just0] = excFolios[0]
    // fe volvió a autorización con la justificación corregida: pide la ronda de ligas
    t.estado(await solicitar(fe), 200, 'solicitud de autorización (especializado)')
    const ver = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(fe) })).json
    t.igual(ver.excepcionCotizaciones, { tipo: 'especializado', instruidaPor: null, justificacion: 'Justificación corregida tras el ajuste' }, 'excepcionCotizaciones = { tipo, instruidaPor, justificacion }')
    t.ok(ver.cotizacionesCompletas === 1 && ver.cotizacionesRequeridas === 3 && ver.umbralCotizacionSimple === 1000, 'cotizacionesCompletas = 1, cotizacionesRequeridas = 3, umbralCotizacionSimple = 1000')
    t.ok(correo(fe).includes('Excepción de cotizaciones: Producto o servicio especializado</b> — Justificación corregida tras el ajuste'), 'el correo lleva «Excepción de cotizaciones: Producto o servicio especializado — <justificación>»')
    const [fd] = excFolios[2]
    t.estado(await solicitar(fd), 200, 'solicitud de autorización (adjudicación directa de DGA)')
    const verD = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(fd) })).json
    t.igual(verD.excepcionCotizaciones, { tipo: 'adjudicacion_directa', instruidaPor: 'dga', justificacion: casos[2][2] }, 'adjudicación directa: instruidaPor = dga')
    t.ok(correo(fd).includes('Excepción de cotizaciones: Adjudicación directa instruida por DGA</b> — ' + casos[2][2]), 'el correo dice «Adjudicación directa instruida por DGA — <justificación>»')
    const [fc] = excFolios[1]
    t.estado(await solicitar(fc), 200, 'solicitud de autorización (adjudicación directa del CEO)')
    t.ok(correo(fc).includes('Adjudicación directa instruida por CEO</b>'), 'y con el CEO: «instruida por CEO»')
    // sin excepción: 3 cotizaciones
    t.estado(await solicitar(b.folio), 200, 'solicitud de autorización de la requisición con 3 cotizaciones')
    const verB = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(b.folio) })).json
    t.ok(verB.excepcionCotizaciones === null && verB.cotizacionesCompletas === 3 && verB.cotizacionesRequeridas === 3, 'sin excepción: excepcionCotizaciones = null, 3 completas de 3 requeridas')
    t.ok(!correo(b.folio).includes('Excepción de cotizaciones'), 'y el correo no lleva leyenda de excepción')
    // bajo el umbral
    t.estado(await solicitar(a.folio), 200, 'solicitud de autorización (999.99)')
    const verA = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(a.folio) })).json
    t.ok(verA.excepcionCotizaciones === null && verA.cotizacionesCompletas === 1 && verA.cotizacionesRequeridas === 1, 'bajo el umbral: requeridas = 1')
    // compra menor: ninguna requerida
    t.estado(await solicitar(r1.folio), 200, 'solicitud de autorización (registro de compra menor)')
    const verR = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(r1.folio) })).json
    t.ok(verR.cotizacionesRequeridas === 0 && verR.cotizacionesCompletas === 0 && verR.cotizaciones[0].esRegistro === true, 'registro < $100: 0 cotizaciones requeridas (el registro no cuenta como cotización)')
    // y se autoriza con el flujo normal
    t.estado(await anon.rpc('cmp_aprobar_por_token', { p_token: token(fe), p_decision: 'aprobada', p_comentario: null }), 200, 'Finanzas aprueba la compra con excepción')
    t.igual(estado(fe), 'autorizada', 'queda autorizada')

    t.grupo('aviso informativo a Dirección al enviar a autorización con excepción (aviso_excepcion_cotizaciones)')
    const avisos = (folio) => env.sql(`SELECT para_correo c, para_nombre n, asunto a, cuerpo_html h, tipo t, requisicion_id r, estado e FROM cmp_notificaciones WHERE requisicion_id = ${sq(folio)} AND tipo = 'aviso_excepcion_cotizaciones' ORDER BY created_at, id`)
    const av = avisos(fe)
    t.igual(av.map((v) => v.c), ['direccion@ejemplo.mx'], 'especializado: UN aviso, solo al participante ACTIVO con rol direccion (no al inactivo ni a otros roles)')
    t.ok(av[0].t === 'aviso_excepcion_cotizaciones' && av[0].r === fe && av[0].e === 'pendiente' && av[0].n === 'Dirección Demo', 'fila de cmp_notificaciones: tipo, requisicion_id = folio, estado pendiente, nombre del destinatario')
    t.igual(av[0].a, `Para tu conocimiento: excepción de cotizaciones en compra de $5,000.00 · ${fe}`, 'asunto: «Para tu conocimiento: excepción de cotizaciones en compra de $<monto> · <folio>»')
    t.ok(av[0].h.includes(fe) && av[0].h.includes('5,000.00') && av[0].h.includes('Proveedor') && av[0].h.includes('Solicitante') && av[0].h.includes('Mantenimiento'), 'trae folio, monto, proveedor y solicitante con su área')
    t.ok(av[0].h.includes('Excepción de cotizaciones: Producto o servicio especializado') && av[0].h.includes('Justificación corregida tras el ajuste'), 'trae el tipo de excepción y la justificación')
    t.ok(av[0].h.includes('no requiere tu autorización') && !/<a\s/i.test(av[0].h) && !av[0].h.includes('/compras/aprobar') && !/CLABE|direccion_fiscal/i.test(av[0].h), 'sin botones ni ligas ni token (Dirección no autoriza) y sin CLABE ni dirección fiscal')
    t.igual(env.sql(`SELECT COUNT(*) c FROM cmp_tokens WHERE aprobador_correo = 'direccion@ejemplo.mx'`)[0].c, '0', 'Dirección no recibe ningún token de aprobación')
    t.igual(avisos(fd).length, 1, 'adjudicación directa (DGA): un aviso')
    t.estado(await solicitar(fd), 200, 'si se vuelve a solicitar la liga en el mismo envío …')
    t.igual(avisos(fd).length, 1, '… el aviso NO se repite (una sola vez por envío a autorización)')
    t.ok(avisos(fd)[0]?.h.includes('Excepción de cotizaciones: Adjudicación directa instruida por DGA'), 'adjudicación directa: el aviso dice quién la instruyó (DGA)')
    t.ok(avisos(fc)[0]?.h.includes('Adjudicación directa instruida por CEO'), '… y con el CEO')
    const fu = excFolios[3][0]
    t.estado(await solicitar(fu), 200, 'solicitud de autorización (urgencia)')
    t.ok(avisos(fu)[0]?.h.includes('Excepción de cotizaciones: Urgencia</b> — ' + casos[3][2]), 'urgencia: leyenda «Excepción de cotizaciones: Urgencia — <justificación>» en el aviso a Dirección')
    t.ok(correo(fu).includes('Excepción de cotizaciones: Urgencia</b> — ' + casos[3][2]), '… y en el correo de Finanzas')
    const verU = (await anon.rpc('cmp_ver_para_aprobar', { p_token: token(fu) })).json
    t.igual(verU.excepcionCotizaciones, { tipo: 'urgencia', instruidaPor: null, justificacion: casos[3][2] }, 'cmp_ver_para_aprobar: excepcionCotizaciones.tipo = urgencia')
    // un envío nuevo (ajuste y de vuelta a autorización) vuelve a avisar, una vez
    t.estado(await ir(fc, 'en_cotizacion'), 200, 'ajuste: la requisición del CEO vuelve a cotización …')
    t.estado(await ir(fc), 200, '… y se envía otra vez a autorización')
    t.estado(await solicitar(fc), 200, 'segunda solicitud')
    t.igual(avisos(fc).length, 2, 'el segundo ENVÍO a autorización genera su propio aviso (2 en total)')
    t.estado(await solicitar(fc), 200, 'y repetir la solicitud no suma')
    t.igual(avisos(fc).length, 2, 'sigue en 2')
    // ausentes: 3 cotizaciones, bajo el umbral, registro, o excepción documentada pero innecesaria
    t.igual([avisos(b.folio).length, avisos(a.folio).length, avisos(r1.folio).length], [0, 0, 0], 'sin aviso con 3 cotizaciones, bajo $1,000 ni en un registro de compra menor')
    const ii = await nueva()
    await cotiza(ii, 'i-1', 'Proveedor Uno', [2000])
    await elegir('i-1')
    await cotiza(ii, 'i-2', 'Proveedor Dos', [2100])
    await cotiza(ii, 'i-3', 'Proveedor Tres', [2200])
    t.estado(await patchReq(adq, ii.folio, { excepcion_tipo: 'urgencia', excepcion_cotizaciones: 'Urgencia que al final no hizo falta' }), 200, 'excepción documentada pero con 3 cotizaciones completas')
    t.estado(await ir(ii.folio), 200, 'pasa a autorización')
    t.estado(await solicitar(ii.folio), 200, 'solicitud')
    t.igual(avisos(ii.folio).length, 0, 'si hay 3 cotizaciones la excepción no se usa: sin aviso a Dirección')
    t.igual(env.sql(`SELECT COUNT(*) c FROM cmp_notificaciones WHERE tipo = 'aviso_excepcion_cotizaciones' AND para_correo <> 'direccion@ejemplo.mx'`)[0].c, '0', 'ningún aviso fue a otro destinatario (ni al inactivo ni a Finanzas)')

    t.grupo('el seguimiento público no muestra nada de esto')
    const sp = await x.crear({ solicitanteId: 'p-s1', ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })
    env.sql(`UPDATE cmp_requisiciones SET excepcion_tipo = 'especializado', excepcion_cotizaciones = ${sq(JUST)} WHERE folio = ${sq(sp.folio)}`)
    const cons = await anon.rpc('cmp_consultar_requisicion', { p_folio: sp.folio, p_token: sp.token })
    t.estado(cons, 200, 'cmp_consultar_requisicion responde')
    t.ok(!/excepci|instruid|especializado|umbral|cotizaciones/i.test(cons.texto), 'su respuesta no incluye la excepción, quién la instruyó, ni umbrales ni cotizaciones')
    t.ok(!cons.texto.includes(JUST), 'ni la justificación')
  } finally {
    try { mysql(`DROP DATABASE IF EXISTS \`${dbB}\``) } catch { /* ya no está */ }
    if (envOld) await envOld.detener()
    await env.detener()
  }
  return t.resumen()
}
