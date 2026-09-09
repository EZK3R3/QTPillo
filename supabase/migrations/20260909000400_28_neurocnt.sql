-- NeuroCNT: agregado interno; contrato vigente docs/arquitectura/neurocnt.md.
-- Cada fase inserta entradas/salidas y cierra en UNA transaccion. Los CHECK
-- diferidos validan soporte minimo al commit. Ningun resultado cerrado se edita.
create table if not exists public.neurocnt_ejecuciones (
 id uuid primary key default gen_random_uuid(),
 analisis_id uuid not null, reporte_id uuid not null,
 perfil_ejecucion_id uuid not null references antifraude.perfiles_ejecucion(id),
 version smallint not null default 1 check(version>0),
 pipeline_version text not null check(length(pipeline_version) between 1 and 120),
 idempotency_key text not null unique check(length(idempotency_key) between 1 and 200),
 estado public.estado_neurocnt_ejecucion not null default 'pendiente',
 intento smallint not null default 0, max_intentos smallint not null default 3,
 worker_id text, token uuid, latido_en timestamptz,
 iniciado_en timestamptz, finalizado_en timestamptz,
 error_codigo text check(length(error_codigo)<=100), error_detalle text check(length(error_detalle)<=1000),
 capacidades_omitidas jsonb not null default '[]', resultado_canonico jsonb,
 creado_en timestamptz not null default now(),
 unique(analisis_id,version), unique(id,analisis_id,reporte_id),
 foreign key(analisis_id,reporte_id) references public.analisis(id,reporte_id),
 check(max_intentos between 1 and 10 and intento between 0 and max_intentos),
 check((estado in ('pendiente','en_proceso'))=(finalizado_en is null)),
 check(jsonb_typeof(capacidades_omitidas)='array')
);
create index if not exists neurocnt_cola_idx on public.neurocnt_ejecuciones(creado_en) where estado in ('pendiente','fallida_reintentable','en_proceso');

create table if not exists public.extracciones_visuales (
 id uuid primary key default gen_random_uuid(), ejecucion_id uuid not null references public.neurocnt_ejecuciones(id),
 modelo_id uuid not null references public.modelos_ia(id), prompt_version text not null check(length(prompt_version) between 1 and 120),
 schema_version text not null check(length(schema_version) between 1 and 120),
 estado public.estado_extraccion_visual not null default 'en_proceso',
 entrada_canonica jsonb, respuesta_canonica jsonb,
 entrada_hash text, respuesta_hash text, anonimizado_en timestamptz,
 traza_id text check(length(traza_id)<=200), tokens_entrada integer check(tokens_entrada>=0), tokens_salida integer check(tokens_salida>=0), costo_usd numeric(12,6) check(costo_usd>=0),
 creado_en timestamptz not null default now(), finalizado_en timestamptz,
 check((estado='en_proceso')=(finalizado_en is null)),
 check(estado in ('en_proceso','fallida') or respuesta_canonica is not null or anonimizado_en is not null),
 check(octet_length(entrada_canonica::text)<=262144 and octet_length(respuesta_canonica::text)<=262144)
);
create index if not exists extracciones_ejecucion_idx on public.extracciones_visuales(ejecucion_id,creado_en desc);
create table if not exists public.extraccion_evidencias (
 extraccion_id uuid not null references public.extracciones_visuales(id), evidencia_id uuid not null references public.evidencias(id),
 orden smallint not null check(orden>0), primary key(extraccion_id,evidencia_id), unique(extraccion_id,orden)
);
create index if not exists extraccion_evidencias_evidencia_idx on public.extraccion_evidencias(evidencia_id);
create table if not exists public.hechos_catalogo (
 clave text not null check(clave ~ '^[a-z][a-z0-9_]*[.][a-z][a-z0-9_]*$'), version integer not null check(version>0),
 tipo_valor public.tipo_valor_hecho not null, valores_permitidos jsonb,
 cardinalidad public.cardinalidad_hecho not null default 'unico', requiere_soporte_visual boolean not null default true,
 activo boolean not null default true, primary key(clave,version),
 check(valores_permitidos is null or (jsonb_typeof(valores_permitidos)='array' and jsonb_array_length(valores_permitidos)>0))
);
create table if not exists public.hechos_visuales (
 id uuid primary key default gen_random_uuid(), extraccion_id uuid not null references public.extracciones_visuales(id),
 orden smallint not null check(orden>0), clave text not null, catalogo_version integer not null,
 valor_texto text check(length(valor_texto)<=200), valor_numero numeric, valor_booleano boolean,
 indeterminado boolean not null default false, confianza numeric(5,4) not null check(confianza between 0 and 1),
 creado_en timestamptz not null default now(), foreign key(clave,catalogo_version) references public.hechos_catalogo(clave,version), unique(extraccion_id,orden),
 check((indeterminado and num_nonnulls(valor_texto,valor_numero,valor_booleano)=0) or (not indeterminado and num_nonnulls(valor_texto,valor_numero,valor_booleano)=1))
);
create index if not exists hechos_extraccion_idx on public.hechos_visuales(extraccion_id,clave);
create table if not exists public.hechos_evidencias (
 hecho_id uuid not null references public.hechos_visuales(id), evidencia_id uuid not null references public.evidencias(id),
 bbox_x numeric not null check(bbox_x between 0 and 1), bbox_y numeric not null check(bbox_y between 0 and 1),
 bbox_ancho numeric not null check(bbox_ancho>0 and bbox_ancho<=1), bbox_alto numeric not null check(bbox_alto>0 and bbox_alto<=1),
 descripcion text not null check(length(descripcion) between 1 and 500), primary key(hecho_id,evidencia_id), check(bbox_x+bbox_ancho<=1 and bbox_y+bbox_alto<=1)
);
create index if not exists hechos_evidencias_evidencia_idx on public.hechos_evidencias(evidencia_id);

-- Exact HTTPS authority and path boundary. Reject percent encoding altogether:
-- no encoded traversal, credentials, query, fragment, ports or redirect host tricks.
create or replace function public.neurocnt_url_permitida(p_url text,p_dominio text,p_base text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_dominio ~ '^[a-z0-9]+([.-][a-z0-9]+)*[.][a-z]{2,}$'
 and p_url ~ '^https://[a-z0-9.-]+(/[A-Za-z0-9_./~-]*)?$'
 and p_url !~ '(^|/)[.][.]?(/|$)'
 and split_part(substr(p_url,9),'/',1)=p_dominio
 and (p_url=p_base or starts_with(p_url,rtrim(p_base,'/')||'/')),false)
