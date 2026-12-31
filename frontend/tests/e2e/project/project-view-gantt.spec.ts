import type {Locator, Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import dayjs from 'dayjs'
import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
import {LabelFactory} from '../../factories/labels'
import {LabelTaskFactory} from '../../factories/label_task'
import {TaskRelationFactory} from '../../factories/task_relation'
import {TaskPositionFactory} from '../../factories/task_position'
import {UserFactory} from '../../factories/user'
import {UserProjectFactory} from '../../factories/users_project'
import {login} from '../../support/authenticateUser'
import {updateUserSettings} from '../../support/updateUserSettings'

test.describe('Project View Gantt', () => {
	test('Shows the correct start of the week in the date picker', async ({authenticatedPage: page, apiContext, userToken}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})

		// Set the week start to Monday (1)
		await updateUserSettings(apiContext, userToken, {week_start: 1})

		await page.goto('/projects/1/2')
		// Reload to ensure settings are loaded fresh from the API
		await page.reload()
		await page.waitForLoadState('networkidle')

		// Open the date range picker
		const dateInput = page.locator('.project-gantt .gantt-options .date-range-input__trigger')
		await expect(dateInput).toBeVisible()
		await dateInput.click()

		// Wait for the calendar to be visible and open
		const calendar = page.locator('.project-gantt .date-range-input .popup.is-open')
		await expect(calendar).toBeVisible({timeout: 10000})

		// Verify the first weekday in the calendar is Monday
		const firstWeekday = calendar.locator('.calendar-month__weekday').first()
		await expect(firstWeekday).toHaveText(/^Mo/i)
	})

	test('Hides tasks with no dates', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const tasks = await TaskFactory.create(1)
		await page.goto('/projects/1/2')

		await expect(page.locator('.gantt-rows')).not.toContainText(tasks[0].title)
	})

	test('Shows tasks from the current and next month', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const now = Date.UTC(2022, 8, 25)
		await page.clock.install({time: new Date(now)})

		const nextMonth = new Date(now)
		nextMonth.setDate(1)
		nextMonth.setMonth(9)

		await page.goto('/projects/1/2')

		await expect(page.locator('.gantt-timeline-months')).toContainText(dayjs(now).format('MMMM YYYY'))
		await expect(page.locator('.gantt-timeline-months')).toContainText(dayjs(nextMonth).format('MMMM YYYY'))
	})

	test('Shows tasks with dates', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const now = new Date()
		const tasks = await TaskFactory.create(1, {
			start_date: now.toISOString(),
			end_date: new Date(new Date(now).setDate(now.getDate() + 4)).toISOString(),
		})
		await page.goto('/projects/1/2')

		await expect(page.locator('.gantt-rows')).not.toBeEmpty()
		await expect(page.locator('.gantt-rows')).toContainText(tasks[0].title)
	})

	test('Shows tasks with no dates after enabling them', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const tasks = await TaskFactory.create(1, {
			start_date: null,
			end_date: null,
		})
		await page.goto('/projects/1/2')

		await page.locator('.gantt-options .fancy-checkbox').filter({hasText: 'Show tasks without date'}).click()

		await expect(page.locator('.gantt-rows')).not.toBeEmpty()
		await expect(page.locator('.gantt-rows')).toContainText(tasks[0].title)
	})

	test('Drags a task around', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const taskUpdatePromise = page.waitForResponse(response =>
			response.url().includes('/tasks/') && response.request().method() === 'PATCH',
		)

		const now = new Date()
		await TaskFactory.create(1, {
			start_date: now.toISOString(),
			end_date: new Date(new Date(now).setDate(now.getDate() + 4)).toISOString(),
		})
		await page.goto('/projects/1/2')

		const bar = page.locator('.gantt-rows .gantt-row-bars .gantt-bar').first()
		const barBox = await bar.boundingBox()

		if (barBox) {
			const startX = barBox.x + barBox.width / 2
			const startY = barBox.y + barBox.height / 2

			// Trigger pointer events
			await bar.dispatchEvent('pointerdown', {clientX: startX, clientY: startY, pointerId: 1, which: 1})
			await page.waitForTimeout(100)
			await bar.dispatchEvent('pointermove', {clientX: startX + 10, clientY: startY, pointerId: 1})
			await bar.dispatchEvent('pointermove', {clientX: startX + 150, clientY: startY, pointerId: 1})
			await bar.dispatchEvent('pointerup', {clientX: startX + 150, clientY: startY, pointerId: 1})
		}

		await taskUpdatePromise
	})

	test('Should change the query parameters when selecting a date range', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const now = Date.UTC(2022, 10, 9)
		await page.clock.install({time: new Date(now)})

		await page.goto('/projects/1/2')

		await page.locator('.project-gantt .gantt-options .date-range-input__trigger').click()
		await page.locator('.project-gantt .date-range-input .calendar-month__day').first().click()
		await page.locator('.project-gantt .date-range-input .calendar-month__day').last().click()

		await expect(page).toHaveURL(/dateFrom=2022-09-25/)
		await expect(page).toHaveURL(/dateTo=2022-11-05/)
	})

	test('Should change the date range based on date query parameters', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		await page.goto('/projects/1/2?dateFrom=2022-09-25&dateTo=2022-11-05')

		await expect(page.locator('.gantt-timeline-months')).toContainText('September 2022')
		await expect(page.locator('.gantt-timeline-months')).toContainText('October 2022')
		await expect(page.locator('.gantt-timeline-months')).toContainText('November 2022')
		await expect(page.locator('.project-gantt .gantt-options .date-range-input__trigger')).toHaveText('Sep 25, 2022 – Nov 5, 2022')
	})

	test('Should open a task when double clicked on it', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		const now = new Date()
		const tasks = await TaskFactory.create(1, {
			start_date: dayjs(now).toISOString(),
			end_date: dayjs(now.setDate(now.getDate() + 4)).toISOString(),
		})
		await page.goto('/projects/1/2')

		await page.locator('.gantt-container .gantt-row-bars .gantt-bar').dblclick()

		await expect(page).toHaveURL(new RegExp(`/tasks/${tasks[0].id}`))
	})

	test('Should preserve date range query parameters after opening and closing a task modal', async ({authenticatedPage: page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		await TaskFactory.create(1, {
			start_date: new Date(2022, 9, 1).toISOString(),
			end_date: new Date(2022, 9, 5).toISOString(),
		})
		await page.goto('/projects/1/2?dateFrom=2022-09-25&dateTo=2022-11-05')

		// Verify the date range is shown
		await expect(page).toHaveURL(/dateFrom=2022-09-25/)
		await expect(page).toHaveURL(/dateTo=2022-11-05/)

		// Double-click the task to open the modal
		await page.locator('.gantt-container .gantt-row-bars .gantt-bar').dblclick()
		await expect(page).toHaveURL(/\/tasks\//)

		// Close the modal
		await page.locator('dialog[open] .modal-container > .close').click()

		// Verify the date range query parameters are preserved
		await expect(page).toHaveURL(/dateFrom=2022-09-25/)
		await expect(page).toHaveURL(/dateTo=2022-11-05/)
	})
})

