"""`qtpillo_api.voz.piper`: configuración del modelo, ids de fonemas, división en frases y `preparar`.

La configuración es sintética (mismo orden de los primeros símbolos que Piper: `_` 0, `^` 1, `$` 2, espacio 3): ningún
archivo del modelo entra en el repositorio. Incluye la guarda de licencias: ningún módulo de `qtpillo_api.voz` importa
espeak-ng ni phonemizer (GPL-3).
"""

from __future__ import annotations

import ast
import dataclasses
import json
from pathlib import Path

import pytest

from qtpillo_api.voz import piper
from qtpillo_api.voz.piper import (
    VOCES_ESPEAK,
    ConfigVoz,
    ErrorConfigVoz,
    FrasePreparada,
    cargar_config,
    dividir_frases,
    ids_fonemas,
    preparar,
)

SIMBOLOS = ["_", "^", "$", " ", "!", ",", ".", ":", ";", "?", *"abdefhijklmnoprstuwxz", *"ðŋɛɡɣɪɲɾʃʊʎʒʝβˈˌːθ"]
MAPA = {simbolo: [i] for i, simbolo in enumerate(SIMBOLOS)}
PAQUETE_VOZ = Path(piper.__file__).resolve().parent


def _datos(**cambios: object) -> dict[str, object]:
    datos: dict[str, object] = {
        "audio": {"sample_rate": 22050, "quality": "medium"},
        "espeak": {"voice": "es-419"},
        "inference": {"noise_scale": 0.667, "length_scale": 1, "noise_w": 0.8},
        "phoneme_type": "espeak",
        "phoneme_id_map": MAPA,
        "language": {"code": "es_MX"},
        "dataset": "prueba",
    }
    datos.update(cambios)
    return datos


def _escribir(ruta: Path, datos: object) -> Path:
    ruta.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
    return ruta


@pytest.fixture
def config(tmp_path: Path) -> ConfigVoz:
    return cargar_config(_escribir(tmp_path / "es_MX-prueba-medium.onnx.json", _datos()))


def test_cargar_config(config: ConfigVoz) -> None:
    assert config.sample_rate == 22050
    assert (config.noise_scale, config.length_scale, config.noise_w) == (0.667, 1.0, 0.8)
    assert config.voz_espeak == "es-419"
    assert config.nombre == "es_MX-prueba-medium"
    assert config.mapa["^"] == (1,) and config.mapa["ˈ"] == (SIMBOLOS.index("ˈ"),)
    with pytest.raises(TypeError):
        config.mapa["x"] = (99,)  # type: ignore[index]
    with pytest.raises(dataclasses.FrozenInstanceError):
        config.sample_rate = 16000  # type: ignore[misc]


def test_cargar_config_escalas_por_defecto_y_nombre_del_archivo(tmp_path: Path) -> None:
    datos = _datos()
    for clave in ("inference", "language", "dataset"):
        datos.pop(clave)
    config = cargar_config(_escribir(tmp_path / "voz-prueba.onnx.json", datos))
    assert (config.noise_scale, config.length_scale, config.noise_w) == (0.667, 1.0, 0.8)
    assert config.nombre == "voz-prueba"


@pytest.mark.parametrize(
    ("datos", "mensaje"),
    [
        (_datos(phoneme_id_map={k: v for k, v in MAPA.items() if k != "^"}), "'^'"),
        (_datos(phoneme_id_map={k: v for k, v in MAPA.items() if k not in "$_"}), "'$', '_'"),
        (_datos(phoneme_id_map={}), "phoneme_id_map"),
        (_datos(phoneme_id_map={**MAPA, "a": [-1]}), "phoneme_id_map['a']"),
        (_datos(phoneme_id_map={**MAPA, "a": []}), "phoneme_id_map['a']"),
        (_datos(phoneme_id_map={**MAPA, "a": ["1"]}), "phoneme_id_map['a']"),
        (_datos(audio={"sample_rate": 0}), "audio.sample_rate"),
        (_datos(audio={"sample_rate": 22050.5}), "audio.sample_rate"),
        (_datos(audio=None), "audio"),
        (_datos(inference={"noise_scale": "alto"}), "inference.noise_scale"),
        (_datos(inference={"length_scale": -1}), "inference.length_scale"),
        (_datos(espeak={"voice": "es-es"}), "espeak.voice"),
        (_datos(espeak={"voice": "en-us"}), "espeak.voice"),
        (_datos(espeak=None), "espeak.voice"),
        (_datos(phoneme_type="text"), "phoneme_type"),
        ([1, 2, 3], "objeto JSON"),
    ],
)
def test_cargar_config_invalida(tmp_path: Path, datos: object, mensaje: str) -> None:
    with pytest.raises(ErrorConfigVoz) as error:
        cargar_config(_escribir(tmp_path / "voz.onnx.json", datos))
    assert mensaje in str(error.value)


