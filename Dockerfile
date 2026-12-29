FROM node:22-bookworm-slim

ENV NODE_ENV=production \\
    PYTHONUNBUFFERED=1 \\
    PATH=/opt/venv/bin:$PATH \\
    PYTHON_BIN=/opt/venv/bin/python \\
    ECCODES_DEFINITION_PATH=/usr/share/eccodes/definitions \\
    ECMWFLIBS_ECCODES_DEFINITION_PATH=/usr/share/eccodes/definitions

# Install native ecCodes tools/libraries separately from Python bindings.
# Do not import Debian's python3-eccodes here: its binding can fail to locate
# the native library in this image before the application venv is created.
RUN apt-get update && apt-get install -y --no-install-recommends \\
    python3 python3-venv libeccodes0 libeccodes-data libeccodes-tools \\
    ca-certificates curl \\
    && ldconfig \\
    && ldconfig -p | grep -q 'libeccodes.so.0' \\
    && grib_ls -V \\
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .

# Use an isolated venv and install all Python bindings from PyPI together.
# This avoids mixing Debian's dist-packages with pip-installed bindings.
RUN python3 -m venv /opt/venv \\
    && /opt/venv/bin/python -m pip install --no-cache-dir --upgrade pip \\
    && /opt/venv/bin/python -m pip install --no-cache-dir eccodes ecmwflibs ecmwf-opendata \\
    && test -x /opt/venv/bin/python \\
    && /opt/venv/bin/python -c "import sys, eccodes, ecmwflibs; from ecmwf.opendata import Client; print('Python:', sys.executable); print('ecCodes:', eccodes.codes_get_api_version()); print('ecCodes module:', eccodes.__file__); print('ecmwflibs:', ecmwflibs.__file__); print('ECMWF Open Data client: OK')" \\
    && chmod +x /app/scripts/grib_point.py /app/scripts/fetch_and_sample.py /app/scripts/test_grib_aggregation.py

EXPOSE 3000
CMD ["npm", "start"]
