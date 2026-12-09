#!/usr/bin/env bash
set -euo pipefail

python_version="$1"
node_version="$2"
gcc_version="$3"
java_home="$4"
platform='docker-debian'

write_env() {
  local package_dir="$1"
  env -i bash -c 'cd "$1" && source ./environment && env' _ "$package_dir" \
    | grep -v -E '^(PWD|OLDPWD|_|SHLVL)=' > "$package_dir/.env"
  printf '%s\n' "$(date +%s)" > "$package_dir/.ppman-installed"
}

register() {
  local dir="$1"
  local info="$2"
  printf '%s\n' "$info" > "$dir/pkg-info.json"
  chmod +x "$dir/run" 2>/dev/null || true
  chmod +x "$dir/compile" 2>/dev/null || true
  write_env "$dir"
}

python_dir="/piston/packages/python/${python_version}"
node_dir="/piston/packages/node/${node_version}"
gcc_dir="/piston/packages/gcc/${gcc_version}"
java_version="$("${java_home}/bin/java" -version 2>&1 | grep -Eo '17\.[0-9]+\.[0-9]+' | tail -n 1)"
[[ "$java_version" =~ ^17\.[0-9]+\.[0-9]+$ ]] || { echo 'Could not determine an OpenJDK 17 semver version' >&2; exit 1; }
java_dir="/piston/packages/java/${java_version}"

for dir in "$python_dir" "$node_dir" "$gcc_dir"; do test -d "$dir"; done
test -x "$python_dir/bin/python3.12"
test -x "$node_dir/bin/node"
test -x "$gcc_dir/bin/g++"

mkdir -p "$java_dir"
cp -a "${java_home}/." "$java_dir/"
cp /tmp/arm64-packages/python/run /tmp/arm64-packages/python/environment "$python_dir/"
cp /tmp/arm64-packages/node/run /tmp/arm64-packages/node/environment "$node_dir/"
cp /tmp/arm64-packages/gcc/compile /tmp/arm64-packages/gcc/run /tmp/arm64-packages/gcc/environment "$gcc_dir/"
cp /tmp/arm64-packages/java/compile /tmp/arm64-packages/java/run /tmp/arm64-packages/java/environment "$java_dir/"

register "$python_dir" "{\"language\":\"python\",\"version\":\"${python_version}\",\"build_platform\":\"${platform}\",\"aliases\":[\"py\",\"py3\",\"python3\",\"python3.12\"]}"
register "$node_dir" "{\"language\":\"node\",\"version\":\"${node_version}\",\"build_platform\":\"${platform}\",\"provides\":[{\"language\":\"javascript\",\"aliases\":[\"node-javascript\",\"node-js\",\"javascript\",\"js\"]}]}"
register "$gcc_dir" "{\"language\":\"gcc\",\"version\":\"${gcc_version}\",\"build_platform\":\"${platform}\",\"provides\":[{\"language\":\"c\",\"aliases\":[\"gcc\"]},{\"language\":\"c++\",\"aliases\":[\"cpp\",\"g++\"]}]}"
register "$java_dir" "{\"language\":\"java\",\"version\":\"${java_version}\",\"build_platform\":\"${platform}\",\"aliases\":[]}"

"$python_dir/bin/python3.12" -c 'import sys; assert sys.version_info[:3] == (3,12,0)'
"$node_dir/bin/node" -p 'process.version' | grep -Fx "v${node_version}"
"$gcc_dir/bin/g++" --version | grep -F "${gcc_version}"
"$java_dir/bin/java" -version 2>&1 | grep -E '^openjdk version "17\.'