test.describe('sticky date header', () => {
	const SHOTS = '/tmp/claude-1000/s/440456719435/scratchpad/06'
	const ROWS = 40

	async function createDatedTasks(count: number) {
		const now = new Date()
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: 1})
		await TaskFactory.create(count, {
			start_date: now.toISOString(),
			end_date: new Date(new Date(now).setDate(now.getDate() + 4)).toISOString(),
		})
	}

	async function scrollChart(page: Page, top: number, left: number) {
		await page.locator('.gantt-container').evaluate((el, [t, l]) => {
			el.scrollTop = t
			el.scrollLeft = l
		}, [top, left])
	}

	// For the pictures: bring the chart to the navbar, scrolled to where the bars are
	async function frameChart(page: Page, top: number, left: number) {
		await page.evaluate(() => {
			const box = document.querySelector('.gantt-container')!.getBoundingClientRect()
			window.scrollBy(0, box.top - 64)
		})
		await scrollChart(page, top, left)
	}

	async function expectHeaderOnScreen(page: Page) {
		const navbar = await page.locator('.navbar').first().boundingBox()
		const header = await page.locator('.gantt-timeline-months').boundingBox()
		const viewport = page.viewportSize()
		expect(navbar).not.toBeNull()
		expect(header).not.toBeNull()
		expect(header!.y).toBeGreaterThanOrEqual(navbar!.y + navbar!.height - 0.5)
		expect(header!.y + header!.height).toBeLessThanOrEqual(viewport!.height)
	}

	test('keeps the header on screen on a desktop viewport while the chart scrolls down and sideways', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await createDatedTasks(ROWS)
		await page.goto('/projects/1/2')
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(ROWS)

		const container = page.locator('.gantt-container')
		const dayCell = page.locator('.gantt-timeline-days .timeunit').nth(2)
		const dayBefore = await dayCell.boundingBox()
		expect(dayBefore).not.toBeNull()

		await scrollChart(page, 800, 0)
		expect(await container.evaluate(el => el.scrollTop)).toBeGreaterThan(500)
		await expectHeaderOnScreen(page)

		await scrollChart(page, 800, 600)
		expect(await container.evaluate(el => el.scrollLeft)).toBeGreaterThan(300)
		await expectHeaderOnScreen(page)

		const containerBox = await container.boundingBox()
		const dayAfter = await dayCell.boundingBox()
		expect(dayAfter!.x + dayAfter!.width).toBeLessThanOrEqual(containerBox!.x + 1)

		await frameChart(page, 800, 400)
		await page.screenshot({path: `${SHOTS}/sticky-desktop.png`})
	})

	test('keeps the header on screen on a phone viewport while the chart scrolls', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 390, height: 844})
		await createDatedTasks(ROWS)
		await page.goto('/projects/1/2')
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(ROWS)

		await scrollChart(page, 800, 0)
		await expectHeaderOnScreen(page)
		await scrollChart(page, 800, 600)
		await expectHeaderOnScreen(page)

		await frameChart(page, 800, 400)
		await page.screenshot({path: `${SHOTS}/sticky-phone.png`})
	})

	test('shows nothing but the header at the top-left corner when rows are in manual order', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await createDatedTasks(ROWS)
		await page.goto('/projects/1/2')
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(ROWS)
		// The row order is a setting of the view now, not a URL parameter
		await page.locator('#order').selectOption('manual')
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(ROWS)

		await scrollChart(page, 800, 600)
		const box = await page.locator('.gantt-container').boundingBox()
		expect(box).not.toBeNull()

		// Several points over the 24px grip column, from the very top to the bottom of the header
		const header = await page.locator('.gantt-header-row').boundingBox()
		const probes = [2, header!.height / 2, header!.height - 2]
		for (const dy of probes) {
			const hit = await page.evaluate(([x, y]) => {
				const el = document.elementFromPoint(x, y)
				return {
					inHeader: Boolean(el?.closest('.gantt-header-row')),
					onGripOrBar: Boolean(el?.closest('.gantt-row-grip, .gantt-bar')),
				}
			}, [box!.x + 12, box!.y + dy])
			expect(hit).toEqual({inHeader: true, onGripOrBar: false})
		}

		await frameChart(page, 800, 400)
		await page.screenshot({path: `${SHOTS}/sticky-corner.png`})
	})

	test('does not add a vertical scrollbar to a short chart', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await createDatedTasks(3)
		await page.goto('/projects/1/2')
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(3)

		const sizes = await page.locator('.gantt-container').evaluate(el => ({scrollHeight: el.scrollHeight, clientHeight: el.clientHeight}))
		expect(sizes.scrollHeight).toBeLessThanOrEqual(sizes.clientHeight)
	})

	test('still drags a bar after the chart was scrolled down', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await createDatedTasks(ROWS)
		await page.goto('/projects/1/2')
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(ROWS)
		const taskUpdatePromise = page.waitForResponse(response =>
			response.url().includes('/tasks/') && response.request().method() === 'PATCH',
		)

		await scrollChart(page, 200, 0)

		const bar = page.locator('.gantt-rows .gantt-row-bars .gantt-bar').nth(8)
		await bar.scrollIntoViewIfNeeded()
		const barBox = await bar.boundingBox()
		expect(barBox).not.toBeNull()
		const startX = barBox!.x + barBox!.width / 2
		const startY = barBox!.y + barBox!.height / 2

		await bar.dispatchEvent('pointerdown', {clientX: startX, clientY: startY, pointerId: 1, which: 1})
		await page.waitForTimeout(100)
		await bar.dispatchEvent('pointermove', {clientX: startX + 10, clientY: startY, pointerId: 1})
		await bar.dispatchEvent('pointermove', {clientX: startX + 150, clientY: startY, pointerId: 1})
		await bar.dispatchEvent('pointerup', {clientX: startX + 150, clientY: startY, pointerId: 1})

		await taskUpdatePromise
	})
})

