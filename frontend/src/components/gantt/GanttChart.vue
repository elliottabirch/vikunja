<template>
	<Loading
		v-if="(isLoading && !ganttBars.length) || dayjsLanguageLoading"
		class="gantt-container"
	/>
	<div
		v-else
		ref="ganttContainer"
		class="gantt-container"
		role="application"
		:aria-label="$t('project.gantt.chartLabel')"
	>
		<div class="gantt-chart-wrapper">
			<div class="gantt-header-row">
				<!-- Opaque corner over the row grip column, so rows scrolling under the header never show through it -->
				<div
					v-if="leftGutter > 0"
					class="gantt-header-corner"
					:style="{inlineSize: `${leftGutter}px`, paddingInlineStart: `${gripWidthPx}px`}"
					:aria-hidden="showTaskNames ? undefined : 'true'"
				>
					<span
						v-if="showTaskNames"
						class="gantt-header-corner-title"
					>
						{{ $t('project.gantt.taskNameColumn') }}
					</span>
				</div>
				<GanttTimelineHeader
					:timeline-data="timelineData"
					:day-width-pixels="dayWidthPixels"
				/>
			</div>

			<GanttVerticalGridLines
				:style="{insetInlineStart: `${leftGutter}px`}"
				:timeline-data="timelineData"
				:total-width="totalWidth"
				:height="ganttRows.length * 40"
				:day-width-pixels="dayWidthPixels"
			/>

			<GanttChartBody
				ref="ganttChartBodyRef"
				:rows="ganttRows"
				:cells-by-row="cellsByRow"
				@update:focused="handleFocusChange"
				@enterPressed="handleEnterPressed"
			>
				<template #default="{ focusedRow, focusedCell }">
					<div class="gantt-rows-container">
						<!-- Group background bands for parent-child visual grouping -->
						<div
							v-for="(band, bandIndex) in parentGroupBands"
							:key="`band-${bandIndex}`"
							class="gantt-group-band"
							:style="{
								top: `${band.startIndex * ROW_HEIGHT}px`,
								height: `${(band.endIndex - band.startIndex + 1) * ROW_HEIGHT}px`,
								left: `${leftGutter + band.left}px`,
								width: `${band.width}px`,
							}"
						/>
						<div
							v-if="rowDrag?.reorder"
							class="gantt-row-drop-indicator"
							:style="{top: `${rowDrag.reorder.indicatorRow * ROW_HEIGHT}px`}"
						/>
						<div class="gantt-rows">
							<template
								v-for="(row, index) in chartRows"
								:key="row.id"
							>
								<GanttSectionRow
									v-if="row.kind === 'section'"
									:id="row.id"
									:section="row.section"
									:collapsed="row.collapsed"
									:task-count="row.taskCount"
									:show-grip="sectionCount > 1"
									:dragged="isRowDimmed(index)"
									@toggle="toggleSection(row.section.key)"
									@startDrag="startRowDrag(index, $event)"
								/>
								<GanttRow
									v-else
									:id="row.id"
									:index="index"
									:class="{'is-row-dragged': isRowDimmed(index)}"
								>
									<div class="gantt-row-inner">
										<!-- Grip and name move as one sticky block at the left edge of the scroll area -->
										<div
											v-if="leftGutter > 0"
											class="gantt-row-lead"
											:class="{'is-alt': index % 2, 'has-name': showTaskNames}"
											:style="{inlineSize: `${leftGutter}px`}"
										>
											<button
												v-if="reorderable"
												type="button"
												class="gantt-row-grip"
												:aria-label="$t('project.gantt.reorderRow', {task: row.node.task.title})"
												@pointerdown="startRowDrag(index, $event)"
											>
												<Icon icon="grip-lines" />
											</button>
											<button
												v-if="showTaskNames"
												type="button"
												class="gantt-row-name"
												:class="{'is-done': row.node.task.done}"
												:style="{paddingInlineStart: `${NAME_INDENT_BASE + row.node.indentLevel * NAME_INDENT_PER_LEVEL}px`}"
												:data-task-id="row.node.task.id"
												:title="row.node.task.title"
												@keydown.stop
												@click="openTaskById(row.node.task.id)"
											>
												<span class="gantt-row-name-text">{{ row.node.task.title }}</span>
											</button>
										</div>
										<div class="gantt-row-content">
											<GanttRowBars
												:bars="ganttBars[index] ?? []"
												:total-width="totalWidth"
												:date-from-date="dateFromDate"
												:date-to-date="dateToDate"
												:day-width-pixels="dayWidthPixels"
												:is-dragging="isDragging"
												:is-resizing="isResizing"
												:drag-state="dragState"
												:focused-row="focusedRow ?? null"
												:focused-cell="focusedCell"
												:row-id="row.id"
												:row-label="row.node.task.title"
												:is-parent="row.node.isParent"
												:is-collapsed="collapsedTaskIds.has(row.node.task.id)"
												@barPointerDown="handleBarPointerDown"
												@startResize="startResize"
												@updateTask="updateGanttTask"
												@toggleCollapse="toggleCollapse(row.node.task.id)"
											/>
										</div>
									</div>
								</GanttRow>
							</template>
							<!-- Inside the rows, so the sticky name column of a row stays above the arrows when the chart is scrolled sideways -->
							<GanttRelationArrows
								v-if="relationArrows.length > 0"
								:style="{insetInlineStart: `${leftGutter}px`}"
								:arrows="relationArrows"
								:width="totalWidth"
								:height="totalHeight"
								:row-height="ROW_HEIGHT"
							/>
						</div>
					</div>
				</template>
			</GanttChartBody>
		</div>
	</div>
