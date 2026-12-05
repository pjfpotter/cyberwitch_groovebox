#!/usr/bin/env python3
"""Serve the groovebox at http://localhost:8000 with caching turned off,
so the browser always loads the latest files after a `git pull`."""
import http.server
import socketserver


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("", 8000), NoCache) as httpd:
    print("Cyberwitch Groovebox: open http://localhost:8000 in Chrome (Ctrl+C to stop)")
    httpd.serve_forever()
