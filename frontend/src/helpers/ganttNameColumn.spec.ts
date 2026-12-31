import {describe, expect, it} from 'vitest'
import {nameColumnWidth} from './ganttNameColumn'

describe('nameColumnWidth', () => {
	it('is 28% of the chart width, rounded, between the bounds', () => {
		expect(nameColumnWidth(600)).toBe(168)
		expect(nameColumnWidth(360)).toBe(101)
		expect(nameColumnWidth(800)).toBe(224)
	})

	it('does not go below 96 px on a narrow chart', () => {
		expect(nameColumnWidth(300)).toBe(96)
		expect(nameColumnWidth(0)).toBe(96)
	})

	it('does not go above 240 px on a wide chart', () => {
		expect(nameColumnWidth(1200)).toBe(240)
		expect(nameColumnWidth(4000)).toBe(240)
	})

	it('reaches the bounds exactly', () => {
		expect(nameColumnWidth(343)).toBe(96)
		expect(nameColumnWidth(857)).toBe(240)
	})
})
