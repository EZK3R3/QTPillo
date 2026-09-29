"""DA-74 — `herramientas/descargar_voz.py`: manifiesto fijado a la revisión, idempotencia, `.tmp` verificado, lectura
acotada y códigos de salida.

La descarga se inyecta: ninguna prueba toca la red.
"""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import sys
import urllib.error
from pathlib import Path

import pytest

RAIZ_API = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("descargar_voz", RAIZ_API / "herramientas" / "descargar_voz.py")
assert _spec is not None and _spec.loader is not None
dv = importlib.util.module_from_spec(_spec)
sys.modules.setdefault("descargar_voz", dv)
_spec.loader.exec_module(dv)

REVISION = "c10ece1aade47bb51c153c893d14e5bf8e5b7117"
MODELO = b"pesos-onnx-de-prueba" * 10
CONFIG = b'{"audio": {"sample_rate": 22050}}'


def sha(datos: bytes) -> str:
    return hashlib.sha256(datos).hexdigest()


def manifiesto(carpeta: Path, **cambios: object) -> Path:
    base = f"https://huggingface.co/rhasspy/piper-voices/resolve/{REVISION}/es/es_ES/carlfm/x_low"
    datos = {
        "nombre": "es_ES-carlfm-x_low",
        "revision": REVISION,
        "licencia": "MIT (rhasspy/piper-voices) · dataset de dominio publico",
        "fuente_licencia": ["model card"],
        "linaje": "Entrenada desde cero.",
        "archivos": [
            {"url": f"{base}/es_ES-carlfm-x_low.onnx", "sha256": sha(MODELO), "bytes": len(MODELO),
             "destino": "es_ES-carlfm-x_low.onnx"},
            {"url": f"{base}/es_ES-carlfm-x_low.onnx.json", "sha256": sha(CONFIG), "bytes": len(CONFIG),
             "destino": "es_ES-carlfm-x_low.onnx.json"},
        ],
        **cambios,
    }
    ruta = carpeta / "voz.manifiesto.json"
    ruta.write_text(json.dumps(datos), encoding="utf-8")
    return ruta


class Descargas:
    """Descarga inyectada: escribe el contenido de cada URL (o falla) y cuenta las llamadas."""

    def __init__(self, contenidos: dict[str, bytes] | None = None, fallo: Exception | None = None) -> None:
        self.contenidos = contenidos if contenidos is not None else {".onnx": MODELO, ".onnx.json": CONFIG}
        self.fallo = fallo
        self.urls: list[str] = []
        self.maximos: list[int] = []

    def __call__(self, url: str, destino: Path, maximo: int) -> None:
        self.urls.append(url)
        self.maximos.append(maximo)
        assert destino.name.endswith(".tmp"), "la descarga siempre va a un temporal"
        if self.fallo is not None:
            destino.write_bytes(b"a medias")
            raise self.fallo
        sufijo = ".onnx.json" if url.endswith(".onnx.json") else ".onnx"
        destino.write_bytes(self.contenidos[sufijo])


def correr(tmp_path: Path, descargas: Descargas, *extra: str, entorno: dict[str, str] | None = None) -> int:
    destino = tmp_path / "voz"
    return dv.main(["--manifiesto", str(manifiesto(tmp_path)), "--destino", str(destino), *extra],
                   descargar=descargas, entorno=entorno or {})


