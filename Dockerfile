FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    ECCODES_DEFINITION_PATH=/usr/share/eccodes/definitions \
    ECMWFLIBS_ECCODES_DEFINITION_PATH=/usr/share/eccodes/definitions \
    ECMWFLIBS_ECCODES=/usr/lib/x86_64-linux-gnu/libeccodes.so.0

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-eccodes libeccodes0 libeccodes-tools python3-pip dpkg-dev ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN test -e /usr/lib/x86_64-linux-gnu/libeccodes.so.0 && ldconfig

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN python3 -m pip install --no-cache-dir --break-system-packages ecmwf-opendata && chmod +x /app/scripts/grib_point.py /app/scripts/fetch_and_sample.py /app/scripts/test_grib_aggregation.py

EXPOSE 3000
CMD ["npm", "start"]
