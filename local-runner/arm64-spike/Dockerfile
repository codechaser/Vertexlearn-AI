# syntax=docker/dockerfile:1
# Native ARM64-only experimental runner. The workflow builds this on
# ubuntu-24.04-arm without QEMU or cross-architecture emulation.
ARG PISTON_COMMIT=de2b365ac759670a3a0d13ea208a0869a92c7e64
ARG ISOLATE_COMMIT=af6db68042c3aa0ded80787fbb78bc0846ea2114
ARG PYTHON_VERSION=3.12.0
ARG NODE_VERSION=20.11.1
ARG GCC_VERSION=10.2.0

FROM debian:bookworm-slim AS piston-source
ARG PISTON_COMMIT
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && git init -q /src && cd /src \
    && git remote add origin https://github.com/engineer-man/piston.git \
    && git fetch -q --depth 1 origin "$PISTON_COMMIT" \
    && git checkout -q FETCH_HEAD \
    && test "$(git rev-parse HEAD)" = "$PISTON_COMMIT"

FROM buildpack-deps:bookworm AS isolate-build
ARG ISOLATE_COMMIT
RUN apt-get update && apt-get install -y --no-install-recommends libcap-dev \
    && rm -rf /var/lib/apt/lists/* \
    && git clone -q https://github.com/envicutor/isolate.git /tmp/isolate \
    && cd /tmp/isolate && git checkout -q "$ISOLATE_COMMIT" \
    && test "$(git rev-parse HEAD)" = "$ISOLATE_COMMIT" \
    && make -j2 install

FROM buildpack-deps:bookworm AS python-build
ARG PYTHON_VERSION
RUN set -eux; \
    test "$(dpkg --print-architecture)" = arm64; \
    apt-get update; \
    apt-get install -y --no-install-recommends libssl-dev zlib1g-dev libffi-dev \
      libsqlite3-dev libbz2-dev liblzma-dev libreadline-dev libncursesw5-dev \
      libgdbm-dev uuid-dev; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSLo /tmp/python.tgz "https://www.python.org/ftp/python/${PYTHON_VERSION}/Python-${PYTHON_VERSION}.tgz"; \
    echo '51412956d24a1ef7c97f1cb5f70e185c13e3de1f50d131c0aac6338080687afb  /tmp/python.tgz' | sha256sum -c -; \
    mkdir /tmp/python-src; tar xzf /tmp/python.tgz -C /tmp/python-src --strip-components=1; \
    cd /tmp/python-src; \
    ./configure --prefix="/piston/packages/python/${PYTHON_VERSION}" --without-ensurepip; \
    make -j2; \
    make install; \
    rm -rf /tmp/python-src /tmp/python.tgz; \
    find "/piston/packages/python/${PYTHON_VERSION}" -name __pycache__ -type d -prune -exec rm -rf {} +; \
    rm -rf "/piston/packages/python/${PYTHON_VERSION}"/lib/python3.*/test \
      "/piston/packages/python/${PYTHON_VERSION}"/lib/python3.*/idlelib; \
    "/piston/packages/python/${PYTHON_VERSION}/bin/python3.12" -c 'import sys, ssl, sqlite3; assert sys.version_info[:3] == (3, 12, 0); print("python build ok")'

FROM buildpack-deps:bookworm AS node-runtime
ARG NODE_VERSION
RUN set -eux; \
    test "$(dpkg --print-architecture)" = arm64; \
    curl -fsSLo /tmp/SHASUMS256.txt "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"; \
    curl -fsSLo "/tmp/node-v${NODE_VERSION}-linux-arm64.tar.xz" "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-arm64.tar.xz"; \
    grep " node-v${NODE_VERSION}-linux-arm64.tar.xz$" /tmp/SHASUMS256.txt | (cd /tmp && sha256sum -c -); \
    mkdir -p "/piston/packages/node/${NODE_VERSION}"; \
    tar -xJf "/tmp/node-v${NODE_VERSION}-linux-arm64.tar.xz" --strip-components=1 -C "/piston/packages/node/${NODE_VERSION}"; \
    "/piston/packages/node/${NODE_VERSION}/bin/node" --version | grep -Fx "v${NODE_VERSION}"; \
    rm -f /tmp/SHASUMS256.txt "/tmp/node-v${NODE_VERSION}-linux-arm64.tar.xz"