test.describe('grouping and remembered arrangement', () => {
	const SHOTS = '/tmp/claude-1000/s/440456719435/scratchpad/09'
	const VIEW_URL = '/projects/1/2'
	const VIEW_API = /\/projects\/1\/views\/2$/
	// The one Gantt setting that is kept on the device (the task name column), not on the view
	const DEVICE_SETTING_KEY = 'ganttShowTaskNames'

	// Label ids: kitchen 1, outside 2, stairs 3. Task ids, with the label each carries:
	//   1 kitchen (parent of 2), 2 kitchen (subtask of 1), 3 kitchen, 4 outside, 5 outside, 6 stairs, 7 stairs, 8 no label
	const TASK_TITLES = [
		'Strip the old cabinets',
		'Haul off the cabinet doors',
		'Hang new wall cabinets',
		'Build the deck frame',
		'Set the fence posts',
		'Fit the stair railing',
		'Cut the stair treads',
		'Order the dumpster',
	]
	const TASK_LABELS = [1, 1, 1, 2, 2, 3, 3, 0]
	const LABEL_TITLES = ['kitchen', 'outside', 'stairs']
	const GROUPED_ROWS = [
		'section-1', 'task-1', 'task-2', 'task-3',
		'section-2', 'task-4', 'task-5',
		'section-3', 'task-6', 'task-7',
		'section-0', 'task-8',
	]
	const UNGROUPED_ROWS = ['task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6', 'task-7', 'task-8']

	const baseTime = Date.now()
	const startOf = (n: number) => new Date(baseTime + n * 60_000).toISOString()
	const endDate = new Date(new Date(baseTime).setDate(new Date(baseTime).getDate() + 4)).toISOString()

	async function seedView(configuration?: Record<string, unknown>) {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {
			id: 2,
			project_id: 1,
			view_kind: 1,
			// The column is JSON text on the view row; null (absent) for a view that was never configured
			...(configuration ? {gantt_configuration: JSON.stringify(configuration)} : {}),
		})
	}

	// Eight dated tasks, three labels, one parent with a subtask, and a position per task in view 2
	async function seedBoard(configuration?: Record<string, unknown>, {relations = false}: {relations?: boolean} = {}) {
		await seedView(configuration)
		await TaskFactory.create(8, {
			id: (i: number) => i,
			index: (i: number) => i,
			title: (i: number) => TASK_TITLES[i - 1],
			start_date: (i: number) => startOf(i),
			end_date: endDate,
		})
		await LabelFactory.create(3, {
			id: (i: number) => i,
			title: (i: number) => LABEL_TITLES[i - 1],
			hex_color: (i: number) => ['e8a317', '1973ff', '9c27b0'][i - 1],
		})
		const labelled = TASK_LABELS.map((label, index) => ({label, task: index + 1})).filter(entry => entry.label !== 0)
		await LabelTaskFactory.create(labelled.length, {
			id: (i: number) => i,
			task_id: (i: number) => labelled[i - 1].task,
			label_id: (i: number) => labelled[i - 1].label,
		})
		const links = [
			{task_id: 2, other_task_id: 1, relation_kind: 'parenttask'},
			{task_id: 1, other_task_id: 2, relation_kind: 'subtask'},
			...(relations
				? [
					{task_id: 3, other_task_id: 4, relation_kind: 'precedes'},
					{task_id: 4, other_task_id: 3, relation_kind: 'follows'},
					{task_id: 5, other_task_id: 6, relation_kind: 'precedes'},
					{task_id: 6, other_task_id: 5, relation_kind: 'follows'},
				]
				: []),
		]
		await TaskRelationFactory.create(links.length, {
			id: (i: number) => i,
			task_id: (i: number) => links[i - 1].task_id,
			other_task_id: (i: number) => links[i - 1].other_task_id,
			relation_kind: (i: number) => links[i - 1].relation_kind,
		})
		await TaskPositionFactory.create(8, {
			task_id: (i: number) => i,
			project_view_id: 2,
			position: (i: number) => i * 1000,
		})
	}

	// A tall chart: `count` dated tasks spread over the three labels, with positions
	async function seedMany(count: number, configuration?: Record<string, unknown>) {
		await seedView(configuration)
		await TaskFactory.create(count, {
			id: (i: number) => i,
			index: (i: number) => i,
			title: (i: number) => `Task number ${i}`,
			start_date: (i: number) => startOf(i),
			end_date: endDate,
		})
		await LabelFactory.create(3, {
			id: (i: number) => i,
			title: (i: number) => LABEL_TITLES[i - 1],
			hex_color: (i: number) => ['e8a317', '1973ff', '9c27b0'][i - 1],
		})
		await LabelTaskFactory.create(count, {
			id: (i: number) => i,
			task_id: (i: number) => i,
			label_id: (i: number) => ((i - 1) % 3) + 1,
		})
		await TaskPositionFactory.create(count, {
			task_id: (i: number) => i,
			project_view_id: 2,
			position: (i: number) => i * 1000,
		})
	}

	// Ids of the chart's rows, top to bottom: `section-<label id>` and `task-<task id>`
	async function chartRowIds(page: Page) {
		return await page.locator('.gantt-rows [role="row"]').evaluateAll(rows => rows.map(row => {
			const section = row.getAttribute('data-section-key')
			if (section !== null) {
				return `section-${section}`
			}
			return row.querySelector('.gantt-row-bars')?.getAttribute('data-row-id') ?? 'unknown'
		}))
	}

	const taskRow = (page: Page, id: number) => page.locator(`.gantt-rows [role="row"]:has([data-row-id="task-${id}"])`)
	const sectionRow = (page: Page, key: number) => page.locator(`.gantt-section-row[data-section-key="${key}"]`)

	const waitForViewSave = (page: Page) => page.waitForResponse(response =>
		VIEW_API.test(response.url()) && response.request().method() === 'PUT',
	)

	// Playwright cannot read the body of a request the app sends with fetch(Request), so the page records
	// the bodies itself. Call before the first navigation.
	async function recordRequestBodies(page: Page) {
		await page.addInitScript(() => {
			const recorded: {url: string, method: string, body: string | null}[] = []
			;(window as unknown as {__recordedRequests: typeof recorded}).__recordedRequests = recorded
			const original = window.fetch.bind(window)
			window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
				const entry = {
					url: input instanceof Request ? input.url : String(input),
					method: (input instanceof Request ? input.method : init?.method ?? 'GET').toUpperCase(),
					body: null as string | null,
				}
				recorded.push(entry)
				if (input instanceof Request) {
					void input.clone().text().then(text => {
						entry.body = text
					})
				} else if (typeof init?.body === 'string') {
					entry.body = init.body
				}
				return original(input, init)
			}
		})
	}

	// The JSON bodies of the requests the page sent, in order
	async function sentBodies(page: Page, url: RegExp, method: string) {
		const recorded = await page.evaluate(() => (window as unknown as {__recordedRequests: {url: string, method: string, body: string | null}[]}).__recordedRequests)
		return recorded
			.filter(entry => url.test(entry.url) && entry.method === method)
			.map(entry => JSON.parse(entry.body ?? 'null'))
	}

	function isViewWrite(url: string, method: string) {
		return VIEW_API.test(url) && method !== 'GET'
	}

	async function openGrouped(page: Page, configuration: Record<string, unknown> = {group_by: 'label'}) {
		await recordRequestBodies(page)
		await seedBoard(configuration)
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
	}

	// Press on a grip, move to `targetY` (page coordinates) in steps, and let go, unless `release` is false
	async function dragGrip(page: Page, grip: Locator, targetY: number, release = true) {
		const box = await grip.boundingBox()
		expect(box).not.toBeNull()
		const x = box!.x + box!.width / 2
		const y = box!.y + box!.height / 2
		// A loading overlay that is still fading out would take the press; the press must land on the grip
		await expect(page.locator('.vikunja-loading')).toHaveCount(0)
		const target = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest('.gantt-row-grip, .gantt-section-grip') !== null, [x, y])
		expect(target).toBe(true)
		await page.mouse.move(x, y)
		await page.mouse.down()
		await page.mouse.move(x, y + (targetY - y) / 2, {steps: 6})
		await page.mouse.move(x, targetY, {steps: 6})
		if (release) {
			await page.mouse.up()
		}
	}

	// Page y just above the top edge of a row: dropping there puts the dragged row above it
	async function topEdgeOf(row: Locator) {
		const box = await row.boundingBox()
		expect(box).not.toBeNull()
		return box!.y + 2
	}

	async function scrollChart(page: Page, top: number, left: number) {
		await page.locator('.gantt-container').evaluate((el, [t, l]) => {
			el.scrollTop = t
			el.scrollLeft = l
		}, [top, left])
	}

	// For the pictures: bring the chart to the navbar
	async function frameChart(page: Page) {
		await page.evaluate(() => {
			const box = document.querySelector('.gantt-container')!.getBoundingClientRect()
			window.scrollBy(0, box.top - 64)
		})
	}

	test('groups by label, saves it on the view and keeps it after a reload', async ({authenticatedPage: page}) => {
		await recordRequestBodies(page)
		await seedBoard()
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		expect(await chartRowIds(page)).toEqual(UNGROUPED_ROWS)

		const saved = waitForViewSave(page)
		await page.locator('#groupBy').selectOption('label')
		await expect(page.locator('.gantt-section-row')).toHaveCount(4)

		expect(await chartRowIds(page)).toEqual(GROUPED_ROWS)
		await expect(sectionRow(page, 1).locator('.gantt-section-title')).toHaveText('kitchen')
		await expect(sectionRow(page, 2).locator('.gantt-section-title')).toHaveText('outside')
		await expect(sectionRow(page, 3).locator('.gantt-section-title')).toHaveText('stairs')
		await expect(sectionRow(page, 0).locator('.gantt-section-title')).toHaveText('No label')
		await expect(sectionRow(page, 1).locator('.gantt-section-count')).toHaveText('3 tasks')
		await expect(sectionRow(page, 2).locator('.gantt-section-count')).toHaveText('2 tasks')
		await expect(sectionRow(page, 3).locator('.gantt-section-count')).toHaveText('2 tasks')
		await expect(sectionRow(page, 0).locator('.gantt-section-count')).toHaveText('1 task')
		await page.screenshot({path: `${SHOTS}/01-grouped-by-label.png`})

		await saved
		const bodies = await sentBodies(page, VIEW_API, 'PUT')
		expect(bodies).toHaveLength(1)
		expect(bodies[0].gantt_configuration.group_by).toBe('label')

		await page.reload()
		await expect(page.locator('.gantt-section-row')).toHaveCount(4)
		expect(await chartRowIds(page)).toEqual(GROUPED_ROWS)
		await expect(page.locator('#groupBy')).toHaveValue('label')
	})

	test('shows the grouping to another browser of the same user, and the API returns it', async ({authenticatedPage: page, browser, apiContext, currentUser, userToken}) => {
		await seedBoard()
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		const saved = waitForViewSave(page)
		await page.locator('#groupBy').selectOption('label')
		await saved

		// A fresh browser context: no local storage, no cookies, only the login
		const context = await browser.newContext()
		try {
			const other = await context.newPage()
			await login(other, apiContext, currentUser)
			await other.goto(VIEW_URL)
			await expect(other.locator('.gantt-section-row')).toHaveCount(4)
			expect(await chartRowIds(other)).toEqual(GROUPED_ROWS)
			expect(await other.evaluate(deviceKey => Object.keys(window.localStorage).filter(key => key.toLowerCase().includes('gantt') && key !== deviceKey), DEVICE_SETTING_KEY)).toEqual([])
		} finally {
			await context.close()
		}

		const view = await apiContext.get('projects/1/views/2', {headers: {Authorization: `Bearer ${userToken}`}})
		expect(view.ok()).toBe(true)
		const body = await view.json()
		expect(body.gantt_configuration.group_by).toBe('label')
	})

	test('collapses a section, keeps it collapsed after a reload, and expands it again', async ({authenticatedPage: page}) => {
		await recordRequestBodies(page)
		await seedBoard({group_by: 'label'}, {relations: true})
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		// Two relation arrows: kitchen to outside, and outside to stairs
		await expect(page.locator('.gantt-arrow')).toHaveCount(2)

		const saved = waitForViewSave(page)
		await sectionRow(page, 1).locator('button.gantt-section-toggle').click()

		await expect(sectionRow(page, 1).locator('button.gantt-section-toggle')).toHaveAttribute('aria-expanded', 'false')
		expect(await chartRowIds(page)).toEqual(['section-1', 'section-2', 'task-4', 'task-5', 'section-3', 'task-6', 'task-7', 'section-0', 'task-8'])
		// The arrow that ended in a kitchen task is gone, the other stays
		await expect(page.locator('.gantt-arrow')).toHaveCount(1)
		await page.screenshot({path: `${SHOTS}/03-section-collapsed.png`})

		await saved
		expect((await sentBodies(page, VIEW_API, 'PUT')).at(-1).gantt_configuration.collapsed_sections).toEqual([1])

		await page.reload()
		await expect(sectionRow(page, 1)).toBeVisible()
		await expect(sectionRow(page, 1).locator('button.gantt-section-toggle')).toHaveAttribute('aria-expanded', 'false')
		expect(await chartRowIds(page)).toEqual(['section-1', 'section-2', 'task-4', 'task-5', 'section-3', 'task-6', 'task-7', 'section-0', 'task-8'])
		await expect(page.locator('.gantt-arrow')).toHaveCount(1)

		const savedAgain = waitForViewSave(page)
		await sectionRow(page, 1).locator('button.gantt-section-toggle').click()
		await expect(sectionRow(page, 1).locator('button.gantt-section-toggle')).toHaveAttribute('aria-expanded', 'true')
		expect(await chartRowIds(page)).toEqual(GROUPED_ROWS)
		await expect(page.locator('.gantt-arrow')).toHaveCount(2)
		await savedAgain
	})

	test('collapses a parent task and keeps its subtask hidden after a reload', async ({authenticatedPage: page}) => {
		await recordRequestBodies(page)
		await seedBoard()
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		await expect(taskRow(page, 2)).toBeVisible()

		const saved = waitForViewSave(page)
		await taskRow(page, 1).locator('.gantt-collapse-toggle').click()

		await expect(taskRow(page, 2)).toHaveCount(0)
		expect(await chartRowIds(page)).toEqual(['task-1', 'task-3', 'task-4', 'task-5', 'task-6', 'task-7', 'task-8'])
		await saved
		expect((await sentBodies(page, VIEW_API, 'PUT')).at(-1).gantt_configuration.collapsed_tasks).toEqual([1])

		await page.reload()
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(7)
		await expect(taskRow(page, 2)).toHaveCount(0)
	})

	test('reorders sections by dragging a section grip, and keeps the order after a reload', async ({authenticatedPage: page}) => {
		await openGrouped(page)

		const saved = waitForViewSave(page)
		await dragGrip(page, sectionRow(page, 3).locator('button.gantt-section-grip'), await topEdgeOf(sectionRow(page, 1)), false)
		await expect(page.locator('.gantt-row-drop-indicator')).toBeVisible()
		await page.screenshot({path: `${SHOTS}/05-section-drag-in-progress.png`})
		await page.mouse.up()

		const expected = ['section-3', 'task-6', 'task-7', 'section-1', 'task-1', 'task-2', 'task-3', 'section-2', 'task-4', 'task-5', 'section-0', 'task-8']
		await expect.poll(() => chartRowIds(page)).toEqual(expected)
		await page.screenshot({path: `${SHOTS}/05-sections-reordered.png`})

		await saved
		expect((await sentBodies(page, VIEW_API, 'PUT')).at(-1).gantt_configuration.section_order.slice(0, 3)).toEqual([3, 1, 2])

		await page.reload()
		await expect(page.locator('.gantt-section-row')).toHaveCount(4)
		expect(await chartRowIds(page)).toEqual(expected)
	})

	test('orders the rows of a section by hand, keeps rows inside their section, and survives a reload', async ({authenticatedPage: page}) => {
		await openGrouped(page)

		const POSITION_API = /\/tasks\/\d+\/position$/
		let positionRequestCount = 0
		page.on('request', request => {
			if (POSITION_API.test(request.url()) && request.method() === 'PUT') {
				positionRequestCount++
			}
		})

		const savedOrder = waitForViewSave(page)
		await page.locator('#order').selectOption('manual')
		await savedOrder
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(8)
		expect(await chartRowIds(page)).toEqual(GROUPED_ROWS)

		// The last kitchen task goes above the first one
		const positionResponse = page.waitForResponse(response => /\/tasks\/3\/position$/.test(response.url()))
		await dragGrip(page, taskRow(page, 3).locator('.gantt-row-grip'), await topEdgeOf(taskRow(page, 1)), false)
		await expect(page.locator('.gantt-row-drop-indicator')).toBeVisible()
		await page.screenshot({path: `${SHOTS}/06-row-drag-in-progress.png`})
		await page.mouse.up()
		await positionResponse

		const expected = ['section-1', 'task-3', 'task-1', 'task-2', 'section-2', 'task-4', 'task-5', 'section-3', 'task-6', 'task-7', 'section-0', 'task-8']
		await expect.poll(() => chartRowIds(page)).toEqual(expected)
		expect(positionRequestCount).toBe(1)
		const positionBodies = await sentBodies(page, /\/tasks\/3\/position$/, 'PUT')
		expect(positionBodies).toHaveLength(1)
		expect(positionBodies[0].project_view_id).toBe(2)
		await page.screenshot({path: `${SHOTS}/06-row-reordered.png`})

		await page.reload()
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(8)
		expect(await chartRowIds(page)).toEqual(expected)

		// Dropping a kitchen task in the outside section does nothing
		positionRequestCount = 0
		await dragGrip(page, taskRow(page, 3).locator('.gantt-row-grip'), await topEdgeOf(taskRow(page, 5)), false)
		// While the pointer is over the other section there is no drop line, and the dragged row is the one that is dimmed
		await expect(taskRow(page, 3)).toHaveClass(/is-row-dragged/)
		await expect(page.locator('.gantt-row-drop-indicator')).toHaveCount(0)
		await page.screenshot({path: `${SHOTS}/06-drag-over-other-section.png`})
		await page.mouse.up()
		await page.waitForTimeout(1000)
		expect(positionRequestCount).toBe(0)
		expect(await chartRowIds(page)).toEqual(expected)
		await expect(page.locator('.gantt-row-drop-indicator')).toHaveCount(0)
	})

	test('keeps manual row order without grouping', async ({authenticatedPage: page}) => {
		await seedBoard({row_order: 'manual'})
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(8)
		expect(await chartRowIds(page)).toEqual(UNGROUPED_ROWS)

		const positionResponse = page.waitForResponse(response => /\/tasks\/8\/position$/.test(response.url()))
		await dragGrip(page, taskRow(page, 8).locator('.gantt-row-grip'), await topEdgeOf(taskRow(page, 1)))
		await positionResponse

		const expected = ['task-8', 'task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6', 'task-7']
		await expect.poll(() => chartRowIds(page)).toEqual(expected)

		await page.reload()
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(8)
		expect(await chartRowIds(page)).toEqual(expected)
	})

	test('lets a user who can write but not administer try the settings without saving them', async ({authenticatedPage: page, browser, apiContext}) => {
		const [writer] = await UserFactory.create(1, {id: 2}, false)
		await seedBoard()
		await UserProjectFactory.create(1, {project_id: 1, user_id: 2, permission: 1})
		// The owner's own page is not used in this test
		await page.goto('about:blank')

		const context = await browser.newContext()
		try {
			const writerPage = await context.newPage()
			await login(writerPage, apiContext, writer)
			const writes: string[] = []
			writerPage.on('request', request => {
				if (isViewWrite(request.url(), request.method())) {
					writes.push(`${request.method()} ${request.url()}`)
				}
			})

			await writerPage.goto(VIEW_URL)
			await expect(writerPage.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
			await expect(writerPage.locator('#gantt-settings-not-saved')).toBeVisible()
			expect(await chartRowIds(writerPage)).toEqual(UNGROUPED_ROWS)

			await writerPage.locator('#groupBy').selectOption('label')
			await expect(writerPage.locator('.gantt-section-row')).toHaveCount(4)
			expect(await chartRowIds(writerPage)).toEqual(GROUPED_ROWS)
			await expect(writerPage.locator('#gantt-settings-not-saved')).toBeVisible()

			// Longer than the delay before a save would be sent
			await writerPage.waitForTimeout(1500)
			expect(writes).toEqual([])
			await expect(writerPage.locator('.notification')).toHaveCount(0)
			await writerPage.screenshot({path: `${SHOTS}/08-writer-regrouped.png`})

			await writerPage.reload()
			await expect(writerPage.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
			expect(await chartRowIds(writerPage)).toEqual(UNGROUPED_ROWS)
			await expect(writerPage.locator('.gantt-section-row')).toHaveCount(0)
			expect(writes).toEqual([])
		} finally {
			await context.close()
		}
	})

	test('keeps the date header at the top-left corner with grouping on and the chart scrolled down and right', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await seedMany(40, {group_by: 'label', row_order: 'manual'})
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(40)
		await expect(page.locator('.gantt-section-row')).toHaveCount(3)
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(40)

		await scrollChart(page, 800, 600)
		const container = page.locator('.gantt-container')
		expect(await container.evaluate(el => el.scrollTop)).toBeGreaterThan(300)
		expect(await container.evaluate(el => el.scrollLeft)).toBeGreaterThan(300)
		const box = await container.boundingBox()
		const header = await page.locator('.gantt-header-row').boundingBox()
		expect(box).not.toBeNull()
		expect(header).not.toBeNull()

		for (const dx of [2, 12, 22, 60, 200]) {
			for (const dy of [2, header!.height / 2, header!.height - 2]) {
				const hit = await page.evaluate(([x, y]) => {
					const el = document.elementFromPoint(x, y)
					return {
						inHeader: Boolean(el?.closest('.gantt-header-row')),
						onRowContent: Boolean(el?.closest('.gantt-section-label, .gantt-section-grip, .gantt-row-grip, .gantt-bar')),
					}
				}, [box!.x + dx, header!.y + dy])
				expect(hit, `point ${dx},${dy}`).toEqual({inHeader: true, onRowContent: false})
			}
		}

		await frameChart(page)
		await scrollChart(page, 800, 400)
		await page.screenshot({path: `${SHOTS}/09-sticky-header-grouped.png`})
	})

	test('keeps the date header under the navbar when the page is scrolled to the bottom', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 700})
		await seedMany(40)
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(40)

		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)

		const navbar = await page.locator('header.navbar').boundingBox()
		const container = await page.locator('.gantt-container').boundingBox()
		expect(navbar).not.toBeNull()
		expect(container).not.toBeNull()
		const navbarBottom = navbar!.y + navbar!.height
		// The page was scrolled far enough that the top of the chart is behind the navbar
		expect(container!.y).toBeLessThan(navbarBottom)

		await expect.poll(async () => (await page.locator('.gantt-timeline-months').boundingBox())!.y).toBeGreaterThanOrEqual(navbarBottom - 0.5)
		const months = await page.locator('.gantt-timeline-months').boundingBox()
		expect(months!.y).toBeLessThanOrEqual(navbarBottom + 1)
		expect(months!.y + months!.height).toBeLessThanOrEqual(700)
	})

	test('scrolls the chart while a row is dragged near its bottom edge', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await seedMany(40, {row_order: 'manual'})
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(40)
		await frameChart(page)

		const container = page.locator('.gantt-container')
		const box = await container.boundingBox()
		expect(box).not.toBeNull()
		expect(box!.y + box!.height).toBeLessThanOrEqual(900)
		expect(await container.evaluate(el => el.scrollTop)).toBe(0)

		const targetY = box!.y + box!.height - 20
		await dragGrip(page, taskRow(page, 1).locator('.gantt-row-grip'), targetY, false)
		await page.waitForTimeout(1000)
		const scrolled = await container.evaluate(el => el.scrollTop)
		await page.mouse.up()
		expect(scrolled).toBeGreaterThan(100)
	})

	test('keeps section labels at the left edge on a phone when the chart is scrolled sideways', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 390, height: 844})
		await seedBoard({group_by: 'label'})
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		await expect(page.locator('.gantt-section-row')).toHaveCount(4)

		await scrollChart(page, 0, 500)
		const container = page.locator('.gantt-container')
		expect(await container.evaluate(el => el.scrollLeft)).toBeGreaterThan(300)
		const containerBox = await container.boundingBox()
		expect(containerBox).not.toBeNull()

		for (const key of [1, 2, 3, 0]) {
			const label = await sectionRow(page, key).locator('.gantt-section-label').boundingBox()
			expect(label, `section ${key}`).not.toBeNull()
			expect(Math.abs(label!.x - containerBox!.x), `section ${key} left edge`).toBeLessThanOrEqual(1)
		}
		await frameChart(page)
		await page.screenshot({path: `${SHOTS}/12-phone-labels-at-left-edge.png`})
	})
})

