module github.com/apv022/theoria/apps/sol

go 1.27.5

require (
	github.com/apv022/mcf-go v0.0.0
	github.com/apv022/sol v0.3.39
	golang.org/x/text v0.45.0
)

require (
	github.com/yuin/goldmark v1.8.8 // indirect
	go.yaml.in/yaml/v3 v3.0.6 // indirect
	golang.org/x/net v0.65.0 // indirect
)

ignore ./web

replace github.com/apv022/mcf-go => ../../../mcf-go
