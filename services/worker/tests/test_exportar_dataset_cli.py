"""CLI ``python -m qtpillo_worker.exportar_dataset_cli`` (RD-08): apagada por defecto, guardas sin red, corrida
completa contra el doble de R2 con firma verificada, ``--dry-run``, ``--comprobar``, códigos 0/1/2 y salida sin
secretos."""
from __future__ import annotations

import io
import json
import subprocess
import sys
from datetime import UTC, datetime

import pytest

from qtpillo_worker import exportar_dataset_cli as cli
from qtpillo_worker.exportacion_entrenamiento import ErrorConfiguracionExportacion, seudonimo, validar_sal
from entrenamiento_dobles import (
    EVIDENCIA_A1,
    PLACA,
    REPORTE_A,
    REPORTE_B,
    SAL,
    RepositorioFalso,
    StorageFalso,
    fila_completo,
    fila_reducido,
    jpeg,
    VALIDADORES,
)
from r2_falso import BUCKET, CUENTA, ID_CLAVE, ServidorR2Falso
from r2_falso import SECRETO

CLAVE_SERVICIO = "clave-de-servicio-que-no-debe-salir"
CONTRASENA_DB = "contrasena-db-que-no-debe-salir"
AHORA = datetime(2026, 10, 2, 7, 0, 0, tzinfo=UTC)


def _entorno(**extra: str) -> dict[str, str]:
    base = {
        "QTPILLO_EXPORTACION_HABILITADA": "1",
        "CLOUDFLARE_ACCOUNT_ID": CUENTA,
        "R2_BUCKET": BUCKET,
        "R2_ACCESS_KEY_ID": ID_CLAVE,
        "R2_SECRET_ACCESS_KEY": SECRETO,
        "QTPILLO_DATASET_SAL": SAL,
        "QTPILLO_DATABASE_URL": f"postgresql://qtpillo_worker:{CONTRASENA_DB}@db.example.com:5432/postgres",
        "SUPABASE_URL": "https://abc.supabase.co",
        "SUPABASE_SERVICE_ROLE_KEY": CLAVE_SERVICIO,
    }
    base.update(extra)
    return {clave: valor for clave, valor in base.items() if valor is not None}


class _Ejecucion:
    def __init__(self, pendientes=(), retiros=(), servidor: ServidorR2Falso | None = None) -> None:
        self.repositorio = RepositorioFalso(pendientes=list(pendientes), retiros=list(retiros))
        self.storage = StorageFalso(contenidos={EVIDENCIA_A1: jpeg("foto")}, repositorio=self.repositorio)
        self.servidor = servidor or ServidorR2Falso()
        self.construidos: list[str] = []

    def __call__(self, argv: list[str], entorno: dict[str, str], **opciones) -> tuple[int, str, str]:
        salida, errores = io.StringIO(), io.StringIO()

        def repositorio(database_url: str):
            assert CONTRASENA_DB in database_url
            self.construidos.append("repositorio")
            return self.repositorio

        def storage(url: str, clave: str):
            assert clave == CLAVE_SERVICIO
            self.construidos.append("storage")
            return self.storage

        opciones.setdefault("validadores", VALIDADORES)
        codigo = cli.main(argv, entorno, salida, errores, transporte_r2=self.servidor.transporte(),
                          construir_repositorio=repositorio, construir_storage=storage,
                          reloj=lambda: AHORA, dormir=lambda _s: None, **opciones)
        return codigo, salida.getvalue(), errores.getvalue()


def _sin_secretos(*textos: str) -> None:
    for texto in textos:
        for secreto in (SECRETO, ID_CLAVE, SAL, CLAVE_SERVICIO, CONTRASENA_DB):
            assert secreto not in texto


@pytest.mark.parametrize("bandera", [None, "0", "no", ""])
def test_apagada_por_defecto_sale_cero_sin_base_ni_red(bandera):
    ejecucion = _Ejecucion([fila_reducido()])
    codigo, salida, errores = ejecucion([], _entorno(QTPILLO_EXPORTACION_HABILITADA=bandera))
    assert codigo == 0 and json.loads(salida) == {"estado": "desactivada"}
    assert ejecucion.construidos == [] and ejecucion.servidor.llamadas == [] and ejecucion.repositorio.llamadas == []
    _sin_secretos(salida, errores)