def test_el_manifiesto_real_fija_la_revision_los_sha256_y_el_linaje() -> None:
    archivos = dv.leer_manifiesto()
    assert [a.destino for a in archivos] == ["es_ES-carlfm-x_low.onnx", "es_ES-carlfm-x_low.onnx.json"]
    assert all(a.url.startswith("https://huggingface.co/rhasspy/piper-voices/resolve/" + REVISION) for a in archivos)
    assert (archivos[0].sha256, archivos[0].bytes) == (
        "d69677323a907cd4963f42b29c20a98b5d6bfa7f3e64df339915e4650c00d125", 28_130_791)
    assert (archivos[1].sha256, archivos[1].bytes) == (
        "d9bdfa9ff01eb2bc9e62e7d2593939d1e4c4d8eb7cf75f972731539d12399966", 4_159)
    datos = json.loads(dv.MANIFIESTO.read_text(encoding="utf-8"))
    assert datos["licencia_confirmada"] is True and "desde cero" in datos["linaje"]
    assert any("carlfm/x_low/MODEL_CARD" in fuente and "Trained from scratch" in fuente for fuente in datos["fuente_licencia"])
    texto = dv.MANIFIESTO.read_text(encoding="utf-8").lower()
    assert "es_mx-ald" not in texto and "lessac" not in texto and "davefx" not in texto


