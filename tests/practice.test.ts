import { it, expect } from 'vitest'
import { practiceKeys, practiceWindow } from '../src/components/Practice'
import { pianoWindow, pianoStep } from '../src/analysis/windows'
import { recognitionDefaults, usesPiano } from '../src/services/recognition'

it('places black keys between white keys and reaches the contact line at the onset', () => {
  const { keys, whites } = practiceKeys([], 'piano')
  expect(whites).toBe(52)
  expect(keys[1].black).toBe(true)
  expect(keys[1].center).toBeCloseTo((keys[0].center + keys[2].center) / 2)
  expect(practiceWindow(2, 3, 1, 4)).toMatchObject({ bottom: 0.75, active: false })
  expect(practiceWindow(2, 3, 2, 4)).toMatchObject({ bottom: 1, active: true })
  expect(practiceWindow(2, 3, 3, 4)).toBeUndefined()
})
it('uses piano weights for auto and piano only, with an explicit override', () => {
  const installed = { ...recognitionDefaults, hasPiano: true }
  expect(usesPiano(recognitionDefaults)).toBe(false)
  expect(usesPiano(installed)).toBe(true)
  expect(usesPiano({ ...installed, mode: 'piano' })).toBe(true)
  expect(usesPiano({ ...installed, mode: 'electric' })).toBe(false)
  expect(usesPiano({ ...installed, preferPiano: false })).toBe(false)
})
it('pads edges and includes context across eight second windows', () => {
  const samples = new Float32Array(pianoStep + 1)
  samples[0] = 1
  samples[pianoStep] = 0.5
  const a = pianoWindow(samples, 0),
    b = pianoWindow(samples, pianoStep)
  expect(a.length).toBe(160000)
  expect(a[0]).toBe(0)
  expect(a[16000]).toBe(1)
  expect(a[144000]).toBe(0.5)
  expect(b[16000]).toBe(0.5)
  expect(b[16001]).toBe(0)
})
