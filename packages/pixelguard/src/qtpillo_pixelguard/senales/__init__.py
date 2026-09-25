"""Señales puras: reciben hechos serializables y no acceden a recursos externos."""

from .c2pa import evaluar_c2pa
from .captura import evaluar_captura
from .exif import evaluar_exif
from .duplicados import (
    evaluar_duplicado_exacto,
    evaluar_phash,
    evaluar_near_duplicates,
    evaluar_embedding_near_dup,
    mediciones_compatibles_con_perfil_duplicados,
)
from .familia import (
    FAMILIAS_DETERMINISTAS,
    METRICAS_ESTADO_FAMILIA,
    calcular_estado_familia,
    fusionar_mediciones,
    metricas_estados_familias,
)
from .integridad import (
    FORMATOS_VALIDOS,
    MAX_BYTES,
    MAX_DIMENSION,
    evaluar_integridad,
    mediciones_compatibles_con_perfil,
    origen_de_mediciones,
)
from .contexto import evaluar_contexto_geotemporal, productor_contexto_geotemporal_reporte
from .ubicacion import (
    evaluar_exif_gps_desvio,
    evaluar_gps_en_ciudad,
    productor_ubicacion_reporte,
)

__all__ = [
    # Evaluadores deterministas
    "evaluar_c2pa",
    "evaluar_captura",
    "evaluar_exif",
    "evaluar_duplicado_exacto",
    "evaluar_phash",
    "evaluar_near_duplicates",
    "evaluar_embedding_near_dup",
    "mediciones_compatibles_con_perfil_duplicados",
    # Familia
    "FAMILIAS_DETERMINISTAS",
    "METRICAS_ESTADO_FAMILIA",
    "calcular_estado_familia",
    "fusionar_mediciones",
    "metricas_estados_familias",
    # Integridad
    "FORMATOS_VALIDOS",
    "MAX_BYTES",
    "MAX_DIMENSION",
    "evaluar_integridad",
    "mediciones_compatibles_con_perfil",
    "origen_de_mediciones",
    "evaluar_contexto_geotemporal",
    "productor_contexto_geotemporal_reporte",
    "evaluar_gps_en_ciudad",
    "evaluar_exif_gps_desvio",
    "productor_ubicacion_reporte",
]
