"""Exportación del dataset de entrenamiento (RD-06 a RD-09): niveles, redactadas con acceso registrado, retiros
total y de fotos, idempotencia, minimización, sal y fallos, con dobles en memoria (sin base ni red). Los casos y
los manifiestos se validan contra los JSON Schema publicados de ``caso_entrenamiento.v1`` y
``manifiesto_entrenamiento.v1``."""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC, datetime

import pytest

from qtpillo_worker import exportacion_entrenamiento as ex
from entrenamiento_dobles import (
    EVIDENCIA_A1,
    EVIDENCIA_A2,
    PLACA,
    REPORTE_A,
    REPORTE_B,
    SAL,
    ObjetosEnMemoria,
    RepositorioFalso,
    StorageFalso,
    fila_completo,
    fila_reducido,
    jpeg,
    materia_completo,
    validador_caso,
    validador_manifiesto,
)

AHORA = datetime(2026, 10, 2, 7, 30, 5, tzinfo=UTC)
SAL_BYTES = ex.validar_sal(SAL)
REPORTE_C = "33333333-3333-4333-8333-333333333333"


def _entorno(pendientes=(), retiros=(), contenidos=None):
    repositorio = RepositorioFalso(pendientes=list(pendientes), retiros=list(retiros))
    storage = StorageFalso(contenidos=contenidos if contenidos is not None else
                           {EVIDENCIA_A1: jpeg("foto uno"), EVIDENCIA_A2: jpeg("foto dos")}, repositorio=repositorio)
    return repositorio, storage, ObjetosEnMemoria()


def _correr(repositorio, storage, objetos, **opciones):
    opciones.setdefault("reloj", lambda: AHORA)
    opciones.setdefault("validar_caso", validador_caso)
    return ex.ejecutar_exportacion(repositorio=repositorio, objetos=objetos, storage=storage, sal=SAL_BYTES,
                                   limite=opciones.pop("limite", 50), validar_manifiesto=validador_manifiesto,
                                   **opciones)


def _seud(reporte_id: str) -> str:
    return ex.seudonimo(SAL_BYTES, reporte_id)


def _sha(texto: str) -> str:
    return hashlib.sha256(jpeg(texto)).hexdigest()


# --- reglas puras -------------------------------------------------------------
def test_seudonimo_hmac_estable_por_sal_y_sin_ids():
    s = _seud(REPORTE_A)
    assert ex.PATRON_SEUDONIMO.match(s) and s == _seud(REPORTE_A.upper())
    assert s == ex.hmac.new(SAL_BYTES, REPORTE_A.encode(), hashlib.sha256).hexdigest()
    assert s != ex.seudonimo(ex.validar_sal(SAL + "x"), REPORTE_A)
    with pytest.raises(ex.ErrorCaso):
        ex.seudonimo(SAL_BYTES, "no-es-uuid")
    with pytest.raises(ex.ErrorConfiguracionExportacion):
        ex.validar_sal("corta")
    huella = ex.huella_sal(SAL_BYTES)
    assert len(huella) == 16 and SAL not in huella and huella == ex.huella_sal(SAL_BYTES)


def test_claves_de_objeto():
    assert ex.clave_caso("a" * 64) == f"casos/v1/{'a' * 64}.json"
    assert ex.clave_foto("b" * 64, 2) == f"fotos/v1/{'b' * 64}/2.jpg"
    assert ex.clave_manifiesto(AHORA) == "manifiestos/2026-10-02/073005Z.json"
    assert ex.clave_comprobacion(AHORA, "ab12cd34") == "comprobaciones/20261002T073005Z-ab12cd34.txt"
    for invalido in ("A" * 64, "a" * 63, "../x"):
        with pytest.raises(ValueError):
            ex.clave_caso(invalido)
    with pytest.raises(ValueError):
        ex.clave_foto("b" * 64, 4)


def test_serializacion_canonica_da_la_misma_huella():
    uno = ex.serializar({"b": 1, "a": {"d": "ñ", "c": [2, 1]}})
    dos = ex.serializar({"a": {"c": [2, 1], "d": "ñ"}, "b": 1})
    assert uno == dos == '{"a":{"c":[2,1],"d":"ñ"},"b":1}'.encode()


