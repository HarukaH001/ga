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
	rows, err := db.Query(`SELECT id,saved,mode,ai_mode,model,scenario,winner,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp,pid,player_name,
		json_extract(record,'$.usage.total'), json_extract(record,'$.usage.cost'), json_extract(record,'$.training') FROM games ORDER BY saved DESC LIMIT 5`)
	if err != nil {
		fmt.Println("query err:", err)
		return
	}
	defer rows.Close()
	nErr, nOK := 0, 0
	for rows.Next() {
		var id, saved, mode, aiMode, model, scenario, winner, fedName, zeonName, fedPlayer, zeonPlayer, playerName string
		var fedVP, zeonVP, tokens, cost any
		var pid sql.NullString
		var training sql.NullBool
		err := rows.Scan(&id, &saved, &mode, &aiMode, &model, &scenario, &winner, &fedName, &zeonName, &fedPlayer, &zeonPlayer, &fedVP, &zeonVP, &pid, &playerName, &tokens, &cost, &training)
		if err != nil {
			nErr++
			if nErr <= 3 {
				fmt.Println("scan err:", err)
			}
			continue
		}
		nOK++
		fmt.Println("row:", id, "pid:", pid.String, "name:", playerName)
	}
	fmt.Println("ok:", nOK, "err:", nErr)
}
