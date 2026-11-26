// Harness de pruebas de aceptación (Node, sin dependencias) para el backend Laravel:
//  - crea una BD fresca dga_t_<nombre> y corre `php artisan migrate --force` contra ella,
//  - arranca `php -S` en un puerto libre; la configuración va por variables de entorno (APP_KEY de prueba, DB_*) y por
//    DGA_CONFIG_OVERRIDE (archivo PHP temporal que se mezcla sobre config('dga'): hace el papel del antiguo config.php),
//  - crea un usuario por rol con `php artisan dga:usuario` y ofrece api(rol).get/post/patch/delete/rpc/upload,
//  - limpia al final (detiene PHP, borra la BD y los archivos temporales).
// Variables de entorno opcionales: PHP_BIN, PHP_INI, MYSQL_BIN, MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASS.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const PHP = process.env.PHP_BIN || 'C:/dgatest/php/php.exe'
export const PHP_INI = process.env.PHP_INI || 'C:/dgatest/php/php.ini'
export const MYSQL = process.env.MYSQL_BIN || 'C:/dgatest/mysql/bin/mysql.exe'
export const MY = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: process.env.MYSQL_PORT || '3307',
  user: process.env.MYSQL_USER || 'dga',
  pass: process.env.MYSQL_PASS || 'dga_test',
}
// OPcache en el servidor de pruebas: Laravel compila miles de archivos por petición (~500 ms sin él, ~50 ms con él). PHP_OPCACHE=0 lo apaga.
const OPCACHE = process.env.PHP_OPCACHE !== '0' && fs.existsSync(path.join(path.dirname(PHP), 'ext', 'php_opcache.dll')) ? ['zend_extension=php_opcache.dll', 'opcache.enable_cli=1', 'opcache.revalidate_freq=0'] : []
export const ROLES = ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar', 'talento', 'solicitante']
/** Los 8 roles que existen en el Postgres de referencia (las pruebas diferenciales de Inventario solo pueden comparar contra ellos; cuentas_por_pagar es nuevo y lo cubre t03/t29). */
export const ROLES_PG = ROLES.filter((r) => r !== 'cuentas_por_pagar')
export const clave = (rol) => `Prueba-${rol}-123456`

// ---------------------------------------------------------------------------------------------- MySQL
/** Ejecuta SQL con el cliente mysql (stdin UTF-8). Devuelve filas como objetos (todo texto; NULL -> null). */
export function mysql(sql, { db = null, user = MY.user, pass = MY.pass, ignorarError = false, force = false } = {}) {
  const args = ['--no-defaults', '-h', MY.host, '-P', MY.port, '-u', user, `-p${pass}`, '--default-character-set=utf8mb4', '-B', '--raw']
  if (force) args.push('--force')
  if (db) args.push(db)
  let r = spawnSync(MYSQL, args, { input: sql, encoding: 'utf8' })
  // El cliente mysql en Windows devuelve a veces (~3 %) una salida VACÍA con código 0 aunque haya ejecutado el SELECT: se reintenta
  // (un SELECT/SHOW siempre imprime al menos la fila de encabezados).
  for (let i = 0; i < 4 && r.status === 0 && !(r.stdout || '').length && /^\s*(SELECT|SHOW)\b/i.test(sql); i++) {
    r = spawnSync(MYSQL, args, { input: sql, encoding: 'utf8' })
  }
  const err = (r.stderr || '').split(/\r?\n/).filter((l) => l && !/Using a password on the command line/.test(l)).join('\n')
  if (r.status !== 0 && !ignorarError) throw new Error(`mysql falló: ${err}\nSQL: ${sql.slice(0, 300)}`)
  const lineas = (r.stdout || '').split(/\r?\n/).filter((l) => l !== '')
  const filas = []
  let cab = null
  for (const l of lineas) {
    const celdas = l.split('\t')
    if (cab === null) { cab = celdas; continue }
    const o = {}
    cab.forEach((c, i) => { o[c] = celdas[i] === 'NULL' ? null : celdas[i] })
    filas.push(o)
  }
  filas.error = err
  filas.status = r.status
  return filas
}

