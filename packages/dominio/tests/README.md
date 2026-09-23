# Pruebas de `qtpillo_dominio`

Pruebas unitarias con dobles de todos los puertos: sin HTTP, MCP, base de datos ni credenciales. Reloj fijo
(`2026-09-15T12:00:00Z`). Ejecución: `python -m uv run --frozen python -m pytest packages/dominio -q`.

| archivo | cubre |
|---|---|
| `dobles_dominio.py` | dobles de `RepositorioUsuario`, `RepositorioServicio`, `Auditor`, `AlmacenOriginales`, `FirmadorUrls`, `FirmadorEventos`, `CalendarioSellos`, `Reloj`, `Huella`, `EmisorRecibos`/`VerificadorRecibos`; constructores de payloads (`cuerpo_ingesta`, `expediente_valido`, `datos_recibo`, `decision_base`) |
| `conftest.py` | fixtures con instancias frescas de cada doble; añade la carpeta a `sys.path` para `--import-mode=importlib` |
| `test_errores_identidad.py` | `ErrorDominio` (patrón del `code`, tipos, `detalle` copiado), `repr(Usuario)` sin JWT ni claims, `ClienteIntegracion`, `RegistroAuditoria`, `a_iso8601` |
| `test_ingesta_original.py` | E1: creado/existente/conflicto, 413 (`original_demasiado_grande`), 415 (`mime_no_permitido` por bytes, cabecera o extensión), nombre generado, fallos de Storage y de la constancia, anónimo |
| `test_ingesta_reporte.py` | E2: mapeo a los `p_*` de `crear_reporte`, casamiento recibo↔evidencia por ruta, recibo vencido/ajeno/alterado/incoherente sin tocar la base, `limite_ingesta` propagado con detalle |
| `test_evidencias_dominio.py` | E3: orden acceso→firma por registro de llamadas, `acceso_denegado` y `evidencia_no_encontrada` no firman, motivo fuera del catálogo, respuesta de la base fuera de contrato, `expira_en = ahora + ttl` |
| `test_decisiones_dominio.py` | E4: error de la base sin firma ni sello; firma `firmada` y `pendiente` por cada motivo; `custodia_inmutable`; sello `pendiente`/`no_solicitado`; calendario caído; filtro del detalle; nada deshace la decisión |
| `test_verificacion_dominio.py` | E5: contrato validado, no encontrado, patrón del número, salida fuera de esquema (campo extra con PII, requerido ausente, enum, formato de fecha) |
| `test_integracion_dominio.py` | E6: formato de la api key sin tocar la base, scope, auditoría en todo desenlace |
| `test_fronteras_dominio.py` | E7: ningún módulo de `src/` importa transporte, SQL ni criptografía; únicos terceros `pydantic` y `qtpillo_contratos`; el paquete publica los casos de uso del anexo |

Las pruebas de integración contra Supabase (arnés o remoto) viven en `services/api/tests`, no aquí.
