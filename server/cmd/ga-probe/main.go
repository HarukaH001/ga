package main

import (
	"fmt"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

func main() {
	s, err := history.New("/home/hub/.config/ga-games")
	if err != nil {
		fmt.Println("new:", err)
		return
	}
	rows := s.Listing(5, "")
	fmt.Println("rows:", len(rows))
	for _, r := range rows {
		fmt.Println(r.ID, r.Saved, r.Mode)
	}
}
