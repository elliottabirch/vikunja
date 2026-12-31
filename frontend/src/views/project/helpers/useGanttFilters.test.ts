import {beforeEach, describe, expect, it, vi} from 'vitest'
import {nextTick, reactive, ref, type Ref} from 'vue'
import type {RouteLocationNormalized} from 'vue-router'

const routerPush = vi.hoisted(() => vi.fn())
const viewFiltersStore = vi.hoisted(() => ({setViewQuery: vi.fn(), clearViewQuery: vi.fn()}))

vi.mock('vue-router', async importOriginal => ({
	...await importOriginal<typeof import('vue-router')>(),
	useRouter: () => ({
		resolve: (to: {params: {projectId: number, viewId: number}}) => ({
			fullPath: `/projects/${to.params.projectId}/${to.params.viewId}`,
		}),
		push: routerPush,
	}),
}))

vi.mock('@/stores/viewFilters', () => ({
	useViewFiltersStore: () => viewFiltersStore,
}))

const taskList = vi.hoisted(() => ({toApiParams: null as null | ((filters: unknown) => {sort_by?: string[]})}))

vi.mock('./useGanttTaskList', () => ({
	useGanttTaskList: (_filters: unknown, toApiParams: (filters: unknown) => {sort_by?: string[]}) => {
		taskList.toApiParams = toApiParams
		return {
			tasks: ref(new Map()),
			isLoading: ref(false),
			loadTasks: vi.fn(),
			addTask: vi.fn(),
			updateTask: vi.fn(),
		}
	},
}))

import {useGanttFilters} from './useGanttFilters'
import type {GanttRowOrder} from '@/helpers/ganttViewConfiguration'

function routeRef(route: Partial<RouteLocationNormalized>): Ref<RouteLocationNormalized> {
	return ref(reactive(route)) as unknown as Ref<RouteLocationNormalized>
}

describe('useGanttFilters', () => {
	beforeEach(() => {
		vi.clearAllMocks()
	})

	// The gantt view renders as the backdrop of the task detail modal, where the current route is
	// the task and has no project params.
	it('takes project and view id from the props, not from the route', () => {
		const route = routeRef({
			name: 'task.detail',
			params: {id: '3619'},
			query: {},
			fullPath: '/tasks/3619',
		})

		const {filters} = useGanttFilters(route, ref(5), ref(2759), 'start_date')

		expect(filters.value.projectId).toBe(5)
		expect(filters.value.viewId).toBe(2759)
	})

	it('reads the date range from the route query', () => {
		const route = routeRef({
			name: 'project.view',
			params: {projectId: '5', viewId: '2759'},
			query: {dateFrom: '2024-01-01', dateTo: '2024-02-01'},
			fullPath: '/projects/5/2759?dateFrom=2024-01-01&dateTo=2024-02-01',
		})

		const {filters} = useGanttFilters(route, ref(5), ref(2759), 'start_date')

		expect(filters.value.dateFrom).toBe(new Date(2024, 0, 1).toISOString())
		expect(filters.value.dateTo).toBe(new Date(2024, 1, 1).toISOString())
	})

	it('sorts by start date when the row order is start_date', () => {
		const route = routeRef({name: 'project.view', params: {projectId: '5', viewId: '2759'}, query: {}, fullPath: '/projects/5/2759'})

		const {filters} = useGanttFilters(route, ref(5), ref(2759), 'start_date')

		expect(filters.value.order).toBe('startDate')
		expect(taskList.toApiParams?.(filters.value).sort_by).toEqual(['start_date', 'done', 'id'])
	})

	it('sorts by the view position when the row order is manual', () => {
		const route = routeRef({name: 'project.view', params: {projectId: '5', viewId: '2759'}, query: {}, fullPath: '/projects/5/2759'})

		const {filters} = useGanttFilters(route, ref(5), ref(2759), 'manual')

		expect(filters.value.order).toBe('manual')
		expect(taskList.toApiParams?.(filters.value).sort_by).toEqual(['position', 'id'])
	})

	it('follows a change of the row order', () => {
		const route = routeRef({name: 'project.view', params: {projectId: '5', viewId: '2759'}, query: {}, fullPath: '/projects/5/2759'})
		const rowOrder = ref<GanttRowOrder>('start_date')

		const {filters, hasDefaultFilters} = useGanttFilters(route, ref(5), ref(2759), rowOrder)
		rowOrder.value = 'manual'

		expect(filters.value.order).toBe('manual')
		expect(taskList.toApiParams?.(filters.value).sort_by).toEqual(['position', 'id'])
		expect(hasDefaultFilters.value).toBe(true)
	})

	it('ignores an old ?order=manual link', () => {
		const route = routeRef({
			name: 'project.view',
			params: {projectId: '5', viewId: '2759'},
			query: {order: 'manual'},
			fullPath: '/projects/5/2759?order=manual',
		})

		const {filters} = useGanttFilters(route, ref(5), ref(2759), 'start_date')

		expect(filters.value.order).toBe('startDate')
		expect(taskList.toApiParams?.(filters.value).sort_by).toEqual(['start_date', 'done', 'id'])
	})

	it('keeps the row order out of the URL and the view filters store', async () => {
		const route = routeRef({name: 'project.view', params: {projectId: '5', viewId: '2759'}, query: {}, fullPath: '/projects/5/2759'})

		useGanttFilters(route, ref(5), ref(2759), 'manual')
		await nextTick()

		expect(routerPush).not.toHaveBeenCalled()
		expect(viewFiltersStore.setViewQuery).not.toHaveBeenCalled()
		expect(viewFiltersStore.clearViewQuery).toHaveBeenCalledWith(2759)
	})
})
