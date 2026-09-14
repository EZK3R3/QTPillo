"""Motor anti-fraude de QTPillo (PixelGuard).

Contrato: recibe imágenes, metadatos del reporte, contexto externo, vecinos de duplicados y el
perfil de ejecución vigente; devuelve un `resultado_antifraude.v1` (packages/contracts/schemas/).
No conoce la base de datos. Ningún umbral, peso ni orden de etapas vive en este código: todo
llega en el perfil.
"""

from .agregacion import agregar
from .contratos import (
    CorridaEntrada,
    ResultadoAntifraude,
    ResultadoInvalido,
    SenalesInsuficientes,
    CorridaIncompleta,
    ErrorCorrida,
    OutcomeCorrida,
    validar_forma_resultado,
    HechosInspeccion,
    MedicionIntegridad,
)
from .dataset import (
    AutorizacionProveedor,
    CATEGORIAS_MUESTRA,
    CorpusNoAccesible,
    DeclaracionMuestra,
    DatasetError,
    ESTADOS_VERSION,
    EstadoCorpus,
    MetricasCandidato,
    MuestraInvalida,
    PARTICIONES_VALIDAS,
    ReporteBenchmark,
    ResultadoBenchmark,
    RetiroIncompleto,
    RetiroRecord,
    sanear_reporte_benchmark,
    TransferenciaNoAutorizada,
    VersionIncompleta,
)
from .normalizacion import normalizar
from .perfil import PerfilEjecucion, cargar_perfil
from .pipeline import construir_resultado, ejecutar_pipeline, componer_corrida
from .score import banda_score, calcular_evidencia
from .senales import evaluar_integridad, origen_de_mediciones

__all__ = [
    "PerfilEjecucion",
    "CorridaEntrada",
    "ResultadoAntifraude",
    "ResultadoInvalido",
    "SenalesInsuficientes",
    "CorridaIncompleta",
    "ErrorCorrida",
    "OutcomeCorrida",
    "agregar",
    "banda_score",
    "calcular_evidencia",
    "cargar_perfil",
    "ejecutar_pipeline",
    "construir_resultado",
    "componer_corrida",
    "normalizar",
    "validar_forma_resultado",
    "HechosInspeccion",
    "MedicionIntegridad",
    "evaluar_integridad",
    "origen_de_mediciones",
    "AutorizacionProveedor",
    "CATEGORIAS_MUESTRA",
    "CorpusNoAccesible",
    "DeclaracionMuestra",
    "DatasetError",
    "ESTADOS_VERSION",
    "EstadoCorpus",
    "MetricasCandidato",
    "MuestraInvalida",
    "PARTICIONES_VALIDAS",
    "ReporteBenchmark",
    "ResultadoBenchmark",
    "RetiroRecord",
    "RetiroIncompleto",
    "sanear_reporte_benchmark",
    "TransferenciaNoAutorizada",
    "VersionIncompleta",
]
