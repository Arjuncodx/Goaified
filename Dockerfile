FROM python:3.12-slim-bookworm
# Trust this computer's own root certificate, if start.cmd or start.sh found one (antivirus, office proxy).
COPY certs/ /usr/local/share/ca-certificates/local/
RUN update-ca-certificates 2>/dev/null
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt PIP_CERT=/etc/ssl/certs/ca-certificates.crt \
    PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 MODELS_DIR=/models HF_HUB_DISABLE_TELEMETRY=1 DO_NOT_TRACK=1
WORKDIR /app
COPY requirements.txt .
RUN pip install -q --no-cache-dir --disable-pip-version-check --root-user-action=ignore uv==0.14.0 \
 && UV_HTTP_TIMEOUT=180 uv pip install --system --no-cache -r requirements.txt
# Models are part of the image, so the app starts offline and behaves the same everywhere.
COPY scripts/download_models.py scripts/
RUN python scripts/download_models.py /models && chmod -R a+rX /models
ENV HF_HUB_OFFLINE=1
COPY . .
RUN useradd --system --no-create-home staffdesk
USER staffdesk
EXPOSE 8000
CMD ["uvicorn", "staffdesk.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
