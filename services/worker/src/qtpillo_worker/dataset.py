"""Incorporación de muestras al corpus privado y estado observable del dataset.

El módulo opera sobre el filesystem privado (ruta_privada) y un manifiesto
declarativo (CSV o JSON). Su responsabilidad es la frontera entre «lo que el
operador declara» y «lo que efectivamente puede correr el motor»: lee cada fila
del manifiesto, busca el binario, calcula el sha256 real, lo compara con el
declarado, verifica unicidad y devuelve el `EstadoCorpus` actualizado.

NO escribe directamente en la base de datos: el módulo expone
`_persistir_muestra` y `_actualizar_distribucion` como puntos de inyección. El
consumidor (worker o backoffice) entrega un callback de persistencia real;
los tests lo inyectan como lambda. Esto mantiene el módulo PURO y testeable
sin Postgres.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from qtpillo_pixelguard.dataset import (
    CATEGORIAS_MUESTRA,
    DeclaracionMuestra,
    EstadoCorpus,
    MuestraInvalida,
    PARTICIONES_VALIDAS,
    VersionIncompleta,
)
from qtpillo_pixelguard.contratos import sanear_texto

from .adaptadores.storage import SHA256_RE

# Causas canónicas de exclusión: invariantes string (sin PII) que se filtran
# luego en cualquier consumidor que muestre exclusiones.
CAUSAS_EXCLUSION: tuple[str, ...] = (
    "binario_no_encontrado",
    "binario_ilegible",
    "sha256_no_coincide",
    "categoria_invalida",
    "split_invalido",
    "sin_categoria",
    "duplicado_exacto",
    "dataset_version_distinta",
    "tamano_excede_limite",
    "binario_no_subido",
)

# Límite por muestra sin fila vigente de `dataset_limites`: 16 MiB.
LIMITE_BYTES_DEFECTO = 16777216

# Clases del reporte de incorporación (toda muestra válida queda incorporada).
CLASES_INCORPORACION: tuple[str, ...] = (
    "nueva",
    "reutilizada",
    "duplicado_contenido_existente",
)

PersistirCallback = Callable[[dict[str, Any]], Optional[str]]
"""Devuelve el id (uuid) de la muestra persistida, o None si la fila ya existía."""

ActualizarDistribucionCallback = Callable[[dict[str, Any]], None]
"""Recibe un dict con conteos finales por (version_id, categoria)."""


@dataclass(frozen=True)
class _Identidad:
    """Identidad criptográfica + física calculada de un archivo."""

    sha256: str
    tamano_bytes: int


def _bytes_a_chunks(ruta: str, *, chunk: int = 65536) -> Iterable[bytes]:
    """Lee un archivo en chunks; usa generator para no cargar el binario completo."""
    with open(ruta, "rb") as fh:
        while True:
            parte = fh.read(chunk)
            if not parte:
                return
            yield parte


def calcular_identidad(ruta_binario: str) -> tuple[str, dict[str, Any]]:
    """Calcula sha256 + tamaño (+ mime/dimensiones si están disponibles).

    Devuelve (sha256, metadatos). NO lee el archivo completo a memoria:
    hashea por chunks para que un binario grande no descontrole la RAM.

    Para dimensiones (`ancho_px`, `alto_px`) y mime se usa PIL si está
    disponible; si no, devuelve None para esos campos. Esta rama es opcional:
    el motor no las necesita para incorporar.
    """
    ruta = Path(ruta_binario)
    if not ruta.is_file():
        raise MuestraInvalida(f"binario no encontrado: {ruta_binario}")
    if not os.access(ruta_binario, os.R_OK):
        raise MuestraInvalida(f"binario ilegible: {ruta_binario}")

    digest = hashlib.sha256()
    tamano = 0
    for chunk in _bytes_a_chunks(ruta_binario):
        digest.update(chunk)
        tamano += len(chunk)
    sha = digest.hexdigest()
    if not SHA256_RE.match(sha):
        raise MuestraInvalida(f"sha256 calculado no válido: {sha[:12]}…")

    metadatos: dict[str, Any] = {"tamano_bytes": tamano}
    try:
        from PIL import Image  # type: ignore[import-not-found]

        from neuralmask.imagen_segura import FORMATOS_ADMITIDOS
        with Image.open(ruta_binario, formats=list(FORMATOS_ADMITIDOS)) as img:
            metadatos["ancho_px"] = int(img.width)
            metadatos["alto_px"] = int(img.height)
            metadatos["mime"] = str(img.format).lower()
    except Exception:  # noqa: BLE001
        # PIL no disponible o archivo no es imagen legible: mantenemos tamaño,
        # NO abortamos. La incorporación NO exige saber dimensiones.
        metadatos.setdefault("ancho_px", None)
        metadatos.setdefault("alto_px", None)
        metadatos.setdefault("mime", None)

    return sha, metadatos


def _validar_fila(fila: dict[str, Any]) -> DeclaracionMuestra:
    """Construye un DeclaracionMuestra desde una fila cruda del CSV/JSON.

    Aplica saneado de notas (sin PII), normaliza campos y rechaza la fila si
    falta `nombre_archivo`/`archivo`, `categoria`/`categoria_fraude`, `split`
    o `dataset_version`. El sha256 es opcional en la declaración (puede ser
    declarado o calculado).
    """
    nombre = fila.get("nombre_archivo") or fila.get("archivo")
    if not nombre:
        raise MuestraInvalida("manifesto: fila sin nombre_archivo/archivo")

    # categoria ya se valida/normaliza dentro de _payload_desde_fila.
    if not (fila.get("categoria") or fila.get("categoria_fraude")):
        raise MuestraInvalida("manifesto: categoria ausente")

    split = fila.get("split")
    if split not in PARTICIONES_VALIDAS:
        raise MuestraInvalida(f"manifesto: split {split!r} inválido")

    if "dataset_version" not in fila or not fila["dataset_version"]:
        raise MuestraInvalida("manifesto: dataset_version ausente")

    sha = fila.get("sha256")
    if sha is not None and sha != "" and not SHA256_RE.match(str(sha)):
        raise MuestraInvalida(f"manifesto: sha256 declarado no es hex 64: {sha!r}")

    notas = fila.get("notas")
    if isinstance(notas, str) and notas:
        fila = {**fila, "notas": sanear_texto(notas, max_chars=500)}

    payload = _payload_desde_fila(fila)
    return DeclaracionMuestra(**payload)


def _payload_desde_fila(fila: dict[str, Any]) -> dict[str, Any]:
    """Mapea una fila cruda del manifiesto al dict del modelo Pydantic.

    Acepta ambos nombres de columna: 'categoria_fraude' (formato del README de
    `datasets/`) y 'categoria' (formato del modelo). El resto de campos pasan
    1:1 a DeclaracionMuestra.
    """
    # El CSV del README usa 'categoria_fraude' con valores descriptivos que
    # mapeamos a las 6 categorías del modelo.
    categoria_cruda = (
        fila.get("categoria")
        or fila.get("categoria_fraude")
        or ""
    )
    categoria = _normalizar_categoria(str(categoria_cruda))
    out: dict[str, Any] = {
        "nombre_archivo": str(
            fila.get("nombre_archivo")
            or fila.get("archivo")
            or ""
        ).strip(),
        "categoria": categoria,
        "etiqueta_fraude": _bool_desde(fila.get("etiqueta_fraude"), categoria=categoria),
        "etiqueta_plagio": _bool_desde(fila.get("etiqueta_plagio"), default=False),
        "generador": fila.get("generador"),
        "codigo_esperado": fila.get("codigo_esperado"),
        "literal_esperado": fila.get("literal_esperado"),
        "placa_esperada": fila.get("placa_esperada"),
        "licencia": str(fila.get("licencia") or "CC-BY-4.0"),
        "fuente": fila.get("fuente"),
        "origen_captura": fila.get("origen_captura", "desconocido"),
        "dataset_version": str(fila["dataset_version"]).strip(),
        "split": str(fila["split"]).strip(),
        "sha256": fila.get("sha256"),
        "notas": fila.get("notas"),
        "etiquetas_recaptura": fila.get("etiquetas_recaptura"),
        "etiquetas_splicing": fila.get("etiquetas_splicing"),
        "variantes": _variantes_desde(fila.get("variantes")),
    }
    return out


def _variantes_desde(valor: Any) -> list[str]:
    """Normaliza el campo `variantes` del manifiesto a una lista cerrada."""
    if valor is None or valor == "":
        return []
    if isinstance(valor, str):
        crudos = [parte.strip() for parte in valor.replace("|", ",").split(",")]
    elif isinstance(valor, (list, tuple, set)):
        crudos = [str(parte).strip() for parte in valor]
    else:
        raise MuestraInvalida("manifesto: variantes debe ser lista o texto separado por comas")
    return [crudo for crudo in crudos if crudo]


# Mapeo entre el texto libre del CSV (formato README) y la categoría canónica
# del modelo. Es pequeño y auditables: si no aparece una categoría, es un
# error del operador que el run falla con causa clara.
_MAPA_CATEGORIAS: dict[str, str] = {
    "autentica_calle": "autentica",
    "autentica": "autentica",
    "recaptura": "recaptura",
    "recaptura_pantalla": "recaptura",
    "editada": "editada",
    "spliced": "editada",
    "ia_generada": "ia_generada",
    "generada_ia": "ia_generada",
    "duplicada": "duplicada",
    "reciclada": "duplicada",
    "adversarial": "adversarial",
}


def _normalizar_categoria(valor: str) -> str:
    if not valor:
        raise MuestraInvalida("manifesto: categoria ausente")
    v = valor.strip().lower()
    if v in _MAPA_CATEGORIAS:
        return _MAPA_CATEGORIAS[v]
    if v in CATEGORIAS_MUESTRA:
        return v
    raise MuestraInvalida(f"manifesto: categoria {valor!r} no reconocida")


def _bool_desde(valor: Any, *, categoria: Optional[str] = None,
                default: Optional[bool] = None) -> bool:
    """Coercea valores de un manifiesto CSV a bool.

    En CSV todo es string; aceptamos variações: 'true'/'false', '1'/'0', 'sí'.
    Si falta, infiere desde la categoría: autentica y adversarial son
    etiqueta_fraude=False por convención del modelo en dataset_muestras.
    """
    if isinstance(valor, bool):
        return valor
    if valor is None:
        if default is not None:
            return default
        if categoria in ("autentica", "adversarial"):
            return False
        return True  # por defecto: editada/recaptura/ia_generada/duplicada
    s = str(valor).strip().lower()
    if s in ("1", "true", "t", "si", "sí", "yes", "y"):
        return True
    if s in ("0", "false", "f", "no", "n", ""):
        return False
    return default if default is not None else False


def leer_manifesto(ruta_manifesto: str) -> list[DeclaracionMuestra]:
    """Lee un manifiesto (CSV o JSON) y devuelve una lista de DeclaracionMuestra.

    Lanza `MuestraInvalida` si la forma del archivo es incorrecta o si una
    fila no cumple el contrato. La forma del CSV es la del README de
    `datasets/` (9 columnas); el JSON es un array de objetos con las claves
    equivalentes.
    """
    ruta = Path(ruta_manifesto)
    if not ruta.is_file():
        raise MuestraInvalida(f"manifesto no encontrado: {ruta_manifesto}")
    sufijo = ruta.suffix.lower()
    filas_crudas: list[dict[str, Any]] = []
    if sufijo in (".csv", ""):
        with open(ruta_manifesto, encoding="utf-8") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                filas_crudas.append({k: v for k, v in row.items() if v != ""})
    elif sufijo == ".json":
        with open(ruta_manifesto, encoding="utf-8") as fh:
            contenido = json.load(fh)
        if not isinstance(contenido, list):
            raise MuestraInvalida("manifesto JSON debe ser un array de objetos")
        for fila in contenido:
            if not isinstance(fila, dict):
                raise MuestraInvalida("manifesto JSON: cada fila debe ser un objeto")
            filas_crudas.append(fila)
    else:
        raise MuestraInvalida(f"manifesto: extensión no soportada {sufijo!r}")

    declaraciones: list[DeclaracionMuestra] = []
    for fila in filas_crudas:
        declaraciones.append(_validar_fila(fila))
    return declaraciones


class IncorporadorMuestras:
    """Estado encapsulado de la incorporación: incremental y testeable.

    El motor productor de la versión construye un IncorporadorMuestras, lo
    alimenta muestra a muestra con `incorporar_una()` y al final llama a
    `estado()` para obtener `EstadoCorpus`. Las funciones públicas
    `incorporar_muestras` y `consultar_estado_corpus` envuelven esta clase.
    """

    def __init__(self, version_id: str, cantidad_objetivo: int = 45,
                 persistir: Optional[PersistirCallback] = None,
                 actualizar_distribucion: Optional[ActualizarDistribucionCallback] = None,
                 limite_bytes: int = LIMITE_BYTES_DEFECTO,
                 identidades_previas: Iterable[tuple[str, str, str]] = ()) -> None:
        if not version_id:
            raise VersionIncompleta("incorporacion: version_id requerido")
        self.version_id = version_id
        self.cantidad_objetivo = max(1, int(cantidad_objetivo))
        self.limite_bytes = int(limite_bytes)
        # Identidades (sha256, categoria, nombre_archivo) ya persistidas: distinguen una
        # reutilización con la misma identidad de un contenido bajo otra identidad.
        self._identidades_previas: set[tuple[str, str, str]] = {
            (str(sha), str(cat), str(nombre)) for sha, cat, nombre in identidades_previas
        }
        self._sha_vistos: set[str] = set()
        self._excluidas: list[dict[str, Any]] = []
        self._validas: list[dict[str, Any]] = []
        self._distribucion: dict[str, dict[str, int]] = defaultdict(
            lambda: {"declarada": 0, "encontrada": 0, "valida": 0, "excluida": 0})
        self._persistir = persistir
        self._actualizar_distribucion = actualizar_distribucion

    @property
    def validas(self) -> list[dict[str, Any]]:
        return list(self._validas)

    @property
    def excluidas(self) -> list[dict[str, Any]]:
        return list(self._excluidas)

    @property
    def distribucion(self) -> dict[str, dict[str, int]]:
        return {c: dict(contadores) for c, contadores in self._distribucion.items()}

    def registrar_declaracion(self, declaracion: DeclaracionMuestra) -> None:
        """Acumula distribucion declarada. No incorpora el binario."""
        self._distribucion[declaracion.categoria]["declarada"] += 1

    def incorporar_una(self, declaracion: DeclaracionMuestra,
                       ruta_binario: Optional[str],
                       clave_storage: Optional[str] = None, *,
                       reutilizada: bool = False) -> dict[str, Any]:
        """Procesa UNA declaración + su binario. Devuelve observabilidad.

        Es la UNIDAD DE TRABAJO del incorporador: cada llamada procesa
        exactamente una muestra y devuelve un dict con `estado` (`valida` o
        `excluida`), `causa` (si fue excluida) y los datos para que el
        caller pueda persistir.

        `clave_storage` es la clave de contenido (el sha256) con la que el
        binario vive en Storage. Sin ella NO hay incorporación: la fila quedaría
        apuntando a una ruta local inutilizable, así que se excluye
        `binario_no_subido`. `reutilizada` indica que el contenido ya existía en
        el mapa de la subida; con la misma identidad `(categoria, nombre_archivo,
        sha256)` la clase es `reutilizada`, y bajo otra identidad
        `duplicado_contenido_existente`.
        """
        self.registrar_declaracion(declaracion)
        if declaracion.dataset_version is None:
            raise MuestraInvalida("manifesto: dataset_version ausente")

        # 1. ¿Está el binario en la ruta privada?
        if ruta_binario is None or not Path(ruta_binario).is_file():
            return self._excluir(declaracion, "binario_no_encontrado",
                                 ruta_binario=ruta_binario)

        # 2. Calcular identidad real.
        try:
            sha_real, metadatos = calcular_identidad(ruta_binario)
        except MuestraInvalida as exc:
            return self._excluir(declaracion, "binario_ilegible",
                                 mensaje=str(exc), ruta_binario=ruta_binario)

        # 3. Comparar con sha256 declarado (si lo hay).
        if declaracion.sha256 is not None and sha_real != declaracion.sha256:
            return self._excluir(declaracion, "sha256_no_coincide",
                                 declaracion_sha=declaracion.sha256, real_sha=sha_real)

        # 4. Límite por muestra: se mide tras la identidad y antes de cualquier
        #    incorporación; un archivo que lo supera se excluye sin recomprimir.
        tamano = metadatos.get("tamano_bytes")
        if tamano is not None and int(tamano) > self.limite_bytes:
            return self._excluir(declaracion, "tamano_excede_limite",
                                 sha256=sha_real, tamano_bytes=int(tamano))

        # 5. Duplicado por sha256 DENTRO de la corrida.
        if sha_real in self._sha_vistos:
            return self._excluir(declaracion, "duplicado_exacto",
                                 sha256=sha_real, ruta_binario=ruta_binario)

        # 6. Sin clave de Storage no hay incorporación: persistir la ruta local
        #    dejaría una fila que puede validarse y activar una versión parcial.
        if clave_storage is None:
            return self._excluir(declaracion, "binario_no_subido", sha256=sha_real)

        # 7. Válida: registrar.
        self._sha_vistos.add(sha_real)
        if not reutilizada:
            clase = "nueva"
        elif (sha_real, declaracion.categoria, declaracion.nombre_archivo) in self._identidades_previas:
            clase = "reutilizada"
        else:
            clase = "duplicado_contenido_existente"
        muestra_dict: dict[str, Any] = {
            "version_id": self.version_id,
            "nombre_archivo": declaracion.nombre_archivo,
            "categoria": declaracion.categoria,
            "etiqueta_fraude": declaracion.etiqueta_fraude,
            "etiqueta_plagio": declaracion.etiqueta_plagio,
            "generador": declaracion.generador,
            "codigo_esperado": declaracion.codigo_esperado,
            "literal_esperado": declaracion.literal_esperado,
            "placa_esperada": declaracion.placa_esperada,
            "licencia": declaracion.licencia,
            "fuente": declaracion.fuente,
            "origen_captura": declaracion.origen_captura,
            "dataset_version": declaracion.dataset_version,
            "split": declaracion.split,
            "sha256": sha_real,
            "tamano_bytes": metadatos.get("tamano_bytes"),
            "ancho_px": metadatos.get("ancho_px"),
            "alto_px": metadatos.get("alto_px"),
            "mime": metadatos.get("mime"),
            "ruta_storage": clave_storage,
            "clase": clase,
            "notas": declaracion.notas,
            "etiquetas_recaptura": (
                declaracion.etiquetas_recaptura.model_dump(exclude_none=True)
                if declaracion.etiquetas_recaptura is not None
                else None
            ),
            "etiquetas_ia_generada": (
                {"variantes": list(declaracion.variantes)}
                if declaracion.variantes
                else None
            ),
            "etiquetas_splicing": (
                declaracion.etiquetas_splicing.model_dump(exclude_none=True)
                if declaracion.etiquetas_splicing is not None
                else None
            ),
        }
        muestra_id: Optional[str] = None
        if self._persistir is not None:
            muestra_id = self._persistir(muestra_dict)
            if isinstance(muestra_id, str) and muestra_id:
                muestra_dict["muestra_id"] = muestra_id

        self._validas.append(muestra_dict)
        self._distribucion[declaracion.categoria]["encontrada"] += 1
        self._distribucion[declaracion.categoria]["valida"] += 1
        return {"estado": "valida",
                "muestra_id": muestra_id,
                "sha256": sha_real,
                "categoria": declaracion.categoria,
                "clase": clase}

    def consolidar(self) -> None:
        """Llama al callback de actualización de distribución si está inyectado."""
        if self._actualizar_distribucion is None:
            return
        for categoria, contadores in self._distribucion.items():
            self._actualizar_distribucion({
                "version_id": self.version_id,
                "categoria": categoria,
                **contadores,
            })

    def estado(self) -> EstadoCorpus:
        """Devuelve el estado observable del corpus tras incorporar.

        `cantidad_encontrada` cuenta las muestras efectivamente incorporadas
        (las válidas que quedan en `dataset_muestras`), para mantenerse
        alineado con la RPC `dataset_estado_corpus`. El contador
        `_distribucion[categoria]["encontrada"]` es OTRO: cuenta toda
        declaración procesada (válida + excluida) porque así lo exige el CHECK
        `dataset_distribucion_cantidades`; ese contador se consolida vía
        `consolidar()`/`IncorporadorMuestras.distribucion`.
        """
        cantidad_validas = sum(c["valida"] for c in self._distribucion.values())
        cantidad_excluidas = sum(c["excluida"] for c in self._distribucion.values())
        cantidad_encontrada = cantidad_validas
        categorias_incompletas = [
            cat for cat in CATEGORIAS_MUESTRA
            if cat not in self._distribucion or self._distribucion[cat]["valida"] == 0
        ]
        particiones_presentes: set[str] = set()
        for muestra in self._validas:
            particiones_presentes.add(muestra["split"])
        particiones_incompletas = [
            split for split in PARTICIONES_VALIDAS if split not in particiones_presentes
        ]
        declaraciones_faltantes = [
            cat for cat in CATEGORIAS_MUESTRA
            if cat not in self._distribucion or self._distribucion[cat]["declarada"] == 0
        ]

        # Estado: 'listo' requiere las 6 categorías representadas Y el conteo
        # total alcanza el objetivo. 'esperando_corpus' si no seincorporó
        # NADA todavía. 'incompleto' en cualquier punto intermedio.
        if cantidad_encontrada == 0:
            estado = "esperando_corpus"
        elif not categorias_incompletas and not particiones_incompletas \
                and cantidad_validas >= self.cantidad_objetivo:
            estado = "listo"
        else:
            estado = "incompleto"

        return EstadoCorpus(
            estado=estado,  # type: ignore[arg-type]
            cantidad_esperada=self.cantidad_objetivo,
            cantidad_encontrada=cantidad_encontrada,
            cantidad_valida=cantidad_validas,
            cantidad_excluida=cantidad_excluidas,
            categorias_incompletas=categorias_incompletas,
            particiones_incompletas=particiones_incompletas,
            declaraciones_faltantes=declaraciones_faltantes,
            referencia_validacion=None,
        )

    # --- internos ------------------------------------------------------------

    def _excluir(self, declaracion: DeclaracionMuestra, causa: str,
                 **detalle: Any) -> dict[str, Any]:
        if causa not in CAUSAS_EXCLUSION:
            # Cualquier causa fuera del whitelist es contrato roto: el consumidor
            # no debe ver PII nunca en este campo.
            causa = "excluida"
        registro = {
            "version_id": self.version_id,
            "categoria": declaracion.categoria,
            "nombre_archivo": declaracion.nombre_archivo,
            "dataset_version": declaracion.dataset_version,
            "causa": causa,
        }
        for clave, valor in detalle.items():
            if clave in ("ruta_binario", "mensaje", "declaracion_sha", "real_sha"):
                continue  # PII potencial: no se filtra fuera de la exclusión
            registro[clave] = valor
        self._excluidas.append(registro)
        # `encontrada` cuenta TODA declaración procesada, incluidas las
        # excluidas (p. ej. `binario_no_encontrado`). El camino válido también
        # incrementa `encontrada`, de modo que se mantiene la invariante
        # `valida + excluida == encontrada` que exige el CHECK
        # `dataset_distribucion_cantidades` (33_dataset_gobierno.sql).
        self._distribucion[declaracion.categoria]["encontrada"] += 1
        self._distribucion[declaracion.categoria]["excluida"] += 1
        return {"estado": "excluida", "causa": causa,
                "categoria": declaracion.categoria}


def incorporar_muestras(
    version_id: str,
    manifiesto_ruta: str,
    ruta_privada: str,
    *,
    cantidad_objetivo: int = 45,
    persistir: Optional[PersistirCallback] = None,
    actualizar_distribucion: Optional[ActualizarDistribucionCallback] = None,
    claves_storage: Optional[dict[tuple[str, str], str]] = None,
    limite_bytes: int = LIMITE_BYTES_DEFECTO,
    identidades_previas: Iterable[tuple[str, str, str]] = (),
) -> EstadoCorpus:
    """Lee el manifiesto, incorpora cada muestra y devuelve el estado final.

    `persistir` y `actualizar_distribucion` son callbacks de inyección: cuando
    llega el adaptador Postgres, se entrega la lambda real; los tests los pasan
    vacíos (None). Esto aísla la LÓGICA de incorporación (pura) del lado SQL
    (infraestructura).

    `claves_storage` mapea `(categoria, nombre_archivo)` a la clave de contenido;
    sin clave la muestra se excluye `binario_no_subido`. `limite_bytes` e
    `identidades_previas` se propagan al incorporador.
    """
    declaraciones = leer_manifesto(manifiesto_ruta)
    incorporador = IncorporadorMuestras(
        version_id=version_id,
        cantidad_objetivo=cantidad_objetivo,
        persistir=persistir,
        actualizar_distribucion=actualizar_distribucion,
        limite_bytes=limite_bytes,
        identidades_previas=identidades_previas,
    )
    base = Path(ruta_privada) if ruta_privada else None
    claves = claves_storage or {}
    for declaracion in declaraciones:
        candidatos = []
        if base is not None:
            candidatos.append(base / declaracion.nombre_archivo)
        ruta = next((str(p) for p in candidatos if p.is_file()), None)
        clave = claves.get((declaracion.categoria, declaracion.nombre_archivo))
        incorporador.incorporar_una(declaracion, ruta, clave_storage=clave)
    incorporador.consolidar()
    return incorporador.estado()


def consultar_estado_corpus(
    version_id: str,
    *,
    cantidad_objetivo: int = 45,
    muestras: Optional[list[dict[str, Any]]] = None,
    publicaciones: Optional[dict[str, dict[str, int]]] = None,
) -> EstadoCorpus:
    """Devuelve el estado observable sin tocar la base.

    Si se le pasa `muestras` y `publicaciones` (poblados por un lector SQL),
    los usa. Si no, devuelve el estado «esperando corpus» con el conteo
    objetivo, exactamente cómo se ve un proyecto recién inicializado.
    """
    if not muestras and not publicaciones:
        return EstadoCorpus(
            estado="esperando_corpus",
            cantidad_esperada=cantidad_objetivo,
            cantidad_encontrada=0,
            cantidad_valida=0,
            cantidad_excluida=0,
            categorias_incompletas=list(CATEGORIAS_MUESTRA),
            particiones_incompletas=list(PARTICIONES_VALIDAS),
            declaraciones_faltantes=list(CATEGORIAS_MUESTRA),
            referencia_validacion=None,
        )

    distribucion: dict[str, dict[str, int]] = defaultdict(
        lambda: {"declarada": 0, "encontrada": 0, "valida": 0, "excluida": 0})
    if publicaciones:
        for cat, contadores in publicaciones.items():
            for clave, valor in contadores.items():
                distribucion[cat][clave] = int(valor or 0)

    particiones_vistas: set[str] = set()
    cantidad_encontrada = 0
    for muestra in muestras or []:
        categoria = muestra.get("categoria")
        if categoria in CATEGORIAS_MUESTRA:
            distribucion[categoria]["encontrada"] += 1
            distribucion[categoria]["valida"] += 1
            cantidad_encontrada += 1
        if (split := muestra.get("split")) in PARTICIONES_VALIDAS:
            particiones_vistas.add(split)

    categorias_incompletas = [
        cat for cat in CATEGORIAS_MUESTRA
        if cat not in distribucion or distribucion[cat]["valida"] == 0
    ]
    particiones_incompletas = [
        split for split in PARTICIONES_VALIDAS if split not in particiones_vistas
    ]
    declaraciones_faltantes = [
        cat for cat in CATEGORIAS_MUESTRA
        if cat not in distribucion or distribucion[cat]["declarada"] == 0
    ]
    cantidad_validas = sum(c["valida"] for c in distribucion.values())
    cantidad_excluidas = sum(c["excluida"] for c in distribucion.values())

    if cantidad_encontrada == 0:
        estado = "esperando_corpus"
    elif not categorias_incompletas and not particiones_incompletas \
            and cantidad_validas >= cantidad_objetivo:
        estado = "listo"
    else:
        estado = "incompleto"

    return EstadoCorpus(
        estado=estado,  # type: ignore[arg-type]
        cantidad_esperada=cantidad_objetivo,
        cantidad_encontrada=cantidad_encontrada,
        cantidad_valida=cantidad_validas,
        cantidad_excluida=cantidad_excluidas,
        categorias_incompletas=categorias_incompletas,
        particiones_incompletas=particiones_incompletas,
        declaraciones_faltantes=declaraciones_faltantes,
        referencia_validacion=None,
    )


def excluir_muestra(muestra_id: str, causa: str,
                   excluciones: Optional[dict[str, str]] = None) -> dict[str, Any]:
    """Marca una muestra como excluida (callback-friendly).

    El consumidor de este módulo NO escribe directo en DB: devuelve un dict
    listo para delegar. La lista `excluciones` opcional es el side-channel
    que usan los tests para verificar qué muestras fueron excluidas y por qué.
    """
    causa_norm = causa if causa in CAUSAS_EXCLUSION else "excluida"
    registro = {"muestra_id": muestra_id, "causa": causa_norm}
    if excluciones is not None:
        excluciones[muestra_id] = causa_norm
    return registro


__all__ = [
    "CAUSAS_EXCLUSION",
    "CLASES_INCORPORACION",
    "LIMITE_BYTES_DEFECTO",
    "calcular_identidad",
    "consultar_estado_corpus",
    "excluir_muestra",
    "incorporar_muestras",
    "IncorporadorMuestras",
    "leer_manifesto",
]
