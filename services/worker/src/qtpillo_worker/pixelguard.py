"""Callable productivo que conserva PixelGuard como frontera pura."""

from __future__ import annotations

from typing import Any, Callable, Optional

from qtpillo_pixelguard.pipeline import componer_corrida
from qtpillo_pixelguard.senales import evaluar_duplicado_exacto, evaluar_phash

from .duplicados import computar_phash, phash_a_hex


def _construir_contextos_por_evidencia(
    evidencias_ids: list[str],
    originales: list[bytes],
    metadatos: Optional[list[dict[str, Any]]],
    vecinos_any: Any,
) -> dict[str, dict[str, Any]]:
    """Construye `contextos_por_evidencia` con insumos por evidencia.

    Cada evidencia recibe su propio dict con `original`, `metadatos`,
    `vecinos` (compartidos) y `resultados_previos` (vacío por defecto).
    Los `vecinos` se comparten: la lista recuperada por `buscar_vecinos` se
    entrega idéntica a cada evidencia (la materialización por evidencia es
    responsabilidad del productor si la necesita).
    """
    metadatos = metadatos or []
    contextos: dict[str, dict[str, Any]] = {}
    for i, eid in enumerate(evidencias_ids):
        originales_i = originales[i] if i < len(originales) else b""
        metadatos_i = metadatos[i] if i < len(metadatos) else None
        contextos[eid] = {
            "original": originales_i,
            "metadatos": metadatos_i,
            "vecinos": vecinos_any,
            "resultados_previos": {},
        }
    return contextos


def _normalizar_vecino(vecino: dict[str, Any]) -> dict[str, Any]:
    """Conserva solo el contrato estructurado que consume PixelGuard."""
    salida = {
        clave: vecino[clave]
        for clave in (
            "origen_evidencia_id", "evidencia_id", "reporte_id",
            "sha256_servidor", "creado_en",
        )
        if vecino.get(clave) is not None
    }
    phash = vecino.get("phash")
    if isinstance(phash, int) and 0 <= phash < (1 << 64):
        salida["phash"] = phash
    elif isinstance(phash, str) and len(phash) == 16:
        try:
            salida["phash"] = int(phash, 16)
        except ValueError:
            pass
    elif isinstance(phash, str) and len(phash) == 64 and set(phash) <= {"0", "1"}:
        salida["phash"] = int(phash, 2)
    return salida


