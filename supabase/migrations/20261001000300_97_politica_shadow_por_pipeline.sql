-- =============================================================================
-- QTPillo · lote 97 · política de las señales shadow por versión de pipeline
-- Fuente: docs/arquitectura/modelo-datos.md (antifraude.politica_senal_perfil) ·
--         packages/pixelguard/src/qtpillo_pixelguard/perfil.py (VERSIONES_CON_RECAPTURA,
--         VERSIONES_CON_IA_GENERADA, VERSIONES_CON_SPLICING)
-- Depende de: 07 (perfiles_ejecucion, senales_catalogo), 04 (configuraciones),
--             35 (politica_senal_perfil y su uso en perfil_vigente/perfil_por_id),
--             73 (EXECUTE solo para qtpillo_worker), 81 (pipeline v10)
-- Idempotente: sí (create or replace con la misma firma; revoke y grant que se reaplican igual)
-- =============================================================================
-- Qué garantiza:
--   1. La política efectiva de las señales que un pipeline ejecuta en shadow la fija la
--      versión de ese pipeline (configuraciones.valor ->> 'version' del
--      configuracion_pipeline_id del perfil), con la misma regla con la que PixelGuard
--      carga el perfil: moire_fft es degradante desde v7, ia_generada_prob desde v8, y
--      splicing_prob y trufor_prob desde v9. Un perfil publicado con otra clave sobre un
--      pipeline existente (un clon de v10 creado desde la administración) recibe la
--      política de ese pipeline y el worker lo carga.
--   2. Los perfiles v1 a v10 conservan su política: la versión de su pipeline es la de su
--      clave (prueba 75).
--   3. phash_dup conserva su regla (bloqueante si el perfil le da veto o peso) y el resto
--      de señales, la del catálogo.
--   4. Solo qtpillo_worker ejecuta la función; la usan perfil_vigente(), perfil_por_id()
--      y la coherencia de scores, que la invocan como propietario.
-- Una versión de pipeline nueva que ejecute estas señales en shadow se añade aquí y en
-- los conjuntos VERSIONES_CON_* de PixelGuard en el mismo cambio.
-- =============================================================================
begin;

create or replace function antifraude.politica_senal_perfil(
  p_perfil_id uuid, p_clave text
) returns public.politica_senal
language sql stable security definer set search_path = '' as $$
  select case
    when cp.valor ->> 'version' in ('v7', 'v8', 'v9', 'v10')
      and p_clave = 'moire_fft'
      then 'degradante'::public.politica_senal
    when cp.valor ->> 'version' in ('v8', 'v9', 'v10')
      and p_clave = 'ia_generada_prob'
      then 'degradante'::public.politica_senal
    when cp.valor ->> 'version' in ('v9', 'v10')
      and p_clave in ('splicing_prob', 'trufor_prob')
      then 'degradante'::public.politica_senal
    when p_clave = 'phash_dup'
      and (cu.valor #>> '{senales,phash_dup,veto}') is not null
      then 'bloqueante'::public.politica_senal
    when p_clave = 'phash_dup'
      and coalesce((cw.valor -> 'familias' -> 'duplicado' -> 'senales' ->> 'phash_dup')::numeric, 0) > 0
      then 'bloqueante'::public.politica_senal
    else coalesce(sc.politica, 'informativa'::public.politica_senal)
  end
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    left join antifraude.senales_catalogo sc on sc.clave = p_clave
   where p.id = p_perfil_id;
$$;

comment on function antifraude.politica_senal_perfil(uuid, text) is
  'Política efectiva de una señal en un perfil. Las señales que el pipeline del perfil '
  'ejecuta en shadow son degradantes según su versión (moire_fft desde v7, ia_generada_prob '
  'desde v8, splicing_prob y trufor_prob desde v9, como PixelGuard); phash_dup es bloqueante '
  'si el perfil le da veto o peso; el resto, la del catálogo.';

revoke all on function antifraude.politica_senal_perfil(uuid, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
grant execute on function antifraude.politica_senal_perfil(uuid, text) to qtpillo_worker;

commit;
