"""Endpoint GET /api/v1/logos/{domain} (ADR-0128) con buscador y caché en memoria.

Revisa el contrato con la pantalla: 200 con la imagen, su tipo real y los
encabezados de caché y ``nosniff``; 404 uniforme (``logo_not_found``) si el
dominio no es válido o no hay logo; y que lo abre un usuario normal con su
sesión, pero nadie sin ella.
"""

from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.v1.logos import get_source_logo
from app.application.use_cases.source_logo import GetSourceLogo
from app.core.config import Settings
from app.domain.credentials import hash_password, new_totp_secret, totp_code, totp_counter
from app.domain.source_logos import ICO_TYPE, PNG_TYPE, SourceLogo
from app.main import create_app
from tests.unit.application.test_source_logo import FakeCache, FakeFetcher
from tests.unit.fake_access import PEPPER, FakeBox, access_world

LOGOS = "/api/v1/logos"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
PASSWORD = "Contraseña-segura-2026"


@pytest.fixture
def fetcher() -> FakeFetcher:
    return FakeFetcher(SourceLogo(PNG, PNG_TYPE))


@pytest.fixture
def client(fetcher: FakeFetcher) -> Iterator[TestClient]:
    app: FastAPI = create_app()
    use_case = GetSourceLogo(fetcher, FakeCache())
    app.dependency_overrides[get_source_logo] = lambda: use_case
    # Sin `with`: no corre el lifespan, así que no se conecta a Redis ni a la base.
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_devuelve_la_imagen_con_su_tipo_y_encabezados(
    client: TestClient, fetcher: FakeFetcher
) -> None:
    response = client.get(f"{LOGOS}/www.Milenio.com")

    assert response.status_code == 200
    assert response.content == PNG
    assert response.headers["content-type"] == PNG_TYPE
    assert response.headers["cache-control"] == "private, max-age=604800"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert fetcher.calls == ["milenio.com"]


def test_ico_sale_como_x_icon(client: TestClient, fetcher: FakeFetcher) -> None:
    ico = b"\x00\x00\x01\x00" + b"\x00" * 20
    fetcher.result = SourceLogo(ico, ICO_TYPE)

    response = client.get(f"{LOGOS}/eluniversal.com.mx")

    assert response.headers["content-type"] == ICO_TYPE
    assert response.content == ico


def test_sin_logo_responde_404_uniforme(client: TestClient, fetcher: FakeFetcher) -> None:
    fetcher.result = None

    response = client.get(f"{LOGOS}/medio-sin-icono.mx")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "logo_not_found"
    assert response.json()["error"]["details"] == {"domain": "medio-sin-icono.mx"}
    assert response.headers["cache-control"] == "private, max-age=86400"
    assert response.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize(
    "domain", ["localhost", "127.0.0.1", "milenio.com:8080", "intranet.local", "a" * 300 + ".com"]
)
def test_dominio_invalido_responde_404_sin_buscar(
    client: TestClient, fetcher: FakeFetcher, domain: str
) -> None:
    response = client.get(f"{LOGOS}/{domain}")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "logo_not_found"
    assert fetcher.calls == []


def test_aparece_en_la_documentacion(client: TestClient) -> None:
    paths = client.get("/api/v1/openapi.json").json()["paths"]

    assert "/api/v1/logos/{domain}" in paths
    assert "image/png" in paths["/api/v1/logos/{domain}"]["get"]["responses"]["200"]["content"]


# --- Con el candado puesto (AUTH_MODE=keys) ------------------------------------------


def test_pide_sesion_pero_basta_un_usuario_normal(fetcher: FakeFetcher) -> None:
    world = access_world()
    app = create_app(Settings(auth_mode="keys", auth_key_pepper=PEPPER.decode()))
    app.state.authenticator = world.auth
    app.state.password_login = world.login
    app.state.source_logo = GetSourceLogo(fetcher, FakeCache())
    client = TestClient(app)

    assert client.get(f"{LOGOS}/milenio.com").status_code == 401

    ana = world.store.add_user("ana")
    secret = new_totp_secret()
    creds = world.store.creds[ana]
    creds.password_hash = hash_password(PASSWORD)
    creds.must_change = False
    creds.totp_secret = FakeBox().seal(secret)
    step = client.post("/api/v1/auth/login", json={"username": "ana", "password": PASSWORD})
    code = totp_code(secret, totp_counter(world.clock()))
    entered = client.post(
        "/api/v1/auth/login/code", json={"ticket": step.json()["ticket"], "code": code}
    )
    assert entered.status_code == 200, entered.text

    response = client.get(f"{LOGOS}/milenio.com")

    assert response.status_code == 200
    assert response.content == PNG
    # El candado no pisa la caché propia del logo con su «no-store».
    assert response.headers["cache-control"] == "private, max-age=604800"
