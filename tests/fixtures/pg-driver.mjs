// Controlador de la implementación de REFERENCIA (Postgres original corriendo en PGlite, con las migraciones 001..022 de supabase/migrations)
// para las pruebas diferenciales: misma secuencia contra Postgres y contra la API PHP. Solo pruebas; es opcional: si PGlite no está
// instalado (DGA_PGLITE_DIR) la suite diferencial se omite.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { RAIZ } from '../lib/harness.mjs'

export const PGLITE_DIR = process.env.DGA_PGLITE_DIR || 'C:/Users/RUBNSA~1/AppData/Local/Temp/claude/C--Users-Rub-n-Sandoval-OneDrive-Desktop-PLATAFORMA-DGA-INVENTARIOS-SIS-Y-MAN/ccb2a9cc-1df7-4dd0-bf19-71b260522683/scratchpad/pglite-test'
const MIGS = path.resolve(RAIZ, '..', 'supabase', 'migrations')

export function pgliteDisponible() {
  return fs.existsSync(path.join(PGLITE_DIR, 'node_modules', '@electric-sql', 'pglite', 'dist', 'index.js')) && fs.existsSync(MIGS)
}

const uidDe = (i) => `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`

/** Usuarios: usuario de la plataforma -> rol (el mismo nombre/rol en las dos implementaciones). */
export const USUARIOS = { admin: 'admin', adquisiciones: 'adquisiciones', finanzas: 'finanzas', finA: 'finanzas', finX: 'finanzas', tesoreria: 'tesoreria', capturista: 'capturista', talento: 'talento', solicitante: 'solicitante' }

export async function crearPg() {
  const { PGlite } = await import(pathToFileURL(path.join(PGLITE_DIR, 'node_modules', '@electric-sql/pglite/dist/index.js')).href)
  const db = new PGlite()
  await db.exec(`
create role anon nologin; create role authenticated nologin; create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage; create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text); alter table storage.objects enable row level security;
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;`)
  for (const f of fs.readdirSync(MIGS).filter((x) => x.endsWith('.sql')).sort()) {
    try {
      await db.exec(fs.readFileSync(path.join(MIGS, f), 'utf8'))
    } catch (e) {
      if (f >= '012') throw e
      for (const c of fs.readFileSync(path.join(MIGS, f), 'utf8').split('\n\n')) { try { await db.exec(c) } catch { /* migraciones previas con bloques que PGlite no soporta */ } }
    }
  }
  const uids = {}
  Object.keys(USUARIOS).forEach((u, i) => { uids[u] = uidDe(i) })
  for (const [u, rol] of Object.entries(USUARIOS)) {
    await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${uids[u]}', '${u}@x', '{"username":"${u}","display_name":"Usuario ${u}"}')`)
    await db.exec(`update public.profiles set role = '${rol}' where username = '${u}'`)
  }
  const sx = async (sql) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); ${sql}`)
  const q = async (sql, params) => (await db.query(sql, params)).rows
  async function como(who, fn) {
    if (who === 'anon') await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon`)
    else await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uids[who]}', false); set role authenticated`)
    try { return await fn() } finally { await db.exec('reset role') }
  }
  const FIRMAS = {
    cmp_crear_requisicion: ['payload'], cmp_consultar_requisicion: ['p_folio', 'p_token'], cmp_confirmar_recibido: ['p_folio', 'p_token'],
    cmp_ver_para_aprobar: ['p_token'], cmp_aprobar_por_token: ['p_token', 'p_decision', 'p_comentario'], cmp_cambiar_estado: ['p_folio', 'p_a', 'p_comentario'],
    cmp_solicitar_autorizacion: ['p_folio', 'p_nivel', 'p_asunto', 'p_html'], cmp_formulario_publico: [], cmp_directorio_publico: [],
  }
  return {
    nombre: 'postgres',
    db,
    sx,
    q,
    uids,
    async rpc(who, nombre, params = {}) {
      const nom = FIRMAS[nombre]
      const args = nom.map((n, i) => `${n} => $${i + 1}${n === 'payload' ? '::jsonb' : ''}`)
      const vals = nom.map((n) => (n === 'payload' ? JSON.stringify(params[n] ?? null) : params[n] ?? null))
      try {
        const rows = await como(who, () => q(`select * from public.${nombre}(${args.join(', ')})`, vals))
        if (nombre === 'cmp_directorio_publico') return { ok: true, data: rows }
        const r = rows[0]
        const v = r ? r[Object.keys(r)[0]] : null
        return { ok: true, data: v === '' ? null : v }
      } catch (e) { return { ok: false, error: e.message } }
    },
    async insert(who, tabla, fila) {
      const cols = Object.keys(fila)
      try {
        await como(who, () => q(`insert into public.${tabla} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((c) => fila[c])))
        return { ok: true }
      } catch (e) { return { ok: false, error: e.message } }
    },
    async update(who, tabla, donde, parche) {
      const sets = Object.keys(parche); const ks = Object.keys(donde)
      try {
        const rows = await como(who, () => q(`update public.${tabla} set ${sets.map((c, i) => `${c} = $${i + 1}`).join(', ')} where ${ks.map((c, i) => `${c} = $${sets.length + i + 1}`).join(' and ')} returning 1 as x`, [...sets.map((c) => parche[c]), ...ks.map((c) => donde[c])]))
        return rows.length ? { ok: true } : { ok: false, error: '(sin filas: la política RLS no lo permite)', sinFilas: true }
      } catch (e) { return { ok: false, error: e.message } }
    },
    async cerrar() { try { await db.close() } catch { /* nada */ } },
  }
}
