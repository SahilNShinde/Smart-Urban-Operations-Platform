"""HTTP and WebSocket access boundary for the authenticated operations gateway."""
import os
from hmac import compare_digest
from ipaddress import ip_address

from starlette.datastructures import Headers
from starlette.responses import JSONResponse

from app.config import get_settings


class OperationsAccess:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in {"http", "websocket"}:
            return await self.app(scope, receive, send)
        settings = get_settings()
        headers = Headers(scope=scope)
        origin = headers.get("origin")
        method = scope.get("method", "GET")
        path = scope["path"]
        if origin and origin not in settings.CORS_ORIGINS:
            status = 403
        elif settings.PRODUCTION:
            token = headers.get("x-operations-gateway", "").encode()
            role = headers.get("x-operations-role", "")
            if not compare_digest(token, settings.GATEWAY_SECRET.encode()) or role not in {"viewer", "operator", "admin"}:
                status = 401
            elif method not in {"GET", "HEAD", "OPTIONS"} and origin not in settings.CORS_ORIGINS:
                status = 403
            elif path.endswith("/simulate-tick"):
                status = 403
            elif method == "POST" and path in {"/api/hospitals", "/api/hospitals/register", "/api/reservations/release-expired"} and role != "admin":
                status = 403
            elif method not in {"GET", "HEAD", "OPTIONS"} and role == "viewer" and path not in {"/api/hospitals/rank", "/api/ambulance/recommend-hospital"}:
                status = 403
            else:
                status = 0
        else:
            peer = (scope.get("client") or ("",))[0]
            try:
                address = ip_address(peer)
                local = address.is_loopback or (os.getenv("LOCAL_DOCKER_LOOPBACK") == "1" and address.is_private)
            except ValueError:
                local = peer == "testclient"
            host = headers.get("host", "").split(":")[0]
            trusted_host = host in {"localhost", "127.0.0.1", "testserver"} or headers.get("host", "").split("]")[0] == "[::1"
            status = 0 if local and trusted_host else 403
        if status:
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 1008})
            return await JSONResponse({"detail": "Access denied."}, status_code=status)(scope, receive, send)
        async def secured_send(message):
            if message["type"] == "http.response.start":
                message.setdefault("headers", []).extend([(b"cache-control", b"no-store"), (b"x-content-type-options", b"nosniff")])
            await send(message)
        await self.app(scope, receive, secured_send)

