import {describe, expect, it} from 'vitest'
import {
	defaultGanttViewConfiguration,
	ganttViewConfigurationsEqual,
	moveSection,
	normalizeGanttViewConfiguration,
	NO_LABEL_SECTION,
	pruneGanttViewConfiguration,
	setGroupBy,
	setRowOrder,
	toggleCollapsedSection,
	toggleCollapsedTask,
	type GanttViewConfiguration,
} from './ganttViewConfiguration'

const DEFAULTS: GanttViewConfiguration = {
	group_by: 'none',
	row_order: 'start_date',
	section_order: [],
	collapsed_sections: [],
	collapsed_tasks: [],
}

describe('normalizeGanttViewConfiguration', () => {
	it('returns the defaults for null and undefined', () => {
		expect(normalizeGanttViewConfiguration(null)).toEqual(DEFAULTS)
		expect(normalizeGanttViewConfiguration(undefined)).toEqual(DEFAULTS)
	})

	it('returns the defaults for garbage', () => {
		for (const garbage of ['text', 42, true, [], [1, 2], () => 1]) {
			expect(normalizeGanttViewConfiguration(garbage)).toEqual(DEFAULTS)
		}
		expect(normalizeGanttViewConfiguration({
			group_by: 'assignee',
			row_order: 7,
			section_order: 'x',
			collapsed_sections: {a: 1},
			collapsed_tasks: null,
		})).toEqual(DEFAULTS)
	})

	it('keeps valid values', () => {
		const raw = {
			group_by: 'label',
			row_order: 'manual',
			section_order: [3, 0, 5],
			collapsed_sections: [5],
			collapsed_tasks: [10, 11],
		}
		expect(normalizeGanttViewConfiguration(raw)).toEqual(raw)
	})

	it('fills in missing fields', () => {
		expect(normalizeGanttViewConfiguration({group_by: 'label'})).toEqual({...DEFAULTS, group_by: 'label'})
	})

	it('keeps only finite integers, without duplicates, order kept', () => {
		const result = normalizeGanttViewConfiguration({
			section_order: [4, 'a', 4, 1.5, NaN, Infinity, -Infinity, null, 2, 0, 2],
			collapsed_tasks: [9, 9, 8, '7'],
		})
		expect(result.section_order).toEqual([4, 2, 0])
		expect(result.collapsed_tasks).toEqual([9, 8])
	})

	it('returns a fresh object each time', () => {
		expect(normalizeGanttViewConfiguration(null)).not.toBe(normalizeGanttViewConfiguration(null))
		expect(defaultGanttViewConfiguration()).toEqual(DEFAULTS)
	})
})

describe('updaters', () => {
	const base: GanttViewConfiguration = {
		group_by: 'label',
		row_order: 'manual',
		section_order: [3, 5, 0],
		collapsed_sections: [5],
		collapsed_tasks: [10],
	}

	it('setGroupBy changes only group_by and does not mutate', () => {
		const frozen = structuredClone(base)
		const next = setGroupBy(base, 'none')
		expect(next).toEqual({...base, group_by: 'none'})
		expect(base).toEqual(frozen)
		expect(next).not.toBe(base)
		expect(next.section_order).not.toBe(base.section_order)
	})

	it('setRowOrder changes only row_order and does not mutate', () => {
		const frozen = structuredClone(base)
		const next = setRowOrder(base, 'start_date')
		expect(next).toEqual({...base, row_order: 'start_date'})
		expect(base).toEqual(frozen)
	})

	it('toggleCollapsedSection adds and removes, and twice returns to the start', () => {
		const frozen = structuredClone(base)
		const added = toggleCollapsedSection(base, NO_LABEL_SECTION)
		expect(added.collapsed_sections).toEqual([5, 0])
		const removed = toggleCollapsedSection(added, NO_LABEL_SECTION)
		expect(removed).toEqual(base)
		expect(base).toEqual(frozen)
		expect(toggleCollapsedSection(base, 5).collapsed_sections).toEqual([])
	})

	it('toggleCollapsedTask adds and removes, and twice returns to the start', () => {
		const frozen = structuredClone(base)
		const added = toggleCollapsedTask(base, 20)
		expect(added.collapsed_tasks).toEqual([10, 20])
		expect(toggleCollapsedTask(added, 20)).toEqual(base)
		expect(toggleCollapsedTask(base, 10).collapsed_tasks).toEqual([])
		expect(base).toEqual(frozen)
	})

	it('toggling a section does not touch collapsed tasks and the reverse', () => {
		expect(toggleCollapsedSection(base, 9).collapsed_tasks).toEqual(base.collapsed_tasks)
		expect(toggleCollapsedTask(base, 9).collapsed_sections).toEqual(base.collapsed_sections)
	})
})