def test_bandera_invalida_es_error_de_configuracion():
    codigo, _, errores = _Ejecucion()([], _entorno(QTPILLO_EXPORTACION_HABILITADA="talvez"))
    assert codigo == 2 and "QTPILLO_EXPORTACION_HABILITADA" in errores


def test_encendida_sin_variables_nombra_lo_que_falta_sin_valores():
    ejecucion = _Ejecucion()
    codigo, _, errores = ejecucion([], _entorno(R2_SECRET_ACCESS_KEY=None, QTPILLO_DATASET_SAL=None))
    assert codigo == 2 and "R2_SECRET_ACCESS_KEY" in errores and "QTPILLO_DATASET_SAL" in errores
    assert ejecucion.construidos == [] and ejecucion.servidor.llamadas == []
    _sin_secretos(errores)


@pytest.mark.parametrize("extra, argv", [
    ({"QTPILLO_DATASET_SAL": "corta"}, []),
    ({"CLOUDFLARE_ACCOUNT_ID": "no-es-una-cuenta"}, []),
    ({"R2_BUCKET": "Bucket_Invalido"}, []),
    ({"QTPILLO_EXPORTACION_LIMITE": "0"}, []),
    ({}, ["--limite", "9999"]),
    ({}, ["--opcion-desconocida"]),
    ({}, ["--comprobar", "--dry-run"]),
])
def test_guardas_de_configuracion_y_uso_salen_dos_sin_red(extra, argv):
    ejecucion = _Ejecucion([fila_reducido()])
    codigo, salida, errores = ejecucion(argv, _entorno(**extra))
    assert codigo == 2 and ejecucion.servidor.llamadas == [] and ejecucion.repositorio.llamadas == []
    _sin_secretos(salida, errores)


def test_contrato_no_publicado_detiene_antes_de_la_red(monkeypatch):
    def sin_contrato():
        raise ErrorConfiguracionExportacion("contrato_no_publicado: caso_entrenamiento.v1")

    monkeypatch.setattr(cli, "validadores_por_defecto", sin_contrato)
    ejecucion = _Ejecucion([fila_reducido()])
    codigo, _, errores = ejecucion([], _entorno(), validadores=None)
    assert codigo == 2 and "contrato_no_publicado" in errores and ejecucion.servidor.llamadas == []


def test_corrida_completa_contra_r2_con_firma_verificada():
    ejecucion = _Ejecucion([fila_completo(), fila_reducido()])
    codigo, salida, errores = ejecucion([], _entorno())
    assert codigo == 0, errores
    resumen = json.loads(salida)
    assert resumen["estado"] == "completada" and resumen["casos_subidos"] == 2 and resumen["fotos_subidas"] == 1
    servidor = ejecucion.servidor
    sal = validar_sal(SAL)
    assert servidor.claves("casos/") == sorted(f"casos/v1/{seudonimo(sal, r)}.json" for r in (REPORTE_A, REPORTE_B))
    assert servidor.claves("fotos/") == [f"fotos/v1/{seudonimo(sal, REPORTE_A)}/1.jpg"]
    assert servidor.claves("manifiestos/") == [resumen["manifiesto"]]
    assert servidor.claves("control/") == ["control/v1/sal.json"]
    assert servidor.objetos[servidor.claves("fotos/")[0]].tipo == "image/jpeg"
    assert ejecucion.repositorio.cierres[0][0] == "completada"
    _sin_secretos(salida, errores)
    for prohibido in (REPORTE_A, REPORTE_B, seudonimo(sal, REPORTE_A), PLACA):
        assert prohibido not in salida + errores


def test_segunda_corrida_no_reescribe_casos_ni_fotos():
    ejecucion = _Ejecucion([fila_completo(), fila_reducido()])
    assert ejecucion([], _entorno())[0] == 0
    escrituras = [c for m, c in ejecucion.servidor.llamadas if m == "PUT"]
    codigo, salida, _ = ejecucion([], _entorno())
    assert codigo == 0 and json.loads(salida)["casos_sin_cambios"] == 2
    nuevas = [c for m, c in ejecucion.servidor.llamadas if m == "PUT"][len(escrituras):]
    assert len(nuevas) == 1 and nuevas[0].startswith("manifiestos/")


