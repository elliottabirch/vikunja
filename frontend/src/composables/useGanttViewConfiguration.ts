import {
	computed,
	getCurrentScope,
	onScopeDispose,
	shallowRef,
	toValue,
	watch,
	type ComputedRef,
	type MaybeRefOrGetter,
} from 'vue'
import {useQuery} from '@tanstack/vue-query'

import type {ProjectView} from '@/client/generated'
import {createProjectViewUpdate, useUpdateProjectViewMutation} from '@/client/queries/projectViews'
import {projectQuery} from '@/client/queries/projects'
import {isRequestContextAbort} from '@/client/requestContext'
import {PERMISSIONS} from '@/constants/permissions'
import {
	capGanttViewConfiguration,
	ganttViewConfigurationsEqual,
	normalizeGanttViewConfiguration,
	type GanttViewConfiguration,
} from '@/helpers/ganttViewConfiguration'
import {error} from '@/message'

/** A burst of toggles (collapse, drag, grouping) makes one request, carrying the last value. */
const SAVE_DELAY_MS = 400

interface LocalConfiguration {
	projectId: number
	viewId: number
	configuration: GanttViewConfiguration
}

interface PendingSave extends LocalConfiguration {
	view: ProjectView
}

/**
 * The settings of one Gantt view, shared by every user of the project (`gantt_configuration` on
 * the view). The views come from the project query (the same cache the view editor and the
 * project views list read and patch), so a save shows up everywhere at once.
 *
 * `update` shows a change at once. Project admins also save it, debounced; for everyone else the
 * change only lasts until they leave the view, because the server accepts view updates from
 * project admins only.
 */
export function useGanttViewConfiguration(
	projectId: MaybeRefOrGetter<number>,
	viewId: MaybeRefOrGetter<number>,
): {
	configuration: ComputedRef<GanttViewConfiguration>
	canSave: ComputedRef<boolean>
	update: (change: (current: GanttViewConfiguration) => GanttViewConfiguration) => void
} {
	const query = useQuery(computed(() => projectQuery(Number(toValue(projectId)))))
	// No success toast. Errors are shown below, once per failed request.
	const updateView = useUpdateProjectViewMutation(undefined, () => false)

	const currentProjectId = computed(() => Number(toValue(projectId)))
	const currentViewId = computed(() => Number(toValue(viewId)))

	const view = computed(() => query.data.value?.views?.find(candidate => candidate.id === currentViewId.value))
	const serverConfiguration = computed(() => normalizeGanttViewConfiguration(view.value?.gantt_configuration))

	// Shown instead of the server value while a change is waiting to be saved or is being saved,
	// and for the whole visit when the user cannot save.
	const local = shallowRef<LocalConfiguration | null>(null)

	const configuration = computed(() => {
		const value = local.value
		if (value && value.projectId === currentProjectId.value && value.viewId === currentViewId.value) {
			return value.configuration
		}
		return serverConfiguration.value
	})

	const canSave = computed(() => query.data.value?.max_permission === PERMISSIONS.ADMIN)

	let pending: PendingSave | null = null
	let timer: ReturnType<typeof setTimeout> | null = null

	function cancelPending() {
		if (timer !== null) {
			clearTimeout(timer)
			timer = null
		}
		pending = null
	}

	async function save(request: PendingSave) {
		try {
			await updateView.mutateAsync({
				projectId: request.projectId,
				viewId: request.viewId,
				view: createProjectViewUpdate({
					...request.view,
					gantt_configuration: capGanttViewConfiguration(request.configuration),
				}),
			})
			// The saved value is now what the server has. A newer change keeps showing.
			if (local.value?.configuration === request.configuration) {
				local.value = null
			}
		} catch (cause) {
			// Show what the server has, including for a change made after this one that has not been sent yet.
			if (local.value?.projectId === request.projectId && local.value.viewId === request.viewId) {
				local.value = null
			}
			if (pending?.projectId === request.projectId && pending.viewId === request.viewId) {
				cancelPending()
			}
			if (!isRequestContextAbort(cause)) {
				error(cause)
			}
		}
	}

	function flush() {
		const request = pending
		cancelPending()
		if (request) {
			void save(request)
		}
	}

	function update(change: (current: GanttViewConfiguration) => GanttViewConfiguration) {
		const current = configuration.value
		const next = change(current)
		if (ganttViewConfigurationsEqual(current, next)) {
			return
		}

		if (ganttViewConfigurationsEqual(serverConfiguration.value, next)) {
			// Back at what the server has: nothing to save, and a waiting save would be stale.
			cancelPending()
			local.value = null
			return
		}

		const target: LocalConfiguration = {
			projectId: currentProjectId.value,
			viewId: currentViewId.value,
			configuration: next,
		}
		local.value = target

		const currentView = view.value
		if (!canSave.value || !currentView) {
			return
		}

		cancelPending()
		pending = {...target, view: currentView}
		timer = setTimeout(flush, SAVE_DELAY_MS)
	}

	// Leaving the view (or the project) sends what is waiting, and the local value belongs to the old view only.
	watch([currentProjectId, currentViewId], () => {
		flush()
		local.value = null
	}, {flush: 'sync'})

	if (getCurrentScope()) {
		onScopeDispose(flush)
	}

	return {configuration, canSave, update}
}
