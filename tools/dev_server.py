#!/usr/bin/env python3
"""Local-only dev server for Looking.

Serves the static app on 127.0.0.1 and exposes /__local_env_key strictly to
loopback requests by reading OPENROUTER_API_KEY from ~/code/.env or ~/.env.
The key is never written into project files or exposed over the network.
"""

import argparse
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_CANDIDATES = [
    Path.home() / 'code' / '.env',
    Path.home() / '.env',
]


def load_openrouter_key() -> str:
    env_val = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if env_val:
        return env_val
    for path in ENV_CANDIDATES:
        if not path.is_file():
            continue
        try:
            for raw in path.read_text(encoding='utf-8').splitlines():
                line = raw.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                k, v = line.split('=', 1)
                k = k.strip().removeprefix('export ').strip()
                v = v.strip().strip('"').strip("'")
                if 'OPENROUTER' in k.upper() and v:
                    return v
        except OSError:
            continue
    return ''


class LookingDevHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/__local_env_key':
            host = (self.headers.get('Host') or '').split(':')[0].lower()
            client_ip = self.client_address[0]
            if client_ip not in ('127.0.0.1', '::1') or host not in ('127.0.0.1', 'localhost'):
                self.send_error(403, 'Forbidden')
                return
            key = load_openrouter_key()
            payload = json.dumps({'key': key}).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()


def main():
    parser = argparse.ArgumentParser(description='Local dev server for Looking.')
    parser.add_argument('--port', type=int, default=8124)
    args = parser.parse_args()

    handler = partial(LookingDevHandler, directory=str(ROOT))
    server = ThreadingHTTPServer(('127.0.0.1', args.port), handler)
    has_key = bool(load_openrouter_key())
    print(f'Serving Looking at http://127.0.0.1:{args.port}/ (local OpenRouter key: {"loaded" if has_key else "not found"})')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
