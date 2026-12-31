import type {TaskResponse} from '@/client/queries/tasks'
import {buildGanttSections, type GanttSection} from '@/helpers/ganttGrouping'
import type {ReorderRow, RowReorder} from '@/helpers/ganttRowReorder'
import {buildGanttTaskTree, type GanttTaskTreeNode} from '@/helpers/ganttTaskTree'
import type {GanttViewConfiguration} from '@/helpers/ganttViewConfiguration'

export type GanttChartRow =
	| {kind: 'section', id: string, section: GanttSection, collapsed: boolean, taskCount: number}
	| {kind: 'task', id: string, node: GanttTaskTreeNode, sectionKey: number | null}

export interface BuildGanttRowsOptions {
	configuration: GanttViewConfiguration
	/** The chart's own filter: date range and "show tasks without dates". */
	isTaskShown: (node: GanttTaskTreeNode) => boolean
}

const SECTION_GROUP_KEY = 'sections'
const ALL_TASKS_GROUP_KEY = 'all'

function sectionRowId(key: number): string {
	return `section-${key}`
}

function taskRowId(taskId: number): string {
	return `task-${taskId}`
}

/**
 * The nodes of one group as task rows. A node is left out when an ancestor is collapsed
 * (this includes descendants of a hidden task) or when the chart's own filter hides it.
 * Collapsing is decided on the relations only, as in the chart: a parent that the filter hides
 * does not hide its subtasks.
 */
function visibleTaskRows(
	nodes: GanttTaskTreeNode[],
	sectionKey: number | null,
	collapsedTasks: Set<number>,
	isTaskShown: (node: GanttTaskTreeNode) => boolean,
): GanttChartRow[] {
	const rows: GanttChartRow[] = []
	const hiddenByCollapse = new Set<number>()

	for (const node of nodes) {
		const parents = node.task.related_tasks.parenttask ?? []
		const isHidden = parents.some(parent => collapsedTasks.has(parent.id) || hiddenByCollapse.has(parent.id))
		if (isHidden) {
			hiddenByCollapse.add(node.task.id)
			continue
		}
		if (!isTaskShown(node)) {
			continue
		}
		rows.push({kind: 'task', id: taskRowId(node.task.id), node, sectionKey})
	}

	return rows
}

/**
 * The rows of the chart, top to bottom: with `group_by: 'label'` a section row followed by its
 * task rows for every section, otherwise just task rows.
 */
export function buildGanttRows(tasks: Map<number, TaskResponse>, options: BuildGanttRowsOptions): GanttChartRow[] {
	const {configuration, isTaskShown} = options
	const childOrder = configuration.row_order === 'manual' ? 'position' : 'relation'
	const collapsedTasks = new Set(configuration.collapsed_tasks)

	if (configuration.group_by !== 'label') {
		const nodes = buildGanttTaskTree(tasks, {childOrder})
		return visibleTaskRows(nodes, null, collapsedTasks, isTaskShown)
	}

	const collapsedSections = new Set(configuration.collapsed_sections)
	const rows: GanttChartRow[] = []

	for (const section of buildGanttSections(tasks, configuration.section_order)) {
		const inSection = new Set(section.taskIds)
		// Same input order as `tasks`, so the tree of the section orders its roots the way the chart's tree would.
		const subset = new Map<number, TaskResponse>()
		for (const [id, task] of tasks) {
			if (inSection.has(id)) {
				subset.set(id, task)
			}
		}

		const nodes = buildGanttTaskTree(subset, {childOrder})
		const taskCount = nodes.filter(isTaskShown).length
		if (taskCount === 0) {
			continue
		}

		const collapsed = collapsedSections.has(section.key)
		rows.push({kind: 'section', id: sectionRowId(section.key), section, collapsed, taskCount})
		if (!collapsed) {
			rows.push(...visibleTaskRows(nodes, section.key, collapsedTasks, isTaskShown))
		}
	}

	return rows
}

/**
 * The rows in the shape `getRowReorder` takes, same index as `rows`. Section rows sit at indent
 * level -1 in one group, so they only reorder among themselves and carry the rows below them;
 * task rows only reorder inside their own section.
 */
export function toReorderRows(rows: GanttChartRow[], tasks: Map<number, TaskResponse>): ReorderRow[] {
	let sectionOrdinal = 0

	return rows.map(row => {
		if (row.kind === 'section') {
			sectionOrdinal++
			return {
				taskId: 0,
				parentId: null,
				indentLevel: -1,
				position: sectionOrdinal,
				groupKey: SECTION_GROUP_KEY,
			}
		}

		const task = row.node.task
		return {
			taskId: task.id,
			parentId: task.related_tasks.parenttask?.find(parent => tasks.has(parent.id))?.id ?? null,
			indentLevel: row.node.indentLevel,
			position: task.position,
			groupKey: row.sectionKey === null ? ALL_TASKS_GROUP_KEY : sectionRowId(row.sectionKey),
		}
	})
}

/**
 * The drop slots (row boundaries, as `getRowReorder` takes them) at which the task row at
 * `draggedRowIndex` may be dropped: from just below its own section row to the boundary above the
 * next section row (or the end of the list). Null when the row is not a task row inside a section,
 * so there is nothing to restrict. A drop at any other slot is a drop in another section and does nothing.
 */
export function taskDropSlotRange(rows: GanttChartRow[], draggedRowIndex: number): {min: number, max: number} | null {
	const dragged = rows[draggedRowIndex]
	if (dragged?.kind !== 'task' || dragged.sectionKey === null) {
		return null
	}

	let min = 0
	for (let i = draggedRowIndex - 1; i >= 0; i--) {
		if (rows[i].kind === 'section') {
			min = i + 1
			break
		}
	}

	let max = rows.length
	for (let i = draggedRowIndex + 1; i < rows.length; i++) {
		if (rows[i].kind === 'section') {
			max = i
			break
		}
	}

	return {min, max}
}

/**
 * The visible section keys in their new order after the section row at `draggedRowIndex` was
 * dropped as `reorder` says. Null when that row is not a section row.
 */
export function sectionOrderAfterDrop(
	rows: GanttChartRow[],
	draggedRowIndex: number,
	reorder: RowReorder,
): number[] | null {
	const dragged = rows[draggedRowIndex]
	if (dragged?.kind !== 'section') {
		return null
	}

	const entries: {key: number, ordinal: number}[] = []
	let ordinal = 0
	for (const row of rows) {
		if (row.kind !== 'section') continue
		ordinal++
		entries.push({
			key: row.section.key,
			ordinal: row === dragged ? reorder.position : ordinal,
		})
	}

	return entries.sort((a, b) => a.ordinal - b.ordinal).map(entry => entry.key)
}
