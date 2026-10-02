"""Generación controlada y reproducible de manipulaciones de splicing/copy-move (CA9).

Solo binarios: las imágenes se emiten a un directorio de salida explícito
(ignorado por Git) o temporal. El manifiesto nunca contiene rutas absolutas ni
bytes; describe cómo se incorpora cada muestra con SHA-256, categoría, zona,
método y semilla.

Sin red, sin modelos y sin DB. Pillow/numpy se importan on-demand.
"""

from __future__ import annotations

import hashlib
import io
import json
import random
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

from qtpillo_pixelguard.dataset import (
    METODO_GENERACION_SPLICING,
    VARIANTES_SPLICING,
)

MIN_LADO_ZONA_PX = 32
FRACCION_MIN = 0.15
FRACCION_MAX = 0.30
FRACCION_MAX_LADO = 0.50
MARGEN_PEGADO_MAX = 0.15


@dataclass(frozen=True)
class ObjetivoAutentico:
    """Fotografía auténtica autorizada sobre la que se genera la verdad."""

    nombre: str
    sha256: str
    contenido: bytes


@dataclass
class ManipulacionGenerada:
    """Resultado reproducible de una manipulación, sin rutas absolutas."""

    nombre_archivo: str
    contenido: bytes
    categoria: str
    tipo: str
    zona: dict[str, float]
    semilla: int
    variante: str
    sha256: str
    sha256_objetivo: str
    sha256_fuente: Optional[str] = None
    metodo: str = METODO_GENERACION_SPLICING
    origen_dato: str = "simulado"
    etiqueta_fraude: bool = True


def semilla_derivada(semilla: int, sha256_objetivo: str, sha256_fuente: str, tipo: str) -> int:
    """Semilla determinista: semilla + hashes + tipo (nunca aleatoriedad global)."""
    material = f"{int(semilla)}|{sha256_objetivo}|{sha256_fuente}|{tipo}".encode("utf-8")
    return int.from_bytes(hashlib.sha256(material).digest()[:8], "big")


def rectangulo_valido(ancho: int, alto: int, rng: random.Random) -> Optional[tuple[int, int, int, int]]:
    """Rectángulo 15-30% de cada eje, mínimo 32 px y máximo 50% del lado."""
    if ancho < MIN_LADO_ZONA_PX * 2 or alto < MIN_LADO_ZONA_PX * 2:
        return None
    w = int(round(ancho * rng.uniform(FRACCION_MIN, FRACCION_MAX)))
    h = int(round(alto * rng.uniform(FRACCION_MIN, FRACCION_MAX)))
    w = max(MIN_LADO_ZONA_PX, min(w, int(ancho * FRACCION_MAX_LADO)))
    h = max(MIN_LADO_ZONA_PX, min(h, int(alto * FRACCION_MAX_LADO)))
    if w >= ancho or h >= alto:
        return None
    x = rng.randint(0, ancho - w)
    y = rng.randint(0, alto - h)
    return x, y, w, h


def zona_normalizada(x: int, y: int, w: int, h: int, ancho: int, alto: int) -> dict[str, float]:
    return {
        "x": round(x / ancho, 6),
        "y": round(y / alto, 6),
        "ancho": round(w / ancho, 6),
        "alto": round(h / alto, 6),
    }


def _cargar_imagen(contenido: bytes):
    from neuralmask.imagen_segura import decodificar_rgb

    return decodificar_rgb(contenido)


def _codificar_jpeg(imagen, calidad: int = 95) -> bytes:
    buffer = io.BytesIO()
    imagen.save(buffer, format="JPEG", quality=calidad, subsampling=0)
    return buffer.getvalue()


def _pegar(imagen, fuente, rect):
    from PIL import Image

    x, y, w, h = rect
    recorte = fuente.crop(source_rect(fuente, w, h))
    imagen.paste(recorte, (x, y))
    return imagen


def source_rect(fuente, w: int, h: int) -> tuple[int, int, int, int]:
    fw, fh = fuente.size
    return (0, 0, min(w, fw), min(h, fh))


