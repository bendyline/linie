package usage

import (
	"context"
	"database/sql"
	"time"
)

// Row is what an account used on one day.
type Row struct {
	Account  string    `json:"account"`
	Day      time.Time `json:"day"`
	Requests int64     `json:"requests"`
}

type Store struct{ DB *sql.DB }

// Month lists what an account used this month. Account 0 stands for all of them.
func (s Store) Month(ctx context.Context, accountID int64) ([]Row, error) {
	found, err := s.DB.QueryContext(ctx, `
		SELECT a.name, u.day, u.requests FROM usage u JOIN accounts a ON a.id = u.account_id
		WHERE ($1::bigint = 0 OR u.account_id = $1) AND u.day >= date_trunc('month', now())
		ORDER BY a.name, u.day`, accountID)
	if err != nil {
		return nil, err
	}
	defer found.Close()

	rows := []Row{}
	for found.Next() {
		var row Row
		if err := found.Scan(&row.Account, &row.Day, &row.Requests); err != nil {
			return nil, err
		}
		rows = append(rows, row)
	}
	return rows, found.Err()
}
