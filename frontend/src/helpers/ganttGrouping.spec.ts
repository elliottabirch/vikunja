import {describe, expect, it} from 'vitest'
import {buildGanttSections, sectionKeyForTask, visibleSectionOrder} from './ganttGrouping'
import {NO_LABEL_SECTION} from './ganttViewConfiguration'
import type {Label, Task as ITask} from '@/client/generated'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'

function makeLabel(id: number, title: string, hexColor = 'ff0000'): Label {
	return {id, title, hex_color: hexColor}
}

function makeTask(id: number, labels: Label[] = [], overrides: Partial<ITask> = {}): TaskResponse {
	return normalizeTask({
		id,
		title: `Task ${id}`,
		start_date: new Date('2026-03-01').toISOString(),
		end_date: new Date('2026-03-10').toISOString(),
		done: false,
		labels,
		related_tasks: {},
		...overrides,
	})
}

function toMap(tasks: TaskResponse[]): Map<number, TaskResponse> {
	return new Map(tasks.map(task => [task.id, task]))
}

// Links parent and child in both directions, as the API returns them.
function link(parent: TaskResponse, child: TaskResponse) {
	parent.related_tasks.subtask = [...(parent.related_tasks.subtask ?? []), child]
	child.related_tasks.parenttask = [...(child.related_tasks.parenttask ?? []), parent]
}

const KITCHEN = makeLabel(1, 'Kitchen')
const BATH = makeLabel(2, 'bath')
const ELECTRIC = makeLabel(3, 'Electrical')
const EXTERIOR = makeLabel(4, 'Exterior')
const PERMITS = makeLabel(5, 'Permits')

describe('sectionKeyForTask', () => {
	const titles = new Map([[1, 'Kitchen'], [2, 'bath'], [3, 'Electrical']])

	it('returns the no-label key for a task without labels', () => {
		expect(sectionKeyForTask(makeTask(1), [], titles)).toBe(NO_LABEL_SECTION)
	})

	it('returns the only label', () => {
		expect(sectionKeyForTask(makeTask(1, [BATH]), [], titles)).toBe(2)
	})

	it('picks the label that comes first in section_order', () => {
		const task = makeTask(1, [KITCHEN, BATH, ELECTRIC])
		expect(sectionKeyForTask(task, [3, 1], titles)).toBe(3)
		expect(sectionKeyForTask(task, [1, 3], titles)).toBe(1)
	})

	it('puts labels listed in section_order before labels that are not listed', () => {
		const task = makeTask(1, [BATH, ELECTRIC])
		expect(sectionKeyForTask(task, [3], titles)).toBe(3)
	})

	it('orders unlisted labels by title, case-insensitive', () => {
		// "bath" < "Electrical" < "Kitchen" when case is ignored
		const task = makeTask(1, [KITCHEN, ELECTRIC, BATH])
		expect(sectionKeyForTask(task, [], titles)).toBe(2)
	})

	it('breaks title ties by id', () => {
		const a = makeLabel(7, 'Same')
		const b = makeLabel(6, 'same')
		expect(sectionKeyForTask(makeTask(1, [a, b]), [], new Map([[7, 'Same'], [6, 'same']]))).toBe(6)
	})

	it('falls back to the title on the task when the map lacks it', () => {
		const task = makeTask(1, [KITCHEN, BATH])
		expect(sectionKeyForTask(task, [], new Map())).toBe(2)
	})

	it('ignores 0 in section_order', () => {
		expect(sectionKeyForTask(makeTask(1, [KITCHEN]), [0, 1], titles)).toBe(1)
		expect(sectionKeyForTask(makeTask(2), [1, 0], titles)).toBe(NO_LABEL_SECTION)
	})
})

