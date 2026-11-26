// Ayudas de las pruebas de INVENTARIO (B1): base Postgres de REFERENCIA (PGlite, esquema y funciones originales de
// supabase/migrations 001..022) + ejecutores equivalentes contra PGlite y contra la API PHP, para pruebas DIFERENCIALES:
// la misma operación, con el mismo rol, en ambos motores -> misma decisión (permitir / denegar / regla) y mismo mensaje.
// PGlite vive en una carpeta aparte (variable PGLITE_DIR); si no está, las pruebas diferenciales se omiten.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { RAIZ } from './harness.mjs'

const PGLITE_DIR = process.env.PGLITE_DIR
  || 'C:/Users/RUBNSA~1/AppData/Local/Temp/claude/C--Users-Rub-n-Sandoval-OneDrive-Desktop-PLATAFORMA-DGA-INVENTARIOS-SIS-Y-MAN/ccb2a9cc-1df7-4dd0-bf19-71b260522683/scratchpad/pglite-test'

export const ROLES_PG = ['admin', 'capturista', 'mantenimiento', 'adquisiciones', 'finanzas', 'tesoreria', 'talento', 'solicitante']
export const UID = Object.fromEntries(ROLES_PG.map((r, i) => [r, `00000000-0000-0000-0000-0000000000${(i + 1).toString(16).padStart(2, '0')}`]))
export const NUMERICAS = new Set(['cantidad_actual', 'cantidad_contada', 'cantidad_esperada', 'costo_total', 'minimo', 'maximo', 'costo_unitario',
  'ultimo_costo', 'cantidad', 'valor_calculado', 'valor_cobrado', 'valor_total', 'lat', 'lng'])
const FECHAS = new Set(['fecha_compra', 'fecha_asignacion', 'fecha', 'fecha_programada', 'fecha_estimada', 'proxima_fecha', 'fecha_realizado'])

export async function crearPg() {
  let PGlite
  try {
    const require = createRequire(PGLITE_DIR + '/')
    PGlite = (await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href)).PGlite
  } catch {
    return null
  }
  const db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage; create table storage.buckets (id text primary key, name text, public boolean); create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text); alter table storage.objects enable row level security;
