import {describe, expect, it} from 'vitest'
import {getRowReorder, type ReorderRow} from './ganttRowReorder'

// A, B (with subtask B1), C
const ROWS: ReorderRow[] = [
	{taskId: 1, parentId: null, indentLevel: 0, position: 100},
	{taskId: 2, parentId: null, indentLevel: 0, position: 200},
	{taskId: 3, parentId: 2, indentLevel: 1, position: 50},
	{taskId: 4, parentId: null, indentLevel: 0, position: 300},
]

describe('getRowReorder', () => {
	it('moves a row to the top', () => {
		expect(getRowReorder(ROWS, 3, 0)).toEqual({position: 50, indicatorRow: 0})
	})

	it('moves a row to the bottom', () => {
		expect(getRowReorder(ROWS, 0, 4)).toEqual({position: 300 + 2 ** 16, indicatorRow: 4})
	})

	it('moves a row between two siblings', () => {
		expect(getRowReorder(ROWS, 3, 1)).toEqual({position: 150, indicatorRow: 1})
	})

	it('drops after a sibling together with its subtasks', () => {
		expect(getRowReorder(ROWS, 0, 2)).toEqual({position: 250, indicatorRow: 3})
	})

	it('returns null when the row would stay where it is', () => {
		expect(getRowReorder(ROWS, 0, 0)).toBeNull()
		expect(getRowReorder(ROWS, 0, 1)).toBeNull()
		expect(getRowReorder(ROWS, 1, 3)).toBeNull()
	})

	it('returns null for an only child', () => {
		expect(getRowReorder(ROWS, 2, 0)).toBeNull()
	})

	it('keeps a subtask among its siblings', () => {
		const rows: ReorderRow[] = [
			{taskId: 1, parentId: null, indentLevel: 0, position: 100},
			{taskId: 2, parentId: 1, indentLevel: 1, position: 10},
			{taskId: 3, parentId: 1, indentLevel: 1, position: 20},
			{taskId: 4, parentId: null, indentLevel: 0, position: 200},
		]
		expect(getRowReorder(rows, 2, 0)).toEqual({position: 5, indicatorRow: 1})
		expect(getRowReorder(rows, 1, 4)).toEqual({position: 20 + 2 ** 16, indicatorRow: 3})
	})

	it('never mixes top-level rows of different groups', () => {
		const rows: ReorderRow[] = [
			{taskId: 1, parentId: null, indentLevel: 0, position: 100, groupKey: 'section-1'},
			{taskId: 2, parentId: null, indentLevel: 0, position: 200, groupKey: 'section-1'},
			{taskId: 3, parentId: null, indentLevel: 0, position: 50, groupKey: 'section-2'},
			{taskId: 4, parentId: null, indentLevel: 0, position: 60, groupKey: 'section-2'},
		]
		// Dropped below the last row of the other group: only the siblings in its own group count.
		expect(getRowReorder(rows, 0, 4)).toEqual({position: 200 + 2 ** 16, indicatorRow: 2})
		expect(getRowReorder(rows, 3, 0)).toEqual({position: 25, indicatorRow: 2})
		// A row alone in its group has nowhere to go.
		expect(getRowReorder([rows[0], rows[2]], 0, 2)).toBeNull()
	})

	it('treats rows without a group key as one group', () => {
		const rows: ReorderRow[] = [
			{taskId: 1, parentId: null, indentLevel: 0, position: 100},
			{taskId: 2, parentId: null, indentLevel: 0, position: 200, groupKey: undefined},
		]
		expect(getRowReorder(rows, 1, 0)).toEqual({position: 50, indicatorRow: 0})
	})

	describe('with section rows (indent level -1)', () => {
		const section = (ordinal: number): ReorderRow =>
			({taskId: 0, parentId: null, indentLevel: -1, position: ordinal, groupKey: 'sections'})
		// S1 [a, a1], S2 [b], S3 [c]
		const rows: ReorderRow[] = [
			section(1),
			{taskId: 1, parentId: null, indentLevel: 0, position: 10, groupKey: 'section-1'},
			{taskId: 2, parentId: 1, indentLevel: 1, position: 10, groupKey: 'section-1'},
			section(2),
			{taskId: 3, parentId: null, indentLevel: 0, position: 10, groupKey: 'section-2'},
			section(3),
			{taskId: 4, parentId: null, indentLevel: 0, position: 10, groupKey: 'section-3'},
		]

		it('ends the block of a task row at the next section row', () => {
			// b and a share a group key, with a section row between them; a's block (a, a1) ends at S2.
			const sameGroup: ReorderRow[] = [
				{taskId: 5, parentId: null, indentLevel: 0, position: 10, groupKey: 'all'},
				section(1),
				{taskId: 1, parentId: null, indentLevel: 0, position: 20, groupKey: 'all'},
				{taskId: 2, parentId: 1, indentLevel: 1, position: 10, groupKey: 'all'},
				section(2),
			]
			expect(getRowReorder(sameGroup, 0, 5)).toEqual({position: 20 + 2 ** 16, indicatorRow: 4})
		})

		it('has nothing to reorder for the only task row of a section', () => {
			expect(getRowReorder(rows, 1, 4)).toBeNull()
		})

		it('moves a section together with every row below it up to the next section', () => {
			expect(getRowReorder(rows, 5, 0)).toEqual({position: 0.5, indicatorRow: 0})
			// S1 dropped below S2: lands between S2 and S3, the drop line sits above S3.
			expect(getRowReorder(rows, 0, 5)).toEqual({position: 2.5, indicatorRow: 5})
			// S1 dropped below the last section carries a, a1 (a block of three) and ends the list.
			expect(getRowReorder(rows, 0, 7)).toEqual({position: 3 + 2 ** 16, indicatorRow: 7})
		})

		it('keeps a section move away from the rows of other groups', () => {
			// The slot sits inside S1 (between a and a1), but a section only compares itself with sections:
			// S3 lands after S1, and the drop line is drawn above S2.
			expect(getRowReorder(rows, 5, 2)).toEqual({position: 1.5, indicatorRow: 3})
		})

		it('returns null when a section would stay where it is', () => {
			expect(getRowReorder(rows, 3, 3)).toBeNull()
			expect(getRowReorder(rows, 3, 5)).toBeNull()
		})
	})
})
