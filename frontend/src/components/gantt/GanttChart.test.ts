import {afterEach, describe, it, expect, vi} from 'vitest'
import {nextTick} from 'vue'
import {mount} from '@vue/test-utils'
import {createI18n} from 'vue-i18n'
import {createRouter, createMemoryHistory} from 'vue-router'

import GanttChart from './GanttChart.vue'
import GanttTimelineHeader from './GanttTimelineHeader.vue'
import GanttVerticalGridLines from './GanttVerticalGridLines.vue'
import en from '@/i18n/lang/en.json'
import {i18n as globalI18n} from '@/i18n'
import {normalizeTask, type TaskResponse} from '@/client/queries/tasks'
import type {Label, Task as ITask} from '@/client/generated'
import {nameColumnWidth} from '@/helpers/ganttNameColumn'
import {defaultGanttViewConfiguration, type GanttViewConfiguration} from '@/helpers/ganttViewConfiguration'
import type {GanttFilters} from '@/views/project/helpers/useGanttFilters'

// The section texts are added to en.json by the settings plan; the chart is tested with them here
const messages = {
	...en,
	project: {
		...en.project,
		gantt: {
			...en.project.gantt,
			noLabelSection: 'No label',
			collapseSection: 'Collapse section {section}',
			expandSection: 'Expand section {section}',
			reorderSection: 'Drag to reorder section {section}',
			sectionTaskCount: '{count} task | {count} tasks',
		},
	},
}
const i18n = createI18n({legacy: false, locale: 'en', messages: {en: messages}})

// the dayjs locale sync reads the app-wide i18n instance, not the one installed on the wrapper
globalI18n.global.locale.value = 'en'
const router = createRouter({history: createMemoryHistory(), routes: [{path: '/', component: {template: '<div/>'}}]})

const FILTERS: GanttFilters = {
	projectId: 1,
	viewId: 1,
	dateFrom: '2026-08-01T00:00:00.000Z',
	dateTo: '2026-10-01T00:00:00.000Z',
	showTasksWithoutDates: false,
	order: 'startDate',
}

function mountChart(isLoading: boolean) {
	return mount(GanttChart, {
		shallow: true,
		props: {
			isLoading,
			filters: FILTERS,
			tasks: new Map<number, TaskResponse>(),
			defaultTaskStartDate: FILTERS.dateFrom,
			defaultTaskEndDate: FILTERS.dateTo,
		},
		global: {
			plugins: [i18n, router],
		},
	})
}

