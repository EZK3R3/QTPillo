"""metadatos_captura.v1: sin coordenadas ni nombres de archivo, procedencia por dato, coherencia via/camara/archivo,
compatible con pg_jsonschema (draft-7) y copiado literalmente en ingesta_reporte.v1; reporte_creado.v1 con
numero_expediente opcional."""
import copy
import json
import sys
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
EXAMPLES = RAIZ / "examples"


def cargar(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def ejemplo(nombre, tipo="valido"):
    return json.loads((EXAMPLES / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


META = cargar("metadatos_captura.v1")
# Draft202012 = semántica declarada (Python, TS); Draft7 = lo que aplica pg_jsonschema en Supabase (DA-37).
VALIDADORES = [Draft202012Validator(META), Draft7Validator(META)]


def galeria():
    datos = ejemplo("metadatos_captura.v1")
    datos.pop("camara")
    datos.pop("objetivo")
    datos.update(via="galeria",
                 archivo={"mime_origen": "image/heic", "exif_presente": False, "convertido": True},
                 exif_escrito={"datetime_original": "2026:09:14 08:42:07", "gps": True},
                 campos={"capturado_en": "generado", "ubicacion": "gps_dispositivo", "orientacion": "generado"},
                 campos_completados=["capturado_en", "orientacion"],
                 escenario_demo="galeria_sin_exif")
    return datos


def test_esquema_valido_y_compatible_con_pg_jsonschema():
    Draft202012Validator.check_schema(META)
    assert META["$id"].endswith("/metadatos_captura.v1.json") and META["title"] == "metadatos_captura.v1"
    assert incompatibilidades_pg_jsonschema(expand(META, META)) == []
    assert expand(META, META) == META, "sin $ref: el CHECK del lote 96 es copia literal del archivo"


def cerrados(nodo, ruta="#"):
    """Todo objeto del esquema declara additionalProperties: false."""
    if isinstance(nodo, dict):
        if nodo.get("type") == "object":
            assert nodo.get("additionalProperties") is False, ruta
        for clave, valor in nodo.items():
            cerrados(valor, f"{ruta}/{clave}")
    elif isinstance(nodo, list):
        for i, valor in enumerate(nodo):
            cerrados(valor, f"{ruta}/{i}")


def test_todos_los_objetos_estan_cerrados():
    cerrados(META)


@pytest.mark.parametrize("validador", VALIDADORES, ids=["2020-12", "draft-7"])
def test_ejemplos_en_ambas_semanticas(validador):
    validador.validate(ejemplo("metadatos_captura.v1"))
    validador.validate(galeria())
    assert len(list(validador.iter_errors(ejemplo("metadatos_captura.v1", "invalido")))) >= 2


@pytest.mark.parametrize("mutar", [
    lambda d: d["exif_escrito"].update(gps_lat=6.2442),
    lambda d: d["exif_escrito"].update(gps_lon=-75.58),
    lambda d: d.update(ubicacion={"lat": 6.24, "lon": -75.58}),
    lambda d: d.update(lat=6.24),
    lambda d: d["dispositivo"].update(user_agent="Mozilla/5.0 (Linux; Android 14)"),
    lambda d: d.update(nombre_archivo="IMG_0001.jpg"),
    lambda d: d.update(placa="ABC123"),
    lambda d: d.update(version=2),
    lambda d: d.update(via="pantalla"),
    lambda d: d.pop("camara"),
    lambda d: d.update(archivo={"mime_origen": "image/jpeg", "exif_presente": True, "convertido": False}),
    lambda d: d["camara"].update(ancho_px=8193),
    lambda d: d["camara"].update(facing_mode="frontal"),
    lambda d: d["dispositivo"].update(plataforma="x" * 41),
    lambda d: d["exif_escrito"].update(datetime_original="2026-09-14T08:42:07Z"),
    lambda d: d["exif_escrito"].update(orientation=9),
    lambda d: d["exif_escrito"].pop("gps"),
    lambda d: d["campos"].update(capturado_en="navegador"),
    lambda d: d["campos"].pop("ubicacion"),
    lambda d: d.update(campos_completados=["make", "make"]),
    lambda d: d.update(campos_completados=["gps_lat"]),
    lambda d: d.update(escenario_demo="Demo Con Espacios"),
    lambda d: d["objetivo"].update(bbox=[0.1, 0.1, 0.2]),
    lambda d: d["objetivo"].update(bbox=[0.1, 0.1, 0.2, 1.5]),
    lambda d: d["objetivo"].update(detector="yolov8n"),
    lambda d: d["objetivo"].update(clase="person"),
    lambda d: d["objetivo"].update(seleccion="manual"),
    lambda d: d.pop("campos_completados"),
])
@pytest.mark.parametrize("validador", VALIDADORES, ids=["2020-12", "draft-7"])
def test_rechaza_cada_violacion(validador, mutar):
    datos = ejemplo("metadatos_captura.v1")
    mutar(datos)
    assert not validador.is_valid(datos)


@pytest.mark.parametrize("mutar", [
    lambda d: d.pop("archivo"),
    lambda d: d.update(camara={"ancho_px": 1920, "alto_px": 1080}),
    lambda d: d["archivo"].update(nombre="IMG_0001.HEIC"),
    lambda d: d["archivo"].update(mime_origen="image/gif"),
])
@pytest.mark.parametrize("validador", VALIDADORES, ids=["2020-12", "draft-7"])
def test_galeria_exige_archivo_y_excluye_camara(validador, mutar):
    datos = galeria()
    mutar(datos)
    assert not validador.is_valid(datos)


def test_ingesta_reporte_lleva_copia_literal():
    ingesta = cargar("ingesta_reporte.v1")
    copia = {k: v for k, v in META.items() if k not in ("$schema", "$id")}
    assert ingesta["properties"]["metadatos_captura"] == copia
    assert "metadatos_captura" not in ingesta["required"]


def test_ingesta_reporte_acepta_metadatos_y_los_valida():
    ingesta = Draft202012Validator(cargar("ingesta_reporte.v1"))
    base = ejemplo("ingesta_reporte.v1")
    ingesta.validate(base)
    ingesta.validate({**base, "metadatos_captura": ejemplo("metadatos_captura.v1")})
    ingesta.validate({**base, "metadatos_captura": galeria()})
    malo = copy.deepcopy(ejemplo("metadatos_captura.v1"))
    malo["exif_escrito"]["gps_lat"] = 6.2442
    assert not ingesta.is_valid({**base, "metadatos_captura": malo})


@pytest.mark.parametrize("numero,valido", [
    ("QTP-2026-000123", True), ("QTP-26-000123", False), ("qtp-2026-000123", False),
    ("QTP-2026-0001234", False), ("", False),
])
def test_reporte_creado_numero_expediente_opcional(numero, valido):
    reporte = Draft202012Validator(cargar("reporte_creado.v1"))
    base = ejemplo("reporte_creado.v1")
    reporte.validate({k: v for k, v in base.items() if k != "numero_expediente"})
    assert reporte.is_valid({**base, "numero_expediente": numero}) is valido


def test_modelos_pydantic_generados():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import ValidationError
    from qtpillo_contratos import IngestaReporteV1, MetadatosCapturaV1, ReporteCreadoV1

    MetadatosCapturaV1.model_validate(ejemplo("metadatos_captura.v1"))
    MetadatosCapturaV1.model_validate(galeria())
    with pytest.raises(ValidationError) as exc:
        MetadatosCapturaV1.model_validate({**ejemplo("metadatos_captura.v1"), "via": "galeria"})
    assert "galeria" not in str(exc.value)
    IngestaReporteV1.model_validate({**ejemplo("ingesta_reporte.v1"), "metadatos_captura": galeria()})
    assert ReporteCreadoV1.model_validate(ejemplo("reporte_creado.v1")).numero_expediente == "QTP-2026-000123"
