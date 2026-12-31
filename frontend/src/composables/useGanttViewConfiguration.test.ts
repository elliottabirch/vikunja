import {effectScope, nextTick, ref, type EffectScope} from 'vue'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {PERMISSIONS} from '@/constants/permissions'
import {normalizeProject, type ProjectResponse} from '@/client/queries/projects'
import {
	setGroupBy,
	toggleCollapsedSection,
	toggleCollapsedTask,
	type GanttViewConfiguration,
} from '@/helpers/ganttViewConfiguration'

const useQuery = vi.hoisted(() => vi.fn())
const mutateAsync = vi.hoisted(() => vi.fn())
const showError = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/vue-query', async importOriginal => ({
	...await importOriginal<typeof import('@tanstack/vue-query')>(),
	useQuery,
}))

vi.mock('@/client/queries/projectViews', async importOriginal => ({
	...await importOriginal<typeof import('@/client/queries/projectViews')>(),
	useUpdateProjectViewMutation: () => ({mutateAsync}),
}))

vi.mock('@/message', () => ({error: showError}))

// The app-wide i18n instance needs the vite i18n plugin's virtual modules, which a plain unit test does not get.
vi.mock('@/i18n', () => ({i18n: {global: {t: (key: string) => key}}}))

import {useGanttViewConfiguration} from './useGanttViewConfiguration'

const GANTT_VIEW = {
	id: 10,
	project_id: 1,
	title: 'Timeline',
	view_kind: 'gantt' as const,
	position: 3,
	filter: {filter: 'done = false', filter_include_nulls: true, s: '', sort_by: ['id'], order_by: ['asc']},
	gantt_configuration: {
		group_by: 'none',
		row_order: 'start_date',
		section_order: [],
		collapsed_sections: [],
		collapsed_tasks: [],
	} as GanttViewConfiguration,
}

const OTHER_VIEW = {
	id: 11,
	project_id: 1,
	title: 'Other timeline',
	view_kind: 'gantt' as const,
	position: 4,
	gantt_configuration: null,
}

function makeProject(maxPermission: number, views = [GANTT_VIEW, OTHER_VIEW]): ProjectResponse {
	return normalizeProject({id: 1, title: 'House', max_permission: maxPermission, views} as never)
}

const scopes: EffectScope[] = []

function setup(project: ProjectResponse, initialViewId = 10) {
	const data = ref<ProjectResponse | undefined>(project)
	useQuery.mockReturnValue({data})
	const viewId = ref(initialViewId)
	const scope = effectScope()
	scopes.push(scope)
	const state = scope.run(() => useGanttViewConfiguration(() => 1, viewId))!
	return {data, viewId, scope, ...state}
}

function lastRequest() {
	const calls = mutateAsync.mock.calls
	return calls[calls.length - 1][0]
}

