-- =============================================================================
-- QTPillo · lote 145 · evaluador NeuroCNT con casos de referencia del equipo
-- Fuente: docs/arquitectura/neurocnt.md (evaluación normativa) ·
--         docs/arquitectura/decisiones.md (DA-17 publicación auditada, DA-67, DA-72, DA-90,
--         DA-94 casos de referencia activos con interruptor en configuraciones) ·
--         packages/contracts/schemas/neurocnt_solicitud_evaluacion_normativa.v3.json,
--         neurocnt_casos_referencia.v1.json y metricas_concordancia_evaluador.v1.json
-- Depende de: 04 (configuraciones, modelos_ia, trg_modelo_publicado_inmutable), 28 y 29
--             (evaluaciones_normativas, neurocnt_evaluacion_entrada_esquema), 41
--             (publicar_configuracion), 87 (dominio de claves), 108 (CHECK v1-o-v2), 109
--             (identidad v2 del evaluador), 114 (metricas_universo), 116 (webhook_saliente en el
--             dominio de claves), 141 (metricas_guardas con
--             cuenta no anónima), 142 (casos_parecidos)
-- Idempotente: sí (drop constraint if exists + add; la identidad se fija a los mismos
--              valores y la comprobación final aborta ante una divergente; insert … where
--              not exists; create or replace con la misma firma; revoke y grant repetibles)
-- Forward-only: la misma clave del evaluador pasa al prompt v3; las evaluaciones v1 y v2
--              siguen validando por su generación y atribuidas por su prompt_version.
-- =============================================================================
-- Qué garantiza:
--   1. El CHECK neurocnt_evaluacion_entrada_esquema de evaluaciones_normativas.entrada_canonica
--      es la unión exacta de las generaciones v1, v2 y v3 de la solicitud (copia literal,
--      vigilada por packages/contracts/neurocnt_v3_contracts.py).
--   2. neurocnt-evaluador-innti-dev declara la revisión y el prompt neurocnt-evaluacion.v3 con
--      el esquema de entrada v3; la fila se actualiza con trg_modelo_publicado_inmutable
--      deshabilitado solo para esa sentencia. Una definición divergente aborta con P0001
--      neurocnt_evaluador_identidad_incompatible.
--   3. La clave neurocnt_casos_referencia entra en el dominio de configuraciones con su CHECK
--      (copia literal de neurocnt_casos_referencia.v1) y nace con la versión 1 encendida
--      ({"schema_version":"neurocnt_casos_referencia.v1","habilitado":true,"max_casos":3}); se
--      cambia solo con
--      publicar_configuracion() (auditada) y rige en la corrida siguiente.
--   4. neurocnt_casos_referencia_vigente() devuelve el valor vigente solo a qtpillo_worker.
--   5. metricas_concordancia_evaluador(p_origen, p_desde, p_hasta, p_ciudad_id) devuelve
--      metricas_concordancia_evaluador.v1 solo a validación y administración, con las guardas
--      de metricas_guardas: por prompt_version, cuántos aprobados con evaluación cerrada del
--      análisis vigente, cuántos con la candidata principal igual al código confirmado,
--      cuántos con el confirmado entre las candidatas y cuántos sin candidatas.
-- =============================================================================
begin;
-- Un candado ocupado aborta la migración en 10 s en lugar de dejarla esperando detrás del
-- tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Contrato de entrada de la evaluación: v1, v2 o v3
-- -----------------------------------------------------------------------------
-- Reemplazar el CHECK valida las filas existentes: una incompatible aborta la migración.
alter table public.evaluaciones_normativas drop constraint if exists neurocnt_evaluacion_entrada_esquema;
alter table public.evaluaciones_normativas add constraint neurocnt_evaluacion_entrada_esquema check (entrada_canonica is null or extensions.json_matches_schema('{"anyOf":[{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_solicitud_evaluacion_normativa.v1.json","title":"neurocnt_solicitud_evaluacion_normativa.v1","type":"object","additionalProperties":false,"required":["schema_version","evaluacion_id","modelo_id","prompt_version","schema_salida","catalogo_version","confianza_version","caso","consultas","catalogo_habilitado"],"properties":{"schema_version":{"const":"neurocnt_solicitud_evaluacion_normativa.v1"},"evaluacion_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"modelo_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"prompt_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"schema_salida":{"const":"neurocnt_resultado_normativo.v1"},"catalogo_version":{"type":"integer","minimum":1,"maximum":32767},"confianza_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"caso":{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_caso_clasificacion.v1.json","title":"neurocnt_caso_clasificacion.v1","type":"object","additionalProperties":false,"required":["schema_version","ejecucion_id","hechos","contexto","vehiculo","capacidades_evaluables","capacidades_omitidas"],"properties":{"schema_version":{"const":"neurocnt_caso_clasificacion.v1"},"ejecucion_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"hechos":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["clave","catalogo_version","valor","indeterminado","confianza","hecho_id"],"properties":{"clave":{"enum":["conductor.casco","vehiculo.tipo","vehiculo.posicion","calzada.bloqueada","personas.cantidad"]},"catalogo_version":{"type":"integer","minimum":1,"maximum":32767},"valor":{"type":["string","number","boolean","null"],"maxLength":80},"indeterminado":{"type":"boolean"},"confianza":{"type":"number","minimum":0,"maximum":1},"hecho_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"}},"allOf":[{"if":{"properties":{"indeterminado":{"const":true}}},"then":{"properties":{"valor":{"type":"null"}}},"else":{"properties":{"valor":{"not":{"type":"null"}}}}},{"if":{"properties":{"clave":{"const":"conductor.casco"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["presente","ausente"]}}}},{"if":{"properties":{"clave":{"const":"vehiculo.tipo"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["motocicleta","automovil","camion","bus","bicicleta","otro"]}}}},{"if":{"properties":{"clave":{"const":"vehiculo.posicion"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["calzada","anden","cicloruta","zona_prohibida","otro"]}}}},{"if":{"properties":{"clave":{"const":"calzada.bloqueada"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"type":"boolean"}}}},{"if":{"properties":{"clave":{"const":"personas.cantidad"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"type":"integer","minimum":0,"maximum":100}}}}]},"minItems":0,"maxItems":100,"uniqueItems":true},"contexto":{"type":"object","additionalProperties":false,"required":["disponible","ciudad_id","fecha_hora_local"],"properties":{"disponible":{"type":"boolean"},"ciudad_id":{"anyOf":[{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]},"fecha_hora_local":{"anyOf":[{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"},{"type":"null"}]}},"allOf":[{"if":{"properties":{"disponible":{"const":true}}},"then":{"properties":{"ciudad_id":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"fecha_hora_local":{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"}}}}]},"vehiculo":{"anyOf":[{"type":"object","additionalProperties":false,"required":["vehiculo_id","tipo","placa_confianza","digito_restriccion"],"properties":{"vehiculo_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"tipo":{"enum":["motocicleta","automovil","camion","bus","bicicleta","otro"]},"placa_confianza":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]},"digito_restriccion":{"anyOf":[{"type":"integer","minimum":0,"maximum":9},{"type":"null"}]}}},{"type":"null"}]},"capacidades_evaluables":{"type":"array","items":{"enum":["hechos_visuales","casco","estacionamiento","bloqueo_calzada","restriccion_por_placa"]},"minItems":0,"maxItems":20,"uniqueItems":true},"capacidades_omitidas":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["capacidad","motivo"],"properties":{"capacidad":{"enum":["hechos_visuales","casco","estacionamiento","bloqueo_calzada","restriccion_por_placa"]},"motivo":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"}}},"minItems":0,"maxItems":20,"uniqueItems":true}},"description":"Canonical context, safe OCR projection without full plate. Canonical vehicle and context provenance are checked against SQL records."},"consultas":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["consulta_id","fuente_id","estado","resultados"],"properties":{"consulta_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"fuente_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"estado":{"enum":["completada","sin_resultados","fallida"]},"resultados":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["orden","url_final","titulo","referencia_detectada","fragmento_snapshot","hash_fragmento","recuperado_en","puntaje_recuperacion"],"properties":{"orden":{"type":"integer","minimum":1,"maximum":32767},"url_final":{"type":"string","maxLength":2048,"pattern":"^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(/[A-Za-z0-9._~/-]*)?$","description":"HTTPS canonical document URL; no query, credentials, fragment or encoded secrets. Host allowlist is validated by retrieval adapter and SQL."},"titulo":{"anyOf":[{"type":"string","minLength":1,"maxLength":240},{"type":"null"}]},"referencia_detectada":{"anyOf":[{"type":"string","minLength":1,"maxLength":240},{"type":"null"}]},"fragmento_snapshot":{"type":"string","minLength":1,"maxLength":12000},"hash_fragmento":{"type":"string","pattern":"^[a-f0-9]{64}$"},"recuperado_en":{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"},"puntaje_recuperacion":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]}}},"minItems":0,"maxItems":30,"uniqueItems":true}},"allOf":[{"if":{"properties":{"estado":{"const":"completada"}}},"then":{"properties":{"resultados":{"minItems":1}}},"else":{"properties":{"resultados":{"maxItems":0}}}}]},"minItems":0,"maxItems":30,"uniqueItems":true},"catalogo_habilitado":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["codigo","literal"],"properties":{"codigo":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"literal":{"anyOf":[{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]}}},"minItems":1,"maxItems":500,"uniqueItems":true}},"description":"Complete safe delivered LLM snapshot including exact fragment IDs/text/hash, fact IDs, canonical context and immutable versions. Referential and catalogue integrity checked in SQL."},{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_solicitud_evaluacion_normativa.v2.json","title":"neurocnt_solicitud_evaluacion_normativa.v2","type":"object","additionalProperties":false,"required":["schema_version","evaluacion_id","modelo_id","prompt_version","schema_salida","catalogo_version","confianza_version","caso","consultas","catalogo_habilitado"],"properties":{"schema_version":{"const":"neurocnt_solicitud_evaluacion_normativa.v2"},"evaluacion_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"modelo_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"prompt_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"schema_salida":{"const":"neurocnt_resultado_normativo.v1"},"catalogo_version":{"type":"integer","minimum":1,"maximum":32767},"confianza_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"relato_ciudadano":{"type":"object","additionalProperties":false,"required":["texto","procedencia","estatus","aviso_version"],"properties":{"texto":{"type":"string","minLength":1,"maxLength":500},"procedencia":{"const":"ciudadano_reportante"},"estatus":{"const":"alegacion_no_verificada"},"aviso_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"}},"description":"Optional, separate section holding the reporting citizen''s own words. It is an unverified allegation, never a fact, evidence or system result; it is delivered as data and never as an instruction."},"caso":{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_caso_clasificacion.v1.json","title":"neurocnt_caso_clasificacion.v1","type":"object","additionalProperties":false,"required":["schema_version","ejecucion_id","hechos","contexto","vehiculo","capacidades_evaluables","capacidades_omitidas"],"properties":{"schema_version":{"const":"neurocnt_caso_clasificacion.v1"},"ejecucion_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"hechos":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["clave","catalogo_version","valor","indeterminado","confianza","hecho_id"],"properties":{"clave":{"enum":["conductor.casco","vehiculo.tipo","vehiculo.posicion","calzada.bloqueada","personas.cantidad"]},"catalogo_version":{"type":"integer","minimum":1,"maximum":32767},"valor":{"type":["string","number","boolean","null"],"maxLength":80},"indeterminado":{"type":"boolean"},"confianza":{"type":"number","minimum":0,"maximum":1},"hecho_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"}},"allOf":[{"if":{"properties":{"indeterminado":{"const":true}}},"then":{"properties":{"valor":{"type":"null"}}},"else":{"properties":{"valor":{"not":{"type":"null"}}}}},{"if":{"properties":{"clave":{"const":"conductor.casco"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["presente","ausente"]}}}},{"if":{"properties":{"clave":{"const":"vehiculo.tipo"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["motocicleta","automovil","camion","bus","bicicleta","otro"]}}}},{"if":{"properties":{"clave":{"const":"vehiculo.posicion"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["calzada","anden","cicloruta","zona_prohibida","otro"]}}}},{"if":{"properties":{"clave":{"const":"calzada.bloqueada"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"type":"boolean"}}}},{"if":{"properties":{"clave":{"const":"personas.cantidad"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"type":"integer","minimum":0,"maximum":100}}}}]},"minItems":0,"maxItems":100,"uniqueItems":true},"contexto":{"type":"object","additionalProperties":false,"required":["disponible","ciudad_id","fecha_hora_local"],"properties":{"disponible":{"type":"boolean"},"ciudad_id":{"anyOf":[{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]},"fecha_hora_local":{"anyOf":[{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"},{"type":"null"}]}},"allOf":[{"if":{"properties":{"disponible":{"const":true}}},"then":{"properties":{"ciudad_id":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"fecha_hora_local":{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"}}}}]},"vehiculo":{"anyOf":[{"type":"object","additionalProperties":false,"required":["vehiculo_id","tipo","placa_confianza","digito_restriccion"],"properties":{"vehiculo_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"tipo":{"enum":["motocicleta","automovil","camion","bus","bicicleta","otro"]},"placa_confianza":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]},"digito_restriccion":{"anyOf":[{"type":"integer","minimum":0,"maximum":9},{"type":"null"}]}}},{"type":"null"}]},"capacidades_evaluables":{"type":"array","items":{"enum":["hechos_visuales","casco","estacionamiento","bloqueo_calzada","restriccion_por_placa"]},"minItems":0,"maxItems":20,"uniqueItems":true},"capacidades_omitidas":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["capacidad","motivo"],"properties":{"capacidad":{"enum":["hechos_visuales","casco","estacionamiento","bloqueo_calzada","restriccion_por_placa"]},"motivo":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"}}},"minItems":0,"maxItems":20,"uniqueItems":true}},"description":"Canonical context, safe OCR projection without full plate. Canonical vehicle and context provenance are checked against SQL records."},"consultas":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["consulta_id","fuente_id","estado","resultados"],"properties":{"consulta_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"fuente_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"estado":{"enum":["completada","sin_resultados","fallida"]},"resultados":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["orden","url_final","titulo","referencia_detectada","fragmento_snapshot","hash_fragmento","recuperado_en","puntaje_recuperacion"],"properties":{"orden":{"type":"integer","minimum":1,"maximum":32767},"url_final":{"type":"string","maxLength":2048,"pattern":"^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(/[A-Za-z0-9._~/-]*)?$","description":"HTTPS canonical document URL; no query, credentials, fragment or encoded secrets. Host allowlist is validated by retrieval adapter and SQL."},"titulo":{"anyOf":[{"type":"string","minLength":1,"maxLength":240},{"type":"null"}]},"referencia_detectada":{"anyOf":[{"type":"string","minLength":1,"maxLength":240},{"type":"null"}]},"fragmento_snapshot":{"type":"string","minLength":1,"maxLength":12000},"hash_fragmento":{"type":"string","pattern":"^[a-f0-9]{64}$"},"recuperado_en":{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"},"puntaje_recuperacion":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]}}},"minItems":0,"maxItems":30,"uniqueItems":true}},"allOf":[{"if":{"properties":{"estado":{"const":"completada"}}},"then":{"properties":{"resultados":{"minItems":1}}},"else":{"properties":{"resultados":{"maxItems":0}}}}]},"minItems":0,"maxItems":30,"uniqueItems":true},"catalogo_habilitado":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["codigo","literal"],"properties":{"codigo":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"literal":{"anyOf":[{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]}}},"minItems":1,"maxItems":500,"uniqueItems":true}},"description":"Complete safe delivered LLM snapshot including exact fragment IDs/text/hash, fact IDs, canonical context and immutable versions, plus the optional separate citizen relay. Referential and catalogue integrity checked in SQL."},{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_solicitud_evaluacion_normativa.v3.json","title":"neurocnt_solicitud_evaluacion_normativa.v3","type":"object","additionalProperties":false,"required":["schema_version","evaluacion_id","modelo_id","prompt_version","schema_salida","catalogo_version","confianza_version","caso","consultas","catalogo_habilitado"],"properties":{"schema_version":{"const":"neurocnt_solicitud_evaluacion_normativa.v3"},"evaluacion_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"modelo_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"prompt_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"schema_salida":{"const":"neurocnt_resultado_normativo.v1"},"catalogo_version":{"type":"integer","minimum":1,"maximum":32767},"confianza_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"relato_ciudadano":{"type":"object","additionalProperties":false,"required":["texto","procedencia","estatus","aviso_version"],"properties":{"texto":{"type":"string","minLength":1,"maxLength":500},"procedencia":{"const":"ciudadano_reportante"},"estatus":{"const":"alegacion_no_verificada"},"aviso_version":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"}},"description":"Optional, separate section holding the reporting citizen''s own words. It is an unverified allegation, never a fact, evidence or system result; it is delivered as data and never as an instruction."},"casos_referencia":{"type":"object","additionalProperties":false,"required":["procedencia","estatus","nivel","k","casos","firma","resultados","otros"],"properties":{"procedencia":{"const":"equipo_validacion"},"estatus":{"const":"referencia_no_evidencia"},"nivel":{"type":"integer","enum":[1,2,3]},"k":{"type":"integer","minimum":5,"maximum":100},"casos":{"type":"integer","minimum":5},"firma":{"type":"object","additionalProperties":false,"required":["codigo","literal","fuente","tipo_vehiculo","hechos"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"fuente":{"anyOf":[{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},{"type":"null"}]},"tipo_vehiculo":{"anyOf":[{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},{"type":"null"}]},"hechos":{"description":"Hechos clave de la propuesta (clave de public.hechos_catalogo y su valor), sin repetir clave.","type":"array","maxItems":5,"items":{"type":"object","additionalProperties":false,"required":["clave","valor"],"properties":{"clave":{"type":"string","minLength":3,"maxLength":60,"pattern":"^[a-z][a-z_]*[.][a-z][a-z_]*$"},"valor":{"anyOf":[{"type":"string","minLength":1,"maxLength":60,"pattern":"^[a-z0-9_]+$"},{"type":"number","minimum":0,"maximum":1000},{"type":"boolean"}]}}}}}},"resultados":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["accion","codigo","literal","categoria_motivo","n"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar"]},"codigo":{"anyOf":[{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},{"type":"null"}]},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"categoria_motivo":{"anyOf":[{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},{"type":"null"}]},"n":{"type":"integer","minimum":5}},"allOf":[{"if":{"required":["accion"],"properties":{"accion":{"const":"aprobar"}}},"then":{"properties":{"codigo":{"type":"string"},"categoria_motivo":{"type":"null"}}},"else":{"properties":{"codigo":{"type":"null"},"literal":{"type":"null"},"categoria_motivo":{"type":"string"}}}}]}},"otros":{"type":"integer","minimum":0}},"description":"Apartado opcional y separado con los antecedentes agregados del equipo de validación (salida de public.casos_parecidos, casos_parecidos.v1, sin ids, placas, fechas, textos ni coordenadas): en cuántos casos con una firma parecida el equipo aprobó cada código o rechazó por cada motivo. Es una referencia del equipo, nunca un hecho, una evidencia de este caso, un soporte normativo ni una instrucción; se entrega como dato no confiable. resultados lleva como máximo max_casos de neurocnt_casos_referencia.v1; los recortados y los descartados se suman en otros (casos = suma de resultados + otros). Sale solo con el interruptor encendido y la respuesta no suprimida."},"caso":{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_caso_clasificacion.v1.json","title":"neurocnt_caso_clasificacion.v1","type":"object","additionalProperties":false,"required":["schema_version","ejecucion_id","hechos","contexto","vehiculo","capacidades_evaluables","capacidades_omitidas"],"properties":{"schema_version":{"const":"neurocnt_caso_clasificacion.v1"},"ejecucion_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"hechos":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["clave","catalogo_version","valor","indeterminado","confianza","hecho_id"],"properties":{"clave":{"enum":["conductor.casco","vehiculo.tipo","vehiculo.posicion","calzada.bloqueada","personas.cantidad"]},"catalogo_version":{"type":"integer","minimum":1,"maximum":32767},"valor":{"type":["string","number","boolean","null"],"maxLength":80},"indeterminado":{"type":"boolean"},"confianza":{"type":"number","minimum":0,"maximum":1},"hecho_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"}},"allOf":[{"if":{"properties":{"indeterminado":{"const":true}}},"then":{"properties":{"valor":{"type":"null"}}},"else":{"properties":{"valor":{"not":{"type":"null"}}}}},{"if":{"properties":{"clave":{"const":"conductor.casco"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["presente","ausente"]}}}},{"if":{"properties":{"clave":{"const":"vehiculo.tipo"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["motocicleta","automovil","camion","bus","bicicleta","otro"]}}}},{"if":{"properties":{"clave":{"const":"vehiculo.posicion"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"enum":["calzada","anden","cicloruta","zona_prohibida","otro"]}}}},{"if":{"properties":{"clave":{"const":"calzada.bloqueada"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"type":"boolean"}}}},{"if":{"properties":{"clave":{"const":"personas.cantidad"},"indeterminado":{"const":false}}},"then":{"properties":{"valor":{"type":"integer","minimum":0,"maximum":100}}}}]},"minItems":0,"maxItems":100,"uniqueItems":true},"contexto":{"type":"object","additionalProperties":false,"required":["disponible","ciudad_id","fecha_hora_local"],"properties":{"disponible":{"type":"boolean"},"ciudad_id":{"anyOf":[{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]},"fecha_hora_local":{"anyOf":[{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"},{"type":"null"}]}},"allOf":[{"if":{"properties":{"disponible":{"const":true}}},"then":{"properties":{"ciudad_id":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"fecha_hora_local":{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"}}}}]},"vehiculo":{"anyOf":[{"type":"object","additionalProperties":false,"required":["vehiculo_id","tipo","placa_confianza","digito_restriccion"],"properties":{"vehiculo_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"tipo":{"enum":["motocicleta","automovil","camion","bus","bicicleta","otro"]},"placa_confianza":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]},"digito_restriccion":{"anyOf":[{"type":"integer","minimum":0,"maximum":9},{"type":"null"}]}}},{"type":"null"}]},"capacidades_evaluables":{"type":"array","items":{"enum":["hechos_visuales","casco","estacionamiento","bloqueo_calzada","restriccion_por_placa"]},"minItems":0,"maxItems":20,"uniqueItems":true},"capacidades_omitidas":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["capacidad","motivo"],"properties":{"capacidad":{"enum":["hechos_visuales","casco","estacionamiento","bloqueo_calzada","restriccion_por_placa"]},"motivo":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"}}},"minItems":0,"maxItems":20,"uniqueItems":true}},"description":"Canonical context, safe OCR projection without full plate. Canonical vehicle and context provenance are checked against SQL records."},"consultas":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["consulta_id","fuente_id","estado","resultados"],"properties":{"consulta_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"fuente_id":{"type":"string","pattern":"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"},"estado":{"enum":["completada","sin_resultados","fallida"]},"resultados":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["orden","url_final","titulo","referencia_detectada","fragmento_snapshot","hash_fragmento","recuperado_en","puntaje_recuperacion"],"properties":{"orden":{"type":"integer","minimum":1,"maximum":32767},"url_final":{"type":"string","maxLength":2048,"pattern":"^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(/[A-Za-z0-9._~/-]*)?$","description":"HTTPS canonical document URL; no query, credentials, fragment or encoded secrets. Host allowlist is validated by retrieval adapter and SQL."},"titulo":{"anyOf":[{"type":"string","minLength":1,"maxLength":240},{"type":"null"}]},"referencia_detectada":{"anyOf":[{"type":"string","minLength":1,"maxLength":240},{"type":"null"}]},"fragmento_snapshot":{"type":"string","minLength":1,"maxLength":12000},"hash_fragmento":{"type":"string","pattern":"^[a-f0-9]{64}$"},"recuperado_en":{"type":"string","maxLength":35,"pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$"},"puntaje_recuperacion":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]}}},"minItems":0,"maxItems":30,"uniqueItems":true}},"allOf":[{"if":{"properties":{"estado":{"const":"completada"}}},"then":{"properties":{"resultados":{"minItems":1}}},"else":{"properties":{"resultados":{"maxItems":0}}}}]},"minItems":0,"maxItems":30,"uniqueItems":true},"catalogo_habilitado":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["codigo","literal"],"properties":{"codigo":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"literal":{"anyOf":[{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]}}},"minItems":1,"maxItems":500,"uniqueItems":true}},"description":"Instantánea completa y segura que se entrega al evaluador normativo (prompt neurocnt-evaluacion.v3): identificadores exactos, texto y hash de cada fragmento, ids de los hechos, contexto canónico y versiones inmutables, más dos apartados opcionales y separados que son dato no confiable: el relato del ciudadano y los casos de referencia del equipo. La integridad referencial y del catálogo se comprueba en SQL."}]}'::json, entrada_canonica::json));