grant usage on schema public, auth to anon, authenticated; alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant all on functions to anon, authenticated;`)
  const dir = path.join(RAIZ, '..', 'supabase', 'migrations')
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'))
  for (const r of ROLES_PG) {
    await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${UID[r]}', '${r}@x', '{"username":"${r}","display_name":"Usuario ${r}"}')`)
    await db.exec(`update public.profiles set role = '${r}' where username = '${r}'`)
  }
  const pg = {
    db,
    /** Ejecuta fn como rol (authenticated con auth.uid() de ese usuario, o anon). */
    async como(rol, fn) {
      const anon = rol === 'anon'
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${anon ? '' : UID[rol]}', false); set role ${anon ? 'anon' : 'authenticated'}`)
      try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false)`) }
    },
    async q(sql, params) { return (await db.query(sql, params)).rows },
    async exec(sql) { return db.exec(sql) },
    /** Corre fn como rol y normaliza una excepción de Postgres a { res, msg }. */
    async op(rol, fn) {
      try {
        return await pg.como(rol, fn)
      } catch (e) {
        return clasificarPg(e)
      }
    },
  }
  return pg
}

export function clasificarPg(e) {
  const code = e.code || ''
  const m = String(e.message || '')
  if (code === '42501' || /row-level security|permission denied/i.test(m)) return { res: 'denegado', msg: m }
  if (code === 'P0001') return { res: 'regla', msg: m }
  if (code === '23505') return { res: 'unico', msg: m }
  if (code === '23503') return { res: 'fk', msg: m }
  if (code === '23514') return { res: 'check', msg: m }
  if (code === '23502') return { res: 'nulo', msg: m }
  return { res: 'error:' + code, msg: m }
}

/** Respuesta HTTP de la API PHP -> { res, msg } con las mismas categorías. */
export function clasificarHttp(r) {
  if (r.status >= 200 && r.status < 300) return { res: 'ok', json: r.json }
  const code = r.json?.code || ''
  const msg = r.json?.message || r.texto
  if (r.status === 401 || r.status === 403 || code === '42501') return { res: 'denegado', msg }
  if (code === 'P0001') return { res: 'regla', msg }
  if (code === '23505') return { res: 'unico', msg }
  if (code === '23503') return { res: 'fk', msg }
  if (code === '23514') return { res: 'check', msg }
  if (code === '23502') return { res: 'nulo', msg }
  return { res: 'error:' + r.status + ':' + code, msg }
}

// ------------------------------------------------------------------------------------------------ ejecutores equivalentes
const ident = (s) => '"' + String(s).replace(/"/g, '""') + '"'

/** INSERT en PGlite como rol. Sin RETURNING, igual que supabase-js .insert() (return=minimal): con RETURNING exigiría también la política SELECT. */
export async function pgInsert(pg, rol, tabla, fila) {
  const cols = Object.keys(fila)
  const marcas = cols.map((_, i) => '$' + (i + 1)).join(', ')
  const sql = `insert into public.${ident(tabla)} (${cols.map(ident).join(', ')}) values (${marcas})`
  return pg.op(rol, async () => { await pg.db.query(sql, cols.map((c) => fila[c])); return { res: 'ok' } })
}

/** UPDATE por id en PGlite como rol. 0 filas afectadas (RLS las oculta) = 'denegado' (la API PHP responde 403). */
export async function pgUpdate(pg, rol, tabla, id, parche, col = 'id') {
  const cols = Object.keys(parche)
  const sets = cols.map((c, i) => `${ident(c)} = $${i + 1}`).join(', ')
  const sql = `update public.${ident(tabla)} set ${sets} where ${ident(col)} = $${cols.length + 1}`
  return pg.op(rol, async () => {
    const f = await pg.db.query(sql, [...cols.map((c) => parche[c]), id])
    return f.affectedRows > 0 ? { res: 'ok' } : { res: 'denegado', msg: '0 filas (RLS)' }
  })
}

/** RPC en PGlite como rol: `select * from fn(p_a => $1, ...)` (o `select fn(...) as r` si devuelve un valor/jsonb/void). */
export async function pgRpc(pg, rol, nombre, params, { escalar = false } = {}) {
  const cols = Object.keys(params)
  const args = cols.map((c, i) => `${c} => $${i + 1}`).join(', ')
  const sql = escalar ? `select public.${nombre}(${args}) as r` : `select * from public.${nombre}(${args})`
  return pg.op(rol, async () => ({ res: 'ok', filas: (await pg.db.query(sql, cols.map((c) => params[c]))).rows }))
}

/** Normaliza un valor leído de PGlite para compararlo con el JSON de la API PHP. */
export function normPg(col, v) {
  if (v === null || v === undefined) return null
  if (NUMERICAS.has(col)) return Number(v)
  if (v instanceof Date) return FECHAS.has(col) ? v.toISOString().slice(0, 10) : v.toISOString()
  return v
}

export function numerosAJs(fila) {
  const o = {}
  for (const [k, v] of Object.entries(fila)) o[k] = normPg(k, v)
  return o
}

// ------------------------------------------------------------------------------------------------ par de motores
/**
 * Corre la misma operación contra Postgres de referencia (PGlite) y contra la API PHP.
 * Cada método devuelve [resultadoPg, resultadoPhp], ambos { res, msg?, ... }.
 */
export function crearAmbos(env, pg) {
  const api = (rol) => env.api(rol)
  return {
    env,
    pg,
    /** Siembra el mismo SQL (ANSI común) en ambos motores, sin pasar por RLS ni por guards. */
    async sembrar(sql) {
      await pg.exec(sql)
      env.sql(sql)
    },
    async ins(rol, tabla, fila) {
      return [await pgInsert(pg, rol, tabla, fila), clasificarHttp(await api(rol).post(tabla, fila))]
    },
    async upd(rol, tabla, id, parche, col = 'id') {
      return [await pgUpdate(pg, rol, tabla, id, parche, col), clasificarHttp(await api(rol).patch(tabla, `${col}=eq.${encodeURIComponent(id)}`, parche))]
    },
    /** RPC: `valor` = filas (función `returns table`) o el valor (escalar/jsonb/void). */
    async rpc(rol, nombre, params, { escalar = false } = {}) {
      const p = await pgRpc(pg, rol, nombre, params, { escalar })
      const c = clasificarHttp(await api(rol).rpc(nombre, params))
      if (p.res === 'ok') p.valor = escalar ? (p.filas[0] ? p.filas[0].r : null) : p.filas
      if (c.res === 'ok') c.valor = c.json
      return [p, c]
    },
    /** Lee filas (por id) de ambos motores, solo las columnas pedidas y ya normalizadas. */
    async estado(tabla, ids, cols, col = 'id') {
      const lista = ids.map((i) => `'${String(i).replace(/'/g, "''")}'`).join(',')
      const p = (await pg.q(`select ${cols.map(ident).join(', ')} from public.${ident(tabla)} where ${ident(col)} in (${lista}) order by ${ident(col)}`))
        .map((f) => Object.fromEntries(cols.map((c) => [c, normPg(c, f[c])])))
      const r = await api('admin').get(tabla, `${col}=in.(${ids.map(encodeURIComponent).join(',')})&select=${cols.join(',')}&order=${col}`)
      const h = (r.json || []).map((f) => Object.fromEntries(cols.map((c) => [c, f[c] ?? null])))
      return [p, h]
    },
  }
}

/** Aserción diferencial: misma decisión (res) y, para reglas de negocio, el MISMO mensaje. */
export function mismaDecision(t, desc, [p, h], { mensaje = true } = {}) {
  const igualRes = p.res === h.res
  const igualMsg = !mensaje || p.res !== 'regla' || p.msg === h.msg
  const corto = (x) => (x.msg ? ' «' + String(x.msg).slice(0, 90) + '»' : '')
  return t.ok(igualRes && igualMsg, `${desc} [pg=${p.res}${corto(p)} | php=${h.res}${corto(h)}]`)
}
