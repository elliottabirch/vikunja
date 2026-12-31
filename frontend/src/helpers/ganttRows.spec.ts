import {describe, expect, it} from 'vitest'
import {buildGanttRows, sectionOrderAfterDrop, taskDropSlotRange, toReorderRows, type GanttChartRow} from './ganttRows'
import {getRowReorder} from './ganttRowReorder'
import {defaultGanttViewConfiguration, NO_LABEL_SECTION, type GanttViewConfiguration} from './ganttViewConfiguration'
import type {Label, Task as ITask} from '@/client/generated'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'

function makeLabel(id: number, title: string): Label {
	return {id, title, hex_color: 'ff0000'}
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
		position: id * 100,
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

function config(overrides: Partial<GanttViewConfiguration> = {}): GanttViewConfiguration {
	return {...defaultGanttViewConfiguration(), ...overrides}
}

const showAll = () => true

const KITCHEN = makeLabel(1, 'Kitchen')
const BATH = makeLabel(2, 'Bath')

function ids(rows: GanttChartRow[]): string[] {
	return rows.map(row => row.id)
}

// Kitchen: 1, 2 (2 has subtasks 3 and 4); Bath: 5; no label: 6
function board() {
	const tasks = [
		makeTask(1, [KITCHEN]),
		makeTask(2, [KITCHEN]),
		makeTask(3, [KITCHEN]),
		makeTask(4, [KITCHEN]),
		makeTask(5, [BATH]),
		makeTask(6),
	]
	link(tasks[1], tasks[2])
	link(tasks[1], tasks[3])
	return toMap(tasks)
}

describe('buildGanttRows without grouping', () => {
	it('returns task rows only, with no section key', () => {
		const rows = buildGanttRows(board(), {configuration: config(), isTaskShown: showAll})
		expect(ids(rows)).toEqual(['task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6'])
		expect(rows.every(row => row.kind === 'task' && row.sectionKey === null)).toBe(true)
	})

	it('hides the subtasks of a collapsed task, and theirs in turn', () => {
		const tasks = board()
		const grandchild = makeTask(7, [KITCHEN])
		link(tasks.get(3)!, grandchild)
		tasks.set(7, grandchild)

		const collapsedParent = buildGanttRows(tasks, {configuration: config({collapsed_tasks: [2]}), isTaskShown: showAll})
		expect(ids(collapsedParent)).toEqual(['task-1', 'task-2', 'task-5', 'task-6'])

		const collapsedChild = buildGanttRows(tasks, {configuration: config({collapsed_tasks: [3]}), isTaskShown: showAll})
		expect(ids(collapsedChild)).toEqual(['task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6'])
	})

	it('leaves out the tasks the chart filter hides', () => {
		const rows = buildGanttRows(board(), {
			configuration: config(),
			isTaskShown: node => node.task.id !== 1 && node.task.id !== 4,
		})
		expect(ids(rows)).toEqual(['task-2', 'task-3', 'task-5', 'task-6'])
	})

	it('ignores unknown ids in the configuration', () => {
		const rows = buildGanttRows(board(), {
			configuration: config({collapsed_tasks: [999], collapsed_sections: [888], section_order: [777]}),
			isTaskShown: showAll,
		})
		expect(rows).toHaveLength(6)
	})

	it('sorts children by position in manual order and keeps relation order otherwise', () => {
		const tasks = toMap([
			makeTask(1),
			makeTask(2, [], {position: 300}),
			makeTask(3, [], {position: 100}),
			makeTask(4, [], {position: 200}),
		])
		link(tasks.get(1)!, tasks.get(2)!)
		link(tasks.get(1)!, tasks.get(3)!)
		link(tasks.get(1)!, tasks.get(4)!)

		const byRelation = buildGanttRows(tasks, {configuration: config({row_order: 'start_date'}), isTaskShown: showAll})
		expect(ids(byRelation)).toEqual(['task-1', 'task-2', 'task-3', 'task-4'])
		const byPosition = buildGanttRows(tasks, {configuration: config({row_order: 'manual'}), isTaskShown: showAll})
		expect(ids(byPosition)).toEqual(['task-1', 'task-3', 'task-4', 'task-2'])
	})
})

describe('buildGanttRows grouped by label', () => {
	const grouped = (overrides: Partial<GanttViewConfiguration> = {}) =>
		config({group_by: 'label', ...overrides})

	it('puts a section row before its tasks, sections by title with the no-label section last', () => {
		const rows = buildGanttRows(board(), {configuration: grouped(), isTaskShown: showAll})
		expect(ids(rows)).toEqual([
			'section-2', 'task-5',
			'section-1', 'task-1', 'task-2', 'task-3', 'task-4',
			'section-0', 'task-6',
		])
		const taskRow = rows.find(row => row.id === 'task-3')
		expect(taskRow).toMatchObject({kind: 'task', sectionKey: 1})
		expect(rows.find(row => row.id === 'task-6')).toMatchObject({sectionKey: NO_LABEL_SECTION})
	})

	it('follows section_order', () => {
		const rows = buildGanttRows(board(), {configuration: grouped({section_order: [0, 1, 2]}), isTaskShown: showAll})
		expect(rows.filter(row => row.kind === 'section').map(row => row.id)).toEqual(['section-0', 'section-1', 'section-2'])
	})

	it('shows a collapsed section as its header only', () => {
		const rows = buildGanttRows(board(), {configuration: grouped({collapsed_sections: [1]}), isTaskShown: showAll})
		expect(ids(rows)).toEqual(['section-2', 'task-5', 'section-1', 'section-0', 'task-6'])
		expect(rows.find(row => row.id === 'section-1')).toMatchObject({collapsed: true, taskCount: 4})
		expect(rows.find(row => row.id === 'section-2')).toMatchObject({collapsed: false, taskCount: 1})
	})

	it('hides the subtasks of a collapsed parent inside a section', () => {
		const rows = buildGanttRows(board(), {configuration: grouped({collapsed_tasks: [2]}), isTaskShown: showAll})
		expect(ids(rows)).toEqual(['section-2', 'task-5', 'section-1', 'task-1', 'task-2', 'section-0', 'task-6'])
		// The count is taken before any collapse.
		expect(rows.find(row => row.id === 'section-1')).toMatchObject({taskCount: 4})
	})

	it('drops the header of a section whose tasks are all hidden by the chart filter', () => {
		const rows = buildGanttRows(board(), {
			configuration: grouped(),
			isTaskShown: node => node.task.id !== 5,
		})
		expect(ids(rows)).not.toContain('section-2')
		expect(ids(rows)).not.toContain('task-5')
		expect(rows.filter(row => row.kind === 'section').map(row => row.id)).toEqual(['section-1', 'section-0'])
	})

	it('drops a collapsed section as well when nothing in it is shown', () => {
		const rows = buildGanttRows(board(), {
			configuration: grouped({collapsed_sections: [2]}),
			isTaskShown: node => node.task.id !== 5,
		})
		expect(ids(rows)).not.toContain('section-2')
	})

	it('counts only the tasks the chart filter shows', () => {
		const rows = buildGanttRows(board(), {
			configuration: grouped(),
			isTaskShown: node => node.task.id !== 1 && node.task.id !== 4,
		})
		expect(rows.find(row => row.id === 'section-1')).toMatchObject({taskCount: 2})
		expect(ids(rows).filter(id => id.startsWith('task-'))).toEqual(['task-5', 'task-2', 'task-3', 'task-6'])
	})

	it('sorts the children inside a section by position in manual order', () => {
		const tasks = toMap([
			makeTask(1, [KITCHEN]),
			makeTask(2, [KITCHEN], {position: 300}),
			makeTask(3, [KITCHEN], {position: 100}),
		])
		link(tasks.get(1)!, tasks.get(2)!)
		link(tasks.get(1)!, tasks.get(3)!)
		const rows = buildGanttRows(tasks, {configuration: grouped({row_order: 'manual'}), isTaskShown: showAll})
		expect(ids(rows)).toEqual(['section-1', 'task-1', 'task-3', 'task-2'])
	})

	it('keeps the input order of the top-level tasks inside a section', () => {
		const tasks = toMap([makeTask(9, [KITCHEN]), makeTask(3, [KITCHEN]), makeTask(5, [KITCHEN])])
		const rows = buildGanttRows(tasks, {configuration: grouped(), isTaskShown: showAll})
		expect(ids(rows)).toEqual(['section-1', 'task-9', 'task-3', 'task-5'])
	})

	it('returns no rows for no tasks', () => {
		expect(buildGanttRows(new Map(), {configuration: grouped(), isTaskShown: showAll})).toEqual([])
	})
})

describe('toReorderRows', () => {
	it('describes section and task rows at the same indexes', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration: config({group_by: 'label'}), isTaskShown: showAll})
		const reorderRows = toReorderRows(rows, tasks)

		expect(reorderRows).toHaveLength(rows.length)
		expect(reorderRows[0]).toEqual({taskId: 0, parentId: null, indentLevel: -1, position: 1, groupKey: 'sections'})
		expect(reorderRows[1]).toEqual({taskId: 5, parentId: null, indentLevel: 0, position: 500, groupKey: 'section-2'})
		expect(reorderRows[2]).toEqual({taskId: 0, parentId: null, indentLevel: -1, position: 2, groupKey: 'sections'})
		expect(reorderRows[4]).toEqual({taskId: 2, parentId: null, indentLevel: 0, position: 200, groupKey: 'section-1'})
		expect(reorderRows[5]).toEqual({taskId: 3, parentId: 2, indentLevel: 1, position: 300, groupKey: 'section-1'})
		expect(reorderRows[8]).toMatchObject({taskId: 6, groupKey: 'section-0'})
		expect(reorderRows[9]).toBeUndefined()
	})

	it('uses one group for the ungrouped chart', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration: config(), isTaskShown: showAll})
		expect(new Set(toReorderRows(rows, tasks).map(row => row.groupKey))).toEqual(new Set(['all']))
	})

	it('takes the first parent that is loaded, null when none is', () => {
		const tasks = board()
		const orphan = makeTask(8)
		orphan.related_tasks.parenttask = [makeTask(99), tasks.get(2)!]
		tasks.set(8, orphan)
		const rows = buildGanttRows(tasks, {configuration: config(), isTaskShown: showAll})
		const reorderRows = toReorderRows(rows, tasks)
		const index = rows.findIndex(row => row.id === 'task-8')
		expect(reorderRows[index].parentId).toBe(2)

		const alone = new Map([[8, orphan]])
		const aloneRows = buildGanttRows(alone, {configuration: config(), isTaskShown: showAll})
		expect(toReorderRows(aloneRows, alone)[0].parentId).toBeNull()
	})
})

