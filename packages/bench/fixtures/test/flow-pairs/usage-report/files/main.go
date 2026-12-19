package main

import (
	"database/sql"
	"log"
	"net/http"
	"os"
	"time"

	"example.com/meter/auth"
	"example.com/meter/usage"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func main() {
	db, err := sql.Open("pgx", os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("GET /v1/usage", auth.Require(auth.Keys{DB: db}, usage.Handler{Store: usage.Store{DB: db}}))

	server := &http.Server{Addr: ":8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}
