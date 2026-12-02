.PHONY: dev start test lint format seed

dev:
	npm run dev:all

start:
	npm run start

test:
	npm test && pytest tests/backend

lint:
	npm run lint && ruff check db.py server.py tests/backend/test_partituras_db.py

format:
	npm run format && ruff format db.py server.py tests/backend/test_partituras_db.py

seed:
	npm run seed:demo -- --count $(or $(COUNT),10)
