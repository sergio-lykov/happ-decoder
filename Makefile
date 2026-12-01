COMPOSE = docker compose -f docker-compose.yml

.PHONY: build router up restart down bash shell lint test check logs

build:
	$(COMPOSE) run --rm --build app pnpm build

router:
	$(COMPOSE) run --rm --build app pnpm build:router

up:
	$(MAKE) build
	$(COMPOSE) up -d --wait --remove-orphans nginx
	$(COMPOSE) exec -T nginx nginx -t
	@$(COMPOSE) ps --format \
		'{{range .Publishers}}{{if .PublishedPort}}Happ Decoder: http://localhost:{{.PublishedPort}}{{println}}{{end}}{{end}}' nginx | sort -u

restart:
	$(MAKE) build
	$(COMPOSE) up -d --wait --force-recreate nginx
	$(COMPOSE) exec -T nginx nginx -t

down:
	$(COMPOSE) down --remove-orphans

bash:
	$(COMPOSE) run --rm --build app sh

shell:
	$(COMPOSE) run --rm --build app node

lint:
	$(COMPOSE) run --rm --build app pnpm check

test:
	$(COMPOSE) run --rm --build app sh -c 'pnpm build && pnpm test'

check:
	$(MAKE) lint
	$(MAKE) test

logs:
	$(COMPOSE) logs -f nginx