describe('GanttChart.vue', () => {
	it('measures the day width once the chart replaces the loading state', async () => {
		const wrapper = mountChart(true)
		expect(wrapper.findComponent(GanttTimelineHeader).exists()).toBe(false)

		await wrapper.setProps({isLoading: false})

		expect(wrapper.findComponent(GanttTimelineHeader).props('dayWidthPixels')).toBeGreaterThan(0)
	})

	describe('manual row order', () => {
		function task(id: number, position: number): TaskResponse {
			return normalizeTask({
				id,
				title: `Task ${id}`,
				start_date: '2026-08-10T00:00:00.000Z',
				end_date: '2026-08-20T00:00:00.000Z',
				position,
				related_tasks: {},
			})
		}

		function mountReorderable(reorderable: boolean) {
			return mount(GanttChart, {
				shallow: true,
				props: {
					isLoading: false,
					filters: FILTERS,
					configuration: {...defaultGanttViewConfiguration(), row_order: 'manual'},
					tasks: new Map([[1, task(1, 100)], [2, task(2, 200)], [3, task(3, 300)]]),
					defaultTaskStartDate: FILTERS.dateFrom,
					defaultTaskEndDate: FILTERS.dateTo,
					reorderable,
				},
				global: {
					plugins: [i18n, router],
					stubs: {GanttChartBody: false, GanttChartPrimitive: false, GanttRow: false, GanttRowPrimitive: false},
				},
			})
		}

		it('starts the timeline after the grip column only when rows can be reordered', () => {
			const offsets = (reorderable: boolean) => {
				const wrapper = mountReorderable(reorderable)
				return [
					wrapper.findAll('.gantt-header-corner').length,
					wrapper.findComponent(GanttVerticalGridLines).attributes('style') ?? '',
				]
			}
			expect(offsets(true)).toEqual([1, 'inset-inline-start: 24px;'])
			expect(offsets(false)).toEqual([0, 'inset-inline-start: 0px;'])
		})

		it('shows a grip per row only when rows can be reordered', () => {
			expect(mountReorderable(true).findAll('.gantt-row-grip')).toHaveLength(3)
			expect(mountReorderable(false).findAll('.gantt-row-grip')).toHaveLength(0)
		})

		it('emits the new position when a row is dropped on another slot', async () => {
			const wrapper = mountReorderable(true)

			await wrapper.findAll('.gantt-row-grip')[2].trigger('pointerdown', {clientY: 100})
			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 0}))
			await nextTick()
			expect(wrapper.find('.gantt-row-drop-indicator').exists()).toBe(true)

			document.dispatchEvent(new PointerEvent('pointerup'))
			await nextTick()
			expect(wrapper.emitted('update:position')).toEqual([[3, 50]])
			expect(wrapper.find('.gantt-row-drop-indicator').exists()).toBe(false)
		})
	})

	describe('sections', () => {
		const KITCHEN: Label = {id: 1, title: 'Kitchen', hex_color: 'ff0000'}
		const BATH: Label = {id: 2, title: 'Bath', hex_color: '0000ff'}

		function sectionTask(id: number, labels: Label[], overrides: Partial<ITask> = {}): TaskResponse {
			return normalizeTask({
				id,
				title: `Task ${id}`,
				start_date: '2026-08-10T00:00:00.000Z',
				end_date: '2026-08-20T00:00:00.000Z',
				position: id * 100,
				labels,
				related_tasks: {},
				...overrides,
			})
		}

		// Kitchen: 1, 2 (parent of 3); Bath: 4, 5; no label: 6
		function board(): Map<number, TaskResponse> {
			const parent = sectionTask(2, [KITCHEN])
			const child = sectionTask(3, [KITCHEN])
			parent.related_tasks.subtask = [child]
			child.related_tasks.parenttask = [parent]
			return new Map([
				[1, sectionTask(1, [KITCHEN])],
				[2, parent],
				[3, child],
				[4, sectionTask(4, [BATH])],
				[5, sectionTask(5, [BATH])],
				[6, sectionTask(6, [])],
			])
		}

		function config(overrides: Partial<GanttViewConfiguration> = {}): GanttViewConfiguration {
			return {...defaultGanttViewConfiguration(), group_by: 'label', section_order: [1, 2], ...overrides}
		}

		function mountBoard(configuration: GanttViewConfiguration | undefined) {
			return mount(GanttChart, {
				shallow: true,
				props: {
					isLoading: false,
					filters: FILTERS,
					configuration,
					tasks: board(),
					defaultTaskStartDate: FILTERS.dateFrom,
					defaultTaskEndDate: FILTERS.dateTo,
					reorderable: true,
				},
				global: {
					plugins: [i18n, router],
					stubs: {
						GanttChartBody: false,
						GanttChartPrimitive: false,
						GanttRow: false,
						GanttRowPrimitive: false,
						GanttSectionRow: false,
						GanttRowBars: false,
					},
				},
			})
		}

		const taskRowIds = (wrapper: ReturnType<typeof mountBoard>) =>
			wrapper.findAll('.gantt-row-bars').map(row => row.attributes('data-row-id'))

		it('renders a section row per label in order, with titles and counts', () => {
			const wrapper = mountBoard(config())

			const sections = wrapper.findAll('.gantt-section-row')
			expect(sections.map(row => row.attributes('data-section-key'))).toEqual(['1', '2', '0'])
			expect(sections.map(row => row.find('.gantt-section-title').text())).toEqual(['Kitchen', 'Bath', 'No label'])
			expect(sections.map(row => row.find('.gantt-section-count').text())).toEqual(['3 tasks', '2 tasks', '1 task'])
			// 3 sections + 6 tasks, and the task rows sit under their own section
			expect(wrapper.findAll('.gantt-rows [role="row"]')).toHaveLength(9)
			// s = section row, t = task row
			expect(wrapper.findAll('.gantt-rows [role="row"]').map(row => row.classes('gantt-section-row') ? 's' : 't').join(''))
				.toBe('stttsttst')
			expect(taskRowIds(wrapper)).toEqual(['task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6'])
		})

		it('keeps the section row of a collapsed section and drops its task rows', () => {
			const wrapper = mountBoard(config({collapsed_sections: [1]}))

			expect(wrapper.findAll('.gantt-section-row')).toHaveLength(3)
			expect(wrapper.find('[data-section-key="1"]').classes()).toContain('is-collapsed')
			expect(wrapper.find('[data-section-key="1"] .gantt-section-toggle').attributes('aria-expanded')).toBe('false')
			expect(taskRowIds(wrapper)).toEqual(['task-4', 'task-5', 'task-6'])
		})

		it('emits the toggled section when its collapse button or title is clicked', async () => {
			const wrapper = mountBoard(config())

			await wrapper.find('[data-section-key="2"] .gantt-section-toggle').trigger('click')
			await wrapper.find('[data-section-key="0"] .gantt-section-title').trigger('click')

			expect(wrapper.emitted('update:configuration')).toEqual([
				[config({collapsed_sections: [2]})],
				[config({collapsed_sections: [0]})],
			])
		})

		it('emits the toggled task when the chevron of a parent is clicked', async () => {
			const wrapper = mountBoard(config())

			await wrapper.find('.gantt-collapse-toggle').trigger('pointerdown')

			expect(wrapper.emitted('update:configuration')).toEqual([[config({collapsed_tasks: [2]})]])
		})

		it('renders no section rows without grouping, and rows are task-<id>', () => {
			const wrapper = mountBoard(config({group_by: 'none'}))

			expect(wrapper.findAll('.gantt-section-row')).toHaveLength(0)
			expect([...taskRowIds(wrapper)].sort()).toEqual(['task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6'])
		})

		it('works without the configuration prop and keeps what the user collapses', async () => {
			const wrapper = mountBoard(undefined)

			expect(wrapper.findAll('.gantt-section-row')).toHaveLength(0)
			expect(wrapper.findAll('.gantt-row-bars')).toHaveLength(6)

			await wrapper.find('.gantt-collapse-toggle').trigger('pointerdown')

			expect(wrapper.findAll('.gantt-row-bars')).toHaveLength(5)
			expect(wrapper.emitted('update:configuration')).toEqual([
				[{...defaultGanttViewConfiguration(), collapsed_tasks: [2]}],
			])
		})

		it('shows the section grip only when there is more than one section', () => {
			expect(mountBoard(config()).findAll('.gantt-section-grip')).toHaveLength(3)
			expect(mountBoard(config({group_by: 'none'})).findAll('.gantt-section-grip')).toHaveLength(0)
		})

		it('keeps a task in its section: a drop over another section does nothing', async () => {
			const wrapper = mountBoard(config({row_order: 'manual'}))

			// Row 40px each: section-1, task-1, task-2, task-3, section-2, task-4 (slot 5 to 6), ...
			await wrapper.findAll('.gantt-row-grip')[0].trigger('pointerdown', {clientY: 40})
			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 240}))
			await nextTick()
			expect(wrapper.find('.gantt-row-drop-indicator').exists()).toBe(false)
			document.dispatchEvent(new PointerEvent('pointerup'))
			await nextTick()
			expect(wrapper.emitted('update:position')).toBeUndefined()

			// The same drag ending inside its own section still moves the task
			await wrapper.findAll('.gantt-row-grip')[0].trigger('pointerdown', {clientY: 40})
			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 120}))
			await nextTick()
			expect(wrapper.find('.gantt-row-drop-indicator').exists()).toBe(true)
			document.dispatchEvent(new PointerEvent('pointerup'))
			await nextTick()
			expect(wrapper.emitted('update:position')).toHaveLength(1)
			expect(wrapper.emitted('update:position')![0][0]).toBe(1)
		})

		it('emits the new section order when a section row is dropped on another slot', async () => {
			const wrapper = mountBoard(config())

			await wrapper.findAll('.gantt-section-grip')[0].trigger('pointerdown', {clientY: 0})
			expect(wrapper.find('[data-section-key="1"]').classes()).toContain('is-row-dragged')
			// the tasks of the dragged section go dimmed with it
			expect(wrapper.findAll('.is-row-dragged')).toHaveLength(4)

			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 360}))
			await nextTick()
			expect(wrapper.find('.gantt-row-drop-indicator').exists()).toBe(true)

			document.dispatchEvent(new PointerEvent('pointerup'))
			await nextTick()
			expect(wrapper.emitted('update:configuration')).toEqual([[config({section_order: [2, 0, 1]})]])
			expect(wrapper.emitted('update:position')).toBeUndefined()
			expect(wrapper.find('.gantt-row-drop-indicator').exists()).toBe(false)
		})
	})

	describe('while a row is dragged near the edge of the chart', () => {
		afterEach(() => {
			vi.useRealTimers()
		})

		it('scrolls the container and recomputes the drop slot, and stops when the drag ends', async () => {
			vi.useFakeTimers({toFake: ['requestAnimationFrame', 'cancelAnimationFrame']})
			const wrapper = mount(GanttChart, {
				shallow: true,
				props: {
					isLoading: false,
					filters: FILTERS,
					configuration: {...defaultGanttViewConfiguration(), row_order: 'manual'},
					tasks: new Map([1, 2, 3].map(id => [id, normalizeTask({
						id,
						title: `Task ${id}`,
						start_date: '2026-08-10T00:00:00.000Z',
						end_date: '2026-08-20T00:00:00.000Z',
						position: id * 100,
						related_tasks: {},
					})])),
					defaultTaskStartDate: FILTERS.dateFrom,
					defaultTaskEndDate: FILTERS.dateTo,
					reorderable: true,
				},
				global: {
					plugins: [i18n, router],
					stubs: {GanttChartBody: false, GanttChartPrimitive: false, GanttRow: false, GanttRowPrimitive: false},
				},
			})

			const container = wrapper.find('.gantt-container').element as HTMLElement
			let scrollTop = 0
			Object.defineProperty(container, 'scrollTop', {get: () => scrollTop, set: value => { scrollTop = value }})
			container.getBoundingClientRect = () => ({top: 0, bottom: 400, left: 0, right: 600, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({})})
			let rowsRectReads = 0
			;(wrapper.find('.gantt-rows').element as HTMLElement).getBoundingClientRect = () => {
				rowsRectReads++
				return {top: 50 - scrollTop, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({})}
			}

			await wrapper.findAll('.gantt-row-grip')[0].trigger('pointerdown', {clientY: 100})
			// within 48px of the bottom edge
			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 380}))
			const readsBefore = rowsRectReads

			vi.advanceTimersToNextFrame()
			vi.advanceTimersToNextFrame()
			expect(scrollTop).toBe(24)
			expect(rowsRectReads).toBeGreaterThan(readsBefore)

			// away from both edges nothing scrolls
			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 200}))
			vi.advanceTimersToNextFrame()
			expect(scrollTop).toBe(24)

			// near the top edge it scrolls back
			document.dispatchEvent(new PointerEvent('pointermove', {clientY: 20}))
			vi.advanceTimersToNextFrame()
			expect(scrollTop).toBe(12)

			document.dispatchEvent(new PointerEvent('pointerup'))
			vi.advanceTimersToNextFrame()
			vi.advanceTimersToNextFrame()
			expect(scrollTop).toBe(12)
		})
	})

	describe('task name column', () => {
		function nameTask(id: number, overrides: Partial<ITask> = {}): TaskResponse {
			return normalizeTask({
				id,
				title: `Task ${id}`,
				start_date: '2026-08-10T00:00:00.000Z',
				end_date: '2026-08-20T00:00:00.000Z',
				position: id * 100,
				related_tasks: {},
				...overrides,
			})
		}

		// 1 is the parent of 2; 3 is done
		function nameBoard(): Map<number, TaskResponse> {
			const parent = nameTask(1)
			const child = nameTask(2)
			parent.related_tasks.subtask = [child]
			child.related_tasks.parenttask = [parent]
			return new Map([[1, parent], [2, child], [3, nameTask(3, {done: true})]])
		}

		function mountNames(props: {showTaskNames?: boolean, reorderable?: boolean, configuration?: GanttViewConfiguration}) {
			return mount(GanttChart, {
				shallow: true,
				props: {
					isLoading: false,
					filters: FILTERS,
					tasks: nameBoard(),
					defaultTaskStartDate: FILTERS.dateFrom,
					defaultTaskEndDate: FILTERS.dateTo,
					...props,
				},
				global: {
					plugins: [i18n, router],
					stubs: {
						GanttChartBody: false,
						GanttChartPrimitive: false,
						GanttRow: false,
						GanttRowPrimitive: false,
						GanttSectionRow: false,
					},
				},
			})
		}

		const gridOffset = (wrapper: ReturnType<typeof mountNames>) =>
			wrapper.findComponent(GanttVerticalGridLines).attributes('style')

		it('shows one name per task row, with the title, and none without the prop', () => {
			const wrapper = mountNames({showTaskNames: true})
			const names = wrapper.findAll('.gantt-row-name')
			expect(names.map(name => name.text())).toEqual(['Task 1', 'Task 2', 'Task 3'])
			expect(names.map(name => name.attributes('data-task-id'))).toEqual(['1', '2', '3'])
			expect(names[0].attributes('title')).toBe('Task 1')

			expect(mountNames({}).findAll('.gantt-row-name')).toHaveLength(0)
			expect(mountNames({showTaskNames: false}).findAll('.gantt-row-name')).toHaveLength(0)
		})

		it('indents subtasks and marks a done task', () => {
			const names = mountNames({showTaskNames: true}).findAll('.gantt-row-name')
			expect(names[0].attributes('style')).toContain('padding-inline-start: 8px')
			expect(names[1].attributes('style')).toContain('padding-inline-start: 20px')
			expect(names.map(name => name.classes('is-done'))).toEqual([false, false, true])
		})

		it('gives section rows no name cell', () => {
			const label: Label = {id: 1, title: 'Kitchen', hex_color: 'ff0000'}
			const tasks = new Map([[1, nameTask(1, {labels: [label]})], [2, nameTask(2, {labels: []})]])
			const wrapper = mount(GanttChart, {
				shallow: true,
				props: {
					isLoading: false,
					filters: FILTERS,
					configuration: {...defaultGanttViewConfiguration(), group_by: 'label'},
					tasks,
					defaultTaskStartDate: FILTERS.dateFrom,
					defaultTaskEndDate: FILTERS.dateTo,
					showTaskNames: true,
				},
				global: {
					plugins: [i18n, router],
					stubs: {
						GanttChartBody: false,
						GanttChartPrimitive: false,
						GanttRow: false,
						GanttRowPrimitive: false,
						GanttSectionRow: false,
					},
				},
			})
			expect(wrapper.findAll('.gantt-section-row')).toHaveLength(2)
			expect(wrapper.findAll('.gantt-row-name')).toHaveLength(2)
			expect(wrapper.find('.gantt-section-row .gantt-row-name').exists()).toBe(false)
		})

		it('starts the timeline after the name column, plus the grip column when rows can be reordered', () => {
			// jsdom has no layout: the container is 0 px wide, so the name column has its minimum
			const nameWidth = nameColumnWidth(0)
			expect(gridOffset(mountNames({showTaskNames: true, reorderable: true}))).toBe(`inset-inline-start: ${nameWidth + 24}px;`)
			expect(gridOffset(mountNames({showTaskNames: true}))).toBe(`inset-inline-start: ${nameWidth}px;`)
			expect(gridOffset(mountNames({reorderable: true}))).toBe('inset-inline-start: 24px;')
			expect(gridOffset(mountNames({}))).toBe('inset-inline-start: 0px;')
		})

		it('keeps the grip next to the name and the column heading in the header corner', () => {
			const wrapper = mountNames({showTaskNames: true, reorderable: true, configuration: {...defaultGanttViewConfiguration(), row_order: 'manual'}})
			const lead = wrapper.find('.gantt-row-lead')
			expect(lead.find('.gantt-row-grip').exists()).toBe(true)
			expect(lead.find('.gantt-row-name').exists()).toBe(true)
			// the grip has its label, and no tooltip: the name sits next to it
			expect(wrapper.find('.gantt-row-grip').attributes('title')).toBeUndefined()
			expect(wrapper.find('.gantt-row-grip').attributes('aria-label')).toBe('Drag to reorder task Task 1')

			const corner = wrapper.find('.gantt-header-corner')
			expect(corner.text()).toBe('Task')
			expect(corner.attributes('aria-hidden')).toBeUndefined()
			expect(mountNames({reorderable: true}).find('.gantt-header-corner').attributes('aria-hidden')).toBe('true')
		})

		it('opens the task when its name is clicked', async () => {
			const push = vi.spyOn(router, 'push').mockResolvedValue(undefined)
			const wrapper = mountNames({showTaskNames: true})

			await wrapper.findAll('.gantt-row-name')[1].trigger('click')

			expect(push).toHaveBeenCalledTimes(1)
			expect(push.mock.calls[0][0]).toMatchObject({name: 'task.detail', params: {id: '2'}})
			push.mockRestore()
		})
	})

	describe('date header under the navbar', () => {
		afterEach(() => {
			vi.useRealTimers()
			document.querySelectorAll('header.navbar').forEach(element => element.remove())
		})

		function rect(top: number, height: number) {
			return {top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({})}
		}

		it('offsets the sticky header by the part of the chart the navbar covers', async () => {
			vi.useFakeTimers({toFake: ['requestAnimationFrame', 'cancelAnimationFrame']})
			const navbar = document.createElement('header')
			navbar.className = 'navbar'
			navbar.getBoundingClientRect = () => rect(0, 64)
			document.body.appendChild(navbar)

			const wrapper = mountChart(false)
			const container = wrapper.find('.gantt-container').element as HTMLElement
			const header = wrapper.find('.gantt-header-row').element as HTMLElement
			Object.defineProperty(header, 'offsetHeight', {value: 50})
			const offset = () => container.style.getPropertyValue('--gantt-header-offset')

			// page not scrolled: the chart starts below the navbar
			container.getBoundingClientRect = () => rect(120, 600)
			window.dispatchEvent(new Event('scroll'))
			vi.advanceTimersToNextFrame()
			expect(offset()).toBe('0px')

			// scrolled so that the top of the chart is 100px above the page top
			container.getBoundingClientRect = () => rect(-100, 600)
			window.dispatchEvent(new Event('scroll'))
			vi.advanceTimersToNextFrame()
			expect(offset()).toBe('164px')

			// scrolled almost past the chart: never further than the chart is tall minus the header
			container.getBoundingClientRect = () => rect(-1000, 600)
			window.dispatchEvent(new Event('resize'))
			vi.advanceTimersToNextFrame()
			expect(offset()).toBe('550px')

			// listeners are gone after unmount
			wrapper.unmount()
			container.getBoundingClientRect = () => rect(0, 600)
			window.dispatchEvent(new Event('scroll'))
			vi.advanceTimersToNextFrame()
			expect(offset()).toBe('550px')
		})
	})
})
