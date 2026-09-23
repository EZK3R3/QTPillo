-- QTPillo · migración 79 · identidad v2 y baja explícita de la revisión v1 de IA generada
-- Forward-only: no toca los snapshots 09/26/62–78.
-- CA10: cada texto del pedido corresponde a exactamente una revisión declarada. La
-- identidad del principal pasa a v2 y la revisión v1 queda dada de baja: su aceptación
-- se revoca y su caché se purga (la caché es reproducibilidad, no auditoría).
begin;

-- -----------------------------------------------------------------------------
-- 1. Identidad del principal a v2
-- -----------------------------------------------------------------------------
-- `innti-dev` ya está referenciado por perfiles vigentes/retirados, así que el
-- trigger `modelo_publicado_inmutable` bloquea toda mutación de su definición.
-- Igual que en la migración 70, CA10 finaliza la revisión de forma explícita y
-- auditada: se deshabilita el trigger solo para esta sentencia, se fija la
-- identidad autorizada y se restaura en la misma transacción (idempotente).
alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;

do $$
begin
  if not exists (select 1 from public.modelos_ia where clave = 'innti-dev') then
    raise exception using errcode = '22023',
      message = 'ia_generada_v2_requiere_identidad';
  end if;
  update public.modelos_ia
     set version = 'innti-dev+prompt:ia-generada.v2',
         prompt_version = 'ia-generada.v2',
         parametros = parametros || '{"prompt_version":"ia-generada.v2"}'::jsonb
   where clave = 'innti-dev';
end;
$$;

alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

-- -----------------------------------------------------------------------------
-- 2. Baja explícita de la revisión v1: aceptación revocada y caché purgada
-- -----------------------------------------------------------------------------
update public.dataset_proveedores_aceptacion
   set revocado_en = now()
 where servicio = 'innti-dev'
   and revision = 'innti-dev+prompt:ia-generada.v1'
   and revocado_en is null;

delete from public.cache_ia_generada
 where servicio = 'innti-dev'
   and revision = 'innti-dev+prompt:ia-generada.v1';

commit;