describe('useGanttViewConfiguration', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		useQuery.mockReset()
		mutateAsync.mockReset()
		mutateAsync.mockResolvedValue(undefined)
		showError.mockReset()
	})

	afterEach(() => {
		scopes.splice(0).forEach(scope => scope.stop())
		vi.useRealTimers()
	})

	it('reads the configuration of the view, with defaults for a view that was never configured', () => {
		const {configuration} = setup(makeProject(PERMISSIONS.ADMIN))
		expect(configuration.value).toEqual(GANTT_VIEW.gantt_configuration)

		const {configuration: other} = setup(makeProject(PERMISSIONS.ADMIN), 11)
		expect(other.value).toEqual({
			group_by: 'none',
			row_order: 'start_date',
			section_order: [],
			collapsed_sections: [],
			collapsed_tasks: [],
		})
	})

	it('allows saving only for a project admin', () => {
		expect(setup(makeProject(PERMISSIONS.ADMIN)).canSave.value).toBe(true)
		expect(setup(makeProject(PERMISSIONS.READ_WRITE)).canSave.value).toBe(false)
		expect(setup(makeProject(PERMISSIONS.READ)).canSave.value).toBe(false)
	})

	it('makes no request when nothing changed', async () => {
		const {update, configuration} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => current)
		update(current => setGroupBy(current, 'none'))
		await vi.advanceTimersByTimeAsync(1000)
		expect(mutateAsync).not.toHaveBeenCalled()
		expect(configuration.value.group_by).toBe('none')
	})

	it('shows a change at once and saves it after 400 ms', async () => {
		const {update, configuration} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		expect(configuration.value.group_by).toBe('label')

		await vi.advanceTimersByTimeAsync(399)
		expect(mutateAsync).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(mutateAsync).toHaveBeenCalledTimes(1)
		expect(lastRequest()).toMatchObject({projectId: 1, viewId: 10})
		expect(lastRequest().view.gantt_configuration.group_by).toBe('label')
	})

	it('makes one request for three quick updates, carrying the last value', async () => {
		const {update, configuration} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		await vi.advanceTimersByTimeAsync(200)
		update(current => toggleCollapsedSection(current, 4))
		await vi.advanceTimersByTimeAsync(200)
		update(current => toggleCollapsedTask(current, 77))
		expect(configuration.value).toMatchObject({group_by: 'label', collapsed_sections: [4], collapsed_tasks: [77]})

		await vi.advanceTimersByTimeAsync(399)
		expect(mutateAsync).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(mutateAsync).toHaveBeenCalledTimes(1)
		expect(lastRequest().view.gantt_configuration).toEqual({
			group_by: 'label',
			row_order: 'start_date',
			section_order: [],
			collapsed_sections: [4],
			collapsed_tasks: [77],
		})
	})

	it('keeps the title, filter and position of the view in the request body', async () => {
		const {update} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		await vi.advanceTimersByTimeAsync(400)

		const {view} = lastRequest()
		expect(view.title).toBe('Timeline')
		expect(view.view_kind).toBe('gantt')
		expect(view.position).toBe(3)
		expect(view.filter).toMatchObject({filter: 'done = false', filter_include_nulls: true})
	})

	it('sends at most 900 entries per list', async () => {
		const {update} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => ({...current, collapsed_tasks: Array.from({length: 1200}, (_, index) => index + 1)}))
		await vi.advanceTimersByTimeAsync(400)
		expect(lastRequest().view.gantt_configuration.collapsed_tasks).toHaveLength(900)
	})

	it('sends no request for a user who cannot save, and still shows the change', async () => {
		const {update, configuration} = setup(makeProject(PERMISSIONS.READ_WRITE))
		update(current => toggleCollapsedSection(current, 4))
		expect(configuration.value.collapsed_sections).toEqual([4])

		await vi.advanceTimersByTimeAsync(2000)
		expect(mutateAsync).not.toHaveBeenCalled()
		expect(configuration.value.collapsed_sections).toEqual([4])
	})

	it('falls back to the server value and shows the error when the save fails', async () => {
		mutateAsync.mockRejectedValue(new Error('forbidden'))
		const {update, configuration} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		expect(configuration.value.group_by).toBe('label')

		await vi.advanceTimersByTimeAsync(400)
		expect(mutateAsync).toHaveBeenCalledTimes(1)
		expect(configuration.value.group_by).toBe('none')
		expect(showError).toHaveBeenCalledTimes(1)
	})

	it('keeps showing the change while the save is outstanding, then follows the server', async () => {
		let finish: () => void = () => {}
		mutateAsync.mockReturnValue(new Promise<void>(resolve => {
			finish = resolve
		}))
		const {update, configuration, data} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		await vi.advanceTimersByTimeAsync(400)
		expect(configuration.value.group_by).toBe('label')

		// The mutation patches the view in the cache, then the request resolves.
		data.value = makeProject(PERMISSIONS.ADMIN, [
			{...GANTT_VIEW, gantt_configuration: {...GANTT_VIEW.gantt_configuration, group_by: 'label'}},
			OTHER_VIEW,
		])
		finish()
		await vi.advanceTimersByTimeAsync(0)
		expect(configuration.value.group_by).toBe('label')
	})

	it('sends what is waiting when the view changes, and drops the local value', async () => {
		const {update, configuration, viewId} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		expect(mutateAsync).not.toHaveBeenCalled()

		viewId.value = 11
		await nextTick()
		expect(mutateAsync).toHaveBeenCalledTimes(1)
		expect(lastRequest()).toMatchObject({projectId: 1, viewId: 10})
		expect(lastRequest().view.gantt_configuration.group_by).toBe('label')
		// The other view shows its own configuration, not the pending one.
		expect(configuration.value.group_by).toBe('none')

		await vi.advanceTimersByTimeAsync(1000)
		expect(mutateAsync).toHaveBeenCalledTimes(1)
	})

	it('drops a local change of a user who cannot save when the view changes', async () => {
		const {update, configuration, viewId} = setup(makeProject(PERMISSIONS.READ_WRITE))
		update(current => setGroupBy(current, 'label'))
		viewId.value = 11
		await nextTick()
		viewId.value = 10
		await nextTick()
		expect(configuration.value.group_by).toBe('none')
		expect(mutateAsync).not.toHaveBeenCalled()
	})

	it('sends what is waiting when the scope ends', async () => {
		const {update, scope} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => setGroupBy(current, 'label'))
		scope.stop()
		expect(mutateAsync).toHaveBeenCalledTimes(1)
	})

	it('makes no request when a change is undone before the save is due', async () => {
		const {update, configuration} = setup(makeProject(PERMISSIONS.ADMIN))
		update(current => toggleCollapsedSection(current, 4))
		update(current => toggleCollapsedSection(current, 4))
		await vi.advanceTimersByTimeAsync(1000)
		expect(mutateAsync).not.toHaveBeenCalled()
		expect(configuration.value.collapsed_sections).toEqual([])
	})

	it('shows the configuration as saved by someone else when the view changes under it', () => {
		const {configuration, data} = setup(makeProject(PERMISSIONS.ADMIN))
		const saved: GanttViewConfiguration = {
			group_by: 'label',
			row_order: 'manual',
			section_order: [3, 1],
			collapsed_sections: [3],
			collapsed_tasks: [8],
		}
		data.value = makeProject(PERMISSIONS.ADMIN, [{...GANTT_VIEW, gantt_configuration: saved}, OTHER_VIEW])
		expect(configuration.value).toEqual(saved)
	})
})
