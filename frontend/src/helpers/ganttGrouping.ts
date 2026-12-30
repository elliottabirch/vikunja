import type {TaskResponse} from '@/client/queries/tasks'
import {buildGanttTaskTree} from '@/helpers/ganttTaskTree'
import {NO_LABEL_SECTION} from '@/helpers/ganttViewConfiguration'

export interface GanttSection {
	/** Label id, or NO_LABEL_SECTION (0) for tasks without a label. */
	key: number
	/** Label title; empty for the no-label section (the caller shows its own text). */
	title: string
	/** Label color as stored on the label; empty for the no-label section. */
	hexColor: string
	/** Every task in the section, in input order. */
	taskIds: number[]
	/** The top-level tasks of the section, in input order. */
	rootTaskIds: number[]
}

function compareTitles(titleA: string, titleB: string): number {
	const a = titleA.toLowerCase()
	const b = titleB.toLowerCase()
	if (a < b) return -1
	if (a > b) return 1
	return 0
}

/**
 * Labels in `sectionOrder` come first, in that order. The others follow by title
 * (case-insensitive), ties by id.
 */
function compareLabelIds(
	idA: number,
	idB: number,
	rankOf: Map<number, number>,
	titleOf: (id: number) => string,
): number {
	const rankA = rankOf.get(idA) ?? Number.POSITIVE_INFINITY
	const rankB = rankOf.get(idB) ?? Number.POSITIVE_INFINITY
	if (rankA !== rankB) {
		return rankA < rankB ? -1 : 1
	}
	return compareTitles(titleOf(idA), titleOf(idB)) || idA - idB
}

function buildRankMap(sectionOrder: number[]): Map<number, number> {
	const rankOf = new Map<number, number>()
	sectionOrder.forEach((key, index) => {
		if (!rankOf.has(key)) {
			rankOf.set(key, index)
		}
	})
	return rankOf
}

function labelIdsOf(task: TaskResponse): number[] {
	const ids: number[] = []
	for (const label of task.labels ?? []) {
		if (typeof label.id === 'number' && Number.isInteger(label.id) && label.id !== NO_LABEL_SECTION && !ids.includes(label.id)) {
			ids.push(label.id)
		}
	}
	return ids
}

/**
 * The section a task sits in on its own labels: the label that comes first in `sectionOrder`;
 * labels missing from it come after, ordered by title (case-insensitive), ties by id.
 * A task without a label gets NO_LABEL_SECTION. `labelTitles` maps label id to title.
 */
export function sectionKeyForTask(
	task: TaskResponse,
	sectionOrder: number[],
	labelTitles: Map<number, string>,
): number {
	const ids = labelIdsOf(task)
	if (ids.length === 0) {
		return NO_LABEL_SECTION
	}
	const titleFromTask = new Map<number, string>()
	for (const label of task.labels ?? []) {
		if (typeof label.id === 'number') {
			titleFromTask.set(label.id, label.title ?? '')
		}
	}
	const titleOf = (id: number) => labelTitles.get(id) ?? titleFromTask.get(id) ?? ''
	const rankOf = buildRankMap(sectionOrder)
	return [...ids].sort((a, b) => compareLabelIds(a, b, rankOf, titleOf))[0]
}

/**
 * Groups the loaded tasks into sections by label.
 *
 * - A top-level task sits in the section of its first label by `sectionOrder`.
 * - A subtask sits in the section of its top-level ancestor, so a parent and its subtasks are never split.
 * - Only sections that hold at least one task exist.
 * - Order: keys in `sectionOrder` first (0 included), then the remaining labels by title,
 *   then the no-label section unless `sectionOrder` placed it.
 * - Every task id of the input appears in exactly one section, also with cycles or orphans.
 */
export function buildGanttSections(tasks: Map<number, TaskResponse>, sectionOrder: number[]): GanttSection[] {
	if (tasks.size === 0) {
		return []
	}

	const inputIndex = new Map<number, number>()
	const labelTitles = new Map<number, string>()
	const labelColors = new Map<number, string>()
	for (const [taskId, task] of tasks) {
		inputIndex.set(taskId, inputIndex.size)
		for (const label of task.labels ?? []) {
			if (typeof label.id !== 'number') continue
			if (!labelTitles.has(label.id)) {
				labelTitles.set(label.id, label.title ?? '')
				labelColors.set(label.id, label.hex_color ?? '')
			}
		}
	}

	// Depth-first order from buildGanttTaskTree: a task with indent level 0 starts a new
	// top-level task, and the tasks after it with a deeper level are its descendants.
	const rootOf = new Map<number, number>()
	const rootIdsInTree: number[] = []
	let currentRoot: number | null = null
	for (const node of buildGanttTaskTree(tasks)) {
		const id = node.task.id
		if (node.indentLevel === 0 || currentRoot === null) {
			currentRoot = id
			rootIdsInTree.push(id)
		}
		rootOf.set(id, currentRoot)
	}

	const keyOfRoot = new Map<number, number>()
	for (const rootId of rootIdsInTree) {
		keyOfRoot.set(rootId, sectionKeyForTask(tasks.get(rootId)!, sectionOrder, labelTitles))
	}

	const sections = new Map<number, GanttSection>()
	const byInputIndex = (a: number, b: number) => (inputIndex.get(a) ?? 0) - (inputIndex.get(b) ?? 0)
	const sortedRoots = [...rootIdsInTree].sort(byInputIndex)
	const sortedIds = [...rootOf.keys()].sort(byInputIndex)

	const sectionFor = (key: number): GanttSection => {
		let section = sections.get(key)
		if (!section) {
			section = {
				key,
				title: key === NO_LABEL_SECTION ? '' : labelTitles.get(key) ?? '',
				hexColor: key === NO_LABEL_SECTION ? '' : labelColors.get(key) ?? '',
				taskIds: [],
				rootTaskIds: [],
			}
			sections.set(key, section)
		}
		return section
	}

	for (const taskId of sortedIds) {
		sectionFor(keyOfRoot.get(rootOf.get(taskId)!)!).taskIds.push(taskId)
	}
	for (const rootId of sortedRoots) {
		sectionFor(keyOfRoot.get(rootId)!).rootTaskIds.push(rootId)
	}

	const rankOf = buildRankMap(sectionOrder)
	const titleOf = (id: number) => labelTitles.get(id) ?? ''
	const hasNoLabelSection = sections.has(NO_LABEL_SECTION)

	const labelKeys = [...sections.keys()].filter(key => key !== NO_LABEL_SECTION)
	const ordered = labelKeys.sort((a, b) => compareLabelIds(a, b, rankOf, titleOf))
	if (hasNoLabelSection) {
		const zeroRank = rankOf.get(NO_LABEL_SECTION)
		if (zeroRank === undefined) {
			ordered.push(NO_LABEL_SECTION)
		} else {
			// Place 0 among the ranked entries by its position in sectionOrder.
			const insertAt = ordered.findIndex(key => {
				const rank = rankOf.get(key)
				return rank === undefined || rank > zeroRank
			})
			ordered.splice(insertAt === -1 ? ordered.length : insertAt, 0, NO_LABEL_SECTION)
		}
	}

	return ordered.map(key => sections.get(key)!)
}

/** The section keys in the order they are on screen. */
export function visibleSectionOrder(sections: GanttSection[]): number[] {
	return sections.map(section => section.key)
}
