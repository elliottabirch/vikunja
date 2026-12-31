// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package migration

import (
	"testing"

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

type projectViewsBefore20261230155024 struct {
	ID              int64  `xorm:"autoincr not null unique pk"`
	Title           string `xorm:"varchar(255) not null"`
	ProjectID       int64  `xorm:"not null index"`
	ViewKind        int    `xorm:"not null"`
	DefaultBucketID int64  `xorm:"bigint INDEX null"`
	DoneBucketID    int64  `xorm:"bigint INDEX null"`
}

func (projectViewsBefore20261230155024) TableName() string {
	return "project_views"
}

func TestAddGanttConfigurationToProjectViews20261230155024(t *testing.T) {
	x, err := db.CreateTestEngine()
	require.NoError(t, err)

	table := projectViewsBefore20261230155024{}
	t.Cleanup(func() {
		require.NoError(t, x.DropTables(table))
	})
	require.NoError(t, x.DropTables(table))
	require.NoError(t, x.Sync2(table))

	_, err = x.Insert(&projectViewsBefore20261230155024{ID: 1, Title: "Gantt", ProjectID: 7, ViewKind: 1})
	require.NoError(t, err)

	before := projectViewsTable20261230155024(t, x)
	require.NotEmpty(t, before.Indexes)

	require.NoError(t, partialSync(x, projectViews20261230155024{}))

	after := projectViewsTable20261230155024(t, x)
	column := after.GetColumn("gantt_configuration")
	require.NotNil(t, column)
	require.True(t, column.Nullable, "an older binary inserts rows without this column")
	for _, name := range before.ColumnsSeq() {
		require.NotNilf(t, after.GetColumn(name), "migration dropped column %s", name)
	}
	for name, index := range before.Indexes {
		preserved, found := after.Indexes[name]
		require.Truef(t, found, "migration dropped index %s", name)
		require.Equal(t, index.Type, preserved.Type)
		require.Equal(t, index.Cols, preserved.Cols)
	}

	// An existing row stays null, and a row written without the column still inserts.
	results, err := x.QueryString("SELECT gantt_configuration FROM project_views WHERE id = 1")
	require.NoError(t, err)
	require.Len(t, results, 1)
	require.Empty(t, results[0]["gantt_configuration"])

	_, err = x.Exec("INSERT INTO project_views (title, project_id, view_kind) VALUES ('Old binary', 7, 1)")
	require.NoError(t, err)
}

func projectViewsTable20261230155024(t *testing.T, x *xorm.Engine) *schemas.Table {
	t.Helper()
	tables, err := x.DBMetas()
	require.NoError(t, err)
	for _, table := range tables {
		if table.Name == "project_views" {
			return table
		}
	}
	t.Fatal("project_views table not found")
	return nil
}