@pytest.mark.parametrize("documento, ruta", [
    ({"decision": {"id": "x"}}, "$/decision/id"),
    ({"territorio": {"latitud": 6.25}}, "$/territorio/latitud"),
    ({"relato": "texto"}, "$/relato"),
    ({"retroalimentacion": [{"comentario": "x"}]}, "$/retroalimentacion/0/comentario"),
    ({"decision": {"Motivo": "x"}}, "$/decision/Motivo"),
    ({"salidas": [{"modelo": "11111111-1111-4111-8111-111111111111"}]}, "$/salidas/0/modelo"),
    ({"evidencia": {"ruta_storage": "a/b"}}, "$/evidencia/ruta_storage"),
    ({"territorio": {"direccion": "Calle 1"}}, "$/territorio/direccion"),
])
def test_minimizacion_rechaza_en_cualquier_nivel_con_la_ruta_y_sin_el_valor(documento, ruta):
    for nivel in ex.NIVELES:
        with pytest.raises(ex.ErrorCaso) as error:
            ex.verificar_minimizacion(documento, nivel)
        assert ruta in str(error.value) and "11111111" not in str(error.value) and "Calle" not in str(error.value)


def test_minimizacion_del_nivel_reducido_sin_placa_ni_fotos():
    ex.verificar_minimizacion({"placa": {"ocr": PLACA}, "fotos": []}, "completo")
    for documento in ({"placa": {"ocr": PLACA}}, {"retroalimentacion": [{"valor_corregido": {"placa": "x"}}]},
                      {"fotos": []}, {"vehiculos": [{"marca": "abc 12d"}]}):
        with pytest.raises(ex.ErrorCaso) as error:
            ex.verificar_minimizacion(documento, "reducido")
        assert PLACA not in str(error.value) and "abc 12d" not in str(error.value)
    ex.verificar_minimizacion({"retroalimentacion": [{"campo": "placa", "veredicto": "correcto"}]}, "reducido")


def test_componer_caso_fija_las_claves_del_worker_y_ordena_las_fotos():
    caso = ex.componer_caso({"schema_version": "otro", "seudonimo": "x", "nivel": "x", "fotos": ["x"], "dato": 1},
                            seudonimo_caso="s" * 64, nivel="completo",
                            fotos=[{"orden": 2, "clave": "b"}, {"orden": 1, "clave": "a"}])
    assert caso["schema_version"] == "caso_entrenamiento.v1" and caso["seudonimo"] == "s" * 64
    assert caso["nivel"] == "completo" and [f["orden"] for f in caso["fotos"]] == [1, 2] and caso["dato"] == 1
    assert "fotos" not in ex.componer_caso({"fotos": ["x"]}, seudonimo_caso="s" * 64, nivel="reducido")
    with pytest.raises(ex.ErrorCaso):
        ex.componer_caso({}, seudonimo_caso="s" * 64, nivel="reducido", fotos=[{"orden": 1}])


@pytest.mark.parametrize("fila", [
    {"reporte_id": "x", "nivel": "completo", "materia": {}},
    {"reporte_id": REPORTE_A, "nivel": "total", "materia": {}},
    {"reporte_id": REPORTE_A, "nivel": "completo", "materia": "[1]"},
    {"reporte_id": REPORTE_A, "nivel": "reducido", "materia": {}, "redactadas": [{"evidencia_id": EVIDENCIA_A1, "orden": 1}]},
    {"reporte_id": REPORTE_A, "nivel": "completo", "materia": {},
     "redactadas": [{"evidencia_id": EVIDENCIA_A1, "orden": 1}, {"evidencia_id": EVIDENCIA_A2, "orden": 1}]},
    {"reporte_id": REPORTE_A, "nivel": "completo", "materia": {}, "redactadas": [{"evidencia_id": "x", "orden": 1}]},
    {"reporte_id": REPORTE_A, "nivel": "completo", "materia": {}, "redactadas": [{"evidencia_id": EVIDENCIA_A1, "orden": 4}]},
    {"reporte_id": REPORTE_A, "nivel": "reducido", "materia": {}, "huella_materia": 7},
])
def test_filas_mal_formadas_se_descartan(fila):
    with pytest.raises(ex.ErrorCaso):
        ex.leer_pendiente(fila)


def test_filas_aceptan_jsonb_como_texto():
    caso = ex.leer_pendiente({"reporte_id": REPORTE_A, "nivel": "completo", "materia": json.dumps({"a": 1}),
                              "redactadas": json.dumps([{"evidencia_id": EVIDENCIA_A1, "orden": 1, "sha256": "A" * 64}])})
    assert caso.materia == {"a": 1} and caso.redactadas[0].sha256 == "a" * 64
    assert ex.leer_retiro({"reporte_id": REPORTE_A, "tipo": "fotos"}).tipo == "fotos"
    with pytest.raises(ex.ErrorCaso):
        ex.leer_retiro({"reporte_id": REPORTE_A, "tipo": "parcial"})