def preparar_contextos_duplicados(
    evidencias_ids: list[str],
    originales: list[bytes],
    perfil: Any,
    *,
    metadatos: Optional[list[dict[str, Any]]] = None,
    calcular: Callable[[bytes], int] = computar_phash,
    persistir: Callable[[str, str], Any] | None = None,
    buscar: Callable[[str, int, int], list[dict[str, Any]]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Prepara vecinos independientes: calcular → fijar → consultar."""
    if persistir is None or buscar is None:
        raise RuntimeError("dependencias CA4 incompletas para preparar duplicados")
    ventana = getattr(perfil, "duplicados_ventana_dias", None)
    limite = getattr(perfil, "duplicados_limite_candidatos", None)
    if not isinstance(ventana, int) or not isinstance(limite, int):
        raise RuntimeError("perfil sin ventana/límite de duplicados")
    metas = metadatos or []
    contextos: dict[str, dict[str, Any]] = {}
    for indice, evidencia_id in enumerate(evidencias_ids):
        original = originales[indice] if indice < len(originales) else b""
        phash = calcular(original)
        persistir(evidencia_id, phash_a_hex(phash))
        filas = buscar(evidencia_id, ventana, limite)
        if not isinstance(filas, list):
            raise TypeError("buscar_vecinos_estructurado debe devolver una lista")
        candidatos = [_normalizar_vecino(fila) for fila in filas if isinstance(fila, dict)]
        contextos[evidencia_id] = {
            "original": original,
            "metadatos": metas[indice] if indice < len(metas) else None,
            "vecinos": {
                "estado": "ok",
                "candidatos": candidatos,
                "phash_actual": phash,
            },
            "resultados_previos": {},
            "origen_dato": "real",
        }
    return contextos


def productor_duplicados_hashes(
    contextos: dict[str, dict[str, Any]], perfil: Any = None,
) -> dict[str, Any]:
    """Callable puro del productor CA4, sin Pillow ni acceso a recursos."""
    mediciones: dict[str, list[dict[str, Any]]] = {}
    matches_sha = 0
    distancias: list[int] = []
    for evidencia_id, contexto in contextos.items():
        sha = evaluar_duplicado_exacto(contexto, perfil)
        phash = evaluar_phash(contexto, perfil, evidencia_id)
        if sha.get("valor_bool") is True:
            matches_sha += 1
        if phash.get("valor") is not None:
            distancias.append(int(phash["valor"]))
        mediciones[evidencia_id] = [sha, phash]
    return {
        "mediciones_por_evidencia": mediciones,
        "metricas": {
            "candidatos_consultados": sum(
                len((ctx.get("vecinos") or {}).get("candidatos", []))
                for ctx in contextos.values()
            ),
            "matches_sha": matches_sha,
            "hamming_minimo": min(distancias) if distancias else None,
        },
    }


def ejecutar_pixelguard(
    originales: list[bytes],
    vecinos: list[dict[str, Any]],
    perfil: Any,
    mediciones: dict[str, list[dict[str, Any]]] | None = None,
    origen_dato: str = "simulado",
    *,
    ejecutores: dict[str, Callable[[], dict[str, Any]]] | None = None,
    productores: dict[str, list[Any]] | None = None,
    contextos_por_evidencia: dict[str, dict[str, Any]] | None = None,
    intento: int = 1,
    valores_para_compuertas: Optional[dict[str, float]] = None,
    evidencias_ids: Optional[list[str]] = None,
    metadatos: Optional[list[dict[str, Any]]] = None,
    metricas_deterministicas: Optional[dict[str, Any]] = None,
    embeddings_reutilizados: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Ejecuta el pipeline con entradas ya inspeccionadas.

    El adaptador no decide umbrales, pesos ni etapas: todo proviene de `perfil`.
    Los insumos (originales, metadatos, vecinos) se conservan hasta el
    pipeline: ya no se descartan. Múltiples productores por etapa se soportan
    vía `productores`; el modo legacy (un callable por etapa) se conserva
    vía `ejecutores`.
    """
    if perfiles_invalidos := (perfil is None):
        raise ValueError("perfil PixelGuard ausente")

    ids = list(evidencias_ids or [])
    if not ids:
        # Si no se pasan ids explícitos, se asume el orden de originales.
        ids = [str(i) for i in range(len(originales or []))]

    if contextos_por_evidencia is None:
        contextos_por_evidencia = _construir_contextos_por_evidencia(
            ids, list(originales or []), metadatos, vecinos,
        )

    if productores is None and ejecutores is None:
        # Modo completamente preparado: el caller ya conoce todos los
        # detalles. Se exige mediciones explícitas.
        if not mediciones:
            raise ValueError("mediciones PixelGuard ausentes")
        return componer_corrida(
            perfil, mediciones, None,
            contextos_por_evidencia=None,
            intento=intento, origen_dato=origen_dato,
            valores_para_compuertas=valores_para_compuertas,
            ejecutores={},
            metricas_deterministicas=metricas_deterministicas,
            embeddings_reutilizados=embeddings_reutilizados,
        )

    if productores is not None:
        return componer_corrida(
            perfil, mediciones_por_evidencia=mediciones,
            productores=productores,
            contextos_por_evidencia=contextos_por_evidencia,
            intento=intento, origen_dato=origen_dato,
            valores_para_compuertas=valores_para_compuertas,
            metricas_deterministicas=metricas_deterministicas,
            embeddings_reutilizados=embeddings_reutilizados,
        )

    # ejecutores legacy (path backward compat con tests heredados).
    return componer_corrida(
        perfil, mediciones, None,
        contextos_por_evidencia=None,
        intento=intento, origen_dato=origen_dato,
        valores_para_compuertas=valores_para_compuertas,
        ejecutores=ejecutores or {},
        metricas_deterministicas=metricas_deterministicas,
    )


llamar_pixelguard = ejecutar_pixelguard
