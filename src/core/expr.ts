/**
 * A small, safe arithmetic language for user-defined data functions, e.g. `0.5*m*v^2` or
 * `atan2(vy, vx)`. Parsed into a closure; never evaluated as JavaScript.
 */

export type Lookup = (name: string) => number | null
export type Compiled = (lookup: Lookup) => number | null

export interface Parsed {
  evaluate: Compiled
  /** Variable names the expression reads. */
  names: Set<string>
}

export class ExprError extends Error {
  /** Character offset the error refers to. */
  pos: number
  constructor(message: string, pos: number) {
    super(message)
    this.pos = pos
  }
}

const FUNCTIONS: Record<string, { arity: number | [number, number]; fn: (...a: number[]) => number }> = {
  sin: { arity: 1, fn: Math.sin },
  cos: { arity: 1, fn: Math.cos },
  tan: { arity: 1, fn: Math.tan },
  asin: { arity: 1, fn: Math.asin },
  acos: { arity: 1, fn: Math.acos },
  atan: { arity: 1, fn: Math.atan },
  atan2: { arity: 2, fn: Math.atan2 },
  sinh: { arity: 1, fn: Math.sinh },
  cosh: { arity: 1, fn: Math.cosh },
  tanh: { arity: 1, fn: Math.tanh },
  sqrt: { arity: 1, fn: Math.sqrt },
  abs: { arity: 1, fn: Math.abs },
  exp: { arity: 1, fn: Math.exp },
  ln: { arity: 1, fn: Math.log },
  log: { arity: 1, fn: Math.log },
  log10: { arity: 1, fn: Math.log10 },
  floor: { arity: 1, fn: Math.floor },
  ceil: { arity: 1, fn: Math.ceil },
  round: { arity: 1, fn: Math.round },
  sign: { arity: 1, fn: Math.sign },
  pow: { arity: 2, fn: Math.pow },
  hypot: { arity: [1, 8], fn: Math.hypot },
  min: { arity: [1, 8], fn: Math.min },
  max: { arity: [1, 8], fn: Math.max },
}

const CONSTANTS: Record<string, number> = { pi: Math.PI, π: Math.PI, e: Math.E }

export const FUNCTION_NAMES = Object.keys(FUNCTIONS)
export const RESERVED_NAMES = new Set([...FUNCTION_NAMES, ...Object.keys(CONSTANTS)])

type Token =
  | { kind: 'num'; value: number; pos: number }
  | { kind: 'name'; value: string; pos: number }
  | { kind: 'op'; value: string; pos: number }
  | { kind: 'end'; pos: number }

function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))
    if (num) {
      tokens.push({ kind: 'num', value: Number(num[0]), pos: i })
      i += num[0].length
      continue
    }
    const name = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i))
    if (name) {
      tokens.push({ kind: 'name', value: name[0], pos: i })
      i += name[0].length
      continue
    }
    if (src.startsWith('**', i)) {
      tokens.push({ kind: 'op', value: '^', pos: i })
      i += 2
      continue
    }
    // Accept the typographic signs people paste from documents.
    const op = { '−': '-', '×': '*', '·': '*', '÷': '/' }[ch] ?? ch
    if ('+-*/^(),'.includes(op)) {
      tokens.push({ kind: 'op', value: op, pos: i })
      i++
      continue
    }
    throw new ExprError(`Unexpected “${ch}”`, i)
  }
  tokens.push({ kind: 'end', pos: src.length })
  return tokens
}

const finite = (v: number) => (Number.isFinite(v) ? v : null)

export function parseExpression(src: string): Parsed {
  if (!src.trim()) throw new ExprError('Enter an expression', 0)
  const tokens = tokenize(src)
  const names = new Set<string>()
  let i = 0
  const peek = () => tokens[i]
  const isOp = (v: string) => {
    const t = tokens[i]
    return t.kind === 'op' && t.value === v
  }
  const expect = (v: string) => {
    if (!isOp(v)) throw new ExprError(peek().kind === 'end' ? `Missing “${v}”` : `Expected “${v}”`, peek().pos)
    i++
  }

  // expr := term (('+' | '-') term)*
  function expr(): Compiled {
    let left = term()
    while (isOp('+') || isOp('-')) {
      const op = (tokens[i++] as { value: string }).value
      const a = left
      const b = term()
      left = (l) => {
        const x = a(l)
        const y = b(l)
        return x === null || y === null ? null : op === '+' ? x + y : x - y
      }
    }
    return left
  }

  // term := unary (('*' | '/') unary)*
  function term(): Compiled {
    let left = unary()
    while (isOp('*') || isOp('/')) {
      const op = (tokens[i++] as { value: string }).value
      const a = left
      const b = unary()
      left = (l) => {
        const x = a(l)
        const y = b(l)
        return x === null || y === null ? null : finite(op === '*' ? x * y : x / y)
      }
    }
    return left
  }

  // unary := ('-' | '+') unary | power
  function unary(): Compiled {
    if (isOp('-')) {
      i++
      const a = unary()
      return (l) => {
        const x = a(l)
        return x === null ? null : -x
      }
    }
    if (isOp('+')) {
      i++
      return unary()
    }
    return power()
  }

  // power := atom ('^' unary)?   — right-associative, binds tighter than unary minus on its left: -x^2 = -(x^2)
  function power(): Compiled {
    const base = atom()
    if (!isOp('^')) return base
    i++
    const exp = unary()
    return (l) => {
      const x = base(l)
      const y = exp(l)
      return x === null || y === null ? null : finite(x ** y)
    }
  }

  function atom(): Compiled {
    const t = peek()
    if (t.kind === 'num') {
      i++
      const v = t.value
      return () => v
    }
    if (t.kind === 'name') {
      i++
      if (isOp('(')) {
        const spec = FUNCTIONS[t.value]
        if (!spec) throw new ExprError(`Unknown function “${t.value}”`, t.pos)
        i++
        const args: Compiled[] = []
        if (!isOp(')')) {
          args.push(expr())
          while (isOp(',')) {
            i++
            args.push(expr())
          }
        }
        expect(')')
        const [lo, hi] = typeof spec.arity === 'number' ? [spec.arity, spec.arity] : spec.arity
        if (args.length < lo || args.length > hi) {
          const want = lo === hi ? `${lo}` : `${lo}–${hi}`
          throw new ExprError(`${t.value}() takes ${want} argument${hi === 1 ? '' : 's'}`, t.pos)
        }
        return (l) => {
          const values: number[] = []
          for (const a of args) {
            const v = a(l)
            if (v === null) return null
            values.push(v)
          }
          return finite(spec.fn(...values))
        }
      }
      if (t.value in CONSTANTS) {
        const v = CONSTANTS[t.value]
        return () => v
      }
      if (t.value in FUNCTIONS) throw new ExprError(`${t.value} is a function: write ${t.value}(…)`, t.pos)
      names.add(t.value)
      const name = t.value
      return (l) => l(name)
    }
    if (isOp('(')) {
      i++
      const inner = expr()
      expect(')')
      return inner
    }
    throw new ExprError(t.kind === 'end' ? 'Expression ends too early' : `Unexpected “${(t as { value: unknown }).value}”`, t.pos)
  }

  const evaluate = expr()
  if (peek().kind !== 'end') {
    const t = peek() as Exclude<Token, { kind: 'end' }>
    throw new ExprError(`Unexpected “${t.value}”`, t.pos)
  }
  return { evaluate, names }
}
