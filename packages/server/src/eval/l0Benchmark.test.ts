import { describe, expect, it } from 'vitest'
import {
  L0_BENCHMARK_RULES,
  buildL0BenchmarkCases,
  runL0Benchmark,
  type L0BenchmarkCase
} from './l0Benchmark'

const EXPECTED_RULES = [
  'contradiction',
  'ability',
  'item',
  'dead',
  'timeline',
  'foreshadow_payoff',
  'foreshadow_overdue'
]

describe('L0 evaluation harness', () => {
  it('builds a deterministic, uniquely identified benchmark covering every rule', () => {
    const first = buildL0BenchmarkCases()
    const second = buildL0BenchmarkCases()
    expect(first).toEqual(second)
    expect(first).toHaveLength(70)
    expect(new Set(first.map((testCase) => testCase.id)).size).toBe(70)
    expect(L0_BENCHMARK_RULES).toEqual(EXPECTED_RULES)
    for (const rule of EXPECTED_RULES) {
      const cases = first.filter((testCase) => testCase.rule === rule)
      expect(cases).toHaveLength(10)
      expect(cases.filter((testCase) => testCase.expectedKeys.length > 0)).toHaveLength(6)
      expect(cases.filter((testCase) => testCase.expectedKeys.length === 0)).toHaveLength(4)
    }
    for (const testCase of first) {
      expect(testCase.expectedKeys.length).toBeLessThanOrEqual(1)
      expect(testCase.description.length).toBeGreaterThan(0)
    }
  })

  it('reaches perfect recall and zero false positives across all rules', () => {
    const report = runL0Benchmark()
    expect(report).toEqual({
      totalCases: 70,
      defectCases: 42,
      detected: 42,
      recall: 1,
      controlCases: 28,
      falsePositives: 0,
      falsePositiveRate: 0,
      predictedPositives: 42,
      precision: 1,
      exactMatches: 70,
      exactRate: 1,
      rules: EXPECTED_RULES.map((rule) => ({
        rule,
        defectCases: 6,
        detected: 6,
        recall: 1,
        controlCases: 4,
        falsePositives: 0,
        falsePositiveRate: 0,
        exactMatches: 10,
        exactRate: 1
      }))
    })
    expect(runL0Benchmark()).toEqual(report)
  })

  it('computes recall, precision, and exact matches when a defect expectation is missed', () => {
    const cases = buildL0BenchmarkCases()
    const index = cases.findIndex((testCase) => testCase.expectedKeys.length > 0)
    const original = cases[index]
    if (original === undefined) throw new Error('expected a defect case')
    const mutated: L0BenchmarkCase[] = [...cases]
    mutated[index] = { ...original, expectedKeys: ['l0:never-matched'] }

    const report = runL0Benchmark(mutated)
    expect(report.detected).toBe(41)
    expect(report.recall).toBe(0.9762)
    expect(report.falsePositives).toBe(0)
    expect(report.predictedPositives).toBe(42)
    expect(report.precision).toBe(0.9762)
    expect(report.exactMatches).toBe(69)
    expect(report.exactRate).toBe(0.9857)
    const rule = report.rules.find((entry) => entry.rule === original.rule)
    expect(rule).toMatchObject({
      defectCases: 6,
      detected: 5,
      recall: 0.8333,
      exactMatches: 9,
      exactRate: 0.9
    })
  })

  it('counts unexpected issues on clean controls as false positives', () => {
    const cases = buildL0BenchmarkCases()
    const controlIndex = cases.findIndex((testCase) => testCase.expectedKeys.length === 0)
    const defectIndex = cases.findIndex((testCase) => testCase.expectedKeys.length > 0)
    const control = cases[controlIndex]
    const defect = cases[defectIndex]
    if (control === undefined || defect === undefined) throw new Error('expected benchmark cases')
    const mutated: L0BenchmarkCase[] = [...cases]
    mutated[controlIndex] = { ...control, input: defect.input }

    const report = runL0Benchmark(mutated)
    expect(report.detected).toBe(42)
    expect(report.controlCases).toBe(28)
    expect(report.falsePositives).toBe(1)
    expect(report.falsePositiveRate).toBe(0.0357)
    expect(report.predictedPositives).toBe(43)
    expect(report.precision).toBe(0.9767)
    expect(report.exactMatches).toBe(69)
    const controlRule = report.rules.find((entry) => entry.rule === control.rule)
    expect(controlRule).toMatchObject({
      falsePositives: 1,
      falsePositiveRate: 0.25,
      exactMatches: 9,
      exactRate: 0.9
    })
  })
})
