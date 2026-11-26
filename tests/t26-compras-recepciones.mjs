// Compra → recepciones pendientes → alta en inventario (equipos y material) por cada custodio. En la plataforma, este tramo lo orquesta el
// cliente por la API genérica (quasar-app/src/lib/compras/recepciones.js: generarRecepcionesPendientes y confirmarRecepcion); la base solo
// pone permisos (política por destino), restricciones, nada-se-borra y bitácora. Esta suite recorre EXACTAMENTE esas llamadas.
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('t26-compras-recepciones')
  const env = await entorno('t26', { usuariosExtra: [['finA', 'finanzas']] })
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      { id: 'p-uriel', nombre: 'Uriel Demo', correo: 'uriel@ejemplo.mx', area: 'Infraestructura', roles: ['solicitante', 'infraestructura'] },
      { id: 'p-mtto', nombre: 'Gerente Mtto', correo: 'mtto@ejemplo.mx', area: 'Mantenimiento', roles: ['mantenimiento'] },
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', roles: ['comprador'] },
      { id: 'p-f1', nombre: 'Finanzas Uno', correo: 'f1@ejemplo.mx', roles: ['finanzas'] },
      { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', roles: ['tesoreria'] },
    ])
    ligar(env, 'finA', 'p-f1')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Una compra con partidas de TI, de mantenimiento (serializado y material) y sin inventario, hasta «comprada»')
    const r = await x.crear({
      solicitanteId: 'p-uriel', ubicaciones: ['suc-bolivia'], urgencia: 'normal', paraQuien: 'Nuevo ingreso Ventas',
      partidas: [
        { categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 2 },
        { categoriaId: 'cat-herramienta', producto: 'Escaleras', cantidad: 3 },
        { categoriaId: 'cat-ferreteria', producto: 'Pijas', cantidad: 50 },
        { categoriaId: 'cat-papeleria', producto: 'Plumones', cantidad: 5 },
      ],
    })
    const folio = r.folio
    const partes = env.sql(`SELECT id, num FROM cmp_partidas WHERE folio = ${sq(folio)} ORDER BY num`)
    t.ok(partes.length === 4, 'cuatro partidas')
    await x.cambiar('adquisiciones', folio, 'en_cotizacion')
    t.estado(await adq.post('cmp_cotizaciones', { id: 'k1', folio, proveedor: 'Proveedor Total', elegida: true }), 201, 'cotización elegida')
    const precios = [14000, 800, 2.5, 30]
    t.estado(await adq.post('cmp_cotizacion_items', partes.map((p, i) => ({ cotizacion_id: 'k1', partida_id: p.id, precio_unitario: precios[i] }))), 201, 'con precios por partida')
    const total = 2 * 14000 + 3 * 800 + 50 * 2.5 + 5 * 30
    t.ok((await anon.rpc('t2_interna', { p_fn: 'monto_elegido', p_args: [folio] })).json === total, `monto elegido ${total}`)
    await x.cambiar('adquisiciones', folio, 'en_autorizacion')
    await adq.rpc('cmp_solicitar_autorizacion', { p_folio: folio, p_nivel: 'finanzas', p_asunto: 'a', p_html: '{{LIGA_APROBAR}}' })
    const tok = env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(folio)} LIMIT 1`)[0].token
    t.ok((await anon.rpc('cmp_aprobar_por_token', { p_token: tok, p_decision: 'aprobada', p_comentario: null })).json.estado === 'autorizada', 'autorizada por liga')
    t.estado(await A('tesoreria').post('cmp_dinero', { id: 'dn1', folio, tipo: 'entrega_efectivo', monto: total, folio_caja_chica: 'CC-1' }), 201, 'tesorería entrega el dinero')
    t.estado(await x.cambiar('tesoreria', folio, 'fondeada'), 200, 'fondeada')
    // Lo comprado (costo real distinto de la cotización en una partida)
    const reales = [14100, 800, 2.5, 30]
    t.estado(await adq.post('cmp_compras', partes.map((p, i) => ({ id: `cp${i + 1}`, folio, partida_id: p.id, cantidad_comprada: [2, 3, 50, 5][i], costo_unitario_real: reales[i], proveedor: 'Proveedor Total', numero_factura: 'F-100', ticket_url: 'https://ejemplo.mx/ticket.pdf', registrado_por: 'Mauricio' }))), 201, 'adquisiciones registra lo comprado')
    t.estado(await x.cambiar('adquisiciones', folio, 'comprada'), 200, 'comprada')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Recepciones pendientes (generarRecepcionesPendientes): quién las crea y qué restricciones tienen')
    const mk = (i, p, destino, cant, datos = {}) => ({ id: `rec-${folio}-${i}`, folio, partida_id: p.id, destino, cantidad: cant, estado: 'pendiente', datos: { producto: 'x', compraRef: `${folio}#${p.num}`, costoUnitarioReal: 1, ...datos }, equipo_ids: [] })
    const recTi = mk(1, partes[0], 'ti', 2, { producto: 'Laptop', costoUnitarioReal: 14100, proveedor: 'Proveedor Total', numeroFactura: 'F-100', fechaCompra: '2026-10-27', paraQuien: 'Nuevo ingreso Ventas', familiaSugeridaId: 'fam-laptops' })
    const recMt = mk(2, partes[1], 'mantenimiento', 3, { producto: 'Escaleras', costoUnitarioReal: 800, familiaSugeridaId: 'fam-herramienta' })
    const recMat = mk(3, partes[2], 'mantenimiento', 50, { producto: 'Pijas', costoUnitarioReal: 2.5, familiaSugeridaId: 'fam-material' })
    await esperaError(t, A('capturista').post('cmp_recepciones', recTi), 'el custodio no crea recepciones', 'permiso', 403)
    await esperaError(t, A('mantenimiento').post('cmp_recepciones', recMt), 'ni el de mantenimiento', 'permiso', 403)
    await esperaError(t, A('finanzas').post('cmp_recepciones', recTi), 'ni finanzas', 'permiso', 403)
    await esperaError(t, anon.post('cmp_recepciones', recTi), 'ni un anónimo', 'sesión', 401)
    await esperaError(t, adq.post('cmp_recepciones', { ...recTi, cantidad: 0 }), 'cantidad debe ser > 0', 'regla de la base', 400)
    await esperaError(t, adq.post('cmp_recepciones', { ...recTi, destino: 'compras' }), 'destino solo ti o mantenimiento', 'regla de la base', 400)
    await esperaError(t, adq.post('cmp_recepciones', { ...recTi, estado: 'rara' }), 'estado solo pendiente o confirmada', 'regla de la base', 400)
    await esperaError(t, adq.post('cmp_recepciones', { ...recTi, partida_id: 'no-existe' }), 'la partida debe existir', 'Referencia inválida', 409)
    t.estado(await adq.post('cmp_recepciones', [recTi, recMt, recMat]), 201, 'Adquisiciones crea las 3 recepciones pendientes (la de papelería no genera inventario)')
    const rs = (await adq.get('cmp_recepciones', `folio=eq.${folio}&order=id`)).json
    t.ok(rs.length === 3 && rs.every((q) => q.estado === 'pendiente' && Array.isArray(q.equipo_ids) && q.equipo_ids.length === 0 && q.datos && typeof q.datos === 'object' && q.confirmado_por === null && q.fecha_confirmacion === null), 'quedan pendientes, con datos (objeto JSON) y equipo_ids vacío (arreglo JSON)')
    t.ok(rs[0].datos.compraRef === `${folio}#1` && rs[0].datos.familiaSugeridaId === 'fam-laptops' && rs[0].cantidad === 2, 'los datos precargados llegan intactos')
    t.estado(await adq.post('cmp_notificaciones', { id: 'nt1', para_correo: 'uriel@ejemplo.mx', para_nombre: 'Uriel', asunto: 'Recepción pendiente', cuerpo_html: '<p>x</p>', tipo: 'recepcion_pendiente', requisicion_id: folio }), 201, 'el aviso a los custodios se encola (cmp_notificaciones)')
    // lectura
    t.ok((await A('capturista').get('cmp_recepciones', `folio=eq.${folio}`)).json.length === 3, 'capturista (Soporte) ve las recepciones')
    t.ok((await A('mantenimiento').get('cmp_recepciones', `folio=eq.${folio}`)).json.length === 3, 'mantenimiento las ve')
    t.ok((await A('finanzas').get('cmp_recepciones', `folio=eq.${folio}`)).json.length === 3, 'finanzas las ve')
    for (const u of ['tesoreria', 'solicitante', 'talento']) t.estado(await A(u).get('cmp_recepciones'), 403, `${u} no las ve`)
    t.estado(await anon.get('cmp_recepciones'), 401, 'anónimo no las ve')
    t.estado(await A('admin').delete('cmp_recepciones', `folio=eq.${folio}`), 405, 'nada se borra: DELETE rechazado')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_recepciones WHERE folio = ${sq(folio)}`) === 3, 'las 3 recepciones siguen')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Cada custodio confirma SOLO lo suyo')
    const conf = (u, id, extra = {}) => A(u).patch('cmp_recepciones', `id=eq.${id}`, { estado: 'confirmada', confirmado_por: `Usuario ${u}`, fecha_confirmacion: new Date().toISOString(), ...extra })
    await esperaError(t, conf('mantenimiento', recTi.id), 'mantenimiento no confirma una recepción de TI', 'permiso', 403)
    await esperaError(t, conf('capturista', recMt.id), 'Soporte no confirma una de mantenimiento', 'permiso', 403)
    await esperaError(t, conf('adquisiciones', recTi.id), 'Adquisiciones no confirma (solo crea)', 'permiso', 403)
    await esperaError(t, conf('finanzas', recTi.id), 'finanzas tampoco', 'permiso', 403)
    t.ok(x.cuenta(`SELECT 1 FROM cmp_recepciones WHERE folio = ${sq(folio)} AND estado = 'confirmada'`) === 0, 'ninguna se confirmó')
    await esperaError(t, A('capturista').patch('cmp_recepciones', `id=eq.${recTi.id}`, { destino: 'mantenimiento' }), 'el custodio no puede cambiar el destino (sacaría la fila de su alcance)', 'permiso', 403)
    await esperaError(t, A('capturista').patch('cmp_recepciones', `id=eq.${recTi.id}`, { folio: 'REQ-00000000-000000' }), 'ni la requisición ni la clave se reescriben', '', [400, 403, 409])

    // Soporte confirma las laptops: un equipo por unidad con compra_ref único (como confirmarRecepcion)
    const cap = A('capturista')
    const equipo = (i) => ({ id: `eq-${folio}-${i}`, familia_id: 'fam-laptops', modelo: 'Laptop', ubicacion_id: 'of-adquisiciones', proveedor: 'Proveedor Total', fecha_compra: '2026-10-27', numero_factura: 'F-100', costo_total: 14100, factura_url: 'https://ejemplo.mx/ticket.pdf', estado: 'disponible', notas: `Compra ${folio}`, compra_ref: `${folio}#1#${i}` })
    t.estado(await cap.post('inv_equipos', equipo(1)), 201, 'Soporte da de alta el equipo 1')
    t.estado(await cap.post('inv_equipos', equipo(2)), 201, 'y el equipo 2')
    await esperaError(t, cap.post('inv_equipos', { ...equipo(2), id: 'eq-otro' }), 'el mismo compra_ref no se duplica (reintento seguro)', 'restricción única', 409)
    const c1 = await conf('capturista', recTi.id, { equipo_ids: [equipo(1).id, equipo(2).id], datos: { ...recTi.datos, familiaSugeridaId: 'fam-laptops' } })
    t.estado(c1, 200, 'Soporte confirma la recepción de TI')
    const q1 = (await adq.get('cmp_recepciones', `id=eq.${recTi.id}`)).json[0]
    t.ok(q1.estado === 'confirmada' && q1.confirmado_por === 'Usuario capturista' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(q1.fecha_confirmacion) && q1.equipo_ids.length === 2 && q1.datos.compraRef === `${folio}#1`, 'quedó confirmada con quién, cuándo y los ids de los equipos')
    t.ok(x.cuenta(`SELECT 1 FROM inv_equipos WHERE compra_ref LIKE ${sq(folio + '#1#%')}`) === 2 && Number(env.sql(`SELECT SUM(costo_total) v FROM inv_equipos WHERE compra_ref LIKE ${sq(folio + '#1#%')}`)[0].v) === 28200, 'dos equipos en inventario por 28,200 en total (costo real × 2)')
    t.ok(x.cuenta(`SELECT 1 FROM inv_bitacora WHERE tabla = 'cmp_recepciones' AND registro_id = ${sq(recTi.id)} AND accion = 'UPDATE' AND usuario_nombre = 'Usuario capturista'`) === 1, 'la confirmación queda en la bitácora con quién la hizo')
    t.ok(x.cuenta(`SELECT 1 FROM inv_bitacora WHERE tabla = 'inv_equipos' AND registro_id = ${sq(equipo(1).id)} AND accion = 'INSERT'`) === 1, 'y el alta del equipo también')

    // Mantenimiento: equipo serializado (herramienta) y material por cantidad (entrada)
    const mt = A('mantenimiento')
    const herr = (i) => ({ id: `eq-${folio}-h${i}`, familia_id: 'fam-herramienta', modelo: 'Escaleras', ubicacion_id: 'of-adquisiciones', costo_total: 800, estado: 'disponible', compra_ref: `${folio}#2#${i}` })
    for (const i of [1, 2, 3]) t.estado(await mt.post('inv_equipos', herr(i)), 201, `Mantenimiento da de alta la herramienta ${i}`)
    t.estado(await conf('mantenimiento', recMt.id, { equipo_ids: [1, 2, 3].map((i) => herr(i).id) }), 200, 'Mantenimiento confirma la recepción de herramienta')
    t.estado(await mt.post('inv_materiales', { id: `mat-${folio}`, familia_id: 'fam-material', nombre: 'Pijas', unidad_medida: 'pieza', cantidad_actual: 0, minimo: 0, costo_unitario: 2.5, ubicacion_id: 'of-adquisiciones', notas: `Compra ${folio}` }), 201, 'crea el material (stock maestro)')
    t.estado(await mt.post('inv_materiales_entradas', { id: `ent-${folio}`, material_id: `mat-${folio}`, fecha: '2026-10-27', cantidad: 50, costo_unitario: 2.5, proveedor: 'Proveedor Total', numero_factura: 'F-100', quien_recibio: 'Usuario mantenimiento', compra_ref: `${folio}#3` }), 201, 'registra la entrada de 50 piezas con su compra_ref')
    await esperaError(t, mt.post('inv_materiales_entradas', { id: 'ent-dup', material_id: `mat-${folio}`, fecha: '2026-10-27', cantidad: 50, compra_ref: `${folio}#3` }), 'la misma entrada no se duplica (compra_ref único)', 'restricción única', 409)
    t.estado(await conf('mantenimiento', recMat.id, { datos: { ...recMat.datos, materialId: `mat-${folio}`, entradaMaterialId: `ent-${folio}` } }), 200, 'confirma la recepción de material')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_recepciones WHERE folio = ${sq(folio)} AND estado = 'confirmada'`) === 3, 'las 3 recepciones confirmadas')
    t.ok((await A('admin').get('cmp_recepciones', `folio=eq.${folio}&estado=eq.pendiente`)).json.length === 0, 'ya no hay pendientes')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Entrega y trazabilidad de punta a punta')
    {
      t.estado(await x.cambiar('capturista', folio, 'entregada', 'Recibido por Soporte'), 200, 'el custodio puede marcar «entregada» (rol permitido por la matriz)')
      const h = env.sql(`SELECT a_estado, usuario FROM cmp_historial WHERE folio = ${sq(folio)} ORDER BY fecha, id`)
      t.ok(h.map((y) => y.a_estado).join() === 'recibida,en_cotizacion,en_autorizacion,autorizada,fondeada,comprada,entregada' && h[6].usuario === 'Usuario capturista', 'historial completo con quién hizo cada paso')
      t.ok(h[3].usuario === 'Finanzas Uno', 'la autorización por liga queda a nombre del aprobador')
      const dif = env.sql(`SELECT SUM(cantidad_comprada * costo_unitario_real) v FROM cmp_compras WHERE folio = ${sq(folio)}`)[0].v
      t.ok(Number(dif) === 2 * 14100 + 3 * 800 + 50 * 2.5 + 5 * 30, 'lo realmente comprado sale de cmp_compras (con los costos reales)')
      t.estado(await A('tesoreria').post('cmp_dinero', { id: 'dn2', folio, tipo: 'comprobacion', monto: Number(dif) }), 201, 'tesorería registra la comprobación')
      t.estado(await A('tesoreria').post('cmp_dinero', { id: 'dn3', folio, tipo: 'devolucion_cambio', monto: 0 }), 201, 'y la devolución de cambio')
      await esperaError(t, A('tesoreria').patch('cmp_dinero', 'id=eq.dn2', { monto: 1 }), 'cmp_dinero es append-only: no se modifica', 'permiso', 403)
      const upd = env.sql("UPDATE cmp_dinero SET monto = 1 WHERE id = 'dn2'", { ignorarError: true })
      t.ok(/inmutable/i.test(upd.error), 'ni escribiendo directo en la base')
      t.ok((await A('finanzas').get('cmp_compras', `folio=eq.${folio}`)).json.length === 4 && (await A('capturista').get('cmp_compras')).status === 403, 'finanzas ve lo comprado; Soporte no')
      await esperaError(t, adq.patch('cmp_compras', 'id=eq.cp1', { costo_unitario_real: -1 }), 'el costo real no puede ser negativo', 'regla de la base', 400)
      await esperaError(t, adq.post('cmp_compras', { id: 'cp9', folio, partida_id: partes[0].id, cantidad_comprada: 0, costo_unitario_real: 1 }), 'ni la cantidad comprada cero', 'regla de la base', 400)
    }
  } finally {
    await env.detener()
  }
  return t.resumen()
}
