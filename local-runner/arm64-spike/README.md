# Native ARM64 Piston spike

This isolated experiment builds Piston and Isolate from pinned upstream commits and runs them only on a native ARM64 Linux host. It does not change the existing `local-runner` Compose file, production backend, Render settings, Oracle resources, or image registry.

## Reference and runtime versions

The technical reference is [Matsadura/CodeLoop's Piston Dockerfile](https://github.com/Matsadura/CodeLoop/blob/master/piston/Dockerfile), plus its README and deployment notes. That Dockerfile pins Piston commit `de2b365ac759670a3a0d13ea208a0869a92c7e64`, Isolate commit `af6db68042c3aa0ded80787fbb78bc0846ea2114`, and compiles Python 3.12.0. Its image registers Python only. Its ARM64 comment is not accepted as validation by itself.

This spike keeps those Piston and Isolate pins, builds Python 3.12.0 from source, and downloads Node.js 24.24.0's official Linux ARM64 archive after checking its pinned SHA-256. Node 24 is the maintained LTS line; Node 20 reached end of life in March 2026. It builds GCC 10.2.0 from source for C/C++. Java uses Debian Bookworm's native ARM64 OpenJDK 17 LTS package because the upstream Piston Java 15.0.2 package script downloads only an x86-64 archive; the actual OpenJDK patch version is detected at image build and registered in Piston metadata. Runtime package registration follows Piston's `pkg-info.json`, `.env`, and `.ppman-installed` format and preserves the bridge's JavaScript/Python/C++/Java language names.

The current local `local-runner/docker-compose.yml` uses the official Piston image digest `sha256:2f66b7456189c4d713aa986d98eccd0b6ee16d26c7ec5f21b30e942756fd127a`; it does not pin a Piston source commit, so an exact source-commit comparison cannot be inferred from that Compose file. Its observed Isolate build commit is `af6db68042c3aa0ded80787fbb78bc0846ea2114`, matching this reference pin. The current image is AMD64-only, which is the compatibility blocker this native build is meant to test.

The Python source archive is SHA-256 checked before compiling. The Node ARM64 archive is SHA-256 checked against the pinned official Node release hash. The Piston and Isolate source checkouts are verified against their requested immutable commit IDs. GCC 10.2.0 is fetched from the GNU release archive; this prototype does not yet verify that archive with a GNU signing key.

## Build and run requirements

- Native Linux ARM64 (`aarch64`) with Docker Engine and Compose plugin.
- cgroup v2, privileged Docker containers, and enough memory for a source build. GCC 10.2.0 is compiled natively and makes this the longest build stage.
- No QEMU or other emulation is used. The Dockerfile fails unless the build stages are ARM64.
- The Piston service uses 2 CPU cores, 3 GiB RAM, one execution slot, a 64 KiB output cap, disabled job networking, 10 s compile time/CPU with a 512 MiB compile limit, and 3 s run time/CPU with a 128 MiB run limit. The bridge is capped at 0.5 CPU and 256 MiB. These are container totals; execution concurrency is one, so those limits are not multiplied per student.
- Host ports 2000 and 2359 bind only to `127.0.0.1`. Piston port 2000 is never published publicly.

Run from the repository root on a suitable native ARM64 Linux host:

```bash
export ARM64_ENV_FILE="$(mktemp)"
chmod 600 "$ARM64_ENV_FILE"
printf 'BRIDGE_AUTH_USER=%s\nBRIDGE_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" > "$ARM64_ENV_FILE"
docker compose --env-file "$ARM64_ENV_FILE" -f local-runner/arm64-spike/compose.yaml build --pull
docker compose --env-file "$ARM64_ENV_FILE" -f local-runner/arm64-spike/compose.yaml up -d
node local-runner/arm64-spike/scripts/validate.mjs
docker compose --env-file "$ARM64_ENV_FILE" -f local-runner/arm64-spike/compose.yaml down --volumes --remove-orphans
rm -f "$ARM64_ENV_FILE"
```

Do not enable shell tracing (`set -x`) while handling the temporary credentials. This temporary bridge file is used only for the isolated test; the script reads it without printing its values.

## GitHub Actions

`.github/workflows/arm64-piston-validation.yml` uses GitHub's standard `ubuntu-24.04-arm` hosted runner. It checks `uname -m`, Docker's architecture, image architecture, and the compiled Isolate ELF architecture, then builds/starts the privileged Piston container and runs four language API tests, sandbox checks, and authenticated/unauthorized bridge tests. It is build-and-test only: it does not publish an image or deploy anything. Per-run bridge credentials are generated in the ephemeral runner's temporary directory and removed during cleanup.

The workflow contains both `workflow_dispatch` and a push trigger limited to `arm64-piston-validation`. GitHub exposes manual dispatch only when the workflow file exists on the repository's default branch; this spike deliberately does not modify `main`. The branch-only push trigger runs the native validation without requiring a main-branch change. After a future review and merge, the default-branch workflow also becomes manually dispatchable.

## Validation scope and limits

The validation script posts real requests to Piston's HTTP API for Python (Judge0 71 at the bridge), JavaScript (63), C++ (54), and Java (62). It checks compilation/run results, output, stderr, non-root execution, CPU and wall limits, memory limit enforcement, networking isolation, filesystem isolation, and the output cap. It then exercises authenticated bridge POST/GET and confirms unauthenticated POST returns 401. All host port mappings are loopback-only.

An ARM64 CI pass is evidence for this exact build and these tests only. It does not prove Oracle VM compatibility, production hardening, unattended availability, or safe public exposure of a privileged code runner. Do not create an Oracle VM or connect this image to production until the run is reviewed and deployment controls are separately designed.
