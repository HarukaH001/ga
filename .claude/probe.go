package main

import (
	"database/sql"
	"fmt"
	_ "modernc.org/sqlite"
)

func main() {
	db, err := sql.Open("sqlite", "/home/hub/.config/ga-games/ga.sqlite3")
	if err != nil {
		fmt.Println("open:", err)
		return
	}
	var n int
	if err := db.QueryRow("SELECT count(*) FROM games").Scan(&n); err != nil {
		fmt.Println("count:", err)
		return
	}
	fmt.Println("games:", n)
	var id string
	err = db.QueryRow("SELECT id FROM games WHERE json_extract(record,'$.winner') IS NOT NULL ORDER BY saved DESC LIMIT 1").Scan(&id)
	fmt.Println("json_extract:", id, "err:", err)
}
