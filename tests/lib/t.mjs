// Mini-framework de pruebas: aserciones con conteo por grupo.
export class Pruebas {
  constructor(nombre) {
    this.nombre = nombre
    this.pass = 0
    this.fail = 0
    this.skip = 0
    this.fallas = []
    this.grupoActual = ''
  }

  grupo(n) { this.grupoActual = n; console.log(`\n== ${this.nombre} :: ${n}`) }

  ok(cond, msg) {
    if (cond) { this.pass++; if (process.env.VERBOSO) console.log('  ok  ', msg) } else { this.fail++; this.fallas.push(`${this.grupoActual}: ${msg}`); console.log('  FAIL', msg) }
    return !!cond
  }

  igual(real, esperado, msg) {
    const a = JSON.stringify(real); const b = JSON.stringify(esperado)
    const ok = a === b
    if (!ok) return this.ok(false, `${msg} (esperado ${b}, real ${a})`)
    return this.ok(true, msg)
  }

  estado(resp, esperado, msg) {
    const lista = Array.isArray(esperado) ? esperado : [esperado]
    const ok = lista.includes(resp.status)
    return this.ok(ok, `${msg} [HTTP ${resp.status}${ok ? '' : ', esperado ' + lista.join('/')}${ok ? '' : ' :: ' + (resp.texto || '').slice(0, 200)}]`)
  }

  omitida(msg) { this.skip++; console.log('  SKIP', msg) }

  resumen() { return { nombre: this.nombre, pass: this.pass, fail: this.fail, skip: this.skip, fallas: this.fallas } }
}
