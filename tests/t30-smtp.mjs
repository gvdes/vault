// Integración del correo de Laravel (Symfony Mailer vía Dga\Domain\Compras\Correo\Transporte) con un servidor SMTP FALSO (Node).
// El protocolo SMTP en sí (EHLO, AUTH, dot-stuffing, quoted-printable...) es de Symfony y ya no se prueba como tal; aquí se verifica
// la INTEGRACIÓN: cabeceras RFC 5322 y MIME HTML/texto, UTF-8 (RFC 2047), inyección de cabeceras, AUTH, clasificación de errores
// (4xx temporal / 5xx permanente / conexión-configuración), tiempos de espera, SSL implícito, STARTTLS obligatorio, verificación del
// certificado (rechaza uno inválido por defecto), configuración MAIL_* y la prueba de solo lectura de dga:diagnostico --smtp.
import net from 'node:net'
import { Pruebas } from './lib/t.mjs'
import { iniciarSmtp, mailEnv, parsearMensaje, phpAsync } from './fixtures/smtp-falso.mjs'

const AHORA = '2026-10-26T18:00:00Z'
const base = {
  de: 'compras@ejemplo.mx', deNombre: 'Compras Grupo Vizcarra', para: 'ana@ejemplo.mx', paraNombre: 'Ana Núñez',
  asunto: 'Requisición REQ-1 · aprobación', html: '<p>Hola <b>Ana</b></p>', id: '1761-123',
}

/** Ejecuta tests/fixtures/smtp-cli.php con las variables MAIL_* dadas (el mismo camino de configuración que en producción). */
async function puente(entrada, env = {}) {
  const r = await phpAsync(['tests/fixtures/smtp-cli.php'], { env: { DGA_ENTORNO: 'produccion', ...env }, input: JSON.stringify(entrada) })
  try { return JSON.parse(r.stdout) } catch { throw new Error('smtp-cli.php: ' + r.out) }
}
/** Envía mensajes (reutilizando UNA conexión) a `srv` con las opciones de conexión `o` (nombres del cliente anterior: seguridad, usuario, clave...). */
const enviar = (srv, mensajes, o = {}) => puente({ modo: 'enviar', mensajes: mensajes.map((m) => ({ ...base, ...m })), ahora: AHORA }, mailEnv(srv, o))
const nl = (s) => s.replace(/\r\n/g, '\n')