</template>

<script setup lang="ts">
import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {computed, ref, watch, toRefs, nextTick, onMounted, onBeforeUnmount, onUnmounted} from 'vue'
import {useRouter} from 'vue-router'
import dayjs from 'dayjs'
import {useDayjsLanguageSync} from '@/i18n/useDayjsLanguageSync'

import {getHexColor} from '@/helpers/task'
import {buildGanttTaskTree, type GanttTaskTreeNode} from '@/helpers/ganttTaskTree'
import {buildRelationArrows, type GanttBarPosition, type GanttArrow} from '@/helpers/ganttRelationArrows'
import {nameColumnWidth} from '@/helpers/ganttNameColumn'
import {getRowReorder, type RowReorder} from '@/helpers/ganttRowReorder'
import {buildGanttRows, sectionOrderAfterDrop, taskDropSlotRange, toReorderRows, type GanttChartRow} from '@/helpers/ganttRows'
import {
	applySectionOrder,
	defaultGanttViewConfiguration,
	toggleCollapsedSection,
	toggleCollapsedTask,
	type GanttViewConfiguration,
} from '@/helpers/ganttViewConfiguration'

import type {Task as ITask} from '@/client/generated'
import type {TaskResponse} from '@/client/queries/tasks'
type ITaskPartialWithId = ITask & Required<Pick<ITask, 'id'>>
import type {DateISO} from '@/types/DateISO'
import type {GanttFilters} from '@/views/project/helpers/useGanttFilters'
import type {GanttBarModel, GanttBarDateType} from '@/composables/useGanttBar'

import GanttChartBody from '@/components/gantt/GanttChartBody.vue'
import GanttRow from '@/components/gantt/GanttRow.vue'
import GanttRowBars from '@/components/gantt/GanttRowBars.vue'
import GanttSectionRow from '@/components/gantt/GanttSectionRow.vue'
import GanttVerticalGridLines from '@/components/gantt/GanttVerticalGridLines.vue'
import GanttTimelineHeader from '@/components/gantt/GanttTimelineHeader.vue'
import GanttRelationArrows from '@/components/gantt/GanttRelationArrows.vue'
import Loading from '@/components/misc/Loading.vue'

import {MILLISECONDS_A_DAY} from '@/constants/date'
import {getNaturalDayCount, roundToNaturalDayBoundary} from '@/helpers/time/roundToNaturalDayBoundary'

const props = defineProps<{
	isLoading: boolean,
	filters: GanttFilters,
	tasks: Map<number, TaskResponse>,
	defaultTaskStartDate: DateISO
	defaultTaskEndDate: DateISO
	reorderable?: boolean
	// A column with the task names, pinned at the left edge of the chart
	showTaskNames?: boolean
	// The settings shared by everyone who opens this view. Without it the chart uses the defaults
	// and keeps what the user toggles for as long as it is mounted.
	configuration?: GanttViewConfiguration
}>()

const emit = defineEmits<{
  (e: 'update:task', task: ITaskPartialWithId): void
  (e: 'update:position', taskId: number, position: number): void
  (e: 'update:configuration', next: GanttViewConfiguration): void
}>()

const DAY_WIDTH_PIXELS_MIN = 30
const ROW_GRIP_WIDTH = 24
const gripWidth = `${ROW_GRIP_WIDTH}px`
const NAME_INDENT_BASE = 8
const NAME_INDENT_PER_LEVEL = 12
// The width the chart had when it was last measured; the name column is a share of it.
const containerWidth = ref(0)
// The grips and the task names get their own columns; everything positioned on the timeline starts after them.
const gripWidthPx = computed(() => props.reorderable ? ROW_GRIP_WIDTH : 0)
const nameWidth = computed(() => props.showTaskNames ? nameColumnWidth(containerWidth.value) : 0)
const leftGutter = computed(() => nameWidth.value + gripWidthPx.value)
const dayWidthPixels = ref(0)
let resizeObserver: ResizeObserver | undefined

const {tasks, filters} = toRefs(props)

const dayjsLanguageLoading = useDayjsLanguageSync(dayjs)
const ganttContainer = ref<HTMLElement | null>(null)
const ganttChartBodyRef = ref<InstanceType<typeof GanttChartBody> | null>(null)
const router = useRouter()

const isDragging = ref(false)
const isResizing = ref(false)

const currentFocusedRow = ref<string | null>(null)
const currentFocusedCell = ref<number | null>(null)

const dragState = ref<{
	barId: string
	startX: number
	originalStart: Date
	originalEnd: Date
	currentDays: number
	edge?: 'start' | 'end'
} | null>(null)

let dragMoveHandler: ((e: PointerEvent) => void) | null = null
let dragStopHandler: (() => void) | null = null

const dateFromDate = computed(() => dayjs(filters.value.dateFrom).startOf('day').toDate())
const dateToDate = computed(() => dayjs(filters.value.dateTo).endOf('day').toDate())

const totalWidth = computed(() => {
	const dateDiff = Math.ceil((dateToDate.value.valueOf() - dateFromDate.value.valueOf()) / MILLISECONDS_A_DAY)
	return dateDiff * dayWidthPixels.value
})

const timelineData = computed(() => {
	const dates: Date[] = []
	const currentDate = new Date(dateFromDate.value)
	
	while (currentDate <= dateToDate.value) {
		dates.push(new Date(currentDate))
		currentDate.setDate(currentDate.getDate() + 1)
	}
	
	return dates
})