FROM buildpack-deps:bookworm AS gcc-build
ARG GCC_VERSION
RUN set -eux; \
    test "$(dpkg --print-architecture)" = arm64; \
    apt-get update; \
    apt-get install -y --no-install-recommends flex bison libgmp-dev libmpfr-dev \
      libmpc-dev libisl-dev; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSLo /tmp/gcc.tar.xz "https://ftp.gnu.org/gnu/gcc/gcc-${GCC_VERSION}/gcc-${GCC_VERSION}.tar.xz"; \
    mkdir /tmp/gcc-src; tar -xJf /tmp/gcc.tar.xz -C /tmp/gcc-src --strip-components=1; \
    cd /tmp/gcc-src; ./contrib/download_prerequisites; \
    mkdir /tmp/gcc-build; cd /tmp/gcc-build; \
    /tmp/gcc-src/configure --prefix="/piston/packages/gcc/${GCC_VERSION}" \
      --enable-languages=c,c++ --disable-multilib --disable-bootstrap \
      --enable-shared --enable-threads=posix --with-system-zlib; \
    make -j2; \
    make install; \
    "/piston/packages/gcc/${GCC_VERSION}/bin/g++" --version | grep -F "${GCC_VERSION}"; \
    rm -rf /tmp/gcc-src /tmp/gcc-build /tmp/gcc.tar.xz

FROM node:20.11.1-bookworm-slim AS piston
ARG PYTHON_VERSION
ARG NODE_VERSION
ARG GCC_VERSION
ENV DEBIAN_FRONTEND=noninteractive
RUN set -eux; \
    test "$(dpkg --print-architecture)" = arm64; \
    apt-get update; \
    apt-get install -y --no-install-recommends bash coreutils util-linux procps locales \
      libcap2 libssl3 zlib1g libffi8 libsqlite3-0 libbz2-1.0 liblzma5 libreadline8 \
      libc6-dev \
      libncursesw6 libgdbm6 libuuid1 libstdc++6 binutils openjdk-17-jdk-headless; \
    rm -rf /var/lib/apt/lists/*; \
    sed -i '/en_US.UTF-8/s/^# //g' /etc/locale.gen; locale-gen >/dev/null; \
    useradd -M piston; \
    mkdir -p /piston/packages

COPY --from=isolate-build /usr/local/bin/isolate /usr/local/bin/isolate
COPY --from=isolate-build /usr/local/etc/isolate /usr/local/etc/isolate
COPY --from=piston-source /src/api/package.json /src/api/package-lock.json /piston_api/
WORKDIR /piston_api
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && npm ci --omit=dev --no-audit --no-fund \
    && apt-get purge -y python3 make g++ \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*
COPY --from=piston-source /src/api/src /piston_api/src
COPY --from=python-build /piston/packages/python /piston/packages/python
COPY --from=node-runtime /piston/packages/node /piston/packages/node
COPY --from=gcc-build /piston/packages/gcc /piston/packages/gcc
COPY packages/ /tmp/arm64-packages/
COPY scripts/register-runtimes.sh /usr/local/bin/register-runtimes
RUN chmod +x /usr/local/bin/register-runtimes && /usr/local/bin/register-runtimes \
    "$PYTHON_VERSION" "$NODE_VERSION" "$GCC_VERSION" /usr/lib/jvm/java-17-openjdk-arm64
COPY --from=piston-source /src/api/src/docker-entrypoint.sh /piston_api/src/docker-entrypoint.sh
RUN chmod +x /piston_api/src/docker-entrypoint.sh \
    && node -p "require('/piston_api/package.json').version" \
    && /usr/local/bin/isolate --version

ENV PISTON_OUTPUT_MAX_SIZE=65536 \
    PISTON_MAX_CONCURRENT_JOBS=1 \
    PISTON_DISABLE_NETWORKING=true
ENV PISTON_COMPILE_TIMEOUT=10000 \
    PISTON_COMPILE_CPU_TIME=10000 \
    PISTON_COMPILE_MEMORY_LIMIT=536870912 \
    PISTON_RUN_TIMEOUT=3000 \
    PISTON_RUN_CPU_TIME=3000 \
    PISTON_RUN_MEMORY_LIMIT=134217728
EXPOSE 2000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD node -e "require('http').get('http://127.0.0.1:2000/api/v2/runtimes', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"
CMD ["/piston_api/src/docker-entrypoint.sh"]
