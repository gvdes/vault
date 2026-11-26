// RPC públicas de Compras (formulario, directorio sin correos, alta con todas sus validaciones, consulta por folio+token, confirmar
// recibido), folio con reloj inyectado, límite por solicitante, atomicidad del alta, copias de respaldo del outbox.
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq, rpcEn } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('t24-compras-rpc-publicas')
  const env = await entorno('t24')
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      { id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] },
      { id: 'p-bob', nombre: 'Beto <b>Demo</b>', correo: 'beto@ejemplo.mx', area: 'Ventas & Más', roles: ['solicitante'] },
      { id: 'p-baja', nombre: 'Solicitante de Baja', correo: 'baja@ejemplo.mx', roles: ['solicitante'], activo: false },
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', area: 'Compras', roles: ['comprador'] },
      { id: 'p-mau2', nombre: 'Comprador Baja', correo: 'mau2@ejemplo.mx', area: 'Compras', roles: ['comprador'], activo: false },
      { id: 'p-f1', nombre: 'Finanzas Uno', correo: 'f1@ejemplo.mx', roles: ['finanzas'] },
      { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', roles: ['tesoreria'] },
      { id: 'p-lim', nombre: 'Limite Demo', correo: 'lim@ejemplo.mx', roles: ['solicitante'] },
      ...[1, 2, 3].map((n) => ({ id: `p-r${n}`, nombre: `Rate ${n}`, correo: `r${n}@ejemplo.mx`, roles: ['solicitante'] })),
    ])
    const interna = async (fn, ...args) => (await anon.rpc('t2_interna', { p_fn: fn, p_args: args })).json
    const base = (extra = {}) => ({ solicitanteId: 'p-ana', ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 2 }], ...extra })
    const crear = (p) => anon.rpc('cmp_crear_requisicion', { payload: p })
    const filasReq = () => x.cuenta('SELECT 1 FROM cmp_requisiciones')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Formulario y directorio públicos')
    {
      const dir = await anon.rpc('cmp_directorio_publico')
      t.ok(dir.status === 200 && dir.json.length === 6 && dir.json.every((p) => Object.keys(p).sort().join() === 'area,id,nombre,ubicacion_id'), 'directorio: solo solicitantes activos (6), con id, nombre, área y ubicación')
      t.ok(!dir.json.some((p) => p.id === 'p-baja' || p.id === 'p-mau') && !/@/.test(dir.texto), 'sin inactivos, sin otros roles y SIN correos')
      const f = (await anon.rpc('cmp_formulario_publico')).json
      t.ok(Object.keys(f).sort().join() === 'catalogo,categorias,ubicaciones', 'formulario: categorias, catalogo y ubicaciones')
      t.ok(f.categorias[0].destinoInventario !== undefined && f.categorias.every((c) => c.id && c.nombre), 'categorías con destinoInventario (camelCase como en Postgres)')
      t.ok(f.catalogo.every((k) => Object.keys(k).sort().join() === 'categoriaId,id,producto,unidad'), 'catálogo SIN costos ni proveedores')
      t.ok(f.ubicaciones.length === 29 && f.ubicaciones.every((u) => u.tipo), 'ubicaciones activas con tipo')
      env.sql("UPDATE cmp_categorias SET activo = 0 WHERE id = 'cat-empaque'")
      env.sql("UPDATE cmp_catalogo SET activo = 0 WHERE id = 'prod-001'")
      const f2 = (await A('solicitante').rpc('cmp_formulario_publico')).json
      t.ok(f2.categorias.length === 7 && !f2.catalogo.some((k) => k.id === 'prod-001'), 'las categorías y productos inactivos no salen (también con sesión)')
      env.sql("UPDATE cmp_categorias SET activo = 1 WHERE id = 'cat-empaque'")
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Alta: validaciones (mismos mensajes que Postgres)')
    {
      const antes = filasReq()
      for (const mal of [null, [], 'texto', 5]) await esperaError(t, anon.rpc('cmp_crear_requisicion', { payload: mal }), `payload no objeto (${JSON.stringify(mal)})`, 'Solicitud no válida.', 400)
      await esperaError(t, anon.rpc('cmp_crear_requisicion', {}), 'sin payload', 'Solicitud no válida.', 400)
      await esperaError(t, crear(base({ solicitanteId: undefined })), 'sin solicitante', 'Elige tu nombre del directorio de solicitantes.', 400)
      await esperaError(t, crear(base({ solicitanteId: 'p-baja' })), 'solicitante dado de baja', 'Elige tu nombre del directorio de solicitantes.', 400)
      await esperaError(t, crear(base({ solicitanteId: 'P-ANA' })), 'el id del solicitante se compara exacto (sin ignorar mayúsculas)', 'Elige tu nombre del directorio de solicitantes.', 400)
      await esperaError(t, crear(base({ urgencia: 'ya' })), 'urgencia inválida', 'Urgencia no válida.', 400)
      await esperaError(t, crear(base({ ubicaciones: [] })), 'sin sucursales', 'Elige al menos una sucursal (máximo 12).', 400)
      const trece = env.sql('SELECT id FROM inv_ubicaciones WHERE activo = 1 ORDER BY id LIMIT 13').map((r) => r.id)
      await esperaError(t, crear(base({ ubicaciones: trece })), '13 sucursales', 'Elige al menos una sucursal (máximo 12).', 400)
      t.estado(await crear(base({ ubicaciones: trece.slice(0, 12) })), 200, '12 sucursales sí')
      env.sql("UPDATE inv_ubicaciones SET activo = 0 WHERE id = 'suc-brasil-1'")
      await esperaError(t, crear(base({ ubicaciones: ['suc-brasil-1'] })), 'sucursal inactiva', 'Alguna sucursal no es válida.', 400)
      env.sql("UPDATE inv_ubicaciones SET activo = 1 WHERE id = 'suc-brasil-1'")
      await esperaError(t, crear(base({ ubicaciones: ['SUC-BOLIVIA'] })), 'sucursal con otra capitalización', 'Alguna sucursal no es válida.', 400)
      await esperaError(t, crear(base({ fechaRequerida: '2026-02-30' })), 'fecha requerida inexistente', 'fecha', 400)
      await esperaError(t, crear(base({ proveedoresSugeridos: Array.from({ length: 11 }, (_, i) => ({ nombre: 'P' + i })) })), '11 proveedores sugeridos', 'Máximo 10 proveedores sugeridos.', 400)
      await esperaError(t, crear(base({ partidas: Array.from({ length: 51 }, () => ({ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 1 })) })), '51 partidas', 'Máximo 50 partidas por requisición.', 400)
      await esperaError(t, crear(base({ partidas: undefined })), 'sin partidas', 'Agrega al menos una partida.', 400)
      await esperaError(t, crear(base({ partidas: [{ categoriaId: 'cat-limpieza', producto: '   ', cantidad: 1 }] })), 'producto vacío', 'La partida 1 no tiene producto.', 400)
      for (const c of [0, -1, 100001, 'abc', null]) await esperaError(t, crear(base({ partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 1 }, { categoriaId: 'cat-limpieza', producto: 'Y', cantidad: c }] })), `cantidad inválida (${JSON.stringify(c)}) en la partida 2`, 'La cantidad de la partida 2 no es válida.', 400)
      await esperaError(t, crear(base({ partidas: [{ categoriaId: 'cat-no-existe', producto: 'X', cantidad: 1 }] })), 'categoría inexistente', 'La partida 1 necesita una categoría válida.', 400)
      env.sql("UPDATE cmp_categorias SET activo = 0 WHERE id = 'cat-limpieza'")
      await esperaError(t, crear(base()), 'categoría inactiva', 'La partida 1 necesita una categoría válida.', 400)
      env.sql("UPDATE cmp_categorias SET activo = 1 WHERE id = 'cat-limpieza'")
      await esperaError(t, crear(base({ ubicaciones: ['suc-bolivia'], partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 2, distribucion: { 'suc-brasil-1': 2 } }] })), 'reparto a una sucursal no elegida', 'El reparto de la partida 1 usa una sucursal que no elegiste.', 400)
      await esperaError(t, crear(base({ ubicaciones: ['suc-bolivia', 'suc-brasil-1'], partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 2, distribucion: { 'suc-bolivia': 1, 'suc-brasil-1': 2 } }] })), 'reparto que no suma', 'El reparto por sucursal de la partida 1 no suma la cantidad.', 400)
      await esperaError(t, crear(base({ solicitanteId: 'p-ana', partidas: [{ categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 1 }] })), 'tecnología exige «para quién»', 'En compras de tecnología indica para quién es la compra.', 400)
      t.ok(filasReq() === antes + 1, 'ninguna solicitud inválida dejó una requisición (solo la de 12 sucursales)')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Alta: lo que se guarda')
    {
      const largo = 'x'.repeat(2000)
      const r = (await crear(base({
        solicitanteId: 'p-bob', solicitanteCorreo: 'otro@evil.mx', urgencia: 'urgente', paraQuien: '  Nuevo ingreso  ', fechaRequerida: '2026-12-31', notas: largo,
        ubicaciones: ['suc-brasil-1', 'suc-bolivia', 'suc-bolivia'], proveedoresSugeridos: [{ nombre: 'Prov Sugerido' }],
        partidas: [
          { categoriaId: 'cat-limpieza', producto: ' ' + 'p'.repeat(300), cantidad: 4, distribucion: { 'suc-bolivia': 1.5, 'suc-brasil-1': 2.5 }, descripcion: 'd'.repeat(900), modeloMarca: 'm', comentario: 'c', imagenUrl: 'javascript:alert(1)' },
          { categoriaId: 'cat-papeleria', producto: 'Plumones', cantidad: 2.5, imagenUrl: 'https://ejemplo.mx/a.png' },
          { categoriaId: 'cat-papeleria', producto: 'Hojas', cantidad: 1, imagenUrl: 'data:image/png;base64,AAAA' },
          { categoriaId: 'cat-papeleria', producto: 'Lápices', cantidad: 1, imagenUrl: 'data:text/html;base64,AAAA', distribucion: [1, 2] },
        ],
      }))).json
      const q = (await adq.get('cmp_requisiciones', `folio=eq.${r.folio}`)).json[0]
      t.ok(q.solicitante_correo === 'beto@ejemplo.mx' && q.solicitante_nombre === 'Beto <b>Demo</b>' && q.area === 'Ventas & Más', 'se usa el correo REGISTRADO del directorio, nunca el tecleado')
      t.ok(q.estado === 'recibida' && q.urgencia === 'urgente' && q.para_quien === 'Nuevo ingreso' && q.fecha_requerida === '2026-12-31' && q.notas.length === 1000, 'estado recibida, urgencia, «para quién» recortado, fecha y notas de 1000 caracteres')
      t.igual(q.ubicaciones, ['suc-bolivia', 'suc-brasil-1'], 'sucursales sin repetir y ordenadas')
      t.ok(q.token === r.token && q.token.length === 64 && /^[0-9a-f]{64}$/.test(q.token) && q.forma_pago === 'efectivo' && q.requiere_direccion === false && q.monto_autorizado === null, 'token de 64 hex; valores por omisión')
      t.igual(q.proveedores_sugeridos, [{ nombre: 'Prov Sugerido' }], 'proveedores sugeridos')
      const ps = (await adq.get('cmp_partidas', `folio=eq.${r.folio}&order=num`)).json
      t.ok(ps.length === 4 && ps.map((p) => p.num).join() === '1,2,3,4' && ps[0].id === `${r.folio}-P1`, 'partidas numeradas con id folio-P#')
      t.ok(ps[0].producto.length === 200 && ps[0].descripcion.length === 500 && ps[0].cantidad === 4, 'producto a 200 y descripción a 500 caracteres')
      t.igual(ps[0].distribucion, { 'suc-bolivia': 1.5, 'suc-brasil-1': 2.5 }, 'reparto por sucursal con decimales')
      t.ok(ps[0].imagen_url === null && ps[1].imagen_url === 'https://ejemplo.mx/a.png' && ps[2].imagen_url === 'data:image/png;base64,AAAA' && ps[3].imagen_url === null, 'imagen: javascript: y text/html se descartan; https y data:image/png se conservan')
      t.ok(ps[1].cantidad === 2.5 && JSON.stringify(ps[1].distribucion) === '{}' && JSON.stringify(ps[3].distribucion) === '{}', 'distribución vacía como {} (y un arreglo se ignora)')
      t.ok(/^REQ-\d{8}-\d{6}$/.test(r.folio), 'folio REQ-AAAAMMDD-HHMMSS')
      const h = env.sql(`SELECT de_estado, a_estado, usuario, comentario FROM cmp_historial WHERE folio = ${sq(r.folio)}`)
      t.ok(h.length === 1 && h[0].de_estado === null && h[0].a_estado === 'recibida' && h[0].usuario === 'Beto <b>Demo</b>' && h[0].comentario === 'Requisición creada', 'historial inicial: quién y «Requisición creada»')
      const n = env.sql(`SELECT tipo, para_correo, para_nombre, asunto, estado, cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(r.folio)} ORDER BY tipo`)
      t.ok(n.length === 2 && n[0].tipo === 'confirmacion_solicitante' && n[0].para_correo === 'beto@ejemplo.mx' && n[1].tipo === 'nueva_requisicion' && n[1].para_correo === 'mau@ejemplo.mx', 'correos: confirmación al solicitante y aviso al comprador activo (el de baja no recibe)')
      t.ok(n.every((y) => y.estado === 'pendiente') && n[1].asunto === `Nueva requisición ${r.folio} (URGENTE)`, 'quedan «pendiente» para el emisor; asunto con URGENTE')
      t.ok(n[0].cuerpo_html.includes(`https://app.ejemplo.mx/compras/estatus/${r.folio}/${r.token}`) && n[0].cuerpo_html.includes('Beto &lt;b&gt;Demo&lt;/b&gt;') && n[1].cuerpo_html.includes('Ventas &amp; Más') && n[1].cuerpo_html.includes('<b>URGENTE</b>'), 'liga de seguimiento y HTML escapado (sin inyección por nombres)')
      t.ok(n[0].cuerpo_html.includes('<li>4 × ') && n[0].cuerpo_html.includes('<li>2.5 × Plumones</li>'), 'lista de partidas con cantidades sin ceros sobrantes')
      const b = env.sql(`SELECT usuario_nombre FROM inv_bitacora WHERE tabla = 'cmp_requisiciones' AND registro_id = ${sq(r.folio)} AND accion = 'INSERT'`)
      t.ok(b.length === 1 && b[0].usuario_nombre === 'Solicitante (liga pública): Beto <b>Demo</b>', 'la bitácora registra a quién actuó (liga pública)')
      env.sql("UPDATE cmp_config SET valor = '\"\"' WHERE clave = 'url_base'")
      const r2 = (await crear(base({ solicitanteId: 'p-r1' }))).json
      t.ok(env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(r2.folio)} AND tipo = 'confirmacion_solicitante'`)[0].cuerpo_html.includes(`href="/compras/estatus/${r2.folio}/${r2.token}"`), 'sin url_base configurada la liga queda relativa (igual que en Postgres)')
      env.sql("UPDATE cmp_config SET valor = '\"https://app.ejemplo.mx/\"' WHERE clave = 'url_base'")
      const r3 = (await crear(base({ solicitanteId: 'p-r2' }))).json
      t.ok(env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(r3.folio)} AND tipo = 'confirmacion_solicitante'`)[0].cuerpo_html.includes(`href="https://app.ejemplo.mx/compras/estatus/${r3.folio}/`), 'la diagonal final de url_base se quita')
      env.sql("UPDATE cmp_config SET valor = '\"https://app.ejemplo.mx\"' WHERE clave = 'url_base'")
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Alta: atomicidad (todo o nada)')
    {
      const cuentas = () => [filasReq(), x.cuenta('SELECT 1 FROM cmp_partidas'), x.cuenta('SELECT 1 FROM cmp_historial'), x.cuenta('SELECT 1 FROM cmp_notificaciones'), x.cuenta('SELECT 1 FROM inv_bitacora')].join()
      const antes = cuentas()
      const r = await crear(base({ solicitanteId: 'p-r3', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Bien', cantidad: 1 }, { categoriaId: 'cat-limpieza', producto: 'Bien 2', cantidad: 1 }, { categoriaId: 'cat-limpieza', producto: 'Mal', cantidad: 0 }] }))
      t.ok(r.status === 400 && msg(r) === 'La cantidad de la partida 3 no es válida.', 'falla en la partida 3 con su mensaje')
      t.ok(cuentas() === antes, 'no quedó requisición, partidas, historial, correos ni bitácora a medias (rollback total)')
      const r2 = await crear(base({ solicitanteId: 'p-ana', partidas: [{ categoriaId: 'cat-tecnologia', producto: 'Laptop', cantidad: 1 }] }))
      t.ok(r2.status === 400 && cuentas() === antes, 'el error de «para quién» (último paso) también revierte todo')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Alta: folio con reloj inyectable y límite por solicitante')
    {
      const t0 = '2026-03-05T15:04:05Z'   // 09:04:05 hora de México (UTC-6)
      const a = (await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-r1' }) }, t0)).json
      const b = (await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-r2' }) }, t0)).json
      const c = (await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-r3' }) }, t0)).json
      t.igual([a.folio, b.folio, c.folio], ['REQ-20260305-090405', 'REQ-20260305-090406', 'REQ-20260305-090407'], 'el folio usa la hora de México y, si el segundo ya existe, el siguiente libre')
      const medianoche = (await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-bob' }) }, '2026-03-06T05:59:59Z')).json
      t.ok(medianoche.folio === 'REQ-20260305-235959', 'a las 23:59:59 de México sigue siendo el día 5')
      const creada = env.sql(`SELECT created_at FROM cmp_requisiciones WHERE folio = 'REQ-20260305-090405'`)[0].created_at
      t.ok(creada === '2026-03-05 15:04:05.000', 'created_at usa el reloj inyectable (UTC)')
      // 10 por solicitante en 10 minutos
      const t1 = '2026-04-01T12:00:00Z'
      for (let i = 0; i < 10; i++) {
        const r = await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-lim' }) }, t1)
        if (r.status !== 200) { t.ok(false, `la requisición ${i + 1} de 10 debía pasar: ${msg(r)}`); break }
      }
      await esperaError(t, rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-lim' }) }, '2026-04-01T12:05:00Z'), 'la 11.ª en 10 minutos', 'Demasiadas requisiciones en poco tiempo. Intenta de nuevo en unos minutos.', 400)
      t.estado(await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-bob' }) }, '2026-04-01T12:05:00Z'), 200, 'otro solicitante no se ve afectado')
      t.estado(await rpcEn(anon, 'cmp_crear_requisicion', { payload: base({ solicitanteId: 'p-lim' }) }, '2026-04-01T12:10:01Z'), 200, 'pasados 10 minutos vuelve a poder')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Consulta pública por folio + token')
    let rq
    {
      rq = await x.crear(base({ solicitanteId: 'p-r1', ubicaciones: ['suc-bolivia', 'suc-brasil-1'] }))
      const c = (await anon.rpc('cmp_consultar_requisicion', { p_folio: rq.folio, p_token: rq.token })).json
      t.ok(c.folio === rq.folio && c.solicitante === 'Rate 1' && c.estado === 'recibida' && c.urgencia === 'normal' && c.sucursales.length === 2 && c.partidas[0].num === 1 && c.partidas[0].cantidad === 2 && c.historial.length === 1 && c.historial[0].estado === 'recibida' && c.creada, 'trae folio, solicitante, sucursales por nombre, partidas, estado y su historial')
      t.igual(Object.keys(c).sort(), ['area', 'creada', 'estado', 'folio', 'historial', 'partidas', 'sucursales', 'solicitante', 'urgencia'].sort(), 'solo esas claves (nada de montos, proveedor, correo ni token)')
      for (const [f, tk, d] of [[rq.folio, rq.token.toUpperCase(), 'token en mayúsculas'], [rq.folio, 'x', 'token incorrecto'], ['REQ-00000000-000000', rq.token, 'folio inexistente'], [rq.folio, null, 'sin token'], [null, rq.token, 'sin folio']]) {
        const r = await anon.rpc('cmp_consultar_requisicion', { p_folio: f, p_token: tk })
        t.ok(r.status === 200 && r.json === null, `${d} → null`)
      }
      await x.cambiar('adquisiciones', rq.folio, 'en_cotizacion', 'hola')
      const c2 = (await anon.rpc('cmp_consultar_requisicion', { p_folio: rq.folio, p_token: rq.token })).json
      t.ok(c2.estado === 'en_cotizacion' && c2.historial.map((h) => h.estado).join() === 'recibida,en_cotizacion' && !JSON.stringify(c2).includes('hola'), 'el historial crece, pero los comentarios internos no se exponen')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Confirmar recibido')
    {
      const conf = (f, tk) => anon.rpc('cmp_confirmar_recibido', { p_folio: f, p_token: tk })
      await esperaError(t, conf(rq.folio, 'mal'), 'token incorrecto', 'La liga no es válida.', 400)
      await esperaError(t, conf(rq.folio, rq.token), 'aún no está comprada', 'Todavía no se registra la compra de esta requisición (estado: En cotización).', 400)
      // se lleva la requisición hasta «comprada»
      const part = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(rq.folio)}`)[0].id
      await adq.post('cmp_cotizaciones', { id: 'k1', folio: rq.folio, proveedor: 'Prov', elegida: true })
      await adq.post('cmp_cotizacion_items', { cotizacion_id: 'k1', partida_id: part, precio_unitario: 100 })
      t.estado(await x.cambiar('adquisiciones', rq.folio, 'en_autorizacion'), 200, 'a autorización')
      t.estado(await adq.rpc('cmp_solicitar_autorizacion', { p_folio: rq.folio, p_nivel: 'finanzas', p_asunto: 'a', p_html: '{{LIGA_APROBAR}}' }), 200, 'solicita')
      const tok = env.sql(`SELECT token FROM cmp_tokens WHERE folio = ${sq(rq.folio)} LIMIT 1`)[0].token
      t.ok((await anon.rpc('cmp_aprobar_por_token', { p_token: tok, p_decision: 'aprobada', p_comentario: null })).json.estado === 'autorizada', 'Finanzas autoriza por liga')
      t.estado(await A('tesoreria').post('cmp_dinero', { id: 'dk1', folio: rq.folio, tipo: 'entrega_efectivo', monto: 200 }), 201, 'tesorería entrega')
      t.estado(await x.cambiar('tesoreria', rq.folio, 'fondeada'), 200, 'fondeada')
      await adq.post('cmp_compras', { id: 'ck1', folio: rq.folio, partida_id: part, cantidad_comprada: 2, costo_unitario_real: 100 })
      t.estado(await x.cambiar('adquisiciones', rq.folio, 'comprada'), 200, 'comprada')
      const n0 = x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(rq.folio)} AND tipo = 'estado_comprador'`)
      const ok = (await conf(rq.folio, rq.token)).json
      t.ok(ok.ok === true && ok.estado === 'entregada' && ok.mensaje === 'Gracias, quedó registrada la recepción.' && ok.folio === rq.folio, 'confirma: entregada y mensaje original')
      const h = env.sql(`SELECT de_estado, a_estado, usuario, comentario FROM cmp_historial WHERE folio = ${sq(rq.folio)} AND a_estado = 'entregada'`)
      t.ok(h.length === 1 && h[0].de_estado === 'comprada' && h[0].usuario === 'Rate 1' && h[0].comentario === 'Recibido confirmado por el solicitante', 'historial: quién (el solicitante) y comentario sellado')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(rq.folio)} AND tipo = 'estado_comprador'`) === n0 + 1, 'avisa al comprador (una vez)')
      const otra = (await conf(rq.folio, rq.token)).json
      t.ok(otra.ok === true && otra.mensaje === 'Ya habías confirmado la recepción.' && x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(rq.folio)} AND a_estado = 'entregada'`) === 1, 'confirmar otra vez es inofensivo (idempotente, sin duplicar historial)')
      t.ok(env.sql(`SELECT usuario_nombre FROM inv_bitacora WHERE tabla = 'cmp_requisiciones' AND registro_id = ${sq(rq.folio)} AND accion = 'UPDATE' ORDER BY fecha DESC, id DESC LIMIT 1`)[0].usuario_nombre === 'Solicitante (liga pública): Rate 1', 'la bitácora registra la liga pública')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('RPC con sesión: acceso y roles')
    {
      const r = await x.crear(base({ solicitanteId: 'p-r2' }))
      await esperaError(t, anon.rpc('cmp_cambiar_estado', { p_folio: r.folio, p_a: 'en_cotizacion' }), 'anónimo no cambia estados', 'iniciar sesión', 401)
      await esperaError(t, anon.rpc('cmp_solicitar_autorizacion', { p_folio: r.folio, p_nivel: 'finanzas', p_asunto: 'a', p_html: 'b' }), 'anónimo no solicita autorización', 'iniciar sesión', 401)
      await esperaError(t, x.cambiar('solicitante', r.folio, 'en_cotizacion'), 'rol solicitante no modifica requisiciones', 'Tu rol no puede modificar requisiciones.', 400)
      await esperaError(t, x.cambiar('talento', r.folio, 'en_cotizacion'), 'talento tampoco', 'Tu rol no puede modificar requisiciones.', 400)
      await esperaError(t, x.cambiar('tesoreria', r.folio, 'en_cotizacion'), 'tesorería no cotiza', 'Tu rol (tesoreria) no puede llevar la requisición al estado "en_cotizacion".', 400)
      await esperaError(t, x.cambiar('adquisiciones', 'REQ-00000000-000000', 'en_cotizacion'), 'folio inexistente', 'Requisición REQ-00000000-000000 no encontrada.', 400)
      await esperaError(t, x.cambiar('adquisiciones', r.folio, 'inventado'), 'estado inventado', 'Transición de estado no permitida: recibida → inventado.', 400)
      await esperaError(t, x.cambiar('adquisiciones', r.folio, 'cancelada'), 'cancelar exige motivo', 'Escribe el motivo (comentario obligatorio para rechazar, cancelar o poner en espera).', 400)
      await esperaError(t, x.cambiar('adquisiciones', r.folio, 'en_espera', '   '), 'un motivo en blanco no vale', 'Escribe el motivo', 400)
      t.estado(await x.cambiar('adquisiciones', r.folio, 'en_espera', '  Esperando presupuesto  '), 200, 'en espera con motivo')
      t.ok(env.sql(`SELECT comentario FROM cmp_historial WHERE folio = ${sq(r.folio)} AND a_estado = 'en_espera'`)[0].comentario === 'Esperando presupuesto', 'el comentario se sella recortado en el historial')
      t.estado(await x.cambiar('adquisiciones', r.folio, 'recibida'), 200, 'en_espera → recibida')
      t.ok(env.sql(`SELECT comentario FROM cmp_historial WHERE folio = ${sq(r.folio)} AND a_estado = 'recibida' AND de_estado = 'en_espera'`)[0].comentario === null, 'sin comentario: queda NULL y no se arrastra el anterior')
      t.estado(await x.cambiar('adquisiciones', r.folio, 'recibida'), 200, 'pasar al mismo estado no falla')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(r.folio)}`) === 3, 'y no ensucia el historial')
      await esperaError(t, A('adquisiciones').rpc('cmp_solicitar_autorizacion', { p_folio: r.folio, p_nivel: 'finanzas', p_asunto: 'a', p_html: 'b' }), 'solicitar autorización fuera de autorización', 'La requisición no está en autorización (estado: recibida).', 400)
      await esperaError(t, A('adquisiciones').rpc('cmp_solicitar_autorizacion', { p_folio: 'REQ-00000000-000000', p_nivel: 'finanzas', p_asunto: 'a', p_html: 'b' }), 'solicitar de un folio inexistente', 'Requisición REQ-00000000-000000 no encontrada.', 400)
      await esperaError(t, A('adquisiciones').rpc('cmp_solicitar_autorizacion', { p_folio: r.folio, p_nivel: 'finanzas', p_asunto: 'a', p_html: 'x'.repeat(200001) }), 'correo demasiado largo', 'El correo es demasiado largo.', 400)
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Bandeja de salida: copias de respaldo y destinatarios vacíos')
    {
      env.sql(`UPDATE cmp_config SET valor = '["aud@ejemplo.mx", "ANA@ejemplo.mx"]' WHERE clave = 'copias_respaldo'`)
      const r = await x.crear(base({ solicitanteId: 'p-bob' }))
      const n = env.sql(`SELECT tipo, para_correo, asunto FROM cmp_notificaciones WHERE requisicion_id = ${sq(r.folio)} ORDER BY tipo, para_correo`)
      t.ok(n.length === 6, `cada correo (2) genera copia para cada dirección de respaldo (${n.length} filas)`)
      t.ok(n.filter((y) => y.asunto.startsWith('[Copia] ')).length === 4 && n.filter((y) => y.para_correo === 'aud@ejemplo.mx').length === 2, 'las copias llevan «[Copia] » en el asunto')
      env.sql(`UPDATE cmp_config SET valor = '["beto@ejemplo.mx"]' WHERE clave = 'copias_respaldo'`)
      const r2 = await x.crear(base({ solicitanteId: 'p-bob' }))
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(r2.folio)} AND para_correo = 'beto@ejemplo.mx' AND tipo = 'confirmacion_solicitante'`) === 1 && x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(r2.folio)} AND para_correo = 'beto@ejemplo.mx'`) === 2, 'no se copia al mismo destinatario (sí al aviso del comprador)')
      env.sql(`UPDATE cmp_config SET valor = '["aud@ejemplo.mx"]' WHERE clave = 'copias_respaldo'`)
      const id = await interna('encolar', 'x@ejemplo.mx', null, 'Autorización', '<p>liga</p>', 'autorizacion_finanzas', r.folio)
      t.ok(typeof id === 'string' && id.length > 0 && x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE id = ${sq(id)} AND estado = 'pendiente'`) === 1, 'encolar devuelve el id y deja el correo «pendiente»')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(r.folio)} AND asunto = '[Copia] Autorización'`) === 0, 'los correos de autorización (con ligas) NO se copian')
      t.ok((await interna('encolar', '   ', 'Nadie', 'Asunto', 'x', 'estado_comprador', r.folio)) === '', 'un destinatario vacío no encola nada')
      const antes = x.cuenta('SELECT 1 FROM cmp_notificaciones')
      t.ok((await interna('notificar_rol', r.folio, 'comprador', 'Asunto', '<p>x</p>', 'estado_comprador')) === 1 && x.cuenta('SELECT 1 FROM cmp_notificaciones') === antes + 2, 'notificar_rol: un correo (más su copia) por participante activo con el rol')
      t.ok(Number((await interna('notificar_rol', r.folio, 'rol-que-no-existe', 'A', 'x', 'estado_comprador'))) === 0, 'un rol sin participantes no encola nada')
      env.sql(`UPDATE cmp_config SET valor = '[]' WHERE clave = 'copias_respaldo'`)
    }
  } finally {
    await env.detener()
  }
  return t.resumen()
}
