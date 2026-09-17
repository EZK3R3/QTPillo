-- =============================================================================
-- QTPillo · migración 55 · corrección forward del cierre determinístico CA5
-- Conserva disponible_en para no reencolar el análisis al marcarlo incompleto.
-- =============================================================================
begin;

create or replace function public.marcar_analisis_incompleto_definitivo(
  p_analisis_id uuid, p_error_codigo text, p_error text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_reporte uuid;
begin
  if p_error_codigo is null or p_error_codigo !~ '^[a-z][a-z0-9_]{2,79}$' then
    raise exception 'error_codigo_invalido';
  end if;
  select reporte_id into v_reporte
    from public.analisis
   where id = p_analisis_id
     and estado in ('pendiente', 'en_proceso');
  if not found then
    raise exception 'analisis_inexistente_o_cerrado';
  end if;
  update public.analisis
     set estado = 'incompleto',
         finalizado_en = coalesce(finalizado_en, now()),
         error_codigo = p_error_codigo,
         error_ultimo = left(coalesce(p_error, ''), 2000)
   where id = p_analisis_id;
  update public.reportes
     set estado = 'error_analisis'
   where id = v_reporte;
end;
$$;

revoke all on function public.marcar_analisis_incompleto_definitivo(uuid,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.marcar_analisis_incompleto_definitivo(uuid,text,text)
  to qtpillo_worker;

commit;
