// Ligas (tokens) de aprobación: un solo uso, expiración con reloj inyectado, tipos, nunca viajan al navegador ni a la bitácora;
// matriz de transiciones y de roles por estado; atomicidad de las RPC (si falla un paso no queda nada a medias);
// concurrencia real de dos aprobaciones simultáneas (procesos PHP en paralelo contra la misma base).
import { spawn } from 'node:child_process'
import path from 'node:path'
import { Pruebas } from './lib/t.mjs'
import { PHP, PHP_INI, RAIZ } from './lib/harness.mjs'
import { entorno, participantes, ligar, atajos, esperaError, msg, sq, rpcEn, asegurarProveedor, asegurarExcepcion } from './fixtures/compras-lib.mjs'

export async function correr() {
  const t = new Pruebas('t25-compras-tokens-atomicidad')
  const env = await entorno('t25', { usuariosExtra: [['finA', 'finanzas']] })
  try {
    const x = atajos(env)
    const { anon, A } = x
    const adq = A('adquisiciones')
    participantes(env, [
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `p-s${n}`, nombre: `Solicitante ${n}`, correo: `s${n}@ejemplo.mx`, area: 'Mantenimiento', roles: ['solicitante'] })),
      { id: 'p-mau', nombre: 'Mauricio Demo', correo: 'mau@ejemplo.mx', roles: ['comprador'] },
      { id: 'p-f1', nombre: 'Finanzas Uno', correo: 'f1@ejemplo.mx', roles: ['finanzas'] },
      { id: 'p-f2', nombre: 'Finanzas Dos', correo: 'f2@ejemplo.mx', roles: ['finanzas'], tope: 100000 },
      { id: 'p-tes', nombre: 'Tesoreria Demo', correo: 'tes@ejemplo.mx', roles: ['tesoreria'] },
      { id: 'p-dir', nombre: 'Direccion Demo', correo: 'dir@ejemplo.mx', roles: ['direccion'] },
    ])
    ligar(env, 'finA', 'p-f1')
    const interna = async (fn, ...args) => (await anon.rpc('t2_interna', { p_fn: fn, p_args: args })).json
    let seq = 0
    /** Requisición en autorización con ligas emitidas. `en` = hora (ISO) a la que se solicita (reloj inyectado), o null = reloj real. */
    async function enAutorizacion(monto = 8000, en = null) {
      seq++
      const f = (await x.crear({ solicitanteId: 'p-s' + (seq % 8), ubicaciones: ['suc-bolivia'], urgencia: 'normal', partidas: [{ categoriaId: 'cat-limpieza', producto: 'Trapeador', cantidad: 1 }] })).folio
      await x.cambiar('adquisiciones', f, 'en_cotizacion')
      const part = env.sql(`SELECT id FROM cmp_partidas WHERE folio = ${sq(f)}`)[0].id
      await adq.post('cmp_cotizaciones', { id: 'c' + seq, folio: f, proveedor: 'Prov SA', elegida: true })
      await adq.post('cmp_cotizacion_items', { cotizacion_id: 'c' + seq, partida_id: part, precio_unitario: monto })
      asegurarProveedor(env, f)   // compuerta del catálogo: proveedor de apoyo por SQL (el catálogo se prueba en t29)
      if (en) {
        // con la hora fijada; si el servidor pide la excepción de cotizaciones (monto ≥ umbral con 1 cotización: regla de t34) se documenta la de apoyo y se reintenta
        const llama = () => rpcEn(adq, 'cmp_cambiar_estado', { p_folio: f, p_a: 'en_autorizacion', p_comentario: null }, en)
        const r0 = await llama()
        if (r0.status >= 400 && /cotizaciones de proveedores distintos/.test(msg(r0))) { asegurarExcepcion(env, f); await llama() }
      }
      else await x.cambiar('adquisiciones', f, 'en_autorizacion')
      const p = { p_folio: f, p_nivel: 'finanzas', p_asunto: 'Autorización', p_html: '<p>{{NOMBRE}}</p>{{LIGA_APROBAR}}' }
      const r = en ? await rpcEn(adq, 'cmp_solicitar_autorizacion', p, en) : await adq.rpc('cmp_solicitar_autorizacion', p)
      if (r.status !== 200) throw new Error(msg(r))
      const tokens = env.sql(`SELECT token, aprobador_correo FROM cmp_tokens WHERE folio = ${sq(f)} ORDER BY aprobador_correo`)
      return { folio: f, tokens, part }
    }
    const aprobar = (tok, d, com) => anon.rpc('cmp_aprobar_por_token', { p_token: tok, p_decision: d, p_comentario: com ?? null })

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Ligas: vigencia con reloj inyectado')
    {
      const T = '2026-05-01T10:00:00Z'
      const a = await enAutorizacion(8000, T)
      const exp = env.sql(`SELECT expira_at, created_at FROM cmp_tokens WHERE folio = ${sq(a.folio)} LIMIT 1`)[0]
      t.ok(exp.created_at === '2026-05-01 10:00:00.000' && exp.expira_at === '2026-05-16 10:00:00.000', 'la liga se crea con la hora del reloj y vence a los 15 días (dias_expira_token)')
      const v0 = (await rpcEn(anon, 'cmp_ver_para_aprobar', { p_token: a.tokens[0].token }, '2026-05-16T09:59:59Z')).json
      t.ok(v0.expirado === false && v0.usado === false && v0.valida === true, 'un segundo antes de vencer: vigente')
      const v1 = (await rpcEn(anon, 'cmp_ver_para_aprobar', { p_token: a.tokens[0].token }, '2026-05-16T10:00:01Z')).json
      t.ok(v1.expirado === true, 'un segundo después: expirado')
      await esperaError(t, rpcEn(anon, 'cmp_aprobar_por_token', { p_token: a.tokens[0].token, p_decision: 'aprobada' }, '2026-05-16T10:00:01Z'), 'aprobar con la liga vencida', 'La liga expiró; pide que te la reenvíen.', 400)
      await esperaError(t, rpcEn(anon, 'cmp_aprobar_por_token', { p_token: a.tokens[0].token, p_decision: 'rechazada', p_comentario: 'no' }, '2026-06-30T10:00:00Z'), 'tampoco rechazar con la liga vencida', 'La liga expiró', 400)
      t.ok(x.estado(a.folio) === 'en_autorizacion' && x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`) === 0, 'la requisición no se movió')
      const ok = (await rpcEn(anon, 'cmp_aprobar_por_token', { p_token: a.tokens[1].token, p_decision: 'aprobada', p_comentario: 'ok' }, '2026-05-16T09:59:59Z')).json
      t.ok(ok.estado === 'autorizada', 'con la hora dentro de la vigencia sí se aprueba')
      env.sql("UPDATE cmp_config SET valor = '2' WHERE clave = 'dias_expira_token'")
      const b = await enAutorizacion(8000, T)
      t.ok(env.sql(`SELECT expira_at FROM cmp_tokens WHERE folio = ${sq(b.folio)} LIMIT 1`)[0].expira_at === '2026-05-03 10:00:00.000', 'dias_expira_token configurable (2 días)')
      env.sql("UPDATE cmp_config SET valor = '15' WHERE clave = 'dias_expira_token'")
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Ligas: un solo uso, otro tipo, consumo al salir de autorización y secreto')
    {
      const a = await enAutorizacion(8000)
      const ver = (await anon.rpc('cmp_ver_para_aprobar', { p_token: a.tokens[0].token })).json
      t.ok(ver.usado === false && ver.aprobador === 'Finanzas Uno' && ver.estado === 'en_autorizacion', 'ver_para_aprobar: sin usar, nombre del aprobador y estado')
      t.ok(!JSON.stringify(ver).includes(a.tokens[0].token) && !JSON.stringify(ver).includes(a.tokens[1].token), 'la vista pública no devuelve ningún token')
      const r1 = await aprobar(a.tokens[0].token, 'aprobada')
      t.ok(!r1.texto.includes(a.tokens[0].token), 'la respuesta de aprobar tampoco')
      const v2 = (await anon.rpc('cmp_ver_para_aprobar', { p_token: a.tokens[0].token })).json
      t.ok(v2.usado === true && v2.estado === 'autorizada', 'después de usarla: usado = true')
      await esperaError(t, aprobar(a.tokens[0].token, 'aprobada'), 'segunda vez con la misma liga', 'Esta liga ya fue utilizada.', 400)
      await esperaError(t, aprobar(a.tokens[1].token, 'rechazada', 'tarde'), 'la liga del otro aprobador, ya consumida', 'Esta liga ya fue utilizada.', 400)
      t.ok(x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(a.folio)} AND usado_at IS NULL`) === 0, 'todas las ligas de la requisición quedaron consumidas')
      t.ok(env.sql(`SELECT token_usado FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`)[0].token_usado === a.tokens[0].token, 'la aprobación guarda qué liga se usó (auditoría)')
      // el token no aparece en la bitácora ni en los correos que lee Dirección
      t.ok(x.cuenta(`SELECT 1 FROM inv_bitacora WHERE antes LIKE ${sq('%' + a.tokens[0].token + '%')} OR despues LIKE ${sq('%' + a.tokens[0].token + '%')}`) === 0, 'la bitácora nunca contiene un token (se limpia antes de guardar)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE tipo <> 'autorizacion_finanzas' AND cuerpo_html LIKE ${sq('%' + a.tokens[0].token + '%')}`) === 0, 'ningún correo que no sea de autorización lleva el token')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE tipo = 'autorizacion_finanzas' AND cuerpo_html LIKE ${sq('%/compras/aprobar/' + a.tokens[0].token + '?d=aprobada%')}`) === 1, 'solo el correo de su dueño lleva su liga')
      // liga de otro tipo
      env.sql(`INSERT INTO cmp_tokens (token, folio, tipo, nivel, aprobador_correo, aprobador_nombre, expira_at) VALUES ('tok-aud', ${sq(a.folio)}, 'auditoria', NULL, NULL, NULL, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY))`)
      await esperaError(t, aprobar('tok-aud', 'aprobada'), 'una liga de tipo auditoria no aprueba', 'La liga no es válida.', 400)
      t.ok((await anon.rpc('cmp_ver_para_aprobar', { p_token: 'tok-aud' })).json === null, 'ni se ve como liga de aprobación')
      // cancelar la requisición consume las ligas vivas
      const b = await enAutorizacion(8000)
      t.estado(await x.cambiar('adquisiciones', b.folio, 'cancelada', 'Ya no se necesita'), 200, 'Adquisiciones cancela en autorización')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(b.folio)} AND usado_at IS NULL`) === 0, 'las ligas vivas quedaron consumidas')
      await esperaError(t, aprobar(b.tokens[0].token, 'aprobada'), 'ya no se puede aprobar una requisición cancelada', 'ya fue utilizada', 400)
      const c = await enAutorizacion(8000)
      t.estado(await x.cambiar('adquisiciones', c.folio, 'en_espera', 'Esperar'), 200, 'en espera')
      t.estado(await x.cambiar('adquisiciones', c.folio, 'en_autorizacion'), 200, 'vuelve a autorización')
      await esperaError(t, aprobar(c.tokens[0].token, 'aprobada'), 'las ligas de la ronda anterior no sirven', 'ya fue utilizada', 400)
      // rechazo por liga: historial, correos y comentario
      const d = await enAutorizacion(8000)
      const rr = (await aprobar(d.tokens[0].token, 'rechazada', '  Sin presupuesto este mes  ')).json
      t.ok(rr.estado === 'rechazada' && rr.mensaje === 'Rechazada. Se avisó al solicitante y a Adquisiciones.', 'rechazo por liga: estado y mensaje originales')
      const h = env.sql(`SELECT comentario, usuario FROM cmp_historial WHERE folio = ${sq(d.folio)} AND a_estado = 'rechazada'`)[0]
      t.ok(h.comentario === 'Rechazada por Finanzas Uno (finanzas): Sin presupuesto este mes' && h.usuario === 'Finanzas Uno', 'historial: «Rechazada por X (finanzas): motivo» y el usuario es el aprobador')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(d.folio)} AND tipo = 'estado_solicitante'`) === 1 && x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(d.folio)} AND tipo = 'estado_comprador'`) === 1, 'se avisa al solicitante y al comprador')
      t.ok(env.sql(`SELECT cuerpo_html FROM cmp_notificaciones WHERE requisicion_id = ${sq(d.folio)} AND tipo = 'estado_solicitante'`)[0].cuerpo_html.includes('<b>Motivo:</b> Sin presupuesto este mes'), 'el correo al solicitante lleva el motivo')
      t.ok(env.sql(`SELECT comentario FROM cmp_aprobaciones WHERE folio = ${sq(d.folio)}`)[0].comentario === 'Sin presupuesto este mes', 'la aprobación guarda el comentario recortado')
      // por la bitácora quedó quién actuó
      t.ok(x.cuenta(`SELECT 1 FROM inv_bitacora WHERE tabla = 'cmp_aprobaciones' AND usuario_nombre = 'Aprobador (liga de correo): Finanzas Uno'`) >= 1, 'bitácora: «Aprobador (liga de correo): nombre»')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Guard de ligas (de una liga solo se puede estampar usado_at, una vez)')
    {
      const a = await enAutorizacion(8000)
      const upd = (tok, fila, u = 'admin') => A(u).rpc('t2_writer', { p_tabla: 'cmp_tokens', p_op: 'actualizar', p_donde: { token: tok }, p_fila: fila })
      await esperaError(t, upd(a.tokens[0].token, { aprobador_correo: 'otro@ejemplo.mx' }), 'no se cambia el dueño de la liga', 'Los tokens de aprobación no se modifican.', 400)
      await esperaError(t, upd(a.tokens[0].token, { expira_at: '2099-01-01T00:00:00Z' }), 'no se alarga la vigencia', 'Los tokens de aprobación no se modifican.', 400)
      await esperaError(t, upd(a.tokens[0].token, { nivel: 'direccion' }), 'no se cambia el nivel', 'Los tokens de aprobación no se modifican.', 400)
      t.estado(await upd(a.tokens[0].token, { usado_at: '2026-01-01T00:00:00Z' }), 200, 'estampar usado_at sí')
      await esperaError(t, upd(a.tokens[0].token, { usado_at: '2027-01-01T00:00:00Z' }), 'una vez usada no se vuelve a tocar', 'Los tokens de aprobación no se modifican.', 400)
      for (const u of ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'capturista']) t.estado(await A(u).patch('cmp_tokens', 'token=eq.x', { usado_at: null }), 403, `${u} no escribe cmp_tokens por la API`)
      t.estado(await A('admin').post('cmp_tokens', { token: 'mio', folio: a.folio, expira_at: '2099-01-01T00:00:00Z' }), 403, 'nadie inserta ligas por la API (solo las RPC)')
      const sd = env.sql(`UPDATE cmp_tokens SET aprobador_correo = 'x@x.mx' WHERE token = ${sq(a.tokens[1].token)}`, { ignorarError: true })
      t.ok(/Los tokens de aprobación no se modifican/.test(sd.error), 'escribiendo directo en la base, el trigger también lo impide')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Matriz de transiciones y de roles por estado (idéntica a Postgres)')
    {
      const ESTADOS = ['recibida', 'en_cotizacion', 'en_autorizacion', 'autorizada', 'fondeada', 'comprada', 'entregada', 'en_espera', 'rechazada', 'cancelada']
      const LEGALES = new Set(['recibida>en_cotizacion', 'recibida>en_espera', 'recibida>cancelada', 'en_cotizacion>en_autorizacion', 'en_cotizacion>en_espera', 'en_cotizacion>cancelada', 'en_autorizacion>autorizada', 'en_autorizacion>rechazada', 'en_autorizacion>en_cotizacion', 'en_autorizacion>en_espera', 'en_autorizacion>cancelada', 'autorizada>fondeada', 'autorizada>en_espera', 'autorizada>cancelada', 'fondeada>comprada', 'fondeada>en_espera', 'fondeada>cancelada', 'comprada>entregada', 'comprada>cancelada', 'en_espera>recibida', 'en_espera>en_cotizacion', 'en_espera>en_autorizacion', 'en_espera>autorizada', 'en_espera>fondeada', 'en_espera>cancelada', 'en_espera>rechazada'])
      const ROLES = { recibida: ['admin', 'adquisiciones'], en_cotizacion: ['admin', 'adquisiciones', 'finanzas'], en_autorizacion: ['admin', 'adquisiciones'], autorizada: ['admin', 'finanzas'], rechazada: ['admin', 'finanzas'], fondeada: ['admin', 'tesoreria', 'cuentas_por_pagar'], comprada: ['admin', 'adquisiciones'], entregada: ['admin', 'adquisiciones', 'capturista', 'mantenimiento'], en_espera: ['admin', 'adquisiciones', 'finanzas'], cancelada: ['admin', 'adquisiciones', 'finanzas'] }
      let malT = 0
      for (const de of ESTADOS) for (const a of ESTADOS) if ((await interna('transicion_valida', de, a)) !== LEGALES.has(`${de}>${a}`)) { malT++; console.log('    transición distinta', de, a) }
      t.ok(malT === 0, 'las 100 combinaciones de transición coinciden (26 legales)')
      let malR = 0
      for (const rol of ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'capturista', 'mantenimiento', 'talento', 'solicitante', '', 'inventado']) for (const a of ESTADOS) if ((await interna('rol_puede_estado', rol, a)) !== (ROLES[a] ?? []).includes(rol)) { malR++; console.log('    rol distinto', rol, a) }
      t.ok(malR === 0, 'las 110 combinaciones rol × estado coinciden (sin forma de pago: «fondeada» admite a Tesorería y a Cuentas por pagar)')
      // con la forma de pago de la requisición, «fondeada» se rutea: efectivo -> Tesorería; transferencia o tarjeta -> Cuentas por pagar (admin siempre)
      const rf = async (rol, forma) => interna('rol_puede_estado', rol, 'fondeada', forma)
      t.ok((await rf('tesoreria', 'efectivo')) === true && (await rf('tesoreria', 'transferencia')) === false && (await rf('tesoreria', 'tarjeta')) === false, 'fondeada por forma de pago: Tesorería solo efectivo')
      t.ok((await rf('cuentas_por_pagar', 'transferencia')) === true && (await rf('cuentas_por_pagar', 'tarjeta')) === true && (await rf('cuentas_por_pagar', 'efectivo')) === false, 'fondeada por forma de pago: Cuentas por pagar solo transferencia y tarjeta')
      t.ok((await rf('admin', 'efectivo')) === true && (await rf('admin', 'tarjeta')) === true && (await rf('finanzas', 'efectivo')) === false && (await rf('adquisiciones', 'transferencia')) === false, 'admin siempre; finanzas y adquisiciones nunca fondean')
      t.ok((await interna('rol_puede_estado', 'admin', 'estado-raro')) === false && (await interna('transicion_valida', null, 'recibida')) === false, 'estados desconocidos o nulos: falso')
      t.ok((await interna('estado_label', 'en_autorizacion')) === '2. En firma / autorización' && (await interna('estado_label', 'entregada')) === 'Comprada y entregada' && (await interna('estado_label', 'raro')) === 'raro' && (await interna('nivel_label', 'ceo')) === 'los CEOs' && (await interna('nivel_label', 'finanzas')) === 'Finanzas', 'etiquetas de estado y de nivel')
      t.ok((await interna('esc', `<a href="x">&'</a>`)) === `&lt;a href=&quot;x&quot;&gt;&amp;'&lt;/a&gt;` && (await interna('esc', null)) === '', 'cmp_esc escapa & < > " y deja las comillas simples')
      const h = await interna('html', 'Título <x>', '<p>cuerpo</p>', 'Aprobar', 'https://a.mx/?a=1&b="2"', 'Rechazar', 'https://a.mx/r')
      t.ok(h.includes('<h2 style="margin:0 0 12px;font-size:17px;color:#111827">Título &lt;x&gt;</h2><p>cuerpo</p>') && h.includes('href="https://a.mx/?a=1&amp;b=&quot;2&quot;"') && h.includes('>Rechazar</a>') && h.includes('GRUPO VIZCARRA · COMPRAS INDIRECTAS') && h.includes('No respondas a este correo.'), 'cmp_html: título escapado, cuerpo tal cual, botones con URL escapada, pie')
      t.ok(!(await interna('html', 'T', 'c')).includes('<a '), 'sin botón no hay enlace')
      t.ok(!(await interna('html', 'T', 'c', 'Solo')).includes('<a '), 'botón sin URL: tampoco')
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Atomicidad: si falla un paso, no queda nada a medias')
    {
      const a = await enAutorizacion(8000)
      const estadoTodo = () => [x.estado(a.folio), x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`), x.cuenta(`SELECT 1 FROM cmp_dinero WHERE folio = ${sq(a.folio)}`), x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(a.folio)}`), x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(a.folio)} AND usado_at IS NULL`), x.cuenta('SELECT 1 FROM cmp_notificaciones'), x.cuenta('SELECT 1 FROM inv_bitacora'), env.sql(`SELECT monto_autorizado m, requiere_direccion r FROM cmp_requisiciones WHERE folio = ${sq(a.folio)}`)[0].m].join('|')
      const antes = estadoTodo()
      // falla simulada en el ÚLTIMO paso (aviso al comprador), cuando la requisición ya cambió de estado dentro de la transacción
      env.sql(`DELIMITER $$
CREATE TRIGGER t_falla BEFORE INSERT ON cmp_notificaciones FOR EACH ROW BEGIN IF NEW.tipo = 'estado_comprador' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla simulada'; END IF; END$$
DELIMITER ;`)
      const r = await aprobar(a.tokens[0].token, 'aprobada')
      t.ok(r.status === 400 && /falla simulada/.test(msg(r)), 'la aprobación falla en el último paso')
      t.ok(estadoTodo() === antes, 'y NO quedó: ni la aprobación, ni el cambio de estado, ni el historial, ni la solicitud de dinero, ni los correos previos, ni la bitácora; la liga sigue sin usar')
      env.sql('DROP TRIGGER t_falla')
      const r2 = await aprobar(a.tokens[0].token, 'aprobada')
      t.ok(r2.status === 200 && r2.json.estado === 'autorizada', 'quitada la falla, la MISMA liga funciona (no se había consumido)')
      t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`) === 1 && x.cuenta(`SELECT 1 FROM cmp_dinero WHERE folio = ${sq(a.folio)}`) === 1, 'una aprobación y una solicitud de dinero')
      // solicitar autorización: falla al encolar el correo -> no quedan ligas
      const b = await enAutorizacion(8000)
      const ligas = x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(b.folio)}`)
      env.sql(`DELIMITER $$
CREATE TRIGGER t_falla2 BEFORE INSERT ON cmp_notificaciones FOR EACH ROW BEGIN IF NEW.tipo = 'autorizacion_finanzas' AND NEW.para_correo = 'f2@ejemplo.mx' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla simulada 2'; END IF; END$$
DELIMITER ;`)
      const s = await adq.rpc('cmp_solicitar_autorizacion', { p_folio: b.folio, p_nivel: 'finanzas', p_asunto: 'x', p_html: '{{LIGA_APROBAR}}' })
      t.ok(s.status === 400 && x.cuenta(`SELECT 1 FROM cmp_tokens WHERE folio = ${sq(b.folio)}`) === ligas, 'solicitar autorización: si falla el correo del 2.º aprobador no queda la liga del 1.º (todo o nada)')
      env.sql('DROP TRIGGER t_falla2')
      // cambiar estado: un guard falla después de escribir el historial -> no queda historial
      const c = await enAutorizacion(8000)
      const h0 = x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(c.folio)}`)
      env.sql(`DELIMITER $$
