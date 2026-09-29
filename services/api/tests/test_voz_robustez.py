"""Entrada hostil contra la voz: sin excepciones, sin retroceso catastrófico y con expansión acotada.

- Tiempo por expresión regular: cada `re.Pattern` de `normalizacion`, `fonetica` y `piper` recorre cada texto hostil
  de 300 caracteres dentro de `PRESUPUESTO_SEGUNDOS` (mejor de cinco).
- Tiempo por función pública: `normalizar`, `fonemizar` (`es-419` y `es`), `dividir_frases`, `preparar`, `deletrear`,
  `cardinal` y `_pronunciable`, con el mismo presupuesto.
- Sin comprobación de linealidad por tiempo relativo: medido en una máquina compartida, el cociente entre 300 y 75
  caracteres de un mismo patrón varió hasta 3× entre corridas (de 4× a 14× en código lineal), así que no separa lo
  lineal (4×) de lo cuadrático (16×) sin falsos rojos. La linealidad la dan la construcción de las expresiones (sin
  cuantificadores anidados ambiguos; `_pronunciable` por programación dinámica) y el presupuesto absoluto.
- Fuzzing Unicode: 3000 textos aleatorios (semilla fija) con cifras de otras escrituras, superíndices, romanos,
  combinantes, emojis, bidi, controles y sustitutos sueltos. Ninguna excepción; salida válida, estable y acotada; IPA
  válida en las dos voces (alternas) y `preparar` en uno de cada cinco.
- Crecimiento sin pérdida: `len(normalizar(t)) <= FACTOR_EXPANSION * len(t) + 80` (factor del peor carácter
  medido: el romano ↇ, «cincuenta mil»); una corrida de un mismo símbolo se lee una vez; nada se recorta.

Los textos hostiles repiten cada carácter «interesante» (y pares de ellos) hasta 300 caracteres, el máximo de una frase
de la voz, e incluyen las corridas de vocales que terminan en consonante («A» × 28 + «Q», en sigla y en URL), el peor
caso de un silabeo con retroceso.
"""

from __future__ import annotations

import itertools
import json
import random
import re
import time
from collections.abc import Callable, Iterator

import pytest

from qtpillo_api.voz import fonetica, normalizacion, piper
from qtpillo_api.voz.fonetica import fonemizar
from qtpillo_api.voz.normalizacion import FACTOR_EXPANSION, HOLGURA_EXPANSION, cardinal, deletrear, normalizar
from qtpillo_api.voz.piper import cargar_config, dividir_frases, preparar

LARGO = 300
# Presupuesto por caso (mejor de cinco). Su propósito es detectar retroceso catastrófico o crecimiento superlineal, que
# se mide en segundos u órdenes de magnitud, no microrrendimiento: con 300 caracteres lo normal son milisegundos, y el
# margen absorbe runners de CI compartidos (2 vCPU) y la recolección de basura de una suite grande.
PRESUPUESTO_SEGUNDOS = 0.25
SALIDA_VALIDA = re.compile(r"^[a-zñáéíóúü ,.;:?!¿¡]*$")
IPA_VALIDO = re.compile(r"^[a-zɾʝʎʃʒðβɣɡŋɲɛɪʊθːˈˌ ,.;:?!¿¡]*$")

_UNICOS = list("aAQzZñÑáÁü1 0.,-/:;@*#%$¿?!()[]_`~+=&°×§|'\"\n\t") + [
    "•", "█", "…", "—", "²", "٣", "１", "𝟙", "Ⅷ", "ↇ", "½", "¾", "\u0301", "👍", "\u200d", "\ufe0f", "\u202e",
    "\u2066", "\x00", "\ud800", "가", "五", "\ue000", "\ufeff",
]
_PARES = list("aA1 .-/:@*•#%")