// ---------------------------------------------------------------------------------------------- utilidades
function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    s.on('error', reject)
  })
}

/** Serializa un valor JS como literal PHP. */
export function phpExport(v, nivel = 0) {
  const pad = '  '.repeat(nivel + 1)
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  if (Array.isArray(v)) return `[${v.map((x) => phpExport(x, nivel + 1)).join(', ')}]`
  return `[\n${Object.entries(v).map(([k, x]) => `${pad}${phpExport(k)} => ${phpExport(x, nivel + 1)}`).join(',\n')}\n${'  '.repeat(nivel)}]`
}

export function php(args, { env = {}, input } = {}) {
  const r = spawnSync(PHP, ['-c', PHP_INI, ...args], { cwd: RAIZ, encoding: 'utf8', env: { ...process.env, ...env }, input })
  return { status: r.status, out: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '', stderr: r.stderr || '' }
}

/** Ejecuta `php artisan <args>`. Sin `env` explícito usa solo el entorno del proceso (usar env.artisan(...) para la BD de una prueba). */
export function artisan(args, opciones = {}) {
  return php(['artisan', ...args], opciones)
}

export function firmarJwt(claims, secreto, alg = 'HS256') {
  const b = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
  const h = b({ alg, typ: 'JWT' })
  const p = b(claims)
  if (alg === 'none') return `${h}.${p}.`
  const s = crypto.createHmac('sha256', secreto).update(`${h}.${p}`).digest('base64url')
  return `${h}.${p}.${s}`
}

// ---------------------------------------------------------------------------------------------- cliente HTTP
class Api {
  constructor(env, rol) {
    this.env = env
    this.rol = rol
    this.token = null
  }

  async login() {
    if (this.rol === 'anon') return null
    if (!this.token) {
      const r = await this.env.raw('POST', '/api/auth/login', { json: { username: this.rol, password: clave(this.rol) } })
      if (r.status !== 200) throw new Error(`login ${this.rol} falló: ${r.status} ${r.texto}`)
      this.token = r.json.access_token
    }
    return this.token
  }

  async raw(metodo, ruta, { json, headers = {}, body, form } = {}) {
    const t = await this.login()
    const h = { ...headers }
    if (t) h.Authorization = `Bearer ${t}`
    return this.env.raw(metodo, ruta, { json, headers: h, body, form })
  }

  get(tabla, query = '', headers = {}) { return this.raw('GET', `/api/rest/${tabla}${query ? '?' + query : ''}`, { headers }) }
  post(tabla, json, query = '', headers = {}) { return this.raw('POST', `/api/rest/${tabla}${query ? '?' + query : ''}`, { json, headers }) }
  patch(tabla, query, json, headers = {}) { return this.raw('PATCH', `/api/rest/${tabla}?${query}`, { json, headers }) }
  delete(tabla, query = '') { return this.raw('DELETE', `/api/rest/${tabla}${query ? '?' + query : ''}`) }
  rpc(nombre, params = {}) { return this.raw('POST', `/api/rpc/${nombre}`, { json: params }) }
  upload(bucket, ruta, bytes, nombreArchivo = 'archivo.bin', mime = 'application/octet-stream') {
    const fd = new FormData()
    fd.append('path', ruta)
    fd.append('file', new Blob([bytes], { type: mime }), nombreArchivo)
    return this.raw('POST', `/api/storage/${bucket}`, { form: fd })
  }
}

