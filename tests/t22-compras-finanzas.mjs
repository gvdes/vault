// Port de scenario-finanzas.mjs (PGlite, 139 aserciones): migración 022. Autorización en UN solo nivel (Finanzas) con TOPE de aprobación por
// participante; aviso informativo a Dirección; los CEOs ya no participan; admin no aprueba; ligas solo para elegibles; aprobación dentro
// de la app solo para el rol finanzas ligado a un aprobador elegible (profiles.participante_id); topes en el borde exacto.
import { Pruebas } from './lib/t.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('t22-compras-finanzas')
  // 'finanzas' = "Janeth" (ligada a p-f2, tope 10,000); finA = "Ángel" (p-f1, sin tope); finX sin liga; finI ligada a un inactivo; finN a un no-finanzas
  const env = await entorno('t22', { usuariosExtra: [['finA', 'finanzas'], ['finX', 'finanzas'], ['finI', 'finanzas'], ['finN', 'finanzas']] })
  try {
    const x = atajos(env)
    const { anon, A } = x
    participantes(env, [
      { id: 'p-ana', nombre: 'Ana Demo', correo: 'ana@ejemplo.mx', area: 'Mantenimiento', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] },
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', area: 'Compras', ubicacion_id: 'of-compras', roles: ['comprador'] },
      { id: 'p-f1', nombre: 'Aprobador Sin Tope', correo: 'f1@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'] },
      { id: 'p-f2', nombre: 'Aprobador Tope 10k', correo: 'f2@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'], tope: 10000 },
      { id: 'p-f3', nombre: 'Aprobador Baja', correo: 'f3@ejemplo.mx', area: 'Finanzas', roles: ['finanzas'], activo: false },
      { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', area: 'Tesorería', roles: ['tesoreria'] },
      { id: 'p-dir', nombre: 'Direccion Uno', correo: 'dir@ejemplo.mx', area: 'Dirección', roles: ['direccion'] },
      { id: 'p-dir2', nombre: 'Direccion Baja', correo: 'dirbaja@ejemplo.mx', area: 'Dirección', roles: ['direccion'], activo: false },
      { id: 'p-dir3', nombre: 'Direccion Tres', correo: 'dir3@ejemplo.mx', area: 'Dirección', roles: ['direccion'] },
      { id: 'p-ceo1', nombre: 'CEO Uno (legado)', correo: 'ceo1@ejemplo.mx', area: 'Dirección', roles: ['ceo'] },
      { id: 'p-ceo2', nombre: 'CEO Dos (legado)', correo: 'ceo2@ejemplo.mx', area: 'Dirección', roles: ['ceo'] },
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `p-s${n}`, nombre: `Solicitante ${n}`, correo: `s${n}@ejemplo.mx`, area: 'Mantenimiento', ubicacion_id: 'of-mantenimiento', roles: ['solicitante'] })),
    ])
    ligar(env, 'finanzas', 'p-f2'); ligar(env, 'finA', 'p-f1'); ligar(env, 'finI', 'p-f3'); ligar(env, 'finN', 'p-ana')

    const interna = async (fn, ...args) => (await anon.rpc('t2_interna', { p_fn: fn, p_args: args })).json
    const adq = A('adquisiciones')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Configuración e idempotencia')
    const cfg = () => Object.fromEntries(env.sql("SELECT clave, valor, descripcion FROM cmp_config WHERE clave IN ('umbral_direccion','umbral_ceo')").map((r) => [r.clave, r]))
    let c = cfg()
    t.ok(Number(c.umbral_direccion.valor) === 50000 && Number(c.umbral_ceo.valor) === 100000, 'umbral_direccion = 50,000 y umbral_ceo = 100,000 (valores intactos)')
    t.ok(c.umbral_direccion.descripcion.toLowerCase().includes('aviso a dirección') && c.umbral_ceo.descripcion.includes('EN DESUSO'), 'descripciones: umbral_direccion = aviso a Dirección; umbral_ceo en desuso')
    env.sql("UPDATE cmp_config SET valor = '70000' WHERE clave = 'umbral_direccion'")
    const mig = env.migrar()
    t.ok(mig.status === 0, 'volver a correr las migraciones es idempotente (sin error)')
    t.ok(Number(cfg().umbral_direccion.valor) === 70000, 'y no pisa un umbral que Dirección ya cambió')
    env.sql("UPDATE cmp_config SET valor = '50000' WHERE clave = 'umbral_direccion'")
    t.ok(x.cuenta("SELECT 1 FROM cmp_config WHERE clave = 'umbral_ceo'") === 1, 'no duplica configuración')
    t.igual(await interna('niveles', 500000), ['finanzas'], 'niveles: solo existe el nivel finanzas, sea cual sea el monto')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Elegibilidad en el borde exacto del tope')
    const tope = (tp, m) => interna('tope_cubre', tp, m)
    t.ok((await tope(10000, 10000.0)) === true, '10,000.00 SÍ cubre un tope de 10,000 (inclusive)')
    t.ok((await tope(10000, 10000.01)) === false, '10,000.01 NO cubre un tope de 10,000')
    t.ok((await tope(10000, 9999.99)) === true, '9,999.99 sí cubre')
    t.ok((await tope(null, 999999999.99)) === true, 'tope NULL = sin tope: cubre cualquier monto')
    t.ok((await tope(0, 0)) === true && (await tope(0, 0.01)) === false, 'tope 0: solo cubre 0')
    const eleg = (id, m) => interna('participante_elegible', id, m)
    t.ok((await eleg('p-f2', 10000)) === true && (await eleg('p-f2', 10000.01)) === false, 'participante con tope 10,000: elegible a 10,000.00, no a 10,000.01')
    t.ok((await eleg('p-f1', 10000000)) === true, 'participante sin tope: elegible siempre')
    t.ok((await eleg('p-f3', 1)) === false, 'participante inactivo no es elegible')
    t.ok((await eleg('p-ana', 1)) === false, 'participante sin rol finanzas no es elegible')
    t.ok((await eleg('no-existe', 1)) === false, 'id inexistente no es elegible')
    t.ok((await interna('hay_elegible', 61000)) === true, 'hay elegible para 61,000 (el de sin tope)')
    await esperaError(t, anon.rpc('cmp_tope_cubre', { p_tope: 1, p_monto: 1 }), 'helper interno: no existe como función de la API (anónimo)', 'función', 404)
    await esperaError(t, adq.rpc('cmp_participante_elegible', { p_id: 'p-f1', p_monto: 1 }), 'helper interno: tampoco con sesión', 'función', 404)

    // ---- utilidades de escenario ----
    let seq = 0
    async function nuevaReq(monto, { solicitar = true, cotizaciones = 1 } = {}) {
      seq++
      const f = (await x.crear({ solicitanteId: 'p-s' + (seq % 8), ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })).folio
      let r = await x.cambiar('adquisiciones', f, 'en_cotizacion')
      if (r.status !== 200) throw new Error(msg(r))
      const part = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(f)}`)[0].id
      await adq.post('cmp_cotizaciones', { id: 'c' + seq, folio: f, proveedor: 'Proveedor Elegido SA', registrado_por: 'Mau' })
      await adq.post('cmp_cotizacion_items', { cotizacion_id: 'c' + seq, partida_id: part, precio_unitario: monto })
      if (cotizaciones > 1) {
        await adq.post('cmp_cotizaciones', { id: 'c' + seq + 'b', folio: f, proveedor: 'Proveedor Alterno SA', registrado_por: 'Mau' })
        await adq.post('cmp_cotizacion_items', { cotizacion_id: 'c' + seq + 'b', partida_id: part, precio_unitario: monto * 1.1 })
      }
      await adq.patch('cmp_cotizaciones', `id=eq.c${seq}`, { elegida: true })
      r = await x.cambiar('adquisiciones', f, 'en_autorizacion')
      if (r.status !== 200) throw new Error(msg(r))
      let n = null
      if (solicitar) n = (await adq.rpc('cmp_solicitar_autorizacion', { p_folio: f, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: '<p>{{NOMBRE}}</p><a href="{{LIGA_APROBAR}}">A</a>' })).json
      return { folio: f, n }
    }
    /** Como nuevaReq pero devuelve el error de la respuesta (para probar el paso a autorización sin aprobador elegible). */
    async function nuevaReqError(monto) {
      seq++
      const f = (await x.crear({ solicitanteId: 'p-s' + (seq % 8), ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })).folio
      await x.cambiar('adquisiciones', f, 'en_cotizacion')
      const part = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(f)}`)[0].id
      await adq.post('cmp_cotizaciones', { id: 'c' + seq, folio: f, proveedor: 'Proveedor Elegido SA', registrado_por: 'Mau' })
      await adq.post('cmp_cotizacion_items', { cotizacion_id: 'c' + seq, partida_id: part, precio_unitario: monto })
      await adq.patch('cmp_cotizaciones', `id=eq.c${seq}`, { elegida: true })
      return x.cambiar('adquisiciones', f, 'en_autorizacion')
    }
    const solicitar = (u, folio, nivel = 'finanzas') => A(u).rpc('cmp_solicitar_autorizacion', { p_folio: folio, p_nivel: nivel, p_asunto: 'Asunto', p_html: '<p>{{NOMBRE}} <a href="{{LIGA_APROBAR}}">A</a></p>' })
    const tokens = (folio) => env.sql(`SELECT token, nivel, aprobador_correo FROM cmp_tokens WHERE folio = ${sq(folio)} AND usado_at IS NULL ORDER BY aprobador_correo`)
    const aprobar = (tok, d, com) => anon.rpc('cmp_aprobar_por_token', { p_token: tok, p_decision: d, p_comentario: com ?? null })
    const estado = x.estado
    const cambiar = (u, folio, a, com) => x.cambiar(u, folio, a, com ?? null)
    const avisos = (folio) => env.sql(`SELECT para_correo, cuerpo_html, asunto FROM cmp_notificaciones WHERE requisicion_id = ${sq(folio)} AND tipo = 'aviso_direccion' ORDER BY BINARY para_correo`)
    const filaApp = (u, folio, nivel, decision, extra = {}) => ({ id: `ap-${u}-${folio}-${decision}-${nivel}${extra.sufijo ?? ''}`, folio, nivel, decision, aprobador_nombre: 'Falso', aprobador_correo: 'dir@ejemplo.mx', via: 'correo', comentario: extra.comentario ?? null, monto: 1 })
    const insApp = (u, folio, nivel, decision, extra = {}) => A(u).post('cmp_aprobaciones', filaApp(u, folio, nivel, decision, extra))
    /** Por la «puerta trasera» (RPC definer): sin permisos de API pero con los guards, igual que un trigger con una función SECURITY DEFINER. */
    const insGuard = (u, folio, nivel, decision, extra = {}) => A(u).rpc('t2_writer', { p_tabla: 'cmp_aprobaciones', p_op: 'insertar', p_fila: filaApp(u, folio, nivel, decision, extra) })

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('A quién se emiten las ligas según el monto (≤ 10,000: ambos; > 10,000: solo el sin tope)')
    let reqOcho
    {
      const a = await nuevaReq(8000)
      reqOcho = a
      t.ok(a.n === 2, '8,000: ligas a los 2 aprobadores elegibles (sin tope y tope 10,000)')
      const tk = tokens(a.folio)
      t.ok(tk.length === 2 && tk[0].aprobador_correo === 'f1@ejemplo.mx' && tk[1].aprobador_correo === 'f2@ejemplo.mx' && tk.every((y) => y.nivel === 'finanzas'), 'tokens para f1 y f2 (el inactivo f3 no recibe), todos de nivel finanzas')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(a.folio)} AND tipo = 'autorizacion_finanzas'`) === 2, 'dos correos autorizacion_finanzas')
      const b = await nuevaReq(10000)
      t.ok(b.n === 2, '10,000.00 exacto: ambos (el borde del tope es inclusive)')
      const c1 = await nuevaReq(10000.01)
      t.ok(c1.n === 1 && tokens(c1.folio)[0].aprobador_correo === 'f1@ejemplo.mx', '10,000.01: solo el aprobador sin tope')
      const d = await nuevaReq(61000)
      t.ok(d.n === 1 && tokens(d.folio)[0].aprobador_correo === 'f1@ejemplo.mx', '61,000: solo el aprobador sin tope (el de 10,000 no recibe nada)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(d.folio)} AND para_correo = 'f2@ejemplo.mx'`) === 0, 'el de tope 10,000 no recibe ni correo ni liga en una compra de 61,000')
      const cuerpo = env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(a.folio)} AND tipo = 'autorizacion_finanzas' LIMIT 1`)[0].cuerpo_html
      t.ok(cuerpo.includes('https://app.ejemplo.mx/compras/aprobar/') && !cuerpo.includes('{{'), 'liga con token sustituida en el correo')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Basta uno, liga de un solo uso, ligas de otro nivel y revalidación del tope')
    {
      const tk = tokens(reqOcho.folio)
      await esperaError(t, aprobar('zzz', 'aprobada'), 'token inválido', 'no es válida', 400)
      await esperaError(t, aprobar(tk[0].token, 'rechazada'), 'rechazo exige comentario', 'motivo', 400)
      const ver = (await anon.rpc('cmp_ver_para_aprobar', { p_token: tk[1].token })).json
      t.ok(ver.nivel === 'finanzas' && ver.valida === true && ver.niveles.join() === 'finanzas' && ver.avisaDireccion === false && ver.monto === 8000, 'ver_para_aprobar: nivel finanzas, válida, monto 8,000, sin aviso a Dirección')
      const r = (await aprobar(tk[1].token, 'aprobada', 'Va')).json   // aprueba el de tope 10,000
      t.ok(r.estado === 'autorizada' && r.mensaje.startsWith('Autorizada'), `UN aprobador basta: queda autorizada (${r.mensaje})`)
      await esperaError(t, aprobar(tk[1].token, 'aprobada'), 'liga de un solo uso', 'ya fue utilizada', 400)
      await esperaError(t, aprobar(tk[0].token, 'aprobada'), 'la liga del otro aprobador queda consumida', 'ya fue utilizada', 400)
      t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(reqOcho.folio)}`) === 1, 'una sola aprobación registrada')
      const ap = env.sql(`SELECT nivel, via, aprobador_correo FROM cmp_aprobaciones WHERE folio = ${sq(reqOcho.folio)}`)[0]
      t.ok(ap.nivel === 'finanzas' && ap.via === 'correo' && ap.aprobador_correo === 'f2@ejemplo.mx', 'la aprobación quedó nivel finanzas, vía correo, con el correo del aprobador')
      const dn = env.sql(`SELECT tipo, monto FROM cmp_dinero WHERE folio = ${sq(reqOcho.folio)}`)
      t.ok(dn.length === 1 && dn[0].tipo === 'solicitud' && Number(dn[0].monto) === 8000, 'solicitud automática de fondos por 8,000')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(reqOcho.folio)} AND tipo = 'tesoreria_fondos'`) === 1, 'correo a Tesorería')
      t.ok(env.sql(`SELECT requiere_direccion d FROM cmp_requisiciones WHERE folio = ${sq(reqOcho.folio)}`)[0].d === '0', 'requiere_direccion (= se avisó a Dirección) queda en false a 8,000')
    }
    {
      // Ligas de nivel direccion / ceo (datos viejos de 019): inofensivas
      const a = await nuevaReq(30000)
      env.sql(`INSERT INTO cmp_tokens (token, folio, tipo, nivel, aprobador_correo, aprobador_nombre, expira_at) VALUES
        ('tok-dir-viejo', ${sq(a.folio)}, 'aprobacion', 'direccion', 'dir@ejemplo.mx', 'Direccion Uno', DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY)),
        ('tok-ceo-viejo', ${sq(a.folio)}, 'aprobacion', 'ceo', 'ceo1@ejemplo.mx', 'CEO Uno (legado)', DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`)
      await esperaError(t, aprobar('tok-dir-viejo', 'aprobada'), 'liga vieja de Dirección rechazada', 'la autorización la resuelve Finanzas', 400)
      await esperaError(t, aprobar('tok-ceo-viejo', 'aprobada'), 'liga vieja de CEOs rechazada', 'la autorización la resuelve Finanzas', 400)
      await esperaError(t, aprobar('tok-dir-viejo', 'rechazada', 'no'), 'liga vieja de Dirección tampoco rechaza', 'la autorización la resuelve Finanzas', 400)
      const vd = (await anon.rpc('cmp_ver_para_aprobar', { p_token: 'tok-dir-viejo' })).json
      t.ok(vd.valida === false && vd.motivoNoValida.includes('la autorización la resuelve Finanzas'), 'ver_para_aprobar de una liga vieja: valida = false con mensaje claro')
      t.ok(estado(a.folio) === 'en_autorizacion', 'la requisición sigue en autorización: las ligas viejas no movieron nada')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`) === 0, 'las ligas viejas no registraron aprobaciones')

      // Revalidación del tope del dueño de la liga contra el monto vigente
      const tk = tokens(a.folio).filter((y) => y.nivel === 'finanzas')
      t.ok(tk.filter((y) => y.aprobador_correo === 'f1@ejemplo.mx').length === 1 && tk.filter((y) => y.aprobador_correo === 'f2@ejemplo.mx').length === 0, '30,000: solo f1 tiene liga (f2 no cubre el monto)')
      // Se fuerza una liga para f2 (como si la hubieran emitido cuando su tope cubría el monto) y se revalida
      env.sql(`INSERT INTO cmp_tokens (token, folio, tipo, nivel, aprobador_correo, aprobador_nombre, expira_at) VALUES ('tok-f2-forzado', ${sq(a.folio)}, 'aprobacion', 'finanzas', 'f2@ejemplo.mx', 'Aprobador Tope 10k', DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`)
      const vf = (await anon.rpc('cmp_ver_para_aprobar', { p_token: 'tok-f2-forzado' })).json
      t.ok(vf.valida === false && vf.motivoNoValida.includes('rebasa tu tope'), 'ver_para_aprobar: la liga de f2 ya no es válida para 30,000')
      await esperaError(t, aprobar('tok-f2-forzado', 'aprobada'), 'la liga de f2 se rechaza porque su tope no cubre el monto vigente', 'rebasa tu tope', 400)
      await esperaError(t, aprobar('tok-f2-forzado', 'rechazada', 'No'), 'tampoco puede rechazar con una liga que ya no le corresponde', 'rebasa tu tope', 400)
      t.ok(estado(a.folio) === 'en_autorizacion', 'sigue en autorización')
      env.sql("UPDATE cmp_participantes SET tope_aprobacion = 50000 WHERE id = 'p-f2'")
      const vf2 = (await anon.rpc('cmp_ver_para_aprobar', { p_token: 'tok-f2-forzado' })).json
      t.ok(vf2.valida === true, 'si Dirección sube el tope a 50,000 la misma liga vuelve a ser válida')
      env.sql("UPDATE cmp_participantes SET tope_aprobacion = 10000 WHERE id = 'p-f2'")
      env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-f1'")
      const tokF1 = tk.find((y) => y.aprobador_correo === 'f1@ejemplo.mx').token
      await esperaError(t, aprobar(tokF1, 'aprobada'), 'si el dueño de la liga se desactiva, la liga se rechaza', 'ya no es válida', 400)
      env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id = 'p-f1'")
      const r = (await aprobar(tokF1, 'aprobada')).json
      t.ok(r.estado === 'autorizada', 'reactivado, f1 autoriza 30,000 con su liga')
    }
    {
      // Pedir ajuste con liga: vuelve a cotización y exige motivo
      const a = await nuevaReq(8500)
      const tk = tokens(a.folio)
      await esperaError(t, aprobar(tk[0].token, 'ajuste'), 'ajuste exige motivo', 'motivo', 400)
      const r = (await aprobar(tk[0].token, 'ajuste', 'Falta cotizar con otro proveedor')).json
      t.ok(r.estado === 'en_cotizacion', 'pedir ajuste regresa a cotización')
      await esperaError(t, aprobar(tk[1].token, 'aprobada'), 'la otra liga quedó consumida al salir de autorización', 'ya fue utilizada', 400)
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Sin aprobador elegible: no se puede enviar a autorización')
    {
      env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-f1'")
      // Con el sin-tope inactivo, solo cubre el de 10,000: una compra de 61,000 no tiene quién la apruebe
      await esperaError(t, nuevaReqError(61000), 'pasar a autorización 61,000 sin elegible (la base lo impide)', 'No hay un aprobador de Finanzas activo con tope suficiente', 400)
      await esperaError(t, nuevaReqError(50000), '50,000 tampoco: el único activo tiene tope de 10,000', 'tope suficiente', 400)
      const okReq = await nuevaReq(9000)
      t.ok(okReq.n === 1 && tokens(okReq.folio)[0].aprobador_correo === 'f2@ejemplo.mx', '9,000 sí se envía: solo f2 es elegible')
      env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id = 'p-f1'")
      // Una requisición ya en autorización cuyo único elegible se desactiva: reenviar da error claro
      const b = await nuevaReq(61000)
      env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id = 'p-f1'")
      await esperaError(t, solicitar('adquisiciones', b.folio), 'solicitar autorización sin elegible: error claro', 'No hay un aprobador de Finanzas activo con tope suficiente para este monto', 400)
      await esperaError(t, anon.rpc('t2_interna', { p_fn: 'emitir_aprobacion', p_args: [b.folio, 'finanzas'] }), 'cmp_emitir_aprobacion sin elegible no emite ligas', 'No hay un aprobador de Finanzas activo con tope suficiente', 400)
      env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id = 'p-f1'")
      // Nadie activo con rol finanzas
      env.sql("UPDATE cmp_participantes SET activo = 0 WHERE id IN ('p-f1', 'p-f2')")
      await esperaError(t, nuevaReqError(100), 'ningún aprobador activo: ni 100 pesos pasan a autorización', 'No hay un aprobador de Finanzas activo', 400)
      env.sql("UPDATE cmp_participantes SET activo = 1 WHERE id IN ('p-f1', 'p-f2')")
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Aviso a Dirección (informativo): solo si el monto es MAYOR a umbral_direccion, una vez por envío')
    {
      const a = await nuevaReq(50000)
      t.ok(avisos(a.folio).length === 0, '50,000.00 exacto: NO avisa a Dirección (estrictamente mayor)')
      const b = await nuevaReq(50000.01)
      const av = avisos(b.folio)
      t.ok(av.length === 2 && av[0].para_correo === 'dir3@ejemplo.mx' && av[1].para_correo === 'dir@ejemplo.mx', '50,000.01: avisa a cada participante activo con rol direccion (el inactivo no)')
      t.ok(b.n === 1, '50,000.01: la liga de aprobación solo va al aprobador sin tope (Dirección no recibe liga)')
      t.ok(av.every((y) => !y.cuerpo_html.includes('/compras/aprobar/') && !y.cuerpo_html.includes('{{')), 'el aviso no lleva liga de aprobación ni marcadores')
      t.ok(av.every((y) => y.cuerpo_html.includes('Para tu conocimiento') && y.cuerpo_html.includes('la autoriza Finanzas') && y.cuerpo_html.includes('no requiere tu autorización')), 'texto: «Para tu conocimiento: esta compra de $X la autoriza Finanzas; no requiere tu autorización»')
      t.ok(av.every((y) => y.cuerpo_html.includes('50,000.01') && y.cuerpo_html.includes('Proveedor Elegido SA') && y.cuerpo_html.includes('Trapeador')), 'incluye el monto, el resumen y el comparativo')
      t.ok(av.every((y) => !/<a [^>]*href/i.test(y.cuerpo_html)), 'sin botones ni ligas (ningún enlace en el cuerpo)')
      t.ok(av.every((y) => y.asunto.startsWith('Para tu conocimiento')), 'asunto: Para tu conocimiento…')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(b.folio)} AND aprobador_correo IN ('dir@ejemplo.mx', 'dir3@ejemplo.mx', 'dirbaja@ejemplo.mx')`) === 0, 'Dirección no tiene tokens')
      // Un solo correo por envío: volver a llamar a la RPC en la misma ronda no repite el aviso
      await solicitar('adquisiciones', b.folio)
      t.ok(avisos(b.folio).length === 2, 'segunda llamada en la misma ronda: sigue 1 correo por destinatario (2 en total)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(b.folio)} AND tipo = 'aviso_direccion' AND para_correo = 'dirbaja@ejemplo.mx'`) === 0, 'el participante de Dirección dado de baja no recibe aviso')
      // Nueva ronda (ajuste → vuelve a enviarse) = un nuevo aviso por destinatario
      const tk = tokens(b.folio)
      await aprobar(tk[0].token, 'ajuste', 'Ajustar')
      await cambiar('adquisiciones', b.folio, 'en_autorizacion')
      await solicitar('adquisiciones', b.folio)
      t.ok(avisos(b.folio).length === 4, 'nuevo envío a autorización (otra ronda): un correo nuevo por destinatario (4 en total)')
      // Aprobar una compra grande: un solo aprobador y Dirección no interviene
      const t2 = tokens(b.folio)
      const r = (await aprobar(t2[0].token, 'aprobada')).json
      t.ok(r.estado === 'autorizada', '50,000.01 la autoriza solo Finanzas')
      t.ok(env.sql(`SELECT requiere_direccion d FROM cmp_requisiciones WHERE folio = ${sq(b.folio)}`)[0].d === '1', 'requiere_direccion = true significa «se avisó a Dirección»')
      const v = await nuevaReq(120000)
      t.ok(v.n === 1 && avisos(v.folio).length === 2, '120,000: sigue siendo solo Finanzas + el mismo aviso a Dirección (los CEOs ya no son un nivel)')
      await esperaError(t, solicitar('adquisiciones', v.folio, 'direccion'), 'ya no se puede solicitar nivel direccion', 'Solo Finanzas autoriza', 400)
      await esperaError(t, solicitar('adquisiciones', v.folio, 'ceo'), 'ya no se puede solicitar nivel ceo', 'Solo Finanzas autoriza', 400)
      await esperaError(t, solicitar('talento', v.folio), 'talento no solicita autorización', 'Solo Adquisiciones o Dirección', 400)
      const tv = tokens(v.folio)
      const rv = (await aprobar(tv[0].token, 'aprobada')).json
      t.ok(rv.estado === 'autorizada', '120,000 autorizada por un solo aprobador')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Los CEOs no reciben nada')
    t.ok(x.cuenta("SELECT 1 FROM cmp_notificaciones WHERE para_correo LIKE 'ceo%'") === 0, 'ningún correo, de ningún tipo, a participantes con rol ceo')
    t.ok(x.cuenta("SELECT 1 FROM cmp_tokens WHERE aprobador_correo LIKE 'ceo%' AND token NOT LIKE 'tok-ceo-viejo'") === 0, 'ningún token emitido a los CEOs')
    t.ok(x.cuenta("SELECT 1 FROM cmp_notificaciones WHERE tipo IN ('autorizacion_ceo', 'autorizacion_direccion')") === 0, 'no existen correos autorizacion_ceo ni autorizacion_direccion')

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Aprobación dentro de la app: rol finanzas ligado a un aprobador elegible')
    {
      const a = await nuevaReq(61000, { solicitar: true })
      const b = await nuevaReq(8000, { solicitar: true })
      // Admin (Dirección) NO aprueba en la app: ni por la API (permisos) ni por la puerta trasera (guard)
      await esperaError(t, insApp('admin', a.folio, 'finanzas', 'aprobada'), 'admin no inserta una aprobación (permisos de la API)', 'permiso', 403)
      await esperaError(t, insGuard('admin', a.folio, 'finanzas', 'aprobada'), 'admin no inserta una aprobación (guard, aun sin permisos de API)', 'Solo el rol Finanzas', 400)
      await esperaError(t, insGuard('admin', a.folio, 'direccion', 'aprobada'), 'admin no inserta aprobación nivel dirección', 'Solo Finanzas decide', 400)
      await esperaError(t, insGuard('admin', a.folio, 'ceo', 'aprobada'), 'admin no inserta aprobación nivel ceo', 'Solo Finanzas decide', 400)
      await esperaError(t, insApp('admin', a.folio, 'direccion', 'aprobada', { sufijo: 'rls' }), 'admin tampoco pasa la política por la API', 'permiso', 403)
      await esperaError(t, insApp('adquisiciones', a.folio, 'finanzas', 'aprobada', { sufijo: 'rls' }), 'adquisiciones no pasa la política de la API', 'permiso', 403)
      await esperaError(t, insApp('finanzas', a.folio, 'direccion', 'aprobada', { sufijo: 'rls' }), 'ni siquiera finanzas inserta un nivel distinto de finanzas', 'Solo Finanzas decide', 400)
      await esperaError(t, insGuard('adquisiciones', a.folio, 'finanzas', 'aprobada'), 'adquisiciones no aprueba (guard)', 'Solo el rol Finanzas', 400)
      // Sin liga, liga a inactivo, liga a participante sin rol finanzas
      await esperaError(t, insApp('finX', a.folio, 'finanzas', 'aprobada'), 'usuario finanzas SIN participante_id no puede aprobar', 'no está ligado', 400)
      await esperaError(t, insApp('finI', a.folio, 'finanzas', 'aprobada'), 'usuario ligado a un participante inactivo no puede aprobar', 'inactivo', 400)
      await esperaError(t, insApp('finN', a.folio, 'finanzas', 'aprobada'), 'usuario ligado a un participante sin rol finanzas no puede aprobar', 'ya no tiene el rol Finanzas', 400)
      // Tope insuficiente
      await esperaError(t, insApp('finanzas', a.folio, 'finanzas', 'aprobada'), 'tope de 10,000 no basta para 61,000', 'tope de aprobación', 400)
      await esperaError(t, insApp('finanzas', a.folio, 'finanzas', 'rechazada', { comentario: 'No' }), 'con tope insuficiente tampoco puede registrar un rechazo', 'tope de aprobación', 400)
      await esperaError(t, cambiar('finanzas', a.folio, 'rechazada', 'No'), 'ni rechazar directo con cmp_cambiar_estado (tope insuficiente)', 'Solo un aprobador de Finanzas', 400)
      await esperaError(t, cambiar('finX', a.folio, 'rechazada', 'No'), 'ni rechazar directo un usuario finanzas sin liga', 'Solo un aprobador de Finanzas', 400)
      await esperaError(t, cambiar('admin', a.folio, 'rechazada', 'No'), 'Dirección (admin) no rechaza en autorización', 'Solo un aprobador de Finanzas', 400)
      await esperaError(t, cambiar('admin', a.folio, 'autorizada'), 'admin no autoriza sin una aprobación válida', 'Falta la aprobación de Finanzas', 400)
      await esperaError(t, cambiar('finanzas', a.folio, 'autorizada'), 'finanzas sin aprobación registrada tampoco', 'Falta la aprobación de Finanzas', 400)
      t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`) === 0, 'ningún intento fallido dejó aprobaciones')
      // El sin tope sí: flujo igual al de la app (aprobación, monto autorizado, estado autorizada)
      t.estado(await insApp('finA', a.folio, 'finanzas', 'aprobada'), 201, 'el aprobador sin tope aprueba 61,000 desde la app')
      const ap = env.sql(`SELECT nivel, via, aprobador_nombre, aprobador_correo, monto FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`)[0]
      t.ok(ap.via === 'app' && ap.aprobador_nombre === 'Usuario finA' && ap.aprobador_correo === 'f1@ejemplo.mx' && Number(ap.monto) === 61000, 'el servidor fija vía app, nombre del usuario, correo del participante y monto')
      t.estado(await A('finA').patch('cmp_requisiciones', `folio=eq.${a.folio}`, { monto_autorizado: 61000 }), 200, 'fija el monto autorizado')
      t.estado(await cambiar('finA', a.folio, 'autorizada', 'Autorizada'), 200, 'y autoriza')
      t.ok(estado(a.folio) === 'autorizada', 'el aprobador sin tope autoriza 61,000 desde la app')
      // El de tope 10,000 sí aprueba 8,000 en la app
      t.estado(await insApp('finanzas', b.folio, 'finanzas', 'aprobada'), 201, 'el de tope 10,000 aprueba 8,000 desde la app')
      // Tope bajado después de aprobar (carrera): la aprobación deja de ser válida para autorizar
      env.sql("UPDATE cmp_participantes SET tope_aprobacion = 5000 WHERE id = 'p-f2'")
      await esperaError(t, cambiar('finanzas', b.folio, 'autorizada'), 'si el tope bajó antes de autorizar, la aprobación ya no cuenta', 'Falta la aprobación de Finanzas', 400)
      env.sql("UPDATE cmp_participantes SET tope_aprobacion = 10000 WHERE id = 'p-f2'")
      t.estado(await A('finanzas').patch('cmp_requisiciones', `folio=eq.${b.folio}`, { monto_autorizado: 8000 }), 200, 'monto autorizado de 8,000')
      t.estado(await cambiar('finanzas', b.folio, 'autorizada'), 200, 'autoriza')
      t.ok(estado(b.folio) === 'autorizada', 'el de tope 10,000 autoriza 8,000 desde la app')
      // Rechazar en la app con tope suficiente
      const c1 = await nuevaReq(7000)
      await esperaError(t, insApp('finanzas', c1.folio, 'finanzas', 'rechazada'), 'rechazar exige comentario', 'comentario es obligatorio', 400)
      t.estado(await insApp('finanzas', c1.folio, 'finanzas', 'rechazada', { comentario: 'Sin presupuesto' }), 201, 'registra el rechazo')
      t.estado(await cambiar('finanzas', c1.folio, 'rechazada', 'Sin presupuesto'), 200, 'rechaza')
      t.ok(estado(c1.folio) === 'rechazada', 'un aprobador elegible rechaza desde la app con motivo')
      t.ok(x.cuenta("SELECT 1 FROM cmp_aprobaciones WHERE nivel <> 'finanzas'") === 0, 'ninguna aprobación de nivel direccion o ceo en toda la base')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Diferencia (real > autorizado) también respeta el tope')
    {
      const a = await nuevaReq(8000)
      const tk = tokens(a.folio)
      await aprobar(tk[0].token, 'aprobada')
      const parte = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(a.folio)}`)[0].id
      await A('tesoreria').post('cmp_dinero', { id: 'd-dif-1', folio: a.folio, tipo: 'entrega_efectivo', monto: 8000, folio_caja_chica: 'CC-9', familia_gasto: 'Limpieza', receptor: 'Mau', registrado_por: 'Omar' })
      await A('tesoreria').patch('cmp_requisiciones', `folio=eq.${a.folio}`, { folio_caja_chica: 'CC-9', familia_gasto: 'Limpieza', receptor_efectivo: 'Mau' })
      await cambiar('tesoreria', a.folio, 'fondeada')
      await adq.post('cmp_compras', { id: 'co-dif-1', folio: a.folio, partida_id: parte, cantidad_comprada: 1, costo_unitario_real: 12000, proveedor: 'Proveedor Elegido SA' })
      await cambiar('adquisiciones', a.folio, 'comprada')
      const dif = (u, id, monto) => A(u).post('cmp_aprobaciones', { id, folio: a.folio, nivel: 'finanzas', decision: 'aprobada', aprobador_nombre: 'x', via: 'app', comentario: 'Diferencia', monto })
      await esperaError(t, dif('finanzas', 'ap-dif-f2', 1), 'tope 10,000 no aprueba una diferencia que lleva lo comprado a 12,000 (aunque capture monto 1)', 'tope de aprobación', 400)
      await esperaError(t, dif('admin', 'ap-dif-adm', 12000), 'admin no aprueba diferencias', 'permiso', 403)
      await esperaError(t, A('admin').rpc('t2_writer', { p_tabla: 'cmp_aprobaciones', p_op: 'insertar', p_fila: { id: 'ap-dif-adm2', folio: a.folio, nivel: 'finanzas', decision: 'aprobada', aprobador_nombre: 'x', via: 'app', comentario: 'Diferencia', monto: 12000 } }), 'ni por la puerta trasera', 'Solo el rol Finanzas', 400)
      t.estado(await dif('finA', 'ap-dif-f1', 12000), 201, 'el aprobador sin tope aprueba la diferencia')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)} AND comentario = 'Diferencia'`) === 1, 'queda 1 aprobación de la diferencia (la del aprobador sin tope)')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Directorio y perfiles: solo Dirección asigna topes, rol finanzas y participante_id')
    {
      const nuevo = (u, id, roles, topeV) => A(u).post('cmp_participantes', { id, nombre: 'Prueba ' + id, correo: id + '@ejemplo.mx', roles, tope_aprobacion: topeV ?? null })
      await esperaError(t, nuevo('talento', 'x-tal-tope', ['solicitante'], 5000), 'Talento no da de alta a alguien con tope', 'tope de aprobación solo lo asigna Dirección', 400)
      await esperaError(t, nuevo('capturista', 'x-cap-fin', ['finanzas'], null), 'Soporte no asigna el rol finanzas', 'solo los administra Dirección', 400)
      t.estado(await nuevo('talento', 'x-tal-sol', ['solicitante'], null), 201, 'Talento sí da de alta un solicitante normal (sin tope)')
      await esperaError(t, A('talento').patch('cmp_participantes', 'id=eq.x-tal-sol', { tope_aprobacion: 1 }), 'Talento no le pone tope a un participante existente', 'tope de aprobación solo lo asigna Dirección', 400)
      await esperaError(t, A('talento').patch('cmp_participantes', 'id=eq.p-f2', { tope_aprobacion: 99999 }), 'Talento no sube el tope de un aprobador (rol crítico)', 'solo los administra Dirección', 400)
      await esperaError(t, A('talento').patch('cmp_participantes', 'id=eq.x-tal-sol', { roles: ['solicitante', 'finanzas'] }), 'Talento no agrega el rol finanzas', 'solo los administra Dirección', 400)
      t.estado(await A('admin').patch('cmp_participantes', 'id=eq.p-f2', { tope_aprobacion: 20000 }), 200, 'admin (Dirección) cambia el tope')
      t.ok(Number(env.sql("SELECT tope_aprobacion t FROM cmp_participantes WHERE id = 'p-f2'")[0].t) === 20000, 'el tope quedó en 20,000')
      await A('admin').patch('cmp_participantes', 'id=eq.p-f2', { tope_aprobacion: 10000 })
      await A('admin').patch('cmp_participantes', 'id=eq.x-tal-sol', { tope_aprobacion: null })
      await nuevo('admin', 'x-adm-fin', ['finanzas'], 3000)
      t.ok(Number(env.sql("SELECT tope_aprobacion t FROM cmp_participantes WHERE id = 'x-adm-fin'")[0].t) === 3000, 'admin da de alta un aprobador con tope 3,000')
      await esperaError(t, nuevo('admin', 'x-adm-neg', ['finanzas'], -1), 'el tope no puede ser negativo', 'regla de la base', 400)
      await esperaError(t, nuevo('admin', 'x-adm-malo', ['inventado'], null), 'el CHECK de roles sigue rechazando roles desconocidos', 'regla de la base', 400)

      // profiles.participante_id
      const idDe = (u) => env.sql(`SELECT id FROM profiles WHERE username = '${u}'`)[0].id
      const antes = env.sql("SELECT participante_id p FROM profiles WHERE username = 'finanzas'")[0].p
      const pr = await A('finanzas').patch('profiles', `id=eq.${idDe('finanzas')}`, { participante_id: 'p-f1' })
      t.ok(pr.status === 403 && env.sql("SELECT participante_id p FROM profiles WHERE username = 'finanzas'")[0].p === antes, 'un usuario no puede ligarse a otro aprobador (los permisos de profiles no se lo permiten)')
      const wr = (u, uid, p) => A(u).rpc('t2_writer', { p_tabla: 'profiles', p_op: 'actualizar', p_donde: { id: uid }, p_fila: p })
      await esperaError(t, wr('finanzas', idDe('finanzas'), { participante_id: 'p-f1' }), 'aun sin los permisos de la API, el guard de columna lo impide', 'Solo Dirección liga', 400)
      await esperaError(t, wr('talento', idDe('talento'), { participante_id: 'p-f1' }), 'Talento tampoco se liga a un aprobador', 'Solo Dirección liga', 400)
      t.estado(await A('admin').patch('profiles', `id=eq.${idDe('finX')}`, { participante_id: 'p-f1' }), 200, 'admin sí liga un usuario a un participante')
      t.ok(env.sql("SELECT participante_id p FROM profiles WHERE username = 'finX'")[0].p === 'p-f1', 'quedó ligado')
      t.ok(x.cuenta("SELECT 1 FROM inv_bitacora WHERE tabla = 'profiles' AND despues LIKE '%p-f1%'") >= 1, 'el cambio de participante_id queda en la bitácora inmutable')
      await A('admin').patch('profiles', `id=eq.${idDe('finX')}`, { participante_id: null })
      await esperaError(t, A('admin').patch('profiles', `id=eq.${idDe('finanzas')}`, { participante_id: 'no-existe' }), 'participante_id debe existir en el directorio (llave foránea)', 'Referencia inválida', 409)
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Dirección no lee las ligas ni los correos de aprobación; sí el aviso informativo')
    {
      const ad = A('admin')
      t.estado(await ad.get('cmp_tokens'), 403, 'admin no lee ninguna liga viva (cmp_tokens)')
      t.ok((await ad.get('cmp_notificaciones', "tipo=like.autorizacion*")).json.length === 0, 'admin no lee los correos autorizacion_* (llevan ligas de un solo uso)')
      t.ok((await ad.get('cmp_notificaciones', 'tipo=eq.aviso_direccion')).json.length >= 4, 'admin sí lee el aviso informativo a Dirección')
      t.ok((await ad.get('cmp_notificaciones', 'tipo=eq.tesoreria_fondos')).json.length >= 1, 'admin sigue leyendo los demás correos')
      const upd = await ad.patch('cmp_notificaciones', 'tipo=eq.autorizacion_finanzas', { para_correo: 'dir@ejemplo.mx' })
      t.ok(upd.status === 403 && x.cuenta("SELECT 1 FROM cmp_notificaciones WHERE tipo = 'autorizacion_finanzas' AND para_correo = 'dir@ejemplo.mx'") === 0, 'admin no puede redirigir un correo de autorización')
      t.ok((await adq.get('cmp_tokens')).status === 403 && (await adq.get('cmp_notificaciones')).status === 403, 'adquisiciones tampoco lee ligas ni la bandeja')
      t.ok((await ad.get('cmp_aprobaciones', 'select=id')).json.length > 0, 'admin sí ve las aprobaciones registradas')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Datos previos e inmutabilidad')
    {
      const r = env.sql("UPDATE cmp_aprobaciones SET comentario = 'x'", { ignorarError: true })
      t.ok(/inmutable/i.test(r.error), 'aprobaciones siguen siendo append-only (la base lo rechaza)')
      const ins = env.sql(`INSERT INTO cmp_aprobaciones (id, folio, nivel, decision, aprobador_nombre, via, monto) SELECT 'ap-viejo-dir', folio, 'direccion', 'aprobada', 'x', 'correo', 1 FROM cmp_requisiciones WHERE estado = 'en_autorizacion' LIMIT 1`, { ignorarError: true })
      t.ok(/Solo Finanzas decide/.test(ins.error), 'ni escribiendo directo en la base se inserta una aprobación de nivel direccion (ya no existe ese voto)')
      const antes = x.cuenta('SELECT 1 FROM cmp_aprobaciones')
      t.estado(await A('admin').delete('cmp_aprobaciones', 'id=eq.x'), 405, 'aprobaciones: el DELETE sigue rechazándose')
      t.ok(x.cuenta('SELECT 1 FROM cmp_aprobaciones') === antes, 'y no se borra nada')
      t.ok(x.cuenta("SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = 'trg_bd_cmp_participantes'") === 1, 'la protección contra borrado del directorio sigue activa')
      env.sql("UPDATE cmp_participantes SET tope_aprobacion = 10000 WHERE id = 'p-f2'")
      const mig2 = env.migrar()
      t.ok(mig2.status === 0 && x.cuenta("SELECT 1 FROM cmp_participantes WHERE id = 'p-f2' AND tope_aprobacion = 10000") === 1, 'volver a correr las migraciones no toca los topes ya asignados')
    }
  } finally {
    await env.detener()
  }
  return t.resumen()
}
