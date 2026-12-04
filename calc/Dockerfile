# The calculations of the AI chat (R-154, ADR 0053): Python with SymPy behind a Unix socket. The
# code it runs comes from a language model, so deploy/docker-compose.yml starts it without any
# network, read-only and without privileges; every run is a forked child with its own limits.
FROM python:3.13-slim
RUN pip install --no-cache-dir sympy==1.14.0 mpmath==1.3.0 \
	&& mkdir -p /run/calc && chown 65534:65534 /run/calc
COPY server.py /app/server.py
USER 65534:65534
ENV PYTHONDONTWRITEBYTECODE=1
VOLUME /run/calc
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import socket; s = socket.socket(socket.AF_UNIX); s.connect('/run/calc/calc.sock')"]
CMD ["python", "-I", "/app/server.py", "--socket", "/run/calc/calc.sock"]
