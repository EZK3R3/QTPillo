-- =============================================================================
-- QTPillo · lote 104 · registro de CAT-Net v2 en el catálogo de modelos
-- Fuente: CA-registro-catnet · docs/arquitectura/modelo-datos.md (§18)
--         · README de mjkwon2021/CAT-Net en 331b8059c3f55efec1d9075de79dd153413f2061 (licencias)
-- Depende de: 04 (public.modelos_ia), 28 (modelo_publicado_inmutable),
--             70 (identidad de splicing-catnet)
-- Idempotente: sí (update por clave y revisión con los mismos valores; el trigger se
--              desactiva y se reactiva dentro de la misma transacción)
-- =============================================================================
-- Qué garantiza:
--   1. La ficha `splicing-catnet` declara lo que la ejecución atesta: código Apache-2.0,
--      pesos CC-BY-4.0 (uso con atribución a Kwon et al.), la huella SHA-256 de los pesos
--      CAT_full_v2 y, como evidencia, el README de la revisión fijada.
--   2. `autorizacion_operativa = true` autoriza a operar en shadow: peso, contribución y
--      veto siguen en cero; llevar la señal al score es un cambio de perfil y calibración.
--   3. La identidad del modelo no cambia (clave, nombre, proveedor, tipo, versión,
--      pesos_clave, modo): las señales y los mapas producidos siguen apuntando al mismo
--      modelo, que ahora identifica los pesos que los produjeron.
--   4. `modelo_publicado_inmutable` se desactiva solo para esta sentencia, como en el
--      lote 70; el bloque final aborta si la ficha no quedó registrada o si el trigger no
--      quedó activo.
-- =============================================================================
begin;

alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;

update public.modelos_ia
   set licencia = 'Apache-2.0 (código) / CC-BY-4.0 (pesos)',
       parametros = parametros || jsonb_build_object(
         'pesos_sha256', 'f82aaafdd1142775231feedcea0bb7027f7370561d9e8d107465454001865989',
         'licencia_aprobada', true,
         'autorizacion_operativa', true,
         'evidencia_licencia',
           'https://github.com/mjkwon2021/CAT-Net/blob/331b8059c3f55efec1d9075de79dd153413f2061/README.md')
 where clave = 'splicing-catnet'
   and version = '331b8059c3f55efec1d9075de79dd153413f2061';

alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

do $$
begin
  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'splicing-catnet'
       and version = '331b8059c3f55efec1d9075de79dd153413f2061'
       and tipo = 'splicing'
       and activo
       and licencia = 'Apache-2.0 (código) / CC-BY-4.0 (pesos)'
       and parametros ->> 'pesos_clave' = 'CAT_full_v2'
       and parametros ->> 'modo' = 'shadow'
       and parametros ->> 'pesos_sha256' = 'f82aaafdd1142775231feedcea0bb7027f7370561d9e8d107465454001865989'
       and (parametros ->> 'licencia_aprobada')::boolean
       and (parametros ->> 'autorizacion_operativa')::boolean
  ) then
    raise exception 'registro_catnet_incompleto: splicing-catnet no tiene la identidad o la ficha esperadas';
  end if;
  if not exists (
    select 1
      from pg_trigger
     where tgrelid = 'public.modelos_ia'::regclass
       and tgname = 'trg_modelo_publicado_inmutable'
       and tgenabled = 'O'
  ) then
    raise exception 'registro_catnet_trigger_inactivo: modelo_publicado_inmutable debe quedar activo';
  end if;
end
$$;

commit;