const chartRows = ref<GanttChartRow[]>([])
const ganttBars = ref<GanttBarModel[][]>([])
// Ids of the rows (`section-<key>`, `task-<id>`), same index as chartRows and ganttBars.
const ganttRows = ref<string[]>([])
const cellsByRow = ref<Record<string, string[]>>({})

// The settings shared by every user of the view. They are stored by the parent, which gets
// the full next value from `update:configuration`.
const localConfiguration = ref(defaultGanttViewConfiguration())
const viewConfiguration = computed(() => props.configuration ?? localConfiguration.value)

function updateConfiguration(next: GanttViewConfiguration) {
	if (!props.configuration) {
		localConfiguration.value = next
	}
	emit('update:configuration', next)
}

const collapsedTaskIds = computed(() => new Set(viewConfiguration.value.collapsed_tasks))
const sectionCount = computed(() => chartRows.value.filter(row => row.kind === 'section').length)

// Every task of the view, whatever is collapsed or filtered: arrows of hidden tasks follow their ancestor.
const allNodes = ref<GanttTaskTreeNode[]>([])

// Map hidden tasks to their visible ancestor for arrow re-routing
const hiddenToAncestor = computed(() => {
	const map = new Map<number, number>()
	const hiddenParents = new Set<number>()

	for (const node of allNodes.value) {
		const parents = node.task.related_tasks.parenttask ?? []
		const collapsedParent = parents.find(p =>
			collapsedTaskIds.value.has(p.id),
		)

		if (collapsedParent && tasks.value.has(collapsedParent.id)) {
			map.set(node.task.id, collapsedParent.id)
			hiddenParents.add(node.task.id)
		} else {
			const hiddenAncestor = parents.find(p => hiddenParents.has(p.id))
			if (hiddenAncestor) {
				const ancestorTarget = map.get(hiddenAncestor.id) ?? hiddenAncestor.id
				map.set(node.task.id, ancestorTarget)
				hiddenParents.add(node.task.id)
			}
		}
	}

	return map
})

function toggleCollapse(taskId: number) {
	updateConfiguration(toggleCollapsedTask(viewConfiguration.value, taskId))
}

function toggleSection(sectionKey: number) {
	updateConfiguration(toggleCollapsedSection(viewConfiguration.value, sectionKey))
}

function getRoundedDate(value: string | Date | undefined, fallback: Date | string, isStart: boolean) {
	return roundToNaturalDayBoundary(value ? new Date(value) : new Date(fallback), isStart)
}

function transformTaskToGanttBar(node: GanttTaskTreeNode): GanttBarModel {
	const t = node.task
	const DEFAULT_SPAN_DAYS = 7

	// Use derived dates for dateless parents
	const effectiveEndDate = parseDateOrNull(t.end_date)
		|| parseDateOrNull(t.due_date)
		|| (node.hasDerivedDates ? node.derivedEndDate : null)
	const effectiveStartDate = parseDateOrNull(t.start_date) || (node.hasDerivedDates ? node.derivedStartDate : null)

	let startDate: Date
	let endDate: Date
	let dateType: GanttBarDateType

	if (effectiveStartDate && effectiveEndDate) {
		startDate = getRoundedDate(effectiveStartDate, effectiveStartDate, true)
		endDate = getRoundedDate(effectiveEndDate, effectiveEndDate, false)
		dateType = 'both'
	} else if (effectiveStartDate && !effectiveEndDate) {
		startDate = getRoundedDate(effectiveStartDate, effectiveStartDate, true)
		const defaultEnd = new Date(startDate)
		defaultEnd.setDate(defaultEnd.getDate() + DEFAULT_SPAN_DAYS)
		endDate = getRoundedDate(defaultEnd, defaultEnd, false)
		dateType = 'startOnly'
	} else if (!effectiveStartDate && effectiveEndDate) {
		endDate = getRoundedDate(effectiveEndDate, effectiveEndDate, false)
		const defaultStart = new Date(endDate)
		defaultStart.setDate(defaultStart.getDate() - DEFAULT_SPAN_DAYS)
		startDate = getRoundedDate(defaultStart, defaultStart, true)
		dateType = 'endOnly'
	} else {
		startDate = getRoundedDate(undefined, props.defaultTaskStartDate, true)
		endDate = getRoundedDate(undefined, props.defaultTaskEndDate, false)
		dateType = 'both'
	}

	const taskColor = getHexColor(t.hex_color)

	return {
		id: String(t.id),
		start: startDate,
		end: endDate,
		meta: {
			label: t.title,
			task: t,
			color: taskColor,
			hasActualDates: Boolean(
				parseDateOrNull(t.start_date)
				&& (parseDateOrNull(t.end_date) || parseDateOrNull(t.due_date)),
			),
			dateType,
			isDone: t.done,
			isParent: node.isParent,
			hasDerivedDates: node.hasDerivedDates,
			indentLevel: node.indentLevel,
		},
	}
}

function updateDayWidthPixels() {
	const node = ganttContainer.value
	if (!node) return

	// clientWidth, not the rect: it excludes the vertical scrollbar of the scroll area
	const width = node.clientWidth
	// before the day width: the name column is a share of the chart width and takes room from the timeline
	containerWidth.value = width
	const styles = window.getComputedStyle(node)

	const marginLeft = parseFloat(styles.marginLeft) || 0
	const marginRight = parseFloat(styles.marginRight) || 0

	// max width without overflow
	const maxWidth = width - marginLeft - marginRight - leftGutter.value

	const dayCount = Math.ceil(
		(dateToDate.value.valueOf() - dateFromDate.value.valueOf()) / MILLISECONDS_A_DAY,
	)

	dayWidthPixels.value = Math.max(
		maxWidth / dayCount,
		DAY_WIDTH_PIXELS_MIN,
	)
}

