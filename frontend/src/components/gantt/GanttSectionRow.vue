<template>
	<GanttRowPrimitive
		:id="id"
		class="gantt-section-row"
		:class="{'is-collapsed': collapsed, 'is-row-dragged': dragged}"
		:data-section-key="section.key"
		@focus="emit('focus', id)"
		@select="emit('select', id)"
	>
		<div class="gantt-section-row-inner">
			<!-- Sticks to the left edge of the scroll area, so the section name stays on screen while the chart scrolls sideways -->
			<div class="gantt-section-label">
				<button
					v-if="showGrip"
					type="button"
					class="gantt-section-grip"
					:aria-label="$t('project.gantt.reorderSection', {section: displayTitle})"
					@keydown.stop
					@pointerdown="emit('startDrag', $event)"
				>
					<Icon icon="grip-lines" />
				</button>
				<button
					type="button"
					class="gantt-section-toggle"
					:aria-expanded="!collapsed"
					:aria-label="collapsed
						? $t('project.gantt.expandSection', {section: displayTitle})
						: $t('project.gantt.collapseSection', {section: displayTitle})"
					@keydown.stop
					@click="emit('toggle')"
				>
					<Icon
						icon="chevron-down"
						class="gantt-section-chevron"
					/>
				</button>
				<span
					v-if="color"
					class="gantt-section-dot"
					:style="{backgroundColor: color}"
				/>
				<span
					class="gantt-section-title"
					@click="emit('toggle')"
				>
					{{ displayTitle }}
				</span>
				<span class="gantt-section-count">
					{{ $t('project.gantt.sectionTaskCount', {count: taskCount}, taskCount) }}
				</span>
			</div>
		</div>
	</GanttRowPrimitive>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import GanttRowPrimitive from '@/components/gantt/primitives/GanttRowPrimitive.vue'
import {NO_LABEL_SECTION} from '@/helpers/ganttViewConfiguration'
import type {GanttSection} from '@/helpers/ganttGrouping'
import {getHexColor} from '@/helpers/task'

const props = defineProps<{
	id: string
	section: GanttSection
	collapsed: boolean
	taskCount: number
	showGrip: boolean
	dragged?: boolean
}>()

const emit = defineEmits<{
	(e: 'toggle'): void
	(e: 'startDrag', event: PointerEvent): void
	(e: 'focus', id: string): void
	(e: 'select', id: string): void
}>()

const {t} = useI18n()

const displayTitle = computed(() => props.section.key === NO_LABEL_SECTION
	? t('project.gantt.noLabelSection')
	: props.section.title)

const color = computed(() => props.section.key === NO_LABEL_SECTION
	? undefined
	: getHexColor(props.section.hexColor))
</script>

<style scoped lang="scss">
.gantt-section-row {
	// Opaque: a tint over the page background, so grid lines never show through the row.
	--gantt-section-bg: linear-gradient(
		hsla(var(--primary-h), var(--primary-s), var(--primary-l), .1),
		hsla(var(--primary-h), var(--primary-s), var(--primary-l), .1)
	), var(--white);
}

.gantt-section-row-inner {
	box-sizing: border-box;
	display: flex;
	align-items: center;
	inline-size: 100%;
	block-size: 40px;
	background: var(--gantt-section-bg);
	border-block: 1px solid var(--grey-200);
}

// Above the row grips (z-index 5 inside .gantt-rows), below the date header (z-index 10).
.gantt-section-label {
	position: sticky;
	inset-inline-start: 0;
	z-index: 6;
	display: flex;
	flex: none;
	align-items: center;
	gap: .25rem;
	block-size: 100%;
	max-inline-size: 100%;
	padding-inline-end: 1rem;
	background: var(--gantt-section-bg);
	color: var(--grey-800);
}

// Same look as .gantt-row-grip in GanttChart.vue.
.gantt-section-grip,
.gantt-section-toggle {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	inline-size: 24px;
	block-size: 40px;
	padding: 0;
	border: 0;
	background: transparent;
	color: var(--grey-400);
	cursor: pointer;

	&:hover,
	&:focus-visible {
		color: var(--grey-700);
	}
}

.gantt-section-grip {
	cursor: grab;
	touch-action: none;
}

.gantt-section-chevron {
	transition: transform $transition;

	.is-collapsed & {
		transform: rotate(-90deg);
	}

	[dir="rtl"] .is-collapsed & {
		transform: rotate(90deg);
	}
}

.gantt-section-dot {
	flex: none;
	inline-size: .75rem;
	block-size: .75rem;
	border-radius: 100%;
}

.gantt-section-title {
	min-inline-size: 0;
	max-inline-size: 30ch;
	overflow: hidden;
	font-weight: 600;
	text-overflow: ellipsis;
	white-space: nowrap;
	cursor: pointer;
}

.gantt-section-count {
	flex: none;
	margin-inline-start: .25rem;
	font-size: .85rem;
	color: var(--grey-500);
	white-space: nowrap;
}
</style>
