# Clientes de servicios (`compartido/clientes`)

Solo configuración pública y sesión del usuario: clave anon/publishable, ninguna clave de servicio, sin
claves de modelos ni conexiones PostgreSQL. Los tipos vienen de
`packages/contracts/generated/database.types.ts` (alias `@contratos/generated/database.types`).

| servicio | expone | notas |
|---|---|---|
| `SupabaseService` | `cliente: SupabaseClient<Database>`, `configurado` | Singleton `createClient<Database>(environment.supabaseUrl, environment.supabaseAnonKey, { auth: { persistSession, autoRefreshToken } })`. `public` por defecto; `cliente.schema('antifraude')` para el backoffice. Sin URL configurada la app arranca en modo «sin datos». |
| `SesionService` | signals `usuario`, `rol`, `cargando`, `uid`, `esAnonimo`, `tieneSesion`, `esBackoffice`; `listo()`, `asegurarSesion()`, `vincularCorreo(email)`, `entrarConContrasena(email, password)`, `entrarConEnlace(email, redirigirA)`, `cerrarSesion()`, `refrescarRol()` | Anónima solo cuando una pantalla la pide. El rol se lee de `perfiles.rol` (nunca de los claims). `vincularCorreo` usa `auth.updateUser({ email })` y conserva el `uid`. |
| `RealtimeService` | `observarMisReportes(uid, recargar)` → `{ modo, detener }` | `postgres_changes` sobre `public.reportes` con `autor_id=eq.<uid>`; si no llega a `SUBSCRIBED` en 8 s o el canal cae, polling cada `environment.pollingMs`. Llamar `detener()` en `DestroyRef.onDestroy`. |
| `acceso-evidencia.ts` | `descargarDerivadaRegistrada(cliente, evidenciaId)`, `AccesoNoRegistrado`, `DescargaFallida`, `MOTIVO_CONSULTA`, `BUCKET_DERIVADAS` | Custodia (L09): llama a `registrar_acceso_evidencia()` y solo si responde con la fila del bucket de derivadas descarga la ruta que devuelve la base. Nunca toca `evidencias-originales`. |

Guard asociado: `compartido/guards/rol.guard.ts` — `rolGuard(['validador', 'administrador'])` como
`canMatch`; espera a `listo()`. Sin sesión o con sesión anónima redirige a `/entrar?volver=<url intentada>`;
con cuenta y rol no permitido devuelve `false` y el router pasa a la ruta hermana «sin acceso» sin cambiar
la URL; con una cuenta real y rol todavía nulo relee `perfiles.rol` antes de negar. El front solo oculta;
la RLS es la barrera real.

Variables: `src/environments/environment.ts` (generado por `scripts/generar-environment.mjs`, no
versionado) con la forma de `environment.tipo.ts`.