// The container only exists once loading finished, so measure and observe when the element appears
// instead of on mount - otherwise the day width stays 0 until the next window resize.
watch(ganttContainer, el => {
	resizeObserver?.disconnect()
	resizeObserver = undefined

	if (!el) {
		return
	}

	updateDayWidthPixels()
	updateHeaderOffset()
	resizeObserver = new ResizeObserver(() => {
		updateDayWidthPixels()
		scheduleHeaderOffsetUpdate()
	})
	resizeObserver.observe(el)
}, {flush: 'post', immediate: true})

// The date header sticks to the top of the chart container. When the page itself is scrolled so that
// the top of the container is behind the fixed navbar, the header would go with it: push it down by
// the part of the container the navbar covers (never further than the container's height allows).
const NAVBAR_SELECTOR = 'header.navbar'
let headerOffsetFrame = 0

function updateHeaderOffset() {
	const container = ganttContainer.value
	if (!container) return

	const navbarBottom = document.querySelector(NAVBAR_SELECTOR)?.getBoundingClientRect().bottom ?? 0
	const containerRect = container.getBoundingClientRect()
	const headerHeight = container.querySelector<HTMLElement>('.gantt-header-row')?.offsetHeight ?? 0
	const maxOffset = Math.max(containerRect.height - headerHeight, 0)
	const offset = Math.min(Math.max(navbarBottom - containerRect.top, 0), maxOffset)

	container.style.setProperty('--gantt-header-offset', `${Math.round(offset)}px`)
}

function scheduleHeaderOffsetUpdate() {
	if (headerOffsetFrame) return
	headerOffsetFrame = requestAnimationFrame(() => {
		headerOffsetFrame = 0
		updateHeaderOffset()
	})
}

onMounted(() => {
	window.addEventListener('resize', updateDayWidthPixels)
	// capture: the page may scroll in an element and not in the window
	window.addEventListener('scroll', scheduleHeaderOffsetUpdate, {passive: true, capture: true})
	window.addEventListener('resize', scheduleHeaderOffsetUpdate, {passive: true})
})

onBeforeUnmount(() => {
	resizeObserver?.disconnect()
	window.removeEventListener('resize', updateDayWidthPixels)
	window.removeEventListener('scroll', scheduleHeaderOffsetUpdate, {capture: true})
	window.removeEventListener('resize', scheduleHeaderOffsetUpdate)
	cancelAnimationFrame(headerOffsetFrame)
	headerOffsetFrame = 0
})

watch(
	[dateFromDate, dateToDate, leftGutter],
	async () => {
		await nextTick()
		updateDayWidthPixels()
	},
	{flush: 'post'},
)

// The task tree of all tasks, for re-routing arrows
watch(
	[tasks, filters, viewConfiguration],
	() => {
		allNodes.value = buildGanttTaskTree(tasks.value, {
			childOrder: viewConfiguration.value.row_order === 'manual' ? 'position' : 'relation',
		})
	},
	{deep: true, immediate: true},
)

// Derive rows, bars and cells from the row model
watch(
	[tasks, filters, viewConfiguration, () => props.defaultTaskStartDate, () => props.defaultTaskEndDate],
	() => {
		const bars = new Map<number, GanttBarModel>()
		const barOf = (node: GanttTaskTreeNode) => {
			let bar = bars.get(node.task.id)
			if (!bar) {
				bar = transformTaskToGanttBar(node)
				bars.set(node.task.id, bar)
			}
			return bar
		}

		// A task has a row when it has a date or "show tasks without dates" is on, and its bar overlaps the date range
		const isTaskShown = (node: GanttTaskTreeNode) => {
			const hasAnyDate = Boolean(
				parseDateOrNull(node.task.start_date)
				|| parseDateOrNull(node.task.end_date)
				|| parseDateOrNull(node.task.due_date)
				|| node.hasDerivedDates,
			)
			if (!filters.value.showTasksWithoutDates && !hasAnyDate) {
				return false
			}
			const bar = barOf(node)
			return !(bar.start > dateToDate.value || bar.end < dateFromDate.value)
		}

		const rows = buildGanttRows(tasks.value, {configuration: viewConfiguration.value, isTaskShown})
		const cells: Record<string, string[]> = {}
		for (const row of rows) {
			cells[row.id] = timelineData.value.map((_, dayIndex) => `${row.id}-cell-${dayIndex}`)
		}

		chartRows.value = rows
		ganttRows.value = rows.map(row => row.id)
		// A section row has no bars; it still counts as a row of ROW_HEIGHT everywhere
		ganttBars.value = rows.map(row => row.kind === 'task' ? [barOf(row.node)] : [])
		cellsByRow.value = cells
	},
	{deep: true, immediate: true},
)

// Compute bar positions for arrow rendering
const ROW_HEIGHT = 40

