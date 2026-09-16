# Clientes de servicios (`compartido/clientes`)

Solo configuración pública y sesión del usuario: clave anon/publishable, ninguna clave de servicio, sin
claves de modelos ni conexiones PostgreSQL. Los tipos vienen de
`packages/contracts/generated/database.types.ts` (alias `@contratos/generated/database.types`) y de
`packages/contracts/generated/ts/*` para los payloads de la API.

| servicio | expone | notas |
|---|---|---|
| `SupabaseService` | `cliente: SupabaseClient<Database>`, `configurado` | Singleton `createClient<Database>(environment.supabaseUrl, environment.supabaseAnonKey, { auth: { flowType: 'implicit', detectSessionInUrl: true, persistSession, autoRefreshToken } })`. Flujo implícito (DA-18): el enlace mágico crea la sesión en cualquier navegador que lo abra (la PWA instalada abre los enlaces fuera de su almacenamiento). `public` por defecto; `cliente.schema('antifraude')` para el backoffice. Sin URL configurada la app arranca en modo «sin datos». |
| `SesionService` | signals `usuario`, `rol`, `cargando`, `uid`, `esAnonimo`, `tieneSesion`, `esBackoffice`, `correoConfirmado`; `listo()`, `asegurarSesion(captchaToken?)`, `vincularCorreo(email, redirigirA?)`, `entrarConContrasena(email, password, captchaToken?)`, `entrarConEnlace(email, redirigirA, captchaToken?)`, `verificarCodigo(email, codigo, tipo: 'email' \| 'email_change', captchaToken?)`, `cerrarSesion()`, `refrescarRol()` | Anónima solo cuando una pantalla la pide. El rol se lee de `perfiles.rol` (nunca de los claims). `vincularCorreo` usa `auth.updateUser({ email }, { emailRedirectTo })` y conserva el `uid`; `entrarConEnlace` usa `signInWithOtp` con `shouldCreateUser: false`; `verificarCodigo` usa `auth.verifyOtp` con el código de 6 dígitos. `options.captchaToken` se añade solo cuando llega un token (DA-19). |
| `RealtimeService` | `observarMisReportes(uid, recargar)` → `{ modo, detener }` | `postgres_changes` sobre `public.reportes` con `autor_id=eq.<uid>`; si no llega a `SUBSCRIBED` en 8 s o el canal cae, polling cada `environment.pollingMs`. Llamar `detener()` en `DestroyRef.onDestroy`. |
| `acceso-evidencia.ts` | `descargarDerivadaRegistrada(cliente, evidenciaId)`, `AccesoNoRegistrado`, `DescargaFallida`, `MOTIVO_CONSULTA`, `BUCKET_DERIVADAS` | Custodia (L09): llama a `registrar_acceso_evidencia()` y solo si responde con la fila del bucket de derivadas descarga la ruta que devuelve la base. Nunca toca `evidencias-originales`. |
| `ApiCustodiaCliente` (`api-custodia.cliente.ts`) | `configurado`, `baseUrl`, `get(ruta, esForma)`, `post(ruta, cuerpo, esForma, cabeceras?)`, `postFormulario(ruta, formData, esForma)`, `url(ruta)`; token `API_CUSTODIA_URL` | Cliente de `services/api` (`PUBLIC_API_URL`). `Authorization: Bearer <access_token>` de la sesión Supabase (nunca la clave anon), `Accept` con `problem+json`, sin credenciales ni cookies. `post` admite cabeceras propias (`Qtpillo-Recibos` de la ingesta) y `postFormulario` envía `multipart/form-data` (originales con `archivo` y `nombre`). Error → `ErrorApi {code, status, retryAfter?}`; un 2xx que no cumple la guarda de forma del tipo generado es fallo cerrado (`respuesta_invalida`). Sin URL, `configurado = false` y toda llamada falla con `api_no_configurada`. |
| `api-custodia.logica.ts` (pura) | `MOTIVOS_ORIGINAL`, `ETIQUETA_MOTIVO_ORIGINAL`, `rutaUrlEvidencia(id, motivo)`, `rutaDecisiones(id)`, `construirUrl`, `leerRetryAfter`, `leerProblema`, `esProblemaV1`, `esUrlEvidenciaV1`, `validarUrlOriginal`, `calcularRevocacionMs`, `esDecisionRegistradaV1`, `traducirErrorApi` (`API-*`), `traducirErrorDecisionApi` (`DEC-*`), `ErrorApi` | Contratos de la API con los tipos de `@contratos/generated/ts/*` (DA-26, sin interfaces propias). `validarUrlOriginal` exige `original === true` y la misma `evidencia_id`; `calcularRevocacionMs = min(ttl_segundos, expira_en − ahora)`. Códigos: `API-ACCESO` (403), `API-SIN-EVIDENCIA` (404), `API-MOTIVO` (422), `API-SESION` (401), `API-FORMA`, `API-RED`, `API-SERVIDOR`; `DEC-ROL`, `DEC-AUTOR`, `DEC-SIN-REPORTE`, `DEC-ESTADO`, `DEC-SCORE`, `DEC-CONTRATO`, `DEC-SESION`, `DEC-SERVIDOR`, `DEC-FORMA`, `DEC-RED` (`MENSAJE_RED_DECISION_API`: no afirma que la decisión no se registró y pide recargar el expediente antes de repetirla). Cobertura ≥ 95 % (`logica_pura_nueva`). Las guardas de forma son síncronas; los mismos contratos (`url_evidencia.v1`, `decision_registrada.v1`) están también en `compartido/contratos/validador-esquema.ts` para validarlos contra el JSON Schema completo, y `compartido/contratos/guardas-contrato.spec.ts` ata las guardas a esos esquemas y ejemplos. |

Guard asociado: `compartido/guards/rol.guard.ts` — `rolGuard(['validador', 'administrador'])` como
`canMatch`; espera a `listo()`. Sin sesión o con sesión anónima redirige a `/entrar?volver=<url intentada>`;
con cuenta y rol no permitido devuelve `false` y el router pasa a la ruta hermana «sin acceso» sin cambiar
la URL; con una cuenta real y rol todavía nulo relee `perfiles.rol` antes de negar. El front solo oculta;
la RLS es la barrera real.

Variables: `src/environments/environment.ts` (generado por `scripts/generar-environment.mjs`, no
versionado) con la forma de `environment.tipo.ts` (`supabaseUrl`, `supabaseAnonKey`, `ingestaAdaptador`,
`apiUrl`, `pollingMs`, `captchaProveedor`, `captchaSiteKey`, `decisionAdaptador`).

Pruebas: `sesion.service.spec.ts`, `realtime.service.spec.ts`, `acceso-evidencia.spec.ts`,
`api-custodia.cliente.spec.ts`, `api-custodia.logica.spec.ts` y `../guards/rol.guard.spec.ts`.
