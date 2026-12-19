// Command monthly prints what every customer used this month.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"os"

	"example.com/meter/usage"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func main() {
	db, err := sql.Open("pgx", os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	rows, err := usage.Store{DB: db}.Month(context.Background(), 0)
	if err != nil {
		log.Fatal(err)
	}
	for _, row := range rows {
		fmt.Printf("%s\t%s\t%d\n", row.Account, row.Day.Format("2006-01-02"), row.Requests)
	}
}