const barPositions = computed(() => {
	const positions = new Map<number, GanttBarPosition>()
	const ds = dragState.value
	const dragPixelOffset = ds ? ds.currentDays * dayWidthPixels.value : 0

	ganttBars.value.forEach((rowBars, rowIndex) => {
		for (const bar of rowBars) {
			const taskId = Number(bar.id)
			let x = computeBarX(bar.start)
			let width = computeBarWidth(bar)
			const y = rowIndex * ROW_HEIGHT + ROW_HEIGHT / 2

			// Apply drag/resize offset for the active bar
			if (ds && bar.id === ds.barId && dragPixelOffset !== 0) {
				if (isDragging.value) {
					x += dragPixelOffset
				} else if (isResizing.value) {
					if (ds.edge === 'start') {
						x += dragPixelOffset
						width -= dragPixelOffset
					} else {
						width += dragPixelOffset
					}
				}
			}

			positions.set(taskId, {x, y, width, rowIndex})
		}
	})

	return positions
})

function computeBarX(date: Date): number {
	const diff = Math.ceil(
		(roundToNaturalDayBoundary(date, true).getTime() - dateFromDate.value.getTime()) /
		MILLISECONDS_A_DAY,
	)
	return diff * dayWidthPixels.value
}

function computeBarWidth(bar: GanttBarModel): number {
	return getNaturalDayCount(bar.start, bar.end) * dayWidthPixels.value
}

// Compute relation arrows
const relationArrows = computed<GanttArrow[]>(() => {
	return buildRelationArrows(tasks.value, barPositions.value, hiddenToAncestor.value)
})

const totalHeight = computed(() => ganttRows.value.length * ROW_HEIGHT)

// Compute parent-child group bands for visual grouping background
const GROUP_BAND_PADDING = 12

const parentGroupBands = computed(() => {
	const bands: Array<{ startIndex: number; endIndex: number; left: number; width: number }> = []
	const bars = ganttBars.value
	const positions = barPositions.value

	for (let i = 0; i < bars.length; i++) {
		const bar = bars[i]?.[0]
		if (!bar?.meta?.isParent) continue

		const parentLevel = bar.meta.indentLevel ?? 0
		let endIndex = i

		// Find last consecutive child with deeper indent
		for (let j = i + 1; j < bars.length; j++) {
			const childBar = bars[j]?.[0]
			const childLevel = childBar?.meta?.indentLevel ?? 0
			if (childLevel <= parentLevel) break
			endIndex = j
		}

		// Only create a band if there are actual children visible
		if (endIndex > i) {
			// Compute horizontal extent from bar positions
			let minX = Infinity
			let maxX = -Infinity

			for (let k = i; k <= endIndex; k++) {
				const taskId = Number(bars[k]?.[0]?.id)
				const pos = positions.get(taskId)
				if (!pos) continue
				minX = Math.min(minX, pos.x)
				maxX = Math.max(maxX, pos.x + pos.width)
			}

			if (minX < Infinity) {
				bands.push({
					startIndex: i,
					endIndex,
					left: minX - GROUP_BAND_PADDING,
					width: maxX - minX + GROUP_BAND_PADDING * 2,
				})
			}
		}
	}

	return bands
})

const reorderRows = computed(() => toReorderRows(chartRows.value, tasks.value))

const rowDrag = ref<{index: number, reorder: RowReorder | null} | null>(null)
let stopRowDragListeners: (() => void) | null = null

// A dragged section takes its task rows with it; a dragged task row only dims itself (its subtasks move with it in the drop).
function isRowDimmed(index: number): boolean {
	const dragIndex = rowDrag.value?.index
	if (dragIndex === undefined) return false
	if (index === dragIndex) return true
	if (chartRows.value[dragIndex]?.kind !== 'section') return false

	// The rows after the dragged section row, up to the next section row
	for (let i = dragIndex + 1; i < chartRows.value.length; i++) {
		if (chartRows.value[i].kind === 'section') return false
		if (i === index) return true
	}
	return false
}

const AUTO_SCROLL_EDGE_PX = 48
const AUTO_SCROLL_STEP_PX = 12