$$;
create table if not exists public.fuentes_normativas (
 id uuid primary key default gen_random_uuid(), tipo public.tipo_fuente_normativa not null,
 titulo text not null check(length(titulo) between 1 and 300), dominio text not null,
 url_base text not null check(length(url_base)<=2048), referencia_oficial text not null check(length(referencia_oficial) between 1 and 300),
 jurisdiccion text check(length(jurisdiccion)<=120), vigente_desde date, vigente_hasta date,
 activa boolean not null default false, verificada boolean not null default false,
 creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
 check(public.neurocnt_url_permitida(url_base,dominio,url_base)), check(vigente_hasta is null or vigente_desde is null or vigente_hasta>=vigente_desde)
);
create index if not exists fuentes_habilitadas_idx on public.fuentes_normativas(activa,verificada,jurisdiccion);
create table if not exists public.consultas_normativas (
 id uuid primary key default gen_random_uuid(), ejecucion_id uuid not null references public.neurocnt_ejecuciones(id), fuente_id uuid not null references public.fuentes_normativas(id),
 entrada_canonica jsonb not null, terminos_busqueda text not null check(length(terminos_busqueda) between 1 and 1000),
 url_solicitada text not null check(length(url_solicitada)<=2048), proveedor_version text not null check(length(proveedor_version) between 1 and 120),
 estado public.estado_consulta_normativa not null default 'en_proceso', error_codigo text check(length(error_codigo)<=100),
 creado_en timestamptz not null default now(), finalizado_en timestamptz,
 check((estado='en_proceso')=(finalizado_en is null)), check(octet_length(entrada_canonica::text)<=262144)
);
create index if not exists consultas_ejecucion_idx on public.consultas_normativas(ejecucion_id,creado_en);
create table if not exists public.consulta_resultados (
 consulta_id uuid not null references public.consultas_normativas(id), orden smallint not null check(orden>0),
 url_final text not null check(length(url_final)<=2048), titulo text check(length(titulo)<=300), referencia_detectada text check(length(referencia_detectada)<=500),
 fragmento_snapshot text not null check(length(fragmento_snapshot) between 1 and 16000),
 hash_fragmento text generated always as (encode(extensions.digest(fragmento_snapshot,'sha256'),'hex')) stored,
 recuperado_en timestamptz not null default now(), puntaje_recuperacion numeric check(puntaje_recuperacion between 0 and 1),
 primary key(consulta_id,orden)
);
create table if not exists public.evaluaciones_normativas (
 id uuid primary key default gen_random_uuid(), ejecucion_id uuid not null references public.neurocnt_ejecuciones(id),
 modelo_id uuid not null references public.modelos_ia(id), prompt_version text not null check(length(prompt_version) between 1 and 120),
 schema_version text not null check(length(schema_version) between 1 and 120),
 estado public.estado_evaluacion_normativa not null default 'en_proceso', entrada_canonica jsonb, respuesta_canonica jsonb,
 entrada_hash text, respuesta_hash text, anonimizado_en timestamptz,
 traza_id text check(length(traza_id)<=200), tokens_entrada integer check(tokens_entrada>=0), tokens_salida integer check(tokens_salida>=0), costo_usd numeric(12,6) check(costo_usd>=0),
 creado_en timestamptz not null default now(), finalizado_en timestamptz,
 check((estado='en_proceso')=(finalizado_en is null)), check(estado='en_proceso' or respuesta_canonica is not null or anonimizado_en is not null),
 check(octet_length(entrada_canonica::text)<=1048576 and octet_length(respuesta_canonica::text)<=262144)
);
create index if not exists evaluaciones_ejecucion_idx on public.evaluaciones_normativas(ejecucion_id,creado_en);
-- Identidad logica por fase; cambiarla requiere una capacidad/paso distinto.
alter table public.extracciones_visuales add column if not exists paso_clave text not null default 'principal' check(length(paso_clave) between 1 and 100), add column if not exists intento smallint not null default 1;
alter table public.evaluaciones_normativas add column if not exists paso_clave text not null default 'principal' check(length(paso_clave) between 1 and 100), add column if not exists intento smallint not null default 1;
alter table public.consultas_normativas add column if not exists paso_clave text not null default 'principal' check(length(paso_clave) between 1 and 100), add column if not exists intento smallint not null default 1;
create unique index if not exists extracciones_paso_intento_uq on public.extracciones_visuales(ejecucion_id,paso_clave,intento);
create unique index if not exists evaluaciones_paso_intento_uq on public.evaluaciones_normativas(ejecucion_id,paso_clave,intento);
create unique index if not exists consultas_paso_intento_uq on public.consultas_normativas(ejecucion_id,fuente_id,paso_clave,intento);
create table if not exists public.evaluacion_hechos (
 evaluacion_id uuid not null references public.evaluaciones_normativas(id), hecho_id uuid not null references public.hechos_visuales(id), primary key(evaluacion_id,hecho_id)
);
-- Una consulta entregada significa TODOS sus fragmentos cerrados. No hay subset implicito.
create table if not exists public.evaluacion_consultas (
 evaluacion_id uuid not null references public.evaluaciones_normativas(id), consulta_id uuid not null references public.consultas_normativas(id), primary key(evaluacion_id,consulta_id)
);
alter table public.clasificaciones drop constraint if exists clasificaciones_neurocnt_fk;
alter table public.clasificaciones drop constraint if exists clasificaciones_neurocnt_campos;
alter table public.clasificaciones
 add column if not exists neurocnt_ejecucion_id uuid,
 add column if not exists evaluacion_normativa_id uuid references public.evaluaciones_normativas(id),
 add column if not exists metodo text check(metodo is null or metodo='llm_fundamentado'),
 add constraint clasificaciones_neurocnt_fk foreign key(neurocnt_ejecucion_id,analisis_id,reporte_id) references public.neurocnt_ejecuciones(id,analisis_id,reporte_id),
 add constraint clasificaciones_neurocnt_campos check (
 (fuente='neurocnt' and neurocnt_ejecucion_id is not null and evaluacion_normativa_id is not null and metodo='llm_fundamentado' and codigo_infraccion is not null and prompt_version is not null and esquema_valido)
 or (fuente<>'neurocnt' and neurocnt_ejecucion_id is null and evaluacion_normativa_id is null and metodo is null));
create unique index if not exists clasificaciones_neurocnt_unica on public.clasificaciones(evaluacion_normativa_id,codigo_infraccion,literal) nulls not distinct where fuente='neurocnt';
create index if not exists clasificaciones_neurocnt_ejecucion_idx on public.clasificaciones(neurocnt_ejecucion_id,creado_en);
create table if not exists public.clasificacion_hechos (
 clasificacion_id uuid not null references public.clasificaciones(id), hecho_id uuid not null references public.hechos_visuales(id), primary key(clasificacion_id,hecho_id)
);
create table if not exists public.clasificacion_soportes_normativos (
 clasificacion_id uuid not null references public.clasificaciones(id), consulta_id uuid not null, resultado_orden smallint not null,
 primary key(clasificacion_id,consulta_id,resultado_orden), foreign key(consulta_id,resultado_orden) references public.consulta_resultados(consulta_id,orden)
);

-- El lote de retencion reemplaza este predicado con una autorizacion estricta.
-- No permite al worker abrir una excepcion de mutabilidad por su cuenta.
create or replace function public.neurocnt_es_anonimizacion(p_tabla text,p_anterior jsonb,p_nuevo jsonb)
returns boolean language sql security definer set search_path='' as $$ select false $$;

