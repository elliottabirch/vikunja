import {toValue, watch, type MaybeRefOrGetter, type Ref} from 'vue'
import type {RouteLocationNormalized, LocationQueryRaw} from 'vue-router'

import {useViewFiltersStore} from '@/stores/viewFilters'

import {isoToKebabDate} from '@/helpers/time/isoToKebabDate'
import {parseDateProp} from '@/helpers/time/parseDateProp'
import {parseBooleanProp} from '@/helpers/time/parseBooleanProp'
import {useRouteFilters, type UseRouteFiltersReturn} from '@/composables/useRouteFilters'
import {useGanttTaskList, type UseGanttTaskListReturn} from './useGanttTaskList'

import type {TaskFilterParams} from '@/client/queries/tasks'
import type {GanttRowOrder} from '@/helpers/ganttViewConfiguration'

import type {DateISO} from '@/types/DateISO'
import type {DateKebab} from '@/types/DateKebab'

// convenient internal filter object
export interface GanttFilters {
	projectId: number
	viewId: number,
	dateFrom: DateISO
	dateTo: DateISO
	showTasksWithoutDates: boolean
	// Mirror of the row order argument of useGanttFilters (it comes from the shared view settings,
	// not from the URL). Kept here because the chart in this branch still reads filters.order.
	order: GanttOrder
}

// 'manual' shows rows in the order saved for the view (task positions), 'startDate' sorts them by date.
export type GanttOrder = 'startDate' | 'manual'

function rowOrderToGanttOrder(rowOrder: GanttRowOrder): GanttOrder {
	return rowOrder === 'manual' ? 'manual' : 'startDate'
}

const DEFAULT_SHOW_TASKS_WITHOUT_DATES = false

const DEFAULT_DATEFROM_DAY_OFFSET = -15
const DEFAULT_DATETO_DAY_OFFSET = +55

const now = new Date()

function getDefaultDateFrom() {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + DEFAULT_DATEFROM_DAY_OFFSET).toISOString()
}

function getDefaultDateTo() {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + DEFAULT_DATETO_DAY_OFFSET).toISOString()
}

// FIXME: use zod for this
function ganttRouteToFilters(route: Partial<RouteLocationNormalized>, projectId: number, viewId: number, order: GanttOrder): GanttFilters {
	return {
		projectId,
		viewId,
		dateFrom: parseDateProp(route.query?.dateFrom as DateKebab) || getDefaultDateFrom(),
		dateTo: parseDateProp(route.query?.dateTo as DateKebab) || getDefaultDateTo(),
		showTasksWithoutDates: parseBooleanProp(route.query?.showTasksWithoutDates as string) || DEFAULT_SHOW_TASKS_WITHOUT_DATES,
		// The row order is not read from the URL: an old ?order=manual link is ignored.
		order,
	}
}

function ganttGetDefaultFilters(projectId: number, viewId: number, order: GanttOrder): GanttFilters {
	return ganttRouteToFilters({}, projectId, viewId, order)
}

// FIXME: use zod for this
function ganttFiltersToRoute(filters: GanttFilters) {
	let query: Record<string, string> = {}
	if (
		filters.dateFrom !== getDefaultDateFrom() ||
		filters.dateTo !== getDefaultDateTo()
	) {
		query = {
			dateFrom: isoToKebabDate(filters.dateFrom),
			dateTo: isoToKebabDate(filters.dateTo),
		}
	}

	if (filters.showTasksWithoutDates) {
		query.showTasksWithoutDates = String(filters.showTasksWithoutDates)
	}

	return {
		name: 'project.view',
		params: {
			projectId: filters.projectId,
			viewId: filters.viewId,
		},
		query,
	}
}

function ganttFiltersToApiParams(filters: GanttFilters): TaskFilterParams {
	const dateFrom = isoToKebabDate(filters.dateFrom)
	const dateTo = isoToKebabDate(filters.dateTo)

	return {
		...(filters.order === 'manual'
			? {sort_by: ['position', 'id'], order_by: ['asc', 'asc']}
			: {sort_by: ['start_date', 'done', 'id'], order_by: ['asc', 'asc', 'desc']}),
		filter: '(' +
			'(start_date >= "' + dateFrom + '" && start_date <= "' + dateTo + '") || ' +
			'(end_date >= "' + dateFrom + '" && end_date <= "' + dateTo + '") || ' +
			'(due_date >= "' + dateFrom + '" && due_date <= "' + dateTo + '") || ' +
			'(start_date <= "' + dateFrom + '" && end_date >= "' + dateTo + '")' +
			')',
		filter_include_nulls: filters.showTasksWithoutDates,
		expand: ['subtasks'],
	}
}

export type UseGanttFiltersReturn =
	UseRouteFiltersReturn<GanttFilters> &
	UseGanttTaskListReturn

export function useGanttFilters(
	route: Ref<RouteLocationNormalized>,
	projectId: Ref<number>,
	viewId: Ref<number>,
	rowOrder: MaybeRefOrGetter<GanttRowOrder>,
): UseGanttFiltersReturn {
	const viewFiltersStore = useViewFiltersStore()
	const currentOrder = () => rowOrderToGanttOrder(toValue(rowOrder))

	// Ids come from the props and not from the route: while the task detail modal is open, gantt
	// renders as its backdrop and the current route is the task, without any project params.
	const {
		filters,
		hasDefaultFilters,
		setDefaultFilters,
	} = useRouteFilters<GanttFilters>(
		route,
		() => ganttGetDefaultFilters(projectId.value, viewId.value, currentOrder()),
		r => ganttRouteToFilters(r, projectId.value, viewId.value, currentOrder()),
		ganttFiltersToRoute,
		['project.view'],
	)

	// Follow the row order from the shared settings. Nothing about it goes into the URL or the store.
	watch(
		currentOrder,
		order => {
			filters.value.order = order
		},
		{flush: 'sync'},
	)

	// Sync filters to store whenever they change (for view tab navigation)
	watch(
		filters,
		(newFilters) => {
			const routeLocation = ganttFiltersToRoute(newFilters)
			const query = routeLocation.query as LocationQueryRaw
			if (query && Object.keys(query).length > 0) {
				viewFiltersStore.setViewQuery(viewId.value, query)
			} else {
				viewFiltersStore.clearViewQuery(viewId.value)
			}
		},
		{immediate: true, deep: true},
	)

	const {
		tasks,
		loadTasks,

		isLoading,
		addTask,
		updateTask,
	} = useGanttTaskList<GanttFilters>(filters, ganttFiltersToApiParams, viewId)

	return {
		filters,
		hasDefaultFilters,
		setDefaultFilters,

		tasks,
		loadTasks,

		isLoading,
		addTask,
		updateTask,
	}
}
