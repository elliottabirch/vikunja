export const NAME_COLUMN_MIN_WIDTH = 96
export const NAME_COLUMN_MAX_WIDTH = 240
const NAME_COLUMN_SHARE = 0.28

// The width of the task name column at the left of the Gantt chart: a share of the chart's
// width, never so narrow that no name is readable and never so wide that the timeline loses its room.
export function nameColumnWidth(containerClientWidth: number): number {
	const width = Math.round(containerClientWidth * NAME_COLUMN_SHARE)
	return Math.min(Math.max(width, NAME_COLUMN_MIN_WIDTH), NAME_COLUMN_MAX_WIDTH)
}