def _hostiles() -> list[str]:
    textos = []
    for c in _UNICOS:
        textos += [c * LARGO, c * (LARGO - 1) + "Q", c * (LARGO - 1) + "!", (c + " ") * (LARGO // 2)]
    for a, b in itertools.product(_PARES, repeat=2):
        textos.append((a + b) * (LARGO // 2))
    textos += [
        "A" * 28 + "Q", "a" * 299 + "q", "www." + "a" * 280 + "q.com", "https://" + "a/" * 146, "a@b.co " * 42,
        "a-" * 150, "a." * 150, "a.a@" * 75, "1." * 150, "1," * 150, "1 000" * 60, "1" + ".000" * 74, "9" * 300,
        "$999.999.999.999,99 " * 15, "29/09/2026 " * 27, "11:59 p. m. " * 25, "ABC123 " * 42, "C.02 " * 60,
        "**a " * 75, "```" * 100, "[a](b)" * 50, "# " * 150, "- " * 150, ",;:" * 100, ". " * 150, "¿¡" * 150,
        "aA" * 150, "AB " * 100, "ABCDEFGHIJ " * 27, "bcdfghjklmnpqrstvwxz" * 15, "e\u0300\u0301\u0302" * 75,
        "\u202e\u200f\u2066abc" * 50, "\U0001f468\u200d\U0001f469\u200d\U0001f467" * 60, "p. m. " * 50,
        "N.° " * 75, "1.º " * 75, "etc. " * 60, "Sr. Dr. " * 37, "km/h " * 60, "(" * 150 + ")" * 150,
        "aeiou" * 60, "qu" * 150, "llrr" * 75, "xcx" * 100, "ʎθ" * 150, "mente" * 60,
    ]
    return [t[:LARGO] for t in textos]


HOSTILES = _hostiles()


def _mejor_de_cinco(funcion: Callable[[], object]) -> float:
    mejor = float("inf")
    for _ in range(5):
        inicio = time.perf_counter()
        funcion()
        mejor = min(mejor, time.perf_counter() - inicio)
        if mejor < PRESUPUESTO_SEGUNDOS / 5:
            break
    return mejor


def _patrones() -> Iterator[tuple[str, re.Pattern[str]]]:
    for modulo in (normalizacion, fonetica, piper):
        for nombre, valor in vars(modulo).items():
            if isinstance(valor, re.Pattern):
                yield f"{modulo.__name__.rsplit('.', 1)[-1]}.{nombre}", valor
            elif isinstance(valor, tuple):
                for i, elemento in enumerate(valor):
                    if isinstance(elemento, tuple) and elemento and isinstance(elemento[0], re.Pattern):
                        yield f"{modulo.__name__.rsplit('.', 1)[-1]}.{nombre}[{i}]", elemento[0]


PATRONES = list(_patrones())


def test_se_recorren_todas_las_expresiones() -> None:
    assert len(PATRONES) > 80
    assert any(nombre.endswith("_LEXICO_ESPECIAL[0]") for nombre, _ in PATRONES)


@pytest.mark.parametrize(("nombre", "patron"), PATRONES, ids=[nombre for nombre, _ in PATRONES])
def test_regex_sin_retroceso_catastrofico(nombre: str, patron: re.Pattern[str]) -> None:
    peores = []
    for texto in HOSTILES:
        segundos = _mejor_de_cinco(lambda texto=texto: sum(1 for _ in patron.finditer(texto)))
        if segundos >= PRESUPUESTO_SEGUNDOS:
            peores.append((round(segundos * 1000, 1), texto[:30]))
    assert not peores, f"{nombre}: {peores[:5]}"


@pytest.fixture(scope="module")
def config_es(tmp_path_factory: pytest.TempPathFactory) -> piper.ConfigVoz:
    simbolos = ["_", "^", "$", " ", "!", ",", ".", ":", ";", "?", *"abdefhijklmnoprstuwxz", *"ðŋɛɡɣɪɲɾʃʊʎʒʝβˈˌːθ"]
    datos = {
        "audio": {"sample_rate": 16000, "quality": "x_low"},
        "espeak": {"voice": "es"},
        "phoneme_id_map": {s: [i] for i, s in enumerate(simbolos)},
    }
    ruta = tmp_path_factory.mktemp("voz") / "es_ES-prueba.onnx.json"
    ruta.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
    return cargar_config(ruta)


FUNCIONES: dict[str, Callable[..., object]] = {
    "normalizar": normalizar,
    "fonemizar_es419": lambda t: fonemizar(t, "es-419"),
    "fonemizar_es": lambda t: fonemizar(t, "es"),
    "fonemizar_normalizado": lambda t: fonemizar(normalizar(t), "es"),
    "dividir_frases": dividir_frases,
    "deletrear": deletrear,
    "pronunciable": normalizacion._pronunciable,
}


@pytest.mark.parametrize("nombre", sorted(FUNCIONES))
def test_funciones_publicas_en_el_peor_caso(nombre: str) -> None:
    funcion = FUNCIONES[nombre]
    peores = []
    for texto in HOSTILES:
        segundos = _mejor_de_cinco(lambda texto=texto: funcion(texto))
        if segundos >= PRESUPUESTO_SEGUNDOS:
            peores.append((round(segundos * 1000, 1), texto[:30]))
    assert not peores, f"{nombre}: {peores[:5]}"


def test_preparar_y_cardinal_en_el_peor_caso(config_es: piper.ConfigVoz) -> None:
    peores = []
    for texto in HOSTILES:
        segundos = _mejor_de_cinco(lambda texto=texto: preparar(texto, config_es))
        if segundos >= PRESUPUESTO_SEGUNDOS:
            peores.append((round(segundos * 1000, 1), texto[:30]))
    assert not peores, peores[:5]
    for numero in (0, 10**15 - 1, 10**19, 10**20, 10**300):
        assert _mejor_de_cinco(lambda numero=numero: cardinal(numero)) < PRESUPUESTO_SEGUNDOS


_ALFABETOS = [
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,;:?!¿¡-/@#%$&*()[]_`'\"\n\t+=",
    "áéíóúüñÁÉÍÓÚÜÑàèçãõö",
    "٠١٢٣٤٥٦٧٨٩०१२０１２９",
    "⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃①②③⑩⑳ⅠⅡⅢⅣⅧⅫⅰⅹↈ½⅓¼¾⅕",
    "\U0001d7ce\U0001d7cf\U0001d7d0\U0001d7ec\U0001d7ff",
    "\u0300\u0301\u0302\u0303\u0308\u0327\u0331\u20dd",
    "👍😀🚗🇨🇴\U0001f468\u200d\U0001f469\ufe0f\u20e3\U0001f3fb",
    "\u200b\u200c\u200d\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\ufeff\xad",
    "\ud800\U0010fc00\udfff",
    "\x00\x01\x07\x1b\x7f\x85\x9f",
    "漢字五十가나다ابتثअआइ",
    "&@+=#%§°×—–•·→←|›‹»«…*●█■€£¥©®™",
    "\ue000\uf8ff\ufffe\uffff\U0010ffff",
]
_PIEZAS = [
    "QTPillo", "C.02", "ABC123", "ABC•••", "29/09/2026", "14:30", "8:05 a. m.", "http://", "https://www.", "@",
    ".com", "$", "1.200.000", "3,5", "SHA-256", "p. m.", "N.°", "1.º", "Ley 1581 de 2012", "601 665 1304", "**",
    "## ", "- ", "[a](b)", "km/h", "m²", "Ⅷ", "ↇ", "½", "¾", "etc.", "MinTIC", "PDF", "k", "-4", "007", "10-20", "%",
]


def _texto_aleatorio(azar: random.Random) -> str:
    partes = []
    for _ in range(azar.randint(0, 24)):
        if azar.random() < 0.25:
            partes.append(azar.choice(_PIEZAS))
        else:
            alfabeto = azar.choice(_ALFABETOS)
            partes.append("".join(azar.choice(alfabeto) for _ in range(azar.randint(1, 8))))
        partes.append(azar.choice(["", " ", " ", "  "]))
    return "".join(partes)


def test_fuzzing_unicode_sin_excepciones_ni_salidas_invalidas(config_es: piper.ConfigVoz) -> None:
    azar = random.Random(20260929)
    ids_validos = {i for ids in config_es.mapa.values() for i in ids}
    for caso in range(3000):
        texto = _texto_aleatorio(azar)
        salida = normalizar(texto)
        assert SALIDA_VALIDA.match(salida), (texto, salida)
        assert len(salida) <= FACTOR_EXPANSION * len(texto) + HOLGURA_EXPANSION, (texto, salida)
        assert normalizar(salida) == salida, (texto, salida)
        voz = fonetica.VOCES[caso % 2]
        assert IPA_VALIDO.match(fonemizar(salida, voz)), (texto, salida, voz)
        if caso % 5 == 0:
            for frase in preparar(texto, config_es):
                assert len(frase.texto) <= piper.MAXIMO_FRASE
                assert set(frase.ids) <= ids_validos


@pytest.mark.parametrize(
    "texto",
    ["%" * 300, "@ " * 150, "&" * 300, "=" * 300, "§" * 300, "¾" * 300, "!?" * 150, "¡¡¿¿" * 75, "—" * 300],
)
def test_corridas_de_un_mismo_simbolo_se_leen_una_vez(texto: str) -> None:
    assert len(normalizar(texto)) <= 12


@pytest.mark.parametrize("texto", HOSTILES)
def test_crecimiento_acotado(texto: str) -> None:
    assert len(normalizar(texto)) <= FACTOR_EXPANSION * len(texto) + HOLGURA_EXPANSION


def test_crecimiento_de_casos_conocidos_sin_perdida() -> None:
    assert normalizar("9" * 300) == " ".join(["nueve"] * 300)
    consonantes = "bcdfghjklmnpqrstvwxz"
    assert normalizar(consonantes * 15) == " ".join([deletrear(consonantes)] * 15)
    assert normalizar("%&@" * 3) == "por ciento y arroba por ciento y arroba por ciento y arroba"
    assert normalizar("A" * 28 + "Q") == deletrear("A" * 28 + "Q")
    peor = "ↇ" * 300  # romano 50 000: el carácter que más expande («cincuenta mil»)
    assert len(normalizar(peor)) <= FACTOR_EXPANSION * len(peor) + HOLGURA_EXPANSION