// ---------------------------------------------------------------------------------------------- entorno
export async function crearEntorno(nombre, opciones = {}) {
  const {
    migrar = true, sinTriggers = false, usuarios = true, configExtra = {}, bootstrapExtra = path.join(RAIZ, 'tests', 'fixtures', 'bootstrap-extra.php'),
    servidor = true, phpDirectivas = [],
  } = opciones
  const db = `dga_t_${nombre}`
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `dga-${nombre}-`))
  const storage = path.join(tmp, 'storage')
  fs.mkdirSync(storage, { recursive: true })
  const secreto = crypto.randomBytes(32).toString('hex')
  const cfg = {
    app: { entorno: 'desarrollo' },
    db: { host: MY.host, port: Number(MY.port), name: db, user: MY.user, pass: MY.pass },
    jwt: { secret: secreto, ttl: 28800, emisor: 'dga' },
    auth: { bcrypt_cost: 4 },
    limites: { login_max_fallos: 5, login_ventana_min: 15, login_max_fallos_ip: 30, max_cuerpo: 2097152, max_filas: 1000, max_filas_escritura: 1000, tasa: { activo: false } },   // límite de tasa APAGADO por omisión (las pruebas llaman desde una sola IP); t08 lo prueba
    cors: { origenes: ['http://localhost:9000'] },
    storage: {
      ruta: path.join(storage, 'files'), cache: path.join(storage, 'cache'), max_bytes: 1048576, url_publica: '',
      // inventario-facturas también lo usan Cuentas por pagar (comprobante del pago) y Tesorería (comprobación del gasto en efectivo), igual que config/dga.php
      buckets: Object.fromEntries(['inventario-fotos', 'inventario-facturas', 'inventario-responsivas'].map((b) => [b, { publico: true, roles_subida: b === 'inventario-facturas' ? ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'tesoreria', 'cuentas_por_pagar'] : ['admin', 'capturista', 'mantenimiento', 'adquisiciones'] }])),
    },
    log: { dir: path.join(storage, 'logs') },
    bitacora: { en_php: true },
    test: { permitir_reloj: true },
    rpc: { ejemplos: true },
    bootstrap_extra: bootstrapExtra,
    schema: { cache_ttl: 0 },
  }
  // configExtra se mezcla un nivel (p. ej. { limites: { tasa: {...} } } no pierde el resto de «limites»); lo que no sea objeto, reemplaza
  const esObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  for (const [k, v] of Object.entries(configExtra)) cfg[k] = esObj(cfg[k]) && esObj(v) ? { ...cfg[k], ...v } : v
  const cfgPath = path.join(tmp, 'config.php')
  fs.writeFileSync(cfgPath, `<?php\nreturn ${phpExport(cfg)};\n`)

  mysql(`DROP DATABASE IF EXISTS \`${db}\`; CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`)

  // Variables de entorno con las que corre TODO lo de esta prueba (artisan y php -S). El archivo cfgPath se mezcla sobre config('dga')
  // (incluida la sección `db`, que sustituye la conexión mysql); DB_* y APP_KEY se pasan además por el entorno.
  const vars = {
    APP_ENV: 'local', APP_DEBUG: 'false', NO_COLOR: '1', APP_KEY: 'base64:' + crypto.randomBytes(32).toString('base64'),
    DB_HOST: MY.host, DB_PORT: String(MY.port), DB_DATABASE: db, DB_USERNAME: MY.user, DB_PASSWORD: MY.pass,
    DGA_CONFIG_OVERRIDE: cfgPath, DGA_JWT_SECRET: secreto,
    SESSION_DRIVER: 'array', CACHE_STORE: 'file', QUEUE_CONNECTION: 'sync',
  }
  const corre = (args, o = {}) => php(args, { ...o, env: { ...vars, ...(o.env || {}) } })

  const env = {
    nombre, db, cfg, cfgPath, tmp, storage, secreto, vars, proc: null, base: '', logServidor: '',
    sql: (q, o = {}) => mysql(q, { db, ...o }),
    /** `php artisan <args>` con la configuración de esta prueba. */
    artisan: (args, o) => corre(['artisan', ...args], o),
    /**
     * Migra esta BD. Equivalencias con el antiguo bin/migrate.php: --dry-run -> migrate --pretend; --sin-triggers -> DGA_TRIGGERS_INSTALAR=false;
     * --solo-triggers -> dga:triggers; --estado -> migrate:status (más dga:triggers --estado).
     */
    migrar: (extra = []) => {
      const args = ['artisan', 'migrate', '--force']
      const o = { env: {} }
      for (const a of extra) {
        if (a === '--dry-run') args.push('--pretend')
        else if (a === '--sin-triggers') o.env.DGA_TRIGGERS_INSTALAR = 'false'
        else if (a === '--solo-triggers') return corre(['artisan', 'dga:triggers'])
        else if (a === '--estado') return corre(['artisan', 'migrate:status'])
        else args.push(a)
      }
      return corre(args, o)
    },
    /** Compatibilidad: `env.php([...])` corre php con el entorno de la prueba (para artisan use env.artisan). */
    php: (args, o) => corre(args, o),
    usuario: (args, password) => corre(['artisan', 'dga:usuario', ...args, '--password-env=DGA_PW'], { env: { DGA_PW: password || '' } }),
    apis: {},
    api(rol) { return (this.apis[rol] ??= new Api(this, rol)) },
    get anon() { return this.api('anon') },
    async raw(metodo, ruta, { json, headers = {}, body, form } = {}) {
      const h = { ...headers }
      let cuerpo = body
      if (json !== undefined) { cuerpo = JSON.stringify(json); h['Content-Type'] = h['Content-Type'] || 'application/json' }
      if (form) cuerpo = form
      const r = await fetch(this.base + ruta, { method: metodo, headers: h, body: cuerpo, redirect: 'manual' })
      const buf = Buffer.from(await r.arrayBuffer())
      const texto = buf.toString('utf8')
      let j = null
      try { j = JSON.parse(texto) } catch { /* no es JSON */ }
      return { status: r.status, headers: r.headers, texto, buf, json: j, cab: (n) => r.headers.get(n) }
    },
        async detener() {
      if (this.proc) { this.proc.kill(); this.proc = null }
      try { mysql(`DROP DATABASE IF EXISTS \`${db}\``) } catch { /* ya no está */ }
      try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* archivos abiertos */ }
    },
    log() { try { return fs.readdirSync(path.join(storage, 'logs')).map((f) => fs.readFileSync(path.join(storage, 'logs', f), 'utf8')).join('\n') } catch { return '' } },
  }

  if (migrar) {
    const r = env.migrar(sinTriggers ? ['--sin-triggers'] : [])
    if (r.status !== 0) { await env.detener(); throw new Error('artisan migrate falló:\n' + r.out) }
  }
  if (usuarios && migrar) {
    // Un solo arranque de Laravel para las 9 cuentas (ver fixtures/crear-usuarios.php, que llama a dga:usuario crear).
    const lote = ROLES.map((rol) => ({ usuario: rol, nombre: `Usuario ${rol}`, rol, password: clave(rol) }))
    const r = corre(['tests/fixtures/crear-usuarios.php'], { input: JSON.stringify(lote) })
    if (r.status !== 0) { await env.detener(); throw new Error('dga:usuario falló:\n' + r.out) }
  }
  if (servidor) {
    const puerto = await puertoLibre()
    env.base = `http://127.0.0.1:${puerto}`
    env.proc = spawn(PHP, ['-c', PHP_INI, ...['display_errors=0', 'display_startup_errors=0', ...OPCACHE, ...phpDirectivas].flatMap((d) => ['-d', d]), '-S', `127.0.0.1:${puerto}`, '-t', path.join(RAIZ, 'public'), path.join(RAIZ, 'public', 'index.php')], {
      cwd: RAIZ, env: { ...process.env, ...vars }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    env.proc.stderr.on('data', (d) => { env.logServidor += d.toString() })
    env.proc.stdout.on('data', (d) => { env.logServidor += d.toString() })
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(env.base + '/api/salud'); if (r.status === 200 || r.status === 500) break } catch { /* aún no arranca */ }
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  return env
}
