/**
 * Settings of one Gantt view, shared by every user of the project.
 * Travels as JSON in the view's `gantt_configuration` field (snake_case on purpose).
 */

export type GanttGroupBy = 'none' | 'label'
export type GanttRowOrder = 'start_date' | 'manual'

export interface GanttViewConfiguration {
	group_by: GanttGroupBy
	row_order: GanttRowOrder
	/** Label ids in display order; NO_LABEL_SECTION stands for tasks without a label. */
	section_order: number[]
	/** Label ids of collapsed sections (NO_LABEL_SECTION = no label). */
	collapsed_sections: number[]
	/** Ids of collapsed parent tasks. */
	collapsed_tasks: number[]
}

/** Section key of the tasks that carry no label. */
export const NO_LABEL_SECTION = 0

const GROUP_BY_VALUES: readonly GanttGroupBy[] = ['none', 'label']
const ROW_ORDER_VALUES: readonly GanttRowOrder[] = ['start_date', 'manual']

export function defaultGanttViewConfiguration(): GanttViewConfiguration {
	return {
		group_by: 'none',
		row_order: 'start_date',
		section_order: [],
		collapsed_sections: [],
		collapsed_tasks: [],
	}
}

function normalizeIntegerList(raw: unknown): number[] {
	if (!Array.isArray(raw)) {
		return []
	}
	const seen = new Set<number>()
	const result: number[] = []
	for (const value of raw) {
		if (typeof value !== 'number' || !Number.isInteger(value) || seen.has(value)) {
			continue
		}
		seen.add(value)
		result.push(value)
	}
	return result
}

/**
 * Turns whatever the server returned (null, a partial object, garbage) into a complete
 * configuration. Missing or invalid fields fall back to the defaults.
 */
export function normalizeGanttViewConfiguration(raw: unknown): GanttViewConfiguration {
	const config = defaultGanttViewConfiguration()
	if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
		return config
	}
	const source = raw as Record<string, unknown>

	if (GROUP_BY_VALUES.includes(source.group_by as GanttGroupBy)) {
		config.group_by = source.group_by as GanttGroupBy
	}
	if (ROW_ORDER_VALUES.includes(source.row_order as GanttRowOrder)) {
		config.row_order = source.row_order as GanttRowOrder
	}
	config.section_order = normalizeIntegerList(source.section_order)
	config.collapsed_sections = normalizeIntegerList(source.collapsed_sections)
	config.collapsed_tasks = normalizeIntegerList(source.collapsed_tasks)

	return config
}

function cloneConfiguration(config: GanttViewConfiguration): GanttViewConfiguration {
	return {
		group_by: config.group_by,
		row_order: config.row_order,
		section_order: [...config.section_order],
		collapsed_sections: [...config.collapsed_sections],
		collapsed_tasks: [...config.collapsed_tasks],
	}
}

export function setGroupBy(config: GanttViewConfiguration, groupBy: GanttGroupBy): GanttViewConfiguration {
	return {...cloneConfiguration(config), group_by: groupBy}
}

export function setRowOrder(config: GanttViewConfiguration, rowOrder: GanttRowOrder): GanttViewConfiguration {
	return {...cloneConfiguration(config), row_order: rowOrder}
}

function toggleInList(list: number[], value: number): number[] {
	return list.includes(value) ? list.filter(entry => entry !== value) : [...list, value]
}

export function toggleCollapsedSection(config: GanttViewConfiguration, sectionKey: number): GanttViewConfiguration {
	const next = cloneConfiguration(config)
	next.collapsed_sections = toggleInList(next.collapsed_sections, sectionKey)
	return next
}

export function toggleCollapsedTask(config: GanttViewConfiguration, taskId: number): GanttViewConfiguration {
	const next = cloneConfiguration(config)
	next.collapsed_tasks = toggleInList(next.collapsed_tasks, taskId)
	return next
}

/**
 * Writes the section order that is currently on screen (`visibleOrder`) into `section_order`
 * and moves the entry at `fromIndex` to `toIndex` (both indexes into `visibleOrder`).
 * An index outside the list leaves the order as the visible one.
 */
export function moveSection(
	config: GanttViewConfiguration,
	visibleOrder: number[],
	fromIndex: number,
	toIndex: number,
): GanttViewConfiguration {
	const next = cloneConfiguration(config)
	const order = normalizeIntegerList(visibleOrder)
	const inRange = (index: number) => Number.isInteger(index) && index >= 0 && index < order.length
	if (inRange(fromIndex) && inRange(toIndex) && fromIndex !== toIndex) {
		const [moved] = order.splice(fromIndex, 1)
		order.splice(toIndex, 0, moved)
	}
	next.section_order = order
	return next
}

/** Drops ids that no longer exist (deleted labels, deleted or unloaded tasks). */
export function pruneGanttViewConfiguration(
	config: GanttViewConfiguration,
	knownSectionKeys: number[],
	knownTaskIds: number[],
): GanttViewConfiguration {
	const sectionKeys = new Set(knownSectionKeys)
	const taskIds = new Set(knownTaskIds)
	const next = cloneConfiguration(config)
	next.section_order = next.section_order.filter(key => sectionKeys.has(key))
	next.collapsed_sections = next.collapsed_sections.filter(key => sectionKeys.has(key))
	next.collapsed_tasks = next.collapsed_tasks.filter(id => taskIds.has(id))
	return next
}

function listsEqual(a: number[], b: number[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index])
}

/**
 * Order matters for `section_order`; the two collapsed lists are sets, so their order does not.
 */
export function ganttViewConfigurationsEqual(a: GanttViewConfiguration, b: GanttViewConfiguration): boolean {
	const asSet = (list: number[]) => [...list].sort((x, y) => x - y)
	return a.group_by === b.group_by &&
		a.row_order === b.row_order &&
		listsEqual(a.section_order, b.section_order) &&
		listsEqual(asSet(a.collapsed_sections), asSet(b.collapsed_sections)) &&
		listsEqual(asSet(a.collapsed_tasks), asSet(b.collapsed_tasks))
}
