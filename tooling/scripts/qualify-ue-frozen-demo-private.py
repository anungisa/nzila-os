#!/usr/bin/env python3
"""Run with python3 -I -S: admit the original environment before starting its Node runtime."""
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import signal
import subprocess
import sys
import time

interrupted = False


def interrupt(_number, _frame):
    global interrupted
    interrupted = True


def admit_environment(node, policy, encoded):
    """Bounded validator process; original environment bytes never become bootstrap environment or arguments."""
    broker = """try {
const env=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
require(process.argv[1]).requirePrivateQualificationEnvironment(env);
process.stdout.write('UE_FROZEN_DEMO_ENVIRONMENT_APPROVED\\n');
} catch {process.stderr.write('UE_FROZEN_DEMO_ENVIRONMENT_REFUSED\\n');process.exitCode=1}
"""
    process = subprocess.Popen([node, "--input-type=commonjs", "-e", broker, str(policy)],
                               env={}, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    streams = [process.stdin, process.stdout, process.stderr]
    output = {"stdout": bytearray(), "stderr": bytearray()}
    deadline, written = time.monotonic() + 15, 0
    try:
        with selectors.DefaultSelector() as selector:
            for stream in streams:
                os.set_blocking(stream.fileno(), False)
            selector.register(process.stdin, selectors.EVENT_WRITE, "stdin")
            selector.register(process.stdout, selectors.EVENT_READ, "stdout")
            selector.register(process.stderr, selectors.EVENT_READ, "stderr")
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if interrupted or remaining <= 0:
                    raise TimeoutError()
                for key, _ in selector.select(min(0.1, remaining)):
                    if key.data == "stdin":
                        written += os.write(key.fd, encoded[written:written + 65536])
                        if written == len(encoded):
                            selector.unregister(key.fileobj)
                            key.fileobj.close()
                    else:
                        chunk = os.read(key.fd, 1025)
                        if not chunk:
                            selector.unregister(key.fileobj)
                            key.fileobj.close()
                        else:
                            output[key.data].extend(chunk)
                            if len(output[key.data]) > 1024:
                                raise ValueError()
        status = process.wait(timeout=max(0.001, deadline - time.monotonic()))
        if (status != 0 or output["stdout"] != b"UE_FROZEN_DEMO_ENVIRONMENT_APPROVED\n"
                or output["stderr"] != b""):
            raise ValueError()
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=2)
        for stream in streams:
            stream.close()


def main():
    if not sys.flags.isolated or not sys.flags.no_site:
        raise ValueError()
    signal.signal(signal.SIGINT, interrupt)
    signal.signal(signal.SIGTERM, interrupt)
    arguments = sys.argv[1:]
    if (len(arguments) != 2 or arguments[0] not in ("--list", "--run-owned")
            or re.fullmatch(r"Demo-(?:0[2-9]|10)", arguments[1]) is None):
        raise ValueError()
    directory = Path(__file__).resolve().parent
    node = shutil.which("node")
    if node is None:
        raise ValueError()
    node = str(Path(node).resolve(strict=True))
    original = dict(os.environ)
    encoded = json.dumps(original, ensure_ascii=True).encode("ascii")
    if len(encoded) > 512 * 1024:
        raise ValueError()
    # Reuse the single existing policy before original Node hooks can run.
    admit_environment(node, directory / "lib/ue-private-qualification-environment.cjs", encoded)
    if interrupted:
        raise InterruptedError()
    os.umask(0o077)
    os.execve(node, [node, "--require", str(directory / "lib/ue-private-qualification-preload.cjs"),
                    str(directory / "qualify-ue-frozen-demo-private.mjs"), *arguments], original)


if __name__ == "__main__":
    try:
        main()
    except BaseException:
        sys.stderr.write("UE_FROZEN_DEMO_PRIVATE_RECIPE_REFUSED_OR_FAILED\n")
        sys.exit(1)