describe('buildGanttSections', () => {
	function board() {
		const tasks = [
			makeTask(1, [KITCHEN]),
			makeTask(2, [BATH]),
			makeTask(3),
			makeTask(4, [ELECTRIC]),
			makeTask(5, [EXTERIOR]),
			makeTask(6, [PERMITS]),
			makeTask(7, [KITCHEN, ELECTRIC]), // two labels
			makeTask(8),
			makeTask(9, [BATH]),
		]
		// parent 4 (Electrical) has a subtask 10 labelled Permits
		const parent = tasks[3]
		const child = makeTask(10, [PERMITS])
		link(parent, child)
		tasks.push(child)
		return toMap(tasks)
	}

	it('returns no sections for empty input', () => {
		expect(buildGanttSections(new Map(), [])).toEqual([])
		expect(buildGanttSections(new Map(), [1, 2, 0])).toEqual([])
	})

	it('groups the board: labels by title, no-label section last', () => {
		const sections = buildGanttSections(board(), [])
		// bath, Electrical, Exterior, Kitchen, Permits, then no label
		expect(visibleSectionOrder(sections)).toEqual([2, 3, 4, 1, 5, NO_LABEL_SECTION])
		const byKey = new Map(sections.map(section => [section.key, section]))
		expect(byKey.get(2)!.taskIds).toEqual([2, 9])
		expect(byKey.get(1)!.taskIds).toEqual([1]) // task 7 (Kitchen, Electrical) goes to Electrical by title
		expect(byKey.get(3)!.taskIds).toEqual([4, 7, 10])
		expect(byKey.get(4)!.taskIds).toEqual([5])
		expect(byKey.get(5)!.taskIds).toEqual([6])
		expect(byKey.get(NO_LABEL_SECTION)!.taskIds).toEqual([3, 8])
	})

	it('a task with two labels sits in the one that comes first in section_order', () => {
		const sections = buildGanttSections(board(), [1, 3])
		const byKey = new Map(sections.map(section => [section.key, section]))
		expect(byKey.get(1)!.taskIds).toEqual([1, 7])
		expect(byKey.get(3)!.taskIds).toEqual([4, 10])
	})

	it('keeps a parent and its subtask together even when their labels differ', () => {
		const sections = buildGanttSections(board(), [])
		const holding = sections.filter(section => section.taskIds.includes(10))
		expect(holding).toHaveLength(1)
		expect(holding[0].key).toBe(3)
		expect(holding[0].taskIds).toContain(4)
		expect(holding[0].rootTaskIds).toEqual([4, 7])
		// Permits has only task 6 as its own top-level task: the subtask did not create a second entry
		expect(sections.find(section => section.key === 5)!.taskIds).toEqual([6])
	})

	it('creates no section for a label only carried by a subtask whose parent is elsewhere', () => {
		const parent = makeTask(1, [KITCHEN])
		const child = makeTask(2, [PERMITS])
		link(parent, child)
		const sections = buildGanttSections(toMap([parent, child]), [])
		expect(visibleSectionOrder(sections)).toEqual([1])
		expect(sections[0].taskIds).toEqual([1, 2])
		expect(sections[0].rootTaskIds).toEqual([1])
	})

	it('follows section_order, ignoring ids no task has', () => {
		const sections = buildGanttSections(board(), [99, 5, 4, 77, 1])
		// listed and present: 5, 4, 1; then the rest by title (bath, Electrical), then no label
		expect(visibleSectionOrder(sections)).toEqual([5, 4, 1, 2, 3, NO_LABEL_SECTION])
	})

	it('puts the no-label section where 0 is in section_order', () => {
		expect(visibleSectionOrder(buildGanttSections(board(), [0]))).toEqual([NO_LABEL_SECTION, 2, 3, 4, 1, 5])
		expect(visibleSectionOrder(buildGanttSections(board(), [3, 0, 5]))).toEqual([3, NO_LABEL_SECTION, 5, 2, 4, 1])
	})

	it('has no no-label section when every top-level task has a label', () => {
		const sections = buildGanttSections(toMap([makeTask(1, [KITCHEN]), makeTask(2, [BATH])]), [0])
		expect(visibleSectionOrder(sections)).toEqual([2, 1])
	})

	it('carries title and color of the label, and empty values for the no-label section', () => {
		const sections = buildGanttSections(board(), [])
		const bath = sections.find(section => section.key === 2)!
		expect(bath.title).toBe('bath')
		expect(bath.hexColor).toBe('ff0000')
		const none = sections.find(section => section.key === NO_LABEL_SECTION)!
		expect(none.title).toBe('')
		expect(none.hexColor).toBe('')
	})

	it('keeps tasks in input order inside a section', () => {
		const tasks = toMap([makeTask(30, [KITCHEN]), makeTask(10, [KITCHEN]), makeTask(20, [KITCHEN])])
		const [section] = buildGanttSections(tasks, [])
		expect(section.taskIds).toEqual([30, 10, 20])
		expect(section.rootTaskIds).toEqual([30, 10, 20])
	})

	it('does not mutate its inputs', () => {
		const tasks = board()
		const order = [3, 0]
		buildGanttSections(tasks, order)
		expect(order).toEqual([3, 0])
		expect([...tasks.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
	})

	it('survives a parent/child cycle and loses no task', () => {
		const a = makeTask(1, [KITCHEN])
		const b = makeTask(2, [BATH])
		link(a, b)
		link(b, a)
		const c = makeTask(3)
		const sections = buildGanttSections(toMap([a, b, c]), [])
		const all = sections.flatMap(section => section.taskIds).sort()
		expect(all).toEqual([1, 2, 3])
	})

	it('survives a three-task cycle with a tail', () => {
		const a = makeTask(1, [KITCHEN])
		const b = makeTask(2)
		const c = makeTask(3, [BATH])
		const d = makeTask(4, [ELECTRIC])
		link(a, b)
		link(b, c)
		link(c, a)
		link(c, d)
		const sections = buildGanttSections(toMap([a, b, c, d]), [])
		expect(sections.flatMap(section => section.taskIds).sort()).toEqual([1, 2, 3, 4])
	})

	it('treats an orphan whose parent is not loaded as a top-level task', () => {
		const orphan = makeTask(5, [BATH])
		orphan.related_tasks.parenttask = [makeTask(99, [KITCHEN])]
		const sections = buildGanttSections(toMap([orphan]), [])
		expect(visibleSectionOrder(sections)).toEqual([2])
		expect(sections[0].rootTaskIds).toEqual([5])
	})

	it('puts every one of 200 generated tasks in exactly one section', () => {
		const labels = [KITCHEN, BATH, ELECTRIC, EXTERIOR, PERMITS]
		// deterministic pseudo-random sequence
		let seed = 12345
		const random = () => {
			seed = (seed * 1103515245 + 12345) % 2147483648
			return seed / 2147483648
		}
		const tasks: TaskResponse[] = []
		for (let id = 1; id <= 200; id++) {
			const count = Math.floor(random() * 3) // 0, 1 or 2 labels
			const chosen = new Set<Label>()
			for (let i = 0; i < count; i++) {
				chosen.add(labels[Math.floor(random() * labels.length)])
			}
			tasks.push(makeTask(id, [...chosen]))
		}
		// random parent links, cycles included
		for (let i = 0; i < 120; i++) {
			const parent = tasks[Math.floor(random() * tasks.length)]
			const child = tasks[Math.floor(random() * tasks.length)]
			if (parent !== child) {
				link(parent, child)
			}
		}

		for (const order of [[], [3, 0, 1], [0, 5, 4, 3, 2, 1]]) {
			const sections = buildGanttSections(toMap(tasks), order)
			const seen = new Map<number, number>()
			for (const section of sections) {
				expect(section.taskIds.length).toBeGreaterThan(0)
				for (const id of section.taskIds) {
					seen.set(id, (seen.get(id) ?? 0) + 1)
				}
				for (const rootId of section.rootTaskIds) {
					expect(section.taskIds).toContain(rootId)
				}
			}
			expect(seen.size).toBe(200)
			expect([...seen.values()].every(count => count === 1)).toBe(true)
			expect(new Set(visibleSectionOrder(sections)).size).toBe(sections.length)
		}
	})
})

describe('visibleSectionOrder', () => {
	it('lists the keys in order', () => {
		expect(visibleSectionOrder([])).toEqual([])
		expect(visibleSectionOrder([
			{key: 3, title: 'a', hexColor: '', taskIds: [1], rootTaskIds: [1]},
			{key: 0, title: '', hexColor: '', taskIds: [2], rootTaskIds: [2]},
		])).toEqual([3, 0])
	})
})