-- El token lo entrega tomar_neurocnt. Cada transaccion de fase fija SET LOCAL
-- qtpillo.neurocnt_token y bloquea esta fila antes de cualquier escritura hija.
-- El bloqueo serializa cierre/recuperacion frente a workers rezagados.
create or replace function public.neurocnt_exigir_posesion(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare e public.neurocnt_ejecuciones;
begin
 select * into e from public.neurocnt_ejecuciones where id=p_id for update;
 if not found or e.estado<>'en_proceso' or e.token::text is distinct from current_setting('qtpillo.neurocnt_token',true)
    or e.latido_en<clock_timestamp()-interval '10 minutes' then
   raise exception 'neurocnt_posesion_invalida';
 end if;
end $$;

create or replace function public.registrar_neurocnt(p_analisis_id uuid,p_reporte_id uuid,p_pipeline_version text,p_idempotency_key text,p_version smallint default 1,p_max_intentos smallint default 3)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.analisis; e public.neurocnt_ejecuciones; v_pipeline text;
begin
 select * into a from public.analisis where id=p_analisis_id and reporte_id=p_reporte_id for update;
 if not found or a.perfil_ejecucion_id is null or a.estado<>'en_proceso' then raise exception 'neurocnt_analisis_invalido'; end if;
 select c.valor->>'version' into v_pipeline from antifraude.perfiles_ejecucion p join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id;
 if p_pipeline_version is distinct from v_pipeline or a.pipeline_version is distinct from p_pipeline_version then raise exception 'neurocnt_pipeline_no_fijado'; end if;
 select * into e from public.neurocnt_ejecuciones where idempotency_key=p_idempotency_key;
 if found then
   if (e.analisis_id,e.reporte_id,e.pipeline_version,e.version,e.max_intentos) is distinct from (p_analisis_id,p_reporte_id,p_pipeline_version,p_version,p_max_intentos) then raise exception 'neurocnt_idempotencia_conflicto'; end if;
   return e.id;
 end if;
 insert into public.neurocnt_ejecuciones(analisis_id,reporte_id,perfil_ejecucion_id,pipeline_version,idempotency_key,version,max_intentos)
 values(p_analisis_id,p_reporte_id,a.perfil_ejecucion_id,p_pipeline_version,p_idempotency_key,p_version,p_max_intentos) returning id into e.id;
 return e.id;
end $$;

create or replace function public.tomar_neurocnt(p_worker_id text) returns setof public.neurocnt_ejecuciones
language plpgsql security definer set search_path='' as $$
declare e public.neurocnt_ejecuciones;
begin
 if p_worker_id is null or length(p_worker_id) not between 1 and 120 then raise exception 'neurocnt_worker_invalido'; end if;
 for e in select * from public.neurocnt_ejecuciones
 where estado in ('pendiente','fallida_reintentable') or (estado='en_proceso' and latido_en<clock_timestamp()-interval '10 minutes')
 order by creado_en for update skip locked loop
   -- Cerrar llamadas incompletas del intento perdido; las fases confirmadas sobreviven.
   if e.estado='en_proceso' then
     perform set_config('qtpillo.neurocnt_token',e.token::text,true);
     update public.neurocnt_ejecuciones set latido_en=clock_timestamp() where id=e.id;
     update public.extracciones_visuales set estado='fallida' where ejecucion_id=e.id and estado='en_proceso';
     update public.consultas_normativas set estado='fallida',error_codigo='lease_expirado' where ejecucion_id=e.id and estado='en_proceso';
     update public.evaluaciones_normativas set estado='fallida',respuesta_canonica=jsonb_build_object('schema_version','neurocnt_resultado_normativo.v1','estado','fallida','candidatas','[]'::jsonb,'omisiones','[]'::jsonb) where ejecucion_id=e.id and estado='en_proceso';
   end if;
   if e.intento>=e.max_intentos then
     update public.neurocnt_ejecuciones set estado='fallida_definitiva',finalizado_en=clock_timestamp(),error_codigo='intentos_agotados',token=null where id=e.id;
     continue;
   end if;
   return query update public.neurocnt_ejecuciones set estado='en_proceso',intento=e.intento+1,worker_id=p_worker_id,token=gen_random_uuid(),latido_en=clock_timestamp(),iniciado_en=coalesce(iniciado_en,clock_timestamp()),finalizado_en=null,error_codigo=null where id=e.id returning *;
   return;
 end loop;
end $$;

create or replace function public.latido_neurocnt(p_ejecucion_id uuid,p_token uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform set_config('qtpillo.neurocnt_token',p_token::text,true);
 perform public.neurocnt_exigir_posesion(p_ejecucion_id);
 update public.neurocnt_ejecuciones set latido_en=clock_timestamp() where id=p_ejecucion_id;
end $$;
drop function if exists public.finalizar_neurocnt(uuid,uuid,public.estado_neurocnt_ejecucion,text);
create or replace function public.finalizar_neurocnt(p_ejecucion_id uuid,p_token uuid,p_estado public.estado_neurocnt_ejecucion,p_error_codigo text default null,p_omisiones jsonb default '[]')
returns void language plpgsql security definer set search_path='' as $$
begin
 perform set_config('qtpillo.neurocnt_token',p_token::text,true);
 perform public.neurocnt_exigir_posesion(p_ejecucion_id);
 if p_estado not in ('completada','completada_con_omisiones','fallida_reintentable','fallida_definitiva') then raise exception 'neurocnt_estado_final_invalido'; end if;
 if jsonb_typeof(p_omisiones) is distinct from 'array' or (p_estado='completada' and p_omisiones<>'[]'::jsonb) or (p_estado='completada_con_omisiones' and p_omisiones='[]'::jsonb) then raise exception 'neurocnt_omisiones_estado'; end if;
 if (p_estado in ('fallida_reintentable','fallida_definitiva') and (p_error_codigo is null or p_error_codigo !~ '^[a-z][a-z0-9_]{2,99}$')) or (p_estado in ('completada','completada_con_omisiones') and p_error_codigo is not null) then raise exception 'neurocnt_error_estado'; end if;
 if exists(select 1 from public.extracciones_visuales where ejecucion_id=p_ejecucion_id and estado='en_proceso') or exists(select 1 from public.consultas_normativas where ejecucion_id=p_ejecucion_id and estado='en_proceso') or exists(select 1 from public.evaluaciones_normativas where ejecucion_id=p_ejecucion_id and estado='en_proceso') then raise exception 'neurocnt_llamadas_pendientes'; end if;
 if p_estado='completada' and not exists(select 1 from public.evaluaciones_normativas where ejecucion_id=p_ejecucion_id and estado in ('con_candidatas','sin_coincidencias')) then raise exception 'neurocnt_sin_evaluacion'; end if;
 update public.neurocnt_ejecuciones e set estado=case when p_estado='fallida_reintentable' and intento>=max_intentos then 'fallida_definitiva'::public.estado_neurocnt_ejecucion else p_estado end,finalizado_en=clock_timestamp(),error_codigo=p_error_codigo,token=null,capacidades_omitidas=p_omisiones,
 resultado_canonico=case when p_estado in ('completada','completada_con_omisiones') then jsonb_build_object('schema_version','neurocnt_completado.v1','ejecucion_id',e.id,'analisis_id',e.analisis_id,'estado',p_estado,'clasificaciones_ids',(select coalesce(jsonb_agg(c.id order by c.id),'[]') from public.clasificaciones c where c.neurocnt_ejecucion_id=e.id),'capacidades_omitidas',p_omisiones) else null end where id=p_ejecucion_id;
end $$;

create or replace function public.neurocnt_ejecucion_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'neurocnt_ejecucion_inmutable'; end if;
 if tg_op='INSERT' then
  if new.estado<>'pendiente' or new.intento<>0 or new.token is not null then raise exception 'neurocnt_inicio_invalido'; end if;
  new.creado_en:=clock_timestamp();
 else
  if (to_jsonb(new)-array['estado','intento','worker_id','token','latido_en','iniciado_en','finalizado_en','error_codigo','error_detalle','capacidades_omitidas','resultado_canonico']) is distinct from (to_jsonb(old)-array['estado','intento','worker_id','token','latido_en','iniciado_en','finalizado_en','error_codigo','error_detalle','capacidades_omitidas','resultado_canonico']) or old.estado in ('completada','completada_con_omisiones','fallida_definitiva') then raise exception 'neurocnt_ejecucion_inmutable'; end if;
 end if;
 return new;
end $$;
drop trigger if exists trg_neurocnt_ejecucion_guardia on public.neurocnt_ejecuciones;
create trigger trg_neurocnt_ejecucion_guardia before insert or update or delete on public.neurocnt_ejecuciones for each row execute function public.neurocnt_ejecucion_guardia();

create or replace function public.neurocnt_llamada_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
declare e uuid; f public.fuentes_normativas; m public.modelos_ia;
begin
 if tg_op='UPDATE' and public.neurocnt_es_anonimizacion(tg_table_name,to_jsonb(old),to_jsonb(new)) then return new; end if;
 if tg_op='DELETE' then raise exception 'neurocnt_llamada_inmutable'; end if;
 perform public.neurocnt_exigir_posesion(new.ejecucion_id);
 if tg_op='UPDATE' then
   if old.estado::text<>'en_proceso' then raise exception 'neurocnt_llamada_cerrada'; end if;
   if (to_jsonb(new)-array['estado','respuesta_canonica','traza_id','tokens_entrada','tokens_salida','costo_usd','error_codigo','finalizado_en','entrada_hash','respuesta_hash']) is distinct from (to_jsonb(old)-array['estado','respuesta_canonica','traza_id','tokens_entrada','tokens_salida','costo_usd','error_codigo','finalizado_en','entrada_hash','respuesta_hash']) then raise exception 'neurocnt_entrada_inmutable'; end if;
 else
   if new.estado::text<>'en_proceso' then raise exception 'neurocnt_llamada_inicio_invalido'; end if;
  new.creado_en:=clock_timestamp();
   new.intento:=(select intento from public.neurocnt_ejecuciones where id=new.ejecucion_id);
   if tg_table_name='consultas_normativas' then
     if new.entrada_canonica->>'ejecucion_id' is distinct from new.ejecucion_id::text or new.entrada_canonica->>'fuente_id' is distinct from new.fuente_id::text then raise exception 'neurocnt_consulta_identidad'; end if;
     if exists(select 1 from jsonb_array_elements(new.entrada_canonica->'hechos') v where not exists(select 1 from public.hechos_visuales hv join public.extracciones_visuales xx on xx.id=hv.extraccion_id where hv.id=(v->>'hecho_id')::uuid and xx.ejecucion_id=new.ejecucion_id and xx.estado='valida' and v=jsonb_build_object('hecho_id',hv.id,'clave',hv.clave,'catalogo_version',hv.catalogo_version,'valor',coalesce(to_jsonb(hv.valor_texto),to_jsonb(hv.valor_numero),to_jsonb(hv.valor_booleano),'null'),'indeterminado',hv.indeterminado,'confianza',hv.confianza))) then raise exception 'neurocnt_consulta_hecho_ajeno_o_alterado'; end if;
     if exists(select 1 from public.consultas_normativas where ejecucion_id=new.ejecucion_id and fuente_id=new.fuente_id and paso_clave=new.paso_clave and estado in ('completada','sin_resultados')) then raise exception 'neurocnt_paso_ya_confirmado'; end if;
     select * into f from public.fuentes_normativas where id=new.fuente_id for share;
     if not found or not f.activa or not f.verificada or not public.neurocnt_url_permitida(new.url_solicitada,f.dominio,f.url_base) then raise exception 'neurocnt_fuente_no_permitida'; end if;
     if f.jurisdiccion is not null and new.entrada_canonica->>'jurisdiccion' is not null and f.jurisdiccion<>new.entrada_canonica->>'jurisdiccion' then raise exception 'neurocnt_jurisdiccion_incompatible'; end if;
     if new.entrada_canonica->>'fecha' is not null and ((f.vigente_desde is not null and (new.entrada_canonica->>'fecha')::date<f.vigente_desde) or (f.vigente_hasta is not null and (new.entrada_canonica->>'fecha')::date>f.vigente_hasta)) then raise exception 'neurocnt_vigencia_incompatible'; end if;
   else
     if tg_table_name='extracciones_visuales' then
       if exists(select 1 from public.extracciones_visuales where ejecucion_id=new.ejecucion_id and paso_clave=new.paso_clave and estado='valida') then raise exception 'neurocnt_paso_ya_confirmado'; end if;
     else
       if exists(select 1 from public.evaluaciones_normativas where ejecucion_id=new.ejecucion_id and paso_clave=new.paso_clave and estado in ('con_candidatas','sin_coincidencias','datos_insuficientes')) then raise exception 'neurocnt_paso_ya_confirmado'; end if;
     end if;
     select * into m from public.modelos_ia where id=new.modelo_id for share;
     if not found or not m.activo or m.tipo::text<>(case when tg_table_name='extracciones_visuales' then 'vlm' else 'llm' end) or m.prompt_version is distinct from new.prompt_version then raise exception 'neurocnt_modelo_invalido'; end if;
     if new.anonimizado_en is not null then raise exception 'neurocnt_anonimizacion_prohibida'; end if;
   end if;
 end if;
 if new.estado::text='en_proceso' then new.finalizado_en:=null; else new.finalizado_en:=clock_timestamp(); end if;
 if tg_table_name<>'consultas_normativas' then
   new.entrada_hash:=encode(extensions.digest(new.entrada_canonica::text,'sha256'),'hex');
   new.respuesta_hash:=encode(extensions.digest(new.respuesta_canonica::text,'sha256'),'hex');
 end if;
 return new;
end $$;
drop trigger if exists trg_extracciones_guardia on public.extracciones_visuales;
create trigger trg_extracciones_guardia before insert or update or delete on public.extracciones_visuales for each row execute function public.neurocnt_llamada_guardia();
drop trigger if exists trg_consultas_guardia on public.consultas_normativas;
create trigger trg_consultas_guardia before insert or update or delete on public.consultas_normativas for each row execute function public.neurocnt_llamada_guardia();
drop trigger if exists trg_evaluaciones_guardia on public.evaluaciones_normativas;
create trigger trg_evaluaciones_guardia before insert or update or delete on public.evaluaciones_normativas for each row execute function public.neurocnt_llamada_guardia();

create or replace function public.neurocnt_hijo_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_ejecucion uuid; v_padre uuid; v_estado text; v_extraccion uuid; v_eval uuid; v_otro uuid; cat public.hechos_catalogo; f public.fuentes_normativas; c public.clasificaciones;
begin
 if tg_op='UPDATE' and public.neurocnt_es_anonimizacion(tg_table_name,to_jsonb(old),to_jsonb(new)) then return new; end if;
 if tg_table_name='clasificaciones' and tg_op='UPDATE' then
  if old.fuente<>'neurocnt' then return new; end if;
 end if;
 if tg_op<>'INSERT' then raise exception 'neurocnt_resultado_inmutable'; end if;
 case tg_table_name
 when 'extraccion_evidencias','hechos_visuales' then v_extraccion:=new.extraccion_id;
 when 'hechos_evidencias' then select extraccion_id into v_extraccion from public.hechos_visuales where id=new.hecho_id;
 when 'consulta_resultados' then
   select q.ejecucion_id,q.estado::text into v_ejecucion,v_estado from public.consultas_normativas q where q.id=new.consulta_id for update;
 when 'evaluacion_hechos','evaluacion_consultas' then v_eval:=new.evaluacion_id;
 when 'clasificaciones' then
   if new.fuente<>'neurocnt' then return new; end if;
   v_eval:=new.evaluacion_normativa_id;
 when 'clasificacion_hechos','clasificacion_soportes_normativos' then
   select * into c from public.clasificaciones where id=new.clasificacion_id;
   if c.fuente is distinct from 'neurocnt'::public.fuente_clasificacion then raise exception 'neurocnt_candidata_requerida'; end if;
   v_eval:=c.evaluacion_normativa_id;
 end case;
 if v_extraccion is not null then select ejecucion_id,estado::text into v_ejecucion,v_estado from public.extracciones_visuales where id=v_extraccion for update; end if;
 if v_eval is not null then select ejecucion_id,estado::text into v_ejecucion,v_estado from public.evaluaciones_normativas where id=v_eval for update; end if;
 perform public.neurocnt_exigir_posesion(v_ejecucion);
 if v_estado is distinct from 'en_proceso' then raise exception 'neurocnt_padre_cerrado'; end if;
 case tg_table_name
 when 'extraccion_evidencias' then
   if not exists(select 1 from public.evidencias ev join public.neurocnt_ejecuciones e on e.reporte_id=ev.reporte_id where e.id=v_ejecucion and ev.id=new.evidencia_id and ev.tipo='redactada' and ev.purgado_en is null and ev.integridad_verificada_en is not null and ev.ancho_px>0 and ev.alto_px>0) then raise exception 'neurocnt_evidencia_no_procesable'; end if;
 when 'hechos_visuales' then
   select * into cat from public.hechos_catalogo where clave=new.clave and version=new.catalogo_version for share;
   if not found or not cat.activo then raise exception 'neurocnt_hecho_no_habilitado'; end if;
   if not new.indeterminado and ((cat.tipo_valor='texto' and new.valor_texto is null) or (cat.tipo_valor='numero' and new.valor_numero is null) or (cat.tipo_valor='booleano' and new.valor_booleano is null)) then raise exception 'neurocnt_tipo_hecho_invalido'; end if;
   if not new.indeterminado and cat.valores_permitidos is not null and not cat.valores_permitidos @> jsonb_build_array(coalesce(to_jsonb(new.valor_texto),to_jsonb(new.valor_numero),to_jsonb(new.valor_booleano))) then raise exception 'neurocnt_valor_hecho_invalido'; end if;
   if cat.cardinalidad='unico' and exists(select 1 from public.hechos_visuales where extraccion_id=new.extraccion_id and clave=new.clave) then raise exception 'neurocnt_hecho_duplicado'; end if;
   new.creado_en:=clock_timestamp();
 when 'hechos_evidencias' then
   if not exists(select 1 from public.extraccion_evidencias where extraccion_id=v_extraccion and evidencia_id=new.evidencia_id) then raise exception 'neurocnt_soporte_no_entregado'; end if;
 when 'consulta_resultados' then
   select s.* into f from public.fuentes_normativas s join public.consultas_normativas q on q.fuente_id=s.id where q.id=new.consulta_id;
   if not public.neurocnt_url_permitida(new.url_final,f.dominio,f.url_base) then raise exception 'neurocnt_url_final_no_permitida'; end if;
   if new.recuperado_en>clock_timestamp() or new.recuperado_en<(select creado_en from public.consultas_normativas where id=new.consulta_id)-interval '1 second' then raise exception 'neurocnt_fecha_recuperacion_invalida'; end if;
 when 'evaluacion_hechos' then
   if not exists(select 1 from public.hechos_visuales h join public.extracciones_visuales x on x.id=h.extraccion_id where h.id=new.hecho_id and x.ejecucion_id=v_ejecucion and x.estado='valida') then raise exception 'neurocnt_hecho_ajeno_o_invalido'; end if;
 when 'evaluacion_consultas' then
   if not exists(select 1 from public.consultas_normativas where id=new.consulta_id and ejecucion_id=v_ejecucion and estado in ('completada','sin_resultados')) then raise exception 'neurocnt_consulta_ajena_o_abierta'; end if;
 when 'clasificaciones' then
   if new.neurocnt_ejecucion_id is distinct from v_ejecucion or not exists(select 1 from public.evaluaciones_normativas where id=v_eval and modelo_id=new.modelo_id and prompt_version=new.prompt_version) then raise exception 'neurocnt_candidata_origen_invalido'; end if;
   if not exists(select 1 from public.infracciones where codigo=new.codigo_infraccion and vigente and verificado) or (new.literal is not null and not exists(select 1 from public.infraccion_literales where codigo_infraccion=new.codigo_infraccion and literal=new.literal and verificado)) then raise exception 'neurocnt_codigo_no_habilitado'; end if;
 when 'clasificacion_hechos' then
   if not exists(select 1 from public.evaluacion_hechos where evaluacion_id=v_eval and hecho_id=new.hecho_id) then raise exception 'neurocnt_hecho_no_entregado'; end if;
 when 'clasificacion_soportes_normativos' then
   if not exists(select 1 from public.evaluacion_consultas where evaluacion_id=v_eval and consulta_id=new.consulta_id) then raise exception 'neurocnt_fragmento_no_entregado'; end if;
 end case;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['extraccion_evidencias','hechos_visuales','hechos_evidencias','consulta_resultados','evaluacion_hechos','evaluacion_consultas','clasificacion_hechos','clasificacion_soportes_normativos'] loop
  execute format('drop trigger if exists trg_neurocnt_hijo_guardia on public.%I',t);
  execute format('create trigger trg_neurocnt_hijo_guardia before insert or update or delete on public.%I for each row execute function public.neurocnt_hijo_guardia()',t);
 end loop;
end $$;
drop trigger if exists trg_neurocnt_candidata_guardia on public.clasificaciones;
create trigger trg_neurocnt_candidata_guardia before insert or update on public.clasificaciones for each row execute function public.neurocnt_hijo_guardia();

create or replace function public.neurocnt_catalogo_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'neurocnt_catalogo_inmutable'; end if;
 if tg_table_name='hechos_catalogo' then
   if to_jsonb(new)-'activo' is distinct from to_jsonb(old)-'activo' and (exists(select 1 from public.hechos_visuales where clave=old.clave and catalogo_version=old.version) or exists(select 1 from public.extracciones_visuales x where x.entrada_canonica->'catalogo' @> jsonb_build_array(jsonb_build_object('clave',old.clave,'version',old.version)))) then raise exception 'neurocnt_catalogo_version_usada'; end if;
 else
   if to_jsonb(new)-array['activa','actualizado_en'] is distinct from to_jsonb(old)-array['activa','actualizado_en'] and exists(select 1 from public.consultas_normativas where fuente_id=old.id) then raise exception 'neurocnt_fuente_usada'; end if;
   new.actualizado_en:=clock_timestamp();
 end if;
 return new;
end $$;
drop trigger if exists trg_hechos_catalogo_guardia on public.hechos_catalogo;
create trigger trg_hechos_catalogo_guardia before update or delete on public.hechos_catalogo for each row execute function public.neurocnt_catalogo_guardia();
drop trigger if exists trg_fuentes_guardia on public.fuentes_normativas;
create trigger trg_fuentes_guardia before update or delete on public.fuentes_normativas for each row execute function public.neurocnt_catalogo_guardia();

-- Validacion diferida: filas hijas primero, cierre despues, todo en la misma TX.
create or replace function public.neurocnt_validar_cierre() returns trigger
language plpgsql security definer set search_path='' as $$
declare x public.extracciones_visuales; q public.consultas_normativas; ev public.evaluaciones_normativas; c public.clasificaciones; h public.hechos_visuales; j jsonb; k jsonb; n integer;
begin
 -- Validar solo el agregado afectado para no bloquear expedientes independientes.
 if tg_table_name='extracciones_visuales' then
  select * into x from public.extracciones_visuales where id=new.id;
  if x.anonimizado_en is not null then return null; end if;
  if x.estado='en_proceso' then return null; end if;
  if x.entrada_canonica->>'extraccion_id' is distinct from x.id::text or x.entrada_canonica->>'modelo_id' is distinct from x.modelo_id::text or x.entrada_canonica->>'prompt_version' is distinct from x.prompt_version or x.entrada_canonica->>'schema_salida' is distinct from x.schema_version then raise exception 'neurocnt_snapshot_visual_identidad'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('evidencia_id',evidencia_id,'orden',orden) order by orden),'[]') into j from public.extraccion_evidencias where extraccion_id=x.id;
  select coalesce(jsonb_agg(jsonb_build_object('evidencia_id',v->'evidencia_id','orden',v->'orden') order by (v->>'orden')::integer),'[]') into k from jsonb_array_elements(x.entrada_canonica->'evidencias') v;
  if j is distinct from k or j='[]'::jsonb then raise exception 'neurocnt_snapshot_evidencias'; end if;
  -- Metadatos de la imagen exacta, no solo su UUID.
  if exists(select 1 from jsonb_array_elements(x.entrada_canonica->'evidencias') v join public.evidencias e on e.id=(v->>'evidencia_id')::uuid where (v->>'mime_type',(v->>'bytes')::integer,(v->>'longitud_px')::integer,(v->>'altura_px')::integer) is distinct from (e.mime,e.tamano_bytes,e.ancho_px,e.alto_px)) then raise exception 'neurocnt_snapshot_evidencia_metadatos'; end if;
  if not exists(select 1 from jsonb_array_elements(x.entrada_canonica->'catalogo')) or exists(select 1 from jsonb_array_elements(x.entrada_canonica->'catalogo') v where not exists(select 1 from public.hechos_catalogo hc where hc.clave=v->>'clave' and hc.version=(v->>'version')::integer and to_jsonb(hc)-'activo'=v)) then raise exception 'neurocnt_snapshot_catalogo'; end if;
  if x.estado<>'valida' and exists(select 1 from public.hechos_visuales where extraccion_id=x.id) then raise exception 'neurocnt_hechos_salida_invalida'; end if;
  if x.estado='valida' then
   if x.respuesta_canonica->>'schema_version' is distinct from x.schema_version then raise exception 'neurocnt_snapshot_schema_visual'; end if;
   select count(*) into n from public.hechos_visuales where extraccion_id=x.id;
   if n<>jsonb_array_length(x.respuesta_canonica->'hechos') then raise exception 'neurocnt_snapshot_hechos'; end if;
   for h in select * from public.hechos_visuales where extraccion_id=x.id loop
    if not exists(select 1 from jsonb_array_elements(x.entrada_canonica->'catalogo') v where v->>'clave'=h.clave and (v->>'version')::integer=h.catalogo_version) then raise exception 'neurocnt_hecho_catalogo_no_entregado'; end if;
    j:=x.respuesta_canonica->'hechos'->(h.orden-1);
    if j is null or (j->>'clave',j->>'catalogo_version',j->>'indeterminado',(j->>'confianza')::numeric) is distinct from (h.clave,h.catalogo_version::text,h.indeterminado::text,h.confianza) or j->'valor' is distinct from coalesce(to_jsonb(h.valor_texto),to_jsonb(h.valor_numero),to_jsonb(h.valor_booleano),'null') then raise exception 'neurocnt_snapshot_hecho'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('evidencia_id',evidencia_id,'bbox',jsonb_build_array(bbox_x,bbox_y,bbox_ancho,bbox_alto),'descripcion',descripcion) order by evidencia_id),'[]') into k from public.hechos_evidencias where hecho_id=h.id;
    if k is distinct from (select coalesce(jsonb_agg(v order by v->>'evidencia_id'),'[]') from jsonb_array_elements(j->'soportes') v) then raise exception 'neurocnt_snapshot_soportes'; end if;
    if k='[]'::jsonb and not h.indeterminado and (select requiere_soporte_visual from public.hechos_catalogo where clave=h.clave and version=h.catalogo_version) then raise exception 'neurocnt_hecho_sin_soporte'; end if;
   end loop;
  end if;
 elsif tg_table_name='consultas_normativas' then
  select * into q from public.consultas_normativas where id=new.id;
  if to_jsonb(q)->>'anonimizado_en' is not null then return null; end if;
  if q.estado='en_proceso' then return null; end if;
  select count(*) into n from public.consulta_resultados where consulta_id=q.id;
  if (q.estado='completada')<>(n>0) then raise exception 'neurocnt_consulta_resultados_estado'; end if;
 elsif tg_table_name='evaluaciones_normativas' then
  select * into ev from public.evaluaciones_normativas where id=new.id;
  if ev.anonimizado_en is not null then return null; end if;
  if ev.estado='en_proceso' then return null; end if;
  if ev.entrada_canonica->>'evaluacion_id' is distinct from ev.id::text or ev.entrada_canonica->>'modelo_id' is distinct from ev.modelo_id::text or ev.entrada_canonica->>'prompt_version' is distinct from ev.prompt_version or ev.entrada_canonica->>'schema_salida' is distinct from ev.schema_version or ev.entrada_canonica#>>'{caso,ejecucion_id}' is distinct from ev.ejecucion_id::text then raise exception 'neurocnt_snapshot_evaluacion_identidad'; end if;
  select coalesce(jsonb_agg(hecho_id order by hecho_id),'[]') into j from public.evaluacion_hechos where evaluacion_id=ev.id;
  select coalesce(jsonb_agg(v->'hecho_id' order by v->>'hecho_id'),'[]') into k from jsonb_array_elements(ev.entrada_canonica#>'{caso,hechos}') v;
  if j is distinct from k then raise exception 'neurocnt_snapshot_hechos_entrada'; end if;
  if exists(select 1 from jsonb_array_elements(ev.entrada_canonica#>'{caso,hechos}') v join public.hechos_visuales hv on hv.id=(v->>'hecho_id')::uuid where v is distinct from jsonb_build_object('hecho_id',hv.id,'clave',hv.clave,'catalogo_version',hv.catalogo_version,'valor',coalesce(to_jsonb(hv.valor_texto),to_jsonb(hv.valor_numero),to_jsonb(hv.valor_booleano),'null'),'indeterminado',hv.indeterminado,'confianza',hv.confianza)) then raise exception 'neurocnt_snapshot_hecho_valor'; end if;
  select coalesce(jsonb_agg(consulta_id order by consulta_id),'[]') into j from public.evaluacion_consultas where evaluacion_id=ev.id;
  select coalesce(jsonb_agg(v->'consulta_id' order by v->>'consulta_id'),'[]') into k from jsonb_array_elements(ev.entrada_canonica->'consultas') v;
  if j is distinct from k then raise exception 'neurocnt_snapshot_consultas_entrada'; end if;
  for q in select z.* from public.consultas_normativas z join public.evaluacion_consultas v on v.consulta_id=z.id where v.evaluacion_id=ev.id loop
   select v into j from jsonb_array_elements(ev.entrada_canonica->'consultas') v where v->>'consulta_id'=q.id::text;
   if j->>'fuente_id' is distinct from q.fuente_id::text or j->>'estado' is distinct from q.estado::text then raise exception 'neurocnt_snapshot_consulta'; end if;
   select coalesce(jsonb_agg(to_jsonb(r)-'consulta_id' order by r.orden),'[]') into k from public.consulta_resultados r where consulta_id=q.id;
   -- JSON timestamps are normalized to timestamptz before equality.
   if jsonb_array_length(j->'resultados')<>jsonb_array_length(k) or exists(select 1 from jsonb_array_elements(k) r where not exists(select 1 from jsonb_array_elements(j->'resultados') s where r-'recuperado_en'=s-'recuperado_en' and (r->>'recuperado_en')::timestamptz=(s->>'recuperado_en')::timestamptz)) then raise exception 'neurocnt_snapshot_fragmentos'; end if;
  end loop;
  if ev.respuesta_canonica->>'estado' is distinct from ev.estado::text or ev.respuesta_canonica->>'schema_version' is distinct from ev.schema_version then raise exception 'neurocnt_snapshot_estado'; end if;
  select count(*) into n from public.clasificaciones where evaluacion_normativa_id=ev.id;
  if (ev.estado='con_candidatas')<>(n>0) or n<>jsonb_array_length(ev.respuesta_canonica->'candidatas') then raise exception 'neurocnt_candidatas_estado'; end if;
  for c in select * from public.clasificaciones where evaluacion_normativa_id=ev.id loop
   if not exists(select 1 from public.clasificacion_hechos where clasificacion_id=c.id) or not exists(select 1 from public.clasificacion_soportes_normativos where clasificacion_id=c.id) then raise exception 'neurocnt_candidata_sin_soporte'; end if;
   if not exists(select 1 from public.clasificacion_hechos ch join public.hechos_visuales hv on hv.id=ch.hecho_id where ch.clasificacion_id=c.id and not hv.indeterminado) then raise exception 'neurocnt_candidata_solo_indeterminados'; end if;
   select v into j from jsonb_array_elements(ev.respuesta_canonica->'candidatas') v where v->>'codigo'=c.codigo_infraccion and v->>'literal' is not distinct from c.literal;
   if j is null or j->>'explicacion' is distinct from c.razonamiento or (j->>'confianza')::numeric is distinct from c.confianza then raise exception 'neurocnt_snapshot_candidata'; end if;
   select coalesce(jsonb_agg(hecho_id order by hecho_id),'[]') into k from public.clasificacion_hechos where clasificacion_id=c.id;
   if k is distinct from (select coalesce(jsonb_agg(v order by v),'[]') from jsonb_array_elements(j->'hechos_ids') v) then raise exception 'neurocnt_snapshot_citas_hechos'; end if;
   select coalesce(jsonb_agg(jsonb_build_object('consulta_id',consulta_id,'resultado_orden',resultado_orden) order by consulta_id,resultado_orden),'[]') into k from public.clasificacion_soportes_normativos where clasificacion_id=c.id;
   if k is distinct from (select coalesce(jsonb_agg(v order by v->>'consulta_id',(v->>'resultado_orden')::integer),'[]') from jsonb_array_elements(j->'soportes_normativos') v) then raise exception 'neurocnt_snapshot_citas_fragmentos'; end if;
   if not exists(select 1 from jsonb_array_elements(ev.entrada_canonica->'catalogo_habilitado') v where v->>'codigo'=c.codigo_infraccion and v->>'literal' is not distinct from c.literal) then raise exception 'neurocnt_codigo_no_entregado'; end if;
  end loop;
 end if;
 return null;
end $$;
drop trigger if exists trg_extracciones_cierre on public.extracciones_visuales;
create constraint trigger trg_extracciones_cierre after insert or update on public.extracciones_visuales deferrable initially deferred for each row execute function public.neurocnt_validar_cierre();
drop trigger if exists trg_consultas_cierre on public.consultas_normativas;
create constraint trigger trg_consultas_cierre after insert or update on public.consultas_normativas deferrable initially deferred for each row execute function public.neurocnt_validar_cierre();
drop trigger if exists trg_evaluaciones_cierre on public.evaluaciones_normativas;
create constraint trigger trg_evaluaciones_cierre after insert or update on public.evaluaciones_normativas deferrable initially deferred for each row execute function public.neurocnt_validar_cierre();

create or replace function public.neurocnt_salida_exige_cierre() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_estado text;
begin
 case tg_table_name
 when 'hechos_visuales' then select estado::text into v_estado from public.extracciones_visuales where id=new.extraccion_id;
 when 'hechos_evidencias' then select x.estado::text into v_estado from public.extracciones_visuales x join public.hechos_visuales h on h.extraccion_id=x.id where h.id=new.hecho_id;
 when 'consulta_resultados' then select estado::text into v_estado from public.consultas_normativas where id=new.consulta_id;
 when 'clasificaciones' then
   if new.fuente<>'neurocnt' then return null; end if;
   select estado::text into v_estado from public.evaluaciones_normativas where id=new.evaluacion_normativa_id;
 when 'clasificacion_hechos','clasificacion_soportes_normativos' then
   select e.estado::text into v_estado from public.evaluaciones_normativas e join public.clasificaciones c on c.evaluacion_normativa_id=e.id where c.id=new.clasificacion_id;
 end case;
 if v_estado is null or v_estado not in ('valida','completada','con_candidatas') then raise exception 'neurocnt_salida_sin_cierre_valido'; end if;
 return null;
end $$;
do $$ declare t text; begin
 foreach t in array array['hechos_visuales','hechos_evidencias','consulta_resultados','clasificaciones','clasificacion_hechos','clasificacion_soportes_normativos'] loop
  execute format('drop trigger if exists trg_neurocnt_salida_cerrada on public.%I',t);
  execute format('create constraint trigger trg_neurocnt_salida_cerrada after insert on public.%I deferrable initially deferred for each row execute function public.neurocnt_salida_exige_cierre()',t);
 end loop;
end $$;

create or replace function public.modelo_publicado_inmutable()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if to_jsonb(new)-'activo' is distinct from to_jsonb(old)-'activo' and (
 exists(select 1 from antifraude.perfil_modelos pm join antifraude.perfiles_ejecucion p on p.id=pm.perfil_id where pm.modelo_id=old.id and p.estado in ('vigente','retirado'))
 or exists(select 1 from public.extracciones_visuales where modelo_id=old.id)
 or exists(select 1 from public.evaluaciones_normativas where modelo_id=old.id)) then raise exception 'modelo_publicado_inmutable: crear una nueva version del modelo'; end if;
 return new;
end $$;
create or replace function public.neurocnt_analisis_pendiente_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.estado='completado' and exists(select 1 from public.neurocnt_ejecuciones where analisis_id=new.id and estado not in ('completada','completada_con_omisiones')) then raise exception 'neurocnt_analisis_subtrabajo_pendiente'; end if;
 if exists(select 1 from public.neurocnt_ejecuciones where analisis_id=new.id) and (new.perfil_ejecucion_id,new.pipeline_version) is distinct from (old.perfil_ejecucion_id,old.pipeline_version) then raise exception 'neurocnt_analisis_configuracion_fijada'; end if;
 return new;
end $$;
drop trigger if exists trg_neurocnt_analisis_guardia on public.analisis;
create trigger trg_neurocnt_analisis_guardia before update on public.analisis for each row execute function public.neurocnt_analisis_pendiente_guardia();

create or replace function public.neurocnt_emitir_custodia() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' or new.estado is distinct from old.estado then
  perform public.emitir_custodia(new.reporte_id,'neurocnt_estado','sistema',null,'neurocnt',new.id,jsonb_build_object('ejecucion_id',new.id::text,'estado',new.estado::text,'intento',new.intento));
 end if;
 return null;
end $$;
drop trigger if exists trg_neurocnt_custodia on public.neurocnt_ejecuciones;
create trigger trg_neurocnt_custodia after insert or update on public.neurocnt_ejecuciones for each row execute function public.neurocnt_emitir_custodia();

alter table public.extracciones_visuales drop constraint if exists extracciones_entrada_presente;
alter table public.extracciones_visuales add constraint extracciones_entrada_presente check(entrada_canonica is not null or anonimizado_en is not null);
alter table public.evaluaciones_normativas drop constraint if exists evaluaciones_entrada_presente;
alter table public.evaluaciones_normativas add constraint evaluaciones_entrada_presente check(entrada_canonica is not null or anonimizado_en is not null);
alter table public.clasificaciones drop constraint if exists neurocnt_sin_payload_legacy;
alter table public.clasificaciones add constraint neurocnt_sin_payload_legacy check(fuente<>'neurocnt' or (evidencia_visual='[]'::jsonb and respuesta_cruda is null and detalle='{}'::jsonb));
alter table public.neurocnt_ejecuciones drop constraint if exists neurocnt_error_solo_codigo;
alter table public.neurocnt_ejecuciones add constraint neurocnt_error_solo_codigo check(error_detalle is null);
alter table public.custodia_eventos drop constraint if exists custodia_objeto_tipo;
alter table public.custodia_eventos drop constraint if exists custodia_objeto_tipo;
alter table public.custodia_eventos add constraint custodia_objeto_tipo check(objeto_tipo is null or objeto_tipo in ('reporte','evidencia','analisis','score','clasificacion','decision','sello','politica_retencion','neurocnt'));

-- Catálogo inicial de percepción, no catálogo jurídico. Fuentes web: vacío hasta
-- revisión institucional por administrador; nunca habilitar URLs ficticias.
insert into public.hechos_catalogo(clave,version,tipo_valor,valores_permitidos) values
 ('conductor.casco',1,'texto','["presente","ausente"]'),
 ('vehiculo.tipo',1,'texto','["motocicleta","automovil","camion","bus","bicicleta","otro"]'),
 ('vehiculo.posicion',1,'texto','["calzada","anden","cicloruta","zona_prohibida","otro"]'),
 ('calzada.bloqueada',1,'booleano','[true,false]'),
 ('personas.cantidad',1,'numero',null) on conflict(clave,version) do nothing;

do $$ declare t text; begin
 foreach t in array array['neurocnt_ejecuciones','extracciones_visuales','extraccion_evidencias','hechos_catalogo','hechos_visuales','hechos_evidencias','fuentes_normativas','consultas_normativas','consulta_resultados','evaluaciones_normativas','evaluacion_hechos','evaluacion_consultas','clasificacion_hechos','clasificacion_soportes_normativos'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,qtpillo_worker,qtpillo_api',t);
  execute format('grant select on public.%I to authenticated,qtpillo_worker,qtpillo_api',t);
  execute format('drop policy if exists neurocnt_lectura on public.%I',t);
  execute format('create policy neurocnt_lectura on public.%I for select to authenticated using ((select public.app_es_validador()) and not (select public.app_es_anonimo()))',t);
  execute format('drop policy if exists neurocnt_servicios_lectura on public.%I',t);
  execute format('create policy neurocnt_servicios_lectura on public.%I for select to qtpillo_worker,qtpillo_api using (true)',t);
  if t in ('hechos_catalogo','fuentes_normativas') then
   execute format('grant insert,update on public.%I to authenticated',t);
   execute format('drop policy if exists neurocnt_admin_insert on public.%I',t);
  execute format('create policy neurocnt_admin_insert on public.%I for insert to authenticated with check ((select public.app_rol())=''administrador'' and not (select public.app_es_anonimo()))',t);
   execute format('drop policy if exists neurocnt_admin_update on public.%I',t);
  execute format('create policy neurocnt_admin_update on public.%I for update to authenticated using ((select public.app_rol())=''administrador'' and not (select public.app_es_anonimo())) with check ((select public.app_rol())=''administrador'' and not (select public.app_es_anonimo()))',t);
  elsif t<>'neurocnt_ejecuciones' then
   execute format('grant insert on public.%I to qtpillo_worker',t);
   execute format('drop policy if exists neurocnt_worker_insert on public.%I',t);
  execute format('create policy neurocnt_worker_insert on public.%I for insert to qtpillo_worker with check (true)',t);
   if t in ('extracciones_visuales','consultas_normativas','evaluaciones_normativas') then
    execute format('grant update on public.%I to qtpillo_worker',t);
    execute format('drop policy if exists neurocnt_worker_update on public.%I',t);
  execute format('create policy neurocnt_worker_update on public.%I for update to qtpillo_worker using (true) with check (true)',t);
   end if;
  end if;
 end loop;
end $$;
-- La funcion CHECK URL requiere EXECUTE en los roles que escriben fuentes.
revoke all on function public.neurocnt_url_permitida(text,text,text) from public,anon;
grant execute on function public.neurocnt_url_permitida(text,text,text) to authenticated,qtpillo_worker,qtpillo_api;
revoke all on function public.neurocnt_exigir_posesion(uuid),public.registrar_neurocnt(uuid,uuid,text,text,smallint,smallint),public.tomar_neurocnt(text),public.latido_neurocnt(uuid,uuid),public.finalizar_neurocnt(uuid,uuid,public.estado_neurocnt_ejecucion,text,jsonb),public.neurocnt_ejecucion_guardia(),public.neurocnt_llamada_guardia(),public.neurocnt_hijo_guardia(),public.neurocnt_catalogo_guardia(),public.neurocnt_validar_cierre(),public.neurocnt_salida_exige_cierre(),public.neurocnt_analisis_pendiente_guardia(),public.neurocnt_emitir_custodia() from public,anon,authenticated,qtpillo_api;
grant execute on function public.registrar_neurocnt(uuid,uuid,text,text,smallint,smallint),public.tomar_neurocnt(text),public.latido_neurocnt(uuid,uuid),public.finalizar_neurocnt(uuid,uuid,public.estado_neurocnt_ejecucion,text,jsonb) to qtpillo_worker;

comment on table public.neurocnt_ejecuciones is 'Subtrabajo durable NeuroCNT. Registrar antes de completar analisis. Tomar devuelve token; cada transaccion de fase fija SET LOCAL qtpillo.neurocnt_token; lease 10 minutos renovable. Un worker vencido no puede escribir. No broker externo.';
comment on table public.evaluacion_consultas is 'Entrada del LLM: TODOS los resultados de cada consulta cerrada; el cierre comprueba igualdad con entrada_canonica. No subconjuntos implicitos.';
comment on table public.consulta_resultados is 'Snapshot publico normativo inmutable y hash SHA256 calculado por PostgreSQL. La aplicacion verifica DNS/IP/redirects, MIME, limites y saneamiento; el CHECK URL no reemplaza proteccion SSRF.';
comment on column public.extracciones_visuales.entrada_hash is 'SHA256 del JSONB textual canonico PostgreSQL; no del request HTTP ni del JSON original.';
comment on column public.evaluaciones_normativas.entrada_hash is 'SHA256 del JSONB textual canonico PostgreSQL; conservar tras anonimizacion autorizada.';