# --- corrida ------------------------------------------------------------------
def test_nivel_completo_registra_el_acceso_antes_de_descargar_y_publica_caso_fotos_y_manifiesto():
    repositorio, storage, objetos = _entorno([fila_completo(evidencias=(EVIDENCIA_A1, EVIDENCIA_A2))])
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.estado == "completada" and resumen.casos_subidos == 1 and resumen.fotos_subidas == 2
    assert repositorio.accesos == [EVIDENCIA_A1, EVIDENCIA_A2]
    assert all(bucket == "evidencias-derivadas" and "_redactada." in ruta for bucket, ruta in storage.descargas)
    s = _seud(REPORTE_A)
    assert objetos.claves("fotos/") == [f"fotos/v1/{s}/1.jpg", f"fotos/v1/{s}/2.jpg"]
    assert objetos.objetos[f"fotos/v1/{s}/1.jpg"][0] == jpeg("foto uno")
    clave = f"casos/v1/{s}.json"
    caso = objetos.json(clave)
    assert caso["schema_version"] == "caso_entrenamiento.v1" and caso["nivel"] == "completo"
    assert caso["placa"]["ocr"] == PLACA
    assert [(f["orden"], f["sha256"]) for f in caso["fotos"]] == [(1, _sha("foto uno")), (2, _sha("foto dos"))]
    huella = hashlib.sha256(objetos.objetos[clave][0]).hexdigest()
    assert repositorio.registrados == [{"reporte_id": REPORTE_A, "nivel": "completo", "huella_caso": huella,
                                        "fotos_exportadas": 2}]
    manifiesto = objetos.json("manifiestos/2026-10-02/073005Z.json")
    assert manifiesto["schema_version"] == "manifiesto_entrenamiento.v1" and manifiesto["casos"] == [
        {"clave": clave, "sha256": huella, "nivel": "completo", "fotos": 2}]
    assert manifiesto["totales"]["fotos_subidas"] == 2 and manifiesto["huella_sal"] == ex.huella_sal(SAL_BYTES)
    estado, cierre = repositorio.cierres[0]
    assert estado == "completada" and cierre["manifiesto_sha256"] == resumen.manifiesto_sha256 == hashlib.sha256(
        objetos.objetos[resumen.manifiesto][0]).hexdigest()
    assert cierre["casos_subidos"] == 1 and cierre["fotos_subidas"] == 2 and cierre["retiros"] == 0
    assert repositorio.llamadas[:4] == ["retiros", "pendientes", "abrir", f"acceso:{EVIDENCIA_A1}"]
    assert repositorio.llamadas[-2:] == ["registrar", "cerrar"]


def test_ningun_objeto_publicado_lleva_ids_reales_ni_la_sal():
    repositorio, storage, objetos = _entorno([fila_completo(), fila_reducido()])
    _correr(repositorio, storage, objetos)
    for contenido, _, tipo in objetos.objetos.values():
        if tipo == "application/json":
            texto = contenido.decode()
            for prohibido in (REPORTE_A, REPORTE_B, EVIDENCIA_A1, SAL, "ruta", "evidencias-derivadas"):
                assert prohibido not in texto


def test_nivel_reducido_sin_fotos_ni_accesos_ni_descargas():
    repositorio, storage, objetos = _entorno([fila_reducido()])
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.por_nivel == {"completo": 0, "reducido": 1} and resumen.fotos_subidas == 0
    assert repositorio.accesos == [] and storage.descargas == [] and objetos.claves("fotos/") == []
    caso = objetos.json(f"casos/v1/{_seud(REPORTE_B)}.json")
    assert caso["nivel"] == "reducido" and "fotos" not in caso and "placa" not in caso
    assert objetos.json(resumen.manifiesto)["casos"][0]["fotos"] == 0


def test_segunda_corrida_identica_no_reescribe_y_cuenta_sin_cambios():
    repositorio, storage, objetos = _entorno([fila_completo(), fila_reducido()])
    _correr(repositorio, storage, objetos)
    escrituras = objetos.escrituras()
    resumen = _correr(repositorio, storage, objetos, reloj=lambda: AHORA.replace(second=9))
    assert resumen.casos_subidos == 0 and resumen.casos_sin_cambios == 2 and resumen.fotos_subidas == 0
    assert resumen.fotos_reutilizadas == 1
    assert objetos.escrituras()[len(escrituras):] == ["manifiestos/2026-10-02/073009Z.json"]
    assert len(repositorio.registrados) == 4  # la base vuelve a ver la misma huella


