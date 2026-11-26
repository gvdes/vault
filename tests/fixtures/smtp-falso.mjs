// Servidor SMTP FALSO para las pruebas del emisor de correos (solo módulos de Node, sin dependencias).
// Acepta EHLO/HELO, STARTTLS (opcional), AUTH PLAIN/LOGIN, MAIL FROM, RCPT TO, DATA, RSET, NOOP, QUIT y guarda los mensajes.
// Soporta TLS implícito (modo 'ssl') con un certificado autofirmado generado en el momento con el `openssl` de la máquina.
// Las fallas se inyectan con `reglas` (funciones que devuelven la línea de respuesta a usar, o null para el comportamiento normal).
import net from 'node:net'
import tls from 'node:tls'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const PHP = process.env.PHP_BIN || 'C:/dgatest/php/php.exe'
export const PHP_INI = process.env.PHP_INI || 'C:/dgatest/php/php.ini'

// OPcache para el CLI (Laravel compila miles de archivos en cada arranque): PHP_OPCACHE=0 lo apaga.
const OPCACHE = process.env.PHP_OPCACHE !== '0' && fs.existsSync(path.join(path.dirname(PHP), 'ext', 'php_opcache.dll')) ? ['-d', 'zend_extension=php_opcache.dll', '-d', 'opcache.enable_cli=1', '-d', 'opcache.revalidate_freq=0'] : []