export async function correr() {
  const t = new Pruebas('smtp')
  const servidores = []
  const nuevo = async (o) => { const s = await iniciarSmtp(o); servidores.push(s); return s }
  try {
    // ------------------------------------------------------------------------------------------------ envío básico
    t.grupo('envío completo: cabeceras RFC 5322, multipart/alternative, UTF-8')
    let srv = await nuevo({})
    let r = await enviar(srv, [{ responderA: 'responder@ejemplo.mx' }])
    t.ok(r[0].ok === true, `el envío termina bien ${JSON.stringify(r[0])}`)
    t.igual(srv.mensajes.length, 1, 'el servidor recibió un mensaje')
    const m1 = srv.mensajes[0]
    t.ok(m1.from === 'compras@ejemplo.mx' && m1.to.length === 1 && m1.to[0] === 'ana@ejemplo.mx', 'sobre SMTP: MAIL FROM y RCPT TO correctos')
    const p1 = parsearMensaje(m1.datos)
    t.igual(p1.asunto, 'Requisición REQ-1 · aprobación', 'asunto con acentos y «·» se decodifica igual (RFC 2047)')
    t.ok(/=\?utf-8\?[BQ]\?/i.test(p1.cabeceras.subject), 'el asunto va como palabra codificada =?UTF-8?...?=')
    t.ok(!/[\x80-\xff]/.test(p1.crudas), 'las cabeceras son 100 % ASCII')
    t.igual(p1.de, 'Compras Grupo Vizcarra <compras@ejemplo.mx>', 'From con el nombre del remitente')
    t.igual(p1.para, 'Ana Núñez <ana@ejemplo.mx>', 'To con nombre con ñ (codificado y decodificado)')
    t.igual(p1.cabeceras['reply-to'], 'responder@ejemplo.mx', 'Reply-To')
    t.igual(p1.cabeceras['message-id'], '<cmp-1761-123@ejemplo.mx>', 'Message-ID estable (derivado del id de la notificación) y con el dominio del remitente')
    t.igual(p1.cabeceras.date, new Date(AHORA).toUTCString().replace('GMT', '+0000'), 'Date RFC 5322 con el reloj inyectable')
    t.igual(p1.cabeceras['mime-version'], '1.0', 'MIME-Version: 1.0')
    t.ok(/^multipart\/alternative;\s+boundary="?[^";\s]+"?$/.test(p1.cabeceras['content-type']), 'Content-Type: multipart/alternative con boundary')
    t.igual(p1.partes.map((p) => p.tipo), ['text/plain', 'text/html'], 'dos partes: texto plano primero y HTML después')
    t.ok(p1.partes.every((p) => p.enc === 'quoted-printable') && p1.partes.every((p) => /charset=utf-8/i.test(p.crudo + m1.datos)), 'ambas en UTF-8 y quoted-printable')
    t.igual(p1.html, '<p>Hola <b>Ana</b></p>', 'la parte HTML se decodifica idéntica')
    t.igual(p1.texto, 'Hola Ana', 'el texto plano se deriva del HTML')
    t.igual(p1.cabeceras['x-cmp-id'], '1761-123', 'X-Cmp-Id para rastrear el correo en el buzón')
    t.ok(p1.cabeceras['auto-submitted'] === 'auto-generated', 'Auto-Submitted: auto-generated (evita respuestas automáticas)')
    t.ok(!p1.cabeceras.bcc && !p1.cabeceras.cc, 'sin CC ni CCO')
    t.ok(!/\n(?!\r)|(?<!\r)\n/.test(m1.crudo.replace(/\r\n/g, '')), 'todo el mensaje en el cable usa CRLF')

    t.grupo('reutiliza la conexión: varios correos, un solo EHLO/QUIT')
    srv.reiniciar()
    r = await enviar(srv, [{ id: 'a1' }, { id: 'a2', para: 'luis@ejemplo.mx' }, { id: 'a3', para: 'eva@ejemplo.mx' }])
    t.ok(r.every((x) => x.ok), 'tres envíos correctos')
    t.igual(srv.conexiones, 1, 'una sola conexión TCP')
    t.igual(srv.mensajes.map((m) => m.to[0]), ['ana@ejemplo.mx', 'luis@ejemplo.mx', 'eva@ejemplo.mx'], 'llegan en orden a cada destinatario')
    t.igual(srv.comandos.filter((c) => c.startsWith('EHLO')).length, 1, 'un solo EHLO')
    t.igual(srv.quit, 1, 'se cierra con QUIT')

    // ------------------------------------------------------------------------------------------------ RFC 2047
    t.grupo('RFC 2047: asuntos largos, ñ, acentos y emoji')
    srv.reiniciar()
    const largo = 'Cotización de ñandúes ✓ 日本語 — urgente: revisión de la compra de mobiliario y equipo para la sucursal Norte'
    const ascii = 'Autorizacion pendiente de requisicion numero REQ-20260101-000001 para el proveedor Distribuidora Industrial del Centro'
    r = await enviar(srv, [{ asunto: largo }, { asunto: ascii }, { asunto: 'Corto' }, { deNombre: 'Compras «Ñoño» Vizcarra', paraNombre: 'O\'Brien, "Pat"' }])
    t.ok(r.every((x) => x.ok), `cuatro envíos correctos ${JSON.stringify(r.filter((x) => !x.ok))}`)
    const [a, b, c, d] = srv.mensajes.map((m) => parsearMensaje(m.datos))
    t.igual(a.asunto, largo, 'asunto largo con acentos/emoji/CJK se decodifica idéntico')
    t.ok(a.crudas.split('\r\n').every((l) => l.length <= 78), 'ninguna línea de cabecera pasa de 78 caracteres (se pliega)')
    t.ok(!a.crudas.includes('ñ') && (a.cabeceras.subject.match(/=\?utf-8\?/gi) || []).length > 1, 'varias palabras codificadas, ninguna parte un carácter UTF-8')
    t.igual(b.asunto, ascii, 'asunto ASCII largo se recompone igual')
    t.ok(b.crudas.split('\r\n').every((l) => l.length <= 78), 'y sus líneas de cabecera no pasan de 78 caracteres')
    t.igual(c.cabeceras.subject, 'Corto', 'asunto ASCII corto va tal cual')
    t.igual(d.de, 'Compras «Ñoño» Vizcarra <compras@ejemplo.mx>', 'nombre de remitente con «» y Ñ')
    t.igual(d.para, '"O\'Brien, \\"Pat\\"" <ana@ejemplo.mx>', 'nombre con coma y comillas se cita y escapa (quoted-string)')

    // ------------------------------------------------------------------------------------------------ puntos y líneas
    t.grupo('dot-stuffing y mensajes con líneas problemáticas')
    srv.reiniciar()
    const conPuntos = '<p>a</p>\n.linea con punto\n.\n..dos\n<p>fin.</p>\n.'
    r = await enviar(srv, [{ html: conPuntos, id: 'dot1' }, { id: 'dot2', html: '<p>segundo</p>' }])
    t.ok(r[0].ok && r[1].ok, 'ambos envíos terminan bien (el «.» solo en una línea no cierra DATA antes de tiempo)')
    t.igual(srv.mensajes.length, 2, 'el servidor recibió los dos mensajes completos')
    t.ok(srv.mensajes[0].crudo.includes('\r\n..linea con punto') && srv.mensajes[0].crudo.includes('\r\n...dos'), 'en el cable las líneas que empiezan con «.» llevan otro «.» delante')
    t.ok(srv.mensajes[0].datos.includes('\r\n.linea con punto'), 'el servidor las deshace (dot-unstuffing)')
    const pd = parsearMensaje(srv.mensajes[0].datos)
    t.igual(nl(pd.html), conPuntos, 'el HTML llega idéntico, con las líneas «.», «.linea…» y «..dos» intactas')
    t.igual(parsearMensaje(srv.mensajes[1].datos).html, '<p>segundo</p>', 'el segundo mensaje de la misma conexión llega bien (protocolo sincronizado)')

    t.grupo('líneas largas y caracteres especiales (quoted-printable)')
    srv.reiniciar()
    const larguisima = 'x'.repeat(3000) + ' ñ ' + 'y='.repeat(400) + 'fin   '
    const htmlLargo = `<p>${larguisima}</p>\n<p>tab\t\nfinal con espacios   </p>`
    r = await enviar(srv, [{ html: htmlLargo }])
    t.ok(r[0].ok, 'envío correcto')
    const pl = parsearMensaje(srv.mensajes[0].datos)
    t.ok(pl.lineaMasLarga <= 78, `ninguna línea del mensaje pasa de 78 caracteres (máxima: ${pl.lineaMasLarga})`)
    t.igual(nl(pl.html).replace(/[ \t]+$/gm, ''), htmlLargo.replace(/[ \t]+$/gm, ''), 'el HTML de >3000 caracteres sin espacios, con «=», ñ y tabs, se recompone (módulo espacios finales)')

    // ------------------------------------------------------------------------------------------------ inyección
    t.grupo('inyección de cabeceras: todo CR/LF/NUL se rechaza ANTES de abrir la conexión')
    srv.reiniciar()
    const malos = {
      'asunto con CRLF + Bcc': { asunto: 'Hola\r\nBcc: espia@ejemplo.mx' },
      'asunto con LF': { asunto: 'Hola\nBcc: x@ejemplo.mx' },
      'asunto con NUL': { asunto: 'Hola\u0000mundo' },
      'nombre del remitente': { deNombre: 'Compras\r\nBcc: z@ejemplo.mx' },
      'nombre del destinatario': { paraNombre: 'Ana\rX-Evil: 1' },
      'destinatario con RCPT inyectado': { para: 'ana@ejemplo.mx\r\nRCPT TO:<evil@ejemplo.mx>' },
      'destinatario con salto final': { para: 'ana@ejemplo.mx\n' },
      'remitente con CRLF': { de: 'compras@ejemplo.mx\r\n' },
      'responder-a con CRLF': { responderA: 'r@ejemplo.mx\r\nBcc: z@ejemplo.mx' },
      'identificador con CRLF': { id: '1\r\nX-Evil: 1' },
      'cabecera extra con CRLF': { cabeceras: { 'X-A': 'v\r\nBcc: z@ejemplo.mx' } },
      'nombre de cabecera extra con ":"': { cabeceras: { 'X-A: b\r\nBcc': 'v' } },
    }
    const resMalos = await enviar(srv, Object.values(malos))
    Object.keys(malos).forEach((k, i) => t.ok(resMalos[i].ok === false && resMalos[i].fase === 'validacion' && resMalos[i].permanente === true, `rechazado: ${k}`))
    t.igual(srv.conexiones, 0, 'el servidor NUNCA vio una conexión ni un comando (la validación va antes de la red)')
    const dirs = ['sin-arroba', 'a b@ejemplo.mx', '<a@ejemplo.mx>', 'a@@ejemplo.mx', 'a@ejemplo', 'a@ejemplo..mx', '.a@ejemplo.mx', 'ñu@ejemplo.mx', '', 'a@ejemplo.123']
    const resDirs = await enviar(srv, dirs.map((para) => ({ para })))
    t.ok(resDirs.every((x) => x.ok === false && x.fase === 'validacion'), `direcciones mal formadas rechazadas (${dirs.length})`)
    t.igual(srv.conexiones, 0, 'tampoco abrieron conexión')
    const bien = await enviar(srv, [{ para: 'o.brien+compras@sub.ejemplo.mx' }])
    t.ok(bien[0].ok === true && srv.mensajes.length === 1, 'una dirección válida con «+» y subdominio sí pasa')
    t.ok(srv.mensajes[0].to.length === 1 && !/espia|evil/.test(srv.mensajes[0].crudo + srv.comandos.join()), 'ningún comando ni cabecera inyectada llegó al servidor')

    // ------------------------------------------------------------------------------------------------ AUTH
    t.grupo('AUTH PLAIN y LOGIN (Symfony elige el mecanismo que el servidor ofrece)')
    const auth = { usuario: 'compras@ejemplo.mx', clave: 'Clave-De-Prueba-1' }
    let sa = await nuevo({ auth: { ...auth, mecanismos: ['PLAIN'] } })
    r = await enviar(sa, [{}], auth)
    t.ok(r[0].ok && sa.autenticaciones === 1 && sa.mensajes[0].usuario === auth.usuario, `AUTH PLAIN correcto ${JSON.stringify(r[0])}`)
    sa = await nuevo({ auth: { ...auth, mecanismos: ['LOGIN'] } })
    r = await enviar(sa, [{}], auth)
    t.ok(r[0].ok && sa.autenticaciones === 1, 'AUTH LOGIN correcto (servidor que solo ofrece LOGIN)')
    sa = await nuevo({ auth: { ...auth, mecanismos: ['PLAIN', 'LOGIN'] } })
    r = await enviar(sa, [{}, {}], { usuario: auth.usuario, clave: 'CLAVE-INCORRECTA-99' })
    t.ok(r[0].ok === false && r[0].fase === 'auth' && r[0].codigo === 535 && r[0].permanente === true, `contraseña incorrecta -> error PERMANENTE 535 en fase auth ${JSON.stringify(r[0])}`)
    t.ok(r[0].conexion === true && /usuario o la contraseña/.test(r[0].mensaje), 'y se marca como falla de configuración (no culpa del correo)')
    t.ok(!JSON.stringify(r).includes('CLAVE-INCORRECTA-99') && !JSON.stringify(r).includes(auth.clave), 'el mensaje de error NO contiene la contraseña')
    t.igual(sa.mensajes.length, 0, 'no se entregó ningún correo')
    sa = await nuevo({ auth: { ...auth, mecanismos: ['PLAIN'] } })
    r = await enviar(sa, [{}])
    t.ok(r[0].ok === false && r[0].fase === 'mail' && r[0].codigo === 530 && r[0].permanente && r[0].conexion, 'sin credenciales configuradas: 530 en MAIL FROM = falla de configuración permanente')
    sa = await nuevo({ auth: { ...auth, mecanismos: ['X-NO-EXISTE'] } })
    r = await enviar(sa, [{}], auth)
    t.ok(r[0].ok === false && r[0].fase === 'auth' && /compatible/.test(r[0].mensaje) && r[0].permanente && r[0].conexion, 'servidor sin ningún mecanismo AUTH compatible -> error claro de configuración')
    sa = await nuevo({ auth: { ...auth, mecanismos: ['CRAM-MD5'] } })
    r = await enviar(sa, [{}], auth)
    t.ok(r[0].ok === false && r[0].fase === 'auth' && r[0].conexion === true && sa.mensajes.length === 0, 'CRAM-MD5 que el servidor no completa -> falla de autenticación sin entregar nada')

    // ------------------------------------------------------------------------------------------------ clasificación
    t.grupo('clasificación de errores SMTP')
    let respuestaRcpt = null
    srv = await nuevo({ reglas: { rcpt: () => respuestaRcpt } })
    respuestaRcpt = '451 4.7.1 Greylisted, intente más tarde'
    r = await enviar(srv, [{ id: 'e1' }, { id: 'e2', para: 'luis@ejemplo.mx' }])
    t.ok(r[0].ok === false && r[0].fase === 'rcpt' && r[0].codigo === 451 && r[0].permanente === false && r[0].conexion === false, `4xx en RCPT -> TEMPORAL (reintentar), no de configuración ${JSON.stringify(r[0])}`)
    t.ok(/451 4\.7\.1 Greylisted, intente más tarde/.test(r[0].mensaje), 'el mensaje conserva el texto del servidor')
    t.ok(r[1].ok === false && srv.conexiones === 1 && srv.rset >= 1, 'tras el fallo se manda RSET y se reutiliza la misma conexión')
    srv.reiniciar()
    respuestaRcpt = '550 5.1.1 User unknown'
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'rcpt' && r[0].codigo === 550 && r[0].permanente === true && r[0].conexion === false, '5xx en RCPT -> PERMANENTE (error del correo)')
    respuestaRcpt = null
    srv = await nuevo({ reglas: { data: () => '554 5.6.0 Contenido rechazado' } })
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'data' && r[0].codigo === 554 && r[0].permanente === true, '5xx en DATA -> permanente')
    let fin = '452 4.2.2 Buzón lleno, intente más tarde'
    srv = await nuevo({ reglas: { fin: () => fin } })
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'fin' && r[0].codigo === 452 && r[0].permanente === false, '4xx tras el cuerpo del mensaje -> temporal')
    fin = '554 5.7.1 Mensaje rechazado como spam'
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'fin' && r[0].permanente === true && srv.mensajes.length === 0, '5xx tras el cuerpo -> permanente')
    srv = await nuevo({ reglas: { mail: () => '553 5.7.1 Sender address rejected: not owned by user' } })
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'mail' && r[0].codigo === 553 && r[0].permanente && r[0].conexion, '5xx en MAIL FROM (remitente rechazado) = falla de configuración, no del correo')
    srv = await nuevo({ reglas: { mail: () => '451 4.3.0 Error temporal' } })
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'mail' && r[0].permanente === false && r[0].conexion === false, '4xx en MAIL FROM -> temporal por correo')
    srv = await nuevo({ saludo: '421 4.3.2 Servicio no disponible' })
    r = await enviar(srv, [{}])
    t.ok(r[0].fase === 'conexion' && r[0].codigo === 421 && r[0].permanente === false && r[0].conexion === true, `saludo 421 -> falla de conexión temporal ${JSON.stringify(r[0])}`)
    srv = await nuevo({ saludo: '554 5.3.2 Sin servicio' })
    r = await enviar(srv, [{}])
    t.ok(r[0].conexion === true && r[0].permanente === true, 'saludo 554 -> falla de conexión permanente')
    srv = await nuevo({ reglas: { destruirEnData: true } })
    r = await enviar(srv, [{}])
    t.ok(r[0].ok === false && r[0].fase === 'conexion_perdida' && r[0].permanente === false && r[0].conexion === false, `conexión cortada a mitad del mensaje -> temporal (conexion_perdida) ${JSON.stringify(r[0])}`)
    srv = await nuevo({ reglas: { silencioEnData: true } })
    const t0 = Date.now()
    r = await enviar(srv, [{}], { timeout: 1 })
    t.ok(r[0].ok === false && r[0].permanente === false && /tiempo de espera/.test(r[0].mensaje) && Date.now() - t0 < 15000, `servidor que no responde -> tiempo de espera agotado (temporal) sin colgarse ${JSON.stringify(r[0])}`)
    const libre = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
    r = await enviar(null, [{}], { port: libre, timeout: 2 })
    t.ok(r[0].ok === false && r[0].fase === 'conexion' && r[0].conexion === true && r[0].permanente === false, `puerto cerrado -> falla de conexión (temporal) ${JSON.stringify(r[0])}`)
    // Servidor que cierra el socket justo después del saludo: falla de conexión (no culpa del correo).
    srv = await nuevo({ reglas: { cerrarTrasSaludo: true } })
    r = await enviar(srv, [{}])
    t.ok(r[0].ok === false && r[0].conexion === true && r[0].permanente === false && srv.mensajes.length === 0, `servidor que corta justo tras el saludo -> falla de conexión temporal ${JSON.stringify(r[0])}`)

    // ------------------------------------------------------------------------------------------------ TLS
    t.grupo('SSL implícito (465) y STARTTLS (587) con certificado autofirmado de prueba')
    let tlsOk = true
    try { await (await nuevo({ modo: 'ssl' })).cerrar() } catch (e) { if (e.message === 'SIN_OPENSSL') tlsOk = false; else throw e }
    if (!tlsOk) {
      t.omitida('no hay `openssl` en esta máquina: no se probó TLS (ver el reporte)')
    } else {
      const s465 = await nuevo({ modo: 'ssl', auth: { ...auth } })
      const cert = s465.certPath
      r = await enviar(s465, [{}], { seguridad: 'ssl', cafile: cert, ...auth })
      t.ok(r[0].ok === true && s465.mensajes[0]?.cifrado === true && s465.autenticaciones === 1, `SSL implícito verificando el certificado (MAIL_CAFILE) + AUTH: correcto y cifrado ${JSON.stringify(r[0])}`)
      s465.reiniciar()
      r = await enviar(s465, [{}], { seguridad: 'ssl', ...auth })
      t.ok(r[0].ok === false && r[0].conexion === true && /TLS|certif|ssl|conectar/i.test(r[0].mensaje) && s465.mensajes.length === 0 && s465.autenticaciones === 0, `certificado NO confiable (verificación activa por omisión) -> falla de conexión y NO se envían credenciales ${JSON.stringify(r[0])}`)
      r = await enviar(s465, [{}], { seguridad: 'ssl', verificar_certificado: false, ...auth })
      t.ok(r[0].ok === true, 'MAIL_VERIFY_PEER=false (solo pruebas) lo acepta')
      r = await enviar(s465, [{}], { seguridad: 'ssl', cafile: cert, peer_name: 'otro-nombre.ejemplo.mx', ...auth })
      t.ok(r[0].ok === false && r[0].conexion === true, 'certificado para otro nombre de servidor (MAIL_PEER_NAME) -> rechazado')
      r = await enviar(s465, [{}], { seguridad: 'ssl', cafile: cert, peer_name: 'localhost', ...auth })
      t.ok(r[0].ok === true, 'MAIL_PEER_NAME con el nombre correcto del certificado -> se acepta')
      r = await enviar(s465, [{}], { seguridad: 'ssl', cafile: 'C:/no/existe/ca.pem', ...auth })
      t.ok(r[0].ok === false && r[0].conexion === true && r[0].permanente === true && /MAIL_CAFILE/.test(r[0].mensaje), 'MAIL_CAFILE que no existe -> error de configuración (nunca se envía sin verificar)')

      const s587 = await nuevo({ starttls: true, authSoloTrasTls: true, auth: { ...auth } })
      r = await enviar(s587, [{}, {}], { seguridad: 'tls', cafile: s587.certPath, ...auth })
      t.ok(r.every((x) => x.ok) && s587.mensajes.length === 2 && s587.mensajes.every((m) => m.cifrado), `STARTTLS verificando el certificado: dos correos cifrados ${JSON.stringify(r)}`)
      t.igual(s587.authEnClaro, 0, 'la autenticación ocurrió DESPUÉS de cifrar (nada de credenciales en claro)')
      t.ok(s587.comandos.indexOf('STARTTLS') > -1 && s587.comandos.filter((c) => c.startsWith('EHLO')).length === 2, 'EHLO, STARTTLS y un segundo EHLO tras cifrar')
      s587.reiniciar()
      r = await enviar(s587, [{}], { seguridad: 'tls', ...auth })
      t.ok(r[0].ok === false && r[0].conexion === true && s587.autenticaciones === 0 && !s587.comandos.some((c) => c.startsWith('AUTH')), `STARTTLS con certificado no confiable -> falla y NO se manda AUTH ${JSON.stringify(r[0])}`)
      const plano = await nuevo({ auth: { ...auth } })
      r = await enviar(plano, [{}], { seguridad: 'tls', ...auth })
      t.ok(r[0].ok === false && r[0].fase === 'tls' && /STARTTLS/.test(r[0].mensaje) && !plano.comandos.some((c) => c.startsWith('AUTH') || c.startsWith('MAIL')), `servidor sin STARTTLS con MAIL_REQUIRE_TLS=true -> se niega a continuar en claro (ni AUTH ni MAIL) ${JSON.stringify(r[0])}`)
      // Defensa que Symfony no tiene: STARTTLS «oportunista» (servidor que lo ofrece pero se configura sin exigirlo) hacia un host remoto se rechaza.
      r = await enviar(null, [{}], { host: 'smtp.ejemplo.mx', port: 587, seguridad: 'ninguna', ...auth })
      t.ok(r[0].ok === false && r[0].conexion === true && r[0].permanente === true && /localhost/.test(r[0].mensaje), 'sin cifrado obligatorio hacia un host remoto -> rechazado sin conectar (evita el STARTTLS oportunista)')
    }

    // ------------------------------------------------------------------------------------------------ configuración MAIL_*
    t.grupo('configuración MAIL_* (config/mail.php): se revisa antes de conectar')
    const conf = (o, extra = {}) => puente({ modo: 'config' }, { DGA_ENTORNO: 'produccion', ...mailEnv(null, { port: 587, seguridad: 'tls', ...o }), ...extra })
    r = await conf({ host: '192.0.2.1', seguridad: 'ninguna' })
    t.ok(r.ok === false && r.conexion === true && r.permanente === true && /localhost/.test(r.mensaje), 'seguridad=ninguna hacia un host que no es localhost se rechaza (sin conectar)')
    r = await conf({ host: '' })
    t.ok(r.ok === false && r.conexion === true && r.permanente === true && /MAIL_HOST/.test(r.mensaje), 'configuración sin MAIL_HOST -> falla de configuración')
    r = await conf({ host: 'smtp.ejemplo.mx; rm -rf', port: 587 })
    t.ok(r.ok === false && r.conexion === true, 'MAIL_HOST con caracteres raros se rechaza')
    r = await conf({ host: 'smtp.ejemplo.mx', port: 99999 })
    t.ok(r.ok === false && /MAIL_PORT/.test(r.mensaje), 'MAIL_PORT fuera de rango se rechaza')
    r = await conf({ host: 'smtp.ejemplo.mx' }, { MAIL_URL: 'smtp://u:p@smtp.ejemplo.mx:587' })
    t.ok(r.ok === false && /MAIL_URL/.test(r.mensaje), 'MAIL_URL se rechaza (la conexión se configura con MAIL_HOST/PORT/...)')
    r = await conf({ host: 'smtp.ejemplo.mx' }, { MAIL_SCHEME: 'imaps' })
    t.ok(r.ok === false && /MAIL_SCHEME/.test(r.mensaje), 'MAIL_SCHEME desconocido se rechaza')
    r = await conf({ host: 'smtp.ejemplo.mx', port: 465, seguridad: 'ssl' })
    t.ok(r.ok === true && r.cifrado === 'ssl' && r.verify_peer === true, 'puerto 465 + smtps = SSL implícito, certificado verificado')
    r = await conf({ host: 'smtp.ejemplo.mx', port: 587, seguridad: 'tls' })
    t.ok(r.ok === true && r.cifrado === 'starttls', 'puerto 587 + smtp + MAIL_REQUIRE_TLS = STARTTLS obligatorio')
    r = await conf({ host: 'smtp.ejemplo.mx', port: 587, seguridad: 'tls', verificar_certificado: false })
    t.ok(r.ok === true && r.verify_peer === false, 'MAIL_VERIFY_PEER=false queda a la vista (dga:diagnostico lo marca como FALLO en producción)')
    r = await conf({ host: '127.0.0.1', seguridad: 'ninguna', mailer: 'log' })
    t.ok(r.ok === false && /NO envía correos reales/.test(r.mensaje), 'en producción el mailer log/array se rechaza (no mandaría ningún correo y el emisor los marcaría enviados)')
    r = await conf({ host: '127.0.0.1', seguridad: 'ninguna', mailer: 'log' }, { DGA_ENTORNO: 'desarrollo' })
    t.ok(r.ok === true && r.smtp === false, 'en desarrollo el mailer log se permite')
    r = await conf({ host: '127.0.0.1', seguridad: 'ninguna', mailer: 'no-existe' })
    t.ok(r.ok === false && /no existe en config\/mail\.php/.test(r.mensaje), 'un mailer que no existe se rechaza')

    // ------------------------------------------------------------------------------------------------ diagnóstico (solo lectura)
    t.grupo('dga:diagnostico --smtp: probar() conecta/cifra/autentica y NO envía nada')
    const sd = await nuevo({ auth: { ...auth } })
    r = await puente({ modo: 'probar' }, mailEnv(sd, auth))
    t.ok(r.ok === true && sd.autenticaciones === 1, `conecta y se autentica ${JSON.stringify(r)}`)
    t.ok(!sd.comandos.some((c) => c.startsWith('MAIL') || c.startsWith('RCPT') || c === 'DATA') && sd.mensajes.length === 0 && sd.quit === 1, 'no hay MAIL FROM, RCPT TO ni DATA: no se envió nada, y se despide con QUIT')
    sd.reiniciar()
    r = await puente({ modo: 'probar' }, mailEnv(sd, { usuario: auth.usuario, clave: 'otra-clave-mala' }))
    t.ok(r.ok === false && r.fase === 'auth' && r.permanente === true && !JSON.stringify(r).includes('otra-clave-mala'), 'con la contraseña mala reporta el fallo de autenticación (sin la contraseña)')
    r = await puente({ modo: 'probar' }, mailEnv(null, { port: libre, timeout: 2 }))
    t.ok(r.ok === false && r.conexion === true && /No se pudo conectar/.test(r.mensaje), 'servidor caído -> «No se pudo conectar» con host y puerto')

    // ------------------------------------------------------------------------------------------------ texto plano
    t.grupo('texto plano derivado del HTML')
    const tx = async (html) => (await puente({ modo: 'texto', html })).texto
    t.igual(await tx('<p>Hola <b>Ana</b></p><p>Segundo&nbsp;párrafo &amp; m&aacute;s</p>'), 'Hola Ana\nSegundo párrafo & más', 'párrafos, negritas, &nbsp;, &amp; y &aacute;')
    t.igual(await tx('<a href="https://x.mx/compras/aprobar/abc?a=1&amp;b=2" style="x">Aprobar</a>'), 'Aprobar (https://x.mx/compras/aprobar/abc?a=1&b=2)', 'las ligas quedan como «etiqueta (url)» con la URL decodificada')
    const lista = await tx('<style>p{color:red}</style><ul><li>Uno</li><li>Dos</li></ul><table><tr><td>A</td><td>B</td></tr></table>')
    t.ok(!lista.includes('color') && lista.includes('• Uno') && lista.includes('• Dos') && /A {2}B/.test(lista), 'quita <style>, viñetas en <li>, celdas separadas')
    t.igual(await tx('línea<br>dos<br/>tres'), 'línea\ndos\ntres', '<br> como salto de línea')

    // ------------------------------------------------------------------------------------------------ texto propio
    t.grupo('texto alterno propio y mensaje completo en CRLF')
    srv = await nuevo({})
    r = await enviar(srv, [{ texto: 'Texto propio', html: '<p>H</p>' }])
    const pa = parsearMensaje(srv.mensajes[0].datos)
    t.ok(r[0].ok && pa.texto === 'Texto propio' && pa.html === '<p>H</p>', 'si se da texto propio, se usa en lugar del derivado')
    t.ok(srv.mensajes[0].datos.trimEnd().endsWith('--') && !/[^\r]\n/.test(srv.mensajes[0].datos), 'todo el mensaje usa CRLF y cierra el boundary')
    r = await enviar(srv, [{ html: '<img src="x.png">', id: 'vacio' }])
    t.ok(r[0].ok && parsearMensaje(srv.mensajes[1].datos).texto === '(Este correo está en formato HTML.)', 'HTML sin texto visible: el texto alterno lleva una leyenda en lugar de quedar vacío')
  } finally {
    for (const s of servidores) { try { await s.cerrar() } catch { /* ya cerrado */ } }
  }
  return t.resumen()
}
