-- =============================================================================
-- QTPillo · lote 99 · métricas de operación, cifras públicas y medición de uso
-- Fuente: docs/arquitectura/modelo-datos.md (§5.4 reportes, §5.5 analisis, §5.7 decisiones,
--         §5.8 custodia, §12 retención y jobs) · docs/arquitectura/decisiones.md (DA-12, DA-13) ·
--         decisiones DA-65 (medición opt-in), DA-66 (cifras públicas por instantánea) y DA-67
--         (origen del reporte) · packages/contracts/schemas/metricas_operacion.v1.json,
--         estadisticas_publicas.v1.json, eventos_uso.v1.json y metricas_uso.v1.json
-- Depende de: 02 (estado_reporte, origen_dato, decision_umbral, accion_decision, origen_captura),
--             03 (app_es_validador, qtpillo_worker, qtpillo_api), 06 (reportes, evidencias,
--             sellos_tiempo), 08 (analisis, clasificaciones), 09 (antifraude.scores y
--             score_vigente_id), 10 (custodia_eventos, verificar_cadena), 11 (decisiones),
--             14 y 31 (revoke por defecto y ACL de funciones), 17 (patrón de los jobs),
--             37 (configuración mapa_calor), 40 (piso de k y rango de 366 días de Bogotá),
--             42 (analisis.consumidor, qtpillo_simulador), 96 (reportes.metadatos_captura)
-- Idempotente: sí (create table/index if not exists, drop constraint if exists + add,
--              create or replace con la misma firma, revoke y grant repetibles,
--              cron.unschedule antes de cron.schedule; cada aplicación añade una
--              instantánea y la tabla conserva las 48 más recientes)
-- =============================================================================
-- Qué garantiza:
--   1. metricas_operacion(p_origen, p_desde, p_hasta, p_ciudad_id) devuelve
--      metricas_operacion.v1 solo a validación y administración (42501
--      metricas_no_autorizadas). Rechaza con P0001 un origen nulo (origen_invalido), un
--      rango nulo, invertido o de más de 366 días (rango_fechas_invalido) y una ciudad que
--      no sea un código DANE de 5 dígitos (ciudad_invalida). El origen de un reporte es el
--      origen_dato del análisis de su score vigente; los reportes sin score vigente se
--      cuentan solo en sin_origen, nunca mezclados (DA-12, DA-67). Días y horas en
--      America/Bogota sobre recibido_en; el volumen trae un elemento por día del rango.
--   2. Los resultados sobreviven a la retención: aprobado, rechazado, descartado y duplicado
--      de un reporte purgado se leen del estado_cambiado que lo llevó a purgado en la cadena
--      de custodia, y los tiempos, la concordancia y las acciones, de decisiones, que la
--      retención no borra. volumen.por_estado cuenta el estado actual, purgado incluido.
--   3. calcular_estadisticas_publicas() (propietario y pg_cron) escribe una instantánea
--      estadisticas_publicas.v1 solo con reportes de origen real (DA-66), con k =
--      greatest(5, k_minimo de mapa_calor) redondeado hacia arriba a múltiplo de 5. Una
--      cifra con n < k sale {n: null, suprimido: true}. La supresión complementaria se
--      aplica sobre el reparto real de cada desagregación, con las celdas que nunca se
--      publican (el resto de un periodo, los no aprobados de un mes) contadas como
--      sensibles si tienen menos de k: ninguna celda suprimida se despeja restando cifras
--      publicadas, ni siquiera cuando las sensibles suman 0. decididos_por_persona sale
--      suprimida si lo está aprobados o rechazados o si los duplicados marcados por una
--      persona son menos de k. Toda cifra publicada va redondeada al múltiplo de 5 más
--      cercano, lo que cubre también las restas entre desagregaciones y entre instantáneas.
--      Sin score, banda, umbral, motivo, geografía, hora ni identificadores. El CHECK
--      estadisticas_publicas_instantaneas_datos_esquema es copia literal del esquema
--      expandido. La tabla conserva las 48 instantáneas más recientes.
--   4. estadisticas_publicas() devuelve la última instantánea a anon y authenticated; la
--      tabla no tiene políticas ni privilegios para ningún rol de cliente.
--   5. registrar_eventos_uso(p_lote) solo lo ejecuta anon sin sesión (DA-65): rechaza un
--      lote de más de 16 384 bytes, valida en plpgsql la forma, las listas cerradas y la
--      coherencia por tipo antes que eventos_uso.v1 con json_matches_schema (P0001
--      eventos_uso_invalido); fija recibido_en en la base; no guarda IP ni identificadores
--      persistentes; acepta de 1 a 50 eventos y, con 3 000 eventos por día de Bogotá o 300
--      por visita, descarta sin error lo que sobra y devuelve {aceptados, descartados,
--      motivo}. Nunca espera por un candado: con el día o la visita llenos descarta sin
--      tomarlo, y si otra llamada lo tiene descarta el lote.
--   6. eventos_uso: RLS sin políticas, sin privilegios de cliente y con CHECK de dominio con
--      las listas de eventos_uso.v1. metricas_uso(p_desde, p_hasta) la resume para
--      validación y administración, con las guardas de metricas_operacion.
--   7. Dos jobs idempotentes: estadisticas_publicas_refrescar ('7 * * * *') y
--      retencion_eventos_uso ('45 3 * * *', UTC como el resto de jobs), que borra los
--      eventos de más de 90 días. Volumen máximo: 3 000 eventos × 90 días = 270 000 filas;
--      a 238 B por fila con sus dos índices (medido), unos 61 MB, y menos de 80 MB con la
--      holgura del borrado diario, frente a los 500 MB de la base.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Instantáneas de las cifras públicas
-- -----------------------------------------------------------------------------
create table if not exists public.estadisticas_publicas_instantaneas (
  id          uuid primary key default gen_random_uuid(),
  generado_en timestamptz not null default now(),
  datos       jsonb not null
);

comment on table public.estadisticas_publicas_instantaneas is
  'QTPillo: instantáneas estadisticas_publicas.v1 de las cifras públicas del piloto. Solo las '
  'escribe calcular_estadisticas_publicas() (propietario y pg_cron, cada hora); se conservan '
  'las 48 más recientes. anon y authenticated leen la última con estadisticas_publicas(). '
  'RLS sin políticas y sin privilegios para ningún rol de cliente.';

create index if not exists estadisticas_publicas_instantaneas_generado_idx
  on public.estadisticas_publicas_instantaneas (generado_en desc);