/** Ejecuta PHP de forma ASÍNCRONA (el servidor falso vive en este mismo proceso: spawnSync lo bloquearía). */
export function phpAsync(args, { env = {}, input } = {}) {
  return new Promise((resolve) => {
    const p = spawn(PHP, ['-c', PHP_INI, ...OPCACHE, ...args], { cwd: RAIZ, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    p.stdout.on('data', (d) => { stdout += d.toString() })
    p.stderr.on('data', (d) => { stderr += d.toString() })
    p.on('close', (status) => resolve({ status, stdout, stderr, out: stdout + stderr }))
    p.stdin.end(input ?? '')
  })
}

/**
 * Variables de entorno MAIL_* (config/mail.php) para conectar al servidor falso. Las opciones conservan los nombres del cliente SMTP
 * anterior (seguridad: ssl|tls|ninguna, usuario, clave, verificar_certificado, cafile, peer_name, timeout) y se traducen a Laravel:
 *   ssl -> MAIL_SCHEME=smtps · tls -> MAIL_SCHEME=smtp + MAIL_REQUIRE_TLS=true · ninguna -> MAIL_SCHEME=smtp + MAIL_REQUIRE_TLS=false.
 * Todas las variables se fijan SIEMPRE (aunque vacías) para que ningún valor del .env local se cuele en la prueba.
 */
export function mailEnv(srv, o = {}) {
  const seg = o.seguridad || 'ninguna'
  return {
    MAIL_MAILER: o.mailer ?? 'smtp',
    MAIL_HOST: o.host ?? '127.0.0.1',
    MAIL_PORT: String(o.port ?? srv?.port ?? 0),
    MAIL_SCHEME: seg === 'ssl' ? 'smtps' : 'smtp',
    MAIL_REQUIRE_TLS: seg === 'ninguna' ? 'false' : 'true',
    MAIL_USERNAME: o.usuario ?? '',
    MAIL_PASSWORD: o.clave ?? '',
    MAIL_VERIFY_PEER: o.verificar_certificado === false ? 'false' : 'true',
    MAIL_CAFILE: o.cafile ?? '',
    MAIL_PEER_NAME: o.peer_name ?? '',
    MAIL_TIMEOUT: String(o.timeout ?? 5),
    MAIL_URL: '',
    MAIL_FROM_ADDRESS: '',
    MAIL_FROM_NAME: 'Compras Grupo Vizcarra',
  }
}

// ------------------------------------------------------------------------------------------------ certificado de prueba
let certCache = null
/** Certificado autofirmado (CN y SAN: localhost y 127.0.0.1). Devuelve null si no hay `openssl` disponible. */
export function certificadoPrueba() {
  if (certCache !== null) return certCache || null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dga-cert-'))
  const keyPath = path.join(dir, 'key.pem')
  const certPath = path.join(dir, 'cert.pem')
  const candidatos = [process.env.OPENSSL_BIN, 'openssl', 'C:/Program Files/Git/mingw64/bin/openssl.exe', 'C:/Program Files/Git/usr/bin/openssl.exe'].filter(Boolean)
  for (const bin of candidatos) {
    const r = spawnSync(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '2', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { encoding: 'utf8' })
    if (r.status === 0 && fs.existsSync(certPath)) {
      certCache = { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath), certPath, dir }
      return certCache
    }
  }
  certCache = false
  return null
}

// ------------------------------------------------------------------------------------------------ analizador de mensajes
function decodificarQp(s) {
  const sinSuaves = s.replace(/=\r?\n/g, '')
  const bytes = []
  for (let i = 0; i < sinSuaves.length; i++) {
    if (sinSuaves[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(sinSuaves.substr(i + 1, 2))) { bytes.push(parseInt(sinSuaves.substr(i + 1, 2), 16)); i += 2 } else bytes.push(sinSuaves.charCodeAt(i) & 0xff)
  }
  return Buffer.from(bytes).toString('utf8')
}

/** Decodifica palabras codificadas RFC 2047 (=?utf-8?B?...?= y =?utf-8?Q?...?=, en cualquier combinación de mayúsculas). */
export function decodificarCabecera(v) {
  const sinPliegues = v.replace(/\r\n[ \t]+/g, ' ')
  const palabra = String.raw`=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=`
  return sinPliegues
    .replace(new RegExp(String.raw`(${palabra})\s+(?=${palabra})`, 'g'), '$1')   // entre palabras codificadas contiguas el espacio no cuenta
    .replace(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g, (_m, _cs, enc, txt) => {
      if (enc.toUpperCase() === 'B') return Buffer.from(txt, 'base64').toString('utf8')
      const bytes = []
      for (let i = 0; i < txt.length; i++) {
        if (txt[i] === '=') { bytes.push(parseInt(txt.substr(i + 1, 2), 16)); i += 2 } else bytes.push(txt[i] === '_' ? 0x20 : txt.charCodeAt(i))
      }
      return Buffer.from(bytes).toString('utf8')
    })
}

/** Separa cabeceras y cuerpo; reconstruye las partes MIME y decodifica quoted-printable. */
export function parsearMensaje(datos) {
  const i = datos.indexOf('\r\n\r\n')
  const crudas = datos.slice(0, i)
  const cuerpo = datos.slice(i + 4)
  const cabeceras = {}
  const lista = []
  for (const bloque of crudas.replace(/\r\n[ \t]+/g, (m) => '\u0001' + m.slice(2)).split('\r\n')) {
    const k = bloque.indexOf(':')
    const nombre = bloque.slice(0, k).toLowerCase()
    const valor = bloque.slice(k + 1).trim().replace(/\u0001/g, '\r\n')
    lista.push([nombre, valor])
    cabeceras[nombre] = valor
  }
  const ct = cabeceras['content-type'] || ''
  const limite = /boundary="?([^";\s]+)"?/.exec(ct)?.[1]
  const partes = []
  if (limite) {
    for (const trozo of cuerpo.split('--' + limite)) {
      const j = trozo.indexOf('\r\n\r\n')
      if (j < 0 || !/Content-Type/i.test(trozo.slice(0, j))) continue
      const ph = trozo.slice(0, j)
      const pc = trozo.slice(j + 4).replace(/\r\n$/, '')
      const tipo = /Content-Type:\s*([^;\r\n]+)/i.exec(ph)?.[1].trim()
      const enc = /Content-Transfer-Encoding:\s*(\S+)/i.exec(ph)?.[1].toLowerCase()
      partes.push({ tipo, enc, crudo: pc, texto: enc === 'quoted-printable' ? decodificarQp(pc) : enc === 'base64' ? Buffer.from(pc, 'base64').toString('utf8') : pc })
    }
  }
  return {
    cabeceras, lista, crudas, cuerpo, partes,
    asunto: decodificarCabecera(cabeceras.subject || ''),
    de: decodificarCabecera(cabeceras.from || ''),
    para: decodificarCabecera(cabeceras.to || ''),
    texto: partes.find((p) => p.tipo === 'text/plain')?.texto ?? null,
    html: partes.find((p) => p.tipo === 'text/html')?.texto ?? null,
    lineaMasLarga: Math.max(...datos.split('\r\n').map((l) => l.length)),
  }
}