test.describe('task name column', () => {
	const SHOTS = '/tmp/claude-1000/s/440456719435/scratchpad/12'
	const VIEW_URL = '/projects/1/2'
	const VIEW_API = /\/projects\/1\/views\/2$/

	// Label ids: kitchen 1, outside 2, stairs 3. Task 1 is the parent of task 2.
	const TASK_TITLES = [
		'Strip the old cabinets',
		'Haul off the cabinet doors',
		'Hang new wall cabinets',
		'Build the deck frame',
		'Set the fence posts',
		'Fit the stair railing',
		'Cut the stair treads',
		'Order the dumpster',
	]
	const TASK_LABELS = [1, 1, 1, 2, 2, 3, 3, 0]
	const LABEL_TITLES = ['kitchen', 'outside', 'stairs']

	const baseTime = Date.now()
	const startOf = (n: number) => new Date(baseTime + n * 60_000).toISOString()
	const endDate = new Date(new Date(baseTime).setDate(new Date(baseTime).getDate() + 4)).toISOString()

	async function seedBoard(configuration?: Record<string, unknown>) {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {
			id: 2,
			project_id: 1,
			view_kind: 1,
			...(configuration ? {gantt_configuration: JSON.stringify(configuration)} : {}),
		})
		await TaskFactory.create(8, {
			id: (i: number) => i,
			index: (i: number) => i,
			title: (i: number) => TASK_TITLES[i - 1],
			start_date: (i: number) => startOf(i),
			end_date: endDate,
		})
		await LabelFactory.create(3, {
			id: (i: number) => i,
			title: (i: number) => LABEL_TITLES[i - 1],
			hex_color: (i: number) => ['e8a317', '1973ff', '9c27b0'][i - 1],
		})
		const labelled = TASK_LABELS.map((label, index) => ({label, task: index + 1})).filter(entry => entry.label !== 0)
		await LabelTaskFactory.create(labelled.length, {
			id: (i: number) => i,
			task_id: (i: number) => labelled[i - 1].task,
			label_id: (i: number) => labelled[i - 1].label,
		})
		const links = [
			{task_id: 2, other_task_id: 1, relation_kind: 'parenttask'},
			{task_id: 1, other_task_id: 2, relation_kind: 'subtask'},
			{task_id: 3, other_task_id: 4, relation_kind: 'precedes'},
			{task_id: 4, other_task_id: 3, relation_kind: 'follows'},
		]
		await TaskRelationFactory.create(links.length, {
			id: (i: number) => i,
			task_id: (i: number) => links[i - 1].task_id,
			other_task_id: (i: number) => links[i - 1].other_task_id,
			relation_kind: (i: number) => links[i - 1].relation_kind,
		})
		await TaskPositionFactory.create(8, {
			task_id: (i: number) => i,
			project_view_id: 2,
			position: (i: number) => i * 1000,
		})
	}

	async function openBoard(page: Page, configuration?: Record<string, unknown>) {
		await seedBoard(configuration)
		await page.goto(VIEW_URL)
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		// A loading overlay that is still fading out would take the presses and hit tests
		await expect(page.locator('.vikunja-loading')).toHaveCount(0)
	}

	const names = (page: Page) => page.locator('.gantt-rows .gantt-row-name')
	const namesCheckbox = (page: Page) => page.locator('.gantt-options .fancy-checkbox').filter({hasText: 'Show task names'})

	async function scrollChart(page: Page, top: number, left: number) {
		await page.locator('.gantt-container').evaluate((el, [t, l]) => {
			el.scrollTop = t
			el.scrollLeft = l
		}, [top, left])
	}

	async function frameChart(page: Page) {
		await page.evaluate(() => {
			const box = document.querySelector('.gantt-container')!.getBoundingClientRect()
			window.scrollBy(0, box.top - 64)
		})
	}

	test('is on by default and shows each task title in row order, with and without grouping', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await openBoard(page)

		await expect(namesCheckbox(page)).toBeVisible()
		await expect(names(page)).toHaveCount(8)
		expect(await names(page).allTextContents()).toEqual(TASK_TITLES.map(title => title))
		await expect(page.locator('.gantt-header-corner')).toContainText('Task')
		await frameChart(page)
		await page.screenshot({path: `${SHOTS}/01-desktop-ungrouped.png`})

		// Each name sits on the same line as its bar
		for (let id = 1; id <= 8; id++) {
			const name = await page.locator(`.gantt-row-name[data-task-id="${id}"]`).boundingBox()
			const bars = await page.locator(`.gantt-row-bars[data-row-id="task-${id}"]`).boundingBox()
			expect(name, `name of task ${id}`).not.toBeNull()
			expect(Math.abs((name!.y + name!.height / 2) - (bars!.y + bars!.height / 2)), `row of task ${id}`).toBeLessThanOrEqual(1)
		}

		await page.locator('#groupBy').selectOption('label')
		await expect(page.locator('.gantt-section-row')).toHaveCount(4)
		await expect(names(page)).toHaveCount(8)
		expect(await names(page).allTextContents()).toEqual(TASK_TITLES)
		// The section rows have no name cell
		await expect(page.locator('.gantt-section-row .gantt-row-name')).toHaveCount(0)
		await frameChart(page)
		await page.screenshot({path: `${SHOTS}/02-desktop-grouped.png`})

		// A subtask is indented under its parent
		const parent = await page.locator('.gantt-row-name[data-task-id="1"]').evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart))
		const child = await page.locator('.gantt-row-name[data-task-id="2"]').evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart))
		expect(child - parent).toBe(12)
	})

	test('stays at the left edge and readable when the chart is scrolled sideways', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await openBoard(page, {group_by: 'label'})
		await expect(names(page)).toHaveCount(8)

		await scrollChart(page, 0, 600)
		const container = page.locator('.gantt-container')
		expect(await container.evaluate(el => el.scrollLeft)).toBeGreaterThan(300)
		const containerBox = await container.boundingBox()
		expect(containerBox).not.toBeNull()

		for (let id = 1; id <= 8; id++) {
			const cell = page.locator(`.gantt-row-name[data-task-id="${id}"]`)
			const box = await cell.boundingBox()
			expect(box, `name of task ${id}`).not.toBeNull()
			// the lead block, not the text, is what is pinned; the name starts after the (absent) grip
			expect(Math.abs(box!.x - containerBox!.x), `name ${id} left edge`).toBeLessThanOrEqual(1)
			// not covered by a bar, an arrow or a grid line
			const hit = await cell.evaluate(el => {
				const rect = el.getBoundingClientRect()
				const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
				return top === el || el.contains(top) ? 'name' : `${top?.tagName}.${top?.className}`
			})
			expect(hit, `what is over name ${id}`).toBe('name')
		}
		// Section labels are still at the left edge and not narrower than before
		await expect(page.locator('.gantt-section-row[data-section-key="1"] .gantt-section-title')).toBeVisible()
		await frameChart(page)
		await page.screenshot({path: `${SHOTS}/03-scrolled-sideways.png`})
	})

	test('opens the task when its name is clicked', async ({authenticatedPage: page}) => {
		await openBoard(page)

		await page.locator('.gantt-row-name[data-task-id="4"]').click()

		await expect(page).toHaveURL(/\/tasks\/4/)
		await expect(page.locator('.task-view')).toContainText(TASK_TITLES[3])
	})

	test('can be switched off, writes nothing to the view, and is remembered on this device', async ({authenticatedPage: page}) => {
		const viewWrites: string[] = []
		page.on('request', request => {
			if (VIEW_API.test(request.url()) && request.method() !== 'GET') {
				viewWrites.push(`${request.method()} ${request.url()}`)
			}
		})
		await openBoard(page)
		await expect(names(page)).toHaveCount(8)
		const gridBefore = await page.locator('.gantt-grid-lines').boundingBox()

		await namesCheckbox(page).click()
		await expect(names(page)).toHaveCount(0)
		await expect(page.locator('.gantt-header-corner')).toHaveCount(0)
		const gridOff = await page.locator('.gantt-grid-lines').boundingBox()
		expect(gridBefore!.x).toBeGreaterThan(gridOff!.x + 90)

		await page.reload()
		await expect(page.locator('.gantt-rows .gantt-row-bars')).toHaveCount(8)
		await expect(names(page)).toHaveCount(0)

		await namesCheckbox(page).click()
		await expect(names(page)).toHaveCount(8)
		await page.reload()
		await expect(names(page)).toHaveCount(8)

		expect(viewWrites).toEqual([])
	})

	test('on a phone the column is between 96 px and 30% of the chart and the timeline keeps at least 5 days', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 390, height: 844})
		await openBoard(page)
		await expect(names(page)).toHaveCount(8)

		const container = page.locator('.gantt-container')
		const containerBox = await container.boundingBox()
		const lead = await page.locator('.gantt-row-lead').first().boundingBox()
		expect(containerBox).not.toBeNull()
		expect(lead).not.toBeNull()
		expect(lead!.width).toBeGreaterThanOrEqual(96)
		expect(lead!.width).toBeLessThanOrEqual(containerBox!.width * 0.3 + 1)

		const visibleDays = await page.locator('.gantt-timeline-days .timeunit').evaluateAll((cells, bounds) => cells.filter(cell => {
			const rect = cell.getBoundingClientRect()
			return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
		}).length, {left: lead!.x + lead!.width, right: containerBox!.x + containerBox!.width})
		expect(visibleDays).toBeGreaterThanOrEqual(5)

		await frameChart(page)
		await page.screenshot({path: `${SHOTS}/05-phone.png`})
	})

	test('shows grip and name together in manual order, and a drag by the grip still reorders', async ({authenticatedPage: page}) => {
		await page.setViewportSize({width: 1440, height: 900})
		await openBoard(page, {row_order: 'manual'})
		await expect(page.locator('.gantt-rows .gantt-row-grip')).toHaveCount(8)
		await expect(names(page)).toHaveCount(8)
		await expect(page.locator('.gantt-row-lead').first().locator('.gantt-row-grip')).toHaveCount(1)
		await expect(page.locator('.gantt-row-lead').first().locator('.gantt-row-name')).toHaveCount(1)
		const grip = await page.locator('.gantt-row-grip').first().boundingBox()
		const name = await names(page).first().boundingBox()
		expect(name!.x).toBeGreaterThanOrEqual(grip!.x + grip!.width - 1)

		let positionRequests = 0
		page.on('request', request => {
			if (/\/tasks\/\d+\/position$/.test(request.url()) && request.method() === 'PUT') {
				positionRequests++
			}
		})

		await frameChart(page)
		await page.screenshot({path: `${SHOTS}/06-manual-order.png`})

		// Task 8 goes to the top
		const rowOf = (id: number) => page.locator(`.gantt-rows [role="row"]:has([data-row-id="task-${id}"])`)
		const gripBox = await rowOf(8).locator('.gantt-row-grip').boundingBox()
		const targetBox = await rowOf(1).boundingBox()
		const x = gripBox!.x + gripBox!.width / 2
		const y = gripBox!.y + gripBox!.height / 2
		await expect(page.locator('.vikunja-loading')).toHaveCount(0)
		const positionResponse = page.waitForResponse(response => /\/tasks\/8\/position$/.test(response.url()))
		await page.mouse.move(x, y)
		await page.mouse.down()
		await page.mouse.move(x, (y + targetBox!.y) / 2, {steps: 6})
		await page.mouse.move(x, targetBox!.y + 2, {steps: 6})
		await page.mouse.up()
		await positionResponse

		await expect.poll(() => names(page).allTextContents()).toEqual([TASK_TITLES[7], ...TASK_TITLES.slice(0, 7)])
		expect(positionRequests).toBe(1)
	})
})
