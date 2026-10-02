-- =============================================================================
-- QTPillo · allowlist normativa · activación/verificación de fuentes (video)
-- CA-catalogo-infracciones-video · plan Engram #7810 (T4)
-- =============================================================================
-- OPERACIÓN POSTERIOR SEPARADA al alta (lote-fuente-video.sql). NO se ejecuta en la
-- misma publicación que el alta: el contrato del lote 82 hace nacer toda fuente
-- activa=false, verificada=false y solo la RPC la activa/verifica.
--
-- Uso (administración técnica, cuando el cotejo habilita la fuente):
--   psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt-video/lote-fuente-activacion-video.sql
--
-- Qué hace: por cada una de las tres fuentes institucionales (identificadas por su
-- `referencia_oficial`), reconstruye el bloque `esperado` desde el estado actual y envía
-- `nuevo` con activa=true, verificada=true. Es optimista: si la fuente cambió, aborta
-- 40001 neurocnt_fuente_conflicto sin aplicar nada.
--
-- PENDIENTE: esta activación no fue ejecutada por el agente (acto de administración
-- separado). Ver ACTA-FIRMA.md.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin_uuid', 'role', 'authenticated')::text, true);
set local role authenticated;

select public.publicar_fuente_normativa(
  jsonb_build_object(
    'op', 'actualizar',
    'fuente_id', f.id,
    'esperado', jsonb_build_object(
        'activa', f.activa,
        'verificada', f.verificada,
        'titulo', f.titulo,
        'dominio', f.dominio,
        'url_base', f.url_base,
        'referencia_oficial', f.referencia_oficial,
        'jurisdiccion', f.jurisdiccion,
        'vigente_desde', to_char(f.vigente_desde, 'YYYY-MM-DD'),
        'vigente_hasta', to_char(f.vigente_hasta, 'YYYY-MM-DD')),
    'nuevo', jsonb_build_object(
        'activa', true,
        'verificada', true,
        'titulo', f.titulo,
        'dominio', f.dominio,
        'url_base', f.url_base,
        'referencia_oficial', f.referencia_oficial,
        'jurisdiccion', f.jurisdiccion,
        'vigente_desde', to_char(f.vigente_desde, 'YYYY-MM-DD'),
        'vigente_hasta', to_char(f.vigente_hasta, 'YYYY-MM-DD'))
  )
) as fuente_activada
from public.fuentes_normativas f
where f.referencia_oficial in (
  'SISJUR i=40067 (SUIN 30038669); D.O. 47784 del 28-jul-2010',
  'Función Pública i=5557; D.O. 44893 del 07-ago-2002',
  'SISJUR i=154169; D.O. 52.135 del 23-ago-2022'
)
order by f.referencia_oficial;

commit;
