"""CLI: códigos de salida, guardas y ausencia de red cuando faltan filtros."""

from __future__ import annotations

import httpx
import pytest
from dobles_simulador import ConexionFalsa

from qtpillo_simulador.cli import main

ENTORNO = {
    "SUPABASE_URL": "https://tbfavkyhghnxzjtbtedt.supabase.co",
    "SUPABASE_ANON_KEY": "anon",
    "QTPILLO_SIMULADOR_DB_URL": "postgresql://qtpillo_simulador:secreto@127.0.0.1:5432/postgres",
    "QTPILLO_ADMIN_EMAIL": "admin@example.test",
    "QTPILLO_ADMIN_PASSWORD": "secreto-admin",
}


def _cliente_que_no_debe_llamarse() -> httpx.Client:
    def manejador(request: httpx.Request) -> httpx.Response:
        raise AssertionError(f"no debía tocarse la red: {request.method} {request.url.path}")

    return httpx.Client(transport=httpx.MockTransport(manejador))


def test_reservar_sin_filtros_codigo_2_sin_red():
    errores: list[str] = []
    codigo = main(["reservar"], ENTORNO, cliente_http=_cliente_que_no_debe_llamarse(), error=errores.append)
    assert codigo == 2
    assert any("--analisis-id" in e and "--autor-id" in e for e in errores)
    assert not any("secreto" in e for e in errores)


def test_reservar_sin_credenciales_admin_codigo_2():
    errores: list[str] = []
    entorno = {k: v for k, v in ENTORNO.items() if k != "QTPILLO_ADMIN_PASSWORD"}
    codigo = main(["reservar", "--autor-id", "30000000-0000-4000-8000-000000000001"], entorno,
                  cliente_http=_cliente_que_no_debe_llamarse(), error=errores.append)
    assert codigo == 2
    assert any("QTPILLO_ADMIN_PASSWORD" in e for e in errores)


def test_guarda_de_host_supabase_codigo_2():
    errores: list[str] = []
    codigo = main(["reservar", "--autor-id", "30000000-0000-4000-8000-000000000001"],
                  {**ENTORNO, "SUPABASE_URL": "https://ajeno.supabase.co"},
                  cliente_http=_cliente_que_no_debe_llamarse(), error=errores.append)
    assert codigo == 2
    assert any("fuera de la guarda" in e for e in errores)


def test_corridas_con_current_user_distinto_codigo_2():
    errores: list[str] = []
    conexiones: list[ConexionFalsa] = []

    def fabrica(_url: str) -> ConexionFalsa:
        conexion = ConexionFalsa(usuario="qtpillo_worker")
        conexiones.append(conexion)
        return conexion

    from qtpillo_simulador.base import conectar

    codigo = main(["corridas"], ENTORNO, conectar_base=lambda config: conectar(config, fabrica=fabrica),
                  error=errores.append)
    assert codigo == 2
    assert any("qtpillo_simulador" in e for e in errores)
    assert conexiones and conexiones[0].cerrada
    assert not any("tomar_analisis" in s["sql"] for s in conexiones[0].sentencias)


def test_corridas_guarda_de_host_base_codigo_2():
    errores: list[str] = []
    codigo = main(["corridas"], {**ENTORNO, "QTPILLO_SIMULADOR_DB_URL": "postgresql://qtpillo_simulador:x@db.ajeno.supabase.co/postgres"},
                  conectar_base=lambda config: (_ for _ in ()).throw(AssertionError("no debía conectarse")),
                  error=errores.append)
    assert codigo == 2
    assert any("fuera de la guarda" in e for e in errores)
    assert not any("qtpillo_simulador:x" in e for e in errores), "la URL con credencial no se ecoa"


def test_corridas_derivadas_sin_service_role_codigo_2():
    errores: list[str] = []
    codigo = main(["corridas", "--derivadas"], ENTORNO, conectar_base=lambda config: ConexionFalsa(),
                  error=errores.append)
    assert codigo == 2
    assert any("SUPABASE_SERVICE_ROLE_KEY" in e for e in errores)


def test_help_y_version_salen_con_0(capsys):
    assert main(["--help"], ENTORNO) == 0
    assert main(["--version"], ENTORNO) == 0
    assert main(["corridas", "--help"], ENTORNO) == 0


def test_evaluacion_generar_sin_perfil_ni_corridas_legibles_codigo_1():
    errores: list[str] = []
    salidas: list[str] = []
    codigo = main(["evaluacion", "generar", "--fecha", "2026-09-15T14:00:00Z", "--semilla", "3"], ENTORNO,
                  conectar_base=lambda config: ConexionFalsa(), salida=salidas.append, error=errores.append)
    assert codigo == 1
    assert any("--perfil-ejecucion-id" in e for e in errores)
    assert salidas == []


@pytest.mark.parametrize("argv", [["reservar", "--analisis-id", "no-es-uuid"], ["corridas", "--max-corridas", "0"],
                                  ["corridas", "--escenario", "aprobar"]])
def test_argumentos_invalidos_codigo_2(argv, capsys):
    assert main(argv, ENTORNO) == 2
