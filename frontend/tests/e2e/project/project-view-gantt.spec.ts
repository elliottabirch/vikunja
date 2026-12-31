import type {Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import dayjs from 'dayjs'
import {TaskFactory} from '../../factories/task'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'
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
		await page.goto('/projects/1/2?order=manual')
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
