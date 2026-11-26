// Port de scenario.mjs (PGlite, 60 aserciones): ciclo de vida de una requisición de Compras Indirectas, de punta a punta, por HTTP.
// Cubre: formulario y directorio públicos, alta con validaciones, consulta por token, cotización y congelamiento, solicitud de autorización,
// aprobación por liga (un solo nivel, un solo uso), append-only, nada se borra, dinero, compra, entrega, rechazo y roles.
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('t21-compras-ciclo')
  const env = await entorno('t21')
  try {
    const x = atajos(env)
    const { anon, A } = x
    participantes(env, [
      { id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] },
      { id: 'p-uriel', nombre: 'Uriel Demo', correo: 'uriel@ejemplo.mx', area: 'Infraestructura', ubicacion_id: 'of-soporte-infraestructura', roles: ['solicitante', 'infraestructura'] },
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', area: 'Compras', ubicacion_id: 'of-compras', roles: ['comprador'] },
      { id: 'p-f1', nombre: 'Finanzas Uno', correo: 'f1@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
      { id: 'p-f2', nombre: 'Finanzas Dos', correo: 'f2@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
      { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', area: 'Tesorería', roles: ['tesoreria'] },
      { id: 'p-dir', nombre: 'Direccion Demo', correo: 'dir@ejemplo.mx', area: 'Dirección', roles: ['direccion'] },
    ])
    // 022: un usuario con rol finanzas solo decide si está ligado a un participante aprobador del directorio
    ligar(env, 'finanzas', 'p-f1')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Anónimo')
    await esperaError(t, anon.get('cmp_requisiciones'), 'anon no lee requisiciones', 'sesión', 401)
    await esperaError(t, anon.get('cmp_tokens'), 'anon no lee tokens', 'sesión', 401)
    const dir = await anon.rpc('cmp_directorio_publico')
    t.ok(dir.status === 200 && dir.json.length === 2 && !('correo' in dir.json[0]) && !/@/.test(dir.texto), `directorio público sin correos (${dir.json?.length} solicitantes)`)
    const form = await anon.rpc('cmp_formulario_publico')
    t.ok(form.json.categorias.length === 8 && form.json.catalogo.length > 100, 'formulario público: 8 categorías y catálogo')

    const payload = (extra = {}) => ({
      solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia', 'suc-brasil-1'], urgencia: 'normal', paraQuien: null,
      partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 4, distribucion: { 'suc-bolivia': 2, 'suc-brasil-1': 2 } }, { categoriaId: 'cat-papeleria', producto: 'Plumones', cantidad: 2 }],
      ...extra,
    })
    const crear = (p) => anon.rpc('cmp_crear_requisicion', { payload: p })
    await esperaError(t, crear(payload({ solicitanteId: 'p-mau' })), 'solo solicitantes del directorio', 'directorio', 400)
    await esperaError(t, crear(payload({ ubicaciones: ['no-existe'] })), 'sucursal inválida', 'sucursal', 400)
    await esperaError(t, crear(payload({ partidas: [] })), 'sin partidas', 'partida', 400)
    await esperaError(t, crear(payload({ solicitanteId: 'p-uriel', partidas: [{ categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 1 }] })), 'TI exige para quién', 'tecnolog', 400)
    await esperaError(t, crear(payload({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 4, distribucion: { 'suc-bolivia': 1 } }] })), 'reparto debe sumar', 'suma', 400)
    const r1 = (await crear(payload())).json
    t.ok(/^REQ-\d{8}-\d{6}$/.test(r1.folio) && r1.token.length === 64, `crear requisición ${r1.folio}`)
    const r2 = (await crear(payload({ solicitanteId: 'p-uriel', paraQuien: 'Nuevo ingreso Ventas', partidas: [{ categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 1 }] }))).json
    t.ok(r2.folio !== r1.folio, `folio único aunque sea el mismo segundo (${r2.folio})`)
    const noti = env.sql(`SELECT tipo, para_correo FROM cmp_notificaciones WHERE requisicion_id = ${sq(r1.folio)} ORDER BY created_at`)
    t.ok(noti.length === 2 && noti.some((n) => n.para_correo === 'ana@ejemplo.mx') && noti.some((n) => n.para_correo === 'mau@ejemplo.mx'), 'outbox: solicitante y comprador')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(r1.folio)}`) === 1, 'historial inicial sellado')

    const cons = (await anon.rpc('cmp_consultar_requisicion', { p_folio: r1.folio, p_token: r1.token })).json
    t.ok(cons && cons.estado === 'recibida' && cons.partidas.length === 2 && cons.sucursales.length === 2, 'consulta pública con token')
    t.ok(!JSON.stringify(cons).match(/proveedor|monto|precio|costo|correo|token/i), 'consulta pública sin proveedor/precios/montos/correo/token')
    t.ok((await anon.rpc('cmp_consultar_requisicion', { p_folio: r1.folio, p_token: 'x'.repeat(64) })).json === null, 'token inválido → null')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Adquisiciones: cotización y transiciones')
    const cambiar = (u, folio, a, com) => x.cambiar(u, folio, a, com ?? null)
    await esperaError(t, cambiar('adquisiciones', r1.folio, 'autorizada'), 'recibida→autorizada ilegal', 'no permitida', 400)
    await esperaError(t, cambiar('tesoreria', r1.folio, 'en_cotizacion'), 'tesorería no cotiza', 'no puede', 400)
    t.estado(await cambiar('adquisiciones', r1.folio, 'en_cotizacion'), 200, 'recibida→en_cotizacion')
    t.igual(x.estado(r1.folio), 'en_cotizacion', 'el estado quedó en cotización')
    await esperaError(t, cambiar('adquisiciones', r1.folio, 'en_autorizacion'), 'sin cotización elegida no pasa a autorización', 'cotización ganadora', 400)
    const parts = env.sql(`SELECT id, cantidad FROM cmp_partidas WHERE folio = ${sq(r1.folio)} ORDER BY num`)
    const adq = A('adquisiciones')
    t.estado(await adq.post('cmp_cotizaciones', { id: 'c1', folio: r1.folio, proveedor: 'Proveedor A', tiempo_entrega_dias: 2, registrado_por: 'Mauricio' }), 201, 'adquisiciones registra la cotización')
    t.estado(await adq.post('cmp_cotizacion_items', [{ cotizacion_id: 'c1', partida_id: parts[0].id, precio_unitario: 5000 }, { cotizacion_id: 'c1', partida_id: parts[1].id, precio_unitario: 100 }]), 201, 'y sus precios')
    t.estado(await adq.patch('cmp_cotizaciones', 'id=eq.c1', { elegida: true }), 200, 'la elige')
    await esperaError(t, adq.patch('cmp_requisiciones', `folio=eq.${r1.folio}`, { monto_autorizado: 5 }), 'monto autorizado debe ser el de la cotización', 'monto autorizado', 400)
    t.estado(await cambiar('adquisiciones', r1.folio, 'en_autorizacion'), 200, 'pasa a autorización')
    t.ok((await adq.rpc('t2_interna', { p_fn: 'monto_elegido', p_args: [r1.folio] })).json === 20200, 'monto elegido = 20,200')
    await esperaError(t, adq.patch('cmp_cotizaciones', 'id=eq.c1', { proveedor: 'X' }), 'cotización bloqueada en autorización', 'ya no admite', 400)
    const sol = await adq.rpc('cmp_solicitar_autorizacion', { p_folio: r1.folio, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: '<p>{{NOMBRE}}</p><a href="{{LIGA_APROBAR}}">A</a>' })
    t.ok(sol.status === 200 && sol.json === 2, 'tokens emitidos a los 2 de Finanzas')
    t.estado(await adq.get('cmp_tokens'), 403, 'adquisiciones no lee tokens')
    t.estado(await adq.get('cmp_notificaciones'), 403, 'adquisiciones no lee la bandeja')
    const toks = env.sql(`SELECT token, aprobador_correo FROM cmp_tokens WHERE folio = ${sq(r1.folio)} AND nivel = 'finanzas' ORDER BY aprobador_correo`)
    const cuerpo = env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(r1.folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0].cuerpo_html
    t.ok(cuerpo.includes('https://app.ejemplo.mx/compras/aprobar/') && !cuerpo.includes('{{'), 'liga con token sustituida en el correo')
    t.ok(!/token/i.test(sol.texto), 'los tokens jamás se devuelven al navegador')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Aprobación por token (un solo nivel: Finanzas)')
    const aprobar = (tok, d, c) => anon.rpc('cmp_aprobar_por_token', { p_token: tok, p_decision: d, p_comentario: c ?? null })
    await esperaError(t, aprobar('zzz', 'aprobada'), 'token inválido', 'no es válida', 400)
    await esperaError(t, aprobar(toks[0].token, 'rechazada'), 'rechazo exige comentario', 'motivo', 400)
    const ver = (await anon.rpc('cmp_ver_para_aprobar', { p_token: toks[0].token })).json
    t.ok(ver && ver.monto === 20200 && ver.nivel === 'finanzas' && ver.cotizaciones.length === 1, 'ver_para_aprobar con monto y cotización')
    const a1 = (await aprobar(toks[0].token, 'aprobada', 'Va')).json
    t.ok(a1.estado === 'autorizada', `Finanzas aprueba y queda autorizada: un solo nivel (${a1.mensaje})`)
    await esperaError(t, aprobar(toks[0].token, 'aprobada'), 'liga de un solo uso', 'ya fue utilizada', 400)
    await esperaError(t, aprobar(toks[1].token, 'aprobada'), 'basta uno: la liga del otro de Finanzas queda consumida', 'ya fue utilizada', 400)
    t.ok(x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(r1.folio)} AND nivel <> 'finanzas'`) === 0, 'no se emitió ningún token de Dirección ni de CEOs')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(r1.folio)} AND tipo = 'aviso_direccion'`) === 0, '20,200 no rebasa 50,000: Dirección no recibe aviso')
    const dn = env.sql(`SELECT tipo, monto FROM cmp_dinero WHERE folio = ${sq(r1.folio)}`)
    t.ok(dn.length === 1 && dn[0].tipo === 'solicitud' && Number(dn[0].monto) === 20200, 'solicitud de dinero automática')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(r1.folio)} AND tipo = 'tesoreria_fondos'`) === 1, 'correo a Tesorería')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(r1.folio)}`) === 1, '1 aprobación registrada (basta Finanzas)')
    t.ok(Number(env.sql(`SELECT monto_autorizado m FROM cmp_requisiciones WHERE folio = ${sq(r1.folio)}`)[0].m) === 20200, 'monto autorizado fijado')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Append-only / nunca borrar')
    const upd = env.sql(`UPDATE cmp_aprobaciones SET comentario = 'x'`, { ignorarError: true })
    t.ok(/inmutable/i.test(upd.error), 'aprobaciones no se actualizan (la base lo rechaza: tabla inmutable)')
    // 021: un DELETE nunca borra: la API lo rechaza (405), lo registra en bitácora y avisa a Dirección.
    for (const tabla of ['cmp_dinero', 'cmp_historial', 'cmp_requisiciones', 'cmp_participantes']) {
      const antes = x.cuenta(`SELECT 1 FROM ${tabla}`)
      const d = await A('admin').delete(tabla, 'id=eq.x')
      t.ok(antes > 0 && d.status === 405 && x.cuenta(`SELECT 1 FROM ${tabla}`) === antes, `${tabla}: DELETE se rechaza (405), no se borra nada (${antes} filas)`)
    }
    const antesDinero = x.cuenta('SELECT 1 FROM cmp_dinero')
    t.estado(await A('tesoreria').delete('cmp_dinero'), 405, 'tesorería tampoco borra cmp_dinero')
    t.ok(x.cuenta('SELECT 1 FROM cmp_dinero') === antesDinero, 'cmp_dinero intacto')
    t.ok(x.cuenta(`SELECT 1 FROM inv_bitacora WHERE accion = 'intento_borrado' AND tabla = 'cmp_dinero' AND usuario_nombre = 'Usuario tesoreria'`) >= 1, 'el intento de tesorería quedó en bitácora')
    t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE tipo = 'alerta_seguridad' AND para_correo = 'dir@ejemplo.mx'`) >= 1, 'Dirección recibió un correo de alerta de seguridad')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Dinero, compra, entrega')
    const tes = A('tesoreria')
    await esperaError(t, cambiar('tesoreria', r1.folio, 'fondeada'), 'sin entrega registrada no pasa a fondeada', 'entrega', 400)
    await esperaError(t, adq.post('cmp_dinero', { id: 'd1', folio: r1.folio, tipo: 'entrega_efectivo', monto: 20200 }), 'adquisiciones no entrega dinero', 'permiso', 403)
    t.estado(await tes.post('cmp_dinero', { id: 'd1', folio: r1.folio, tipo: 'entrega_efectivo', monto: 20200, folio_caja_chica: 'CC-1', familia_gasto: 'Limpieza', receptor: 'Mauricio', registrado_por: 'Omar' }), 201, 'tesorería registra la entrega')
    t.estado(await tes.patch('cmp_requisiciones', `folio=eq.${r1.folio}`, { folio_caja_chica: 'CC-1', familia_gasto: 'Limpieza', receptor_efectivo: 'Mauricio' }), 200, 'y los datos de caja chica')
    t.estado(await cambiar('tesoreria', r1.folio, 'fondeada'), 200, 'autorizada→fondeada')
    await esperaError(t, cambiar('adquisiciones', r1.folio, 'comprada'), 'sin compras registradas no pasa a comprada', 'compró', 400)
    t.estado(await adq.post('cmp_compras', { id: 'co1', folio: r1.folio, partida_id: parts[0].id, cantidad_comprada: 4, costo_unitario_real: 5000, proveedor: 'Proveedor A' }), 201, 'adquisiciones registra la compra')
    t.estado(await cambiar('adquisiciones', r1.folio, 'comprada'), 200, 'fondeada→comprada')
    await esperaError(t, anon.rpc('cmp_confirmar_recibido', { p_folio: r1.folio, p_token: 'bad' }), 'confirmar con token malo', 'no es válida', 400)
    const c = (await anon.rpc('cmp_confirmar_recibido', { p_folio: r1.folio, p_token: r1.token })).json
    t.ok(c.estado === 'entregada', 'solicitante confirma recibido → entregada')
    const hist = env.sql(`SELECT a_estado, usuario FROM cmp_historial WHERE folio = ${sq(r1.folio)} ORDER BY fecha, id`)
    t.ok(hist.length === 7, `historial completo (${hist.map((h) => h.a_estado).join(' → ')})`)

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Rechazo y roles')
    t.estado(await cambiar('adquisiciones', r2.folio, 'en_cotizacion'), 200, 'la segunda requisición pasa a cotización')
    const p2 = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(r2.folio)}`)
    t.estado(await adq.post('cmp_cotizaciones', { id: 'c2', folio: r2.folio, proveedor: 'Prov B', elegida: true }), 201, 'cotización elegida')
    t.estado(await adq.post('cmp_cotizacion_items', { cotizacion_id: 'c2', partida_id: p2[0].id, precio_unitario: 15000 }), 201, 'con su precio')
    t.estado(await cambiar('adquisiciones', r2.folio, 'en_autorizacion'), 200, 'en autorización')
    await esperaError(t, cambiar('adquisiciones', r2.folio, 'rechazada', 'no'), 'adquisiciones no rechaza', 'no puede', 400)
    await esperaError(t, cambiar('finanzas', r2.folio, 'rechazada'), 'rechazar exige comentario', 'motivo', 400)
    t.estado(await A('finanzas').post('cmp_aprobaciones', { id: 'ap1', folio: r2.folio, nivel: 'finanzas', decision: 'rechazada', aprobador_nombre: 'Hacker', via: 'correo', comentario: 'sin presupuesto', monto: 1 }), 201, 'finanzas registra su decisión desde la app')
    const ap = env.sql(`SELECT aprobador_nombre, via, monto FROM cmp_aprobaciones WHERE id = 'ap1'`)[0]
    t.ok(ap.aprobador_nombre === 'Usuario finanzas' && ap.via === 'app' && Number(ap.monto) === 15000, 'servidor fija nombre, vía y monto de la aprobación')
    t.estado(await cambiar('finanzas', r2.folio, 'rechazada', 'Sin presupuesto'), 200, 'finanzas rechaza')
    t.igual(x.estado(r2.folio), 'rechazada', 'rechazada por Finanzas')
    await esperaError(t, cambiar('admin', r2.folio, 'en_cotizacion'), 'rechazada es terminal', 'no permitida', 400)
    t.estado(await A('solicitante').get('cmp_requisiciones'), 403, 'rol solicitante no lee requisiciones')
    await esperaError(t, A('finanzas').patch('cmp_requisiciones', `folio=eq.${r1.folio}`, { notas: 'x' }), 'finanzas no edita notas', 'solo puede', 400)
  } finally {
    await env.detener()
  }
  return t.resumen()
}
