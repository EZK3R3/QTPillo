"""`herramientas/claves.py`: generar fuera del repositorio, publicar la pública y registrar con la sesión del administrador."""

from __future__ import annotations

import json
from pathlib import Path

import httpx

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.herramientas import claves

CLAVE_ID = "55555555-5555-4555-8555-555555555555"


def test_generar_rechaza_rutas_dentro_del_repositorio(capsys) -> None:  # noqa: ANN001
    assert claves.main(["generar", "--salida", str(claves.RAIZ_REPO / "services/api/firma.pem")]) == 2
    assert "repositorio" in capsys.readouterr().err
    assert not (claves.RAIZ_REPO / "services/api/firma.pem").exists()


def test_generar_y_publica_nunca_imprimen_la_privada(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    salida = tmp_path / "claves" / "firma.pem"
    assert claves.main(["generar", "--salida", str(salida)]) == 0
    impreso = capsys.readouterr().out
    datos = json.loads(impreso)
    assert set(datos) == {"clave_publica", "huella"} and len(datos["huella"]) == 64
    pem = salida.read_bytes()
    assert b"PRIVATE KEY" in pem and "PRIVATE" not in impreso and datos["clave_publica"] not in pem.decode()
    assert claves.main(["publica", "--privada", str(salida)]) == 0
    assert json.loads(capsys.readouterr().out) == datos
    assert claves.main(["generar", "--salida", str(salida)]) == 2


def test_registrar_inicia_sesion_y_llama_rpc_sin_imprimir_secretos(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    salida = tmp_path / "firma.pem"
    claves.main(["generar", "--salida", str(salida)])
    publica = json.loads(capsys.readouterr().out)
    llamadas: list[httpx.Request] = []

    def manejar(peticion: httpx.Request) -> httpx.Response:
        llamadas.append(peticion)
        if peticion.url.path == "/auth/v1/token":
            assert peticion.url.params["grant_type"] == "password"
            assert peticion.headers["apikey"] == da.ANON_KEY
            assert da.cuerpo_json(peticion) == {"email": "admin@qtpillo.test", "password": "clave-secreta"}
            return da.respuesta_json(200, {"access_token": "token-admin", "token_type": "bearer"})
        assert peticion.url.path == "/rest/v1/rpc/registrar_clave_firma"
        assert peticion.headers["authorization"] == "Bearer token-admin"
        assert da.cuerpo_json(peticion) == {"p_nombre": "api-2026", "p_clave_publica": publica["clave_publica"], "p_reemplaza_id": str(d.CLAVE_FIRMA_ID)}
        return da.respuesta_json(200, CLAVE_ID)

    entorno = {"SUPABASE_URL": da.SUPABASE_URL, "SUPABASE_ANON_KEY": da.ANON_KEY, "QTPILLO_ADMIN_EMAIL": "admin@qtpillo.test", "QTPILLO_ADMIN_PASSWORD": "clave-secreta"}
    rc = claves.main(["registrar", "--privada", str(salida), "--nombre", "api-2026", "--reemplaza-id", str(d.CLAVE_FIRMA_ID)], entorno=entorno, transporte=httpx.MockTransport(manejar))
    salida_texto = capsys.readouterr().out
    assert rc == 0, salida_texto
    assert json.loads(salida_texto) == {"clave_firma_id": CLAVE_ID, "huella": publica["huella"], "nombre": "api-2026"}
    assert "clave-secreta" not in salida_texto and "token-admin" not in salida_texto
    assert [p.url.path for p in llamadas] == ["/auth/v1/token", "/rest/v1/rpc/registrar_clave_firma"]


def test_registrar_falla_sin_credenciales_o_con_proyecto_ajeno(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    salida = tmp_path / "firma.pem"
    claves.main(["generar", "--salida", str(salida)])
    capsys.readouterr()
    sin_red = httpx.MockTransport(lambda p: (_ for _ in ()).throw(AssertionError("no debe salir a la red")))
    entorno = {"SUPABASE_URL": da.SUPABASE_URL, "SUPABASE_ANON_KEY": da.ANON_KEY}
    assert claves.main(["registrar", "--privada", str(salida), "--nombre", "api"], entorno=entorno, transporte=sin_red) == 2
    entorno = {"SUPABASE_URL": "https://abcdefghijklmnopqrst.supabase.co", "SUPABASE_ANON_KEY": da.ANON_KEY, "QTPILLO_ADMIN_EMAIL": "a@b.c", "QTPILLO_ADMIN_PASSWORD": "x"}
    assert claves.main(["registrar", "--privada", str(salida), "--nombre", "api"], entorno=entorno, transporte=sin_red) == 2
    assert "x" * 5 not in capsys.readouterr().err


def test_registrar_traduce_el_rechazo_de_la_base(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    salida = tmp_path / "firma.pem"
    claves.main(["generar", "--salida", str(salida)])
    capsys.readouterr()

    def manejar(peticion: httpx.Request) -> httpx.Response:
        if peticion.url.path == "/auth/v1/token":
            return da.respuesta_json(200, {"access_token": "t"})
        return da.respuesta_json(403, {"code": "42501", "message": "registrar_clave_firma_no_autorizado: solo la administracion"})

    entorno = {"SUPABASE_URL": da.SUPABASE_URL, "SUPABASE_ANON_KEY": da.ANON_KEY, "QTPILLO_ADMIN_EMAIL": "a@b.c", "QTPILLO_ADMIN_PASSWORD": "x"}
    assert claves.main(["registrar", "--privada", str(salida), "--nombre", "api"], entorno=entorno, transporte=httpx.MockTransport(manejar)) == 2
    assert "registrar_clave_firma_no_autorizado" in capsys.readouterr().err