describe('reordering with section rows', () => {
	const configuration = config({group_by: 'label'})

	it('does not accept a task in another section', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration, isTaskShown: showAll})
		const reorderRows = toReorderRows(rows, tasks)
		// task 5 is alone in its section; dropping it into the Kitchen section changes nothing
		const index = rows.findIndex(row => row.id === 'task-5')
		const slotInsideKitchen = rows.findIndex(row => row.id === 'task-2')
		expect(getRowReorder(reorderRows, index, slotInsideKitchen)).toBeNull()
		// task 1 moved to the end of the whole chart stays a Kitchen sibling: lands after task 2, with its subtasks
		const task1 = rows.findIndex(row => row.id === 'task-1')
		expect(getRowReorder(reorderRows, task1, rows.length)).toMatchObject({indicatorRow: 7})
	})

	it('orders the sections after the first section header is moved to the end', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration, isTaskShown: showAll})
		const reorder = getRowReorder(toReorderRows(rows, tasks), 0, rows.length)
		expect(reorder).not.toBeNull()
		expect(sectionOrderAfterDrop(rows, 0, reorder!)).toEqual([1, 0, 2])
	})

	it('orders the sections after the last section header is moved to the top', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration, isTaskShown: showAll})
		const last = rows.findIndex(row => row.id === 'section-0')
		const reorder = getRowReorder(toReorderRows(rows, tasks), last, 0)
		expect(sectionOrderAfterDrop(rows, last, reorder!)).toEqual([0, 2, 1])
	})

	it('puts a section between two others', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration, isTaskShown: showAll})
		// Drop the Bath section header (first) below the Kitchen block, above the no-label section.
		const slot = rows.findIndex(row => row.id === 'section-0')
		const reorder = getRowReorder(toReorderRows(rows, tasks), 0, slot)
		expect(sectionOrderAfterDrop(rows, 0, reorder!)).toEqual([1, 2, 0])
	})

	it('returns null for a task row', () => {
		const tasks = board()
		const rows = buildGanttRows(tasks, {configuration, isTaskShown: showAll})
		expect(sectionOrderAfterDrop(rows, 1, {position: 5, indicatorRow: 0})).toBeNull()
		expect(sectionOrderAfterDrop(rows, 99, {position: 5, indicatorRow: 0})).toBeNull()
	})
})

