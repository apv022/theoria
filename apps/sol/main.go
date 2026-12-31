// Theoria as a Sol app. Sol starts it; there is nothing to run by hand.
package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/app"
)

//go:embed app.json
var manifest []byte

//go:embed all:dist
var web embed.FS

// Version is set by the build and is the same as in the bundle's app.json.
var Version = "0.0.0"

func main() {
	log.SetFlags(0)
	if len(os.Args) > 1 {
		if os.Args[1] == "version" {
			fmt.Println(Version)
			return
		}
		log.Fatalf("Theoria runs inside Sol. Install it with: sol app install %s\nThen: sol open theoria, or sol do --help theoria", folder())
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Fatal("theoria: ", err)
	}
}

func folder() string {
	exe, err := os.Executable()
	if err != nil {
		return "<this folder>"
	}
	return filepath.Dir(exe)
}

func run(ctx context.Context) error {
	api, err := sol.FromEnv()
	if err != nil {
		return err
	}
	m, err := sol.ParseManifest(manifest)
	if err != nil {
		return err
	}
	m.Version = Version
	page, err := fs.Sub(web, "dist")
	if err != nil {
		return err
	}
	a, err := app.New(ctx, api, m, page, os.Getenv("SOL_APP_DATA"))
	if err != nil {
		return err
	}
	return sol.Serve(ctx, api, a)
}
