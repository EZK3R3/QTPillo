-- =============================================================================
-- QTPillo · lote 37 · configuraciones del backoffice
-- Fuente: docs/arquitectura/decisiones.md (DA-08, DA-11, DA-13) ·
--         packages/contracts/schemas/limites_ingesta.v1.json, mapa_calor.v1.json,
--         metas_reto.v1.json
-- Depende de: 04 (public.configuraciones, configuraciones_clave_dominio,
--             configuraciones_vigente_uq, trg_configuraciones_inmutable)
-- Idempotente: sí (drop constraint if exists + add constraint; insert … where not exists)
-- =============================================================================
-- Qué garantiza:
--   1. El dominio de claves admite limites_ingesta, mapa_calor y metas_reto además de las
--      cinco del motor y de la captura.
--   2. Cada clave nueva nace con su versión 1 vigente, de modo que el límite de ingesta,
--      el mapa y el tablero de metas tienen siempre un valor que leer.
--
-- Por qué tres claves propias y no campos dentro de las existentes:
--   - limites_captura es pública por limites_captura() y es el contrato PWA-bucket; el
--     límite de ingesta y el k del mapa no son información para el ciudadano.
--   - pipeline, pesos_senales, umbrales_senales y umbrales_score pertenecen al perfil de
--     ejecución del motor y rigen al publicar un perfil; estas tres rigen al publicarse.
-- Lectura: validador y administrador (configuraciones_select_backoffice) y el worker
-- (configuraciones_select_worker). Los CHECK de esquema de las tres claves los añade la
-- migración de contratos del backoffice, que valida también estas filas.
-- =============================================================================

alter table public.configuraciones drop constraint if exists configuraciones_clave_dominio;
alter table public.configuraciones add constraint configuraciones_clave_dominio check (
  clave in ('umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura', 'pipeline',
            'limites_ingesta', 'mapa_calor', 'metas_reto'));

-- Valores iniciales del piloto; la persona administradora los cambia con
-- publicar_configuracion() sin migración.
insert into public.configuraciones (clave, version, valor, descripcion, creado_por)
select v.clave, 1, v.valor, v.descripcion, null
  from (values
    ('limites_ingesta',
     '{"version":1,"ventana_minutos":60,"max_por_autor":10,"max_por_dispositivo":20}'::jsonb,
     'Límite de reportes por autor y por huella de dispositivo dentro de una ventana deslizante. '
     'Valores iniciales del piloto sin datos de uso: 10 por autor y 20 por dispositivo por hora. '
     'Superarlo rechaza la ingesta con el código limite_ingesta.'),
    ('mapa_calor',
     '{"version":1,"k_minimo":5}'::jsonb,
     'Mínimo de reportes para publicar una celda del mapa de calor. La base aplica '
     'greatest(5, k_minimo): ningún valor configurado baja el piso de 5.'),
    ('metas_reto',
     '{"version":1,"metas":[{"familia":"integridad","metrica":"tasa_integridad","dimension_tipo":"total","dimension_valor":"total","objetivo":1,"sentido":"mayor_mejor","fuente":"modelo-datos.md: la meta de integridad es 100 %"}]}'::jsonb,
     'Metas del reto que el tablero compara con la última corrida de evaluación. Solo se siembra '
     'la meta verificable (integridad 100 %); las demás las publica la persona administradora.')
  ) as v(clave, valor, descripcion)
 where not exists (
   select 1 from public.configuraciones c where c.clave = v.clave and c.version = 1);