def test_dry_run_no_llama_a_r2_ni_a_storage():
    ejecucion = _Ejecucion([fila_completo(), fila_reducido()], [{"reporte_id": REPORTE_A, "tipo": "total"}])
    codigo, salida, errores = ejecucion(["--dry-run", "--limite", "10"], _entorno())
    assert codigo == 0, errores
    resumen = json.loads(salida)
    assert resumen["estado"] == "dry-run" and resumen["casos_pendientes"] == 2 and resumen["retiros_total"] == 1
    assert ejecucion.servidor.llamadas == [] and "storage" not in ejecucion.construidos
    assert ejecucion.repositorio.llamadas == ["retiros", "pendientes"]


def test_solo_retiros():
    ejecucion = _Ejecucion([fila_reducido()], [{"reporte_id": REPORTE_A, "tipo": "total"}])
    codigo, salida, _ = ejecucion(["--solo-retiros"], _entorno())
    assert codigo == 0 and json.loads(salida)["retiros_total"] == 1
    assert "pendientes" not in ejecucion.repositorio.llamadas


def test_r2_caido_sale_uno_sin_secretos():
    servidor = ServidorR2Falso(fallos=[503, 503, 503, 503])
    ejecucion = _Ejecucion([fila_reducido()], servidor=servidor)
    codigo, salida, errores = ejecucion([], _entorno())
    assert codigo == 1 and "503" in errores
    assert ejecucion.repositorio.llamadas == []  # la sal se comprueba antes de la base
    _sin_secretos(salida, errores)


def test_fallo_a_mitad_de_la_corrida_sale_uno_y_cierra_fallida():
    servidor = ServidorR2Falso()
    ejecucion = _Ejecucion([fila_reducido()], servidor=servidor)
    servidor.fallos = [None, None, 500, 500, 500, 500]  # GET y PUT de la sal; después el HEAD del caso
    codigo, salida, errores = ejecucion([], _entorno())
    assert codigo == 1 and json.loads(salida) == {"estado": "fallida", "codigo": "fallo_remoto"}
    assert ejecucion.repositorio.cierres and ejecucion.repositorio.cierres[0][0] == "fallida"
    _sin_secretos(salida, errores)


def test_casos_invalidos_salen_uno():
    ejecucion = _Ejecucion([{"reporte_id": REPORTE_A, "nivel": "otro", "materia": {}}, fila_reducido()])
    codigo, salida, errores = ejecucion([], _entorno())
    assert codigo == 1 and json.loads(salida)["casos_con_error"] == 1 and "fila_invalida" in errores


def test_comprobar_funciona_sin_la_bandera_y_no_deja_objetos():
    ejecucion = _Ejecucion()
    codigo, salida, errores = ejecucion(["--comprobar"], _entorno(QTPILLO_EXPORTACION_HABILITADA=None,
                                                                   QTPILLO_DATABASE_URL=None))
    assert codigo == 0, errores
    resultado = json.loads(salida)
    assert resultado["comprobacion"] == "ok" and resultado["exportacion"] == "desactivada"
    assert resultado["sal"] == "sin_registro" and resultado["bucket"] == BUCKET
    assert ejecucion.servidor.claves() == [] and ejecucion.construidos == []
    assert {c.split("/", 1)[0] for _, c in ejecucion.servidor.llamadas} <= {"comprobaciones", "control"}
    _sin_secretos(salida, errores)


def test_comprobar_informa_el_estado_de_la_configuracion():
    ejecucion = _Ejecucion()
    codigo, salida, _ = ejecucion(["--comprobar"], _entorno(QTPILLO_DATASET_SAL="corta", SUPABASE_URL=None))
    resultado = json.loads(salida)
    assert codigo == 0 and resultado["sal"] == "invalida"
    assert resultado["exportacion"] == "incompleta: faltan SUPABASE_URL"


def test_comprobar_sin_credenciales_de_r2_sale_dos_y_con_403_sale_uno():
    codigo, _, errores = _Ejecucion()(["--comprobar"], _entorno(R2_ACCESS_KEY_ID=None))
    assert codigo == 2 and "R2_ACCESS_KEY_ID" in errores
    codigo, salida, errores = _Ejecucion(servidor=ServidorR2Falso(fallos=[403]))(["--comprobar"], _entorno())
    assert codigo == 1 and "403" in errores
    _sin_secretos(salida, errores)


