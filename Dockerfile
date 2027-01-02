FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    PATH=/opt/venv/bin:$PATH \
    PYTHON_BIN=/opt/venv/bin/python \
    ECCODES_DEFINITION_PATH=/usr/share/eccodes/definitions \
    ECMWFLIBS_ECCODES_DEFINITION_PATH=/usr/share/eccodes/definitions \
    ECMWFLIBS_ECCODES=/usr/lib/x86_64-linux-gnu/libeccodes.so.0

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-venv python3-eccodes libeccodes0 libeccodes-data libeccodes-tools python3-pip dpkg-dev ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN ldconfig && ldconfig -p | grep -q 'libeccodes.so.0' && python3 -c "import eccodes; print('System ecCodes:', eccodes.codes_get_api_version())"

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN python3 -m venv --system-site-packages /opt/venv \
    && /opt/venv/bin/python -m pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/python -m pip install --no-cache-dir ecmwf-opendata pypdf \
    && test -x /opt/venv/bin/python \
    && /opt/venv/bin/python -c "import sys, eccodes, ecmwflibs; from ecmwf.opendata import Client; print('Python:', sys.executable); print('ecCodes:', eccodes.codes_get_api_version()); print('ecmwflibs:', ecmwflibs.__file__); print('ECMWF Open Data client: OK')" \
    && chmod +x /app/scripts/grib_point.py /app/scripts/fetch_and_sample.py /app/scripts/test_grib_aggregation.py

EXPOSE 3000
CMD ["npm", "start"]