-- -----------------------------------------------------------------------------
-- 2. Identidad del evaluador: prompt v3
-- -----------------------------------------------------------------------------
alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;

do $$
declare
  v_parametros jsonb := '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_entrada":"neurocnt_solicitud_evaluacion_normativa.v3","schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-evaluador-innti-dev', 'Evaluación normativa NeuroCNT (innti-dev)', 'innti', 'llm',
     'innti-dev+prompt:neurocnt-evaluacion.v3', 'neurocnt-evaluacion.v3', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  update public.modelos_ia
     set version = 'innti-dev+prompt:neurocnt-evaluacion.v3',
         prompt_version = 'neurocnt-evaluacion.v3',
         parametros = v_parametros
   where clave = 'neurocnt-evaluador-innti-dev';

  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'neurocnt-evaluador-innti-dev'
       and nombre = 'Evaluación normativa NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'llm'
       and version = 'innti-dev+prompt:neurocnt-evaluacion.v3'
       and prompt_version = 'neurocnt-evaluacion.v3'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_evaluador_identidad_incompatible';
  end if;
end
$$;

alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

-- -----------------------------------------------------------------------------
-- 3. Interruptor de los casos de referencia
-- -----------------------------------------------------------------------------
-- El dominio se amplía sin reescribirlo: se leen las claves que el CHECK admite hoy (las de
-- los lotes anteriores, también las de otros cambios, como webhook_saliente del lote 116) y se
-- añade neurocnt_casos_referencia. Una lista escrita a mano borraría la clave que otro lote
-- hubiera agregado.
do $$
declare
  v_def   text;
  v_claves text[];
