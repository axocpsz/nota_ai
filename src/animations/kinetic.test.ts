import { expect, test } from 'vitest'
import { rowShift } from './kinetic'

test('the outside rows travel left, the middle travels right and all wrap seamlessly', () => {
  expect([0, 1, 2].map((row) => rowShift(row, 3040))).toEqual([333, -333, 333])
  expect(rowShift(0, 6080)).toBe(0)
  expect(rowShift(1, 7104)).toBe(rowShift(1, 1024))
})