def test_descarga_verifica_y_renombra_y_la_segunda_vez_no_baja_nada(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    descargas = Descargas()
    assert correr(tmp_path, descargas) == 0
    carpeta = tmp_path / "voz"
    assert (carpeta / "es_ES-carlfm-x_low.onnx").read_bytes() == MODELO
    assert (carpeta / "es_ES-carlfm-x_low.onnx.json").read_bytes() == CONFIG
    assert not list(carpeta.glob("*.tmp")) and len(descargas.urls) == 2
    assert descargas.maximos == [len(MODELO), len(CONFIG)], "cada descarga se acota a los bytes del manifiesto"
    assert "voz lista" in capsys.readouterr().out
    assert correr(tmp_path, descargas) == 0
    assert len(descargas.urls) == 2, "idempotente: con el SHA-256 correcto no descarga"
    assert "presente y verificado" in capsys.readouterr().out


def test_un_archivo_previo_distinto_se_reemplaza(tmp_path: Path) -> None:
    carpeta = tmp_path / "voz"
    carpeta.mkdir()
    (carpeta / "es_ES-carlfm-x_low.onnx").write_bytes(b"otro modelo")
    assert correr(tmp_path, Descargas()) == 0
    assert (carpeta / "es_ES-carlfm-x_low.onnx").read_bytes() == MODELO


@pytest.mark.parametrize(
    ("contenidos", "estado"),
    [({".onnx": b"x" * len(MODELO), ".onnx.json": CONFIG}, "hash_distinto"),
     ({".onnx": MODELO[:-1], ".onnx.json": CONFIG}, "tamano_distinto")],
)
def test_otra_huella_o_tamano_no_se_instala_y_borra_el_previo(tmp_path: Path, contenidos, estado, capsys) -> None:  # noqa: ANN001
    carpeta = tmp_path / "voz"
    carpeta.mkdir()
    (carpeta / "es_ES-carlfm-x_low.onnx").write_bytes(b"previo sin verificar")
    assert correr(tmp_path, Descargas(contenidos)) == 0, "sin --obligatoria solo avisa"
    assert not (carpeta / "es_ES-carlfm-x_low.onnx").exists() and not list(carpeta.glob("*.tmp"))
    assert (carpeta / "es_ES-carlfm-x_low.onnx.json").is_file()
    err = capsys.readouterr().err
    assert ("SHA-256" if estado == "hash_distinto" else "bytes") in err and "AVISO" in err and "disponible false" in err


def test_sin_red_avisa_y_con_obligatoria_sale_con_1(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    fallo = urllib.error.URLError("sin conexion")
    assert correr(tmp_path, Descargas(fallo=fallo)) == 0
    assert not list((tmp_path / "voz").glob("*"))
    assert "AVISO" in capsys.readouterr().err
    assert correr(tmp_path, Descargas(fallo=fallo), "--obligatoria") == 1
    err = capsys.readouterr().err
    assert "ERROR" in err and "huggingface.co" in err
    assert correr(tmp_path, Descargas(fallo=fallo), entorno={"QTPILLO_VOZ_OBLIGATORIA": "1"}) == 1
    assert correr(tmp_path, Descargas(fallo=OSError("disco lleno")), entorno={"QTPILLO_VOZ_OBLIGATORIA": "0"}) == 0


@pytest.mark.parametrize(
    ("cambio", "mensaje"),
    [
        ({"revision": ""}, "faltan revision"),
        ({"linaje": ""}, "faltan linaje"),
        ({"archivos": [{"url": "http://huggingface.co/x/" + REVISION + "/a.onnx", "sha256": "0" * 64, "bytes": 1,
                        "destino": "a.onnx"}]}, "https://"),
        ({"archivos": [{"url": "https://huggingface.co/x/main/a.onnx", "sha256": "0" * 64, "bytes": 1,
                        "destino": "a.onnx"}]}, "revision"),
        ({"archivos": [{"url": f"https://h/{REVISION}/a", "sha256": "ABC", "bytes": 1, "destino": "a.onnx"}]}, "sha256"),
        ({"archivos": [{"url": f"https://h/{REVISION}/a", "sha256": "0" * 64, "bytes": 0, "destino": "a.onnx"}]}, "bytes"),
        ({"archivos": [{"url": f"https://h/{REVISION}/a", "sha256": "0" * 64, "bytes": True, "destino": "a.onnx"}]}, "bytes"),
        ({"archivos": [{"url": f"https://h/{REVISION}/a", "sha256": "0" * 64, "bytes": 1, "destino": "../a.onnx"}]},
         "destino"),
    ],
)
def test_un_manifiesto_invalido_sale_con_2(tmp_path: Path, cambio, mensaje, capsys) -> None:  # noqa: ANN001
    ruta = manifiesto(tmp_path, **cambio)
    with pytest.raises(dv.ErrorManifiesto, match=mensaje):
        dv.leer_manifiesto(ruta)
    assert dv.main(["--manifiesto", str(ruta), "--destino", str(tmp_path / "voz")], descargar=Descargas(), entorno={}) == 2
    assert "manifiesto invalido" in capsys.readouterr().err


def test_la_redireccion_fuera_de_https_se_rechaza() -> None:
    manejador = dv._SoloHttps()
    with pytest.raises(urllib.error.URLError):
        manejador.redirect_request(None, None, 302, "Found", {}, "http://cdn.example.test/modelo.onnx")


def test_sha256_archivo(tmp_path: Path) -> None:
    ruta = tmp_path / "a.bin"
    assert dv.sha256_archivo(ruta) is None
    ruta.write_bytes(b"abc")
    assert dv.sha256_archivo(ruta) == sha(b"abc")


def test_la_copia_lee_como_mucho_bytes_mas_uno_y_aborta_si_se_pasa() -> None:
    class Origen(io.BytesIO):
        leidos = 0

        def read(self, n: int = -1) -> bytes:  # noqa: D401
            bloque = super().read(n)
            Origen.leidos += len(bloque)
            return bloque

    salida = io.BytesIO()
    assert dv.copiar_acotado(io.BytesIO(b"x" * 10), salida, 10) == 10 and salida.getvalue() == b"x" * 10
    salida = io.BytesIO()
    with pytest.raises(dv.DescargaDemasiadoGrande):
        dv.copiar_acotado(Origen(b"x" * (5 * dv.BLOQUE)), salida, 10)
    assert Origen.leidos == 11 and len(salida.getvalue()) <= 10


def test_una_descarga_mas_grande_que_el_manifiesto_no_se_instala(tmp_path: Path, capsys) -> None:  # noqa: ANN001
    def enorme(url: str, destino: Path, maximo: int) -> None:
        with destino.open("wb") as salida:
            dv.copiar_acotado(io.BytesIO(b"x" * (maximo + 1000)), salida, maximo)

    assert correr(tmp_path, enorme) == 0
    assert not list((tmp_path / "voz").glob("*.onnx*")) and "supera" in capsys.readouterr().err