function startRowDrag(index: number, event: PointerEvent) {
	event.preventDefault()
	const dragged = chartRows.value[index]
	if (!dragged) return

	stopRowDragListeners?.()
	const rowsElement = (event.currentTarget as HTMLElement).closest('.gantt-rows') as HTMLElement
	// The rows can change while dragging (a refetch); follow the dragged row by its id
	const currentIndex = () => chartRows.value.findIndex(row => row.id === dragged.id)

	let lastPointerY = event.clientY
	let scrollFrame = 0

	rowDrag.value = {index, reorder: null}
	setCursor('grabbing')

	const updateDropSlot = () => {
		const draggedIndex = currentIndex()
		if (draggedIndex === -1) return
		const offset = lastPointerY - rowsElement.getBoundingClientRect().top
		const slot = Math.min(Math.max(Math.round(offset / ROW_HEIGHT), 0), chartRows.value.length)
		// A task stays in its section: a slot over another section is not a drop target
		const allowed = taskDropSlotRange(chartRows.value, draggedIndex)
		const outsideSection = allowed !== null && (slot < allowed.min || slot > allowed.max)
		rowDrag.value = {
			index: draggedIndex,
			reorder: outsideSection ? null : getRowReorder(reorderRows.value, draggedIndex, slot),
		}
	}

	// The container scrolls while the pointer is held near its top or bottom edge; the drop slot follows the scrolling
	const autoScroll = () => {
		scrollFrame = requestAnimationFrame(autoScroll)

		const container = ganttContainer.value
		if (!container) return
		const rect = container.getBoundingClientRect()
		let step = 0
		if (lastPointerY < rect.top + AUTO_SCROLL_EDGE_PX) {
			step = -AUTO_SCROLL_STEP_PX
		} else if (lastPointerY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
			step = AUTO_SCROLL_STEP_PX
		}
		if (step === 0) return

		const before = container.scrollTop
		container.scrollTop = before + step
		if (container.scrollTop !== before) {
			updateDropSlot()
		}
	}

	const handleMove = (e: PointerEvent) => {
		lastPointerY = e.clientY
		updateDropSlot()
	}

	const handleStop = () => {
		stopRowDragListeners?.()
		const reorder = rowDrag.value?.reorder
		const draggedIndex = currentIndex()
		const row = chartRows.value[draggedIndex]
		if (reorder && row?.kind === 'task') {
			emit('update:position', row.node.task.id, reorder.position)
		} else if (reorder && row?.kind === 'section') {
			const order = sectionOrderAfterDrop(chartRows.value, draggedIndex, reorder)
			if (order) {
				updateConfiguration(applySectionOrder(viewConfiguration.value, order, row.section.key))
			}
		}
		rowDrag.value = null
	}

	const handleCancel = () => {
		stopRowDragListeners?.()
		rowDrag.value = null
	}

	stopRowDragListeners = () => {
		document.removeEventListener('pointermove', handleMove)
		document.removeEventListener('pointerup', handleStop)
		document.removeEventListener('pointercancel', handleCancel)
		cancelAnimationFrame(scrollFrame)
		clearCursor()
		stopRowDragListeners = null
	}
	document.addEventListener('pointermove', handleMove)
	document.addEventListener('pointerup', handleStop)
	document.addEventListener('pointercancel', handleCancel)
	scrollFrame = requestAnimationFrame(autoScroll)
}

function updateGanttTask(id: string, newStart: Date, newEnd: Date) {
	const task = tasks.value.get(Number(id))
	if (!task) return

	const update: ITaskPartialWithId = {
		id: Number(id),
	}

	const hasStartDate = Boolean(parseDateOrNull(task.start_date))
	const hasEndDate = Boolean(parseDateOrNull(task.end_date))
	const hasDueDate = Boolean(parseDateOrNull(task.due_date))

	if (hasStartDate && hasEndDate) {
		// Both dates exist — update both
		update.start_date = roundToNaturalDayBoundary(newStart, true).toISOString()
		update.end_date = roundToNaturalDayBoundary(newEnd).toISOString()
	} else if (hasStartDate && !hasEndDate && hasDueDate) {
		// startDate + dueDate (no endDate) — treat as fully dated
		update.start_date = roundToNaturalDayBoundary(newStart, true).toISOString()
		update.due_date = roundToNaturalDayBoundary(newEnd).toISOString()
	} else if (hasStartDate && !hasEndDate) {
		// startOnly — only update startDate, don't persist the synthetic end
		update.start_date = roundToNaturalDayBoundary(newStart, true).toISOString()
	} else if (!hasStartDate && (hasEndDate || hasDueDate)) {
		// endOnly / dueOnly — only update the end side
		if (hasEndDate) {
			update.end_date = roundToNaturalDayBoundary(newEnd).toISOString()
		}
		if (hasDueDate) {
			update.due_date = roundToNaturalDayBoundary(newEnd).toISOString()
		}
	} else {
		// No dates at all — update both (existing behavior for dateless tasks)
		update.start_date = roundToNaturalDayBoundary(newStart, true).toISOString()
		update.end_date = roundToNaturalDayBoundary(newEnd).toISOString()
	}

	emit('update:task', update)
}

function openTask(bar: GanttBarModel) {
	openTaskById(bar.id)
}

function openTaskById(id: string | number) {
	router.push({
		name: 'task.detail',
		params: {id: String(id)},
		state: {backdropView: router.currentRoute.value.fullPath},
	})
}

// Double-click and drag detection
let lastClickTime = 0
let dragStarted = false

const DOUBLE_CLICK_THRESHOLD_MS = 500
const DRAG_THRESHOLD_PIXELS = 5

function handleBarPointerDown(bar: GanttBarModel, event: PointerEvent) {
	event.preventDefault()
	
	const barIndex = ganttBars.value.findIndex(barGroup => barGroup.some(b => b.id === bar.id))
	if (barIndex !== -1 && ganttRows.value[barIndex]) {
		focusTaskBar(ganttRows.value[barIndex])
	}
	
	const currentTime = Date.now()
	const timeDiff = currentTime - lastClickTime
	
	if (timeDiff < DOUBLE_CLICK_THRESHOLD_MS) {	
		openTask(bar)
		lastClickTime = 0
		return
	}
	
	lastClickTime = currentTime
	dragStarted = false
	
	const startX = event.clientX
	const startY = event.clientY
	
	const handleMove = (e: PointerEvent) => {
		const diffX = Math.abs(e.clientX - startX)
		const diffY = Math.abs(e.clientY - startY)
		
		// Start drag if mouse moved more than threshhold
		if (!dragStarted && (diffX > DRAG_THRESHOLD_PIXELS || diffY > DRAG_THRESHOLD_PIXELS)) {	
			dragStarted = true
			document.removeEventListener('pointermove', handleMove)
			document.removeEventListener('pointerup', handleStop)
			startDrag(bar, event)
		}
	}
	
	const handleStop = () => {
		document.removeEventListener('pointermove', handleMove)
		document.removeEventListener('pointerup', handleStop)
		// If no drag was started, this was just a click (do nothing)
	}
	
	document.addEventListener('pointermove', handleMove)
	document.addEventListener('pointerup', handleStop)
}