def test_redactada_con_sha_conocido_y_ya_publicada_no_se_vuelve_a_descargar():
    sha = _sha("foto uno")
    repositorio, storage, objetos = _entorno([fila_completo(con_sha={EVIDENCIA_A1: sha})])
    objetos.poner(f"fotos/v1/{_seud(REPORTE_A)}/1.jpg", jpeg("foto uno"), tipo_contenido="image/jpeg")
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.fotos_reutilizadas == 1 and repositorio.accesos == [] and storage.descargas == []
    assert resumen.casos_subidos == 1


def test_redactada_que_no_coincide_con_su_sha_se_descarta():
    repositorio, storage, objetos = _entorno([fila_completo(con_sha={EVIDENCIA_A1: "d" * 64})])
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.errores == {"redactada_integridad": 1} and objetos.claves("casos/") == []
    assert objetos.claves("fotos/") == []


def test_nunca_descarga_algo_que_no_sea_la_redactada():
    repositorio, storage, objetos = _entorno([fila_completo()])
    repositorio.bucket_acceso = "evidencias"
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.errores == {"no_es_redactada": 1} and storage.descargas == []
    assert resumen.estado == "fallida"


def test_acceso_denegado_y_formato_no_jpeg_descartan_el_caso():
    repositorio, storage, objetos = _entorno([fila_completo(), fila_completo(REPORTE_B, (EVIDENCIA_A2,))],
                                             contenidos={EVIDENCIA_A2: b"\x89PNG\r\n"})
    repositorio.accesos_denegados.add(EVIDENCIA_A1)
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.errores == {"acceso_no_autorizado": 1, "redactada_formato": 1}
    assert objetos.claves("casos/") == [] and repositorio.registrados == []


def test_caso_que_no_cumple_el_contrato_no_se_publica_y_compensa_sus_fotos(caplog):
    materia = materia_completo()
    materia["territorio"]["ciudad_id"] = "Medellín"  # fuera de patrón: el contrato lo rechaza
    repositorio, storage, objetos = _entorno([fila_completo(materia=materia), fila_reducido()])
    with caplog.at_level(logging.WARNING):
        resumen = _correr(repositorio, storage, objetos)
    assert resumen.estado == "fallida" and resumen.errores == {"contrato_invalido": 1}
    assert objetos.claves("fotos/") == [] and resumen.fotos_subidas == 0
    assert objetos.claves("casos/") == [f"casos/v1/{_seud(REPORTE_B)}.json"]
    assert [r["reporte_id"] for r in repositorio.registrados] == [REPORTE_B]
    assert repositorio.cierres[0][0] == "fallida"
    assert REPORTE_A in caplog.text and _seud(REPORTE_A) not in caplog.text and PLACA not in caplog.text


def test_completo_sin_redactadas_no_cumple_el_contrato():
    repositorio, storage, objetos = _entorno([fila_completo(evidencias=())])
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.errores == {"contrato_invalido": 1} and objetos.claves("casos/") == []


def test_minimizacion_detiene_un_caso_con_datos_prohibidos_de_la_base():
    materia = materia_completo() | {"ubicacion": {"lat": 6.2}}
    repositorio, storage, objetos = _entorno([fila_completo(materia=materia)])
    resumen = _correr(repositorio, storage, objetos, validar_caso=lambda _d: None)
    assert resumen.errores == {"caso_dato_prohibido": 1} and objetos.claves("casos/") == []


def test_retiro_total_borra_fotos_y_caso_y_lo_confirma():
    repositorio, storage, objetos = _entorno([fila_completo()])
    _correr(repositorio, storage, objetos)
    repositorio.pendientes, repositorio.retiros = [], [{"reporte_id": REPORTE_A, "tipo": "total"}]
    resumen = _correr(repositorio, storage, objetos)
    assert objetos.claves("casos/") == [] and objetos.claves("fotos/") == []
    assert resumen.retiros_total == 1 and resumen.fotos_borradas == 1
    assert repositorio.confirmados == [{"reporte_id": REPORTE_A, "tipo": "total"}]
    borrados = [clave for metodo, clave in objetos.operaciones if metodo == "DELETE"]
    assert all(c.startswith("fotos/") for c in borrados[:-1]) and borrados[-1].startswith("casos/")


