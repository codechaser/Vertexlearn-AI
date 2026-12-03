# Local isolated code runner

This development-only runner uses Piston for sandboxed execution and a small authenticated bridge for the existing Judge0-style API used by the backend. Learner code stays in the separate Piston service; it is never evaluated in the Express process.

Piston is used here because this PC's Docker Linux engine runs cgroup v2. The official Judge0 1.13.1 image has a reported WSL2/cgroup-v2 incompatibility. Piston's self-hosted setup documents cgroup v2 and runs submissions through Isolate. See the [Piston setup and security notes](https://github.com/engineer-man/piston#security) and the [Judge0 WSL2 issue](https://github.com/judge0/judge0/issues/603).

## Start and stop

From the repository root:

```powershell
.\local-runner\configure.ps1
docker compose -f local-runner/docker-compose.yml up -d --build
.\local-runner\install-runtimes.ps1
```

The Piston API and bridge are bound to `127.0.0.1` only. `configure.ps1` creates random bridge credentials in `local-runner/.env.runner` and points the root `.env` at the bridge without printing the secrets. The credentials file is ignored by Git. The runtime script installs Python, Node.js, GCC (C/C++), and Java into the persistent Docker volume `piston_packages`.

After starting, check `http://localhost:2359/health` and run a coding problem from `/practice`. The bridge applies the app's 3-second CPU, 5-second wall-time, and 128 MB execution limits. Piston has outbound network access disabled for submitted programs by default.

To stop the services while keeping installed runtimes:

```powershell
docker compose -f local-runner/docker-compose.yml down
```

Do not use `down -v` unless you intend to delete the local Piston runtime data.

This local setup is for development on this PC. Production still requires a separately provisioned, authenticated private HTTPS runner, as described in `docs/deployment.md`.
