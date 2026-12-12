import { describe, expect, it } from 'vitest'
import { ExprError, parseExpression } from './expr'
import { applyFunctions, compileFunctions, type DataFunction } from './functions'

const run = (src: string, vars: Record<string, number | null> = {}) =>
  parseExpression(src).evaluate((n) => (n in vars ? vars[n] : null))

describe('expressions', () => {
  it('follows the usual precedence', () => {
    expect(run('1 + 2 * 3')).toBe(7)
    expect(run('(1 + 2) * 3')).toBe(9)
    expect(run('2^3^2')).toBe(512)
    expect(run('-2^2')).toBe(-4)
    expect(run('2 ** 3')).toBe(8)
    expect(run('10 / 4 - 1')).toBe(1.5)
    expect(run('2 · 3 − 1')).toBe(5)
    expect(run('1.5e3 + .5')).toBe(1500.5)
  })

  it('reads variables, constants and functions', () => {
    expect(run('0.5 * m * v^2', { m: 2, v: 3 })).toBe(9)
    expect(run('atan2(vy, vx)', { vx: 1, vy: 1 })).toBeCloseTo(Math.PI / 4)
    expect(run('sqrt(x^2 + y^2)', { x: 3, y: 4 })).toBe(5)
    expect(run('max(1, x, 3)', { x: 7 })).toBe(7)
    expect(run('2 * pi')).toBeCloseTo(2 * Math.PI)
    expect(run('ln(e)')).toBe(1)
    expect([...parseExpression('a*b + sin(a)').names].sort()).toEqual(['a', 'b'])
  })

  it('gives null for missing values and non-finite results', () => {
    expect(run('x + 1', { x: null })).toBeNull()
    expect(run('1 / x', { x: 0 })).toBeNull()
    expect(run('sqrt(-1)')).toBeNull()
  })

  it('reports errors with a position', () => {
    const err = (src: string) => {
      try {
        parseExpression(src)
      } catch (e) {
        return e instanceof ExprError ? [e.message, e.pos] : null
      }
      return null
    }
    expect(err('1 +')).toEqual(['Expression ends too early', 3])
    expect(err('(1 + 2')).toEqual(['Missing “)”', 6])
    expect(err('foo(1)')).toEqual(['Unknown function “foo”', 0])
    expect(err('atan2(1)')![0]).toBe('atan2() takes 2 arguments')
    expect(err('sin + 1')![0]).toBe('sin is a function: write sin(…)')
    expect(err('2 $ 3')).toEqual(['Unexpected “$”', 2])
    expect(err('1 2')).toEqual(['Unexpected “2”', 2])
    expect(err('')![0]).toBe('Enter an expression')
  })
})

describe('data functions', () => {
  const fn = (name: string, expression: string): DataFunction => ({ id: name, name, expression, unit: '' })

  it('evaluates in dependency order, with m and g', () => {
    const compiled = compileFunctions([fn('W', 'F * x'), fn('F', 'm * a'), fn('h', 'U / (m * g)')])
    expect(compiled.errors.size).toBe(0)
    expect(compiled.order.map((o) => o.fn.name)).toEqual(['F', 'W', 'h'])
    const [row] = applyFunctions([{ frame: 0, x: 2, a: 3, U: 19.62 }], compiled, { m: 2, g: 9.81 })
    expect(row.F).toBe(6)
    expect(row.W).toBe(12)
    expect(row.h).toBeCloseTo(1, 9)
  })

  it('flags bad names, unknown variables, cycles and their dependants', () => {
    const { errors, order } = compileFunctions([
      fn('A', 'B + 1'),
      fn('B', 'A + 1'),
      fn('C', 'A * 2'),
      fn('D', 'nope + 1'),
      fn('vx', '1'),
      fn('sin', '1'),
      fn('2x', '1'),
      fn('ok', 't * 2'),
    ])
    expect(errors.get('A')).toBe('Circular definition: A → B → A')
    expect(errors.get('B')).toBe('Circular definition: A → B → A')
    expect(errors.get('C')).toBe('Uses A, which has an error')
    expect(errors.get('D')).toBe('Unknown variable nope')
    expect(errors.get('vx')).toBe('“vx” is already a built-in variable')
    expect(errors.get('sin')).toBe('“sin” is a function or constant name')
    expect(errors.get('2x')).toMatch(/starting with a letter/)
    expect(order.map((o) => o.fn.name)).toEqual(['ok'])
  })

  it('reports duplicate names', () => {
    const { errors } = compileFunctions([{ ...fn('F', '1'), id: '1' }, { ...fn('F', '2'), id: '2' }])
    expect(errors.get('1')).toBe('There is already a function called “F”')
  })
})
