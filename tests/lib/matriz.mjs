// Matriz de permisos GENERADA AUTOMÁTICAMENTE desde pg_policies (tests/fixtures/pg-schema.json, estado final tras 022):
// para cada tabla x comando (select/insert/update) x rol (8 roles + anon) decide si Postgres lo permitía ('permitir'),
// lo negaba ('denegar') o dependía de la fila ('condicional': predicados de área, via/nivel, etc.; se cubren con pruebas manuales).
import fs from 'node:fs'
import path from 'node:path'
import { RAIZ } from './harness.mjs'

export function cargarVolcado() {
  return JSON.parse(fs.readFileSync(path.join(RAIZ, 'tests', 'fixtures', 'pg-schema.json'), 'utf8'))
}

/** Clasifica una expresión de política: all | none | roles (exacto) | cond (con candidatos). */
export function clasificar(expr, vocabulario) {
  if (expr === null || expr === undefined) return { tipo: 'none' }
  const e = expr.trim()
  if (e === 'true') return { tipo: 'all' }
  if (e === 'false') return { tipo: 'none' }
  const literales = new Set()
  for (const m of e.matchAll(/'([a-z_]+)'(?:::\w+)?/g)) if (vocabulario.includes(m[1])) literales.add(m[1])
  for (const m of e.matchAll(/\{([^}]*)\}/g)) for (const x of m[1].split(',')) if (vocabulario.includes(x.trim())) literales.add(x.trim())
  const compuesta = / AND | OR /.test(e) || /(inv_\w+_permitid\w*|inv_area_permitida|auth\.uid)\(/.test(e)
  if (!compuesta && literales.size > 0) return { tipo: 'roles', roles: literales }
  return { tipo: 'cond', roles: literales.size > 0 ? literales : new Set(vocabulario) }
}

// ------------------------------------------------------------------------------------------------ extensiones de DISEÑO (no vienen de Postgres)
// Rol nuevo «cuentas_por_pagar» (paga las compras por transferencia o tarjeta). En el catálogo que ya existía se comporta como Tesorería
// (lee lo mismo y mueve estados/dinero en su área; lo que difiere —los tipos de movimiento de cmp_dinero— es condicional y se prueba aparte),
// así que su veredicto se copia del de Tesorería. Lo que cambia por diseño se declara explícitamente abajo (tabla nueva cmp_proveedores).
export const ROL_NUEVO = 'cuentas_por_pagar'
export const ROL_CLON = 'tesoreria'
/** Tabla nueva (sin equivalente en Postgres): veredictos por diseño. «permitir» por rol; las columnas/condiciones finas se prueban en t29. */
const PROVEEDORES = {
  pk: 'id',
  columnas: ['id', 'nombre_comercial', 'razon_social', 'tipo', 'forma_pago', 'rfc', 'clabe', 'direccion_fiscal', 'cp', 'notas', 'activo', 'motivo_baja', 'creado_por', 'actualizado_por', 'created_at', 'updated_at'],
  permitir: {
    select: ['admin', 'adquisiciones', 'finanzas', 'tesoreria', 'cuentas_por_pagar'],
    insert: ['admin', 'adquisiciones', 'cuentas_por_pagar'],
    update: ['admin', 'adquisiciones', 'finanzas', 'cuentas_por_pagar'],
  },
}

/** @returns {{tablas: Object, expuestas: string[], noExpuestas: string[]}} */
export function generarMatriz() {
  const d = cargarVolcado()
  const roles = d.tipos.app_role
  const todos = [...roles, 'anon']
  const tablas = {}
  const noExpuestas = []
  for (const [tn, t] of Object.entries(d.tablas)) {
    if (t.politicas.length === 0) { noExpuestas.push(tn); continue }
    tablas[tn] = { pk: t.pk[0].def.match(/\((.*?)[,)]/)[1].trim(), columnas: t.columnas.map((c) => c.name), cmds: {} }
    for (const cmd of ['SELECT', 'INSERT', 'UPDATE']) {
      const pols = t.politicas.filter((p) => p.cmd === cmd || p.cmd === 'ALL')
      const res = {}
      for (const rol of todos) {
        let veredicto = 'denegar'
        for (const p of pols) {
          const aplica = rol === 'anon' ? (p.roles.includes('anon') || p.roles.includes('public')) : (p.roles.includes('authenticated') || p.roles.includes('public'))
          if (!aplica) continue
          const expr = cmd === 'INSERT' ? p.with_check : p.using
          const c = clasificar(expr, roles)
          if (c.tipo === 'all') { veredicto = 'permitir'; break }
          if (c.tipo === 'roles' && rol !== 'anon' && c.roles.has(rol)) { veredicto = 'permitir'; break }
          if (c.tipo === 'cond' && (rol === 'anon' ? false : c.roles.has(rol)) && veredicto !== 'permitir') veredicto = 'condicional'
        }
        res[rol] = veredicto
      }
      tablas[tn].cmds[cmd.toLowerCase()] = res
    }
  }
  // rol nuevo: mismo veredicto que Tesorería en todo lo que ya existía
  for (const info of Object.values(tablas)) for (const porRol of Object.values(info.cmds)) porRol[ROL_NUEVO] = porRol[ROL_CLON]
  // DISEÑO (no es de Postgres): Adquisiciones (Hugo, Rubén y Mauricio) da de alta, cambia de sucursal y da de baja a los SOLICITANTES desde el Directorio.
  // La política abre insert/update de cmp_participantes a adquisiciones; que solo toque solicitantes lo impone ParticipantesGuard (se prueba en t35).
  for (const cmd of ['insert', 'update']) tablas.cmp_participantes.cmds[cmd].adquisiciones = 'permitir'
  // DISEÑO (Fase 1 «solo inventario», no es de Postgres): (a) Mantenimiento da de alta y edita COLABORADORES en el Directorio (la política abre insert/update a
  // mantenimiento; que solo toque a quien tenga roles [] o ['solicitante'] lo impone ParticipantesGuard: t37); (b) Mantenimiento escribe el árbol de ubicaciones
  // (m103: t36); (c) Talento da seguimiento al cobro de las bajas con adeudo: update de inv_cargos_perdida SOLO de las columnas de resolución (condicional por
  // columna: se prueba en t37).
  for (const cmd of ['insert', 'update']) { tablas.cmp_participantes.cmds[cmd].mantenimiento = 'permitir'; tablas.inv_ubicaciones.cmds[cmd].mantenimiento = 'permitir' }
  for (const cmd of ['insert', 'update']) tablas.inv_ubicaciones.cmds[cmd].talento = 'permitir' // (d) Talento abre y cierra sucursales
  tablas.inv_cargos_perdida.cmds.update.talento = 'condicional'
  // tabla nueva del catálogo de proveedores
  const cmds = {}
  for (const [cmd, roles] of Object.entries(PROVEEDORES.permitir)) cmds[cmd] = Object.fromEntries(todos.concat(ROL_NUEVO).map((r) => [r, roles.includes(r) ? 'permitir' : 'denegar']))
  tablas.cmp_proveedores = { pk: PROVEEDORES.pk, columnas: PROVEEDORES.columnas, cmds }
  return { tablas, noExpuestas, roles: [...roles, ROL_NUEVO, 'anon'] }
}