describe('moveSection', () => {
	const config = {...DEFAULTS, group_by: 'label' as const, section_order: [99]}

	it('writes the visible order and moves first to last', () => {
		const frozen = structuredClone(config)
		const next = moveSection(config, [1, 2, 3, 4], 0, 3)
		expect(next.section_order).toEqual([2, 3, 4, 1])
		expect(config).toEqual(frozen)
	})

	it('moves last to first', () => {
		expect(moveSection(config, [1, 2, 3, 4], 3, 0).section_order).toEqual([4, 1, 2, 3])
	})

	it('same index writes the visible order unchanged', () => {
		expect(moveSection(config, [1, 0, 3], 1, 1).section_order).toEqual([1, 0, 3])
	})

	it('moves a middle entry and keeps the other fields', () => {
		const withOthers = {...config, collapsed_sections: [2], collapsed_tasks: [7]}
		const next = moveSection(withOthers, [1, 2, 3], 1, 2)
		expect(next.section_order).toEqual([1, 3, 2])
		expect(next.collapsed_sections).toEqual([2])
		expect(next.collapsed_tasks).toEqual([7])
		expect(next.group_by).toBe('label')
	})

	it('an index out of range leaves the visible order', () => {
		expect(moveSection(config, [1, 2, 3], -1, 1).section_order).toEqual([1, 2, 3])
		expect(moveSection(config, [1, 2, 3], 0, 3).section_order).toEqual([1, 2, 3])
		expect(moveSection(config, [], 0, 0).section_order).toEqual([])
	})
})

describe('pruneGanttViewConfiguration', () => {
	it('drops ids that no longer exist and keeps the order of the rest', () => {
		const config: GanttViewConfiguration = {
			group_by: 'label',
			row_order: 'manual',
			section_order: [4, 9, 0, 2],
			collapsed_sections: [9, 2],
			collapsed_tasks: [100, 101, 102],
		}
		const frozen = structuredClone(config)
		const next = pruneGanttViewConfiguration(config, [0, 2, 4], [101])
		expect(next).toEqual({
			group_by: 'label',
			row_order: 'manual',
			section_order: [4, 0, 2],
			collapsed_sections: [2],
			collapsed_tasks: [101],
		})
		expect(config).toEqual(frozen)
	})

	it('empties the lists when nothing is known', () => {
		const config = {...DEFAULTS, section_order: [1], collapsed_sections: [1], collapsed_tasks: [1]}
		const next = pruneGanttViewConfiguration(config, [], [])
		expect(next.section_order).toEqual([])
		expect(next.collapsed_sections).toEqual([])
		expect(next.collapsed_tasks).toEqual([])
	})
})

describe('ganttViewConfigurationsEqual', () => {
	const base: GanttViewConfiguration = {
		group_by: 'label',
		row_order: 'manual',
		section_order: [1, 2],
		collapsed_sections: [1, 2],
		collapsed_tasks: [5, 6],
	}

	it('is true for equal content', () => {
		expect(ganttViewConfigurationsEqual(base, structuredClone(base))).toBe(true)
	})

	it('is false when a scalar or section_order differs', () => {
		expect(ganttViewConfigurationsEqual(base, setGroupBy(base, 'none'))).toBe(false)
		expect(ganttViewConfigurationsEqual(base, setRowOrder(base, 'start_date'))).toBe(false)
		expect(ganttViewConfigurationsEqual(base, {...base, section_order: [2, 1]})).toBe(false)
		expect(ganttViewConfigurationsEqual(base, {...base, section_order: [1]})).toBe(false)
	})

	it('ignores the order inside the two collapsed lists', () => {
		expect(ganttViewConfigurationsEqual(base, {...base, collapsed_sections: [2, 1], collapsed_tasks: [6, 5]})).toBe(true)
		expect(ganttViewConfigurationsEqual(base, {...base, collapsed_tasks: [5]})).toBe(false)
	})
})