def test_retiro_borra_las_fotos_deterministas_aunque_el_caso_no_las_liste():
    repositorio, storage, objetos = _entorno([], [{"reporte_id": REPORTE_A, "tipo": "fotos"}])
    huerfana = f"fotos/v1/{_seud(REPORTE_A)}/3.jpg"
    objetos.poner(huerfana, jpeg("huérfana"), tipo_contenido="image/jpeg")
    resumen = _correr(repositorio, storage, objetos)
    assert huerfana not in objetos.claves() and resumen.retiros_fotos == 1


def test_retiro_de_fotos_borra_las_fotos_y_reescribe_el_caso_reducido_en_la_misma_corrida():
    repositorio, storage, objetos = _entorno([fila_completo(evidencias=(EVIDENCIA_A1, EVIDENCIA_A2))])
    _correr(repositorio, storage, objetos)
    repositorio.pendientes = []
    repositorio.retiros = [{"reporte_id": REPORTE_A, "tipo": "fotos"}]
    repositorio.tras_confirmar = lambda repo: repo.pendientes.append(fila_reducido(REPORTE_A))
    resumen = _correr(repositorio, storage, objetos)
    assert repositorio.llamadas[-6:] == ["retiros", "abrir", "confirmar", "pendientes", "registrar", "cerrar"]
    assert objetos.claves("fotos/") == [] and resumen.retiros_fotos == 1 and resumen.fotos_borradas == 2
    caso = objetos.json(f"casos/v1/{_seud(REPORTE_A)}.json")
    assert caso["nivel"] == "reducido" and "fotos" not in caso and "placa" not in caso
    assert repositorio.cierres[-1][1]["retiros"] == 1


def test_retiro_de_fotos_con_solo_retiros_no_deja_el_caso_con_la_placa():
    repositorio, storage, objetos = _entorno([fila_completo(evidencias=(EVIDENCIA_A1, EVIDENCIA_A2))])
    _correr(repositorio, storage, objetos)
    clave = f"casos/v1/{_seud(REPORTE_A)}.json"
    assert objetos.json(clave)["placa"]["ocr"] == PLACA
    repositorio.pendientes, repositorio.retiros = [], [{"reporte_id": REPORTE_A, "tipo": "fotos"}]
    resumen = _correr(repositorio, storage, objetos, solo_retiros=True)
    assert clave not in objetos.claves() and objetos.claves("fotos/") == []
    assert all(PLACA.encode() not in contenido for contenido, _, _ in objetos.objetos.values())
    assert resumen.retiros_fotos == 1 and repositorio.confirmados == [{"reporte_id": REPORTE_A, "tipo": "fotos"}]
    assert "pendientes" not in repositorio.llamadas[-4:]
    repositorio.pendientes = [fila_reducido(REPORTE_A)]  # la base lo deja pendiente en reducido
    _correr(repositorio, storage, objetos)
    caso = objetos.json(clave)
    assert caso["nivel"] == "reducido" and "placa" not in caso and "fotos" not in caso


def test_reescribir_borra_las_fotos_que_la_version_nueva_no_lleva():
    repositorio, storage, objetos = _entorno([fila_completo(evidencias=(EVIDENCIA_A1, EVIDENCIA_A2))])
    _correr(repositorio, storage, objetos)
    repositorio.pendientes = [fila_completo(evidencias=(EVIDENCIA_A1,))]
    resumen = _correr(repositorio, storage, objetos)
    assert objetos.claves("fotos/") == [f"fotos/v1/{_seud(REPORTE_A)}/1.jpg"]
    assert resumen.fotos_borradas == 1 and resumen.casos_subidos == 1


def test_un_caso_reducido_nuevo_retira_fotos_huerfanas_de_un_intento_anterior():
    repositorio, storage, objetos = _entorno([fila_reducido(REPORTE_A)])
    huerfana = f"fotos/v1/{_seud(REPORTE_A)}/1.jpg"
    objetos.poner(huerfana, jpeg("de un intento cortado"), tipo_contenido="image/jpeg")
    _correr(repositorio, storage, objetos)
    assert objetos.claves("fotos/") == []


def test_foto_cambiada_se_reescribe_en_la_misma_clave():
    repositorio, storage, objetos = _entorno([fila_completo()])
    _correr(repositorio, storage, objetos)
    storage.contenidos[EVIDENCIA_A1] = jpeg("foto nueva")
    resumen = _correr(repositorio, storage, objetos)
    s = _seud(REPORTE_A)
    assert objetos.objetos[f"fotos/v1/{s}/1.jpg"][0] == jpeg("foto nueva") and resumen.fotos_subidas == 1
    assert objetos.json(f"casos/v1/{s}.json")["fotos"][0]["sha256"] == _sha("foto nueva")