begin
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.configuraciones'::regclass
     and c.conname = 'configuraciones_clave_dominio';
  select array_agg(distinct m[1] order by m[1])
    into v_claves
    from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') as m;
  v_claves := array(select distinct x from unnest(coalesce(v_claves, array[]::text[])
                                                  || array['neurocnt_casos_referencia']) as x order by x);
  execute 'alter table public.configuraciones drop constraint if exists configuraciones_clave_dominio';
  execute format('alter table public.configuraciones add constraint configuraciones_clave_dominio '
                 'check (clave in (%s))',
                 (select string_agg(quote_literal(x), ', ' order by x) from unnest(v_claves) as x));
end
$$;

alter table public.configuraciones drop constraint if exists config_neurocnt_casos_referencia_esquema;
alter table public.configuraciones add constraint config_neurocnt_casos_referencia_esquema check (clave <> 'neurocnt_casos_referencia' or extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/neurocnt_casos_referencia.v1.json","title":"neurocnt_casos_referencia.v1","description":"Interruptor de los casos de referencia del evaluador NeuroCNT: valor de la clave neurocnt_casos_referencia de public.configuraciones, publicado solo con public.publicar_configuracion y leído por el worker con public.neurocnt_casos_referencia_vigente(). Con habilitado true, la solicitud neurocnt_solicitud_evaluacion_normativa.v3 lleva el apartado casos_referencia con como máximo max_casos resultados de casos_parecidos; con false, o sin casos publicables, sale sin el apartado. Rige en la corrida siguiente, sin redespliegue.","type":"object","additionalProperties":false,"required":["schema_version","habilitado","max_casos"],"properties":{"schema_version":{"const":"neurocnt_casos_referencia.v1"},"habilitado":{"type":"boolean"},"max_casos":{"description":"Máximo de resultados (grupos por decisión) que se entregan al evaluador; el resto se suma en otros.","type":"integer","minimum":1,"maximum":10}}}'::json, valor::json));

insert into public.configuraciones (clave, version, valor, descripcion, creado_por)
select 'neurocnt_casos_referencia', 1,
       '{"schema_version":"neurocnt_casos_referencia.v1","habilitado":true,"max_casos":3}'::jsonb,
       'Casos de referencia del evaluador NeuroCNT (DA-94). Con habilitado = true la solicitud de '
       'evaluación lleva, como dato no confiable, hasta max_casos resultados de casos_parecidos(); '
       'con false sale sin el apartado. Rige en la corrida siguiente, sin redespliegue.', null
 where not exists (
   select 1 from public.configuraciones c where c.clave = 'neurocnt_casos_referencia' and c.version = 1);

comment on function public.publicar_configuracion(text, jsonb, text) is
  'QTPillo: publica la versión siguiente de una configuración y cierra la vigente. Claves: '
  'umbrales_score, pesos_senales, umbrales_senales, limites_captura, pipeline, limites_ingesta, '
  'mapa_calor, metas_reto, dataset_limites, integracion_demo, webhook_saliente, '
  'neurocnt_casos_referencia. Solo '
  'administración; auditado.';

-- -----------------------------------------------------------------------------
-- 4. neurocnt_casos_referencia_vigente — la lectura del worker
-- -----------------------------------------------------------------------------
create or replace function public.neurocnt_casos_referencia_vigente()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_valor jsonb;
begin
  select c.valor into v_valor
    from public.configuraciones c
   where c.clave = 'neurocnt_casos_referencia' and c.vigente_hasta is null;
  return v_valor;
end;
$$;

comment on function public.neurocnt_casos_referencia_vigente() is
  'QTPillo: valor vigente de neurocnt_casos_referencia (neurocnt_casos_referencia.v1) para el '
  'worker; null si la clave no tiene versión vigente. EXECUTE solo para qtpillo_worker.';

-- -----------------------------------------------------------------------------
-- 5. metricas_concordancia_evaluador
-- -----------------------------------------------------------------------------
-- Una fila por reporte del universo cuya última decisión es aprobar y que tiene una
-- evaluación NeuroCNT cerrada (con_candidatas, sin_coincidencias o datos_insuficientes) del
-- análisis de su score vigente; se toma la última (creado_en desc, id desc). La candidata
-- principal es la clasificación neurocnt de esa evaluación con más confianza (empate:
-- creado_en, id).
create or replace function public.metricas_concordancia_evaluador(
  p_origen    public.origen_dato,
  p_desde     date,
  p_hasta     date,
  p_ciudad_id text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inicio    timestamptz;
  v_fin       timestamptz;
  v_resultado jsonb;
begin
  perform public.metricas_guardas(p_origen, p_desde, p_hasta, p_ciudad_id);

  v_inicio := p_desde::timestamp at time zone 'America/Bogota';
  v_fin    := (p_hasta + 1)::timestamp at time zone 'America/Bogota';

  with u as materialized (
    select m.reporte_id, m.analisis_id
      from public.metricas_universo(p_origen, p_desde, p_hasta, p_ciudad_id) m
  ),
  aprobados as (
    select u.reporte_id, u.analisis_id, ud.codigo_confirmado
      from u
      cross join lateral (
        select d.accion, d.codigo_confirmado
          from public.decisiones d
         where d.reporte_id = u.reporte_id
         order by d.creado_en desc, d.id desc
         limit 1) ud
     where ud.accion = 'aprobar'
  ),
  evaluados as (
    select a.reporte_id, a.codigo_confirmado, ev.id as evaluacion_id, ev.prompt_version
      from aprobados a
      cross join lateral (
        select e.id, e.prompt_version
          from public.evaluaciones_normativas e
          join public.neurocnt_ejecuciones x on x.id = e.ejecucion_id
         where x.analisis_id = a.analisis_id
           and x.reporte_id = a.reporte_id
           and e.estado in ('con_candidatas', 'sin_coincidencias', 'datos_insuficientes')
         order by e.creado_en desc, e.id desc
         limit 1) ev
  ),
  por_reporte as (
    select v.prompt_version,
           (select c.codigo_infraccion from public.clasificaciones c
             where c.evaluacion_normativa_id = v.evaluacion_id and c.fuente = 'neurocnt'
             order by c.confianza desc, c.creado_en, c.id
             limit 1) = v.codigo_confirmado as coincide,
           exists (select 1 from public.clasificaciones c
                    where c.evaluacion_normativa_id = v.evaluacion_id and c.fuente = 'neurocnt'
                      and c.codigo_infraccion = v.codigo_confirmado) as en_candidatas,
           not exists (select 1 from public.clasificaciones c
                        where c.evaluacion_normativa_id = v.evaluacion_id
                          and c.fuente = 'neurocnt') as sin_candidatas
      from evaluados v
  ),
  por_prompt as (
    select p.prompt_version,
           count(*)                                        as n,
           count(*) filter (where coalesce(p.coincide, false)) as coincide,
           count(*) filter (where p.en_candidatas)         as en_candidatas,
           count(*) filter (where p.sin_candidatas)        as sin_candidatas
      from por_reporte p
     group by p.prompt_version
  )
  select jsonb_build_object(
    'version',     1,
    'origen',      p_origen,
    'desde',       to_char(p_desde, 'YYYY-MM-DD'),
    'hasta',       to_char(p_hasta, 'YYYY-MM-DD'),
    'ciudad_id',   p_ciudad_id,
    'generado_en', now(),
    'universo', jsonb_build_object(
      'aprobados',      (select count(*) from aprobados),
      'con_evaluacion', (select count(*) from evaluados),
      'sin_origen',     (select count(*) from public.reportes r
                          where r.recibido_en >= v_inicio
                            and r.recibido_en <  v_fin
                            and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
                            and r.score_vigente_id is null)),
    'por_prompt', coalesce((
      select jsonb_agg(jsonb_build_object('prompt_version', pp.prompt_version, 'n', pp.n,
                                          'coincide', pp.coincide,
                                          'en_candidatas', pp.en_candidatas,
                                          'sin_candidatas', pp.sin_candidatas)
                       order by pp.prompt_version collate "C")
        from (select * from por_prompt order by prompt_version collate "C" limit 20) pp), '[]'::jsonb))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.metricas_concordancia_evaluador(public.origen_dato, date, date, text) is
  'QTPillo: metricas_concordancia_evaluador.v1 de un solo origen (DA-67, DA-94): por '
  'prompt_version del evaluador NeuroCNT, los aprobados con evaluación cerrada del análisis '
  'vigente, cuántos con la candidata principal igual al código confirmado, con el confirmado '
  'entre las candidatas y sin candidatas. Solo conteos y versiones. Solo validador y '
  'administrador. Errores: 42501 metricas_no_autorizadas; P0001 origen_invalido | '
  'rango_fechas_invalido | ciudad_invalida.';

-- -----------------------------------------------------------------------------
-- 6. EXECUTE
-- -----------------------------------------------------------------------------
revoke all on function public.neurocnt_casos_referencia_vigente()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.neurocnt_casos_referencia_vigente() to qtpillo_worker;
revoke all on function public.metricas_concordancia_evaluador(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.metricas_concordancia_evaluador(public.origen_dato, date, date, text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_rol text;
  f     record;
begin
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.evaluaciones_normativas'::regclass
                    and c.conname = 'neurocnt_evaluacion_entrada_esquema') then
    raise exception 'lote_145: falta neurocnt_evaluacion_entrada_esquema';
  end if;
  if exists (select 1 from unnest(array['umbrales_score', 'pesos_senales', 'umbrales_senales',
                    'limites_captura', 'pipeline', 'limites_ingesta', 'mapa_calor', 'metas_reto',
                    'dataset_limites', 'integracion_demo', 'webhook_saliente',
                    'neurocnt_casos_referencia']) as k
              where not exists (
                select 1 from pg_catalog.pg_constraint c
                 where c.conrelid = 'public.configuraciones'::regclass
                   and c.conname = 'configuraciones_clave_dominio'
                   and pg_catalog.pg_get_constraintdef(c.oid) like '%''' || k || '''%')) then
    raise exception 'lote_145: el dominio de claves no admite todas las claves vigentes';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.configuraciones'::regclass
                    and c.conname = 'config_neurocnt_casos_referencia_esquema') then
    raise exception 'lote_145: falta config_neurocnt_casos_referencia_esquema';
  end if;
  if (select count(*) from public.configuraciones c where c.clave = 'neurocnt_casos_referencia') < 1
     or not exists (select 1 from public.configuraciones c
                     where c.clave = 'neurocnt_casos_referencia' and c.vigente_hasta is null) then
    raise exception 'lote_145: neurocnt_casos_referencia sin version vigente';
  end if;
  if exists (select 1 from public.modelos_ia m
              where m.clave = 'neurocnt-evaluador-innti-dev'
                and m.prompt_version is distinct from 'neurocnt-evaluacion.v3') then
    raise exception 'lote_145: el evaluador no declara el prompt v3';
  end if;
  for f in
    select * from (values
      ('public.neurocnt_casos_referencia_vigente()', array['qtpillo_worker']),
      ('public.metricas_concordancia_evaluador(public.origen_dato,date,date,text)', array['authenticated'])
    ) as v(firma, roles)
  loop
    if not exists (select 1 from pg_catalog.pg_proc p
                    where p.oid = f.firma::regprocedure
                      and p.prosecdef and p.provolatile = 's'
                      and p.proconfig = array['search_path=""']) then
      raise exception 'lote_145: % no es security definer, stable y con search_path vacio', f.firma;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_145: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;
end
$$;

commit;