def generar_copy_move(
    objetivo: ObjetivoAutentico, *, semilla: int, variante: str = "sin_variante",
) -> Optional[ManipulacionGenerada]:
    """Copia un rectángulo no solapado dentro de la misma imagen."""
    origen = _cargar_imagen(objetivo.contenido)
    ancho, alto = origen.size
    s = semilla_derivada(semilla, objetivo.sha256, objetivo.sha256, "copy_move")
    rng = random.Random(s)
    # Rectángulo de destino y de origen disjuntos.
    destino = rectangulo_valido(ancho, alto, rng)
    if destino is None:
        return None
    origen_rect = _rectangulo_disjunto(ancho, alto, destino, rng)
    if origen_rect is None:
        return None
    x, y, w, h = destino
    sx, sy, sw, sh = origen_rect
    from PIL import Image

    recorte = origen.crop((sx, sy, sx + sw, sy + sh)).resize((w, h))
    origen.paste(recorte, (x, y))
    return _emitir(origen, objetivo, tipo="copy_move", zona=destino,
                   semilla=s, variante=variante, ancho=ancho, alto=alto,
                   sha256_fuente=None)


def generar_splicing(
    objetivo: ObjetivoAutentico, fuente: ObjetivoAutentico, *,
    semilla: int, variante: str = "sin_variante",
) -> Optional[ManipulacionGenerada]:
    """Pega un rectángulo de otra imagen auténtica de la misma versión."""
    base = _cargar_imagen(objetivo.contenido)
    origen = _cargar_imagen(fuente.contenido)
    ancho, alto = base.size
    s = semilla_derivada(semilla, objetivo.sha256, fuente.sha256, "splicing")
    rng = random.Random(s)
    rect = rectangulo_valido(ancho, alto, rng)
    if rect is None:
        return None
    x, y, w, h = rect
    fw, fh = origen.size
    recorte = origen.crop((0, 0, min(w, fw), min(h, fh))).resize((w, h))
    base.paste(recorte, (x, y))
    return _emitir(base, objetivo, tipo="splicing", zona=rect, semilla=s,
                   variante=variante, ancho=ancho, alto=alto,
                   sha256_fuente=fuente.sha256)


def _rectangulo_disjunto(ancho, alto, destino, rng):
    x, y, w, h = destino
    for _ in range(64):
        candidato = rectangulo_valido(ancho, alto, rng)
        if candidato is None:
            return None
        cx, cy, cw, ch = candidato
        if cx + cw + max(w, h) < x or x + w + max(cw, ch) < cx or cy + ch < y or y + h < cy:
            return candidato
    return None


def _emitir(imagen, objetivo, *, tipo, zona, semilla, variante, ancho, alto, sha256_fuente):
    imagen = _aplicar_variante(imagen, variante)
    # La zona se registra contra la imagen realmente emitida: primero se
    # transforma con la variante y recién después se normaliza con sus
    # dimensiones post-variante.
    ancho_variante, alto_variante = imagen.size
    zona_emitida = zona_variante(
        *zona, ancho, alto, ancho_variante, alto_variante, variante,
    )
    contenido = _codificar_jpeg(imagen)
    sha = hashlib.sha256(contenido).hexdigest()
    nombre = f"{tipo}-{variante}-{sha[:16]}.jpg"
    return ManipulacionGenerada(
        nombre_archivo=nombre, contenido=contenido, categoria="editada",
        tipo=tipo, zona=zona_emitida, semilla=semilla, variante=variante,
        sha256=sha, sha256_objetivo=objetivo.sha256, sha256_fuente=sha256_fuente,
    )


def _aplicar_variante(imagen, variante: str):
    from PIL import Image

    if variante == "sin_variante":
        return imagen
    if variante == "recompresion_jpeg_q85":
        return _cargar_imagen(_codificar_jpeg(imagen, calidad=85))
    if variante == "redimensionado_075":
        w, h = imagen.size
        return imagen.resize((max(1, int(w * 0.75)), max(1, int(h * 0.75))))
    if variante == "recorte_centrado_090":
        w, h = imagen.size
        cw, ch = int(w * 0.9), int(h * 0.9)
        left, top = (w - cw) // 2, (h - ch) // 2
        return imagen.crop((left, top, left + cw, top + ch))
    raise ValueError(f"variante desconocida: {variante!r}")


