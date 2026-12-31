import {describe, expect, it} from 'vitest'
import {
	applySectionOrder,
	capGanttViewConfiguration,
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

describe('applySectionOrder', () => {
	const withOrder = (section_order: number[]): GanttViewConfiguration => ({...DEFAULTS, section_order})

	it('moves a section among visible keys only', () => {
		// 1 2 3 on screen, 3 dragged above 2
		expect(applySectionOrder(withOrder([1, 2, 3]), [1, 3, 2], 3).section_order).toEqual([1, 3, 2])
	})

	it('writes the visible order when nothing was stored yet', () => {
		expect(applySectionOrder(DEFAULTS, [2, 1, 3], 2).section_order).toEqual([2, 1, 3])
		expect(applySectionOrder(DEFAULTS, [3, 1, 2], 3).section_order).toEqual([3, 1, 2])
	})

	it('adds visible keys the stored order lacks after the stored ones, in screen order', () => {
		// 5 and 6 are on screen but unlisted; 6 is dragged to the front of 5
		expect(applySectionOrder(withOrder([1]), [1, 6, 5], 6).section_order).toEqual([1, 6, 5])
	})

	it('keeps a hidden key between two visible ones between them', () => {
		// stored 1 [9] 2 3; 9 is not on screen. 3 dragged to the first place.
		expect(applySectionOrder(withOrder([1, 9, 2, 3]), [3, 1, 2], 3).section_order).toEqual([3, 1, 9, 2])
		// 1 dragged to the end: after 3, the hidden key stays between 2 and the rest
		expect(applySectionOrder(withOrder([1, 9, 2, 3]), [2, 3, 1], 1).section_order).toEqual([9, 2, 3, 1])
		// 2 dragged above 1: the hidden key keeps its distance to 1's neighbours
		expect(applySectionOrder(withOrder([1, 9, 2, 3]), [2, 1, 3], 2).section_order).toEqual([2, 1, 9, 3])
	})

	it('puts the dragged key directly before the key that follows it', () => {
		// 3 is dropped above 2; hidden 9 sits before 2 and stays before the dragged key
		expect(applySectionOrder(withOrder([1, 9, 2, 3]), [1, 3, 2], 3).section_order).toEqual([1, 9, 3, 2])
	})

	it('puts the dragged key directly after the key that precedes it when it is last', () => {
		// 1 is dropped below 3; hidden 8 sits after 3 and ends up behind the dragged key
		expect(applySectionOrder(withOrder([1, 2, 3, 8]), [2, 3, 1], 1).section_order).toEqual([2, 3, 1, 8])
	})

	it('moves to the first place', () => {
		expect(applySectionOrder(withOrder([1, 2, 3]), [3, 1, 2], 3).section_order).toEqual([3, 1, 2])
	})

	it('moves to the last place', () => {
		expect(applySectionOrder(withOrder([1, 2, 3]), [2, 3, 1], 1).section_order).toEqual([2, 3, 1])
	})

	it('handles the no-label key', () => {
		expect(applySectionOrder(withOrder([]), [NO_LABEL_SECTION, 4, 5], NO_LABEL_SECTION).section_order).toEqual([0, 4, 5])
	})

	it('leaves a single section where it is', () => {
		expect(applySectionOrder(withOrder([1, 7, 2]), [7], 7).section_order).toEqual([1, 7, 2])
		expect(applySectionOrder(DEFAULTS, [7], 7).section_order).toEqual([7])
	})

	it('keeps everything else and does not change its input', () => {
		const config: GanttViewConfiguration = {
			group_by: 'label',
			row_order: 'manual',
			section_order: [1, 2],
			collapsed_sections: [2],
			collapsed_tasks: [10],
		}
		const copy = structuredClone(config)
		const next = applySectionOrder(config, [2, 1], 2)
		expect(next).toEqual({...config, section_order: [2, 1]})
		expect(config).toEqual(copy)
		expect(next.collapsed_tasks).not.toBe(config.collapsed_tasks)
	})
})

describe('capGanttViewConfiguration', () => {
	const range = (from: number, count: number) => Array.from({length: count}, (_, index) => from + index)

	it('leaves a small configuration as it is', () => {
		const config: GanttViewConfiguration = {...DEFAULTS, section_order: [1, 2], collapsed_tasks: [3]}
		expect(capGanttViewConfiguration(config)).toEqual(config)
	})

	it('keeps exactly 900 entries', () => {
		const config: GanttViewConfiguration = {...DEFAULTS, collapsed_tasks: range(1, 900)}
		expect(capGanttViewConfiguration(config).collapsed_tasks).toEqual(range(1, 900))
	})

	it('keeps the newest 900 entries of each list', () => {
		const config: GanttViewConfiguration = {
			...DEFAULTS,
			group_by: 'label',
			section_order: range(1, 1000),
			collapsed_sections: range(1, 901),
			collapsed_tasks: range(1, 1200),
		}
		const capped = capGanttViewConfiguration(config)
		expect(capped.section_order).toEqual(range(101, 900))
		expect(capped.collapsed_sections).toEqual(range(2, 900))
		expect(capped.collapsed_tasks).toEqual(range(301, 900))
		expect(capped.group_by).toBe('label')
		expect(config.collapsed_tasks).toHaveLength(1200)
	})
})