CREATE TRIGGER t_falla3 BEFORE UPDATE ON cmp_tokens FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla simulada 3'$$
DELIMITER ;`)
      const cc = await x.cambiar('adquisiciones', c.folio, 'cancelada', 'prueba')
      t.ok(cc.status >= 400 && x.estado(c.folio) === 'en_autorizacion' && x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(c.folio)}`) === h0, 'cambiar estado: si falla al consumir las ligas no queda el historial ni el nuevo estado')
      env.sql('DROP TRIGGER t_falla3')
      t.estado(await x.cambiar('adquisiciones', c.folio, 'cancelada', 'prueba'), 200, 'sin la falla, se cancela')
      // alta pública: falla al encolar el último correo -> no queda la requisición
      const reqs = x.cuenta('SELECT 1 FROM cmp_requisiciones')
      env.sql(`DELIMITER $$
CREATE TRIGGER t_falla4 BEFORE INSERT ON cmp_notificaciones FOR EACH ROW BEGIN IF NEW.tipo = 'nueva_requisicion' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla simulada 4'; END IF; END$$
DELIMITER ;`)
      const al = await anon.rpc('cmp_crear_requisicion', { payload: { solicitanteId: 'p-s1', ubicaciones: ['suc-bolivia'], partidas: [{ categoriaId: 'cat-limpieza', producto: 'X', cantidad: 1 }] } })
      t.ok(al.status === 400 && x.cuenta('SELECT 1 FROM cmp_requisiciones') === reqs, 'alta pública: si falla el último correo no queda la requisición')
      env.sql('DROP TRIGGER t_falla4')
      // el contexto «sistema» no se filtra: tras una aprobación por liga, un usuario sin permiso sigue sin poder tocar columnas ajenas
      await esperaError(t, A('finanzas').patch('cmp_requisiciones', `folio=eq.${a.folio}`, { notas: 'x' }), 'después de una RPC del sistema, las reglas por rol siguen vigentes', 'solo puede', 400)
    }

    // ------------------------------------------------------------------------------------------------------------------
    t.grupo('Concurrencia: dos aprobaciones simultáneas (procesos PHP en paralelo)')
    {
      const lanzar = (rpc, params, { inicio = 0, retener = 0, usuarioId = null, folio = null } = {}) => new Promise((resolve, reject) => {
        const args = ['-c', PHP_INI, path.join(RAIZ, 'tests', 'fixtures', 't2-concurrente.php'), env.cfgPath, rpc, JSON.stringify(params)]
        if (inicio) args.push(`--inicio-ms=${inicio}`)
        if (retener) args.push(`--retener-ms=${retener}`, `--folio=${folio}`)
        if (usuarioId) args.push(`--usuario-id=${usuarioId}`)
        // mismo entorno que el servidor de la prueba (APP_KEY, DB_*, DGA_CONFIG_OVERRIDE…): el fixture arranca Laravel fuera de HTTP
        const p = spawn(PHP, args, { cwd: RAIZ, env: { ...process.env, ...env.vars } })
        let out = ''; let err = ''
        p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
        p.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())) } catch { reject(new Error('sin respuesta: ' + out + err)) } })
      })
      // (1) Ventana abierta a propósito: el proceso A retiene el bloqueo de la requisición 600 ms; B llega durante la espera.
      {
        const a = await enAutorizacion(8000)
        const ini = Date.now() + 1500
        const [ra, rb] = await Promise.all([
          lanzar('cmp_aprobar_por_token', { p_token: a.tokens[0].token, p_decision: 'aprobada', p_comentario: 'A' }, { inicio: ini, retener: 700, folio: a.folio }),
          (async () => lanzar('cmp_aprobar_por_token', { p_token: a.tokens[1].token, p_decision: 'aprobada', p_comentario: 'B' }, { inicio: ini + 150 }))(),
        ])
        t.ok(ra.estado === 200 && ra.cuerpo.estado === 'autorizada', 'el primero autoriza')
        t.ok(rb.estado === 400 && /ya fue utilizada|ya no está en autorización/.test(rb.cuerpo.message), `el segundo se rechaza limpiamente (${rb.cuerpo.message})`)
        t.ok(rb.t_fin - rb.t_ini >= 400, `el segundo ESPERÓ el bloqueo (${rb.t_fin - rb.t_ini} ms) en vez de pisarlo: la requisición se serializa [A ${ra.t_ini}-${ra.t_fin}, B ${rb.t_ini}-${rb.t_fin}]`)
        t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`) === 1 && x.cuenta(`SELECT 1 FROM cmp_dinero WHERE folio = ${sq(a.folio)} AND tipo = 'solicitud'`) === 1 && x.cuenta(`SELECT 1 FROM cmp_notificaciones WHERE requisicion_id = ${sq(a.folio)} AND tipo = 'tesoreria_fondos'`) === 1, 'una sola aprobación, una sola solicitud de dinero, un solo aviso a Tesorería')
        t.ok(x.estado(a.folio) === 'autorizada' && x.cuenta(`SELECT 1 FROM cmp_historial WHERE folio = ${sq(a.folio)} AND a_estado = 'autorizada'`) === 1, 'estado autorizada con una sola entrada en el historial')
      }
      // (2) Misma liga pulsada dos veces a la vez (doble clic)
      {
        const a = await enAutorizacion(8000)
        const ini = Date.now() + 1500
        const [r1, r2] = await Promise.all([1, 2].map((i) => lanzar('cmp_aprobar_por_token', { p_token: a.tokens[0].token, p_decision: 'aprobada', p_comentario: 'clic ' + i }, { inicio: ini })))
        const oks = [r1, r2].filter((r) => r.estado === 200)
        t.ok(oks.length === 1 && [r1, r2].filter((r) => r.estado === 400).length === 1, 'doble clic: exactamente uno gana y el otro recibe un error de negocio (no un 500)')
        t.ok(x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`) === 1, 'una sola aprobación')
      }
      // (3) Carrera pura (sin retener) varias veces: dos aprobadores con distinta liga, mismo instante
      {
        let bien = 0
        let fugas = 0
        for (let i = 0; i < 6; i++) {
          const a = await enAutorizacion(8000)
          const ini = Date.now() + 1200
          const rs = await Promise.all(a.tokens.map((tk, j) => lanzar('cmp_aprobar_por_token', { p_token: tk.token, p_decision: j === 0 ? 'aprobada' : 'rechazada', p_comentario: j === 0 ? null : 'no' }, { inicio: ini })))
          const ganadores = rs.filter((r) => r.estado === 200)
          const perdedores = rs.filter((r) => r.estado !== 200)
          const aprob = x.cuenta(`SELECT 1 FROM cmp_aprobaciones WHERE folio = ${sq(a.folio)}`)
          const est = x.estado(a.folio)
          if (ganadores.length === 1 && perdedores.length === 1 && perdedores[0].estado === 400 && aprob === 1 && ['autorizada', 'rechazada'].includes(est) && ganadores[0].cuerpo.estado === est) bien++
          else { fugas++; console.log('    carrera inconsistente', JSON.stringify(rs), aprob, est) }
        }
        t.ok(bien === 6 && fugas === 0, `6 carreras (aprobar vs rechazar al mismo tiempo): siempre un ganador y un rechazo limpio (${bien}/6)`)
      }
      // (4) Aprobar mientras Adquisiciones cancela
      {
        const a = await enAutorizacion(8000)
        const ini = Date.now() + 1500
        const idAdq = env.sql("SELECT id FROM profiles WHERE username = 'adquisiciones'")[0].id
        const [rA, rC] = await Promise.all([
          lanzar('cmp_aprobar_por_token', { p_token: a.tokens[0].token, p_decision: 'aprobada' }, { inicio: ini }),
          lanzar('cmp_cambiar_estado', { p_folio: a.folio, p_a: 'cancelada', p_comentario: 'cancelar' }, { inicio: ini, usuarioId: idAdq }),
        ])
        const est = x.estado(a.folio)
        const hist = env.sql(`SELECT a_estado FROM cmp_historial WHERE folio = ${sq(a.folio)} ORDER BY fecha, id`).map((h) => h.a_estado)
        t.ok(['autorizada', 'cancelada'].includes(est) && (rA.estado === 200 || rC.estado === 200) && !(rA.estado >= 500) && !(rC.estado >= 500), `aprobar y cancelar a la vez: sin errores 500, estado consistente (${est}; aprobar ${rA.estado}, cancelar ${rC.estado})`)
        t.ok(!(est === 'en_autorizacion') && hist.filter((h) => h === 'cancelada').length <= 1 && hist.filter((h) => h === 'autorizada').length <= 1, `historial coherente: ${hist.join(' → ')}`)
      }
    }
  } finally {
    await env.detener()
  }
  return t.resumen()
}
