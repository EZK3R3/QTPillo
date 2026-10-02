"""RPC del motor de propuesta de video (lote 130) — patrón W3 (`video_clip/persistencia_rpc.py`).

El rol `qtpillo_worker` **no** tiene INSERT/UPDATE directo sobre `video_hechos` ni
`video_propuestas`: toda escritura pasa por las RPC `SECURITY DEFINER` del lote 130. Las lecturas
del worker también usan RPC (`leer_hechos_video` / `leer_propuestas_video`) para no ensanchar la
superficie directa sobre tablas.

Este módulo solo declara el SQL; el repositorio (`persistencia.py`) lo ejecuta sobre su conexión.
Sin PII: solo ids, claves, tiempos, conteos y textos observacionales ya saneados.
"""

from __future__ import annotations

#: Catálogo habilitado de video: los 10 códigos firmados y aplicables (T1/D1).
CODIGOS_VIDEO: tuple[str, ...] = (
    "C.19", "C.24", "C.30", "C.31", "C.32", "D.03", "D.04", "D.05", "D.06", "D.09",
)

SQL_REGISTRAR_HECHOS = """
    select id, reporte_id, clave, valor, indeterminado, confianza,
           instante_ms, inicio_ms, fin_ms, fotogramas, descripcion, creado_en
      from public.registrar_hechos_video(%s, %s::jsonb, %s::jsonb)
"""

SQL_REGISTRAR_PROPUESTAS = "select public.registrar_propuestas_video(%s, %s::jsonb, %s::jsonb)"

SQL_LEER_HECHOS = """
    select id, reporte_id, analisis_id, traza_id, backend, modelo_id, prompt_version,
           clave, valor, indeterminado, confianza, instante_ms, inicio_ms, fin_ms,
           fotogramas, descripcion, creado_en
      from public.leer_hechos_video(%s)
"""

SQL_LEER_PROPUESTAS = """
    select id, reporte_id, analisis_id, traza_id, backend, modelo_id, prompt_version,
           codigo, literal, confianza, hechos_ids, consulta_ids, explicacion,
           incertidumbres, estado, episodio_key, creado_en
      from public.leer_propuestas_video(%s)
"""

#: Códigos de video habilitados (verificado AND aplica AND vigente) con su fuente normativa.
SQL_CATALOGO_HABILITADO = """
    select codigo, null::text as literal, descripcion, fuente_normativa
      from public.infracciones
     where codigo = any(%s) and verificado and aplica and vigente
    union all
    select l.codigo_infraccion as codigo, l.literal, l.descripcion, l.fuente_normativa
      from public.infraccion_literales l
     where l.codigo_infraccion = any(%s) and l.verificado and l.aplica and l.vigente
     order by codigo, literal nulls first
"""

#: Fuentes institucionales activas y verificadas (nunca simuladas en producción).
SQL_FUENTES_HABILITADAS = """
    select id, titulo, url_base, dominio, referencia_oficial
      from public.fuentes_normativas
     where activa and verificada and not simulada
     order by creado_en
"""

__all__ = [
    "CODIGOS_VIDEO",
    "SQL_CATALOGO_HABILITADO",
    "SQL_FUENTES_HABILITADAS",
    "SQL_LEER_HECHOS",
    "SQL_LEER_PROPUESTAS",
    "SQL_REGISTRAR_HECHOS",
    "SQL_REGISTRAR_PROPUESTAS",
]