def zona_variante(
    x: int, y: int, w: int, h: int, ancho: int, alto: int,
    ancho_variante: int, alto_variante: int, variante: str,
) -> dict[str, float]:
    """Normaliza la zona contra la imagen *emitida* tras aplicar la variante.

    La zona etiquetada debe describir la manipulación tal como sale del
    generador, no la previa a la variante. `redimensionado_075` y la
    recompresión conservan la fracción normalizada; `recorte_centrado_090`
    compensa el desplazamiento del recorte centrado. Nunca redondea píxeles: la
    aritmética es en fracciones para no sesgar la geometría.
    """
    if variante == "recorte_centrado_090":
        left = (ancho - ancho_variante) // 2
        top = (alto - alto_variante) // 2
        return {
            "x": round((x - left) / ancho_variante, 6),
            "y": round((y - top) / alto_variante, 6),
            "ancho": round(w / ancho_variante, 6),
            "alto": round(h / alto_variante, 6),
        }
    return zona_normalizada(x, y, w, h, ancho, alto)


def _variante_conserva_zona(zona_norm: dict[str, float], variante: str) -> bool:
    """Una variante que invalide o elimine la zona se rechaza, no se etiqueta positiva."""
    if variante == "recorte_centrado_090":
        return zona_norm["x"] >= 0.05 and zona_norm["y"] >= 0.05 and (
            zona_norm["x"] + zona_norm["ancho"] <= 0.95
        ) and (zona_norm["y"] + zona_norm["alto"] <= 0.95)
    return True


def generar_manifiesto(
    objetivos: list[ObjetivoAutentico],
    fuentes: list[ObjetivoAutentico],
    *,
    semilla: int,
    version: str,
    variantes: tuple[str, ...] = VARIANTES_SPLICING,
) -> tuple[list[ManipulacionGenerada], dict[str, Any]]:
    """Genera splicing/copy-move para cada objetivo y devuelve (binarios, manifiesto)."""
    generadas: list[ManipulacionGenerada] = []
    for objetivo in objetivos:
        for tipo in ("copy_move", "splicing"):
            for variante in variantes:
                if tipo == "copy_move":
                    generada = generar_copy_move(objetivo, semilla=semilla, variante=variante)
                else:
                    fuente = _elegir_fuente(objetivo, fuentes)
                    if fuente is None:
                        continue
                    generada = generar_splicing(
                        objetivo, fuente, semilla=semilla, variante=variante
                    )
                if generada is None:
                    continue
                if not _variante_conserva_zona(generada.zona, variante):
                    continue
                generadas.append(generada)

    declaraciones = [
        {
            "nombre_archivo": item.nombre_archivo,
            "categoria": "editada",
            "etiqueta_fraude": True,
            "licencia": "autorizada",
            "dataset_version": version,
            "split": "test",
            "sha256": item.sha256,
            "origen_captura": "galeria",
            "etiquetas_splicing": {
                "tipo": item.tipo,
                "metodo": METODO_GENERACION_SPLICING,
                "semilla": item.semilla,
                "zona": item.zona,
                "variante": item.variante,
                "origen_dato": "simulado",
                **({"sha256_objetivo": item.sha256_objetivo} if item.sha256_objetivo else {}),
                **({"sha256_fuente": item.sha256_fuente} if item.sha256_fuente else {}),
            },
        }
        for item in generadas
    ]
    manifiesto = {
        "version": version,
        "semilla": semilla,
        "metodo": METODO_GENERACION_SPLICING,
        "origen_dato": "simulado",
        "total": len(declaraciones),
        "muestras": declaraciones,
    }
    return generadas, manifiesto


def _elegir_fuente(
    objetivo: ObjetivoAutentico, fuentes: list[ObjetivoAutentico],
) -> Optional[ObjetivoAutentico]:
    """Fuente ordenada por hash; nunca la propia objetivo."""
    candidatas = sorted(
        (f for f in fuentes if f.sha256 != objetivo.sha256),
        key=lambda f: f.sha256,
    )
    return candidatas[0] if candidatas else None


def escribir_salida(
    generadas: list[ManipulacionGenerada], manifiesto: dict[str, Any], out_dir: Path,
) -> Path:
    """Emite binarios y manifiesto a un directorio explícito. Nunca rutas absolutas."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for item in generadas:
        (out_dir / item.nombre_archivo).write_bytes(item.contenido)
    ruta = out_dir / "manifiesto.json"
    ruta.write_text(json.dumps(manifiesto, ensure_ascii=False, indent=2), encoding="utf-8")
    return ruta


__all__ = [
    "ManipulacionGenerada",
    "ObjetivoAutentico",
    "escribir_salida",
    "generar_copy_move",
    "generar_manifiesto",
    "generar_splicing",
    "rectangulo_valido",
    "semilla_derivada",
    "zona_normalizada",
    "zona_variante",
]