def test_sal_distinta_de_la_del_bucket_detiene_todo_antes_de_la_base():
    repositorio, storage, objetos = _entorno([fila_reducido()])
    objetos.poner(ex.CLAVE_CONTROL_SAL, ex.serializar({"huella_sal": "0" * 16}), tipo_contenido="application/json")
    with pytest.raises(ex.ErrorConfiguracionExportacion) as error:
        _correr(repositorio, storage, objetos)
    assert error.value.codigo == "sal_distinta" and repositorio.llamadas == []
    assert SAL not in str(error.value)


def test_la_primera_corrida_registra_la_huella_de_la_sal():
    repositorio, storage, objetos = _entorno([])
    resumen = _correr(repositorio, storage, objetos)
    assert resumen.estado == "sin_trabajo" and "abrir" not in repositorio.llamadas
    control = objetos.json(ex.CLAVE_CONTROL_SAL)
    assert control["huella_sal"] == ex.huella_sal(SAL_BYTES) and SAL not in json.dumps(control)
    assert objetos.claves("manifiestos/") == []


def test_fallo_remoto_a_mitad_registra_lo_hecho_compensa_y_cierra_fallida():
    repositorio, storage, objetos = _entorno([fila_completo(), fila_completo(REPORTE_B, (EVIDENCIA_A2,))])
    caso_b = f"casos/v1/{_seud(REPORTE_B)}.json"
    objetos.fallar = lambda metodo, clave: metodo == "PUT" and clave == caso_b
    with pytest.raises(ex.ErrorRemotoExportacion):
        _correr(repositorio, storage, objetos)
    assert [r["reporte_id"] for r in repositorio.registrados] == [REPORTE_A]
    assert repositorio.cierres[0][0] == "fallida"
    assert f"fotos/v1/{_seud(REPORTE_B)}/1.jpg" not in objetos.claves()  # compensada
    assert objetos.claves("manifiestos/") == []


def test_base_caida_antes_de_abrir_no_deja_exportacion_abierta():
    repositorio, storage, objetos = _entorno([fila_reducido()])
    repositorio.fallar_en = "retiros"
    with pytest.raises(ex.ErrorRemotoExportacion):
        _correr(repositorio, storage, objetos)
    assert "abrir" not in repositorio.llamadas and repositorio.cierres == []


def test_solo_retiros_no_lee_pendientes():
    repositorio, storage, objetos = _entorno([fila_reducido()], [{"reporte_id": REPORTE_A, "tipo": "total"}])
    resumen = _correr(repositorio, storage, objetos, solo_retiros=True)
    assert "pendientes" not in repositorio.llamadas and resumen.retiros_total == 1


def test_limite_se_respeta():
    repositorio, storage, objetos = _entorno([fila_reducido(REPORTE_A), fila_reducido(REPORTE_B)])
    resumen = _correr(repositorio, storage, objetos, limite=1)
    assert resumen.casos_subidos == 1


def test_dry_run_solo_lee_la_base_y_valida_sin_escribir():
    sha = _sha("foto dos")
    repositorio, storage, objetos = _entorno([fila_completo(), fila_completo(REPORTE_B, (EVIDENCIA_A2,),
                                                                             con_sha={EVIDENCIA_A2: sha}),
                                              fila_reducido(REPORTE_C)],
                                             [{"reporte_id": REPORTE_A, "tipo": "fotos"}])
    resumen = ex.ejecutar_exportacion(repositorio=repositorio, objetos=None, storage=None, sal=SAL_BYTES, limite=10,
                                      validar_caso=validador_caso, validar_manifiesto=validador_manifiesto,
                                      dry_run=True)
    assert repositorio.llamadas == ["retiros", "pendientes"]
    assert resumen.estado == "dry-run" and resumen.casos_pendientes == 3 and resumen.casos_sin_validar == 1
    assert resumen.retiros_fotos == 1 and resumen.casos_con_error == 0 and storage.descargas == []
    assert resumen.como_dict()["casos_pendientes"] == 3


def test_dry_run_detecta_un_caso_que_no_cumple_el_contrato():
    fila = fila_reducido()
    del fila["materia"]["decision"]
    repositorio, storage, objetos = _entorno([fila])
    resumen = ex.ejecutar_exportacion(repositorio=repositorio, objetos=None, storage=None, sal=SAL_BYTES, limite=10,
                                      validar_caso=validador_caso, validar_manifiesto=validador_manifiesto,
                                      dry_run=True)
    assert resumen.errores == {"contrato_invalido": 1} and objetos.operaciones == []