function setCursor(cursor: string, barElement?: Element | null) {
	document.body.style.setProperty('cursor', cursor, 'important')
	if (barElement) {
		(barElement as HTMLElement).style.setProperty('cursor', cursor, 'important')
	}
}

function clearCursor(barElement?: Element | null) {
	document.body.style.removeProperty('cursor')
	if (barElement) {
		(barElement as HTMLElement).style.removeProperty('cursor')
	}
}

function startDrag(bar: GanttBarModel, event: PointerEvent) {
	event.preventDefault()
	
	isDragging.value = true
	dragState.value = {
		barId: bar.id,
		startX: event.clientX,
		originalStart: new Date(bar.start),
		originalEnd: new Date(bar.end),
		currentDays: 0,
	}
	
	const barGroup = (event.target as Element).closest('g')
	const barElement = barGroup?.querySelector('.gantt-bar')
	setCursor('grabbing', barElement)
	
	const handleMove = (e: PointerEvent) => {
		if (!dragState.value || !isDragging.value) return
		
		const diff = e.clientX - dragState.value.startX
		const days = Math.round(diff / dayWidthPixels.value)
		
		if (days !== dragState.value.currentDays) {
			dragState.value.currentDays = days
		}
	}
	
	const handleStop = () => {
		if (dragMoveHandler) {
			document.removeEventListener('pointermove', dragMoveHandler)
			dragMoveHandler = null
		}
		if (dragStopHandler) {
			document.removeEventListener('pointerup', dragStopHandler)
			dragStopHandler = null
		}
		
		clearCursor(barElement)
		
		if (dragState.value && dragState.value.currentDays !== 0) {
			const newStart = new Date(dragState.value.originalStart)
			newStart.setDate(newStart.getDate() + dragState.value.currentDays)
			const newEnd = new Date(dragState.value.originalEnd)
			newEnd.setDate(newEnd.getDate() + dragState.value.currentDays)
			
			updateGanttTask(bar.id, newStart, newEnd)
		}
		
		isDragging.value = false
		dragState.value = null
	}
	
	// Store handlers for cleanup
	dragMoveHandler = handleMove
	dragStopHandler = handleStop
	
	document.addEventListener('pointermove', handleMove)
	document.addEventListener('pointerup', handleStop)
}

function startResize(bar: GanttBarModel, edge: 'start' | 'end', event: PointerEvent) {
	event.preventDefault()
	event.stopPropagation() // Prevent drag from triggering
	
	isResizing.value = true
	dragState.value = {
		barId: bar.id,
		startX: event.clientX,
		originalStart: new Date(bar.start),
		originalEnd: new Date(bar.end),
		currentDays: 0,
		edge,
	}
	
	const barGroup = (event.target as Element).closest('g')
	const barElement = barGroup?.querySelector('.gantt-bar')
	setCursor('col-resize', barElement)
	
	const handleMove = (e: PointerEvent) => {
		if (!dragState.value || !isResizing.value) return
		
		const diff = e.clientX - dragState.value.startX
		const days = Math.round(diff / dayWidthPixels.value)
		
		if (edge === 'start') {
			const newStart = new Date(dragState.value.originalStart)
			newStart.setDate(newStart.getDate() + days)
			if (newStart >= dragState.value.originalEnd) return
		} else {
			const newEnd = new Date(dragState.value.originalEnd)
			newEnd.setDate(newEnd.getDate() + days)
			if (newEnd <= dragState.value.originalStart) return
		}
		
		if (days !== dragState.value.currentDays) {
			dragState.value.currentDays = days
		}
	}
	
	const handleStop = () => {
		if (dragMoveHandler) {
			document.removeEventListener('pointermove', dragMoveHandler)
			dragMoveHandler = null
		}
		if (dragStopHandler) {
			document.removeEventListener('pointerup', dragStopHandler)
			dragStopHandler = null
		}
		
		clearCursor(barElement)
		
		if (dragState.value && dragState.value.currentDays !== 0) {
			if (edge === 'start') {
				const newStart = new Date(dragState.value.originalStart)
				newStart.setDate(newStart.getDate() + dragState.value.currentDays)
				
				// Ensure start doesn't go past end
				if (newStart < dragState.value.originalEnd) {
					updateGanttTask(bar.id, newStart, dragState.value.originalEnd)
				}
			} else {
				const newEnd = new Date(dragState.value.originalEnd)
				newEnd.setDate(newEnd.getDate() + dragState.value.currentDays)
				
				// Ensure end doesn't go before start
				if (newEnd > dragState.value.originalStart) {
					updateGanttTask(bar.id, dragState.value.originalStart, newEnd)
				}
			}
		}
		
		isResizing.value = false
		dragState.value = null
	}
	
	// Store handlers for cleanup
	dragMoveHandler = handleMove
	dragStopHandler = handleStop
	
	document.addEventListener('pointermove', handleMove)
	document.addEventListener('pointerup', handleStop)
}

function handleFocusChange(payload: { row: string | null; cell: number | null }) {
	currentFocusedRow.value = payload.row
	currentFocusedCell.value = payload.cell
}

function handleEnterPressed(payload: { row: string; cell: number }) {
	const rowIndex = ganttRows.value.indexOf(payload.row)
	const row = chartRows.value[rowIndex]
	if (row?.kind === 'section') {
		toggleSection(row.section.key)
		return
	}
	const bar = ganttBars.value[rowIndex]?.[0]
	if (bar) {
		openTask(bar)
	}
}

