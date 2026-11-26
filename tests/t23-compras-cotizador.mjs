// Port de scenario-cotizador.mjs (PGlite, 96 aserciones): migración 020. Criterios de comparación, total comparable
// = (Σ precio×cantidad − descuento + flete) × (1 + IVA si no está incluido), congelamiento al salir de cotización,
// cmp_ver_para_aprobar con criterios, tolerancia y compatibilidad con cotizaciones «de siempre».
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, atajos, esperaError, sq } from './fixtures/compras-lib.mjs'

// El análisis de la app (TypeScript compilado) es opcional: si no está, esas aserciones se omiten.
const BUNDLE = process.env.DGA_ANALISIS_BUNDLE || 'C:/Users/RUBNSA~1/AppData/Local/Temp/claude/C--Users-Rub-n-Sandoval-OneDrive-Desktop-PLATAFORMA-DGA-INVENTARIOS-SIS-Y-MAN/ccb2a9cc-1df7-4dd0-bf19-71b260522683/scratchpad/pglite-test/analisis.bundle.mjs'

/** Total comparable de la app (misma fórmula que totalComparableDe de analisisCotizaciones.js). */
const redondea2 = (n) => Math.round(Number((n * 100).toFixed(6))) / 100
function totalJs(sub, c, iva) {
  const desc = Math.min(Math.max(Number(c.descuento_monto) || 0, 0), Math.max(sub, 0))
  const flete = Math.max(Number(c.flete) || 0, 0)
  const base = sub - desc + flete
  return redondea2(c.iva_incluido !== false ? base : base * (1 + iva / 100))
}