def test_comprobar_r2_no_deja_objetos_y_compara_la_sal():
    objetos = ObjetosEnMemoria()
    resultado = ex.comprobar_r2(objetos, reloj=lambda: AHORA, sal=SAL_BYTES)
    assert resultado["comprobacion"] == "ok" and resultado["sal"] == "sin_registro" and objetos.claves() == []
    assert [metodo for metodo, _ in objetos.operaciones][:4] == ["PUT", "HEAD", "DELETE", "HEAD"]
    assert all(clave.startswith("comprobaciones/") for _, clave in objetos.operaciones[:4])
    objetos.poner(ex.CLAVE_CONTROL_SAL, ex.serializar({"huella_sal": ex.huella_sal(SAL_BYTES)}),
                  tipo_contenido="application/json")
    assert ex.comprobar_r2(objetos, reloj=lambda: AHORA, sal=SAL_BYTES)["sal"] == "coincide"
    assert ex.comprobar_r2(objetos, reloj=lambda: AHORA, sal=ex.validar_sal(SAL + "z"))["sal"] == "no_coincide"


def test_la_huella_de_materia_de_la_base_vuelve_tal_cual_al_registrar():
    repositorio, storage, objetos = _entorno([fila_reducido() | {"huella_materia": "h" * 64},
                                              fila_reducido(REPORTE_A)])
    _correr(repositorio, storage, objetos)
    por_reporte = {r["reporte_id"]: r for r in repositorio.registrados}
    assert por_reporte[REPORTE_B]["huella_materia"] == "h" * 64
    assert "huella_materia" not in por_reporte[REPORTE_A]
    assert por_reporte[REPORTE_B]["huella_caso"] != "h" * 64


# --- persistencia (lote 134) con una conexión falsa ------------------------------
class _Cursor:
    def __init__(self, registro, filas, columnas, error):
        self.registro, self._filas, self._error = registro, filas, error
        self.description = [type("Col", (), {"name": c})() for c in columnas] if columnas else None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, sql, params):
        self.registro.append((sql, params))
        if self._error is not None:
            raise self._error

    def fetchall(self):
        return self._filas


class _Conexion:
    def __init__(self, registro, filas=(), columnas=(), error=None):
        self.registro, self.filas, self.columnas, self.error = registro, list(filas), list(columnas), error
        self.confirmada = False

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def cursor(self):
        return _Cursor(self.registro, self.filas, self.columnas, self.error)

    def commit(self):
        self.confirmada = True
        self.registro.append(("commit", None))


def _repositorio(filas=(), columnas=(), error=None):
    from qtpillo_worker.adaptadores.persistencia.entrenamiento import RepositorioEntrenamiento

    registro: list = []
    conexiones: list[_Conexion] = []

    def conectar(url):
        assert url == "postgresql://qtpillo_worker@db/postgres"
        conexion = _Conexion(registro, filas, columnas, error)
        conexiones.append(conexion)
        return conexion

    return RepositorioEntrenamiento("postgresql://qtpillo_worker@db/postgres", connect=conectar), registro, conexiones


def test_persistencia_llama_solo_las_funciones_del_lote_119_una_transaccion_por_llamada():
    repositorio, registro, conexiones = _repositorio([("eeee",)], ["exportacion_id"])
    assert repositorio.abrir_exportacion(bucket="b", prefijo="casos/v1/", contrato="caso_entrenamiento.v1",
                                         herramienta_version="h") == "eeee"
    repositorio.registrar_casos("eeee", [{"reporte_id": REPORTE_A, "nivel": "reducido", "huella_caso": "x",
                                          "fotos_exportadas": 0}])
    repositorio.confirmar_retiros("eeee", [{"reporte_id": REPORTE_A, "tipo": "total"}])
    repositorio.cerrar_exportacion("eeee", estado="completada", resumen={"casos_subidos": 1})
    repositorio.casos_pendientes(5)
    repositorio.retiros_pendientes()
    repositorio.registrar_acceso(EVIDENCIA_A1)
    sentencias = [sql for sql, _ in registro if sql != "commit"]
    assert [s.split("(")[0].split()[-1] for s in sentencias] == [
        "public.abrir_exportacion_entrenamiento", "public.registrar_casos_exportados",
        "public.confirmar_retiros_entrenamiento", "public.cerrar_exportacion_entrenamiento",
        "public.casos_entrenamiento_pendientes", "public.retiros_entrenamiento_pendientes",
        "public.registrar_acceso_evidencia"]
    assert len(conexiones) == 7 and all(c.confirmada for c in conexiones)
    params = dict((s.split("(")[0].split()[-1], p) for s, p in registro if s != "commit")
    assert json.loads(params["public.registrar_casos_exportados"][1])[0]["huella_caso"] == "x"
    assert params["public.casos_entrenamiento_pendientes"] == (5,)
    assert params["public.registrar_acceso_evidencia"] == (EVIDENCIA_A1, "entrenamiento")
    assert "p_casos => %s::jsonb" in next(s for s in sentencias if "registrar_casos" in s)