function focusTaskBar(rowId: string) {
	setTimeout(() => {
		const taskBarElement = document.querySelector(`[data-row-id="${rowId}"] [role="slider"]`) as HTMLElement
		if (taskBarElement) {
			taskBarElement.focus({preventScroll: true})
		}
	}, 0)
}

onUnmounted(() => {
	if (dragMoveHandler) {
		document.removeEventListener('pointermove', dragMoveHandler)
		dragMoveHandler = null
	}
	if (dragStopHandler) {
		document.removeEventListener('pointerup', dragStopHandler)
		dragStopHandler = null
	}
	stopRowDragListeners?.()
	document.body.style.removeProperty('cursor')
})
</script>

<style scoped lang="scss">
// The chart is its own scroll area in both directions, so the date header (sticky to
// the top of this box) stays on screen while the rows scroll. max-block-size keeps a
// short chart short; the 1rem leaves room for the task form's top margin and the page edge.
.gantt-container {
	overflow: auto;
	min-inline-size: 100%;
	max-block-size: calc(100vh - #{$navbar-height} - 1rem);
	max-block-size: calc(100dvh - #{$navbar-height} - 1rem);
}

// Sticks to the top of .gantt-container. Above rows, bars, grips (z-index 5 inside
// .gantt-rows, which is a stacking context at z-index 2), the drop indicator and the arrows.
.gantt-header-row {
	display: flex;
	position: sticky;
	inset-block-start: var(--gantt-header-offset, 0);
	z-index: 10;
	background: var(--white);
}

// Same height as the header (stretched by the flex row), same bottom border. Its width and the
// padding that lines the heading up with the task names are set inline (they follow the chart width).
.gantt-header-corner {
	position: sticky;
	inset-inline-start: 0;
	z-index: 11;
	display: flex;
	flex: none;
	align-items: flex-end;
	box-sizing: border-box;
	background: var(--white);
	border-block-end: 1px solid var(--grey-200);
}

.gantt-header-corner-title {
	min-inline-size: 0;
	padding-block-end: .35rem;
	padding-inline: 8px .25rem;
	overflow: hidden;
	font-size: .8rem;
	font-weight: 600;
	color: var(--grey-500);
	text-overflow: ellipsis;
	white-space: nowrap;
}

.gantt-chart-wrapper {
	inline-size: max-content;
	min-inline-size: 100%;
	position: relative;
}

.gantt-rows-container {
	position: relative;
}

.gantt-group-band {
	position: absolute;
	background: hsla(var(--primary-h), var(--primary-s), var(--primary-l), 0.06);
	border: 1px solid hsla(var(--primary-h), var(--primary-s), var(--primary-l), 0.12);
	border-radius: 6px;
	pointer-events: none;
	z-index: 1;
}

.gantt-rows {
	position: relative;
	z-index: 2;
}

.gantt-row-inner {
	display: flex;
	align-items: center;
}

.gantt-row-content {
	position: relative;
	min-block-size: 40px;
	inline-size: 100%;
}

// The grip and the task name, one block that is sticky and opaque so it stays reachable while the
// timeline scrolls and bars pass underneath; above the bar layer (.gantt-row-bars, z-index 4).
.gantt-row-lead {
	position: sticky;
	inset-inline-start: 0;
	z-index: 5;
	display: flex;
	flex: none;
	align-items: center;
	box-sizing: border-box;
	block-size: 40px;
	// Same tint as .bg-row in GanttRow, over the opaque base (it is not plain white in the dark theme).
	background: linear-gradient(
		hsla(var(--white-h), var(--white-s), var(--white-l), .15),
		hsla(var(--white-h), var(--white-s), var(--white-l), .15)
	), var(--white);

	// Same tint as .bg-row-alt in GanttRow, over the opaque base.
	&.is-alt {
		background: linear-gradient(hsla(var(--grey-100-hsl), .5), hsla(var(--grey-100-hsl), .5)), var(--white);
	}
}

// The line between the name column and the timeline
.gantt-row-lead.has-name {
	border-inline-end: 1px solid var(--grey-200);
}

.gantt-row-grip {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	inline-size: v-bind(gripWidth);
	block-size: 40px;
	padding: 0;
	border: 0;
	background: transparent;
	color: var(--grey-400);
	cursor: grab;
	touch-action: none;

	&:hover,
	&:focus-visible {
		color: var(--grey-700);
	}
}

.gantt-row-name {
	display: flex;
	flex: 1 1 0;
	align-items: center;
	min-inline-size: 0;
	block-size: 100%;
	padding-block: 0;
	padding-inline-end: .5rem;
	border: 0;
	background: transparent;
	color: var(--grey-800);
	font-size: .85rem;
	text-align: start;
	overflow: hidden;
	cursor: pointer;

	// Up to two lines in the 40px row, so a narrow column (a phone) still shows most of a name
	.gantt-row-name-text {
		display: -webkit-box;
		min-inline-size: 0;
		overflow: hidden;
		line-height: 1.2;
		overflow-wrap: anywhere;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
	}

	&:hover,
	&:focus-visible {
		color: var(--primary);
	}

	&.is-done {
		color: var(--grey-500);
		text-decoration: line-through;
	}
}

.is-row-dragged {
	opacity: .5;
}

.gantt-row-drop-indicator {
	position: absolute;
	inset-inline: 0;
	z-index: 4;
	border-block-start: 2px dashed var(--primary);
	pointer-events: none;
}
</style>