// ------------------------------------------------------------------------------------------------ servidor
/**
 * @param {object} o
 * @param {'plain'|'ssl'} [o.modo]            'ssl' = TLS implícito (como el puerto 465)
 * @param {boolean} [o.starttls]              anuncia STARTTLS (puerto 587)
 * @param {boolean} [o.authSoloTrasTls]       con starttls, AUTH solo se anuncia después de cifrar
 * @param {{usuario:string,clave:string,mecanismos?:string[]}|null} [o.auth]
 * @param {number|null} [o.size]
 * @param {number} [o.delayMs]                pausa antes de responder al fin de DATA
 * @param {string} [o.saludo]
 * @param {object} [o.reglas]                 { mail(dir), rcpt(dir), data(), fin(msg), destruirEnData, silencioEnData, cerrarTrasSaludo }
 */
export async function iniciarSmtp(o = {}) {
  const srv = {
    host: '127.0.0.1', port: 0, mensajes: [], comandos: [], conexiones: 0, autenticaciones: 0, authFallidas: 0, authEnClaro: 0,
    rset: 0, quit: 0, config: o, reglas: o.reglas || {},
    reiniciar() { this.mensajes.length = 0; this.comandos.length = 0; this.conexiones = 0; this.autenticaciones = 0; this.authFallidas = 0; this.authEnClaro = 0; this.rset = 0; this.quit = 0 },
    async cerrar() { for (const s of sockets) s.destroy(); await new Promise((r) => server.close(r)) },
  }
  const sockets = new Set()
  const cert = (o.modo === 'ssl' || o.starttls) ? certificadoPrueba() : null
  if ((o.modo === 'ssl' || o.starttls) && !cert) throw new Error('SIN_OPENSSL')
  const ctxTls = cert ? tls.createSecureContext({ key: cert.key, cert: cert.cert }) : null

  function conexion(sock, yaCifrada) {
    srv.conexiones++
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
    sock.on('error', () => {})
    let flujo = sock
    let cifrada = yaCifrada
    let buf = ''
    let modo = 'cmd'
    let tx = { from: null, to: [] }
    let usuarioAuth = null
    let authPaso = null
    let authUsuario = ''
    const R = (txt) => { try { flujo.write(txt + '\r\n') } catch { /* cerrado */ } }

    const ehlo = () => {
      const ext = ['PIPELINING']
      if (o.size) ext.push(`SIZE ${o.size}`)
      if (o.starttls && !cifrada) ext.push('STARTTLS')
      if (o.auth && (!o.authSoloTrasTls || cifrada || !o.starttls)) ext.push(`AUTH ${(o.auth.mecanismos || ['PLAIN', 'LOGIN']).join(' ')}`)
      ext.push('8BITMIME')
      R(['250-smtp.ejemplo.mx', ...ext.slice(0, -1).map((e) => '250-' + e), '250 ' + ext[ext.length - 1]].join('\r\n'))
    }

    const verificar = (u, p) => {
      if (o.auth && u === o.auth.usuario && p === o.auth.clave) { usuarioAuth = u; srv.autenticaciones++; if (!cifrada) srv.authEnClaro++; R('235 2.7.0 Authentication successful') } else { srv.authFallidas++; R('535 5.7.8 Authentication credentials invalid') }
    }

    const linea = (l) => {
      if (authPaso) {
        const dato = Buffer.from(l, 'base64').toString('utf8')
        if (authPaso === 'login-user') { authUsuario = dato; authPaso = 'login-pass'; R('334 ' + Buffer.from('Password:').toString('base64')); return }
        authPaso = null
        verificar(authUsuario, dato)
        return
      }
      const cmd = l.split(' ')[0].toUpperCase()
      srv.comandos.push(cmd === 'AUTH' ? 'AUTH ' + (l.split(' ')[1] || '') : l)
      switch (cmd) {
        case 'EHLO': tx = { from: null, to: [] }; ehlo(); break
        case 'HELO': R('250 smtp.ejemplo.mx'); break
        case 'STARTTLS': {
          R('220 2.0.0 Ready to start TLS')
          sock.removeAllListeners('data')
          const t = new tls.TLSSocket(sock, { isServer: true, secureContext: ctxTls })
          t.on('error', () => {})
          sockets.add(t)
          flujo = t
          cifrada = true
          buf = ''
          t.on('data', (d) => datos(d))
          break
        }
        case 'AUTH': {
          if (!o.auth) { R('503 5.5.1 AUTH no disponible'); break }
          if (!cifrada) srv.authEnClaro += 0
          const partes = l.split(' ')
          const mec = (partes[1] || '').toUpperCase()
          if (mec === 'PLAIN') {
            if (partes[2]) { const [, u, p] = Buffer.from(partes[2], 'base64').toString('utf8').split('\0'); verificar(u, p) } else { authPaso = 'plain'; R('334 ') }
          } else if (mec === 'LOGIN') { authPaso = 'login-user'; R('334 ' + Buffer.from('Username:').toString('base64')) } else R('504 5.5.4 mecanismo no soportado')
          break
        }
        case 'MAIL': {
          const dir = /<([^>]*)>/.exec(l)?.[1] ?? ''
          if (o.auth && !usuarioAuth) { R('530 5.7.0 Authentication required'); break }
          const forzada = srv.reglas.mail?.(dir)
          if (forzada) { R(forzada); break }
          const sz = /SIZE=(\d+)/i.exec(l)?.[1]
          if (o.size && sz && Number(sz) > o.size) { R('552 5.3.4 Message size exceeds fixed limit'); break }
          tx = { from: dir, to: [] }
          R('250 2.1.0 Ok')
          break
        }
        case 'RCPT': {
          const dir = /<([^>]*)>/.exec(l)?.[1] ?? ''
          const forzada = srv.reglas.rcpt?.(dir)
          if (forzada) { R(forzada); break }
          tx.to.push(dir)
          R('250 2.1.5 Ok')
          break
        }
        case 'DATA': {
          const forzada = srv.reglas.data?.()
          if (forzada) { R(forzada); break }
          modo = 'datos'
          buf = buf.length ? buf : ''
          R('354 End data with <CR><LF>.<CR><LF>')
          break
        }
        case 'RSET': srv.rset++; tx = { from: null, to: [] }; R('250 2.0.0 Ok'); break
        case 'NOOP': R('250 2.0.0 Ok'); break
        case 'QUIT': srv.quit++; R('221 2.0.0 Bye'); flujo.end(); break
        default: R('500 5.5.2 comando no reconocido')
      }
    }

    const finDatos = (crudo) => {
      const datosMsg = crudo.replace(/^\.\./gm, '.')
      const msg = { from: tx.from, to: [...tx.to], crudo, datos: datosMsg, usuario: usuarioAuth, cifrado: cifrada }
      modo = 'cmd'
      tx = { from: null, to: [] }
      if (srv.reglas.destruirEnData) { sock.destroy(); return }
      if (srv.reglas.silencioEnData) return
      const responder = () => {
        const forzada = srv.reglas.fin?.(msg)
        if (forzada) { R(forzada); return }
        srv.mensajes.push(msg)
        R('250 2.0.0 Ok: queued as ' + Math.random().toString(16).slice(2, 10))
      }
      if (o.delayMs) setTimeout(responder, o.delayMs); else responder()
    }

    function datos(d) {
      buf += d.toString('latin1')
      for (;;) {
        if (modo === 'datos') {
          const k = buf.indexOf('\r\n.\r\n')
          // un mensaje vacío termina con ".\r\n" justo después del comando (no ocurre aquí)
          if (k < 0) return
          const crudo = buf.slice(0, k + 2)
          buf = buf.slice(k + 5)
          finDatos(crudo)
          continue
        }
        const k = buf.indexOf('\r\n')
        if (k < 0) return
        const l = buf.slice(0, k)
        buf = buf.slice(k + 2)
        linea(l)
      }
    }
    sock.on('data', (d) => datos(d))
    R(srv.config.saludo || '220 smtp.ejemplo.mx ESMTP listo')
    if (srv.reglas.cerrarTrasSaludo) sock.end()   // FIN justo después del saludo
  }

  const server = o.modo === 'ssl'
    ? tls.createServer({ key: cert.key, cert: cert.cert }, (s) => conexion(s, true))
    : net.createServer((s) => conexion(s, false))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  srv.port = server.address().port
  srv.certPath = cert?.certPath || null
  return srv
}
