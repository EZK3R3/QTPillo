"""`qtpillo_api.voz.fonetica.fonemizar`: reglas puntuales y los corpus dorados de espeak-ng `es-419` y `es`.

Cada valor esperado de los casos unitarios es la salida de espeak-ng 1.52.0 (con acentos y puntuación) para ese texto
y esa voz. Los corpus (`datos/voz_corpus_es419.json` y `datos/voz_corpus_es.json`, regenerados con
`services/api/herramientas/voz_referencia.py`) tienen las mismas 520 oraciones y 1500 palabras del producto; la
coincidencia se mide por palabra fonémica.

Umbrales fijados con los corpus actuales, iguales para las dos voces: el G2P coincide en el 100 % de las palabras
aisladas y en el 99,98 % de las palabras en oraciones (la única diferencia es «pseudónimo», que espeak lee con la p
deletreada):

| medida | umbral |
|---|---|
| coincidencia exacta por palabra (con acento secundario) | ≥ 99,5 % |
| coincidencia por palabra sin acento secundario | ≥ 99,7 % |
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from qtpillo_api.voz.fonetica import VOCES, fonemizar, fonemizar_palabra
from qtpillo_api.voz.normalizacion import normalizar

DATOS = Path(__file__).resolve().parent / "datos"
CORPUS = {"es-419": DATOS / "voz_corpus_es419.json", "es": DATOS / "voz_corpus_es.json"}
UMBRAL_CON_SECUNDARIO = 0.995
UMBRAL_SIN_SECUNDARIO = 0.997
SECUNDARIO = "ˌ"


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        ("hola mundo, ¿cómo estás?", "ˈola mˈundo, ¿kˈomo estˈas?"),
        ("la ciudad de medellín tiene tránsito pesado.", "la sjuðˈad ðe mˌeðejjˈin tjˈene tɾˈansito pesˈaðo."),
        (
            "llamar al guardia, pingüino, yo, lluvia, jirafa, gente, queso, guerra, perro, pero.",
            "ʝamˈaɾ al ɣwˈaɾðja, pˌiŋɡuˈino, ʝˈo, ʝˈuβja, xiɾˈafa, xˈɛnte, kˈeso, ɡˈera, pˈero, pˈeɾo.",
        ),
        ("un validador humano", "ˈum bˌaliðaðˈoɾ umˈano"),
        ("infracción", "ˌimfɾaksjˈon"),
        ("hoy", "ˈoɪ"),
        ("veintiséis", "bˌeɪntisˈeis"),
        ("ninguna", "niŋɡˈuna"),
        ("con cu te pillo reportas una infracción de tránsito.",
         "kon kˈu te pˈijjo repˈoɾtas ˈuna ˌimfɾaksjˈon de tɾˈansito."),
    ],
)
def test_ejemplos_de_referencia(texto: str, esperado: str) -> None:
    assert fonemizar(texto) == esperado


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        # Lenición y asimilación nasal entre palabras de un mismo tramo; la puntuación reinicia el contexto.
        ("es bueno", "ˈes βwˈeno"),
        ("bueno, bueno", "bwˈeno, bwˈeno"),
        ("el dedo", "el ðˈeðo"),
        ("el dueño", "el dwˈeɲo"),
        ("en paz", "em pˈas"),
        ("un gato", "ˈuŋ ɡˈato"),
        ("un kilo", "ˈuŋ kˈilo"),
        ("un juego", "ˈun xwˈeɣo"),
        ("en general", "eŋ xˌeneɾˈal"),
        ("sin miedo", "sin mjˈeðo"),
        ("con carro", "kon kˈaro"),
        ("en francia", "em fɾˈansja"),
        ("con fuerza", "kon fwˈeɾsa"),
        ("ningún vehículo", "niŋɡˈum beˈikulo"),
        # ll, y
        ("calle", "kˈajje"),
        ("la llama", "la ʝˈama"),
        ("con llave", "kon dʒˈaβe"),
        ("un yate", "ˈun dʒˈate"),
        ("mayo", "mˈaʝo"),
        ("inyección", "ˌiɲeksjˈon"),
        # Diptongos, hiatos bloqueados, ü y h entre vocales
        ("cuidado", "kwiðˈaðo"),
        ("ruido", "ruˈiðo"),
        ("luis", "luˈis"),
        ("cliente", "kliˈɛnte"),
        ("barrio", "bˈario"),
        ("calendario", "kˌalendˈaɾjo"),
        ("familia", "famˈilja"),
        ("evaluar", "ˌeβaluˈaɾ"),
        ("muy", "mˈuj"),
        ("bilingüe", "bˌiliŋɡˈue"),
        ("prohibir", "pɾˌoiβˈiɾ"),
        ("ahumado", "ˌaumˈaðo"),
        ("estadounidense", "ˌestaðˌowniðˈɛnse"),
        # Acento secundario antes y después del primario
        ("responsabilidad", "rˌesponsˌaβiliðˈad"),
        ("información", "ˌinfoɾmasjˈon"),
        ("construir", "kˌonstɾuˈiɾ"),
        ("fluorescente", "fluˌoɾesˈɛnte"),
        ("cláusula", "klˈausˌula"),
        ("rápidamente", "rˈapiðamˈente"),
        ("demente", "demˈɛnte"),
        # Palabras átonas y secundarias; la última del tramo se acentúa, salvo «y»
        ("de la", "de lˈa"),
        ("para el", "pˌaɾa ˈel"),
        ("pero no", "pˌeɾo nˈo"),
        ("entre", "ˈɛntɾe"),
        ("y", "i"),
        ("tú y yo", "tˈu i ʝˈo"),
        # Consonantes finales y en coda
        ("red", "rˈed"),
        ("la red es", "la rˈeð ˈes"),
        ("apto", "ˈapːto"),
        ("obtener", "ˌobtenˈeɾ"),
        ("admite", "admˈite"),
        ("digno", "dˈiɡno"),
        ("psicología", "sˌikoloxˈia"),
        ("gnomo", "nˈomo"),
        ("extranjero", "ˌekstɾaŋxˈeɾo"),
        ("examen", "eksˈamen"),
        ("xilófono", "silˈofono"),
        ("escena", "esˈena"),
        ("méxico", "mˈɛxiko"),
        ("ser", "sˈer"),
        ("¿qué? ¡sí!", "¿kˈe? ¡sˈi!"),
    ],
)
def test_reglas(texto: str, esperado: str) -> None:
    assert fonemizar(texto) == esperado


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        # Distinción: c+e/i y z → θ, también en «sc» y «xc»; ll → ʎ en cualquier posición; y, igual que es-419
        ("la ciudad de medellín tiene tránsito pesado.", "la θjuðˈad ðe mˌeðeʎˈin tjˈene tɾˈansito pesˈaðo."),
        ("infracción", "ˌimfɾakθjˈon"),
        ("voz alta", "bˈoθ ˈalta"),
        ("juzgado", "xuθɣˈaðo"),
        ("escena", "esθˈena"),
        ("excelente", "ˌeksθelˈɛnte"),
        ("con llave", "kon ʎˈaβe"),
        ("la llama", "la ʎˈama"),
        ("calle", "kˈaʎe"),
        ("conllevar", "kˌonʎeβˈaɾ"),
        ("un yate", "ˈun dʒˈate"),
        ("mayo", "mˈaʝo"),
        ("con cu te pillo", "kon kˈu te pˈiʎo"),
        ("subyacente", "sˌuβʝaθˈɛnte"),
    ],
)
def test_reglas_voz_es(texto: str, esperado: str) -> None:
    assert fonemizar(texto, "es") == esperado


def test_voz_no_soportada() -> None:
    with pytest.raises(ValueError, match="voz espeak no soportada"):
        fonemizar("hola", "en-us")
    assert VOCES == ("es-419", "es")


def test_entrada_no_normalizada_se_tolera() -> None:
    assert fonemizar("HOLA 123 Mundo") == "ˈola mˈundo"
    assert fonemizar("") == ""
    assert fonemizar("  ,  ") == ","
    assert fonemizar_palabra("de") == "dˈe"
    assert fonemizar_palabra("cielo", "es") == "θjˈelo"


def test_formato_una_palabra_por_palabra() -> None:
    texto = "la placa a be ce uno dos tres quedó registrada; el validador la revisará."
    for voz in VOCES:
        salida = fonemizar(texto, voz)
        assert len(salida.split()) == len(texto.split())
        assert "  " not in salida and salida == salida.strip()


def _corpus(voz: str) -> dict[str, list[dict[str, str]]]:
    return json.loads(CORPUS[voz].read_text(encoding="utf-8"))


def _coincidencia(pares: list[tuple[str, str]]) -> tuple[float, float, list[str]]:
    total = exactas = sin_secundario = 0
    diferencias: list[str] = []
    for referencia, propia in pares:
        r, p = referencia.split(), propia.split()
        total += len(r)
        if len(r) != len(p):
            diferencias.append(f"{referencia!r} ≠ {propia!r}")
            continue
        for a, b in zip(r, p, strict=True):
            exactas += a == b
            sin_secundario += a.replace(SECUNDARIO, "") == b.replace(SECUNDARIO, "")
            if a != b:
                diferencias.append(f"{a} ≠ {b}")
    return exactas / total, sin_secundario / total, diferencias


@pytest.mark.parametrize("voz", VOCES)
def test_corpus_tiene_la_forma_esperada(voz: str) -> None:
    corpus = _corpus(voz)
    assert corpus["voz"] == voz
    assert len(corpus["oraciones"]) >= 300
    assert len(corpus["palabras"]) >= 1000
    for par in corpus["oraciones"] + corpus["palabras"]:
        assert set(par) == {"texto", "fonemas_espeak"}
        assert normalizar(par["texto"]) == par["texto"], "el corpus guarda texto ya normalizado"


def test_los_corpus_tienen_los_mismos_textos() -> None:
    a, b = _corpus("es-419"), _corpus("es")
    for parte in ("oraciones", "palabras"):
        assert [x["texto"] for x in a[parte]] == [x["texto"] for x in b[parte]]


@pytest.mark.parametrize("voz", VOCES)
@pytest.mark.parametrize("conjunto", ["oraciones", "palabras"])
def test_corpus_dorado_supera_los_umbrales(voz: str, conjunto: str) -> None:
    pares = [(x["fonemas_espeak"], fonemizar(x["texto"], voz)) for x in _corpus(voz)[conjunto]]
    exacta, sin_secundario, diferencias = _coincidencia(pares)
    detalle = "; ".join(diferencias[:20])
    assert sin_secundario >= UMBRAL_SIN_SECUNDARIO, f"{voz} {conjunto}: {sin_secundario:.4f} sin secundario — {detalle}"
    assert exacta >= UMBRAL_CON_SECUNDARIO, f"{voz} {conjunto}: {exacta:.4f} con secundario — {detalle}"
