-- =============================================================================
-- QTPillo · lote 84 · integridad de cierre de consulta normativa
-- Fuente: Engram #6284 (CA-neurocnt-consulta, plan) · docs/arquitectura/neurocnt.md §7
-- Depende de: 28 (consultas_normativas), 47 (reloj de recuperación)
-- Idempotente: sí (drop constraint if exists + add constraint)
-- =============================================================================
-- Qué garantiza:
--   1. Una consulta `fallida` siempre lleva `error_codigo`; cualquier otro estado no lo lleva
--      (`neurocnt_consulta_error_estado`). El cierre queda coherente: `fallida ⇔ motivo`.
--   2. El motivo de fallo es un código seguro `snake_case` de 3..100 caracteres
--      (`neurocnt_consulta_error_formato`), apto para diagnóstico sin filtrar texto crudo.
--   3. `completada ⇔ fragmentos>0` (diferido del lote 28) se conserva sin cambios.
-- =============================================================================
begin;

alter table public.consultas_normativas drop constraint if exists neurocnt_consulta_error_formato;
alter table public.consultas_normativas add constraint neurocnt_consulta_error_formato
  check (error_codigo is null or error_codigo ~ '^[a-z][a-z0-9_]{2,99}$');

alter table public.consultas_normativas drop constraint if exists neurocnt_consulta_error_estado;
alter table public.consultas_normativas add constraint neurocnt_consulta_error_estado
  check ((estado::text = 'fallida') = (error_codigo is not null));

comment on column public.consultas_normativas.error_codigo is
  'QTPillo: motivo seguro de una consulta fallida (snake_case, 3..100). Presente si y solo si '
  'estado=fallida; `completada`/`sin_resultados` lo llevan null.';

commit;
