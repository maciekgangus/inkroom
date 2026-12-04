# calc

Obliczenia czatu AI (R-154, ADR 0053): serwer HTTP na gnieździe uniksowym, który wykonuje kod w
Pythonie z SymPy, każdy w osobnym procesie z limitem pamięci (256 MB), czasu (5 s), plików i
procesów. Kod pisze model językowy, więc kontener działa bez sieci, tylko do odczytu i bez uprawnień
(`deploy/docker-compose.yml`). Aplikacja łączy się przez `CALC_SOCKET`.

- Testy: `uv run --no-project --with sympy python -m unittest -v` (w tym katalogu)
- Lokalnie bez Dockera: `uv run --no-project --with sympy python server.py --socket /tmp/calc.sock`,
  a aplikacja z `CALC_SOCKET=/tmp/calc.sock`
- `POST /run {"code": "..."}` zwraca `{"output": "...", "error": "..."}`, `GET /healthz` zwraca `ok`
