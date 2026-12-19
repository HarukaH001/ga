package main

import (
	"fmt"
	"os"

	"github.com/HarukaH001/ga-hangar/server/internal/ai"
)

func main() {
	key := os.Getenv("ORP_KEY")
	c := ai.NewCatalog("/home/hub/.config/ga-models.json", "/home/hub/.config/ga-aa.json")
	res, err := c.ProbeKey("openrouter-play", key)
	fmt.Println("err:", err)
	fmt.Println("count:", len(res))
	if len(res) > 0 {
		fmt.Println("first:", res[0])
	}
}
