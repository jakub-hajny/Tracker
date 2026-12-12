import { ExprError, parseExpression, RESERVED_NAMES, type Compiled } from './expr'

/** A user-defined data column, e.g. `Fnet = m*a`. */
export interface DataFunction {
  id: string
  name: string
  expression: string
  /** Free text shown in headers and fits, e.g. "N". */
  unit: string
}

/** Names an expression can read besides other functions. */
export const BUILTIN_NAMES = ['t', 'x', 'y', 'vx', 'vy', 'v', 'ax', 'ay', 'a', 'px', 'py', 'p', 'K', 'U', 'E', 'm', 'g', 'frame']

export interface CompiledFunctions {
  /** Functions without errors, in an order where each comes after those it uses. */
  order: { fn: DataFunction; evaluate: Compiled }[]
  /** Error message per function id. */
  errors: Map<string, string>
}

export function validateName(name: string, others: DataFunction[]): string | null {
  if (!name) return 'Enter a name'
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) return 'Use letters, digits and _ only, starting with a letter'
  if (BUILTIN_NAMES.includes(name)) return `“${name}” is already a built-in variable`
  if (RESERVED_NAMES.has(name)) return `“${name}” is a function or constant name`
  if (others.some((f) => f.name === name)) return `There is already a function called “${name}”`
  return null
}

export function compileFunctions(fns: DataFunction[]): CompiledFunctions {
  const errors = new Map<string, string>()
  const parsed = new Map<string, { evaluate: Compiled; names: Set<string> }>()
  const byName = new Map<string, DataFunction>()

  for (const fn of fns) {
    const nameError = validateName(
      fn.name,
      fns.filter((f) => f.id !== fn.id),
    )
    if (nameError) {
      errors.set(fn.id, nameError)
      continue
    }
    byName.set(fn.name, fn)
  }
  for (const fn of fns) {
    if (errors.has(fn.id)) continue
    try {
      parsed.set(fn.id, parseExpression(fn.expression))
    } catch (e) {
      errors.set(fn.id, e instanceof ExprError ? `${e.message} (at ${e.pos + 1})` : String(e))
    }
  }
  for (const fn of fns) {
    const p = parsed.get(fn.id)
    if (!p) continue
    const unknown = [...p.names].filter((n) => !BUILTIN_NAMES.includes(n) && !byName.has(n))
    if (unknown.length) errors.set(fn.id, `Unknown variable${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}`)
  }

  // Depth-first ordering; a function in a cycle, or using one with an error, gets an error too.
  const order: CompiledFunctions['order'] = []
  const state = new Map<string, 'visiting' | 'done'>()
  function visit(fn: DataFunction, path: string[]): boolean {
    if (state.get(fn.id) === 'done') return !errors.has(fn.id)
    if (state.get(fn.id) === 'visiting') {
      const cycle = [...path.slice(path.indexOf(fn.name)), fn.name].join(' → ')
      for (const name of path.slice(path.indexOf(fn.name))) {
        const f = byName.get(name)!
        if (!errors.has(f.id)) errors.set(f.id, `Circular definition: ${cycle}`)
      }
      return false
    }
    if (errors.has(fn.id)) {
      state.set(fn.id, 'done')
      return false
    }
    state.set(fn.id, 'visiting')
    const p = parsed.get(fn.id)!
    let ok = true
    for (const name of p.names) {
      const dep = byName.get(name)
      if (!dep) continue
      if (!visit(dep, [...path, fn.name])) {
        ok = false
        if (!errors.has(fn.id)) errors.set(fn.id, `Uses ${dep.name}, which has an error`)
      }
    }
    state.set(fn.id, 'done')
    if (ok && !errors.has(fn.id)) order.push({ fn, evaluate: p.evaluate })
    return ok && !errors.has(fn.id)
  }
  for (const fn of fns) visit(fn, [])
  return { order, errors }
}

/** Adds each function's value to every row, under the function's name. */
export function applyFunctions<R extends { frame: number }>(
  rows: R[],
  compiled: CompiledFunctions,
  constants: { m: number; g: number | null },
): (R & Record<string, number | null>)[] {
  return rows.map((row) => {
    const out = { ...row } as R & Record<string, number | null>
    const lookup = (name: string): number | null => {
      if (name === 'm') return constants.m
      if (name === 'g') return constants.g
      const v = (out as Record<string, unknown>)[name]
      return typeof v === 'number' ? v : null
    }
    for (const { fn, evaluate } of compiled.order) {
      ;(out as Record<string, number | null>)[fn.name] = evaluate(lookup)
    }
    return out
  })
}