describe('taskDropSlotRange', () => {
	const tasks = board()

	it('limits a task row to the rows of its own section, up to the boundary above the next section row', () => {
		const rows = buildGanttRows(tasks, {configuration: config({group_by: 'label'}), isTaskShown: showAll})
		expect(ids(rows)).toEqual(['section-2', 'task-5', 'section-1', 'task-1', 'task-2', 'task-3', 'task-4', 'section-0', 'task-6'])
		expect(taskDropSlotRange(rows, 1)).toEqual({min: 1, max: 2})
		expect(taskDropSlotRange(rows, 3)).toEqual({min: 3, max: 7})
		expect(taskDropSlotRange(rows, 6)).toEqual({min: 3, max: 7})
		expect(taskDropSlotRange(rows, 8)).toEqual({min: 8, max: 9})
	})

	it('does not limit a section row, a row without sections, or an unknown index', () => {
		const grouped = buildGanttRows(tasks, {configuration: config({group_by: 'label'}), isTaskShown: showAll})
		expect(taskDropSlotRange(grouped, 0)).toBeNull()
		expect(taskDropSlotRange(grouped, 99)).toBeNull()
		const flat = buildGanttRows(tasks, {configuration: config(), isTaskShown: showAll})
		expect(taskDropSlotRange(flat, 0)).toBeNull()
	})
})