def test_persistencia_devuelve_filas_como_dict_y_traduce_errores_sin_parametros(caplog):
    repositorio, _, _ = _repositorio([(REPORTE_A, "reducido", {"a": 1}, None)],
                                     ["reporte_id", "nivel", "materia", "redactadas"])
    assert repositorio.casos_pendientes(1) == [{"reporte_id": REPORTE_A, "nivel": "reducido", "materia": {"a": 1},
                                                "redactadas": None}]

    class ErrorSql(Exception):
        sqlstate = "42501"
        diag = type("Diag", (), {"message_primary": f"permiso denegado para {PLACA}"})()

    from qtpillo_worker.adaptadores.persistencia.entrenamiento import ErrorPersistenciaEntrenamiento

    repositorio, _, conexiones = _repositorio(error=ErrorSql("x"))
    with caplog.at_level(logging.WARNING), pytest.raises(ErrorPersistenciaEntrenamiento) as error:
        repositorio.registrar_casos("eeee", [{"reporte_id": REPORTE_A, "secreto": SAL}])
    assert error.value.sqlstate == "42501" and error.value.funcion == "registrar_casos_exportados"
    assert SAL not in str(error.value) + caplog.text and REPORTE_A not in str(error.value)
    assert not conexiones[0].confirmada
    assert "qtpillo_worker@" not in repr(repositorio)


def test_validadores_por_defecto_usan_el_contrato_publicado():
    import qtpillo_contratos

    if hasattr(qtpillo_contratos, "CasoEntrenamientoV1") and hasattr(qtpillo_contratos, "ManifiestoEntrenamientoV1"):
        validar_caso, validar_manifiesto = ex.validadores_por_defecto()
        repositorio, storage, objetos = _entorno([fila_completo(), fila_reducido()])
        resumen = _correr(repositorio, storage, objetos, validar_caso=validar_caso)
        assert resumen.estado == "completada"
        validar_manifiesto(objetos.json(resumen.manifiesto))
        with pytest.raises(ex.ErrorCaso):
            validar_caso({"schema_version": "caso_entrenamiento.v1"})
    else:
        with pytest.raises(ex.ErrorConfiguracionExportacion) as error:
            ex.validadores_por_defecto()
        assert error.value.codigo == "contrato_no_publicado"


class _Sonda:
    bucket = "qtpillo-dataset-pruebas"

    def __init__(self, respuesta):
        self.respuesta, self.sondeados = respuesta, []

    def sondear_bucket(self, bucket, clave, contenido):
        self.sondeados.append((bucket, clave))
        return self.respuesta


@pytest.mark.parametrize("respuesta, ajeno, esperado", [
    ((403, "AccessDenied"), None, "bucket"),
    ((404, "NoSuchBucket"), None, "cuenta"),
    ((200, None), None, "cuenta"),
    ((404, None), None, "inconcluso"),
    ((400, "InvalidArgument"), None, "inconcluso"),
    ((403, "AccessDenied"), "qtpillo-alcance-temporal", "bucket"),
    ((200, None), "qtpillo-alcance-temporal", "cuenta"),
    ((404, "NoSuchBucket"), "qtpillo-alcance-temporal", "inconcluso"),
])
def test_comprobar_alcance_interpreta_los_errores_de_r2(respuesta, ajeno, esperado):
    sonda = _Sonda(respuesta)
    resultado = ex.comprobar_alcance(sonda, bucket_ajeno=ajeno, reloj=lambda: AHORA)
    assert resultado["alcance"] == esperado and resultado["estado_http"] == respuesta[0]
    bucket, clave = sonda.sondeados[0]
    assert clave.startswith("comprobaciones/")
    assert bucket == ajeno if ajeno else (bucket.startswith("qtpillo-alcance-") and len(bucket) == 48)