def test_registros_de_httpx_no_muestran_las_claves_de_los_objetos():
    import logging

    cli._configurar_registros()
    assert logging.getLogger("httpx").getEffectiveLevel() >= logging.WARNING
    assert logging.getLogger("httpcore").getEffectiveLevel() >= logging.WARNING


def test_ayuda_sale_cero():
    assert _Ejecucion()(["--help"], _entorno())[0] == 0


def test_modulo_ejecutable_apagado_sin_entorno():
    resultado = subprocess.run([sys.executable, "-m", "qtpillo_worker.exportar_dataset_cli"], capture_output=True,
                               text=True, encoding="utf-8", check=False, timeout=120,
                               env={"PATH": "", "SYSTEMROOT": __import__("os").environ.get("SYSTEMROOT", "")})
    assert resultado.returncode == 0, resultado.stderr
    assert json.loads(resultado.stdout) == {"estado": "desactivada"}


def test_comprobar_falla_con_dos_si_el_token_alcanza_la_cuenta():
    ejecucion = _Ejecucion(servidor=ServidorR2Falso(alcance="cuenta"))
    codigo, salida, errores = ejecucion(["--comprobar"], _entorno(QTPILLO_EXPORTACION_HABILITADA=None))
    resultado = json.loads(salida)
    assert codigo == 2 and resultado["comprobacion"] == "ok"
    assert resultado["alcance"]["alcance"] == "cuenta" and resultado["alcance"]["estado_http"] == 404
    assert resultado["alcance"]["bucket_sondeado"].startswith("qtpillo-alcance-")
    assert "limitado al bucket" in errores and "R2_ACCESS_KEY_ID" in errores
    _sin_secretos(salida, errores)


def test_comprobar_con_token_limitado_sale_cero_y_lo_informa():
    ejecucion = _Ejecucion(servidor=ServidorR2Falso(alcance="bucket"))
    codigo, salida, _ = ejecucion(["--comprobar"], _entorno())
    alcance = json.loads(salida)["alcance"]
    assert codigo == 0 and alcance["alcance"] == "bucket" and alcance["codigo_s3"] == "AccessDenied"
    assert alcance["metodo"] == "bucket_inexistente"


def test_comprobar_con_bucket_temporal_es_concluyente():
    servidor = ServidorR2Falso(alcance="cuenta", buckets_ajenos={"qtpillo-alcance-temporal"})
    codigo, salida, _ = _Ejecucion(servidor=servidor)(["--comprobar", "--bucket-ajeno", "qtpillo-alcance-temporal"],
                                                     _entorno())
    alcance = json.loads(salida)["alcance"]
    assert codigo == 2 and alcance["alcance"] == "cuenta" and alcance["metodo"] == "bucket_temporal"
    assert [m for m, _, _ in servidor.ajenas] == ["PUT", "DELETE"]  # el objeto de prueba no queda
    servidor = ServidorR2Falso(alcance="bucket")
    codigo, _, _ = _Ejecucion(servidor=servidor)(["--comprobar", "--bucket-ajeno", "qtpillo-alcance-temporal"],
                                                 _entorno())
    assert codigo == 0
    codigo, salida, errores = _Ejecucion(servidor=ServidorR2Falso(alcance="cuenta"))(
        ["--comprobar", "--bucket-ajeno", "qtpillo-alcance-no-existe"], _entorno())
    assert codigo == 1 and json.loads(salida)["alcance"]["alcance"] == "inconcluso" and "--bucket-ajeno" in errores


@pytest.mark.parametrize("argv", [["--bucket-ajeno", "qtpillo-alcance-x"], ["--comprobar", "--bucket-ajeno", BUCKET],
                                  ["--comprobar", "--bucket-ajeno", "Mal_Nombre"]])
def test_bucket_ajeno_mal_usado_sale_dos_sin_red(argv):
    ejecucion = _Ejecucion()
    codigo, _, _ = ejecucion(argv, _entorno())
    assert codigo == 2 and ejecucion.servidor.llamadas == [] and ejecucion.servidor.ajenas == []
