"""Texto normalizado → fonemas IPA con la convención de espeak-ng (`fonemizar`), en Python puro, voces `es` y `es-419`.

Los modelos Piper se entrenan con la salida de espeak-ng de su voz (`espeak.voice` del `.onnx.json`); este G2P la
reproduce para que el modelo suene igual sin depender de espeak (GPL-3). Las reglas se derivaron observando la salida
de espeak como caja negra sobre los corpus dorados (`services/api/tests/datos/voz_corpus_es419.json` y
`voz_corpus_es.json`) y sobre listas de prueba, sin copiar sus tablas ni su diccionario.

Las dos voces comparten todas las reglas salvo dos: `es` (castellano) distingue c+e/i/y y z como θ (también en «sc»:
escena → esθˈena) y lee toda «ll» como ʎ (llave, calle, con llave → kon ʎˈaβe); `es-419` sesea (s, y «sc» es una sola
s) y lee «ll» como ʝ inicial (dʒ tras n), jj interna y ʎ final.

Formato: una palabra fonémica por palabra de entrada, separadas por un espacio; la puntuación `, . ; : ? ! ¿ ¡` queda
pegada donde estaba. La marca de acento (`ˈ` primario, `ˌ` secundario) va justo antes de la vocal núcleo. Cualquier
otro carácter se ignora; nada lanza con un `str`.

Consonantes (la tabla describe `es-419`; el párrafo de las voces dice qué cambia en `es`, la voz del producto):

| grafía | fonema | nota |
|---|---|---|
| c+e/i/y, z, s, sc+e/i | s | seseo; «sc» ante e/i es una sola s (escena) |
| c, k, qu+e/i, ck | k | «qu» ante a/o es /kw/ (quórum) |
| g+e/i, j | x | |
| ch, sh, ñ, ny+vocal, ph | tʃ, ʃ, ɲ, ɲ, f | «sh» es s+h muda tras los prefijos des-, tras- (deshacer) |
| h | — | muda; entre vocales impide el diptongo (a-hu-mado, pro-hi-bir) |
| x | ks | s a comienzo de palabra |
| ps-, gn- iniciales | s, n | psicología, gnomo |
| pt | pːt | la p se alarga ante t (apto, septiembre) |
| r | r, ɾ | r a comienzo de palabra, tras n, l, s y en «rr»; ɾ en el resto |
| ll | ʝ, jj, ʎ | ʝ a comienzo de palabra (dʒ tras una palabra acabada en n); jj dentro; ʎ al final |
| y + vocal | ʝ | dʒ tras n |
| ng final | ŋ | ranking, ping |
| b, v / d / g | b β / d ð / ɡ ɣ | oclusiva según la tabla de abajo; fricativa en el resto |
| n | n, m, ŋ | m ante b, v, p y f+r/l; ŋ ante las letras g, k (aun entre palabras) y ante j en la palabra |

b, d y g son oclusivas tras pausa, tras nasal y al final de la palabra (o ante una s final) salvo si la palabra
siguiente empieza por vocal (red → rˈed, red es → rˈeð ˈes); además, b ante t, m, b, d, n, k, p; d ante t, m, n, k, p
y ante la letra g; d inicial ante /w/ (dueño); g ante n, m y g.

Vocales: i, u átonas junto a otra vocal forman diptongo (j, w crecientes; ɪ, ʊ decrecientes tras a, e; «ou» es /ow/;
tras vocal con tilde la semivocal se escribe i, u; «uy» final es /uj/). La i creciente tras rr, ll, o tras r o l
iniciales o precedidas de consonante, y la u creciente tras cualquier r o l, suenan como vocal (cli-ente, ba-rri-o,
cru-el, eva-lu-ar) pero el acento se calcula como si fueran diptongo (Luis → luˈis) y nunca llevan secundario. La ü es
siempre vocal plena (pin-gu-i-no). «ii» es /ji/ y «uu» es /uu/. La «e» sin tilde con acento primario ante n+consonante
es ɛ (gente → xˈɛnte, entre → ˈɛntɾe al final del tramo), salvo ante «ns» final y en el sufijo «-mente».

Acento: la tilde manda; si no hay, llana si la palabra acaba en vocal, en «y» tras consonante, en n tras vocal, en s
tras vocal, n, m o «ng», en m tras vocal o en «ng»; aguda en el resto («ts», «ds», «ys», r, l, d, z, x…). El
secundario se reparte desde la primera sílaba en sílabas alternas hasta el primario, saltando las vocales de hiato
bloqueado, y se retira de la sílaba inmediatamente anterior al primario; tras el primario cae en las sílabas pares
salvo la última (dígamelo → dˈiɣamˌelo). «-mente» tras una base de dos sílabas o más lleva dos primarios
(rápidamente); «demente» no. `ATONAS` no llevan acento y `SECUNDARIAS` llevan `ˌ`; la última palabra de cada tramo, si
es átona o secundaria, recibe el primario (salvo «y», que nunca se acentúa). El contexto (lenición, asimilación nasal,
ll/y iniciales) cruza las palabras de un tramo; la puntuación lo reinicia.

Diferencias conocidas con espeak: espeak trae un diccionario propio (extranjerismos ingleses, siglas, algunas palabras
como «ser» → sˈer) del que `EXCEPCIONES` solo recoge lo observado en el corpus del producto; el resto sigue las reglas
generales. Los préstamos ingleses se resuelven mejor en `normalizacion.LEXICO` (se reescriben a su lectura hispana)
que aquí. La prueba del corpus fija los umbrales de coincidencia.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache

__all__ = ["ATONAS", "EXCEPCIONES", "SECUNDARIAS", "VOCES", "fonemizar", "fonemizar_palabra"]

VOCES = ("es-419", "es")
PRIMARIO = "ˈ"
SECUNDARIO = "ˌ"
PUNTUACION = ",.;:?!¿¡"
_VOCALES = "aeiouáéíóúü"
_TILDES = {"á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ü": "u"}
_NASALES = frozenset({"m", "n", "ŋ", "ɲ"})

# Sin acento dentro del tramo; al final de un tramo (o solas) se acentúan, salvo «y», que nunca se acentúa.
ATONAS = frozenset(
    "a al de del el la lo los las le les me te se nos os mi mis tu tus su sus en con por sin tras que y e o u si "
    "quien".split()
)
# Acento secundario dentro del tramo; primario al final de un tramo (o solas).
SECUNDARIAS = frozenset(
    "pero para como cuando donde desde hasta sobre entre porque aunque mientras hacia ante bajo quienes "
    "nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras".split()
)
# Pronunciación de diccionario de espeak observada en el corpus; el resto sigue las reglas generales.
EXCEPCIONES: dict[str, str] = {
    "méxico": "mˈɛxiko",
    "ser": "sˈer",
}
_B_OCLUSIVA = frozenset({"t", "m", "B", "D", "N", "k", "p"})
_D_OCLUSIVA = frozenset({"t", "m", "N", "k", "p", "D"})
_MARCA_PRIMARIA = {"tonica": PRIMARIO, "acentuada": PRIMARIO, "secundaria": SECUNDARIO}


@dataclass
class _Seg:
    """Consonante (`fon`: fonema o archifonema B D G L Y R N) o vocal (`base`: a e i o u); `letra` es la grafía."""

    fon: str
    letra: str = ""
    vocal: bool = False
    base: str = ""
    tilde: bool = False
    dieresis: bool = False
    tras_h: bool = False
    y_final: bool = False
    glide: str = ""  # "", "creciente" o "decreciente"
    bloqueada: bool = False  # i/u creciente que suena vocal (cli-ente) y acentúa como diptongo
    acento: str = ""  # marca fija (EXCEPCIONES) o "mente"


@dataclass
class _Palabra:
    texto: str
    segs: list[_Seg] = field(default_factory=list)
    tipo: str = "tonica"  # tonica, atona, secundaria, fija (EXCEPCIONES) o acentuada (átona que cierra el tramo)
    primario: int | None = None  # índice en `segs` de la vocal núcleo acentuada
    secundarios: list[int] = field(default_factory=list)
    sufijo_mente: _Palabra | None = None


def _segmentar(palabra: str, voz: str = "es-419") -> list[_Seg]:
    segs: list[_Seg] = []
    i, n = 0, len(palabra)
    tras_h = False
    distincion = voz == "es"

    def cons(fon: str, letra: str = "") -> None:
        segs.append(_Seg(fon, letra=letra or fon))

    while i < n:
        c = palabra[i]
        sig = palabra[i + 1] if i + 1 < n else ""
        sig2 = palabra[i + 2] if i + 2 < n else ""
        if c in _VOCALES:
            anterior_vocal = bool(segs) and segs[-1].vocal
            base = _TILDES.get(c, c)
            segs.append(_Seg(base, letra=c, vocal=True, base=base, tilde=c in "áéíóú", dieresis=c == "ü",
                             tras_h=tras_h and anterior_vocal))
            tras_h = False
            i += 1
            continue
        tras_h = False
        salto = 1
        if c == "h":
            tras_h = True
        elif c == "c":
            if sig == "h":
                cons("tʃ", "ch")
                salto = 2
            elif sig == "k":
                cons("k", "k")
                salto = 2
            elif sig and (sig in "eiéí" or (sig == "y" and (not sig2 or sig2 not in _VOCALES))):
                if distincion:
                    cons("θ", "c")
                elif not (segs and segs[-1].fon == "s" and not segs[-1].vocal):
                    cons("s", "c")
            else:
                cons("k", "c")
        elif c == "q":
            cons("k", "c")
            if sig == "u" and sig2 and sig2 in "eiéí":
                salto = 2
        elif c == "g":
            if sig and sig in "eiéíy":
                cons("x", "g")
            elif sig == "u" and sig2 and sig2 in "eiéí":
                cons("G", "g")
                salto = 2
            elif not (sig == "n" and i == 0):
                cons("G", "g")
        elif c == "l":
            if sig == "l":
                cons("ʎ" if i + 2 == n else "L", "ll")
                salto = 2
            else:
                cons("l")
        elif c == "r":
            if sig == "r":
                cons("r", "rr")
                salto = 2
            else:
                cons("R", "r")
        elif c == "y":
            if sig and sig in _VOCALES:
                cons("Y", "y")
            else:
                segs.append(_Seg("i", letra="y", vocal=True, base="i", y_final=i == n - 1 and n > 1))
        elif c == "x":
            if i == 0:
                cons("s", "x")
            else:
                cons("k", "x")
                cons("s", "x")
        elif c == "n":
            if sig == "y" and sig2 and sig2 in _VOCALES:
                cons("ɲ", "ny")
                salto = 2
            elif sig == "g" and i + 2 == n:
                cons("ŋ", "ng")
                salto = 2
            else:
                cons("N", "n")
        elif c == "p":
            if sig == "h":
                cons("f", "ph")
                salto = 2
            elif not (i == 0 and sig == "s"):
                cons("p")
        elif c == "s":
            if sig == "h":
                if 0 < i and (sig2 in _VOCALES and sig2 or palabra[:i] in ("de", "tra", "tran")):
                    cons("s")
                else:
                    cons("ʃ", "sh")
                    salto = 2
            else:
                cons("s")
        elif c in "bv":
            cons("B", c)
        elif c == "d":
            cons("D", "d")
        elif c == "j":
            cons("x", "j")
        elif c == "k":
            cons("k", "k")
        elif c == "z":
            cons("θ" if distincion else "s", "z")
        elif c == "ñ":
            cons("ɲ", "ñ")
        elif c.isalpha():
            cons(c)
        i += salto
    return segs


def _bloquea(segs: list[_Seg], k: int, base: str) -> bool:
    """¿La consonante k impide la semivocal creciente `base` que la sigue?

    La u, tras cualquier r o l (cru-el, eva-lu-ar); la i, tras rr, ll, y r o l iniciales o tras consonante
    (ba-rri-o, cli-ente, ri-esgo), pero no tras r o l entre vocales (calenda-rio, fami-lia).
    """
    s = segs[k]
    if s.vocal or s.fon not in ("R", "r", "l", "L"):
        return False
    if base == "u":
        return True
    return s.fon in ("r", "L") or k == 0 or not segs[k - 1].vocal


def _diptongos(segs: list[_Seg]) -> None:
    """Marca las i/u semivocales (crecientes o decrecientes) y las crecientes bloqueadas."""
    for k, s in enumerate(segs):
        if not s.vocal or s.tilde or s.dieresis or s.base not in "iu":
            continue
        siguiente = segs[k + 1] if k + 1 < len(segs) else None
        anterior = segs[k - 1] if k > 0 else None
        if s.y_final and anterior is not None and anterior.vocal and not s.tras_h:
            s.glide = "decreciente"
            continue
        if (siguiente is not None and siguiente.vocal and not siguiente.dieresis and not siguiente.tras_h
                and not siguiente.y_final and not (s.base == "u" and siguiente.base == "u")):
            if k > 0 and _bloquea(segs, k - 1, s.base):
                s.bloqueada = True
            else:
                s.glide = "creciente"
            continue
        if (anterior is not None and anterior.vocal and not anterior.dieresis and not s.tras_h
                and anterior.glide != "creciente" and not anterior.bloqueada
                and (anterior.base in "aeo" or anterior.tilde)):
            s.glide = "decreciente"


def _termina_llana(texto: str) -> bool:
    """Sin tilde, ¿el acento cae en la penúltima sílaba?"""
    final = texto[-1]
    anterior = texto[-2] if len(texto) > 1 else ""
    if final in "aeiou" or texto.endswith("ng") or (final == "m" and anterior in _VOCALES):
        return True
    if final == "y":
        return bool(anterior) and anterior not in _VOCALES
    if final == "n":
        return anterior in _VOCALES
    if final == "s":
        return anterior in _VOCALES or anterior in "nm" or texto.endswith("ngs")
    return False


def _acentuar(p: _Palabra) -> None:
    segs = p.segs
    nucleos = [k for k, s in enumerate(segs) if s.vocal and not s.glide and not s.bloqueada]
    if not nucleos:
        return
    con_tilde = [k for k in nucleos if segs[k].tilde]
    if con_tilde:
        primario = con_tilde[-1]
    elif len(nucleos) == 1:
        primario = nucleos[0]
    else:
        primario = nucleos[-2] if _termina_llana(p.texto) else nucleos[-1]
    p.primario = primario
    silabas = [k for k, s in enumerate(segs) if s.vocal and not s.glide]
    posicion = silabas.index(primario)
    toca = True
    for k in silabas[:posicion]:
        if segs[k].bloqueada:
            continue
        if toca:
            p.secundarios.append(k)
        toca = not toca
    if p.secundarios and p.secundarios[-1] == silabas[posicion - 1]:
        p.secundarios.pop()
    # Tras el primario: la semivocal que sigue a una vocal con tilde cuenta como sílaba (cláusula → klˈausˌula) y el
    # secundario cae en las sílabas pares, nunca en la última.
    postonicas = [k for k, s in enumerate(segs) if k > primario and s.vocal
                  and (not s.glide or (s.glide == "decreciente" and segs[k - 1].tilde))]
    p.secundarios += [k for orden, k in enumerate(postonicas[:-1], start=1) if orden % 2 == 0 and not segs[k].glide]


def _es_adverbio_mente(texto: str) -> bool:
    """«-mente» tras una base de dos sílabas o más (simplemente, realmente); «demente», «aumente» no se parten."""
    if not texto.endswith("mente") or len(texto) < 8:
        return False
    segs = _segmentar(texto[:-5])
    _diptongos(segs)
    return sum(1 for s in segs if s.vocal and not s.glide) >= 2


def _fija_a_segs(fija: str) -> list[_Seg]:
    """Pronunciación de `EXCEPCIONES` → segmentos; la marca de acento viaja en la vocal que la sigue."""
    segs: list[_Seg] = []
    marca = ""
    for c in fija:
        if c in (PRIMARIO, SECUNDARIO):
            marca = c
        elif c in "aeiouɛɔ":
            segs.append(_Seg(c, letra=c, vocal=True, base=c, acento=marca or "fija"))
            marca = ""
        else:
            segs.append(_Seg(c, letra=c))
    return segs


@lru_cache(maxsize=4096)
def _analizar(texto: str, voz: str) -> _Palabra:
    """Análisis de una palabra, en caché: nada lo modifica después (el acento de fin de tramo lo decide `_tramo`)."""
    return _construir(texto, voz)


def _construir(texto: str, voz: str, con_sufijo: bool = True) -> _Palabra:
    p = _Palabra(texto)
    if texto in EXCEPCIONES:
        p.tipo = "fija"
        p.segs = _fija_a_segs(EXCEPCIONES[texto])
        return p
    if con_sufijo and _es_adverbio_mente(texto):
        base = _construir(texto[:-5], voz, con_sufijo=False)
        base.sufijo_mente = _construir("mente", voz, con_sufijo=False)
        base.sufijo_mente.segs[1].acento = "mente"
        base.texto = texto
        return base
    p.segs = _segmentar(texto, voz)
    _diptongos(p.segs)
    _acentuar(p)
    if texto in ATONAS:
        p.tipo = "atona"
    elif texto in SECUNDARIAS:
        p.tipo = "secundaria"
    return p


def _todos(p: _Palabra) -> list[_Seg]:
    return p.segs + (p.sufijo_mente.segs if p.sufijo_mente else [])


def _resolver(palabras: list[_Palabra], tipos: list[str], voz: str) -> list[str]:
    """Alófonos con el contexto del tramo; devuelve la cadena fonémica de cada palabra (`tipos[w]` es su acento)."""
    todas = [_todos(p) for p in palabras]
    plano = [s for segs in todas for s in segs]
    salida: list[str] = []
    previo = ""  # último sonido del tramo; "" tras pausa
    posicion = 0
    for p, tipo, segs in zip(palabras, tipos, todas, strict=True):
        partes: list[str] = []
        n = len(segs)
        for k, s in enumerate(segs):
            if s.vocal:
                partes.append(_marca(p, tipo, s, k) + _vocal(p, tipo, s, segs, k))
                previo = s.base
            else:
                sig = plano[posicion + 1] if posicion + 1 < len(plano) else None
                despues = plano[posicion + 2] if posicion + 2 < len(plano) else None
                fon = _consonante(s, previo, sig, despues, inicio=k == 0, final=k + 1 == n,
                                  antes_s_final=k + 2 == n and segs[-1].fon == "s", misma=k + 1 < n, voz=voz)
                partes.append(fon)
                previo = fon[-1] if fon else previo
            posicion += 1
        salida.append("".join(partes))
    return salida


def _marca(p: _Palabra, tipo: str, s: _Seg, k: int) -> str:
    if s.acento in (PRIMARIO, SECUNDARIO):
        return s.acento
    if s.acento == "mente":
        return PRIMARIO
    if k == p.primario:
        return _MARCA_PRIMARIA.get(tipo, "")
    if tipo == "tonica" and k in p.secundarios:
        return SECUNDARIO
    return ""


def _vocal(p: _Palabra, tipo: str, s: _Seg, segs: list[_Seg], k: int) -> str:
    if s.glide == "creciente":
        return "j" if s.base == "i" else "w"
    if s.glide == "decreciente":
        anterior = segs[k - 1] if k else None
        if anterior is not None and anterior.tilde:
            return s.base
        if s.base == "i":
            return "j" if anterior is not None and anterior.base == "u" else "ɪ"
        return "w" if anterior is not None and anterior.base == "o" else "ʊ"
    if (s.base == "e" and not s.tilde and k == p.primario and tipo in ("tonica", "acentuada")
            and k + 2 < len(p.segs) and p.segs[k + 1].fon == "N" and not p.segs[k + 2].vocal
            and not (k + 3 == len(p.segs) and p.segs[k + 2].fon == "s")):
        return "ɛ"
    return s.base


def _consonante(s: _Seg, previo: str, sig: _Seg | None, despues: _Seg | None, *, inicio: bool, final: bool,
                antes_s_final: bool, misma: bool, voz: str) -> str:
    fon = s.fon
    sfon = sig.fon if sig is not None else ""
    sletra = sig.letra if sig is not None else ""
    tras_pausa = previo == ""
    cierre = (final and not (sig is not None and sig.vocal)) or antes_s_final
    if fon == "B":
        if tras_pausa or previo in _NASALES or cierre or (misma and sfon in _B_OCLUSIVA):
            return "b"
        return "β"
    if fon == "D":
        if tras_pausa or previo in _NASALES or cierre:
            return "d"
        if inicio and sig is not None and sig.glide == "creciente" and sig.base == "u":
            return "d"
        if misma and (sfon in _D_OCLUSIVA or sletra == "g"):
            return "d"
        return "ð"
    if fon == "G":
        if tras_pausa or previo in _NASALES or cierre or (misma and (sfon in ("N", "m") or sletra == "g")):
            return "ɡ"
        return "ɣ"
    if fon == "L":
        if voz == "es":
            return "ʎ"
        if inicio:
            return "dʒ" if previo == "n" else "ʝ"
        return "jj"
    if fon == "Y":
        return "dʒ" if previo == "n" else "ʝ"
    if fon == "R":
        return "r" if inicio or previo in ("n", "l", "s") else "ɾ"
    if fon == "N":
        if sfon in ("B", "p") or (sfon == "f" and despues is not None and despues.fon in ("R", "r", "l")):
            return "m"
        if sletra in ("g", "k") or (sfon == "x" and misma):
            return "ŋ"
        return "n"
    if fon == "p" and sfon == "t" and misma:
        return "pː"
    return fon


def _tramo(palabras: list[_Palabra], voz: str) -> list[str]:
    """Un tramo entre signos de puntuación: la última palabra, si es átona o secundaria, recibe el primario."""
    tipos = [p.tipo for p in palabras]
    if tipos and tipos[-1] in ("atona", "secundaria") and palabras[-1].texto != "y":
        tipos[-1] = "acentuada"
    return _resolver(palabras, tipos, voz)


_TOKEN = re.compile(r"[a-zñáéíóúü]+|[,.;:?!¿¡]")


def fonemizar(texto_normalizado: str, voz: str = "es-419") -> str:
    """IPA estilo espeak-ng de `voz` (`es-419` o `es`) para el texto normalizado; ver el docstring del módulo."""
    if voz not in VOCES:
        raise ValueError(f"voz espeak no soportada: {voz!r}; solo {', '.join(VOCES)}")
    texto = unicodedata.normalize("NFC", texto_normalizado).lower()
    piezas: list[str | int] = []  # índice de palabra fonémica o signo de puntuación, en orden
    fonemas: list[str] = []
    tramo: list[_Palabra] = []

    def cerrar() -> None:
        if tramo:
            fonemas.extend(_tramo(tramo, voz))
            tramo.clear()

    for token in _TOKEN.findall(texto):
        if token in PUNTUACION:
            cerrar()
            piezas.append(token)
            continue
        piezas.append(len(fonemas) + len(tramo))
        tramo.append(_analizar(token, voz))
    cerrar()

    salida: list[str] = []
    for pieza in piezas:
        if isinstance(pieza, int):
            if salida and salida[-1] not in ("¿", "¡"):
                salida.append(" ")
            salida.append(fonemas[pieza])
        elif pieza in "¿¡":
            if salida:
                salida.append(" ")
            salida.append(pieza)
        else:
            salida.append(pieza)
    return "".join(salida)


def fonemizar_palabra(palabra: str, voz: str = "es-419") -> str:
    """Una palabra aislada: un tramo de una sola palabra (las átonas se acentúan, como en espeak)."""
    return fonemizar(palabra, voz)
