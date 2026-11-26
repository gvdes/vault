// Corre todas las pruebas de aceptación de la fase A:  node tests/run-all.mjs [filtro]
// Cada archivo t*.mjs exporta `async function correr()` y devuelve { nombre, pass, fail, skip, fallas }.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const filtro = process.argv[2]
const archivos = fs.readdirSync(dir).filter((f) => /^t\d+.*\.mjs$/.test(f) && (!filtro || f.includes(filtro))).sort()
const resumenes = []
for (const f of archivos) {
  const t0 = Date.now()
  try {
    const m = await import(pathToFileURL(path.join(dir, f)).href)
    const r = await m.correr()
    r.ms = Date.now() - t0
    resumenes.push(r)
  } catch (e) {
    console.error(`\n!! ${f} abortó:`, e)
    resumenes.push({ nombre: f, pass: 0, fail: 1, skip: 0, fallas: [`abortó: ${e.message}`], ms: Date.now() - t0 })
  }
}
console.log('\n================ RESUMEN ================')
let pass = 0; let fail = 0; let skip = 0
for (const r of resumenes) {
  console.log(`${r.fail ? 'FALLA' : 'ok   '}  ${r.nombre.padEnd(22)} pasaron ${String(r.pass).padStart(4)}  fallaron ${r.fail}  omitidas ${r.skip}  (${(r.ms / 1000).toFixed(1)} s)`)
  pass += r.pass; fail += r.fail; skip += r.skip
}
console.log(`TOTAL: ${pass} pasaron, ${fail} fallaron, ${skip} omitidas`)
for (const r of resumenes) for (const x of r.fallas) console.log(`  - [${r.nombre}] ${x}`)
process.exit(fail ? 1 : 0)
