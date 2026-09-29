"""Texto español → palabras listas para fonemizar (`normalizar`), en español de Colombia.

La salida es minúscula, sin cifras ni símbolos: solo palabras separadas por un espacio y la puntuación que conserva
espeak (`, . ; : ? ! ¿ ¡`), pegada a la palabra como en la escritura. Las pasadas corren en este orden, porque cada una
consume lo que la siguiente malinterpretaría:

| pasada | ejemplo | resultado |
|---|---|---|
| cifras Unicode | `١٢٣`, `１２３`, `𝟙`, `²`, `Ⅷ`, `½` | cifras ASCII, «un medio» (m² y m³ quedan para las unidades) |
| markdown | `## Título`, `- **viñeta**`, `[guía](/ruta)`, código | el texto; cada línea, una frase |
| espacios y emojis | NFC, espacios finos, emojis, selectores de variación | un espacio, nada |
| URL y correos | `https://www.qtpillo.com/verificar`, `hola@qtpillo.com` | «cu te pillo punto com barra …» |
| enmascarado | `ABC•••`, `***`, `████` | «a be ce oculto», «oculto» |
| léxico del producto | QTPillo, QR, SHA-256, backoffice, TalkBack | «cu te pillo», «cu erre», «sha doscientos…» |
| abreviaturas | Res., art., núm., N.°, lit., p. ej., etc., Dr., Sra., Cra. | resolución, artículo, número… |
| fechas | 29/09/2026, 2026-09-29, 29-sep-2026 | «veintinueve de septiembre de dos mil veintiséis» |
| horas | 14:30, 8:05 a. m., 17:00 | «catorce y treinta», «ocho y cinco de la mañana», «diecisiete horas» |
| normas | 1581/2012 | «mil quinientos ochenta y uno de dos mil doce» |
| códigos de infracción | C.02, C.24 | «ce cero dos», «ce veinticuatro» |
| placas | ABC123, ABC 12D | «a be ce uno dos tres», «a be ce uno dos de» |
| dinero y porcentajes | $ 1.200.000, 15 % | «un millón doscientos mil pesos», «quince por ciento» |
| ordinales | 1.º, 2.ª, 1°, 3er | primero, segunda, primero, tercer |
| teléfonos y líneas | 601 665 1304, al 123 | por grupos y dígito a dígito |
| unidades | 60 km/h, 1 km, 5 min, 20 m² | «sesenta kilómetros por hora», «un kilómetro», «veinte metros cuadrados» |
| rangos y números | 10-20, 1.200, 3,5, -4, 007, 3001234567 | «diez a veinte», «mil doscientos»… dígito a dígito |
| símbolos | & @ + = # ° × / % — – • · … comillas, paréntesis | «y», «arroba», «más», «igual a», pausa o nada |
| siglas y letras | PDF, ONU, IMPORTANTE, ZoomText, k, js | «pe de efe», «onu», «importante», «zum text», «ka» |

El léxico (`LEXICO`) se aplica antes y después de separar las palabras en «camelCase», y también reescribe los
préstamos ingleses del producto a su lectura hispana (cookies → «cukis», worker → «guórker»). La salida es estable:
`normalizar(normalizar(t)) == normalizar(t)`.

Un cardinal que termina en uno se apocopa delante de un sustantivo («un reporte», «veintiún días», «una foto»,
«doscientas personas»); el género del sustantivo se deduce de su terminación y de una lista corta de excepciones. Las
siglas desconocidas se deletrean con los nombres de las letras (a, be, ce… doble u, equis, ye,
zeta) salvo las que se leen como palabra (pronunciables de cuatro letras o más, o conocidas). Los números de seis
cifras o más sin separador y los que empiezan por cero se leen dígito a dígito.

Sin pérdida y con entrada hostil: `normalizar` nunca lanza con un `str`, nunca descarta ni recorta contenido legible y
ninguna expresión regular retrocede de forma catastrófica (no hay cuantificadores anidados ambiguos; `_pronunciable` es
un recorrido lineal con tope de 20 letras). Solo se colapsa lo que no pierde sentido: una corrida de un mismo símbolo
(«%%%», «@ @ @», «!!!») se lee una vez. Las corridas largas de cifras se leen completas, dígito a dígito (con más de
20 cifras nunca pasan por `int`). La expansión está acotada por construcción, porque cada carácter produce una salida
de longitud acotada: `len(normalizar(t)) <= FACTOR_EXPANSION * len(t) + 80` (el factor es el del peor caso medido en
`test_voz_robustez.py`). El límite de lo que se sintetiza lo pone el motor (caracteres normalizados y frases), no la
normalización.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

__all__ = ["FACTOR_EXPANSION", "HOLGURA_EXPANSION", "MAXIMO_DIGITOS", "cardinal", "deletrear", "normalizar",
           "ordinal"]

MAXIMO_DIGITOS = 20
MAXIMO_PRONUNCIABLE = 20
FACTOR_EXPANSION = 14
HOLGURA_EXPANSION = 80

# ---------------------------------------------------------------------------------------------------------------------
# Números
# ---------------------------------------------------------------------------------------------------------------------

_UNIDADES = (
    "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece",
    "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós",
    "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve",
)
_DECENAS = ("", "", "veinte", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa")
_CENTENAS = (
    "", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos",
    "ochocientos", "novecientos",
)
_DIGITOS = _UNIDADES[:10]
_CIFRAS_ASCII = "0123456789"


def _uno(texto: str, forma: str) -> str:
    """Ajusta el «uno» final: `m` → «uno», `a` (apócope) → «un»/«veintiún», `f` → «una»/«veintiuna»."""
    if forma == "m":
        return texto
    if texto.endswith("veintiuno"):
        return texto[: -len("veintiuno")] + ("veintiún" if forma == "a" else "veintiuna")
    if texto == "uno" or texto.endswith(" uno"):
        return texto[:-3] + ("un" if forma == "a" else "una")
    return texto


def _menor_mil(n: int, forma: str) -> str:
    """0 < n < 1000; `forma` decide el «uno» final y el género de las centenas (doscientas)."""
    centenas, resto = divmod(n, 100)
    partes = []
    if centenas:
        if centenas == 1 and resto == 0:
            partes.append("cien")
        else:
            palabra = _CENTENAS[centenas]
            if forma == "f" and centenas > 1:
                palabra = palabra[:-2] + "as"
            partes.append(palabra)
    if resto:
        if resto < 30:
            texto = _UNIDADES[resto]
        else:
            decenas, unidad = divmod(resto, 10)
            texto = _DECENAS[decenas] + (f" y {_UNIDADES[unidad]}" if unidad else "")
        partes.append(_uno(texto, forma))
    return " ".join(partes)


def cardinal(n: int, forma: str = "m") -> str:
    """Cardinal en palabras. `forma`: `m` (uno), `a` (un, delante de sustantivo masculino) o `f` (una, doscientas).

    Desde 10¹⁵ se lee dígito a dígito.
    """
    if n < 0:
        return "menos " + cardinal(-n, forma)
    if n == 0:
        return "cero"
    if n >= 10**15:
        return _digitos(str(n))
    billones, resto = divmod(n, 10**12)
    millones, resto = divmod(resto, 10**6)
    miles, unidades = divmod(resto, 1000)
    partes = []
    if billones:
        partes.append("un billón" if billones == 1 else _menor_mil_grande(billones, "a") + " billones")
    if millones:
        partes.append("un millón" if millones == 1 else _menor_mil_grande(millones, "a") + " millones")
    if miles:
        partes.append("mil" if miles == 1 else _menor_mil(miles, "f" if forma == "f" else "a") + " mil")
    if unidades:
        partes.append(_menor_mil(unidades, forma))
    return " ".join(partes)


def _menor_mil_grande(n: int, forma: str) -> str:
    """Multiplicador de millones o billones (hasta 999 999): «veintiún», «mil doscientos»."""
    miles, unidades = divmod(n, 1000)
    partes = []
    if miles:
        partes.append("mil" if miles == 1 else _menor_mil(miles, "a") + " mil")
    if unidades:
        partes.append(_menor_mil(unidades, forma))
    return " ".join(partes)


_ORDINALES = {
    1: "primero", 2: "segundo", 3: "tercero", 4: "cuarto", 5: "quinto", 6: "sexto", 7: "séptimo", 8: "octavo",
    9: "noveno", 10: "décimo", 11: "undécimo", 12: "duodécimo", 20: "vigésimo", 30: "trigésimo", 40: "cuadragésimo",
    50: "quincuagésimo", 60: "sexagésimo", 70: "septuagésimo", 80: "octogésimo", 90: "nonagésimo",
}


def ordinal(n: int, femenino: bool = False, apocope: bool = False) -> str:
    """Ordinal hasta 99 («decimotercero», «vigésimo primero»); desde 100, el cardinal."""
    if n in _ORDINALES:
        texto = _ORDINALES[n]
    elif 13 <= n <= 19:
        texto = "decimo" + _ORDINALES[n - 10]
    elif 21 <= n <= 99:
        texto = _ORDINALES[n - n % 10] + " " + _ORDINALES[n % 10]
    else:
        return cardinal(n, "f" if femenino else "m")
    if femenino:
        return " ".join(p[:-1] + "a" for p in texto.split())
    if apocope and (texto.endswith("primero") or texto.endswith("tercero")):
        return texto[:-1]
    return texto


def _digitos(cifras: str) -> str:
    """Dígito a dígito, todas las cifras ASCII de `cifras`."""
    return " ".join(_DIGITOS[int(c)] for c in cifras if c in _CIFRAS_ASCII)


# ---------------------------------------------------------------------------------------------------------------------
# Género del sustantivo que sigue a un número
# ---------------------------------------------------------------------------------------------------------------------

_FUNCIONALES = frozenset(
    "a al ante bajo con contra de del desde durante e el en entre hacia hasta la las lo los mediante ni o para pero "
    "por que se según sin sobre tras u un una unos unas y es son fue más menos veces".split()
)
_FEMENINOS = frozenset(
    "foto fotos moto motos mano manos vez veces imagen imágenes clave claves calle calles noche noches parte partes "
    "gente fuente fuentes llave llaves red redes ley leyes tarde tardes señal señales vocal vocales opción opciones "
    "sede sedes base bases frase frases serie series flor mujer mujeres piel sal radio cifras".split()
)
_MASCULINOS_EN_A = frozenset(
    "día días mapa mapas problema problemas sistema sistemas tema temas programa programas idioma idiomas clima "
    "esquema esquemas planeta planetas poema poemas dilema dilemas drama dramas fantasma fantasmas lema lemas "
    "enigma enigmas pijama sofá sofás cometa cometas".split()
)
_SUFIJOS_FEMENINOS = ("ción", "ciones", "sión", "siones", "dad", "dades", "tad", "tades", "tud", "tudes", "umbre",
                      "umbres", "itis")


def _genero(siguiente: str | None) -> str | None:
    """`m`/`f` si `siguiente` parece un sustantivo; `None` si es una palabra funcional o no hay palabra."""
    if not siguiente:
        return None
    palabra = siguiente.lower()
    if len(palabra) < 2 or palabra in _FUNCIONALES or not palabra.isalpha():
        return None
    if palabra in _FEMENINOS:
        return "f"
    if palabra in _MASCULINOS_EN_A:
        return "m"
    if palabra.endswith(("a", "as")) or palabra.endswith(_SUFIJOS_FEMENINOS):
        return "f"
    return "m"


def _forma_por_siguiente(siguiente: str | None) -> str:
    genero = _genero(siguiente)
    return "m" if genero is None else ("f" if genero == "f" else "a")


# ---------------------------------------------------------------------------------------------------------------------
# Léxico, letras y siglas
# ---------------------------------------------------------------------------------------------------------------------

_LETRAS = {
    "a": "a", "b": "be", "c": "ce", "d": "de", "e": "e", "f": "efe", "g": "ge", "h": "hache", "i": "i", "j": "jota",
    "k": "ka", "l": "ele", "m": "eme", "n": "ene", "ñ": "eñe", "o": "o", "p": "pe", "q": "cu", "r": "erre", "s": "ese",
    "t": "te", "u": "u", "v": "uve", "w": "doble u", "x": "equis", "y": "ye", "z": "zeta",
}

# Términos del producto y préstamos con su lectura hispana; la clave se busca sin distinguir mayúsculas. Las siglas
# que se leen como palabra (RUNT, SIC, ONU, LEY en un titular) están para que no se deletreen.
LEXICO = {
    "qtpillo": "cu te pillo",
    "quipux": "quípux",
    "innti": "inti",
    "qr": "cu erre",
    "pwa": "pe doble u a",
    "api": "a pe i",
    "apis": "a pe is",
    "mcp": "eme ce pe",
    "ssdd": "ese ese de de",
    "cnt": "ce ene te",
    "runt": "runt",
    "soat": "soat",
    "sic": "sic",
    "mintic": "min tic",
    "convertic": "con ver tic",
    "talkback": "tok bak",
    "voiceover": "vois óuver",
    "wcag": "doble u ce a ge",
    "jaws": "yos",
    "nvda": "ene uve de a",
    "pdf": "pe de efe",
    "gps": "ge pe ese",
    "ia": "i a",
    "ocr": "o ce erre",
    "csv": "ce ese uve",
    "json": "yéison",
    "backoffice": "bacófis",
    "email": "imeil",
    "e-mail": "imeil",
    "ok": "okey",
    "app": "ap",
    "apps": "aps",
    "web": "güeb",
    "online": "onlain",
    "offline": "oflain",
    "wifi": "güifi",
    "wi-fi": "güifi",
    "whatsapp": "guasap",
    "iphone": "aifon",
    "ios": "ai o ese",
    "google": "gúgol",
    "chrome": "crom",
    "firefox": "fáierfox",
    "claude": "clod",
    "haiku": "jaicu",
    "pixelguard": "píxel gard",
    "supabase": "supabéis",
    "software": "sófguer",
    "hardware": "járguer",
    "click": "clic",
    "une": "une",
    "iso": "iso",
    "onu": "onu",
    "dian": "dian",
    "nit": "nit",
    "url": "u erre ele",
    "urls": "u erre eles",
    "sms": "ese eme ese",
    "id": "i de",
    "tic": "tic",
    "tics": "tics",
    "dei": "dei",
    "ley": "ley",
    "eeuu": "estados unidos",
    "vs": "versus",
    "kib": "kilobaits",
    "mib": "megabaits",
    "kb": "kilobaits",
    "mb": "megabaits",
    "gb": "gigabaits",
    "byte": "bait",
    "bytes": "baits",
    "megabytes": "megabaits",
    "kilobytes": "kilobaits",
    "gigabytes": "gigabaits",
    "cookie": "cuki",
    "cookies": "cukis",
    "cloudflare": "claudfler",
    "playground": "pléigraund",
    "public": "páblic",
    "street": "estrit",
    "zoom": "zum",
    "worker": "guórker",
    "workers": "guórkers",
    "hash": "jash",
    "hashes": "jashes",
    "heic": "jeic",
    "diff": "dif",
    "key": "qui",
    "services": "sérvises",
    "recall": "ricol",
    "guardrails": "gardreils",
    "vitals": "váitals",
    "robots": "róbots",
    "android": "ándroid",
}
_LEXICO_ESPECIAL = (
    (re.compile(r"\bSHA[-\s]?256\b", re.I), "sha doscientos cincuenta y seis"),
    (re.compile(r"\bSHA[-\s]?1\b", re.I), "sha uno"),
    (re.compile(r"\bEd25519\b", re.I), "e de veinticinco cinco diecinueve"),
    (re.compile(r"\bUTF[-\s]?8\b", re.I), "u te efe ocho"),
    (re.compile(r"\bP-256\b", re.I), "pe doscientos cincuenta y seis"),
    (re.compile(r"\bRFC ?(\d{1,6})\b"), r"erre efe ce \1"),
    (re.compile(r"\b24/7\b"), "veinticuatro siete"),
    (re.compile(r"\bEE\. ?UU\.", re.I), "estados unidos"),
    (re.compile(r"\be-mail\b", re.I), "imeil"),
    (re.compile(r"\bwi-fi\b", re.I), "güifi"),
    (re.compile(r"(?<![\d.])1(?= de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|"
                r"noviembre|diciembre)\b)", re.I), "primero"),
)

_PALABRAS_CORTAS_MAYUSCULAS = frozenset(
    "a al con de del el en es la las lo los me mi mis no ni o se si sí su sus te tu tus un una y ya yo ve va ha he "
    "hay le les nos por qué que ser son fue más muy".split()
)
_VOCALES = frozenset("aeiouáéíóúü")
# Letras y cifras que forman palabra para los límites de léxico y abreviaturas (no `\w`: «²», «_» no cuentan).
_LETRA_O_CIFRA = "A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ"
_CONSONANTES_ONSET = "bcdfghjklmnñpqrstvwxyz"
_ATAQUES = ("ch", "ll", "rr", "qu", "gu") + tuple(a + b for a in "bcdfgkpt" for b in "rl") + tuple(_CONSONANTES_ONSET)
_ATAQUES_POR_LETRA: dict[str, tuple[str, ...]] = {
    letra: ("",) + tuple(a for a in _ATAQUES if a[0] == letra) for letra in _CONSONANTES_ONSET
}
_CODAS_SIMPLES = frozenset("bcdfgjklmnprstxz")
_CODAS_DOBLES = ("ns", "bs", "rs")


def deletrear(letras: str) -> str:
    """Nombres de las letras en español: «PDF» → «pe de efe»; las cifras ASCII, por su nombre; el resto se omite."""
    partes = []
    for c in letras.lower():
        if c in _LETRAS:
            partes.append(_LETRAS[c])
        elif c in _CIFRAS_ASCII:
            partes.append(_DIGITOS[int(c)])
    return " ".join(partes)


def _pronunciable(palabra: str) -> bool:
    """¿Se puede silabear en español? (ataque) núcleo de 1 a 3 vocales (coda), repetido hasta el final.

    Recorrido lineal con programación dinámica sobre las posiciones alcanzables; más de 20 letras no es pronunciable.
    """
    p = palabra.lower()
    n = len(p)
    if not 0 < n <= MAXIMO_PRONUNCIABLE:
        return False
    alcanzable = [False] * (n + 1)
    alcanzable[0] = True
    for i in range(n):
        if not alcanzable[i]:
            continue
        for ataque in _ATAQUES_POR_LETRA.get(p[i], ("",)):
            if not p.startswith(ataque, i):
                continue
            k = i + len(ataque)
            vocales = 0
            while k < n and vocales < 3 and p[k] in _VOCALES:
                k += 1
                vocales += 1
                alcanzable[k] = True
                if k < n and p[k] in _CODAS_SIMPLES and (k + 1 == n or p[k + 1] not in _VOCALES):
                    alcanzable[k + 1] = True
                for coda in _CODAS_DOBLES:
                    if p.startswith(coda, k):
                        alcanzable[k + 2] = True
    return alcanzable[n]


# ---------------------------------------------------------------------------------------------------------------------
# Tablas y expresiones de las pasadas (todas a nivel de módulo: la prueba de tiempos las recorre)
# ---------------------------------------------------------------------------------------------------------------------

_MESES = (
    "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre",
    "diciembre",
)
_MESES_CORTOS = {
    "ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6, "jul": 7, "ago": 8, "sep": 9, "sept": 9, "set": 9,
    "oct": 10, "nov": 11, "dic": 12,
}
_ABREVIATURAS = (
    (r"p\. ?ej\.", "por ejemplo"),
    (r"[Ee]j\.", "ejemplo"),
    (r"(?:N\. ?[°º]|Nº|N°|[Nn]úm\.|No\.(?= ?\d))", "número"),
    (r"[Rr]es\.", "resolución"),
    (r"[Aa]rts\.", "artículos"),
    (r"[Aa]rt\.", "artículo"),
    (r"[Ll]it\.", "literal"),
    (r"[Nn]um\.", "numeral"),
    (r"[Dd]ec\.", "decreto"),
    (r"[Dd]ra\.", "doctora"),
    (r"[Dd]r\.", "doctor"),
    (r"[Ss]rta\.", "señorita"),
    (r"[Ss]ra\.", "señora"),
    (r"[Ss]r\.", "señor"),
    (r"[Uu]ds\.", "ustedes"),
    (r"[Uu]d\.", "usted"),
    (r"[Pp]ágs\.", "páginas"),
    (r"[Pp]ág\.", "página"),
    (r"[Tt]el\.", "teléfono"),
    (r"[Aa]v\.", "avenida"),
    (r"[Cc]ra\.", "carrera"),
    (r"[Cc]ll\.", "calle"),
    (r"[Cc]l\.", "calle"),
    (r"[Dd]g\.", "diagonal"),
    (r"[Tt]v\.", "transversal"),
    (r"[Aa]prox\.", "aproximadamente"),
    (r"[Mm]áx\.", "máximo"),
    (r"[Mm]ín\.", "mínimo"),
    (r"[Ii]nc\.", "inciso"),
    (r"[Pp]ar\.", "parágrafo"),
)
_ABREVIATURA = re.compile("|".join(f"(?<![{_LETRA_O_CIFRA}])({patron})" for patron, _ in _ABREVIATURAS))
_ABREVIATURA_VALORES = [valor for _, valor in _ABREVIATURAS]
_ETC = re.compile(rf"(?<![{_LETRA_O_CIFRA}])etc\.( +(?=[A-ZÁÉÍÓÚÑ¿¡])| *$)?")

_UNIDADES_MEDIDA = {
    "km/h": ("kilómetro por hora", "kilómetros por hora"),
    "km²": ("kilómetro cuadrado", "kilómetros cuadrados"),
    "cm²": ("centímetro cuadrado", "centímetros cuadrados"),
    "m²": ("metro cuadrado", "metros cuadrados"),
    "m³": ("metro cúbico", "metros cúbicos"),
    "km": ("kilómetro", "kilómetros"),
    "kg": ("kilogramo", "kilogramos"),
    "cm": ("centímetro", "centímetros"),
    "mm": ("milímetro", "milímetros"),
    "ms": ("milisegundo", "milisegundos"),
    "min": ("minuto", "minutos"),
    "seg": ("segundo", "segundos"),
    "mb": ("megabait", "megabaits"),
    "gb": ("gigabait", "gigabaits"),
    "kb": ("kilobait", "kilobaits"),
    "px": ("píxel", "píxeles"),
    "°c": ("grado centígrado", "grados centígrados"),
    "m": ("metro", "metros"),
    "h": ("hora", "horas"),
    "s": ("segundo", "segundos"),
}
_UNIDAD = re.compile(
    r"(?<![\w.,])(\d+(?:[.,]\d+)*) ?(km/h|km²|cm²|m²|m³|°C|km|kg|cm|mm|ms|min|seg|MB|GB|KB|kB|px|m|h|s)(?![\w/])"
)
_MASCARA = "•●∙▪*×█■◼"
_ENMASCARADO = re.compile(r"[•●∙▪*×█▇▆■◼]{2,}|(?<=[A-Za-z0-9])[•●█■◼]+|[•●█■◼]+(?=[A-Za-z0-9])")
_PLACA_ENMASCARADA = re.compile(
    rf"(?<![\w-])([A-Z{_MASCARA}]{{3}})[\s-]?([\d{_MASCARA}]{{2}}[\dA-Z{_MASCARA}])(?![\w-])"
)
_TRAMO_PLACA = re.compile(rf"[A-Z]|\d|[{_MASCARA}]+")
_URL = re.compile(
    r"(?:https?://|www\.)[^\s<>«»\"]+|(?<![@\w.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\."
    r"(?:com|co|org|net|gov|edu|io|dev|app|info|es|mx|ai)(?:\.co)?(?:/[^\s<>«»\"]*)?(?![\w@])",
    re.I,
)
_CORREO = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_ESQUEMA_URL = re.compile(r"^https?://", re.I)
_WWW = re.compile(r"^www\.", re.I)
_CONSULTA_URL = re.compile(r"[?#]")
_PARTES_DIRECCION = re.compile(r"([./@\-_:])")
_TRAMOS_ALFANUMERICOS = re.compile(r"[0-9]+|[^0-9]+")
_EMOJI = re.compile(
    "[\U0001f000-\U0001faff\U00002600-\U000027bf\U00002b00-\U00002bff\ufe0e\ufe0f\u200d\u20e3"
    "\U000e0020-\U000e007f]"
)
_ESPACIOS = re.compile(r"[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]+")
_ELIPSIS = re.compile(r"\.{3,}")
_ROMANO = re.compile("[\u2160-\u2188]")
_SIMBOLO_REPETIDO = re.compile(r"([^\w\s]|[½⅓⅔¼¾⅕⅛])(?: ?\1)+")

_FECHA_ISO = re.compile(r"(?<![\d/.\-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d/\-])")
_FECHA_BARRA = re.compile(r"(?<![\d/.])(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})(?![\d/]|\.\d)")
_FECHA_MES = re.compile(
    r"(?<!\d)(\d{1,2})[ \-](ene|feb|mar|abr|may|jun|jul|ago|sept?|set|oct|nov|dic)\.?(?:[ \-](\d{4}))?(?![\wáéíóú])",
    re.I,
)
_HORA_PERIODO = re.compile(
    r"(?<![\d:.,])(\d{1,2})(?::([0-5]\d))?(?::[0-5]\d)? ?(a\. ?m\.|p\. ?m\.|am\b|pm\b)"
    r"(?:(?= *$|(?-i: +[A-ZÁÉÍÓÚÑ¿¡]))(?P<fin>))?",
    re.I,
)
_HORA = re.compile(r"(?<![\d:.,])([01]?\d|2[0-4]):([0-5]\d)(?::[0-5]\d)?(?![\d:])()")
_NORMA = re.compile(r"(?<![\d/.,])(\d{1,5})/((?:19|20)\d{2})(?![\d/])")
_DIA_MES = re.compile(r"(?<![\d/.,])(\d{1,2})/(\d{1,2})(?![\d/])")
_CIFRAS = r"(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?"
_DINERO = re.compile(rf"(?i)(?<![\w$])(\$|COP|USD|US\$) ?({_CIFRAS})(?: ?(?:COP|(?:de )?pesos)\b)?")
_PORCENTAJE = re.compile(rf"(?<![\w\d])(-)?({_CIFRAS}) ?%")
_CODIGO = re.compile(r"(?<![\w.])([A-Z])\.(\d{1,2})(?![\d.,]\d)")
_PLACA = re.compile(r"(?<![\w-])([A-Z]{3})[ -]?(\d{3}|\d{2}[A-Z])(?![\w-])")
_ORDINAL = re.compile(
    r"(?<![\w.,])(\d{1,2})\.?(º|°|ª|er|ro|ra|do|da|to|ta|mo|ma|vo|va|no|na)(?![\wC])(?: +([a-záéíóúñ]+))?"
)
_TELEFONO = re.compile(
    r"(?<![\d\w])(?:\+ ?(\d{1,3})[ -]?)?(?:\((\d{1,3})\) ?)?(\d{3})[ -](\d{3})[ -]?(\d{4})(?![\d\w])"
)
_LINEA_EMERGENCIA = re.compile(
    r"(?i)\b(al|línea|linea|marca|marcar|llama|llamar) +(#?)(123|112|119|132|144|155|156|165|911|767)\b"
)
_NUMERAL_CIFRA = re.compile(r"# ?(?=\d)")
_RANGO = re.compile(r"(?<![\w\-.,/])(\d{1,5}) ?[–\-] ?(\d{1,5})(?![\w\-/]|[.,]\d)")
_LETRA_CIFRA = re.compile(r"(?<=\d)(?=[A-Za-zÁÉÍÓÚÑáéíóúñ])|(?<=[A-Za-zÁÉÍÓÚÑáéíóúñ])(?=\d)")
# Huellas, identificadores y otros tramos de 8 o más letras y cifras mezcladas: carácter a carácter.
_ALFANUMERICO_LARGO = re.compile(r"\b(?=[A-Za-z]*[0-9])(?=[0-9]*[A-Za-z])[A-Za-z0-9]{8,}\b")
_VERSION = re.compile(r"(?<![\d.,])\d+(?:\.\d+)+(?!\d)(?!\.\d)")
_MILLARES = re.compile(r"\d{1,3}(?:\.\d{3})+")
_NUMERO = re.compile(r"(?<!\w)(-)?(\d{1,3}(?:\.\d{3})+|\d{1,3}(?: \d{3})+|\d+)(,\d+)?(?![\d\w])")
_SEPARADOR_MILES = re.compile(r"[. ]")
_PALABRA_SIGUIENTE = re.compile(r" *([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)")
_BARRA_ENTRE_PALABRAS = re.compile(r"(?<=\w) ?/ ?(?=\w)")
_GUION_SUELTO = re.compile(r"(?<= )-+(?= )|^-+|-+$")
_GUION_ENTRE_PALABRAS = re.compile(r"(?<=\w)-(?=\w)")
_ELIPSIS_FINAL = re.compile(r"…(?= +[A-ZÁÉÍÓÚÑ¿¡]| *$)")
_CAMELLO = re.compile(r"\b[A-Za-zÁÉÍÓÚÑáéíóúñ]*[a-záéíóúñ][A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ]*\b")
_CORTE_CAMELLO = re.compile(r"(?<=[a-záéíóúñ])(?=[A-ZÁÉÍÓÚÑ])")
_INICIALES = re.compile(r"(?<![\w.])(?:[A-Z]\.){2,}")
_MAYUSCULAS_SEGUIDAS = re.compile(r"\b[A-ZÁÉÍÓÚÜÑ]{2,}(?: +[A-ZÁÉÍÓÚÜÑ]{2,})+\b")
_SIGLA = re.compile(r"\b[A-ZÁÉÍÓÚÜÑ]{2,}s?\b")
_CONSONANTE_SUELTA = re.compile(r"(?<![\wáéíóúñ])[B-DF-HJ-NP-TV-XZ](?![\wáéíóúñ.])")
_SIN_VOCALES = re.compile(r"(?<![a-zñáéíóúü])[b-df-hj-np-tv-xzñ]+(?![a-zñáéíóúü])")

_MD_CODIGO = re.compile(r"```.*?```", re.S)
_MD_ENLACE = re.compile(r"\[([^\[\]\n]{1,200})\]\([^)\s]*\)")
_MD_NEGRITA = re.compile(r"(\*\*|__)(?=[^\s*_])([^*_\n]+?)(?<=[^\s*_])\1")
_MD_ENFASIS = re.compile(r"(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])")
_MD_TITULO = re.compile(r"^ {0,3}#{1,6} +")
_MD_VINETA = re.compile(r"^ *(?:[-*+•]|>) +")

_NO_PERMITIDO = re.compile(r"[^a-zñáéíóúü,.;:?!¿¡ ]")
_ESPACIO_ANTES_SIGNO = re.compile(r" +([,.;:?!])")
_ESPACIO_TRAS_APERTURA = re.compile(r"([¿¡]) +")
_PAUSAS_SEGUIDAS = re.compile(r"[,;:][ ,;:]*[,;:]")
_PAUSA_ANTES_DE_FIN = re.compile(r"(?<![,;:])[,;:]+ *([.?!])")
_PUNTOS_SEGUIDOS = re.compile(r"\.[ .]*\.")
_PAUSA_TRAS_FIN = re.compile(r"([.!?]) *[,;:]+")
_APERTURAS_SEGUIDAS = re.compile(r"[¿¡]+(?=[¿¡])")
_APERTURA_SUELTA = re.compile(r"(?<![¿¡])[¿¡]+(?=[ ,.;:?!]|$)")
_SIGNO_PEGADO = re.compile(r"([,.;:?!])(?=[^ ,.;:?!])")
_APERTURA_PEGADA = re.compile(r"(?<=[^ ¿¡])([¿¡])")
_SIGNOS_INICIALES = re.compile(r"^[ ,.;:?!]+")
_SIGNOS_TRAS_ESPACIO = re.compile(r"(?<= )[,.;:?!]+")
_ESPACIO_SIMPLE = re.compile(r" {2,}")
_SIGNOS_REPETIDOS = re.compile(r"([,.;:?!])(?: ?\1)+")

_SIMBOLOS = {
    "&": " y ", "@": " arroba ", "+": " más ", "=": " igual a ", "#": " numeral ", "°": " grados ",
    "×": " por ", "%": " por ciento ", "§": " sección ", "—": ", ", "–": ", ", "•": ", ", "·": ", ",
    "(": ", ", ")": ", ", "[": ", ", "]": ", ", "{": ", ", "}": ", ", "→": ", ", "←": ", ", "|": ", ",
    "›": ", ", "‹": ", ", "»": " ", "«": " ", "½": " un medio ", "⅓": " un tercio ", "⅔": " dos tercios ",
    "¼": " un cuarto ", "¾": " tres cuartos ", "⅕": " un quinto ", "⅛": " un octavo ",
}
_EQUIVALENCIAS = str.maketrans({
    "ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "ð": "d", "þ": "t", "ł": "l", "đ": "d", "ı": "i",
    "’": "", "‘": "", "'": "", "`": "", "´": "",
})
_CONTROLES_ASCII = {i: " " for i in [*range(0x20), 0x7F] if chr(i) not in "\n\t"}
_FRACCIONES = frozenset("½⅓⅔¼¾⅕⅛")


# ---------------------------------------------------------------------------------------------------------------------
# Pasadas
# ---------------------------------------------------------------------------------------------------------------------


def _cifras_ascii(texto: str) -> str:
    """Cifras de cualquier escritura (árabe, índica, de ancho completo, matemáticas, superíndices, círculos) → ASCII.

    Los números romanos del bloque «Number Forms» (Ⅷ, U+2160–U+2188) se leen por su valor; las numeraciones de otras
    escrituras antiguas (cuneiforme, egea, gótica) no se leen, como las letras no latinas. Las fracciones comunes (½)
    se leen con los símbolos. ² y ³ tras m, km o cm se conservan para leer las unidades cuadradas y cúbicas. Las letras
    que no son latinas (árabe, CJK, hangul…) y los caracteres de control se vuelven espacio, los de formato (bidi,
    anchura cero, guion suave) desaparecen y los separadores de línea Unicode son saltos de línea: la voz no los lee y
    así no pegan ni separan palabras vecinas.
    """
    texto = texto.translate(_CONTROLES_ASCII)
    if texto.isascii():
        return texto
    salida = []
    anterior = ""
    for c in texto:
        if c.isascii() or (c in "²³" and anterior == "m"):
            salida.append(c)
        else:
            salida.append(_equivalente(c))
        anterior = c
    return "".join(salida)


@lru_cache(maxsize=8192)
def _equivalente(c: str) -> str:
    """Lectura de un carácter no ASCII (el ² o ³ de una unidad lo decide el contexto en `_cifras_ascii`)."""
    categoria = unicodedata.category(c)
    if categoria in ("Cf", "Cc", "Zl", "Zp"):
        return "\n" if c in "\x85\u2028\u2029" else "" if categoria == "Cf" else " "
    if not c.isnumeric():
        latina = not c.isalpha() or c in "ºª" or unicodedata.name(c, "").startswith("LATIN")
        return c if latina else " "
    if c in _FRACCIONES:
        return c
    valor = unicodedata.digit(c, None)
    if valor is not None:
        return str(valor)
    if "\u2160" <= c <= "\u2188" and _romano(c) is not None:
        return c
    return " "


def _romano(c: str) -> int | None:
    """Valor entero de un número romano del bloque «Number Forms» (Ⅷ → 8), o `None`."""
    numero = unicodedata.numeric(c, None)
    return int(numero) if numero is not None and numero == int(numero) else None


def _sub_romano(c: re.Match[str]) -> str:
    valor = _romano(c.group(0))
    return " " if valor is None else f" {cardinal(valor)} "


def _markdown(texto: str) -> str:
    """Sin formato markdown: enlaces → su texto; sin bloques de código, negritas, títulos, viñetas ni citas.

    Cada línea no vacía es una frase: si no termina en puntuación y hay varias líneas, se le agrega un punto.
    """
    texto = _MD_CODIGO.sub(" ", texto)
    texto = _MD_ENLACE.sub(r"\1", texto)
    texto = _MD_NEGRITA.sub(r"\2", texto)
    texto = _MD_ENFASIS.sub(r"\1", texto)
    texto = texto.replace("`", "")
    lineas = []
    for linea in texto.splitlines():
        linea = _MD_TITULO.sub("", linea)
        linea = _MD_VINETA.sub("", linea).strip()
        if linea:
            lineas.append(linea)
    if len(lineas) > 1:
        lineas = [linea if linea[-1] in ".,;:!?…" else linea + "." for linea in lineas]
    return " ".join(lineas)


def _sub_url(coincidencia: re.Match[str]) -> str:
    texto = coincidencia.group(0)
    cola = ""
    while texto and texto[-1] in ".,;:!?)»":
        cola = texto[-1] + cola
        texto = texto[:-1]
    texto = _ESQUEMA_URL.sub("", texto)
    texto = _WWW.sub("", texto)
    texto = _CONSULTA_URL.split(texto, maxsplit=1)[0].rstrip("/")
    return " " + _leer_direccion(texto) + cola + " "


def _sub_correo(coincidencia: re.Match[str]) -> str:
    return " " + _leer_direccion(coincidencia.group(0)) + " "


def _leer_direccion(texto: str) -> str:
    """Una URL o un correo en palabras: `.` punto, `/` barra, `@` arroba, `-` guion, `_` guion bajo."""
    nombres = {".": "punto", "/": "barra", "@": "arroba", "-": "guion", "_": "guion bajo", ":": "dos puntos"}
    partes = []
    trozos = [t for parte in _PARTES_DIRECCION.split(texto) for t in _TRAMOS_ALFANUMERICOS.findall(parte) or [parte]]
    for trozo in trozos:
        if not trozo:
            continue
        if trozo in nombres:
            partes.append(nombres[trozo])
        elif trozo.lower() in LEXICO:
            partes.append(LEXICO[trozo.lower()])
        elif trozo.isascii() and trozo.isdecimal():
            partes.append(cardinal(int(trozo)) if len(trozo) < 5 and not trozo.startswith("0") else _digitos(trozo))
        elif _pronunciable(trozo) or len(trozo) > 5:
            partes.append(trozo.lower())
        else:
            partes.append(deletrear(trozo))
    return " ".join(partes)


def _sub_abreviatura(coincidencia: re.Match[str]) -> str:
    assert coincidencia.lastindex is not None
    return _ABREVIATURA_VALORES[coincidencia.lastindex - 1]


def _sub_etc(coincidencia: re.Match[str]) -> str:
    return "etcétera" + ("." + (coincidencia.group(1) or "") if coincidencia.group(1) is not None else "")


def _dia(n: int) -> str:
    return "primero" if n == 1 else cardinal(n)


def _anio(cifras: str) -> str:
    n = int(cifras)
    if len(cifras) == 2:
        n += 2000
    return cardinal(n)


def _fecha(dia: int, mes: int, anio: str | None) -> str | None:
    if not (1 <= dia <= 31 and 1 <= mes <= 12):
        return None
    texto = f"{_dia(dia)} de {_MESES[mes - 1]}"
    if anio:
        texto += f" de {_anio(anio)}"
    return texto


def _sub_fecha_iso(c: re.Match[str]) -> str:
    return _fecha(int(c.group(3)), int(c.group(2)), c.group(1)) or c.group(0)


def _sub_fecha_barra(c: re.Match[str]) -> str:
    return _fecha(int(c.group(1)), int(c.group(2)), c.group(3)) or c.group(0)


def _sub_fecha_mes(c: re.Match[str]) -> str:
    mes = _MESES_CORTOS.get(c.group(2).lower().rstrip("."))
    if mes is None:
        return c.group(0)
    return _fecha(int(c.group(1)), mes, c.group(3)) or c.group(0)


def _sub_dia_mes(c: re.Match[str]) -> str:
    dia, mes = int(c.group(1)), int(c.group(2))
    if 1 <= dia <= 31 and 1 <= mes <= 12 and (len(c.group(2)) == 2 or dia > 12):
        return _fecha(dia, mes, None) or c.group(0)
    return f"{cardinal(dia)} de {cardinal(mes)}"


def _hora(horas: int, minutos: int, periodo: str | None) -> str:
    """«14:30» → «catorce y treinta»; «8:05 a. m.» → «ocho y cinco de la mañana»; «17:00» → «diecisiete horas»."""
    texto = cardinal((horas % 12 or 12) if periodo else horas, "f")
    if minutos:
        texto += " y " + cardinal(minutos)
    if periodo:
        if periodo.lower().startswith("a"):
            texto += " de la mañana"
        elif horas % 12 == 0:
            texto += " del mediodía"
        else:
            texto += " de la tarde" if horas % 12 < 7 else " de la noche"
    elif not minutos and horas > 12:
        texto += " horas"
    return texto


def _sub_hora(c: re.Match[str]) -> str:
    horas, minutos = int(c.group(1)), int(c.group(2) or 0)
    if horas > 24 or minutos > 59:
        return c.group(0)
    fin = "." if c.groupdict().get("fin") is not None else ""
    return _hora(horas, minutos, c.group(3)) + fin


def _sub_placa_enmascarada(c: re.Match[str]) -> str:
    """«ABC•••», «***123», «AB•12•»: letras y dígitos por su nombre, cada tramo enmascarado como «oculto»."""
    if not any(ch in _MASCARA for ch in c.group(0)):
        return c.group(0)
    partes = []
    for tramo in _TRAMO_PLACA.findall(c.group(1) + c.group(2)):
        partes.append("oculto" if not tramo.isalnum() else deletrear(tramo))
    compactas = [p for i, p in enumerate(partes) if not (p == "oculto" and i and partes[i - 1] == "oculto")]
    return " " + " ".join(compactas) + " "


def _sub_version(c: re.Match[str]) -> str:
    """«2.2», «1.0.3» → «dos punto dos»; «1.200» es un millar y no pasa por aquí."""
    texto = c.group(0)
    if _MILLARES.fullmatch(texto):
        return texto
    partes = texto.split(".")
    return " punto ".join(_digitos(p) if p.startswith("0") and len(p) > 1 else _numero(p) for p in partes)


def _sub_norma(c: re.Match[str]) -> str:
    """«1581/2012» → «mil quinientos ochenta y uno de dos mil doce»; «09/2026» → «septiembre de dos mil veintiséis»."""
    numero, anio = int(c.group(1)), int(c.group(2))
    if len(c.group(1)) <= 2 and 1 <= numero <= 12:
        return f"{_MESES[numero - 1]} de {cardinal(anio)}"
    return f"{cardinal(numero)} de {cardinal(anio)}"


def _sub_codigo(c: re.Match[str]) -> str:
    letra, cifras = c.group(1), c.group(2)
    numero = _digitos(cifras) if cifras.startswith("0") else cardinal(int(cifras))
    return f"{deletrear(letra)} {numero}"


def _sub_placa(c: re.Match[str]) -> str:
    return f" {deletrear(c.group(1))} {deletrear(c.group(2))} "


def _valor(cifras: str) -> tuple[int | None, str | None]:
    """«1.200.000,5» → (1200000, «5»); los puntos o espacios son separadores de miles.

    Con más de `MAXIMO_DIGITOS` cifras enteras el valor es `None` (se lee dígito a dígito y nunca pasa por `int`).
    """
    entero, _, decimales = cifras.partition(",")
    entero = _SEPARADOR_MILES.sub("", entero) or "0"
    return (int(entero) if len(entero) <= MAXIMO_DIGITOS else None), (decimales or None)


def _decimales(cifras: str) -> str:
    ceros = len(cifras) - len(cifras.lstrip("0"))
    resto = cifras.lstrip("0")
    if ceros + len(resto) > MAXIMO_DIGITOS:
        return _digitos(cifras)
    partes = ["cero"] * ceros
    if resto:
        partes.append(cardinal(int(resto)) if len(resto) <= 3 else _digitos(resto))
    return " ".join(partes)


def _numero(cifras: str, forma: str = "m") -> str:
    entero, decimales = _valor(cifras)
    if entero is None:
        texto = _digitos(cifras.partition(",")[0])
    else:
        texto = cardinal(entero, forma if decimales is None else "m")
    if decimales:
        texto += " coma " + _decimales(decimales)
    return texto


def _sub_dinero(c: re.Match[str]) -> str:
    simbolo = c.group(1).upper()
    entero, decimales = _valor(c.group(2))
    moneda = "dólares" if simbolo in ("USD", "US$") else "pesos"
    if entero is None:
        return f"{_numero(c.group(2))} {moneda}"
    if entero == 1 and not decimales:
        return "un dólar" if moneda == "dólares" else "un peso"
    texto = cardinal(entero, "a")
    if decimales:
        texto += " coma " + _decimales(decimales)
    elif entero and entero % 10**6 == 0:
        moneda = "de " + moneda
    return f"{texto} {moneda}"


def _sub_porcentaje(c: re.Match[str]) -> str:
    signo = "menos " if c.group(1) else ""
    return f"{signo}{_numero(c.group(2))} por ciento"


def _sub_ordinal(c: re.Match[str]) -> str:
    n = int(c.group(1))
    marca = c.group(2).lower()
    femenino = marca in ("ª", "a", "ra", "da", "ta", "ma", "va", "na")
    apocope = marca == "er" or (not femenino and _genero(c.group(3)) is not None)
    return ordinal(n, femenino, apocope) + (c.group(3) and " " + c.group(3) or "")


def _sub_telefono(c: re.Match[str]) -> str:
    grupos = [g for g in c.groups() if g]
    prefijo = "más " if c.group(0).lstrip().startswith("+") else ""
    return " " + prefijo + ", ".join(_digitos(g) for g in grupos) + " "


def _sub_linea(c: re.Match[str]) -> str:
    return f"{c.group(1)} {'numeral ' if c.group(2) else ''}{_digitos(c.group(3))}"


def _sub_unidad(c: re.Match[str]) -> str:
    cifras, unidad = c.group(1), c.group(2)
    singular, plural = _UNIDADES_MEDIDA[unidad.lower()]
    uno = cifras in ("1", "1,0")
    return f"{cifras} {singular if uno else plural}"


def _sub_rango(c: re.Match[str]) -> str:
    return f"{c.group(1)} a {c.group(2)}"


def _sub_numero(texto: str) -> str:
    def reemplazo(c: re.Match[str]) -> str:
        negativo, entero, decimales = c.group(1), c.group(2), c.group(3)
        limpio = _SEPARADOR_MILES.sub("", entero)
        signo = " menos " if negativo else " "
        if decimales is None and (len(limpio) >= 6 and limpio == entero or (len(limpio) > 1 and limpio[0] == "0")):
            return signo + _digitos(limpio) + " "
        if len(limpio) > MAXIMO_DIGITOS:
            return signo + _digitos(limpio) + " "
        siguiente = _PALABRA_SIGUIENTE.match(texto, c.end())
        forma = "m" if decimales else _forma_por_siguiente(siguiente.group(1) if siguiente else None)
        return signo + _numero(limpio + (decimales or ""), forma) + " "

    return _NUMERO.sub(reemplazo, texto)


def _sub_sigla(c: re.Match[str]) -> str:
    palabra = c.group(0)
    clave = palabra.lower()
    if clave in LEXICO:
        return LEXICO[clave]
    if clave in _PALABRAS_CORTAS_MAYUSCULAS or any(ch in "ÁÉÍÓÚÜÑ" for ch in palabra):
        return clave
    plural = palabra.endswith("s") and palabra[:-1].isupper() and len(palabra) > 2
    base = palabra[:-1] if plural else palabra
    if len(base) >= 4 and _pronunciable(base):
        return clave
    return deletrear(base) + ("s" if plural else "")


def _sub_sin_vocales(c: re.Match[str]) -> str:
    """Un tramo sin vocales se deletrea («js» → «jota ese», «bcdf» → «be ce de efe»)."""
    return deletrear(c.group(0))


def _dividir_camello(c: re.Match[str]) -> str:
    palabra = c.group(0)
    if palabra.lower() in LEXICO:
        return LEXICO[palabra.lower()]
    return _CORTE_CAMELLO.sub(" ", palabra)


def _sub_lexico(c: re.Match[str]) -> str:
    return LEXICO[c.group(0).lower()]


_LEXICO_PALABRA = re.compile(
    rf"(?<![{_LETRA_O_CIFRA}])(?:" + "|".join(re.escape(k) for k in sorted(LEXICO, key=len, reverse=True)
                                              if k.isalnum())
    + rf")(?![{_LETRA_O_CIFRA}])",
    re.I,
)


def _frases_en_mayusculas(c: re.Match[str]) -> str:
    """Varias palabras seguidas en mayúsculas son un titular, no siglas: se leen como palabras (salvo el léxico)."""
    palabras = c.group(0).split()
    if all(p.lower() in LEXICO or not _pronunciable(p) for p in palabras):
        return c.group(0)
    return " ".join(LEXICO.get(p.lower(), p.lower()) if p.lower() in LEXICO or _pronunciable(p) or
                    p.lower() in _PALABRAS_CORTAS_MAYUSCULAS else p for p in palabras)


def _sub_iniciales(c: re.Match[str]) -> str:
    return " " + deletrear(c.group(0).replace(".", "")) + " "


def _sub_simbolo(c: re.Match[str]) -> str:
    return _SIMBOLOS.get(c.group(0), c.group(0))


_SIMBOLO = re.compile("|".join(re.escape(s) for s in _SIMBOLOS))


def _letras_espanolas(texto: str) -> str:
    """Solo letras españolas: á é í ó ú ü ñ se conservan; otras tildes (à, ç, ö) se quitan."""
    if texto.isascii():
        return texto
    return "".join(c if c.isascii() else _sin_tilde_ajena(c) for c in texto)


@lru_cache(maxsize=8192)
def _sin_tilde_ajena(c: str) -> str:
    if c in "áéíóúüñÁÉÍÓÚÜÑ":
        return c
    return "".join(d for d in unicodedata.normalize("NFD", c) if not unicodedata.combining(d))


def _mas_fuerte(c: re.Match[str]) -> str:
    signos = c.group(0)
    for signo in (":", ";"):
        if signo in signos:
            return signo
    return ","


def _puntuacion(texto: str) -> str:
    """Deja palabras y `, . ; : ? ! ¿ ¡` con el espaciado de la escritura; colapsa repeticiones y pausas vacías.

    Dos vueltas: quitar un signo suelto puede juntar otros dos que la primera vuelta ya había pasado.
    """
    texto = _NO_PERMITIDO.sub(" ", texto)
    return _limpiar_signos(_limpiar_signos(texto))


def _limpiar_signos(texto: str) -> str:
    texto = _ESPACIO_SIMPLE.sub(" ", texto)
    texto = _SIGNOS_REPETIDOS.sub(r"\1", texto)
    texto = _ESPACIO_ANTES_SIGNO.sub(r"\1", texto)
    texto = _ESPACIO_TRAS_APERTURA.sub(r"\1", texto)
    texto = _PAUSAS_SEGUIDAS.sub(_mas_fuerte, texto)
    texto = _PAUSA_ANTES_DE_FIN.sub(r"\1", texto)
    texto = _PUNTOS_SEGUIDOS.sub(".", texto)
    texto = _PAUSA_TRAS_FIN.sub(r"\1", texto)
    texto = _APERTURAS_SEGUIDAS.sub("", texto)
    texto = _APERTURA_SUELTA.sub("", texto)
    texto = _SIGNO_PEGADO.sub(r"\1 ", texto)
    texto = _APERTURA_PEGADA.sub(r" \1", texto)
    texto = _SIGNOS_INICIALES.sub("", texto)
    texto = _SIGNOS_TRAS_ESPACIO.sub("", texto)
    return _ESPACIO_SIMPLE.sub(" ", texto).strip()


def normalizar(texto: str) -> str:
    """Texto español → palabras en minúscula y puntuación `, . ; : ? ! ¿ ¡`, listo para `fonemizar`.

    Nunca lanza con un `str`, no descarta contenido legible y la salida no pasa de
    `FACTOR_EXPANSION × len(texto) + HOLGURA_EXPANSION` caracteres.
    """
    texto = _letras_espanolas(_cifras_ascii(unicodedata.normalize("NFC", texto)).translate(_EQUIVALENCIAS))
    texto = _markdown(texto)
    texto = _ESPACIOS.sub(" ", texto)
    texto = _EMOJI.sub(" ", texto)
    texto = _ELIPSIS.sub("…", texto)

    texto = _CORREO.sub(_sub_correo, texto)
    texto = _URL.sub(_sub_url, texto)
    texto = _PLACA_ENMASCARADA.sub(_sub_placa_enmascarada, texto)
    texto = _ENMASCARADO.sub(" oculto ", texto)
    texto = _SIMBOLO_REPETIDO.sub(r"\1", texto)

    for patron, valor in _LEXICO_ESPECIAL:
        texto = patron.sub(valor, texto)
    texto = _LEXICO_PALABRA.sub(_sub_lexico, texto)

    texto = _ETC.sub(_sub_etc, texto)
    texto = _ABREVIATURA.sub(_sub_abreviatura, texto)

    texto = _FECHA_ISO.sub(_sub_fecha_iso, texto)
    texto = _FECHA_BARRA.sub(_sub_fecha_barra, texto)
    texto = _FECHA_MES.sub(_sub_fecha_mes, texto)
    texto = _HORA_PERIODO.sub(_sub_hora, texto)
    texto = _HORA.sub(_sub_hora, texto)
    texto = _NORMA.sub(_sub_norma, texto)
    texto = _DIA_MES.sub(_sub_dia_mes, texto)

    texto = _DINERO.sub(_sub_dinero, texto)
    texto = _PORCENTAJE.sub(_sub_porcentaje, texto)
    texto = _CODIGO.sub(_sub_codigo, texto)
    texto = _PLACA.sub(_sub_placa, texto)
    texto = _ORDINAL.sub(_sub_ordinal, texto)
    texto = _TELEFONO.sub(_sub_telefono, texto)
    texto = _LINEA_EMERGENCIA.sub(_sub_linea, texto)
    texto = _NUMERAL_CIFRA.sub(" número ", texto)
    texto = _UNIDAD.sub(_sub_unidad, texto)
    texto = _RANGO.sub(_sub_rango, texto)
    texto = _ALFANUMERICO_LARGO.sub(lambda c: " " + deletrear(c.group(0)) + " ", texto)
    texto = _LETRA_CIFRA.sub(" ", texto)
    texto = _ETC.sub(_sub_etc, texto)
    texto = _VERSION.sub(_sub_version, texto)
    texto = _sub_numero(texto)

    texto = _BARRA_ENTRE_PALABRAS.sub(" o ", texto)
    texto = _ROMANO.sub(_sub_romano, texto)
    texto = _SIMBOLO.sub(_sub_simbolo, texto)
    texto = _GUION_SUELTO.sub(", ", texto)
    texto = _GUION_ENTRE_PALABRAS.sub(" ", texto)
    texto = _ELIPSIS_FINAL.sub(".", texto)
    texto = texto.replace("…", ",")

    texto = _CAMELLO.sub(_dividir_camello, texto)
    texto = _LEXICO_PALABRA.sub(_sub_lexico, texto)
    texto = _INICIALES.sub(_sub_iniciales, texto)
    texto = _MAYUSCULAS_SEGUIDAS.sub(_frases_en_mayusculas, texto)
    texto = _SIGLA.sub(_sub_sigla, texto)
    texto = _CONSONANTE_SUELTA.sub(lambda c: deletrear(c.group(0)), texto)

    texto = texto.lower()
    texto = _SIN_VOCALES.sub(_sub_sin_vocales, texto)
    return _puntuacion(texto)