export async function correr() {
  const t = new Pruebas('t23-compras-cotizador')
  const env = await entorno('t23')
  let A_ = null
  try { if (fs.existsSync(BUNDLE)) A_ = await import(pathToFileURL(BUNDLE).href) } catch { A_ = null }
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      { id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] },
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', area: 'Compras', ubicacion_id: 'of-compras', roles: ['comprador'] },
      { id: 'p-f1', nombre: 'Finanzas Uno', correo: 'f1@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
      { id: 'p-dir', nombre: 'Direccion Demo', correo: 'dir@ejemplo.mx', area: 'Dirección', roles: ['direccion'] },
      { id: 'p-ceo1', nombre: 'CEO Uno', correo: 'ceo1@ejemplo.mx', area: 'Dirección', roles: ['ceo'] },
    ])
    const interna = async (fn, ...args) => (await anon.rpc('t2_interna', { p_fn: fn, p_args: args })).json

    let seq = 0
    /** Requisición en cotización con partidas {cantidad}; devuelve { folio, partidas:[{id,cantidad}] }. */
    async function nuevaReq(cantidades = [10, 5]) {
      seq++
      const r = await x.crear({ solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: cantidades.map((c, i) => ({ categoriaId: 'cat-limpieza', producto: `Producto ${i + 1}`, cantidad: c })) })
      await x.cambiar('adquisiciones', r.folio, 'en_cotizacion')
      const partidas = env.sql(`SELECT id, cantidad FROM cmp_partidas WHERE folio = ${sq(r.folio)} ORDER BY num`)
      return { folio: r.folio, partidas }
    }
    let cseq = 0
    /** Inserta una cotización (como Adquisiciones) con precios por partida y columnas extra. */
    async function cotizar(req, precios, extra = {}) {
      const id = `ct${++cseq}`
      const fila = { id, folio: req.folio, proveedor: extra.proveedor ?? `Proveedor ${cseq}`, ...extra }
      const r1 = await adq.post('cmp_cotizaciones', fila)
      if (r1.status !== 201) throw new Error('cotizar: ' + r1.texto)
      const items = precios.map((p, i) => (p === null ? null : { cotizacion_id: id, partida_id: req.partidas[i].id, precio_unitario: p })).filter(Boolean)
      if (items.length) {
        const r2 = await adq.post('cmp_cotizacion_items', items)
        if (r2.status !== 201) throw new Error('items: ' + r2.texto)
      }
      return id
    }
    const monto = async (id) => Number(await interna('monto_cotizacion', id))

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Columnas nuevas y defaults')
    {
      const cols = env.sql("SELECT COLUMN_NAME n, DATA_TYPE dt, IS_NULLABLE nu, COLUMN_DEFAULT df FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cmp_cotizaciones'")
      const c = Object.fromEntries(cols.map((y) => [y.n, y]))
      for (const k of ['descuento_monto', 'flete', 'iva_incluido', 'garantia_meses', 'garantia_responsable', 'dias_credito', 'anticipo_pct', 'distribuidor_autorizado', 'soporte_tecnico', 'vigencia_hasta', 'acepta_devoluciones', 'calificacion_proveedor']) t.ok(!!c[k], `existe la columna ${k}`)
      t.ok(Number(c.descuento_monto.df) === 0 && c.descuento_monto.nu === 'NO', 'descuento_monto: 0 y no nulo')
      t.ok(Number(c.flete.df) === 0 && c.flete.nu === 'NO', 'flete: 0 y no nulo')
      t.ok(Number(c.iva_incluido.df) === 1 && c.iva_incluido.nu === 'NO', 'iva_incluido: true y no nulo')
      t.ok(['garantia_meses', 'garantia_responsable', 'dias_credito', 'anticipo_pct', 'distribuidor_autorizado', 'soporte_tecnico', 'vigencia_hasta', 'acepta_devoluciones', 'calificacion_proveedor'].every((k) => c[k].nu === 'YES' && c[k].df === null), 'criterios opcionales: nulos sin default (sin dato)')
      t.ok(c.vigencia_hasta.dt === 'date', 'vigencia_hasta es date')
      const cfg = Object.fromEntries(env.sql("SELECT clave, valor FROM cmp_config WHERE clave IN ('iva_pct', 'cotizador_pesos')").map((r) => [r.clave, r.valor]))
      t.ok(Number(cfg.iva_pct) === 16, 'cmp_config iva_pct = 16')
      const p = JSON.parse(cfg.cotizador_pesos)
      t.ok(p.precio === 40 && p.garantia === 15 && p.entrega === 10 && p.credito === 10 && p.respaldo === 15 && p.condiciones === 5 && p.calificacion === 5, 'cotizador_pesos por defecto (40/15/10/10/15/5/5)')
      t.ok(Object.values(p).reduce((s, v) => s + v, 0) === 100, 'los pesos suman 100')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Cotización "de siempre" (solo columnas viejas): mismo total, criterios sin dato')
    const r1 = await nuevaReq([10, 5])
    {
      const id = await cotizar(r1, [100, 200], { tiempo_entrega_dias: 4, calidad: 'Buena', condiciones: 'Contado' })
      const f = (await adq.get('cmp_cotizaciones', `id=eq.${id}`)).json[0]
      t.ok(Number(f.descuento_monto) === 0 && Number(f.flete) === 0 && f.iva_incluido === true, 'defaults: descuento 0, flete 0, IVA incluido')
      t.ok(f.garantia_meses === null && f.dias_credito === null && f.distribuidor_autorizado === null && f.calificacion_proveedor === null && f.vigencia_hasta === null, 'criterios nuevos en null')
      t.ok(f.calidad === 'Buena' && f.condiciones === 'Contado', 'calidad y condiciones (notas) se conservan')
      t.ok((await monto(id)) === 2000, 'total = Σ precio × cantidad = 2,000 (igual que antes de 020)')
      t.ok((await monto('no-existe')) === 0, 'cotización inexistente = 0')
      const vacia = `ct${++cseq}`
      await adq.post('cmp_cotizaciones', { id: vacia, folio: r1.folio, proveedor: 'Sin precios', flete: 99 })
      t.ok((await monto(vacia)) === 0, 'sin ningún precio: total 0 aunque tenga flete')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Restricciones (CHECK)')
    {
      const base = (extra) => adq.post('cmp_cotizaciones', { id: `chk${++cseq}`, folio: r1.folio, proveedor: 'X', ...extra })
      await esperaError(t, base({ garantia_responsable: 'otro' }), 'garantia_responsable fuera de lista', 'regla de la base', 400)
      await esperaError(t, base({ anticipo_pct: 101 }), 'anticipo > 100', 'regla de la base', 400)
      await esperaError(t, base({ anticipo_pct: -1 }), 'anticipo < 0', 'regla de la base', 400)
      await esperaError(t, base({ calificacion_proveedor: 6 }), 'calificación 6', 'regla de la base', 400)
      await esperaError(t, base({ calificacion_proveedor: 0 }), 'calificación 0', 'regla de la base', 400)
      await esperaError(t, base({ dias_credito: -1 }), 'crédito negativo', 'regla de la base', 400)
      await esperaError(t, base({ garantia_meses: 241 }), 'garantía > 240 meses', 'regla de la base', 400)
      await esperaError(t, base({ descuento_monto: -5 }), 'descuento negativo', 'regla de la base', 400)
      await esperaError(t, base({ flete: -5 }), 'flete negativo', 'regla de la base', 400)
      t.estado(await base({ garantia_responsable: 'fabricante' }), 201, 'garantia_responsable fabricante válido')
      t.estado(await base({ anticipo_pct: 100 }), 201, 'anticipo 100 válido')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Total comparable (descuento, flete, IVA)')
    {
      const rq = await nuevaReq([10, 5])
      const a = await cotizar(rq, [100, 200], { descuento_monto: 100, flete: 50 })
      t.ok((await monto(a)) === 1950, 'A: (2,000 − 100 + 50) = 1,950')
      const b = await cotizar(rq, [90, 190], { iva_incluido: false })
      t.ok((await monto(b)) === 2146, 'B: 1,850 sin IVA incluido → 2,146 (× 1.16)')
      const c = await cotizar(rq, [95, 180], { descuento_monto: 50, flete: 100 })
      t.ok((await monto(c)) === 1900, 'C: (1,850 − 50 + 100) = 1,900')
      const d = await cotizar(rq, [10, 10], { descuento_monto: 99999, flete: 30 })
      t.ok((await monto(d)) === 30, 'descuento mayor al subtotal no da negativo: solo queda el flete (30)')
      const parcial = await cotizar(rq, [100, null], { iva_incluido: false })
      t.ok((await monto(parcial)) === 1160, 'cotización incompleta: total parcial con IVA (1,000 × 1.16)')
      env.sql("UPDATE cmp_config SET valor = '8' WHERE clave = 'iva_pct'")
      t.ok((await monto(b)) === 1998, 'iva_pct configurable: con 8 %, B = 1,998')
      env.sql("UPDATE cmp_config SET valor = '16' WHERE clave = 'iva_pct'")
      t.ok((await monto(b)) === 2146, 'de vuelta a 16 %')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Mismo total en el servidor y en la app (150 cotizaciones al azar)')
    {
      const rq = await nuevaReq([3, 2.5, 7, 1])
      let mal = 0
      let n = 0
      let semilla = 12345
      const rnd = () => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla / 0x7fffffff }
      for (const iva of [16, 8, 10.5]) {
        env.sql(`UPDATE cmp_config SET valor = '${iva}' WHERE clave = 'iva_pct'`)
        const lote = []
        for (let i = 0; i < 50; i++) {
          const precios = rq.partidas.map(() => redondea2(rnd() * 5000 + 0.01))
          const extra = { descuento_monto: rnd() < 0.5 ? redondea2(rnd() * 3000) : 0, flete: rnd() < 0.5 ? redondea2(rnd() * 400) : 0, iva_incluido: rnd() < 0.5 }
          lote.push({ id: `rnd${++cseq}`, precios, extra })
        }
        t.estado(await adq.post('cmp_cotizaciones', lote.map((l) => ({ id: l.id, folio: rq.folio, proveedor: 'P ' + l.id, ...l.extra }))), 201, `lote de 50 cotizaciones (IVA ${iva})`)
        t.estado(await adq.post('cmp_cotizacion_items', lote.flatMap((l) => l.precios.map((p, j) => ({ cotizacion_id: l.id, partida_id: rq.partidas[j].id, precio_unitario: p })))), 201, `y sus precios (IVA ${iva})`)
        for (const l of lote) {
          const sub = rq.partidas.reduce((s, p, j) => s + l.precios[j] * Number(p.cantidad), 0)
          const js = A_ ? A_.totalComparableDe(sub, { descuentoMonto: l.extra.descuento_monto, flete: l.extra.flete, ivaIncluido: l.extra.iva_incluido }, iva).total : totalJs(sub, l.extra, iva)
          const sql = await monto(l.id)
          n++
          if (Math.abs(js - sql) > 0.0001) { mal++; if (mal < 5) console.log('    difiere', { precios: l.precios, extra: l.extra, iva, js, sql }) }
        }
      }
      env.sql("UPDATE cmp_config SET valor = '16' WHERE clave = 'iva_pct'")
      t.ok(mal === 0, `${n} totales al azar idénticos entre cmp_monto_cotizacion y totalComparableDe (${mal} diferencias)`)
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Monto autorizado y umbrales usan el total comparable')
    {
      const rq = await nuevaReq([1])
      const a = await cotizar(rq, [52000], { descuento_monto: 3000 })
      t.ok((await monto(a)) === 49000, 'descuento hace que baje del umbral de aviso a Dirección: 49,000')
      t.igual(await interna('niveles', 49000), ['finanzas'], 'niveles: solo Finanzas (49,000)')
      const b = await cotizar(rq, [45000], { iva_incluido: false })
      t.ok((await monto(b)) === 52200, 'sin IVA incluido: 45,000 → 52,200')
      t.igual(await interna('niveles', 52200), ['finanzas'], 'niveles: sigue siendo solo Finanzas (52,200 > 50,000 solo avisa a Dirección, ya no aprueba)')
      t.estado(await adq.patch('cmp_cotizaciones', `id=eq.${b}`, { elegida: true }), 200, 'se elige la cotización B')
      t.ok(Number(await interna('monto_elegido', rq.folio)) === 52200, 'monto elegido = total comparable (52,200)')
      t.estado(await x.cambiar('adquisiciones', rq.folio, 'en_autorizacion'), 200, 'pasa a autorización')
      await esperaError(t, adq.patch('cmp_requisiciones', `folio=eq.${rq.folio}`, { monto_autorizado: 45000 }), 'el monto autorizado no puede ser el subtotal sin IVA', 'monto autorizado', 400)
      t.estado(await adq.patch('cmp_requisiciones', `folio=eq.${rq.folio}`, { monto_autorizado: 52200 }), 200, 'el monto autorizado sí puede ser el total comparable')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Edición durante la cotización y bitácora')
    {
      const rq = await nuevaReq([2])
      const id = await cotizar(rq, [500], { proveedor: 'Bitacora SA' })
      t.estado(await adq.patch('cmp_cotizaciones', `id=eq.${id}`, { garantia_meses: 12, garantia_responsable: 'fabricante', dias_credito: 30, anticipo_pct: 20, distribuidor_autorizado: true, soporte_tecnico: false, vigencia_hasta: '2026-12-31', acepta_devoluciones: true, calificacion_proveedor: 4 }), 200, 'Adquisiciones captura los criterios mientras cotiza')
      const f = (await adq.get('cmp_cotizaciones', `id=eq.${id}`)).json[0]
      t.ok(f.garantia_meses === 12 && f.dias_credito === 30 && Number(f.anticipo_pct) === 20 && f.distribuidor_autorizado === true && f.soporte_tecnico === false && f.calificacion_proveedor === 4 && f.vigencia_hasta === '2026-12-31', 'quedaron guardados')
      const bit = env.sql(`SELECT antes, despues FROM inv_bitacora WHERE tabla = 'cmp_cotizaciones' AND registro_id = ${sq(id)} AND accion = 'UPDATE' ORDER BY fecha DESC LIMIT 1`)
      t.ok(bit.length === 1 && JSON.parse(bit[0].despues).garantia_meses === 12 && JSON.parse(bit[0].antes).garantia_meses === null, 'la bitácora guarda antes/después de los criterios nuevos')
      t.estado(await adq.delete('cmp_cotizaciones', `id=eq.${id}`), 405, 'las cotizaciones no se borran (DELETE rechazado)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_cotizaciones WHERE id = ${sq(id)}`) === 1, 'el registro sigue ahí')
      t.estado(await adq.patch('cmp_cotizaciones', `id=eq.${id}`, { activo: false, elegida: false, justificacion: 'Descartada: precio' }), 200, 'descartar = activo false (con motivo)')
      t.ok(env.sql(`SELECT activo FROM cmp_cotizaciones WHERE id = ${sq(id)}`)[0].activo === '0', 'queda inactiva, no se borra')
      const fin = await A('finanzas').patch('cmp_cotizaciones', `id=eq.${id}`, { garantia_meses: 1 })
      t.ok(fin.status === 403 && env.sql(`SELECT garantia_meses g FROM cmp_cotizaciones WHERE id = ${sq(id)}`)[0].g === '12', 'Finanzas no puede editar cotizaciones (permisos: no cambia nada)')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Congelamiento al salir de cotización (columnas nuevas incluidas)')
    {
      const rq = await nuevaReq([4])
      const cot = await cotizar(rq, [1000], { proveedor: 'Congelada SA', garantia_meses: 6, dias_credito: 15, distribuidor_autorizado: true, calificacion_proveedor: 5, vigencia_hasta: '2099-01-01' })
      await adq.patch('cmp_cotizaciones', `id=eq.${cot}`, { elegida: true })
      t.estado(await x.cambiar('adquisiciones', rq.folio, 'en_autorizacion'), 200, 'pasa a autorización')
      const pc = (b) => adq.patch('cmp_cotizaciones', `id=eq.${cot}`, b)
      await esperaError(t, pc({ garantia_meses: 99 }), 'no se cambia garantía_meses en autorización', 'ya no admite', 400)
      await esperaError(t, pc({ descuento_monto: 500 }), 'no se agrega descuento en autorización (cambiaría el monto)', 'ya no admite', 400)
      await esperaError(t, pc({ iva_incluido: false }), 'no se cambia el IVA en autorización', 'ya no admite', 400)
      await esperaError(t, pc({ calificacion_proveedor: 1, distribuidor_autorizado: false }), 'no se cambia la calificación ni el respaldo', 'ya no admite', 400)
      await esperaError(t, adq.post('cmp_cotizaciones', { id: 'tarde', folio: rq.folio, proveedor: 'Tarde SA', garantia_meses: 12 }), 'no se agregan cotizaciones nuevas en autorización', 'ya no admite', 400)
      await esperaError(t, adq.patch('cmp_cotizacion_items', `cotizacion_id=eq.${cot}`, { precio_unitario: 1 }), 'ni precios', 'ya no admite', 400)
      const sd = env.sql(`UPDATE cmp_cotizaciones SET flete = 10 WHERE id = ${sq(cot)}`, { ignorarError: true })
      t.ok(/ya no admite/.test(sd.error), 'ni siquiera escribiendo directo en la base (el trigger de la base manda)')
      const f = env.sql(`SELECT garantia_meses, dias_credito, descuento_monto FROM cmp_cotizaciones WHERE id = ${sq(cot)}`)[0]
      t.ok(Number(f.garantia_meses) === 6 && Number(f.dias_credito) === 15 && Number(f.descuento_monto) === 0, 'los datos de la cotización quedaron intactos')
      t.ok((await monto(cot)) === 4000, 'y su total sigue siendo 4,000')
      await esperaError(t, A('admin').rpc('t2_writer', { p_tabla: 'cmp_cotizaciones', p_op: 'actualizar', p_donde: { id: cot }, p_fila: { flete: 10 } }), 'el guard de la aplicación también lo impide por la puerta trasera', 'ya no admite', 400)
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('cmp_ver_para_aprobar con criterios (liga pública)')
    {
      const rq = await nuevaReq([10, 5])
      const dia = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10)
      const hoy = dia(0); const futuro = dia(40); const pasado = dia(-6)
      const a = await cotizar(rq, [100, 200], { proveedor: 'Proveedor A', tiempo_entrega_dias: 5, descuento_monto: 100, flete: 50, garantia_meses: 12, garantia_responsable: 'proveedor', dias_credito: 30, anticipo_pct: 0, distribuidor_autorizado: true, soporte_tecnico: true, vigencia_hasta: futuro, acepta_devoluciones: true, calificacion_proveedor: 4 })
      void a
      await cotizar(rq, [90, 190], { proveedor: 'Proveedor B', tiempo_entrega_dias: 3, iva_incluido: false, garantia_meses: 24, garantia_responsable: 'fabricante', dias_credito: 0, anticipo_pct: 50, distribuidor_autorizado: true, vigencia_hasta: pasado, acepta_devoluciones: false, calificacion_proveedor: 5 })
      const c = await cotizar(rq, [95, 180], { proveedor: 'Proveedor C', descuento_monto: 50, flete: 100 })
      await cotizar(rq, [70, null], { proveedor: 'Proveedor D (parcial)' })
      const descartada = await cotizar(rq, [1, 1], { proveedor: 'Descartada SA' })
      await adq.patch('cmp_cotizaciones', `id=eq.${descartada}`, { activo: false, justificacion: 'Descartada: x' })
      await adq.patch('cmp_cotizaciones', `id=eq.${c}`, { elegida: true })
      t.estado(await x.cambiar('adquisiciones', rq.folio, 'en_autorizacion'), 200, 'pasa a autorización')
      t.estado(await adq.rpc('cmp_solicitar_autorizacion', { p_folio: rq.folio, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: '<p>{{NOMBRE}}</p><a href="{{LIGA_APROBAR}}">A</a>' }), 200, 'solicita la autorización')
      const tok = env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(rq.folio)} AND nivel = 'finanzas' ORDER BY aprobador_correo LIMIT 1`)[0].token
      const v = (await anon.rpc('cmp_ver_para_aprobar', { p_token: tok })).json
      t.ok(v && Number(v.ivaPct) === 16, 'trae la tasa de IVA vigente (16)')
      t.ok(v.pesos && v.pesos.precio === 40 && v.pesos.calificacion === 5, 'trae los pesos del puntaje')
      t.ok(v.cotizaciones.length === 4, 'solo cotizaciones activas (4; la descartada no sale)')
      const vA = v.cotizaciones.find((y) => y.proveedor === 'Proveedor A')
      t.ok(vA && vA.garantiaMeses === 12 && vA.garantiaResponsable === 'proveedor' && vA.diasCredito === 30 && Number(vA.anticipoPct) === 0 && vA.distribuidorAutorizado === true && vA.soporteTecnico === true && vA.aceptaDevoluciones === true && vA.calificacionProveedor === 4 && vA.vigenciaHasta === futuro, 'criterios de A completos')
      t.ok(vA.tiempoEntregaDias === 5 && Number(vA.descuentoMonto) === 100 && Number(vA.flete) === 50 && vA.ivaIncluido === true && vA.completa === true && Number(vA.subtotal) === 2000 && Number(vA.total) === 1950, 'A: subtotal 2,000, descuento 100, flete 50, total 1,950, completa')
      const vB = v.cotizaciones.find((y) => y.proveedor === 'Proveedor B')
      t.ok(vB.ivaIncluido === false && Number(vB.total) === 2146 && Number(vB.anticipoPct) === 50, 'B: sin IVA incluido, total 2,146 y anticipo 50')
      const vC = v.cotizaciones.find((y) => y.proveedor === 'Proveedor C')
      t.ok(vC.garantiaMeses === null && vC.distribuidorAutorizado === null && vC.elegida === true && Number(vC.total) === 1900, 'C: sin criterios (null), elegida, total 1,900')
      t.ok(v.cotizaciones.find((y) => y.proveedor.startsWith('Proveedor D')).completa === false, 'D: incompleta')
      t.ok(Number(v.monto) === 1900, 'monto = total de la elegida (1,900)')
      if (A_) {
        const entradas = v.cotizaciones.map((y, i) => ({ id: `c${i + 1}`, proveedor: y.proveedor, subtotal: Number(y.subtotal), completa: y.completa, descuentoMonto: y.descuentoMonto === null ? undefined : Number(y.descuentoMonto), flete: y.flete === null ? undefined : Number(y.flete), ivaIncluido: y.ivaIncluido === false ? false : undefined, tiempoEntregaDias: y.tiempoEntregaDias ?? undefined, garantiaMeses: y.garantiaMeses ?? undefined, garantiaResponsable: y.garantiaResponsable ?? undefined, diasCredito: y.diasCredito ?? undefined, anticipoPct: y.anticipoPct === null ? undefined : Number(y.anticipoPct), distribuidorAutorizado: y.distribuidorAutorizado ?? undefined, soporteTecnico: y.soporteTecnico ?? undefined, vigenciaHasta: y.vigenciaHasta ?? undefined, aceptaDevoluciones: y.aceptaDevoluciones ?? undefined, calificacionProveedor: y.calificacionProveedor ?? undefined }))
        const an = A_.analizarCotizaciones(entradas, { pesos: A_.normalizarPesos(v.pesos), ivaPct: Number(v.ivaPct), hoy })
        t.ok(an.filas.every((f, i) => Math.abs(f.total - Number(v.cotizaciones[i].total)) < 0.005), 'los totales que calcula la app con los datos de la RPC coinciden EXACTAMENTE con los del servidor')
        const fB = an.filas.find((f) => f.proveedor === 'Proveedor B')
        t.ok(fB.alertas.some((y) => y.id === 'vencida') && fB.alertas.some((y) => y.label === 'Pide 50% de anticipo'), 'la liga puede mostrar "Cotización vencida" y "Pide 50% de anticipo" (B)')
        t.ok(an.filas.find((f) => f.proveedor.startsWith('Proveedor D')).elegible === false && an.recomendadaId !== 'c4', 'una cotización incompleta no se recomienda')
        t.ok(an.masBarataId === 'c3', 'más barata = C (1,900) entre las completas')
      } else {
        for (let i = 0; i < 4; i++) t.omitida('análisis de la app (analisis.bundle.mjs no disponible)')
      }
      const html = await interna('resumen_aprobacion_html', rq.folio)
      t.ok(html.includes('Proveedor A') && html.includes('1,950.00') && html.includes('2,146.00') && html.includes('IVA sumado al total') && html.includes('Entrega: 5 d') && html.includes('Garantía: 24 m') && !html.includes('Descartada SA'), 'el correo armado por el servidor lleva el comparativo (totales, garantía, entrega) sin las descartadas')
      t.ok(!/<script|javascript:/i.test(html), 'el HTML del correo no lleva scripts')
      await esperaError(t, anon.rpc('cmp_subtotal_cotizacion', { p_cotizacion_id: c }), 'el anónimo no ejecuta el helper cmp_subtotal_cotizacion (no es RPC)', 'función', 404)
      await esperaError(t, anon.rpc('cmp_comparativo_html', { p_folio: rq.folio }), 'ni cmp_comparativo_html', 'función', 404)
      await esperaError(t, anon.rpc('cmp_monto_cotizacion', { p_cotizacion_id: c }), 'ni cmp_monto_cotizacion', 'función', 404)
      t.ok((await anon.rpc('cmp_ver_para_aprobar', { p_token: 'no-es-token' })).json === null, 'token inválido → null')
      const cuerpo = env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(rq.folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0].cuerpo_html
      t.ok(cuerpo.includes('https://app.ejemplo.mx/compras/aprobar/') && !cuerpo.includes('{{'), 'el correo con liga sigue sustituyendo los marcadores')
      const dflt = env.sql("SELECT 1 v FROM cmp_config WHERE clave = 'cotizador_pesos'")
      t.ok(dflt.length === 1, 'la configuración de pesos existe')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Cotizaciones previas a 020 (solo columnas viejas) y migraciones idempotentes')
    {
      const rq = await nuevaReq([4, 2])
      // Cotizaciones «legadas» escritas directo (solo columnas de 013): conservan total y quedan con defaults
      env.sql(`INSERT INTO cmp_cotizaciones (id, folio, proveedor, tiempo_entrega_dias, calidad, condiciones, elegida) VALUES ('legacy1', ${sq(rq.folio)}, 'Proveedor Legado', 3, 'Buena', 'Contado', 1), ('legacy2', ${sq(rq.folio)}, 'Otro Legado', 5, NULL, NULL, 0)`)
      env.sql(`INSERT INTO cmp_cotizacion_items (cotizacion_id, partida_id, precio_unitario) VALUES ('legacy1', ${sq(rq.partidas[0].id)}, 150.5), ('legacy1', ${sq(rq.partidas[1].id)}, 99.99), ('legacy2', ${sq(rq.partidas[0].id)}, 160), ('legacy2', ${sq(rq.partidas[1].id)}, 90)`)
      t.ok((await monto('legacy1')) === 801.98 && (await monto('legacy2')) === 820, 'las cotizaciones legadas conservan su total (801.98 y 820)')
      t.ok(Number(await interna('monto_elegido', rq.folio)) === 801.98, 'el monto elegido de la requisición es el de la legada elegida')
      const l = env.sql("SELECT proveedor, calidad, condiciones, elegida, tiempo_entrega_dias, descuento_monto, flete, iva_incluido, garantia_meses, calificacion_proveedor FROM cmp_cotizaciones WHERE id = 'legacy1'")[0]
      t.ok(l.proveedor === 'Proveedor Legado' && l.calidad === 'Buena' && l.condiciones === 'Contado' && l.elegida === '1' && l.tiempo_entrega_dias === '3', 'datos previos intactos (proveedor, calidad, condiciones, elegida, entrega)')
      t.ok(Number(l.descuento_monto) === 0 && Number(l.flete) === 0 && l.iva_incluido === '1' && l.garantia_meses === null && l.calificacion_proveedor === null, 'quedan con defaults y criterios sin dato')
      env.sql(`UPDATE cmp_config SET valor = '{"precio":70,"garantia":10,"entrega":5,"credito":5,"respaldo":5,"condiciones":3,"calificacion":2}' WHERE clave = 'cotizador_pesos'`)
      env.sql("UPDATE cmp_config SET valor = '10' WHERE clave = 'iva_pct'")
      t.ok(env.migrar().status === 0 && env.migrar().status === 0, 'las migraciones se pueden correr varias veces sin error')
      t.ok(JSON.parse(env.sql("SELECT valor FROM cmp_config WHERE clave = 'cotizador_pesos'")[0].valor).precio === 70 && Number(env.sql("SELECT valor FROM cmp_config WHERE clave = 'iva_pct'")[0].valor) === 10, 'sin pisar pesos ni IVA configurados')
      t.ok(x.cuenta("SELECT 1 FROM cmp_config WHERE clave IN ('iva_pct', 'cotizador_pesos')") === 2, 'no duplica configuración')
      env.sql("UPDATE cmp_config SET valor = '16' WHERE clave = 'iva_pct'")
    }
  } finally {
    await env.detener()
  }
  return t.resumen()
}