def test_cargar_config_archivo_ilegible(tmp_path: Path) -> None:
    with pytest.raises(ErrorConfigVoz, match="no se pudo leer"):
        cargar_config(tmp_path / "no-existe.onnx.json")
    roto = tmp_path / "roto.onnx.json"
    roto.write_text("{no es json", encoding="utf-8")
    with pytest.raises(ErrorConfigVoz, match="JSON válido"):
        cargar_config(roto)


def test_ids_fonemas(config: ConfigVoz) -> None:
    ida = MAPA["a"][0]
    idb = MAPA["b"][0]
    assert ids_fonemas("ab", config) == [1, 0, ida, 0, idb, 0, 2]
    assert ids_fonemas("", config) == [1, 0, 2]
    assert ids_fonemas("¿a?", config) == [1, 0, ida, 0, MAPA["?"][0], 0, 2]
    assert ids_fonemas("é", config) == [1, 0, MAPA["e"][0], 0, 2], "NFD: la tilde combinante no está en el mapa"


def test_ids_fonemas_con_varios_ids_por_simbolo(tmp_path: Path) -> None:
    config = cargar_config(_escribir(tmp_path / "v.onnx.json", _datos(phoneme_id_map={**MAPA, "a": [7, 8]})))
    assert ids_fonemas("a", config) == [1, 0, 7, 8, 0, 2]


def test_dividir_frases_por_oraciones() -> None:
    assert dividir_frases("hola. ¿qué tal? ¡bien! fin") == ["hola.", "¿qué tal?", "¡bien!", "fin"]
    assert dividir_frases("") == []
    assert dividir_frases("   \n ") == []


def test_dividir_frases_largas_por_comas_y_palabras() -> None:
    oracion = "uno dos tres, cuatro cinco seis, siete ocho nueve diez once doce trece catorce quince dieciséis."
    frases = dividir_frases(oracion, maximo=30)
    assert all(len(f) <= 30 for f in frases)
    assert " ".join(frases) == oracion
    assert frases[:2] == ["uno dos tres,", "cuatro cinco seis,"]
    assert dividir_frases("a" * 25, maximo=10) == ["a" * 10, "a" * 10, "a" * 5]
    with pytest.raises(ValueError):
        dividir_frases("hola", maximo=0)


def test_cargar_config_voz_es_y_preparar_con_distincion(tmp_path: Path) -> None:
    datos = _datos(espeak={"voice": "es"}, language={"code": "es_ES"}, dataset="carlfm",
                   audio={"sample_rate": 16000, "quality": "x_low"})
    config = cargar_config(_escribir(tmp_path / "es_ES-carlfm-x_low.onnx.json", datos))
    assert (config.voz_espeak, config.nombre, config.sample_rate) == ("es", "es_ES-carlfm-x_low", 16000)
    assert VOCES_ESPEAK == ("es-419", "es")
    frases = preparar("La calle del centro.", config)
    assert [f.fonemas for f in frases] == ["la kˈaʎe ðel θˈɛntɾo."]
    assert frases[0].ids == tuple(ids_fonemas("la kˈaʎe ðel θˈɛntɾo.", config))


def test_preparar(config: ConfigVoz) -> None:
    frases = preparar("Hola mundo. ¿Cómo estás?", config)
    assert frases == [
        FrasePreparada("hola mundo.", "ˈola mˈundo.", tuple(ids_fonemas("ˈola mˈundo.", config))),
        FrasePreparada("¿cómo estás?", "¿kˈomo estˈas?", tuple(ids_fonemas("¿kˈomo estˈas?", config))),
    ]
    assert frases[0].ids[:2] == (1, 0) and frases[0].ids[-1] == 2


def test_preparar_normaliza_y_omite_frases_vacias(config: ConfigVoz) -> None:
    assert preparar("", config) == []
    assert preparar("👍 … !!!", config) == []
    frases = preparar("Tu reporte llegó el 29/09/2026. 👍", config)
    assert [f.texto for f in frases] == ["tu reporte llegó el veintinueve de septiembre de dos mil veintiséis."]


def test_preparar_parte_textos_largos(config: ConfigVoz) -> None:
    texto = ", ".join(["la persona que valida revisa la evidencia con cuidado"] * 20) + "."
    frases = preparar(texto, config)
    assert len(frases) > 1
    assert all(len(f.texto) <= piper.MAXIMO_FRASE for f in frases)


def test_ningun_modulo_de_voz_importa_espeak_ni_phonemizer() -> None:
    prohibidos = ("phonemizer", "espeak", "espeakng", "espeakng_loader", "piper_phonemize")
    for archivo in PAQUETE_VOZ.glob("*.py"):
        arbol = ast.parse(archivo.read_text(encoding="utf-8"))
        for nodo in ast.walk(arbol):
            nombres = []
            if isinstance(nodo, ast.Import):
                nombres = [alias.name for alias in nodo.names]
            elif isinstance(nodo, ast.ImportFrom) and nodo.module:
                nombres = [nodo.module]
            for nombre in nombres:
                assert not nombre.split(".")[0].startswith(prohibidos), f"{archivo.name} importa {nombre}"