describe('the move-in preview tasks', () => {
	// [task id, label id] for the 26 open tasks in preview/seed-tasks.json; 0 = no label.
	// Labels: 1 kitchen, 2 outside, 3 stairs, 4 moving, 5 cleaning.
	const SEED: [number, number][] = [
		[438, 1], [439, 2], [440, 2], [441, 2], [442, 1], [443, 3], [444, 3], [445, 3], [446, 4], [447, 4],
		[448, 4], [450, 0], [451, 5], [452, 5], [454, 2], [455, 2], [456, 1], [457, 3], [458, 5], [459, 0],
		[460, 1], [462, 0], [463, 5], [466, 1], [468, 0], [469, 1],
	]
	const LABELS = new Map([
		[1, makeLabel(1, 'kitchen')],
		[2, makeLabel(2, 'outside')],
		[3, makeLabel(3, 'stairs')],
		[4, makeLabel(4, 'moving')],
		[5, makeLabel(5, 'cleaning')],
	])
	const seedTasks = () => toMap(SEED.map(([id, label]) => makeTask(id, label ? [LABELS.get(label)!] : [])))

	it('gives five label sections and the no-label section with the right counts', () => {
		const rows = buildGanttRows(seedTasks(), {
			configuration: config({group_by: 'label'}),
			isTaskShown: showAll,
		})
		const sections = rows.filter(row => row.kind === 'section')
		expect(sections.map(row => [row.id, row.taskCount])).toEqual([
			['section-5', 4], // cleaning
			['section-1', 6], // kitchen
			['section-4', 3], // moving
			['section-2', 5], // outside
			['section-3', 4], // stairs
			['section-0', 4], // no label
		])
		expect(rows).toHaveLength(26 + 6)
	})

	it('puts the no-label section first when section_order says so', () => {
		const rows = buildGanttRows(seedTasks(), {
			configuration: config({group_by: 'label', section_order: [0]}),
			isTaskShown: showAll,
		})
		expect(rows[0].id).toBe('section-0')
	})
})