alter table public.estadisticas_publicas_instantaneas drop constraint if exists estadisticas_publicas_instantaneas_datos_esquema;
alter table public.estadisticas_publicas_instantaneas add constraint estadisticas_publicas_instantaneas_datos_esquema check (extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/estadisticas_publicas.v1.json","title":"estadisticas_publicas.v1","description":"Instantánea pública de las cifras del piloto (QTPillo en cifras y datos abiertos de /transparencia, resumen de la portada). La calcula public.calcular_estadisticas_publicas() cada hora (pg_cron) y la guarda en public.estadisticas_publicas_instantaneas.datos, cuyo CHECK es copia literal de este esquema expandido; anon y authenticated leen la última con public.estadisticas_publicas(). Solo cuentan los reportes de origen real, con el origen de metricas_operacion.v1 (el origen_dato del análisis de su score vigente, DA-67): los simulados y los que aún no tienen score vigente no se publican. totales cuenta todos esos reportes y ultimos_30_dias los recibidos en los últimos 30 días, ambos por su estado actual (un reporte purgado por la retención cuenta con el estado que tenía al purgarse). Cada cifra es un objeto {n, suprimido}: con menos de k reportes, o cuando la supresión complementaria la oculta porque restando cifras publicadas se podría deducir una celda suprimida, sale con n null y suprimido true. Toda n publicada está redondeada al múltiplo de 5 más cercano y nunca es menor que 5, así que las cifras de una desagregación no tienen por qué sumar su total. Sin score, banda, umbral, motivo, geografía, hora del día ni identificadores.","type":"object","additionalProperties":false,"required":["version","generado_en","k","totales","ultimos_30_dias","mediana_horas_decision_90d","integridad","por_codigo","por_mes"],"properties":{"version":{"type":"integer","const":1},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"k":{"description":"Mínimo de reportes para publicar una cifra: greatest(5, k_minimo) con k_minimo de la configuración mapa_calor (mapa_calor.v1), redondeado hacia arriba a múltiplo de 5 para que el redondeo de las cifras nunca revele un valor exacto.","type":"integer","minimum":5,"maximum":100},"totales":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"ultimos_30_dias":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"mediana_horas_decision_90d":{"description":"Mediana, en horas, entre la recepción y la primera decisión humana de los reportes decididos por una persona en los últimos 90 días; null cuando fueron menos de k.","anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"integridad":{"description":"Expedientes con la cadena de custodia verificada (verificar_cadena()) y cuántos resultaron íntegros.","type":"object","additionalProperties":false,"required":["expedientes","integros"],"properties":{"expedientes":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"integros":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"por_codigo":{"description":"Reportes aprobados por código de infracción confirmado (Res. 3027/2010); otros agrupa los códigos fuera de la lista. Sin repetir código.","type":"array","maxItems":6,"items":{"oneOf":[{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}},"por_mes":{"description":"Hasta seis meses calendario de Bogotá, en orden ascendente y sin repetir: reportes recibidos en el mes y cuántos de ellos están aprobados.","type":"array","maxItems":6,"items":{"type":"object","additionalProperties":false,"required":["mes","recibidos","aprobados"],"properties":{"mes":{"type":"string","minLength":7,"maxLength":7,"pattern":"^[0-9]{4}-(0[1-9]|1[0-2])$"},"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}}}},"$defs":{"cifra":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"cifras_periodo":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"fila_codigo":{"oneOf":[{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"fila_mes":{"type":"object","additionalProperties":false,"required":["mes","recibidos","aprobados"],"properties":{"mes":{"type":"string","minLength":7,"maxLength":7,"pattern":"^[0-9]{4}-(0[1-9]|1[0-2])$"},"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}}}}'::json, datos::json));

-- -----------------------------------------------------------------------------
-- 2. Eventos de uso (medición opt-in de la interfaz ciudadana)
-- -----------------------------------------------------------------------------
-- identity y no uuid: es volumen interno que nadie referencia desde fuera.
create table if not exists public.eventos_uso (
  id              bigint generated always as identity primary key,
  recibido_en     timestamptz not null default now(),
  visita_id       uuid not null,
  cliente_version text not null,
  superficie      text not null,
  plataforma      text not null,
  modo            text not null,
  pantalla        text not null,
  tipo            text not null,
  ruta            text not null,
  ms_desde_carga  integer not null,
  paso            text,
  codigo          text,
  metrica         text,
  valor           double precision,
  preferencia     text,
  resultado       text,
  constraint eventos_uso_cliente_version check (
    length(cliente_version) between 13 and 40
    and cliente_version ~ '^qtpillo-pwa/[0-9A-Za-z.+-]{1,28}$'),
  constraint eventos_uso_superficie check (superficie in ('portal', 'todo')),
  constraint eventos_uso_plataforma check (plataforma in ('android', 'ios', 'escritorio', 'otra')),
  constraint eventos_uso_modo check (modo in ('app', 'navegador')),
  constraint eventos_uso_pantalla check (pantalla in ('movil', 'tableta', 'escritorio')),
  constraint eventos_uso_tipo check (
    tipo in ('vista', 'captura', 'error', 'vital', 'accesibilidad', 'verificacion')),
  constraint eventos_uso_ruta check (ruta in (
    '/', '/reportar', '/mis-reportes', '/mis-reportes/:id', '/mis-reportes/:id/comprobante',
    '/mi-cuenta', '/infracciones', '/infracciones/pico-y-placa', '/infracciones/transparencia',
    '/verificar', '/verificar/:expediente', '/privacidad', '/privacidad/politica', '/terminos',
    '/derechos-de-autor', '/accesibilidad', '/como-funciona', '/transparencia', '/contacto',
    '/mapa-del-sitio', 'otra')),
  constraint eventos_uso_ms_desde_carga check (ms_desde_carga between 0 and 86400000),
  constraint eventos_uso_paso check (paso is null or paso in (
    'abrir', 'aviso_aceptado', 'camara_concedida', 'camara_denegada', 'foto_tomada',
    'vehiculo_detector', 'vehiculo_manual', 'envio_directo', 'envio_en_cola', 'envio_confirmado')),
  constraint eventos_uso_codigo check (codigo is null or (
    length(codigo) between 5 and 67 and codigo ~ '^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$')),
  constraint eventos_uso_metrica check (metrica is null or metrica in ('LCP', 'INP', 'CLS', 'FCP', 'TTFB')),
  constraint eventos_uso_valor check (valor is null or (valor >= 0 and valor <= 600000)),
  constraint eventos_uso_preferencia check (preferencia is null or preferencia in (
    'texto_grande', 'texto_muy_grande', 'texto_maximo', 'contraste_alto', 'espaciado_amplio',
    'enlaces_subrayados', 'movimiento_reducido', 'lectura_facil', 'lector_voz')),
  constraint eventos_uso_resultado check (
    resultado is null or resultado in ('integra', 'alterada', 'no_encontrado', 'error')),
  -- Cada tipo lleva exactamente sus campos: la misma coherencia que el oneOf del contrato.
  constraint eventos_uso_coherencia check (
       (tipo = 'vista' and paso is null and codigo is null and metrica is null and valor is null
          and preferencia is null and resultado is null)
    or (tipo = 'captura' and paso is not null and codigo is null and metrica is null
          and valor is null and preferencia is null and resultado is null)
    or (tipo = 'error' and codigo is not null and paso is null and metrica is null
          and valor is null and preferencia is null and resultado is null)
    or (tipo = 'vital' and metrica is not null and valor is not null and paso is null
          and codigo is null and preferencia is null and resultado is null)
    or (tipo = 'accesibilidad' and preferencia is not null and paso is null and codigo is null
          and metrica is null and valor is null and resultado is null)
    or (tipo = 'verificacion' and resultado is not null and paso is null and codigo is null
          and metrica is null and valor is null and preferencia is null))
);

comment on table public.eventos_uso is
  'QTPillo: eventos de uso de la interfaz ciudadana (eventos_uso.v1), solo de visitas que '
  'permitieron la medición (DA-65). visita_id es aleatorio por carga de la app y no identifica '
  'a la persona; sin IP, User-Agent, reporte, expediente ni texto libre. recibido_en lo fija la '
  'base. Entra solo por registrar_eventos_uso(); retencion_eventos_uso() borra lo que supera '
  '90 días. RLS sin políticas y sin privilegios para ningún rol de cliente.';

create index if not exists eventos_uso_recibido_idx on public.eventos_uso (recibido_en);
create index if not exists eventos_uso_visita_idx   on public.eventos_uso (visita_id);

-- -----------------------------------------------------------------------------
-- 3. RLS deny-by-default y sin privilegios de cliente
-- -----------------------------------------------------------------------------
alter table public.estadisticas_publicas_instantaneas enable row level security;
alter table public.eventos_uso                        enable row level security;

revoke all on public.estadisticas_publicas_instantaneas
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on public.eventos_uso
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on sequence public.eventos_uso_id_seq
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 4. Supresión de las cifras públicas (k-anonimato)
-- -----------------------------------------------------------------------------
-- Reglas comunes a las funciones de este bloque:
--   · k efectivo = 5 × ⌈greatest(5, k) / 5⌉: con el redondeo de las cifras a múltiplos de 5,
--     un umbral que no fuera múltiplo de 5 dejaría cifras publicadas cuyo valor exacto se
--     deduce (con k = 7, una cifra publicada como 5 solo podría ser 7).
--   · Una celda es sensible si tiene menos de k reportes, 0 incluido. Una celda oculta (no se
--     publica nunca, como el resto de un periodo o los no aprobados de un mes) es sensible si
--     tiene menos de k; con k o más se trata como conocida, porque otras cifras podrían
--     llevar a ella.
--   · En cada reparto de un total, las celdas sensibles no quedan solas: si hay una sola, o si
--     todas suman 0 (se deducirían como ceros), se suprime además otra celda publicable. Si el
--     total está suprimido y ninguna celda lo está, también: la suma de las celdas lo revelaría.
--   · Esa celda complementaria se elige por un orden fijo de preferencia, nunca por su valor:
--     si se eligiera la menor, quien conoce el algoritmo sabría que no supera la menor cifra
--     publicada y, con la suma, podría despejarla.
-- Así ninguna celda suprimida se despeja restando cifras publicadas del mismo reparto. Las
-- relaciones entre repartos distintos (totales frente a últimos 30 días, meses frente a
-- totales, íntegros frente a expedientes, una instantánea frente a la anterior) las cubre el
-- redondeo de toda cifra publicada al múltiplo de 5 más cercano (estadisticas_cifra).

-- Reparto genérico: p_conteos por celda; p_ocultas marca las que no se publican nunca;
-- p_suprimidas, supresiones ya decididas; p_prioridad, el orden de preferencia de cada celda
-- para la supresión complementaria (menor primero; sin él, el orden de las celdas). Devuelve
-- la supresión de cada celda (las ocultas salen suprimidas).
create or replace function public.estadisticas_suprimir(
  p_conteos          bigint[],
  p_k                integer,
  p_total_suprimido  boolean default false,
  p_ocultas          boolean[] default null,
  p_suprimidas       boolean[] default null,
  p_prioridad        integer[] default null)
returns boolean[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_k      integer := 5 * ceil(greatest(5, coalesce(p_k, 5)) / 5.0)::integer;
  v_celdas integer := coalesce(cardinality(p_conteos), 0);
  v_sup    boolean[] := array[]::boolean[];
  v_sens   integer;
  v_suma   bigint;
  v_cand   integer;
begin
  for i in 1 .. v_celdas loop
    v_sup := v_sup || (coalesce(p_ocultas[i], false) or coalesce(p_suprimidas[i], false)
                       or coalesce(p_conteos[i], 0) < v_k);
  end loop;

  loop
    v_sens := 0;
    v_suma := 0;
    v_cand := null;
    for i in 1 .. v_celdas loop
      if coalesce(p_ocultas[i], false) then
        if coalesce(p_conteos[i], 0) < v_k then
          v_sens := v_sens + 1;
          v_suma := v_suma + coalesce(p_conteos[i], 0);
        end if;
      elsif v_sup[i] then
        v_sens := v_sens + 1;
        v_suma := v_suma + coalesce(p_conteos[i], 0);
      elsif v_cand is null or coalesce(p_prioridad[i], i) < coalesce(p_prioridad[v_cand], v_cand) then
        v_cand := i;
      end if;
    end loop;
    exit when v_cand is null
           or not (v_sens = 1 or (v_sens >= 2 and v_suma = 0)
                   or (v_sens = 0 and coalesce(p_total_suprimido, false)));
    v_sup[v_cand] := true;
  end loop;
  return v_sup;
end;
$$;

comment on function public.estadisticas_suprimir(bigint[], integer, boolean, boolean[], boolean[], integer[]) is
  'QTPillo: supresión de un reparto con k efectivo múltiplo de 5: celdas con n < k (0 incluido) '
  'y ocultas con n < k son sensibles; si hay una sola sensible, si las sensibles suman 0 o si el '
  'total está suprimido sin ninguna celda suprimida, se suprime también la primera celda publicable '
  'en el orden fijo de preferencia (nunca por su valor). Devuelve la supresión de cada celda. Solo '
  'la ejecuta el propietario.';

-- Periodo (totales o últimos 30 días). p_celdas, en este orden: en_proceso, aprobados,
-- rechazados, no_verificables, duplicados marcados por una persona y resto (lo que no entra
-- en las anteriores). recibidos es la suma de las seis y decididos_por_persona la de
-- aprobados, rechazados y duplicados marcados por una persona. Devuelve la supresión de las
-- seis cifras del contrato: recibidos, en_proceso, decididos_por_persona, aprobados,
-- rechazados y no_verificables.
--   · decididos_por_persona se publica solo con aprobados y rechazados publicados y con al
--     menos k duplicados marcados por una persona: publicada, esos duplicados se deducen
--     restando.
--   · El reparto de recibidos que se protege es {en_proceso, aprobados, rechazados,
--     no_verificables, oculto}: el oculto es el resto si decididos_por_persona se publica y,
--     si no, el resto más los duplicados marcados por una persona.
--   · La supresión complementaria sigue el orden fijo en_proceso, no_verificables, rechazados,
--     aprobados: las dos primeras no arrastran a decididos_por_persona.
--   · Si recibidos tiene menos de k, todas las cifras del periodo tienen menos de k.
create or replace function public.estadisticas_proteger_periodo(p_celdas bigint[], p_k integer)
returns boolean[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_k    integer := 5 * ceil(greatest(5, coalesce(p_k, 5)) / 5.0)::integer;
  v_e    bigint  := coalesce(p_celdas[1], 0);
  v_a    bigint  := coalesce(p_celdas[2], 0);
  v_x    bigint  := coalesce(p_celdas[3], 0);
  v_n    bigint  := coalesce(p_celdas[4], 0);
  v_dp   bigint  := coalesce(p_celdas[5], 0);
  v_o    bigint  := coalesce(p_celdas[6], 0);
  v_r    bigint;
  v_d    bigint;
  s_r    boolean;
  s_e    boolean;
  s_d    boolean;
  s_a    boolean;
  s_x    boolean;
  s_n    boolean;
  v_ocul bigint;
  v_sens integer;
  v_suma bigint;
  v_cand text;
begin
  v_r := v_e + v_a + v_x + v_n + v_dp + v_o;
  v_d := v_a + v_x + v_dp;
  s_r := v_r < v_k;
  s_e := v_e < v_k;
  s_d := v_d < v_k;
  s_a := v_a < v_k;
  s_x := v_x < v_k;
  s_n := v_n < v_k;

  loop
    if not s_d and (s_a or s_x or v_dp < v_k) then
      s_d := true;
    end if;
    exit when s_r;
    v_ocul := case when s_d then v_dp + v_o else v_o end;
    v_sens := s_e::integer + s_a::integer + s_x::integer + s_n::integer + (v_ocul < v_k)::integer;
    v_suma := (case when s_e then v_e else 0 end) + (case when s_a then v_a else 0 end)
            + (case when s_x then v_x else 0 end) + (case when s_n then v_n else 0 end)
            + (case when v_ocul < v_k then v_ocul else 0 end);
    exit when v_sens = 0 or (v_sens >= 2 and v_suma > 0);

    v_cand := case when not s_e then 'e' when not s_n then 'n'
                   when not s_x then 'x' when not s_a then 'a' end;
    exit when v_cand is null;
    case v_cand
      when 'e' then s_e := true;
      when 'a' then s_a := true;
      when 'x' then s_x := true;
      else s_n := true;
    end case;
  end loop;

  return array[s_r, s_e, s_d, s_a, s_x, s_n];
end;
$$;

comment on function public.estadisticas_proteger_periodo(bigint[], integer) is
  'QTPillo: supresión de las seis cifras de un periodo (recibidos, en_proceso, '
  'decididos_por_persona, aprobados, rechazados, no_verificables) sobre el reparto real de '
  'recibidos, con el resto oculto (duplicados) y decididos_por_persona suprimida si lo está '
  'aprobados o rechazados o si los duplicados marcados por una persona son menos de k. Solo la '
  'ejecuta el propietario.';

-- Meses de por_mes: recibidos y aprobados de cada mes, en orden; los no aprobados del mes
-- (recibidos − aprobados) no se publican. Devuelve la supresión de recibidos (posiciones 1 a
-- m) y de aprobados (m + 1 a 2m). La columna de recibidos reparte recibidos de totales y la
-- de aprobados reparte aprobados de totales, cada una con la regla común (la complementaria,
-- del mes más antiguo al más reciente); en un mes con
-- recibidos publicada y aprobados publicada, si los no aprobados son menos de k se suprime
-- aprobados, que los dejaría deducir restando. Se repite hasta que nada cambia.
create or replace function public.estadisticas_proteger_meses(
  p_recibidos             bigint[],
  p_aprobados             bigint[],
  p_k                     integer,
  p_recibidos_suprimido   boolean default false,
  p_aprobados_suprimido   boolean default false)
returns boolean[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_k     integer := 5 * ceil(greatest(5, coalesce(p_k, 5)) / 5.0)::integer;
  v_m     integer := coalesce(cardinality(p_recibidos), 0);
  v_sr    boolean[];
  v_sa    boolean[];
  v_antes boolean[];
begin
  v_sr := public.estadisticas_suprimir(p_recibidos, v_k, p_recibidos_suprimido);
  v_sa := public.estadisticas_suprimir(p_aprobados, v_k, p_aprobados_suprimido);
  loop
    v_antes := v_sr || v_sa;
    for i in 1 .. v_m loop
      if not v_sr[i] and not v_sa[i]
         and coalesce(p_recibidos[i], 0) - coalesce(p_aprobados[i], 0) < v_k then
        v_sa[i] := true;
      end if;
    end loop;
    v_sr := public.estadisticas_suprimir(p_recibidos, v_k, p_recibidos_suprimido, null, v_sr);
    v_sa := public.estadisticas_suprimir(p_aprobados, v_k, p_aprobados_suprimido, null, v_sa);
    exit when (v_sr || v_sa) = v_antes;
  end loop;
  return v_sr || v_sa;
end;
$$;

comment on function public.estadisticas_proteger_meses(bigint[], bigint[], integer, boolean, boolean) is
  'QTPillo: supresión de recibidos y aprobados por mes (columnas con la regla común; en cada '
  'mes, aprobados suprimida si los no aprobados son menos de k). Devuelve recibidos y después '
  'aprobados. Solo la ejecuta el propietario.';

-- Cifra publicada: {n, suprimido}. Una cifra no suprimida sale redondeada al múltiplo de 5
-- más cercano; con menos de 5 reportes nunca se publica.
create or replace function public.estadisticas_cifra(p_n bigint, p_suprimida boolean)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_suprimida is not false or p_n is null or p_n < 5
              then jsonb_build_object('n', null, 'suprimido', true)
              else jsonb_build_object('n', (5 * round(p_n / 5.0))::bigint, 'suprimido', false) end;
$$;

comment on function public.estadisticas_cifra(bigint, boolean) is
  'QTPillo: cifra pública {n, suprimido}: suprimida con n null o n redondeado al múltiplo de 5 '
  'más cercano (nunca menor que 5). Solo la ejecuta el propietario.';

-- -----------------------------------------------------------------------------
-- 5. calcular_estadisticas_publicas — instantánea horaria (propietario y pg_cron)
-- -----------------------------------------------------------------------------
-- Solo cuentan los reportes cuyo score vigente sale de un análisis de origen real. El estado
-- de un reporte purgado es el que tenía al purgarse (estado_cambiado de la cadena).
-- Reparto de cada periodo: en_proceso = recibido, en_analisis, error_analisis, en_revision o
-- devuelto; aprobados; rechazados; no_verificables = descartado; duplicados marcados por una
-- persona (decisión marcar_duplicado); resto = lo demás. decididos_por_persona = aprobados +
-- rechazados + duplicados marcados por una persona (los cerrados por una decisión humana).
-- por_codigo reparte aprobados de totales por el código confirmado en la decisión de
-- aprobar (otros: fuera de la lista); por_mes va del primer mes con reportes al mes en curso,
-- como máximo seis meses de Bogotá.
create or replace function public.calcular_estadisticas_publicas()
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_ahora   timestamptz := clock_timestamp();
  v_k       integer;
  v_mes     timestamp;
  c         record;
  v_st      boolean[];
  v_s30     boolean[];
  v_codigos bigint[];
  v_sc      boolean[];
  v_meses   text[];
  v_rm      bigint[];
  v_am      bigint[];
  v_smes    boolean[];
  v_nm      integer;
  v_datos   jsonb;
begin
  v_k := 5 * ceil(greatest(5, coalesce((
    select ((cf.valor ->> 'k_minimo')::numeric)::integer
      from public.configuraciones cf
     where cf.clave = 'mapa_calor' and cf.vigente_hasta is null), 5)) / 5.0)::integer;
  v_mes := date_trunc('month', v_ahora at time zone 'America/Bogota');

  with universo as (
    select r.id,
           r.recibido_en,
           case when r.estado = 'purgado'
                then coalesce((
                  select (ce.payload ->> 'de')::public.estado_reporte
                    from public.custodia_eventos ce
                   where ce.reporte_id = r.id
                     and ce.accion = 'estado_cambiado'
                     and ce.payload ->> 'a' = 'purgado'
                   order by ce.secuencia desc
                   limit 1), r.estado)
                else r.estado end as estado_final
      from public.reportes r
      join antifraude.scores s on s.id = r.score_vigente_id
      join public.analisis a on a.id = s.analisis_id
     where a.origen_dato = 'real'
  ),
  u as materialized (
    select x.id,
           x.recibido_en,
           case
             when x.estado_final in ('recibido', 'en_analisis', 'error_analisis', 'en_revision', 'devuelto')
               then 'en_proceso'
             when x.estado_final = 'aprobado'   then 'aprobado'
             when x.estado_final = 'rechazado'  then 'rechazado'
             when x.estado_final = 'descartado' then 'no_verificable'
             when x.estado_final = 'duplicado' and exists (
                    select 1 from public.decisiones d
                     where d.reporte_id = x.id and d.accion = 'marcar_duplicado')
               then 'duplicado_persona'
             else 'resto'
           end as categoria,
           x.recibido_en >= v_ahora - interval '30 days' as reciente,
           (select min(d.creado_en) from public.decisiones d
             where d.reporte_id = x.id) as primera_decision,
           (select max(d.creado_en) from public.decisiones d
             where d.reporte_id = x.id
               and d.accion in ('aprobar', 'rechazar', 'marcar_duplicado')) as cierre_en,
           (select d.codigo_confirmado from public.decisiones d
             where d.reporte_id = x.id and d.accion = 'aprobar'
             order by d.creado_en desc, d.id desc
             limit 1) as codigo,
           coalesce((select v.integra from public.verificar_cadena(x.id) v), false) as integro
      from universo x
  )
  select
    count(*) filter (where u.categoria = 'en_proceso')        as e,
    count(*) filter (where u.categoria = 'aprobado')          as a,
    count(*) filter (where u.categoria = 'rechazado')         as x,
    count(*) filter (where u.categoria = 'no_verificable')    as n,
    count(*) filter (where u.categoria = 'duplicado_persona') as dp,
    count(*) filter (where u.categoria = 'resto')             as o,
    count(*) filter (where u.reciente and u.categoria = 'en_proceso')        as e30,
    count(*) filter (where u.reciente and u.categoria = 'aprobado')          as a30,
    count(*) filter (where u.reciente and u.categoria = 'rechazado')         as x30,
    count(*) filter (where u.reciente and u.categoria = 'no_verificable')    as n30,
    count(*) filter (where u.reciente and u.categoria = 'duplicado_persona') as dp30,
    count(*) filter (where u.reciente and u.categoria = 'resto')             as o30,
    count(*) filter (where u.categoria = 'aprobado' and u.codigo = 'C.02') as c02,
    count(*) filter (where u.categoria = 'aprobado' and u.codigo = 'C.03') as c03,
    count(*) filter (where u.categoria = 'aprobado' and u.codigo = 'C.14') as c14,
    count(*) filter (where u.categoria = 'aprobado' and u.codigo = 'C.24') as c24,
    count(*) filter (where u.categoria = 'aprobado' and u.codigo = 'B.03') as b03,
    count(*) filter (where u.categoria = 'aprobado'
                       and (u.codigo is null
                            or u.codigo not in ('C.02', 'C.03', 'C.14', 'C.24', 'B.03'))) as otros,
    count(*) filter (where u.integro) as integros,
    count(*) filter (where u.cierre_en >= v_ahora - interval '90 days'
                       and u.primera_decision >= u.recibido_en) as n_mediana,
    percentile_cont(0.5) within group (
      order by extract(epoch from (u.primera_decision - u.recibido_en))::double precision / 3600)
      filter (where u.cierre_en >= v_ahora - interval '90 days'
                and u.primera_decision >= u.recibido_en) as mediana_horas,
    -- meses, del primero con reportes (dentro de los seis) al mes en curso
    (select array_agg(to_char(m.mes, 'YYYY-MM') order by m.mes)
       from generate_series(v_mes - interval '5 months', v_mes, interval '1 month') as m(mes)
      where m.mes >= (select min(date_trunc('month', y.recibido_en at time zone 'America/Bogota')) from u y)) as meses,
    (select array_agg((select count(*) from u y
                        where date_trunc('month', y.recibido_en at time zone 'America/Bogota') = m.mes) order by m.mes)
       from generate_series(v_mes - interval '5 months', v_mes, interval '1 month') as m(mes)
      where m.mes >= (select min(date_trunc('month', y.recibido_en at time zone 'America/Bogota')) from u y)) as recibidos_mes,
    (select array_agg((select count(*) from u y
                        where y.categoria = 'aprobado'
                          and date_trunc('month', y.recibido_en at time zone 'America/Bogota') = m.mes) order by m.mes)
       from generate_series(v_mes - interval '5 months', v_mes, interval '1 month') as m(mes)
      where m.mes >= (select min(date_trunc('month', y.recibido_en at time zone 'America/Bogota')) from u y)) as aprobados_mes
    into c
    from u;

  v_st  := public.estadisticas_proteger_periodo(array[c.e, c.a, c.x, c.n, c.dp, c.o], v_k);
  v_s30 := public.estadisticas_proteger_periodo(array[c.e30, c.a30, c.x30, c.n30, c.dp30, c.o30], v_k);
  v_codigos := array[c.c02, c.c03, c.c14, c.c24, c.b03, c.otros];
  -- Complementaria de por_codigo: primero otros y los códigos menos frecuentes.
  v_sc  := public.estadisticas_suprimir(v_codigos, v_k, v_st[4], null, null, array[6, 5, 4, 3, 2, 1]);
  v_meses := coalesce(c.meses, array[]::text[]);
  v_rm    := coalesce(c.recibidos_mes, array[]::bigint[]);
  v_am    := coalesce(c.aprobados_mes, array[]::bigint[]);
  v_nm    := cardinality(v_meses);
  v_smes  := public.estadisticas_proteger_meses(v_rm, v_am, v_k, v_st[1], v_st[4]);

  v_datos := jsonb_build_object(
    'version', 1,
    'generado_en', v_ahora,
    'k', v_k,
    'totales', jsonb_build_object(
      'recibidos',             public.estadisticas_cifra(c.e + c.a + c.x + c.n + c.dp + c.o, v_st[1]),
      'en_proceso',            public.estadisticas_cifra(c.e, v_st[2]),
      'decididos_por_persona', public.estadisticas_cifra(c.a + c.x + c.dp, v_st[3]),
      'aprobados',             public.estadisticas_cifra(c.a, v_st[4]),
      'rechazados',            public.estadisticas_cifra(c.x, v_st[5]),
      'no_verificables',       public.estadisticas_cifra(c.n, v_st[6])),
    'ultimos_30_dias', jsonb_build_object(
      'recibidos',             public.estadisticas_cifra(c.e30 + c.a30 + c.x30 + c.n30 + c.dp30 + c.o30, v_s30[1]),
      'en_proceso',            public.estadisticas_cifra(c.e30, v_s30[2]),
      'decididos_por_persona', public.estadisticas_cifra(c.a30 + c.x30 + c.dp30, v_s30[3]),
      'aprobados',             public.estadisticas_cifra(c.a30, v_s30[4]),
      'rechazados',            public.estadisticas_cifra(c.x30, v_s30[5]),
      'no_verificables',       public.estadisticas_cifra(c.n30, v_s30[6])),
    'mediana_horas_decision_90d',
      case when c.n_mediana >= v_k then round(c.mediana_horas::numeric, 1) end,
    -- expedientes es recibidos de totales; integros se publica con la misma regla de k y el
    -- redondeo impide deducir cuántas cadenas no son íntegras cuando son menos de 5.
    'integridad', jsonb_build_object(
      'expedientes', public.estadisticas_cifra(c.e + c.a + c.x + c.n + c.dp + c.o, v_st[1]),
      'integros',    public.estadisticas_cifra(c.integros, v_st[1] or c.integros < v_k)),
    'por_codigo', (
      select jsonb_agg(jsonb_build_object('codigo', cod.codigo)
                       || public.estadisticas_cifra(v_codigos[cod.i::integer], v_sc[cod.i::integer])
                       order by cod.i)
        from unnest(array['C.02', 'C.03', 'C.14', 'C.24', 'B.03', 'otros'])
             with ordinality as cod(codigo, i)),
    'por_mes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'mes', v_meses[i],
               'recibidos', public.estadisticas_cifra(v_rm[i], v_smes[i]),
               'aprobados', public.estadisticas_cifra(v_am[i], v_smes[v_nm + i]))
             order by i)
        from generate_series(1, v_nm) as i), '[]'::jsonb));

  insert into public.estadisticas_publicas_instantaneas (generado_en, datos)
  values (v_ahora, v_datos);

  delete from public.estadisticas_publicas_instantaneas e
   where e.id in (select x.id from public.estadisticas_publicas_instantaneas x
                   order by x.generado_en desc, x.id desc
                  offset 48);

  return v_datos;
end;
$$;

comment on function public.calcular_estadisticas_publicas() is
  'QTPillo: escribe una instantánea estadisticas_publicas.v1 (solo origen real; k = greatest(5, '
  'k_minimo de mapa_calor) redondeado hacia arriba a múltiplo de 5; supresión sobre el reparto real '
  'de cada desagregación; toda cifra publicada redondeada al múltiplo de 5) y conserva las 48 '
  'más recientes. generado_en es la hora del cálculo (clock_timestamp), así dos cálculos de una '
  'misma transacción quedan ordenados. Devuelve los datos escritos. Solo el propietario y el job '
  'estadisticas_publicas_refrescar la ejecutan.';

-- -----------------------------------------------------------------------------
-- 6. estadisticas_publicas — la última instantánea, para anon y authenticated
-- -----------------------------------------------------------------------------
-- SECURITY DEFINER sin comprobación de rol, como verificar_expediente(): la salida es
-- pública por diseño, cerrada por el contrato y sin datos personales.
create or replace function public.estadisticas_publicas()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select e.datos
    from public.estadisticas_publicas_instantaneas e
   order by e.generado_en desc, e.id desc
   limit 1;
$$;

comment on function public.estadisticas_publicas() is
  'QTPillo: última instantánea estadisticas_publicas.v1 (cifras del piloto con k-anonimato). '
  'Pública: sin score, banda, umbral, motivo, geografía, hora ni identificadores.';

-- -----------------------------------------------------------------------------
-- 7. metricas_operacion — pestaña Operación del backoffice
-- -----------------------------------------------------------------------------
-- Errores, en este orden:
--   42501 metricas_no_autorizadas  la sesión no es de validación ni administración
--   P0001 origen_invalido          p_origen nulo
--   P0001 rango_fechas_invalido    fechas nulas, hasta < desde o más de 366 días
--   P0001 ciudad_invalida          p_ciudad_id que no es un código DANE de 5 dígitos
-- Plataforma del dispositivo (metadatos_captura.dispositivo.plataforma, de UA-CH o de
-- navigator.platform): android si empieza por Android o por Linux arm/aarch64 (Firefox en
-- Android no expone UA-CH); ios si empieza por iOS, iPadOS, iPhone, iPad o iPod;
-- escritorio si empieza por Windows, Win16/32/64/CE, Mac, Chrome OS, Chromium OS, CrOS,
-- Linux, X11, Ubuntu, Fedora, Debian, FreeBSD u OpenBSD; otra si hay otro valor;
-- desconocida sin el dato.
create or replace function public.metricas_operacion(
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
  v_inicio     timestamptz;
  v_fin        timestamptz;
  v_consumidor public.consumidor_analisis;
  v_resultado  jsonb;
begin
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'metricas_no_autorizadas: las metricas son de validacion y administracion';
  end if;
  if p_origen is null then
    raise exception using errcode = 'P0001',
      message = 'origen_invalido: el origen es real o simulado';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or (p_hasta - p_desde) + 1 > 366 then
    raise exception using errcode = 'P0001',
      message = 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias';
  end if;
  if p_ciudad_id is not null and p_ciudad_id !~ '^[0-9]{5}$' then
    raise exception using errcode = 'P0001',
      message = 'ciudad_invalida: la ciudad es un codigo DANE de 5 digitos';
  end if;

  v_inicio     := p_desde::timestamp at time zone 'America/Bogota';
  v_fin        := (p_hasta + 1)::timestamp at time zone 'America/Bogota';
  v_consumidor := case p_origen when 'real' then 'worker' else 'simulador' end;

  with rango as (
    select r.id, r.estado, r.recibido_en, r.capturado_en, r.origen_captura,
           r.metadatos_captura #>> '{dispositivo,plataforma}' as plataforma_declarada,
           s.decision_umbral as banda,
           a.origen_dato     as origen,
           a.estado          as estado_analisis,
           a.finalizado_en
      from public.reportes r
      left join antifraude.scores s on s.id = r.score_vigente_id
      left join public.analisis a on a.id = s.analisis_id
     where r.recibido_en >= v_inicio
       and r.recibido_en <  v_fin
       and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
  ),
  u as (
    select g.*,
           g.recibido_en at time zone 'America/Bogota' as recibido_local,
           case when g.estado = 'purgado'
                then coalesce((
                  select (ce.payload ->> 'de')::public.estado_reporte
                    from public.custodia_eventos ce
                   where ce.reporte_id = g.id
                     and ce.accion = 'estado_cambiado'
                     and ce.payload ->> 'a' = 'purgado'
                   order by ce.secuencia desc
                   limit 1), g.estado)
                else g.estado end as estado_final,
           (select min(d.creado_en) from public.decisiones d
             where d.reporte_id = g.id) as primera_decision,
           (select d.accion from public.decisiones d
             where d.reporte_id = g.id
             order by d.creado_en desc, d.id desc
             limit 1) as ultima_accion,
           case
             when nullif(btrim(g.plataforma_declarada), '') is null then 'desconocida'
             when g.plataforma_declarada ~* '^\s*android' then 'android'
             when g.plataforma_declarada ~* '^\s*linux\s+(arm|aarch64)' then 'android'
             when g.plataforma_declarada ~* '^\s*(ios|ipados|iphone|ipad|ipod)' then 'ios'
             when g.plataforma_declarada ~*
               '^\s*(windows|win(16|32|64|ce)|mac|chrome\s*os|chromium\s*os|cros|linux|x11|ubuntu|fedora|debian|freebsd|openbsd)'
               then 'escritorio'
             else 'otra'
           end as plataforma
      from rango g
     where g.origen = p_origen
  ),
  por_dia as (
    select u.recibido_local::date as dia,
           count(*) as total,
           count(*) filter (where u.estado = 'recibido')       as recibido,
           count(*) filter (where u.estado = 'en_analisis')    as en_analisis,
           count(*) filter (where u.estado = 'error_analisis') as error_analisis,
           count(*) filter (where u.estado = 'descartado')     as descartado,
           count(*) filter (where u.estado = 'en_revision')    as en_revision,
           count(*) filter (where u.estado = 'aprobado')       as aprobado,
           count(*) filter (where u.estado = 'rechazado')      as rechazado,
           count(*) filter (where u.estado = 'devuelto')       as devuelto,
           count(*) filter (where u.estado = 'duplicado')      as duplicado,
           count(*) filter (where u.estado = 'purgado')        as purgado
      from u
     group by 1
  ),
  bandas as (
    select b.banda, b.accion, count(*) as n
      from (select coalesce(u.banda::text, 'sin_score') as banda,
                   coalesce(u.ultima_accion::text, 'sin_decision') as accion
              from u) b
     group by b.banda, b.accion
  ),
  horas as (
    select extract(isodow from u.recibido_local)::integer as dia_semana,
           extract(hour from u.recibido_local)::integer   as hora,
           count(*) as n
      from u
     group by 1, 2
  ),
  plataformas as (
    select u.plataforma, u.origen_captura::text as via, count(*) as n
      from u
     group by 1, 2
  )
  select jsonb_build_object(
    'version', 1,
    'origen', p_origen,
    'desde', to_char(p_desde, 'YYYY-MM-DD'),
    'hasta', to_char(p_hasta, 'YYYY-MM-DD'),
    'ciudad_id', p_ciudad_id,
    'generado_en', now(),
    'volumen', (
      select jsonb_agg(jsonb_build_object(
               'dia', to_char(dd.dia, 'YYYY-MM-DD'),
               'total', coalesce(pd.total, 0),
               'por_estado', jsonb_build_object(
                 'recibido',       coalesce(pd.recibido, 0),
                 'en_analisis',    coalesce(pd.en_analisis, 0),
                 'error_analisis', coalesce(pd.error_analisis, 0),
                 'descartado',     coalesce(pd.descartado, 0),
                 'en_revision',    coalesce(pd.en_revision, 0),
                 'aprobado',       coalesce(pd.aprobado, 0),
                 'rechazado',      coalesce(pd.rechazado, 0),
                 'devuelto',       coalesce(pd.devuelto, 0),
                 'duplicado',      coalesce(pd.duplicado, 0),
                 'purgado',        coalesce(pd.purgado, 0)))
             order by dd.dia)
        from (select gs::date as dia
                from generate_series(p_desde::timestamp, p_hasta::timestamp, interval '1 day') as gs) dd
        left join por_dia pd on pd.dia = dd.dia),
    'embudo', (
      select jsonb_build_object(
               'recibidos',      count(*),
               'analizados',     count(*) filter (where u.estado_analisis = 'completado'),
               'en_revision',    count(*) filter (where u.estado_final = 'en_revision'),
               'aprobados',      count(*) filter (where u.estado_final = 'aprobado'),
               'rechazados',     count(*) filter (where u.estado_final = 'rechazado'),
               'devueltos',      count(*) filter (where u.estado_final = 'devuelto'),
               'descartados',    count(*) filter (where u.estado_final = 'descartado'),
               'duplicados',     count(*) filter (where u.estado_final = 'duplicado'),
               'error_analisis', count(*) filter (where u.estado_final = 'error_analisis'))
        from u),
    'tiempos', jsonb_build_object(
      'captura_recepcion', (
        select jsonb_build_object(
                 'p50_s', round((percentile_cont(0.5) within group (order by t.s))::numeric, 1),
                 'p95_s', round((percentile_cont(0.95) within group (order by t.s))::numeric, 1),
                 'n', count(*))
          from (select extract(epoch from (u.recibido_en - u.capturado_en))::double precision as s
                  from u where u.capturado_en is not null) t
         where t.s >= 0),
      'recepcion_analisis', (
        select jsonb_build_object(
                 'p50_s', round((percentile_cont(0.5) within group (order by t.s))::numeric, 1),
                 'p95_s', round((percentile_cont(0.95) within group (order by t.s))::numeric, 1),
                 'n', count(*))
          from (select extract(epoch from (u.finalizado_en - u.recibido_en))::double precision as s
                  from u where u.finalizado_en is not null) t
         where t.s >= 0),
      'recepcion_decision', (
        select jsonb_build_object(
                 'p50_s', round((percentile_cont(0.5) within group (order by t.s))::numeric, 1),
                 'p95_s', round((percentile_cont(0.95) within group (order by t.s))::numeric, 1),
                 'n', count(*))
          from (select extract(epoch from (u.primera_decision - u.recibido_en))::double precision as s
                  from u where u.primera_decision is not null) t
         where t.s >= 0)),
    'cola', (
      select jsonb_build_object(
               'consumidor', v_consumidor,
               'pendientes', count(*) filter (where a.estado = 'pendiente'),
               'en_proceso', count(*) filter (where a.estado = 'en_proceso'),
               'mas_antigua_s', case
                 when min(a.creado_en) filter (where a.estado = 'pendiente') is null then null
                 else round(greatest(0, extract(epoch from (
                        now() - min(a.creado_en) filter (where a.estado = 'pendiente'))))::numeric, 1)
               end)
        from public.analisis a
       where a.consumidor = v_consumidor
         and a.estado in ('pendiente', 'en_proceso')),
    'bandas_decision', coalesce((
      select jsonb_agg(jsonb_build_object('banda', b.banda, 'accion', b.accion, 'n', b.n)
                       order by array_position(array['descartar', 'revisar', 'aceptar', 'sin_score'], b.banda),
                                array_position(array['aprobar', 'rechazar', 'devolver', 'marcar_duplicado',
                                                     'sin_decision'], b.accion))
        from bandas b), '[]'::jsonb),
    'concordancia', (
      select jsonb_build_object(
               'n', count(*),
               'coincide', count(*) filter (where cl.codigo_infraccion is not null
                                              and cl.codigo_infraccion = d.codigo_confirmado),
               'corregido', count(*) filter (where cl.codigo_infraccion is not null
                                               and cl.codigo_infraccion is distinct from d.codigo_confirmado),
               'sin_propuesta', count(*) filter (where cl.codigo_infraccion is null))
        from u
        join public.decisiones d on d.reporte_id = u.id and d.accion = 'aprobar'
        left join public.clasificaciones cl on cl.id = d.clasificacion_ia_id),
    'mapa_horario', coalesce((
      select jsonb_agg(jsonb_build_object('dia_semana', h.dia_semana, 'hora', h.hora, 'n', h.n)
                       order by h.dia_semana, h.hora)
        from horas h), '[]'::jsonb),
    'plataformas', coalesce((
      select jsonb_agg(jsonb_build_object('plataforma', p.plataforma, 'via', p.via, 'n', p.n)
                       order by array_position(array['android', 'ios', 'escritorio', 'otra', 'desconocida'],
                                               p.plataforma),
                                array_position(array['live', 'galeria', 'desconocido'], p.via))
        from plataformas p), '[]'::jsonb),
    'integridad', (
      select jsonb_build_object(
               'expedientes', count(*),
               'integros', count(*) filter (where v.integra))
        from u
        cross join lateral public.verificar_cadena(u.id) v),
    'custodia', jsonb_build_object(
      'sellos', (
        select jsonb_build_object(
                 'pendiente',  count(*) filter (where st.estado = 'pendiente'),
                 'confirmado', count(*) filter (where st.estado = 'confirmado'),
                 'fallido',    count(*) filter (where st.estado = 'fallido'))
          from public.sellos_tiempo st
         where (st.objetivo_tipo = 'expediente' and st.objetivo_id in (select u.id from u))
            or (st.objetivo_tipo = 'evidencia' and st.objetivo_id in (
                  select e.id from public.evidencias e where e.reporte_id in (select u.id from u)))),
      'firmas', (
        select jsonb_build_object(
                 'firmadas',   count(*) filter (where ce.firma is not null),
                 'pendientes', count(*) filter (where ce.firma is null))
          from public.custodia_eventos ce
         where ce.accion = 'decision_registrada'
           and ce.reporte_id in (select u.id from u))),
    'sin_origen', jsonb_build_object(
      'reportes', (select count(*) from rango g where g.origen is null)))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.metricas_operacion(public.origen_dato, date, date, text) is
  'QTPillo: metricas_operacion.v1 de un solo origen (el origen_dato del análisis del score '
  'vigente; sin score vigente solo en sin_origen). Solo validador y administrador. Rango de 1 a '
  '366 días de America/Bogota. Errores: 42501 metricas_no_autorizadas; P0001 origen_invalido | '
  'rango_fechas_invalido | ciudad_invalida.';

-- -----------------------------------------------------------------------------
-- 8. registrar_eventos_uso — lote de medición (solo anon, sin sesión)
-- -----------------------------------------------------------------------------
-- Orden de las comprobaciones, de la más barata a la más cara, para que una ráfaga de
-- llamadas de anon cueste poco y nunca espere por un candado:
--   1. sin sesión de persona (42501 medicion_con_sesion);
--   2. un objeto de como máximo 16 384 bytes (P0001 eventos_uso_invalido);
--   3. en plpgsql, la forma, las listas cerradas y la coherencia por tipo de eventos_uso.v1,
--      de 1 a 50 eventos (P0001 eventos_uso_invalido);
--   4. vía rápida, sin candado: con el día de Bogotá ya en 3 000 eventos o la visita en 300,
--      descarta el lote entero sin validar nada más;
--   5. json_matches_schema con eventos_uso.v1, la validación del contrato;
--   6. candado de los topes con pg_try_advisory_xact_lock: si otra llamada lo tiene, descarta
--      el lote sin esperar (motivo tope_diario); con el candado, recuenta y guarda lo que cabe.
-- Los topes descartan sin error: el cliente no reintenta lo descartado.
create or replace function public.registrar_eventos_uso(p_lote jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_claves_lote     constant text[] := array['version', 'visita_id', 'cliente_version', 'contexto', 'eventos'];
  c_claves_contexto constant text[] := array['superficie', 'plataforma', 'modo', 'pantalla'];
  c_superficies     constant text[] := array['portal', 'todo'];
  c_plataformas     constant text[] := array['android', 'ios', 'escritorio', 'otra'];
  c_modos           constant text[] := array['app', 'navegador'];
  c_pantallas       constant text[] := array['movil', 'tableta', 'escritorio'];
  c_rutas           constant text[] := array[
    '/', '/reportar', '/mis-reportes', '/mis-reportes/:id', '/mis-reportes/:id/comprobante',
    '/mi-cuenta', '/infracciones', '/infracciones/pico-y-placa', '/infracciones/transparencia',
    '/verificar', '/verificar/:expediente', '/privacidad', '/privacidad/politica', '/terminos',
    '/derechos-de-autor', '/accesibilidad', '/como-funciona', '/transparencia', '/contacto',
    '/mapa-del-sitio', 'otra'];
  c_pasos           constant text[] := array[
    'abrir', 'aviso_aceptado', 'camara_concedida', 'camara_denegada', 'foto_tomada',
    'vehiculo_detector', 'vehiculo_manual', 'envio_directo', 'envio_en_cola', 'envio_confirmado'];
  c_metricas        constant text[] := array['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];
  c_preferencias    constant text[] := array[
    'texto_grande', 'texto_muy_grande', 'texto_maximo', 'contraste_alto', 'espaciado_amplio',
    'enlaces_subrayados', 'movimiento_reducido', 'lectura_facil', 'lector_voz'];
  c_resultados      constant text[] := array['integra', 'alterada', 'no_encontrado', 'error'];
  c_tope_diario     constant integer := 3000;
  c_tope_visita     constant integer := 300;
  c_tope_bytes      constant integer := 16384;
  v_claves     text[];
  v_esperadas  text[];
  v_contexto   jsonb;
  v_evento     jsonb;
  v_i          integer;
  v_tipo       text;
  v_propios    text[];
  v_valor      numeric;
  v_n          integer;
  v_visita     uuid;
  v_inicio_dia timestamptz;
  v_resto_dia  integer;
  v_resto_vis  integer;
  v_aceptados  integer;
  v_motivo     text;
begin
  -- La medición viaja con la clave anon y sin la sesión de la persona.
  if (select auth.uid()) is not null then
    raise exception using errcode = '42501',
      message = 'medicion_con_sesion: la medicion se envia con la clave anon y sin sesion';
  end if;

  if p_lote is null or jsonb_typeof(p_lote) is distinct from 'object' then
    raise exception using errcode = 'P0001',
      message = 'eventos_uso_invalido: el lote es un objeto eventos_uso.v1';
  end if;
  if pg_column_size(p_lote) > c_tope_bytes then
    raise exception using errcode = 'P0001',
      message = format('eventos_uso_invalido: el lote supera %s bytes', c_tope_bytes);
  end if;

  -- Forma del lote.
  v_claves := array(select jsonb_object_keys(p_lote));
  if not (v_claves @> c_claves_lote and v_claves <@ c_claves_lote) then
    raise exception using errcode = 'P0001',
      message = 'eventos_uso_invalido: el lote lleva exactamente version, visita_id, cliente_version, contexto y eventos';
  end if;
  if p_lote -> 'version' is distinct from '1'::jsonb then
    raise exception using errcode = 'P0001', message = 'eventos_uso_invalido: version es 1';
  end if;
  if (jsonb_typeof(p_lote -> 'visita_id') = 'string'
      and p_lote ->> 'visita_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') is not true then
    raise exception using errcode = 'P0001',
      message = 'eventos_uso_invalido: visita_id es un UUID v4 en minusculas';
  end if;
  if (jsonb_typeof(p_lote -> 'cliente_version') = 'string'
      and length(p_lote ->> 'cliente_version') between 13 and 40
      and p_lote ->> 'cliente_version' ~ '^qtpillo-pwa/[0-9A-Za-z.+-]{1,28}$') is not true then
    raise exception using errcode = 'P0001',
      message = 'eventos_uso_invalido: cliente_version es qtpillo-pwa/<version>';
  end if;

  v_contexto := p_lote -> 'contexto';
  if jsonb_typeof(v_contexto) is distinct from 'object' then
    raise exception using errcode = 'P0001', message = 'eventos_uso_invalido: contexto es un objeto';
  end if;
  v_claves := array(select jsonb_object_keys(v_contexto));
  if not (v_claves @> c_claves_contexto and v_claves <@ c_claves_contexto)
     or (jsonb_typeof(v_contexto -> 'superficie') = 'string' and v_contexto ->> 'superficie' = any (c_superficies)) is not true
     or (jsonb_typeof(v_contexto -> 'plataforma') = 'string' and v_contexto ->> 'plataforma' = any (c_plataformas)) is not true
     or (jsonb_typeof(v_contexto -> 'modo') = 'string' and v_contexto ->> 'modo' = any (c_modos)) is not true
     or (jsonb_typeof(v_contexto -> 'pantalla') = 'string' and v_contexto ->> 'pantalla' = any (c_pantallas)) is not true then
    raise exception using errcode = 'P0001',
      message = 'eventos_uso_invalido: contexto lleva superficie, plataforma, modo y pantalla de sus listas';
  end if;

  if jsonb_typeof(p_lote -> 'eventos') is distinct from 'array' then
    raise exception using errcode = 'P0001', message = 'eventos_uso_invalido: eventos es un arreglo';
  end if;
  v_n := jsonb_array_length(p_lote -> 'eventos');
  if v_n < 1 or v_n > 50 then
    raise exception using errcode = 'P0001',
      message = format('eventos_uso_invalido: un lote lleva de 1 a 50 eventos, no %s', v_n);
  end if;

  -- Cada evento lleva exactamente los campos de su tipo.
  for v_evento, v_i in
    select e.valor, e.i::integer
      from jsonb_array_elements(p_lote -> 'eventos') with ordinality as e(valor, i)
  loop
    if jsonb_typeof(v_evento) is distinct from 'object' then
      raise exception using errcode = 'P0001',
        message = format('eventos_uso_invalido: el evento %s no es un objeto', v_i);
    end if;
    v_tipo := case when jsonb_typeof(v_evento -> 'tipo') = 'string' then v_evento ->> 'tipo' end;
    v_propios := case v_tipo
      when 'vista'         then array[]::text[]
      when 'captura'       then array['paso']
      when 'error'         then array['codigo']
      when 'vital'         then array['metrica', 'valor']
      when 'accesibilidad' then array['preferencia']
      when 'verificacion'  then array['resultado']
    end;
    if v_propios is null then
      raise exception using errcode = 'P0001',
        message = format('eventos_uso_invalido: el evento %s no tiene un tipo de la lista', v_i);
    end if;
    v_claves    := array(select jsonb_object_keys(v_evento));
    v_esperadas := array['tipo', 'ruta', 'ms_desde_carga'] || v_propios;
    if not (v_claves @> v_esperadas and v_claves <@ v_esperadas) then
      raise exception using errcode = 'P0001',
        message = format('eventos_uso_invalido: el evento %s (%s) no lleva exactamente sus campos', v_i, v_tipo);
    end if;
    if (jsonb_typeof(v_evento -> 'ruta') = 'string' and v_evento ->> 'ruta' = any (c_rutas)) is not true then
      raise exception using errcode = 'P0001',
        message = format('eventos_uso_invalido: el evento %s no tiene una ruta de la lista', v_i);
    end if;
    if jsonb_typeof(v_evento -> 'ms_desde_carga') is distinct from 'number' then
      raise exception using errcode = 'P0001',
        message = format('eventos_uso_invalido: ms_desde_carga del evento %s es un entero', v_i);
    end if;
    v_valor := (v_evento ->> 'ms_desde_carga')::numeric;
    if v_valor <> trunc(v_valor) or v_valor < 0 or v_valor > 86400000 then
      raise exception using errcode = 'P0001',
        message = format('eventos_uso_invalido: ms_desde_carga del evento %s es un entero de 0 a 86400000', v_i);
    end if;

    if v_tipo = 'captura' then
      if (jsonb_typeof(v_evento -> 'paso') = 'string' and v_evento ->> 'paso' = any (c_pasos)) is not true then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: el evento %s no tiene un paso de la lista', v_i);
      end if;
    elsif v_tipo = 'error' then
      if (jsonb_typeof(v_evento -> 'codigo') = 'string'
          and length(v_evento ->> 'codigo') between 5 and 67
          and v_evento ->> 'codigo' ~ '^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$') is not true then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: el evento %s no tiene un codigo de la interfaz', v_i);
      end if;
    elsif v_tipo = 'vital' then
      if (jsonb_typeof(v_evento -> 'metrica') = 'string' and v_evento ->> 'metrica' = any (c_metricas)) is not true then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: el evento %s no tiene una metrica de la lista', v_i);
      end if;
      if jsonb_typeof(v_evento -> 'valor') is distinct from 'number' then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: valor del evento %s es un numero', v_i);
      end if;
      v_valor := (v_evento ->> 'valor')::numeric;
      if v_valor < 0 or v_valor > 600000 then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: valor del evento %s va de 0 a 600000', v_i);
      end if;
    elsif v_tipo = 'accesibilidad' then
      if (jsonb_typeof(v_evento -> 'preferencia') = 'string'
          and v_evento ->> 'preferencia' = any (c_preferencias)) is not true then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: el evento %s no tiene una preferencia de la lista', v_i);
      end if;
    elsif v_tipo = 'verificacion' then
      if (jsonb_typeof(v_evento -> 'resultado') = 'string'
          and v_evento ->> 'resultado' = any (c_resultados)) is not true then
        raise exception using errcode = 'P0001',
          message = format('eventos_uso_invalido: el evento %s no tiene un resultado de la lista', v_i);
      end if;
    end if;
  end loop;

  -- Topes: 3 000 eventos por día de Bogotá y 300 por visita. Vía rápida sin candado: con el
  -- día o la visita llenos se descarta el lote entero sin validar más (conteos acotados por
  -- los índices de recibido_en y visita_id).
  v_visita := (p_lote ->> 'visita_id')::uuid;
  v_inicio_dia := date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
  select c_tope_diario - count(*) into v_resto_dia
    from (select 1 from public.eventos_uso e
           where e.recibido_en >= v_inicio_dia limit c_tope_diario) s;
  select c_tope_visita - count(*) into v_resto_vis
    from (select 1 from public.eventos_uso e
           where e.visita_id = v_visita limit c_tope_visita) s;
  if v_resto_dia <= 0 or v_resto_vis <= 0 then
    return jsonb_build_object(
      'aceptados',   0,
      'descartados', v_n,
      'motivo',      case when v_resto_dia <= 0 then 'tope_diario' else 'tope_visita' end);
  end if;

  -- Contrato completo (en Supabase lo aplica pg_jsonschema; repite lo validado arriba).
  if not extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/eventos_uso.v1.json","title":"eventos_uso.v1","description":"Lote de medición de uso que la interfaz ciudadana envía a public.registrar_eventos_uso(jsonb) con la clave anon y sin el JWT de la persona, solo si la persona permitió la medición (DA-65). Una visita es una carga de la app: visita_id es aleatorio por carga y no se guarda en el dispositivo. Sin IP, User-Agent, identificadores de reporte, expediente o persona, coordenadas ni texto libre: ruta es el patrón de una lista cerrada (los parámetros quedan como :id y :expediente; una ruta fuera de la lista es otra) y un error es un código de la interfaz. Cada evento lleva exactamente los campos de su tipo (oneOf de objetos cerrados, sin $ref: la base usa este archivo como literal de json_matches_schema). La base fija recibido_en, repite en plpgsql la coherencia por tipo (vital con metrica y valor, error con codigo, captura con paso, accesibilidad con preferencia, verificacion con resultado) y descarta sin error lo que supera los topes diario y por visita.","type":"object","additionalProperties":false,"required":["version","visita_id","cliente_version","contexto","eventos"],"properties":{"version":{"type":"integer","const":1},"visita_id":{"description":"UUID v4 en minúsculas (crypto.randomUUID()) generado al cargar la app; identifica la carga, no a la persona.","type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"},"cliente_version":{"description":"qtpillo-pwa/<versión de package.json>, el mismo valor que cliente_version de la ingesta.","type":"string","minLength":13,"maxLength":40,"pattern":"^qtpillo-pwa/[0-9A-Za-z.+-]{1,28}$"},"contexto":{"title":"contexto_visita","description":"Contexto grueso de la visita, común a todos los eventos del lote. superficie: build de la interfaz ciudadana (el backoffice no se mide); plataforma: por navigator.userAgentData.platform o el User-Agent grueso, nunca el User-Agent completo; modo: app si la ventana es standalone (instalada), navegador si es una pestaña; pantalla: por el ancho de la ventana.","type":"object","additionalProperties":false,"required":["superficie","plataforma","modo","pantalla"],"properties":{"superficie":{"type":"string","enum":["portal","todo"]},"plataforma":{"type":"string","enum":["android","ios","escritorio","otra"]},"modo":{"type":"string","enum":["app","navegador"]},"pantalla":{"type":"string","enum":["movil","tableta","escritorio"]}}},"eventos":{"description":"De 1 a 50 eventos por lote. ms_desde_carga: milisegundos enteros desde la carga de la app (performance.now() redondeado), nunca un instante absoluto.","type":"array","minItems":1,"maxItems":50,"items":{"title":"evento_uso","oneOf":[{"title":"evento_vista","description":"Navegación a una ruta (NavigationEnd).","type":"object","additionalProperties":false,"required":["tipo","ruta","ms_desde_carga"],"properties":{"tipo":{"type":"string","const":"vista"},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"ms_desde_carga":{"type":"integer","minimum":0,"maximum":86400000}}},{"title":"evento_captura","description":"Paso alcanzado en el flujo de captura.","type":"object","additionalProperties":false,"required":["tipo","ruta","ms_desde_carga","paso"],"properties":{"tipo":{"type":"string","const":"captura"},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"ms_desde_carga":{"type":"integer","minimum":0,"maximum":86400000},"paso":{"type":"string","enum":["abrir","aviso_aceptado","camara_concedida","camara_denegada","foto_tomada","vehiculo_detector","vehiculo_manual","envio_directo","envio_en_cola","envio_confirmado"]}}},{"title":"evento_error","description":"Error mostrado por la interfaz, como código estable de la UI (por ejemplo CAP-FALLO); nunca el texto del error ni el de la base.","type":"object","additionalProperties":false,"required":["tipo","ruta","ms_desde_carga","codigo"],"properties":{"tipo":{"type":"string","const":"error"},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"ms_desde_carga":{"type":"integer","minimum":0,"maximum":86400000},"codigo":{"type":"string","minLength":5,"maxLength":67,"pattern":"^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$"}}},{"title":"evento_vital","description":"Web Vital medido con la biblioteca web-vitals: valor en milisegundos, salvo CLS, que no tiene unidad.","type":"object","additionalProperties":false,"required":["tipo","ruta","ms_desde_carga","metrica","valor"],"properties":{"tipo":{"type":"string","const":"vital"},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"ms_desde_carga":{"type":"integer","minimum":0,"maximum":86400000},"metrica":{"type":"string","enum":["LCP","INP","CLS","FCP","TTFB"]},"valor":{"type":"number","minimum":0,"maximum":600000}}},{"title":"evento_accesibilidad","description":"Preferencia de accesibilidad activa: una por preferencia al iniciar la visita y otra cada vez que la persona activa una.","type":"object","additionalProperties":false,"required":["tipo","ruta","ms_desde_carga","preferencia"],"properties":{"tipo":{"type":"string","const":"accesibilidad"},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"ms_desde_carga":{"type":"integer","minimum":0,"maximum":86400000},"preferencia":{"type":"string","enum":["texto_grande","texto_muy_grande","texto_maximo","contraste_alto","espaciado_amplio","enlaces_subrayados","movimiento_reducido","lectura_facil","lector_voz"]}}},{"title":"evento_verificacion","description":"Resultado de /verificar: integra o alterada según cadena.integra de verificacion_expediente.v1, no_encontrado o error; nunca el estado ni el número del expediente.","type":"object","additionalProperties":false,"required":["tipo","ruta","ms_desde_carga","resultado"],"properties":{"tipo":{"type":"string","const":"verificacion"},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"ms_desde_carga":{"type":"integer","minimum":0,"maximum":86400000},"resultado":{"type":"string","enum":["integra","alterada","no_encontrado","error"]}}}]}}}}'::json, p_lote::json) then
    raise exception using errcode = 'P0001',
      message = 'eventos_uso_invalido: el lote no cumple eventos_uso.v1';
  end if;

  -- El candado serializa los lotes para que dos llamadas simultáneas no superen juntas los
  -- topes. anon nunca espera por él: si otra llamada lo tiene, el lote se descarta.
  if not pg_try_advisory_xact_lock(hashtextextended('eventos_uso:topes', 0)) then
    return jsonb_build_object('aceptados', 0, 'descartados', v_n, 'motivo', 'tope_diario');
  end if;
  select c_tope_diario - count(*) into v_resto_dia
    from public.eventos_uso e
   where e.recibido_en >= v_inicio_dia;
  select c_tope_visita - count(*) into v_resto_vis
    from public.eventos_uso e
   where e.visita_id = v_visita;
  v_aceptados := greatest(0, least(v_n, v_resto_dia, v_resto_vis));
  if v_aceptados < v_n then
    v_motivo := case when v_resto_dia <= v_resto_vis then 'tope_diario' else 'tope_visita' end;
  end if;

  insert into public.eventos_uso
    (visita_id, cliente_version, superficie, plataforma, modo, pantalla, tipo, ruta,
     ms_desde_carga, paso, codigo, metrica, valor, preferencia, resultado)
  select v_visita,
         p_lote ->> 'cliente_version',
         v_contexto ->> 'superficie',
         v_contexto ->> 'plataforma',
         v_contexto ->> 'modo',
         v_contexto ->> 'pantalla',
         e.valor ->> 'tipo',
         e.valor ->> 'ruta',
         (e.valor ->> 'ms_desde_carga')::numeric::integer,
         e.valor ->> 'paso',
         e.valor ->> 'codigo',
         e.valor ->> 'metrica',
         (e.valor ->> 'valor')::double precision,
         e.valor ->> 'preferencia',
         e.valor ->> 'resultado'
    from jsonb_array_elements(p_lote -> 'eventos') with ordinality as e(valor, i)
   where e.i <= v_aceptados
   order by e.i;

  return jsonb_build_object(
    'aceptados',   v_aceptados,
    'descartados', v_n - v_aceptados,
    'motivo',      v_motivo);
end;
$$;

comment on function public.registrar_eventos_uso(jsonb) is
  'QTPillo: registra un lote eventos_uso.v1 (1 a 50 eventos, como máximo 16 384 bytes) de una '
  'visita que permitió la medición. Solo anon, sin sesión. recibido_en lo fija la base; nada de '
  'IP ni identificadores persistentes. Con 3 000 eventos por día de America/Bogota o 300 por '
  'visita descarta sin error, y también si otra llamada tiene el candado de los topes (nunca '
  'espera); devuelve {aceptados, descartados, motivo: null | tope_diario | tope_visita}. '
  'Errores: 42501 medicion_con_sesion; P0001 eventos_uso_invalido.';

-- -----------------------------------------------------------------------------
-- 9. metricas_uso — pestaña Uso de la app del backoffice
-- -----------------------------------------------------------------------------
-- Errores, en este orden:
--   42501 metricas_no_autorizadas  la sesión no es de validación ni administración
--   P0001 rango_fechas_invalido    fechas nulas, hasta < desde o más de 366 días
-- Una visita es una carga de la app (visita_id distinto); su contexto es el del primer
-- evento que envió. Las listas salen de mayor a menor, sin ceros.
create or replace function public.metricas_uso(p_desde date, p_hasta date)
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
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'metricas_no_autorizadas: las metricas son de validacion y administracion';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or (p_hasta - p_desde) + 1 > 366 then
    raise exception using errcode = 'P0001',
      message = 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias';
  end if;

  v_inicio := p_desde::timestamp at time zone 'America/Bogota';
  v_fin    := (p_hasta + 1)::timestamp at time zone 'America/Bogota';

  with ev as (
    select e.*, (e.recibido_en at time zone 'America/Bogota')::date as dia
      from public.eventos_uso e
     where e.recibido_en >= v_inicio
       and e.recibido_en <  v_fin
  ),
  visitas as (
    select distinct on (ev.visita_id) ev.visita_id, ev.plataforma, ev.modo, ev.pantalla
      from ev
     order by ev.visita_id, ev.id
  ),
  por_dia as (
    select ev.dia, count(distinct ev.visita_id) as visitas
      from ev
     group by ev.dia
  )
  select jsonb_build_object(
    'version', 1,
    'desde', to_char(p_desde, 'YYYY-MM-DD'),
    'hasta', to_char(p_hasta, 'YYYY-MM-DD'),
    'generado_en', now(),
    'visitas', (
      select jsonb_build_object(
               'total', count(*),
               'por_dia', (
                 select jsonb_agg(jsonb_build_object('dia', to_char(dd.dia, 'YYYY-MM-DD'),
                                                     'visitas', coalesce(pd.visitas, 0))
                                  order by dd.dia)
                   from (select gs::date as dia
                           from generate_series(p_desde::timestamp, p_hasta::timestamp,
                                                interval '1 day') as gs) dd
                   left join por_dia pd on pd.dia = dd.dia),
               'por_plataforma', jsonb_build_object(
                 'android',    count(*) filter (where vi.plataforma = 'android'),
                 'ios',        count(*) filter (where vi.plataforma = 'ios'),
                 'escritorio', count(*) filter (where vi.plataforma = 'escritorio'),
                 'otra',       count(*) filter (where vi.plataforma = 'otra')),
               'por_modo', jsonb_build_object(
                 'app',       count(*) filter (where vi.modo = 'app'),
                 'navegador', count(*) filter (where vi.modo = 'navegador')),
               'por_pantalla', jsonb_build_object(
                 'movil',      count(*) filter (where vi.pantalla = 'movil'),
                 'tableta',    count(*) filter (where vi.pantalla = 'tableta'),
                 'escritorio', count(*) filter (where vi.pantalla = 'escritorio')))
        from visitas vi),
    'vistas', coalesce((
      select jsonb_agg(jsonb_build_object('ruta', x.ruta, 'n', x.n) order by x.n desc, x.ruta)
        from (select ev.ruta, count(*) as n from ev where ev.tipo = 'vista' group by ev.ruta) x),
      '[]'::jsonb),
    'embudo_captura', coalesce((
      select jsonb_agg(jsonb_build_object('paso', x.paso, 'visitas', x.visitas)
                       order by x.visitas desc, x.paso)
        from (select ev.paso, count(distinct ev.visita_id) as visitas
                from ev where ev.tipo = 'captura' group by ev.paso) x),
      '[]'::jsonb),
    'vitales', coalesce((
      select jsonb_agg(jsonb_build_object('metrica', x.metrica, 'ruta', x.ruta, 'p75', x.p75, 'n', x.n)
                       order by x.metrica, x.ruta)
        from (select ev.metrica, ev.ruta,
                     round((percentile_cont(0.75) within group (order by ev.valor))::numeric, 3) as p75,
                     count(*) as n
                from ev where ev.tipo = 'vital' group by ev.metrica, ev.ruta) x),
      '[]'::jsonb),
    'errores', coalesce((
      select jsonb_agg(jsonb_build_object('codigo', x.codigo, 'n', x.n) order by x.n desc, x.codigo)
        from (select ev.codigo, count(*) as n
                from ev where ev.tipo = 'error'
               group by ev.codigo
               order by count(*) desc, ev.codigo
               limit 100) x),
      '[]'::jsonb),
    'accesibilidad', coalesce((
      select jsonb_agg(jsonb_build_object('preferencia', x.preferencia, 'visitas', x.visitas)
                       order by x.visitas desc, x.preferencia)
        from (select ev.preferencia, count(distinct ev.visita_id) as visitas
                from ev where ev.tipo = 'accesibilidad' group by ev.preferencia) x),
      '[]'::jsonb),
    'verificacion', coalesce((
      select jsonb_agg(jsonb_build_object('resultado', x.resultado, 'n', x.n) order by x.n desc, x.resultado)
        from (select ev.resultado, count(*) as n
                from ev where ev.tipo = 'verificacion' group by ev.resultado) x),
      '[]'::jsonb))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.metricas_uso(date, date) is
  'QTPillo: metricas_uso.v1 sobre eventos_uso (visitas que permitieron la medición; una visita '
  'es una carga de la app). Solo validador y administrador. Rango de 1 a 366 días de '
  'America/Bogota. Errores: 42501 metricas_no_autorizadas; P0001 rango_fechas_invalido.';

-- -----------------------------------------------------------------------------
-- 10. retencion_eventos_uso — 90 días (propietario y pg_cron)
-- -----------------------------------------------------------------------------
create or replace function public.retencion_eventos_uso()
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_borrados integer;
begin
  delete from public.eventos_uso e
   where e.recibido_en < now() - interval '90 days';
  get diagnostics v_borrados = row_count;
  return jsonb_build_object('borrados', v_borrados, 'ejecutado_en', now());
end;
$$;

comment on function public.retencion_eventos_uso() is
  'QTPillo: borra los eventos de uso de más de 90 días (DA-65). Solo el propietario y el job '
  'retencion_eventos_uso la ejecutan.';

-- -----------------------------------------------------------------------------
-- 11. EXECUTE: la lista exacta de quién ejecuta qué
-- -----------------------------------------------------------------------------
revoke all on function public.estadisticas_suprimir(bigint[], integer, boolean, boolean[], boolean[], integer[])
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.estadisticas_proteger_periodo(bigint[], integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.estadisticas_proteger_meses(bigint[], bigint[], integer, boolean, boolean)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.estadisticas_cifra(bigint, boolean)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.calcular_estadisticas_publicas()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.retencion_eventos_uso()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.estadisticas_publicas()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.metricas_operacion(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.metricas_uso(date, date)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.registrar_eventos_uso(jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

grant execute on function public.estadisticas_publicas() to anon, authenticated;
grant execute on function public.metricas_operacion(public.origen_dato, date, date, text) to authenticated;
grant execute on function public.metricas_uso(date, date) to authenticated;
grant execute on function public.registrar_eventos_uso(jsonb) to anon;

-- -----------------------------------------------------------------------------
-- 12. Jobs (corren como postgres; horario de pg_cron en UTC)
-- -----------------------------------------------------------------------------
do $$
declare
  j record;
begin
  for j in
    select * from (values
      ('estadisticas_publicas_refrescar', '7 * * * *',  'select public.calcular_estadisticas_publicas();'),
      ('retencion_eventos_uso',           '45 3 * * *', 'select public.retencion_eventos_uso();')
    ) as v(nombre, horario, sentencia)
  loop
    -- Idempotencia: desprogramar antes de programar evita duplicados al reaplicar.
    if exists (select 1 from cron.job c where c.jobname = j.nombre) then
      perform cron.unschedule(j.nombre);
    end if;
    perform cron.schedule(j.nombre, j.horario, j.sentencia);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 13. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_tabla text;
  v_rol   text;
  f       record;
begin
  foreach v_tabla in array array['public.estadisticas_publicas_instantaneas', 'public.eventos_uso'] loop
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_tabla::regclass) then
      raise exception 'lote_99: % no tiene RLS', v_tabla;
    end if;
    if exists (select 1 from pg_catalog.pg_policies p
                where p.schemaname = 'public' and p.tablename = split_part(v_tabla, '.', 2)) then
      raise exception 'lote_99: % no admite politicas', v_tabla;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_table_privilege(v_rol, v_tabla, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') then
        raise exception 'lote_99: % conserva privilegios sobre %', v_rol, v_tabla;
      end if;
    end loop;
  end loop;

  for f in
    select * from (values
      ('public.estadisticas_publicas()',                                   array['anon', 'authenticated']),
      ('public.metricas_operacion(public.origen_dato,date,date,text)',      array['authenticated']),
      ('public.metricas_uso(date,date)',                                   array['authenticated']),
      ('public.registrar_eventos_uso(jsonb)',                              array['anon']),
      ('public.calcular_estadisticas_publicas()',                          array[]::text[]),
      ('public.retencion_eventos_uso()',                                   array[]::text[]),
      ('public.estadisticas_suprimir(bigint[],integer,boolean,boolean[],boolean[],integer[])', array[]::text[]),
      ('public.estadisticas_proteger_periodo(bigint[],integer)',           array[]::text[]),
      ('public.estadisticas_proteger_meses(bigint[],bigint[],integer,boolean,boolean)', array[]::text[]),
      ('public.estadisticas_cifra(bigint,boolean)',                        array[]::text[])
    ) as v(firma, roles)
  loop
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_99: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 14. Primera instantánea: estadisticas_publicas() nunca queda vacía
-- -----------------------------------------------------------------------------
do $$
begin
  perform public.calcular_estadisticas_publicas();
end
$$;

commit;
