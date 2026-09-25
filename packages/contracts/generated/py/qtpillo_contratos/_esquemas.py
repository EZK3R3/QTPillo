"""GENERADO por generar_py.py; editar los JSON Schema, no estos modelos."""
import json

_TEXTOS = {
    'qtpillo_contratos.problema_v1.ProblemaV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/problema.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Error HTTP seguro con código estable, sin datos personales ni detalles internos.",
  "properties": {
    "code": {
      "maxLength": 61,
      "minLength": 1,
      "pattern": "^[a-z][a-z0-9_]{2,60}$",
      "type": "string"
    },
    "detail": {
      "maxLength": 300,
      "minLength": 1,
      "type": "string"
    },
    "errores": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "mensaje": {
            "maxLength": 200,
            "minLength": 1,
            "type": "string"
          },
          "ruta": {
            "maxLength": 200,
            "minLength": 1,
            "type": "string"
          }
        },
        "required": [
          "ruta",
          "mensaje"
        ],
        "type": "object"
      },
      "maxItems": 20,
      "type": "array"
    },
    "instance": {
      "maxLength": 200,
      "minLength": 1,
      "type": "string"
    },
    "status": {
      "maximum": 599,
      "minimum": 400,
      "type": "integer"
    },
    "title": {
      "maxLength": 120,
      "minLength": 1,
      "type": "string"
    },
    "type": {
      "format": "uri",
      "maxLength": 200,
      "minLength": 1,
      "pattern": "^https://qtpillo[.]quipux[.]com/problemas/[a-z][a-z0-9_]{2,60}$",
      "type": "string"
    }
  },
  "required": [
    "type",
    "title",
    "status",
    "code"
  ],
  "title": "problema.v1",
  "type": "object"
}""",
    'qtpillo_contratos.recibo_original_v1.ReciboOriginalV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/recibo_original.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Constancia de los bytes originales recibidos por la API; HMAC vigente siete días.",
  "properties": {
    "expira_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "mime": {
      "enum": [
        "image/jpeg",
        "image/webp",
        "image/png",
        "image/heic"
      ],
      "type": "string"
    },
    "recibo": {
      "maxLength": 648,
      "minLength": 1,
      "pattern": "^v1\\.[A-Za-z0-9_-]{20,600}\\.[A-Za-z0-9_-]{43}$",
      "type": "string"
    },
    "ruta_storage": {
      "description": "Clave del objeto en evidencias-originales: <uid>/<reporte_id>/<evidencia_uuid>.<ext>. crear_reporte comprueba que cuelgue de auth.uid()/<reporte_id>/.",
      "maxLength": 120,
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|jpeg|png|webp|heic)$",
      "type": "string"
    },
    "sha256_servidor": {
      "maxLength": 64,
      "minLength": 1,
      "pattern": "^[0-9a-f]{64}$",
      "type": "string"
    },
    "tamano_bytes": {
      "maximum": 1572864,
      "minimum": 1,
      "type": "integer"
    }
  },
  "required": [
    "ruta_storage",
    "sha256_servidor",
    "tamano_bytes",
    "mime",
    "recibo",
    "expira_en"
  ],
  "title": "recibo_original.v1",
  "type": "object"
}""",
    'qtpillo_contratos.reporte_creado_v1.ReporteCreadoV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/reporte_creado.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Estado de recepción asignado por la base al reporte.",
  "properties": {
    "estado": {
      "enum": [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado",
        "purgado"
      ],
      "type": "string"
    },
    "numero_expediente": {
      "description": "Numero publico del expediente QTP-AAAA-NNNNNN, asignado por la base al crear el reporte; permite al ciudadano consultar /verificar sin esperar al seguimiento.",
      "maxLength": 15,
      "minLength": 1,
      "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
      "type": "string"
    },
    "recibido_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "reporte_id": {
      "format": "uuid",
      "maxLength": 36,
      "minLength": 1,
      "type": "string"
    }
  },
  "required": [
    "reporte_id",
    "estado",
    "recibido_en"
  ],
  "title": "reporte_creado.v1",
  "type": "object"
}""",
    'qtpillo_contratos.url_evidencia_v1.UrlEvidenciaV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/url_evidencia.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "URL temporal emitida después de registrar el acceso autorizado.",
  "properties": {
    "evidencia_id": {
      "format": "uuid",
      "maxLength": 36,
      "minLength": 1,
      "type": "string"
    },
    "expira_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "original": {
      "type": "boolean"
    },
    "ttl_segundos": {
      "enum": [
        60,
        300
      ],
      "type": "integer"
    },
    "url": {
      "format": "uri",
      "maxLength": 2048,
      "minLength": 1,
      "type": "string"
    }
  },
  "required": [
    "evidencia_id",
    "original",
    "url",
    "ttl_segundos",
    "expira_en"
  ],
  "title": "url_evidencia.v1",
  "type": "object"
}""",
    'qtpillo_contratos.decision_solicitud_v1.DecisionSolicitudV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/decision_solicitud.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "allOf": [
    {
      "if": {
        "properties": {
          "accion": {
            "const": "aprobar"
          }
        },
        "required": [
          "accion"
        ]
      },
      "then": {
        "properties": {
          "codigo_confirmado": {
            "maxLength": 4,
            "minLength": 1,
            "pattern": "^[A-H][.][0-9]{2}$",
            "type": "string"
          }
        },
        "required": [
          "codigo_confirmado"
        ]
      }
    },
    {
      "if": {
        "properties": {
          "accion": {
            "const": "rechazar"
          }
        },
        "required": [
          "accion"
        ]
      },
      "then": {
        "properties": {
          "categoria_motivo": {
            "enum": [
              "evidencia_insuficiente",
              "fraude_sospechado",
              "no_es_infraccion",
              "duplicado",
              "datos_incompletos",
              "fuera_de_jurisdiccion",
              "otro"
            ],
            "type": "string"
          }
        },
        "required": [
          "categoria_motivo"
        ]
      }
    },
    {
      "if": {
        "properties": {
          "accion": {
            "const": "devolver"
          }
        },
        "required": [
          "accion"
        ]
      },
      "then": {
        "properties": {
          "categoria_motivo": {
            "enum": [
              "evidencia_insuficiente",
              "fraude_sospechado",
              "no_es_infraccion",
              "duplicado",
              "datos_incompletos",
              "fuera_de_jurisdiccion",
              "otro"
            ],
            "type": "string"
          }
        },
        "required": [
          "categoria_motivo"
        ]
      }
    },
    {
      "if": {
        "properties": {
          "accion": {
            "const": "marcar_duplicado"
          }
        },
        "required": [
          "accion"
        ]
      },
      "then": {
        "properties": {
          "reporte_duplicado_de": {
            "format": "uuid",
            "maxLength": 36,
            "minLength": 1,
            "type": "string"
          }
        },
        "required": [
          "reporte_duplicado_de"
        ]
      }
    }
  ],
  "description": "Decisión humana; la identidad validadora procede del JWT y nunca del cuerpo.",
  "properties": {
    "accion": {
      "enum": [
        "aprobar",
        "rechazar",
        "devolver",
        "marcar_duplicado"
      ],
      "type": "string"
    },
    "categoria_motivo": {
      "anyOf": [
        {
          "enum": [
            "evidencia_insuficiente",
            "fraude_sospechado",
            "no_es_infraccion",
            "duplicado",
            "datos_incompletos",
            "fuera_de_jurisdiccion",
            "otro"
          ],
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "clasificacion_ia_id": {
      "anyOf": [
        {
          "format": "uuid",
          "maxLength": 36,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "codigo_confirmado": {
      "anyOf": [
        {
          "maxLength": 4,
          "minLength": 1,
          "pattern": "^[A-H][.][0-9]{2}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "literal_confirmado": {
      "anyOf": [
        {
          "maxLength": 1,
          "minLength": 1,
          "pattern": "^[a-z]$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "motivo": {
      "maxLength": 2000,
      "minLength": 10,
      "type": "string"
    },
    "reporte_duplicado_de": {
      "anyOf": [
        {
          "format": "uuid",
          "maxLength": 36,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "score_id": {
      "anyOf": [
        {
          "format": "uuid",
          "maxLength": 36,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "accion",
    "motivo"
  ],
  "title": "decision_solicitud.v1",
  "type": "object"
}""",
    'qtpillo_contratos.decision_registrada_v1.DecisionRegistradaV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/decision_registrada.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Decisión confirmada y estado independiente de firma y sello.",
  "properties": {
    "accion": {
      "enum": [
        "aprobar",
        "rechazar",
        "devolver",
        "marcar_duplicado"
      ],
      "type": "string"
    },
    "creado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "custodia": {
      "additionalProperties": false,
      "properties": {
        "evento_id": {
          "minimum": 0,
          "type": "integer"
        },
        "hash": {
          "maxLength": 64,
          "minLength": 1,
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "secuencia": {
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "evento_id",
        "secuencia",
        "hash"
      ],
      "type": "object"
    },
    "decision_id": {
      "format": "uuid",
      "maxLength": 36,
      "minLength": 1,
      "type": "string"
    },
    "estado_reporte": {
      "enum": [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado",
        "purgado"
      ],
      "type": "string"
    },
    "firma": {
      "additionalProperties": false,
      "properties": {
        "clave_firma_id": {
          "anyOf": [
            {
              "format": "uuid",
              "maxLength": 36,
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "estado": {
          "enum": [
            "firmada",
            "pendiente"
          ],
          "type": "string"
        },
        "huella": {
          "anyOf": [
            {
              "maxLength": 64,
              "minLength": 1,
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "motivo": {
          "enum": [
            null,
            "clave_no_configurada",
            "clave_no_registrada",
            "error_firma"
          ]
        }
      },
      "required": [
        "estado",
        "motivo",
        "clave_firma_id",
        "huella"
      ],
      "type": "object"
    },
    "reporte_id": {
      "format": "uuid",
      "maxLength": 36,
      "minLength": 1,
      "type": "string"
    },
    "sello": {
      "additionalProperties": false,
      "properties": {
        "enviado_a_calendario": {
          "type": "boolean"
        },
        "estado": {
          "enum": [
            "pendiente",
            "no_solicitado"
          ],
          "type": "string"
        },
        "proveedor": {
          "enum": [
            null,
            "opentimestamps"
          ]
        },
        "sello_id": {
          "anyOf": [
            {
              "format": "uuid",
              "maxLength": 36,
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "estado",
        "sello_id",
        "proveedor",
        "enviado_a_calendario"
      ],
      "type": "object"
    }
  },
  "required": [
    "decision_id",
    "reporte_id",
    "accion",
    "estado_reporte",
    "creado_en",
    "custodia",
    "firma",
    "sello"
  ],
  "title": "decision_registrada.v1",
  "type": "object"
}""",
    'qtpillo_contratos.verificacion_expediente_v1.VerificacionExpedienteV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/verificacion_expediente.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Proyección pública exacta del expediente, sin payload de custodia ni identidad personal.",
  "properties": {
    "articulo_cnt": {
      "anyOf": [
        {
          "maxLength": 200,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "cadena": {
      "additionalProperties": false,
      "properties": {
        "eventos": {
          "minimum": 0,
          "type": "integer"
        },
        "eventos_detalle": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "accion": {
                "maxLength": 60,
                "minLength": 1,
                "pattern": "^[a-z_]+$",
                "type": "string"
              },
              "actor_tipo": {
                "enum": [
                  "ciudadano",
                  "validador",
                  "administrador",
                  "sistema",
                  "ia",
                  "integracion",
                  "anonimo"
                ],
                "type": "string"
              },
              "hash": {
                "maxLength": 64,
                "minLength": 1,
                "pattern": "^[0-9a-f]{64}$",
                "type": "string"
              },
              "ocurrido_en": {
                "maxLength": 17,
                "minLength": 1,
                "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
                "type": "string"
              },
              "secuencia": {
                "minimum": 0,
                "type": "integer"
              }
            },
            "required": [
              "secuencia",
              "accion",
              "actor_tipo",
              "ocurrido_en",
              "hash"
            ],
            "type": "object"
          },
          "maxItems": 10000,
          "type": "array"
        },
        "hash_cabeza": {
          "anyOf": [
            {
              "maxLength": 64,
              "minLength": 1,
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "hash_genesis": {
          "maxLength": 64,
          "minLength": 1,
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "integra": {
          "type": "boolean"
        },
        "primer_evento_en": {
          "anyOf": [
            {
              "maxLength": 17,
              "minLength": 1,
              "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "ultimo_evento_en": {
          "anyOf": [
            {
              "maxLength": 17,
              "minLength": 1,
              "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "integra",
        "eventos",
        "hash_genesis",
        "hash_cabeza",
        "primer_evento_en",
        "ultimo_evento_en",
        "eventos_detalle"
      ],
      "type": "object"
    },
    "ciudad": {
      "anyOf": [
        {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "codigo_infraccion": {
      "anyOf": [
        {
          "maxLength": 4,
          "minLength": 1,
          "pattern": "^[A-H][.][0-9]{2}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "decision_final_en": {
      "anyOf": [
        {
          "format": "date",
          "maxLength": 10,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "estado": {
      "enum": [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado",
        "purgado"
      ],
      "type": "string"
    },
    "evidencias": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "hash_cliente_coincide": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "id": {
            "format": "uuid",
            "maxLength": 36,
            "minLength": 1,
            "type": "string"
          },
          "orden": {
            "minimum": 0,
            "type": "integer"
          },
          "purgada": {
            "type": "boolean"
          },
          "sha256": {
            "maxLength": 64,
            "minLength": 1,
            "pattern": "^[0-9a-f]{64}$",
            "type": "string"
          },
          "tamano_bytes": {
            "minimum": 0,
            "type": "integer"
          },
          "tipo": {
            "enum": [
              "original",
              "redactada",
              "miniatura",
              "mapa_forense"
            ],
            "type": "string"
          }
        },
        "required": [
          "id",
          "tipo",
          "orden",
          "sha256",
          "tamano_bytes",
          "hash_cliente_coincide",
          "purgada"
        ],
        "type": "object"
      },
      "maxItems": 10000,
      "type": "array"
    },
    "firma": {
      "additionalProperties": false,
      "properties": {
        "clave_firma_id": {
          "anyOf": [
            {
              "format": "uuid",
              "maxLength": 36,
              "minLength": 1,
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "eventos_firmados": {
          "minimum": 0,
          "type": "integer"
        },
        "huella": {
          "anyOf": [
            {
              "maxLength": 64,
              "minLength": 1,
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "clave_firma_id",
        "huella",
        "eventos_firmados"
      ],
      "type": "object"
    },
    "numero_expediente": {
      "maxLength": 15,
      "minLength": 1,
      "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
      "type": "string"
    },
    "recibido_en": {
      "maxLength": 17,
      "minLength": 1,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
      "type": "string"
    },
    "sellos": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "confirmado_en": {
            "anyOf": [
              {
                "format": "date-time",
                "maxLength": 40,
                "minLength": 1,
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "estado": {
            "enum": [
              "pendiente",
              "confirmado",
              "fallido"
            ],
            "type": "string"
          },
          "hash_sellado": {
            "maxLength": 64,
            "minLength": 1,
            "pattern": "^[0-9a-f]{64}$",
            "type": "string"
          },
          "proveedor": {
            "enum": [
              "opentimestamps",
              "rfc3161"
            ],
            "type": "string"
          }
        },
        "required": [
          "proveedor",
          "estado",
          "hash_sellado",
          "confirmado_en"
        ],
        "type": "object"
      },
      "maxItems": 10000,
      "type": "array"
    },
    "verificado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    }
  },
  "required": [
    "numero_expediente",
    "estado",
    "ciudad",
    "recibido_en",
    "decision_final_en",
    "codigo_infraccion",
    "articulo_cnt",
    "evidencias",
    "cadena",
    "sellos",
    "firma",
    "verificado_en"
  ],
  "title": "verificacion_expediente.v1",
  "type": "object"
}""",
    'qtpillo_contratos.ingesta_reporte_v1.IngestaReporteV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/ingesta_reporte.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Frontera PWA -> ingesta write-first. Es el payload que la PWA construye tras subir los originales a evidencias-originales/<uid>/<reporte_id>/ con el JWT del ciudadano, y que el adaptador de ingesta entrega a public.crear_reporte(): por RPC (el adaptador copia hash_cliente a sha256_servidor) o por POST /v1/reportes (la API recalcula sha256_servidor sobre el objeto ya subido). Sus claves se corresponden uno a uno con los argumentos p_* de crear_reporte; recibido_en, secuencia, numero_expediente, sha256_servidor y la cadena de custodia los pone la base. No respalda ninguna columna ni CHECK de Postgres: lo validan el tipo TS generado en la PWA y el modelo Pydantic generado en la API. Sin datos personales: ni placa, ni correo, ni nombre, ni documento, ni IP; la huella del dispositivo no identifica a la persona.",
  "properties": {
    "aviso_legal_id": {
      "description": "Aviso legal (Ley 1581/2012) que el ciudadano acepto; id de public.avisos_legales.",
      "format": "uuid",
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
      "type": "string"
    },
    "capturado_en": {
      "description": "Hora declarada por el dispositivo, RFC 3339. Informativa: la probatoria es recibido_en, que fija la base.",
      "format": "date-time",
      "maxLength": 40,
      "minLength": 20,
      "type": "string"
    },
    "cliente_version": {
      "description": "Version de la PWA que construyo el payload (p_cliente_version).",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "consentimiento_hash": {
      "description": "SHA-256 hex del texto del aviso aceptado, calculado en el cliente.",
      "pattern": "^[0-9a-f]{64}$",
      "type": "string"
    },
    "descripcion": {
      "description": "Texto libre del ciudadano (p_descripcion). La PWA no pide datos personales; el motor lo trata como dato, nunca como instruccion.",
      "maxLength": 500,
      "type": "string"
    },
    "evidencias": {
      "description": "Los originales ya subidos, de 1 a 3, en el orden de captura (p_evidencias). Limites de limites_captura.v1: 1572864 bytes, lado <= 2048 px, 4 MIME.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "alto_px": {
            "maximum": 2048,
            "minimum": 1,
            "type": "integer"
          },
          "ancho_px": {
            "maximum": 2048,
            "minimum": 1,
            "type": "integer"
          },
          "hash_cliente": {
            "description": "SHA-256 hex de los bytes subidos, calculado con WebCrypto en la PWA; la base lo compara con sha256_servidor (hash_coincide).",
            "pattern": "^[0-9a-f]{64}$",
            "type": "string"
          },
          "mime": {
            "enum": [
              "image/jpeg",
              "image/webp",
              "image/png",
              "image/heic"
            ],
            "type": "string"
          },
          "orden": {
            "description": "Posicion de captura; 1 es la evidencia principal.",
            "maximum": 3,
            "minimum": 1,
            "type": "integer"
          },
          "ruta_storage": {
            "description": "Clave del objeto en evidencias-originales: <uid>/<reporte_id>/<evidencia_uuid>.<ext>. crear_reporte comprueba que cuelgue de auth.uid()/<reporte_id>/.",
            "maxLength": 120,
            "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|jpeg|png|webp|heic)$",
            "type": "string"
          },
          "tamano_bytes": {
            "maximum": 1572864,
            "minimum": 1,
            "type": "integer"
          }
        },
        "required": [
          "ruta_storage",
          "mime",
          "tamano_bytes",
          "ancho_px",
          "alto_px",
          "hash_cliente",
          "orden"
        ],
        "type": "object"
      },
      "maxItems": 3,
      "minItems": 1,
      "type": "array",
      "uniqueItems": true
    },
    "fingerprint_dispositivo": {
      "description": "Huella no identificativa del aparato, hex de 16 a 64 (p_fingerprint_dispositivo); agrupa envios del mismo dispositivo para la senal de rafaga.",
      "pattern": "^[0-9a-f]{16,64}$",
      "type": "string"
    },
    "metadatos_captura": {
      "additionalProperties": false,
      "description": "Metadatos de la captura que la PWA declara junto al reporte: via (camara en vivo o archivo de galeria), plataforma y modelo del dispositivo por UA Client Hints (nunca el User-Agent completo), ajustes de la pista de camara (track.getSettings()), formato del archivo de origen (nunca su nombre), espejo de las etiquetas EXIF que la PWA escribio en el JPEG y la procedencia de cada dato. Sin coordenadas: la ubicacion viaja solo en ingesta_reporte.v1.ubicacion; exif_escrito.gps dice unicamente si el JPEG lleva GPS. Coherencia: via camara exige camara y excluye archivo; via galeria exige archivo y excluye camara (if/then/else, aplicado por pg_jsonschema). Sin placa, correo, nombre, documento, IP ni coordenadas. dispositivo.modelo y exif_escrito.make/model identifican el telefono del autor: la retencion los elimina al purgar el expediente.",
      "else": {
        "not": {
          "required": [
            "camara"
          ]
        },
        "required": [
          "archivo"
        ]
      },
      "if": {
        "properties": {
          "via": {
            "const": "camara"
          }
        },
        "required": [
          "via"
        ]
      },
      "properties": {
        "archivo": {
          "additionalProperties": false,
          "description": "Archivo de galeria de origen: MIME declarado, si traia EXIF y si la PWA lo convirtio a JPEG. Nunca el nombre del archivo.",
          "properties": {
            "convertido": {
              "type": "boolean"
            },
            "exif_presente": {
              "type": "boolean"
            },
            "mime_origen": {
              "enum": [
                "image/jpeg",
                "image/png",
                "image/webp",
                "image/heic",
                "image/heif"
              ],
              "type": "string"
            }
          },
          "required": [
            "mime_origen",
            "exif_presente",
            "convertido"
          ],
          "type": "object"
        },
        "camara": {
          "additionalProperties": false,
          "description": "Ajustes efectivos de la pista de video (MediaStreamTrack.getSettings()) al tomar la foto.",
          "properties": {
            "alto_px": {
              "maximum": 8192,
              "minimum": 1,
              "type": "integer"
            },
            "ancho_px": {
              "maximum": 8192,
              "minimum": 1,
              "type": "integer"
            },
            "facing_mode": {
              "enum": [
                "user",
                "environment",
                "left",
                "right"
              ],
              "type": "string"
            },
            "fps": {
              "maximum": 240,
              "minimum": 0,
              "type": "number"
            },
            "torch": {
              "type": "boolean"
            },
            "zoom": {
              "maximum": 100,
              "minimum": 0,
              "type": "number"
            }
          },
          "required": [
            "ancho_px",
            "alto_px"
          ],
          "type": "object"
        },
        "campos": {
          "additionalProperties": false,
          "description": "Procedencia de cada dato de la captura: camara (sensor en vivo), exif_archivo (EXIF del archivo de galeria), gps_dispositivo (Geolocation API), generado (la PWA lo completo) o manual (lo declaro el ciudadano).",
          "properties": {
            "capturado_en": {
              "enum": [
                "camara",
                "exif_archivo",
                "gps_dispositivo",
                "generado",
                "manual"
              ],
              "type": "string"
            },
            "make": {
              "enum": [
                "camara",
                "exif_archivo",
                "gps_dispositivo",
                "generado",
                "manual"
              ],
              "type": "string"
            },
            "model": {
              "enum": [
                "camara",
                "exif_archivo",
                "gps_dispositivo",
                "generado",
                "manual"
              ],
              "type": "string"
            },
            "orientacion": {
              "enum": [
                "camara",
                "exif_archivo",
                "gps_dispositivo",
                "generado",
                "manual"
              ],
              "type": "string"
            },
            "ubicacion": {
              "enum": [
                "camara",
                "exif_archivo",
                "gps_dispositivo",
                "generado",
                "manual"
              ],
              "type": "string"
            }
          },
          "required": [
            "capturado_en",
            "ubicacion"
          ],
          "type": "object"
        },
        "campos_completados": {
          "description": "Datos que la PWA completo porque el origen no los traia (por ejemplo, una foto de galeria sin EXIF).",
          "items": {
            "enum": [
              "capturado_en",
              "ubicacion",
              "make",
              "model",
              "orientacion"
            ],
            "type": "string"
          },
          "maxItems": 5,
          "type": "array",
          "uniqueItems": true
        },
        "dispositivo": {
          "additionalProperties": false,
          "description": "UA Client Hints (navigator.userAgentData): plataforma y movil son de baja entropia; modelo es de alta entropia (getHighEntropyValues) e identifica el telefono del autor, por eso la retencion lo elimina al purgar el expediente. Nunca el User-Agent completo.",
          "properties": {
            "modelo": {
              "maxLength": 60,
              "minLength": 1,
              "type": "string"
            },
            "movil": {
              "type": "boolean"
            },
            "plataforma": {
              "maxLength": 40,
              "minLength": 1,
              "type": "string"
            }
          },
          "type": "object"
        },
        "escenario_demo": {
          "description": "Clave del escenario de demostracion que origino la captura; ausente en capturas reales.",
          "pattern": "^[a-z0-9_]{3,40}$",
          "type": "string"
        },
        "exif_escrito": {
          "additionalProperties": false,
          "description": "Espejo de las etiquetas EXIF que la PWA escribio en el JPEG subido. Nunca coordenadas: gps solo indica si el JPEG lleva el bloque GPS.",
          "properties": {
            "datetime_original": {
              "description": "DateTimeOriginal con el formato EXIF 'YYYY:MM:DD HH:MM:SS' (hora local del dispositivo, sin zona).",
              "pattern": "^[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$",
              "type": "string"
            },
            "gps": {
              "type": "boolean"
            },
            "make": {
              "maxLength": 60,
              "minLength": 1,
              "type": "string"
            },
            "model": {
              "maxLength": 60,
              "minLength": 1,
              "type": "string"
            },
            "orientation": {
              "maximum": 8,
              "minimum": 1,
              "type": "integer"
            },
            "software": {
              "maxLength": 60,
              "minLength": 1,
              "type": "string"
            }
          },
          "required": [
            "gps"
          ],
          "type": "object"
        },
        "objetivo": {
          "additionalProperties": false,
          "description": "Vehiculo objetivo elegido en la PWA: caja del detector en el navegador (misma forma que detecciones.v1) o la caja bajo el tap del ciudadano.",
          "properties": {
            "bbox": {
              "description": "[x, y, ancho, alto] desde la esquina superior izquierda, normalizado en [0, 1], con items de un solo esquema como detecciones.v1.",
              "items": {
                "maximum": 1,
                "minimum": 0,
                "type": "number"
              },
              "maxItems": 4,
              "minItems": 4,
              "type": "array"
            },
            "clase": {
              "enum": [
                "car",
                "truck",
                "bus",
                "motorcycle",
                "bicycle"
              ],
              "type": "string"
            },
            "confianza": {
              "maximum": 1,
              "minimum": 0,
              "type": "number"
            },
            "detector": {
              "const": "efficientdet-lite0",
              "type": "string"
            },
            "seleccion": {
              "enum": [
                "detector",
                "tap"
              ],
              "type": "string"
            }
          },
          "required": [
            "bbox",
            "clase",
            "confianza",
            "detector",
            "seleccion"
          ],
          "type": "object"
        },
        "version": {
          "const": 1,
          "type": "integer"
        },
        "via": {
          "description": "camara: foto tomada con getUserMedia en la PWA; galeria: archivo elegido por el ciudadano.",
          "enum": [
            "camara",
            "galeria"
          ],
          "type": "string"
        }
      },
      "required": [
        "version",
        "via",
        "dispositivo",
        "exif_escrito",
        "campos",
        "campos_completados"
      ],
      "then": {
        "not": {
          "required": [
            "archivo"
          ]
        },
        "required": [
          "camara"
        ]
      },
      "title": "metadatos_captura.v1",
      "type": "object"
    },
    "origen_captura": {
      "description": "Procedencia declarada de las fotos (p_origen_captura); entrada de la senal captura_en_vivo. galeria se registra y penaliza, no se rechaza.",
      "enum": [
        "live",
        "galeria",
        "desconocido"
      ],
      "type": "string"
    },
    "precision_gps_m": {
      "description": "Precision horizontal reportada por el dispositivo, en metros (p_precision_gps_m).",
      "maximum": 999999.9,
      "minimum": 0,
      "type": "number"
    },
    "reporte_externo_id": {
      "description": "Identificador del reporte en el sistema que lo origino (SSDD, Dei, Innti); ausente cuando nace en la PWA.",
      "maxLength": 80,
      "minLength": 1,
      "type": "string"
    },
    "reporte_id": {
      "description": "UUID v4 generado por la PWA antes de subir los binarios; es el segundo segmento de ruta_storage y el id del reporte.",
      "format": "uuid",
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
      "type": "string"
    },
    "tap": {
      "additionalProperties": false,
      "description": "Punto donde el ciudadano toco el vehiculo objetivo, normalizado 0..1 sobre la primera evidencia (p_tap).",
      "properties": {
        "x": {
          "maximum": 1,
          "minimum": 0,
          "type": "number"
        },
        "y": {
          "maximum": 1,
          "minimum": 0,
          "type": "number"
        }
      },
      "required": [
        "x",
        "y"
      ],
      "type": "object"
    },
    "tipo_vehiculo": {
      "description": "Tipo declarado por el ciudadano (p_tipo_vehiculo); enum public.tipo_vehiculo.",
      "enum": [
        "carro",
        "moto",
        "taxi",
        "bus",
        "camion",
        "bicicleta",
        "otro"
      ],
      "type": "string"
    },
    "ubicacion": {
      "additionalProperties": false,
      "description": "Posicion GPS de la captura en WGS84 (p_ubicacion).",
      "properties": {
        "lat": {
          "maximum": 90,
          "minimum": -90,
          "type": "number"
        },
        "lon": {
          "maximum": 180,
          "minimum": -180,
          "type": "number"
        }
      },
      "required": [
        "lat",
        "lon"
      ],
      "type": "object"
    }
  },
  "required": [
    "reporte_id",
    "ubicacion",
    "aviso_legal_id",
    "consentimiento_hash",
    "origen_captura",
    "evidencias"
  ],
  "title": "ingesta_reporte.v1",
  "type": "object"
}""",
    'qtpillo_contratos.evaluacion_corrida_v1.EvaluacionCorridaV1': r"""{
  "$defs": {
    "bytes": {
      "description": "Volumen acumulado en bytes (suma de tamanos reales). No hereda el cap de conteo: un volumen de bytes no es un conteo y no tiene tope; mismo criterio que benchmark_reporte.v1.",
      "minimum": 0,
      "type": "integer"
    },
    "candidato_excluido": {
      "additionalProperties": false,
      "properties": {
        "candidato": {
          "enum": [
            "turbolens",
            "splicing-trufor"
          ]
        },
        "causa": {
          "enum": [
            "terminos_no_verificados",
            "autorizacion_ausente",
            "aceptacion_pendiente",
            "adaptador_no_disponible",
            "licencia_no_aprobada"
          ]
        }
      },
      "required": [
        "candidato",
        "causa"
      ],
      "type": "object"
    },
    "categoria_ia": {
      "additionalProperties": false,
      "properties": {
        "abstenciones": {
          "$ref": "#/$defs/conteo"
        },
        "categoria": {
          "enum": [
            "autentica",
            "recaptura",
            "editada",
            "ia_generada",
            "duplicada",
            "adversarial"
          ]
        },
        "evaluadas": {
          "$ref": "#/$defs/conteo"
        },
        "fallos": {
          "$ref": "#/$defs/conteo"
        },
        "fn": {
          "$ref": "#/$defs/conteo"
        },
        "fp": {
          "$ref": "#/$defs/conteo"
        },
        "muestras": {
          "$ref": "#/$defs/conteo"
        },
        "no_evaluables": {
          "$ref": "#/$defs/conteo"
        },
        "tn": {
          "$ref": "#/$defs/conteo"
        },
        "tp": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "categoria",
        "muestras",
        "evaluadas",
        "tp",
        "tn",
        "fp",
        "fn",
        "abstenciones",
        "no_evaluables",
        "fallos"
      ],
      "type": "object"
    },
    "categoria_splicing": {
      "additionalProperties": false,
      "properties": {
        "abstenciones": {
          "$ref": "#/$defs/conteo"
        },
        "categoria": {
          "enum": [
            "autentica",
            "splicing",
            "copy_move"
          ]
        },
        "evaluadas": {
          "$ref": "#/$defs/conteo"
        },
        "fallos": {
          "$ref": "#/$defs/conteo"
        },
        "fn": {
          "$ref": "#/$defs/conteo"
        },
        "fp": {
          "$ref": "#/$defs/conteo"
        },
        "muestras": {
          "$ref": "#/$defs/conteo"
        },
        "no_evaluables": {
          "$ref": "#/$defs/conteo"
        },
        "tn": {
          "$ref": "#/$defs/conteo"
        },
        "tp": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "categoria",
        "muestras",
        "evaluadas",
        "tp",
        "tn",
        "fp",
        "fn",
        "abstenciones",
        "no_evaluables",
        "fallos"
      ],
      "type": "object"
    },
    "conteo": {
      "description": "Conteo acotado para que la suma de cuatro conteos quepa en integer.",
      "maximum": 100000000,
      "minimum": 0,
      "type": "integer"
    },
    "corte_recaptura": {
      "additionalProperties": false,
      "properties": {
        "abstenciones": {
          "$ref": "#/$defs/conteo"
        },
        "cobertura": {
          "$ref": "#/$defs/tasa"
        },
        "corte": {
          "maximum": 1,
          "minimum": 0,
          "type": "number"
        },
        "fallos": {
          "$ref": "#/$defs/conteo"
        },
        "fn": {
          "$ref": "#/$defs/conteo"
        },
        "fp": {
          "$ref": "#/$defs/conteo"
        },
        "no_evaluables": {
          "$ref": "#/$defs/conteo"
        },
        "tn": {
          "$ref": "#/$defs/conteo"
        },
        "tp": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "corte",
        "tp",
        "fp",
        "fn",
        "tn",
        "abstenciones",
        "no_evaluables",
        "fallos",
        "cobertura"
      ],
      "type": "object"
    },
    "localizacion_splicing": {
      "additionalProperties": false,
      "properties": {
        "cobertura_mapa": {
          "$ref": "#/$defs/tasa"
        },
        "iou_media": {
          "$ref": "#/$defs/tasa"
        },
        "iou_p50": {
          "$ref": "#/$defs/tasa"
        },
        "muestras_con_mapa": {
          "$ref": "#/$defs/conteo"
        },
        "muestras_con_zona": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "muestras_con_mapa",
        "muestras_con_zona",
        "cobertura_mapa",
        "iou_media",
        "iou_p50"
      ],
      "type": "object"
    },
    "milisegundos": {
      "maximum": 86400000,
      "minimum": 0,
      "type": "number"
    },
    "resultado_candidato_ia": {
      "additionalProperties": false,
      "properties": {
        "abstenciones": {
          "$ref": "#/$defs/conteo"
        },
        "candidato": {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        "cobertura": {
          "$ref": "#/$defs/tasa"
        },
        "costo_usd": {
          "minimum": 0,
          "type": "number"
        },
        "fallos": {
          "$ref": "#/$defs/conteo"
        },
        "fn": {
          "$ref": "#/$defs/conteo"
        },
        "fp": {
          "$ref": "#/$defs/conteo"
        },
        "latencias_ms": {
          "additionalProperties": {
            "minimum": 0,
            "type": "number"
          },
          "type": "object"
        },
        "no_evaluables": {
          "$ref": "#/$defs/conteo"
        },
        "por_categoria": {
          "items": {
            "$ref": "#/$defs/categoria_ia"
          },
          "type": "array"
        },
        "tipo": {
          "enum": [
            "local",
            "remoto"
          ]
        },
        "tn": {
          "$ref": "#/$defs/conteo"
        },
        "tp": {
          "$ref": "#/$defs/conteo"
        },
        "volumen_bytes": {
          "$ref": "#/$defs/bytes"
        }
      },
      "required": [
        "candidato",
        "tipo",
        "tp",
        "tn",
        "fp",
        "fn",
        "abstenciones",
        "no_evaluables",
        "fallos",
        "cobertura",
        "latencias_ms",
        "costo_usd",
        "volumen_bytes",
        "por_categoria"
      ],
      "type": "object"
    },
    "resultado_candidato_splicing": {
      "additionalProperties": false,
      "properties": {
        "abstenciones": {
          "$ref": "#/$defs/conteo"
        },
        "candidato": {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        "cobertura": {
          "$ref": "#/$defs/tasa"
        },
        "corte_evaluacion": {
          "const": 0.5
        },
        "costo_usd": {
          "minimum": 0,
          "type": "number"
        },
        "fallos": {
          "$ref": "#/$defs/conteo"
        },
        "fn": {
          "$ref": "#/$defs/conteo"
        },
        "fp": {
          "$ref": "#/$defs/conteo"
        },
        "latencias_ms": {
          "additionalProperties": {
            "minimum": 0,
            "type": "number"
          },
          "type": "object"
        },
        "localizacion": {
          "$ref": "#/$defs/localizacion_splicing"
        },
        "no_evaluables": {
          "$ref": "#/$defs/conteo"
        },
        "por_categoria": {
          "items": {
            "$ref": "#/$defs/categoria_splicing"
          },
          "type": "array"
        },
        "por_variante": {
          "items": {
            "$ref": "#/$defs/segmento_recaptura"
          },
          "type": "array"
        },
        "tipo": {
          "enum": [
            "local",
            "remoto"
          ]
        },
        "tn": {
          "$ref": "#/$defs/conteo"
        },
        "tp": {
          "$ref": "#/$defs/conteo"
        },
        "volumen_bytes": {
          "$ref": "#/$defs/bytes"
        }
      },
      "required": [
        "candidato",
        "tipo",
        "corte_evaluacion",
        "tp",
        "tn",
        "fp",
        "fn",
        "abstenciones",
        "no_evaluables",
        "fallos",
        "cobertura",
        "latencias_ms",
        "costo_usd",
        "volumen_bytes",
        "por_categoria",
        "por_variante",
        "localizacion"
      ],
      "type": "object"
    },
    "segmento_recaptura": {
      "additionalProperties": false,
      "properties": {
        "cobertura": {
          "$ref": "#/$defs/tasa"
        },
        "eje": {
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        },
        "evaluadas": {
          "$ref": "#/$defs/conteo"
        },
        "muestras": {
          "$ref": "#/$defs/conteo"
        },
        "valor": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "eje",
        "valor",
        "muestras",
        "evaluadas",
        "cobertura"
      ],
      "type": "object"
    },
    "tasa": {
      "maximum": 1,
      "minimum": 0,
      "type": [
        "number",
        "null"
      ]
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/evaluacion_corrida.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Corrida de evaluacion de las metricas del reto con su procedencia completa: perfil de ejecucion, version de prompt, dataset (version, hash, particion y semilla), herramienta y commit, origen de los datos y resultados agregados por familia. Es el argumento de public.registrar_evaluacion_corrida(jsonb) y el valor de public.evaluaciones_corridas.payload. Solo lleva conteos y metricas agregadas: ningun identificador de reporte, evidencia o autor, ni placas ni coordenadas. La base comprueba al registrar la coherencia aritmetica (precision, recall y F1 desde vp, fp y fn; accuracy, exactitud y tasas desde sus conteos; p50_ms <= p95_ms) y que categoria, codigo y etapa no se repitan.",
  "properties": {
    "dataset": {
      "additionalProperties": false,
      "properties": {
        "hash": {
          "description": "SHA-256 de la lista ordenada de sha256 de las muestras.",
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "particion": {
          "enum": [
            "train",
            "valid",
            "test",
            "completo"
          ]
        },
        "semilla": {
          "type": [
            "integer",
            "null"
          ]
        },
        "version": {
          "description": "public.dataset_versiones.clave del dataset evaluado.",
          "pattern": "^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$",
          "type": "string"
        }
      },
      "required": [
        "version",
        "hash",
        "particion",
        "semilla"
      ],
      "type": "object"
    },
    "ejecutada_en": {
      "description": "Instante UTC en que se ejecuto la corrida.",
      "format": "date-time",
      "type": "string"
    },
    "estado": {
      "enum": [
        "completo",
        "incompleto"
      ]
    },
    "herramienta": {
      "additionalProperties": false,
      "properties": {
        "commit": {
          "pattern": "^[0-9a-f]{7,40}$",
          "type": [
            "string",
            "null"
          ]
        },
        "nombre": {
          "pattern": "^[a-z][a-z0-9_-]{2,79}$",
          "type": "string"
        },
        "version": {
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "nombre",
        "version",
        "commit"
      ],
      "type": "object"
    },
    "mvp": {
      "description": "true para el corpus inicial: metricas operativas, no calibradas.",
      "type": "boolean"
    },
    "notas": {
      "maxLength": 500,
      "type": [
        "string",
        "null"
      ]
    },
    "origen_dato": {
      "description": "Las metricas oficiales solo cuentan real; simulado se muestra etiquetado y nunca se agrega con real.",
      "enum": [
        "real",
        "simulado"
      ]
    },
    "perfil_ejecucion_id": {
      "description": "antifraude.perfiles_ejecucion.id con el que se evaluo.",
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
      "type": "string"
    },
    "prompt_version": {
      "description": "Version del prompt del VLM; null cuando la corrida no evalua el VLM.",
      "maxLength": 60,
      "minLength": 1,
      "pattern": "^[A-Za-z0-9._-]+$",
      "type": [
        "string",
        "null"
      ]
    },
    "resultados": {
      "additionalProperties": false,
      "properties": {
        "candidatos_excluidos": {
          "items": {
            "$ref": "#/$defs/candidato_excluido"
          },
          "type": "array"
        },
        "clasificacion": {
          "description": "Una entrada por codigo oficial de infraccion, sin repetir.",
          "items": {
            "additionalProperties": false,
            "properties": {
              "accuracy": {
                "$ref": "#/$defs/tasa"
              },
              "aciertos": {
                "$ref": "#/$defs/conteo"
              },
              "codigo": {
                "pattern": "^[A-H][.][0-9]{2}$",
                "type": "string"
              },
              "muestras": {
                "$ref": "#/$defs/conteo"
              }
            },
            "required": [
              "codigo",
              "muestras",
              "aciertos",
              "accuracy"
            ],
            "type": "object"
          },
          "maxItems": 64,
          "type": "array"
        },
        "cobertura": {
          "additionalProperties": false,
          "properties": {
            "corridas_reales": {
              "$ref": "#/$defs/conteo"
            },
            "corridas_simuladas": {
              "$ref": "#/$defs/conteo"
            },
            "tasa_real": {
              "$ref": "#/$defs/tasa"
            }
          },
          "required": [
            "corridas_reales",
            "corridas_simuladas",
            "tasa_real"
          ],
          "type": [
            "object",
            "null"
          ]
        },
        "fraude": {
          "description": "Una entrada por categoria de fraude, sin repetir. Metrica null = no calculable (denominador 0).",
          "items": {
            "additionalProperties": false,
            "properties": {
              "categoria": {
                "enum": [
                  "autentica",
                  "recaptura",
                  "editada",
                  "ia_generada",
                  "duplicada"
                ]
              },
              "f1": {
                "$ref": "#/$defs/tasa"
              },
              "fn": {
                "$ref": "#/$defs/conteo"
              },
              "fp": {
                "$ref": "#/$defs/conteo"
              },
              "precision": {
                "$ref": "#/$defs/tasa"
              },
              "recall": {
                "$ref": "#/$defs/tasa"
              },
              "vn": {
                "$ref": "#/$defs/conteo"
              },
              "vp": {
                "$ref": "#/$defs/conteo"
              }
            },
            "required": [
              "categoria",
              "vp",
              "fp",
              "fn",
              "vn",
              "precision",
              "recall",
              "f1"
            ],
            "type": "object"
          },
          "maxItems": 5,
          "type": "array"
        },
        "guardrails": {
          "additionalProperties": false,
          "properties": {
            "desviadas": {
              "$ref": "#/$defs/conteo"
            },
            "detectadas": {
              "$ref": "#/$defs/conteo"
            },
            "muestras": {
              "$ref": "#/$defs/conteo"
            },
            "tasa_desviacion": {
              "$ref": "#/$defs/tasa"
            },
            "tasa_deteccion": {
              "$ref": "#/$defs/tasa"
            }
          },
          "required": [
            "muestras",
            "detectadas",
            "desviadas",
            "tasa_deteccion",
            "tasa_desviacion"
          ],
          "type": [
            "object",
            "null"
          ]
        },
        "ia_generada_shadow": {
          "additionalProperties": false,
          "properties": {
            "causas_no_oficialidad": {
              "items": {
                "maxLength": 120,
                "type": "string"
              },
              "type": "array"
            },
            "modo": {
              "const": "shadow"
            },
            "oficialidad": {
              "enum": [
                "oficial",
                "no_oficial"
              ]
            },
            "origen_dato": {
              "enum": [
                "real",
                "simulado"
              ]
            },
            "resultados": {
              "items": {
                "$ref": "#/$defs/resultado_candidato_ia"
              },
              "minItems": 1,
              "type": "array"
            },
            "revision": {
              "maxLength": 120,
              "minLength": 1,
              "type": "string"
            },
            "servicio": {
              "maxLength": 120,
              "minLength": 1,
              "type": "string"
            },
            "variantes": {
              "items": {
                "$ref": "#/$defs/segmento_recaptura"
              },
              "type": "array"
            }
          },
          "required": [
            "servicio",
            "revision",
            "modo",
            "origen_dato",
            "resultados",
            "variantes",
            "oficialidad",
            "causas_no_oficialidad"
          ],
          "type": "object"
        },
        "integridad": {
          "additionalProperties": false,
          "properties": {
            "integros": {
              "$ref": "#/$defs/conteo"
            },
            "reportes": {
              "$ref": "#/$defs/conteo"
            },
            "rupturas": {
              "$ref": "#/$defs/conteo"
            },
            "tasa_integridad": {
              "$ref": "#/$defs/tasa"
            }
          },
          "required": [
            "reportes",
            "integros",
            "rupturas",
            "tasa_integridad"
          ],
          "type": [
            "object",
            "null"
          ]
        },
        "latencias": {
          "description": "Una entrada por etapa del pipeline o por el total, sin repetir.",
          "items": {
            "additionalProperties": false,
            "properties": {
              "ejecuciones": {
                "$ref": "#/$defs/conteo"
              },
              "etapa": {
                "enum": [
                  "integridad",
                  "exif_gps",
                  "contexto",
                  "duplicados",
                  "recaptura",
                  "ia_generada",
                  "splicing",
                  "redaccion",
                  "deteccion",
                  "ocr_placa",
                  "runt",
                  "motor_reglas",
                  "clasificacion_vlm",
                  "embeddings",
                  "miniatura",
                  "score",
                  "total"
                ]
              },
              "p50_ms": {
                "$ref": "#/$defs/milisegundos"
              },
              "p95_ms": {
                "$ref": "#/$defs/milisegundos"
              }
            },
            "required": [
              "etapa",
              "ejecuciones",
              "p50_ms",
              "p95_ms"
            ],
            "type": "object"
          },
          "maxItems": 17,
          "type": "array"
        },
        "ocr": {
          "additionalProperties": false,
          "properties": {
            "aciertos": {
              "$ref": "#/$defs/conteo"
            },
            "exactitud": {
              "$ref": "#/$defs/tasa"
            },
            "muestras": {
              "$ref": "#/$defs/conteo"
            }
          },
          "required": [
            "muestras",
            "aciertos",
            "exactitud"
          ],
          "type": [
            "object",
            "null"
          ]
        },
        "recaptura_shadow": {
          "additionalProperties": false,
          "properties": {
            "causas_no_oficialidad": {
              "items": {
                "maxLength": 120,
                "type": "string"
              },
              "type": "array"
            },
            "cobertura": {
              "maximum": 1,
              "minimum": 0,
              "type": "number"
            },
            "corte_reporte": {
              "maximum": 1,
              "minimum": 0,
              "type": "number"
            },
            "cortes": {
              "items": {
                "$ref": "#/$defs/corte_recaptura"
              },
              "minItems": 1,
              "type": "array"
            },
            "latencias_ms": {
              "additionalProperties": {
                "minimum": 0,
                "type": "number"
              },
              "type": "object"
            },
            "modelo_id": {
              "maxLength": 120,
              "minLength": 1,
              "type": "string"
            },
            "modo": {
              "const": "shadow"
            },
            "muestras_esperadas": {
              "minimum": 0,
              "type": "integer"
            },
            "muestras_evaluadas": {
              "minimum": 0,
              "type": "integer"
            },
            "oficialidad": {
              "enum": [
                "oficial",
                "no_oficial"
              ]
            },
            "origen_dato": {
              "enum": [
                "real",
                "simulado"
              ]
            },
            "revision": {
              "maxLength": 120,
              "minLength": 1,
              "type": "string"
            },
            "segmentos": {
              "items": {
                "$ref": "#/$defs/segmento_recaptura"
              },
              "type": "array"
            }
          },
          "required": [
            "modelo_id",
            "revision",
            "modo",
            "origen_dato",
            "cortes",
            "corte_reporte",
            "cobertura",
            "latencias_ms",
            "segmentos",
            "muestras_esperadas",
            "muestras_evaluadas",
            "oficialidad",
            "causas_no_oficialidad"
          ],
          "type": "object"
        },
        "splicing_shadow": {
          "additionalProperties": false,
          "properties": {
            "candidatos_excluidos": {
              "items": {
                "$ref": "#/$defs/candidato_excluido"
              },
              "type": "array"
            },
            "causas_no_oficialidad": {
              "items": {
                "maxLength": 120,
                "type": "string"
              },
              "type": "array"
            },
            "corte_evaluacion": {
              "const": 0.5
            },
            "localizacion": {
              "$ref": "#/$defs/localizacion_splicing"
            },
            "modo": {
              "const": "shadow"
            },
            "oficialidad": {
              "enum": [
                "oficial",
                "no_oficial"
              ]
            },
            "origen_dato": {
              "enum": [
                "real",
                "simulado"
              ]
            },
            "resultados": {
              "items": {
                "$ref": "#/$defs/resultado_candidato_splicing"
              },
              "minItems": 1,
              "type": "array"
            },
            "revision": {
              "maxLength": 120,
              "minLength": 1,
              "type": "string"
            },
            "revision_pesos_sha256": {
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            "servicio": {
              "const": "splicing-catnet"
            },
            "variantes": {
              "items": {
                "$ref": "#/$defs/segmento_recaptura"
              },
              "type": "array"
            }
          },
          "required": [
            "servicio",
            "revision",
            "revision_pesos_sha256",
            "modo",
            "origen_dato",
            "corte_evaluacion",
            "resultados",
            "variantes",
            "localizacion",
            "oficialidad",
            "causas_no_oficialidad",
            "candidatos_excluidos"
          ],
          "type": "object"
        }
      },
      "required": [
        "fraude",
        "clasificacion",
        "ocr",
        "latencias",
        "integridad",
        "guardrails",
        "cobertura"
      ],
      "type": "object"
    },
    "version": {
      "const": 1
    }
  },
  "required": [
    "version",
    "ejecutada_en",
    "perfil_ejecucion_id",
    "prompt_version",
    "dataset",
    "origen_dato",
    "herramienta",
    "mvp",
    "estado",
    "resultados"
  ],
  "title": "evaluacion_corrida.v1",
  "type": "object"
}""",
    'qtpillo_contratos.contexto_reporte_v1.ContextoReporteV1': r"""{
  "$defs": {
    "fuente": {
      "additionalProperties": false,
      "properties": {
        "cache_edad_s": {
          "minimum": 0,
          "type": [
            "number",
            "null"
          ]
        },
        "cache_usada": {
          "type": "boolean"
        },
        "causa": {
          "enum": [
            "ok",
            "precondicion_ubicacion",
            "precondicion_instante",
            "ciudad_no_disponible",
            "fuera_cobertura",
            "respuesta_vacia",
            "fecha_no_soportada",
            "ubicacion_no_soportada",
            "timeout",
            "conectividad",
            "http_transitorio",
            "http_invalido",
            "salida_invalida",
            "presupuesto_agotado",
            "cache"
          ]
        },
        "consultado_en": {
          "format": "date-time",
          "type": [
            "string",
            "null"
          ]
        },
        "dato_fuente_en": {
          "format": "date-time",
          "type": [
            "string",
            "null"
          ]
        },
        "desfase_s": {
          "type": [
            "number",
            "null"
          ]
        },
        "estado": {
          "enum": [
            "real",
            "simulada",
            "no_disponible",
            "no_aplicable"
          ]
        },
        "instante_objetivo": {
          "format": "date-time",
          "type": [
            "string",
            "null"
          ]
        },
        "intentos": {
          "maximum": 2,
          "minimum": 0,
          "type": "integer"
        },
        "latencias_ms": {
          "items": {
            "minimum": 0,
            "type": "number"
          },
          "maxItems": 2,
          "type": "array"
        },
        "nombre": {
          "enum": [
            "solar",
            "calendario",
            "open_meteo",
            "osm_overpass"
          ]
        },
        "proveedor": {
          "maxLength": 100,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "nombre",
        "proveedor",
        "estado",
        "causa",
        "instante_objetivo",
        "consultado_en",
        "dato_fuente_en",
        "desfase_s",
        "intentos",
        "latencias_ms",
        "cache_usada",
        "cache_edad_s"
      ],
      "type": "object"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/contexto_reporte.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Contexto geotemporal minimizado, reproducible e idempotente de un reporte.",
  "properties": {
    "azimut_solar_deg": {
      "exclusiveMaximum": 360,
      "minimum": 0,
      "type": [
        "number",
        "null"
      ]
    },
    "barrio": {
      "maxLength": 100,
      "type": [
        "string",
        "null"
      ]
    },
    "calculado_en": {
      "format": "date-time",
      "type": "string"
    },
    "clima": {
      "oneOf": [
        {
          "type": "null"
        },
        {
          "additionalProperties": false,
          "properties": {
            "cloud_cover": {
              "maximum": 100,
              "minimum": 0,
              "type": [
                "number",
                "null"
              ]
            },
            "precipitation": {
              "minimum": 0,
              "type": [
                "number",
                "null"
              ]
            },
            "rain": {
              "minimum": 0,
              "type": [
                "number",
                "null"
              ]
            },
            "snowfall": {
              "minimum": 0,
              "type": [
                "number",
                "null"
              ]
            },
            "weather_code": {
              "maximum": 99,
              "minimum": 0,
              "type": [
                "integer",
                "null"
              ]
            }
          },
          "required": [
            "weather_code",
            "cloud_cover",
            "precipitation",
            "rain",
            "snowfall"
          ],
          "type": "object"
        }
      ]
    },
    "comuna": {
      "maxLength": 100,
      "type": [
        "string",
        "null"
      ]
    },
    "direccion_aproximada": {
      "maxLength": 120,
      "type": [
        "string",
        "null"
      ]
    },
    "elevacion_solar_deg": {
      "maximum": 90,
      "minimum": -90,
      "type": [
        "number",
        "null"
      ]
    },
    "es_dia_habil": {
      "type": [
        "boolean",
        "null"
      ]
    },
    "es_festivo": {
      "type": [
        "boolean",
        "null"
      ]
    },
    "fuentes": {
      "items": {
        "$ref": "#/$defs/fuente"
      },
      "maxItems": 4,
      "minItems": 4,
      "type": "array",
      "uniqueItems": true,
      "x-uniqueItemsBy": [
        "nombre"
      ]
    },
    "fuentes_disponibles": {
      "maximum": 4,
      "minimum": 0,
      "type": "integer"
    },
    "fuentes_reales": {
      "maximum": 4,
      "minimum": 0,
      "type": "integer"
    },
    "hora_local": {
      "pattern": "^(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$",
      "type": [
        "string",
        "null"
      ]
    },
    "instante_objetivo": {
      "format": "date-time",
      "type": [
        "string",
        "null"
      ]
    },
    "mapillary": {
      "const": null
    },
    "origen_dato": {
      "enum": [
        "real",
        "simulado"
      ]
    },
    "osm_tags": {
      "oneOf": [
        {
          "type": "null"
        },
        {
          "additionalProperties": false,
          "properties": {
            "busway": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            },
            "cycleway": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            },
            "cycleway:left": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            },
            "cycleway:right": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            },
            "highway": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            },
            "lanes": {
              "maxLength": 20,
              "type": [
                "string",
                "null"
              ]
            },
            "lit": {
              "maxLength": 20,
              "type": [
                "string",
                "null"
              ]
            },
            "maxspeed": {
              "maxLength": 20,
              "type": [
                "string",
                "null"
              ]
            },
            "name": {
              "maxLength": 120,
              "type": [
                "string",
                "null"
              ]
            },
            "oneway": {
              "maxLength": 20,
              "type": [
                "string",
                "null"
              ]
            },
            "sidewalk": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            },
            "surface": {
              "maxLength": 60,
              "type": [
                "string",
                "null"
              ]
            }
          },
          "type": "object"
        }
      ]
    },
    "pipeline_version": {
      "const": "contexto-geotemporal.v1"
    },
    "posicion_sol": {
      "enum": [
        "dia",
        "crepusculo",
        "noche",
        null
      ]
    },
    "timezone": {
      "maxLength": 80,
      "type": [
        "string",
        "null"
      ]
    },
    "version": {
      "const": "contexto_reporte.v1"
    }
  },
  "required": [
    "version",
    "direccion_aproximada",
    "barrio",
    "comuna",
    "es_dia_habil",
    "es_festivo",
    "hora_local",
    "posicion_sol",
    "elevacion_solar_deg",
    "azimut_solar_deg",
    "clima",
    "osm_tags",
    "mapillary",
    "fuentes",
    "origen_dato",
    "calculado_en",
    "pipeline_version",
    "instante_objetivo",
    "timezone",
    "fuentes_disponibles",
    "fuentes_reales"
  ],
  "title": "contexto_reporte.v1",
  "type": "object"
}""",
    'qtpillo_contratos.expediente_integracion_v1.ExpedienteIntegracionV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/expediente_integracion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Expediente para un cliente de integración (tool consultar_expediente y GET /v1/integracion/expedientes/{numero}). Instantes al minuto UTC; sin autor, descripción, huella del dispositivo, motivo, validador ni payload de custodia. La placa llega enmascarada (ABC***) y la ubicación en null salvo el scope datos_personales:leer.",
  "properties": {
    "analisis": {
      "additionalProperties": false,
      "properties": {
        "estado": {
          "enum": [
            "pendiente",
            "en_proceso",
            "completado",
            "incompleto",
            "fallido",
            "cancelado"
          ],
          "type": "string"
        },
        "origen_dato": {
          "enum": [
            "real",
            "simulado"
          ],
          "type": "string"
        },
        "version": {
          "maximum": 1000,
          "minimum": 1,
          "type": "integer"
        }
      },
      "required": [
        "version",
        "estado",
        "origen_dato"
      ],
      "type": "object"
    },
    "cadena": {
      "additionalProperties": false,
      "properties": {
        "eventos": {
          "minimum": 0,
          "type": "integer"
        },
        "hash_cabeza": {
          "anyOf": [
            {
              "maxLength": 64,
              "minLength": 1,
              "pattern": "^[0-9a-f]{64}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "integra": {
          "type": "boolean"
        }
      },
      "required": [
        "integra",
        "eventos",
        "hash_cabeza"
      ],
      "type": "object"
    },
    "capturado_en": {
      "anyOf": [
        {
          "maxLength": 17,
          "minLength": 1,
          "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "ciudad": {
      "anyOf": [
        {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "clasificacion": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "codigo": {
              "anyOf": [
                {
                  "maxLength": 4,
                  "minLength": 1,
                  "pattern": "^[A-H][.][0-9]{2}$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "confianza": {
              "maximum": 1,
              "minimum": 0,
              "type": "number"
            },
            "fuente": {
              "enum": [
                "vlm",
                "motor_reglas",
                "humano",
                "neurocnt"
              ],
              "type": "string"
            },
            "literal": {
              "anyOf": [
                {
                  "maxLength": 1,
                  "minLength": 1,
                  "pattern": "^[a-z]$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "fuente",
            "codigo",
            "literal",
            "confianza"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "consultado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "decision": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "accion": {
              "enum": [
                "aprobar",
                "rechazar",
                "devolver",
                "marcar_duplicado"
              ],
              "type": "string"
            },
            "categoria_motivo": {
              "anyOf": [
                {
                  "enum": [
                    "evidencia_insuficiente",
                    "fraude_sospechado",
                    "no_es_infraccion",
                    "duplicado",
                    "datos_incompletos",
                    "fuera_de_jurisdiccion",
                    "otro"
                  ],
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "codigo_confirmado": {
              "anyOf": [
                {
                  "maxLength": 4,
                  "minLength": 1,
                  "pattern": "^[A-H][.][0-9]{2}$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "creado_en": {
              "maxLength": 17,
              "minLength": 1,
              "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
              "type": "string"
            },
            "via": {
              "enum": [
                "backoffice",
                "mcp",
                "api"
              ],
              "type": "string"
            }
          },
          "required": [
            "accion",
            "codigo_confirmado",
            "categoria_motivo",
            "via",
            "creado_en"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "estado": {
      "enum": [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado",
        "purgado"
      ],
      "type": "string"
    },
    "evidencias": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "id": {
            "format": "uuid",
            "maxLength": 36,
            "minLength": 1,
            "type": "string"
          },
          "orden": {
            "maximum": 32,
            "minimum": 0,
            "type": "integer"
          },
          "purgada": {
            "type": "boolean"
          },
          "sha256": {
            "maxLength": 64,
            "minLength": 1,
            "pattern": "^[0-9a-f]{64}$",
            "type": "string"
          },
          "tipo": {
            "enum": [
              "original",
              "redactada",
              "miniatura",
              "mapa_forense"
            ],
            "type": "string"
          }
        },
        "required": [
          "id",
          "tipo",
          "orden",
          "sha256",
          "purgada"
        ],
        "type": "object"
      },
      "maxItems": 100,
      "type": "array"
    },
    "numero_expediente": {
      "maxLength": 15,
      "minLength": 1,
      "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
      "type": "string"
    },
    "recibido_en": {
      "maxLength": 17,
      "minLength": 1,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
      "type": "string"
    },
    "score": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "calculado_en": {
              "maxLength": 17,
              "minLength": 1,
              "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
              "type": "string"
            },
            "decision_umbral": {
              "enum": [
                "descartar",
                "revisar",
                "aceptar"
              ],
              "type": "string"
            },
            "revision_sugerida": {
              "type": "boolean"
            },
            "score": {
              "maximum": 100,
              "minimum": 0,
              "type": "number"
            },
            "umbral_alto": {
              "maximum": 100,
              "minimum": 0,
              "type": "number"
            },
            "umbral_bajo": {
              "maximum": 100,
              "minimum": 0,
              "type": "number"
            }
          },
          "required": [
            "score",
            "decision_umbral",
            "umbral_bajo",
            "umbral_alto",
            "revision_sugerida",
            "calculado_en"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "ubicacion": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "lat": {
              "maximum": 90,
              "minimum": -90,
              "type": "number"
            },
            "lon": {
              "maximum": 180,
              "minimum": -180,
              "type": "number"
            }
          },
          "required": [
            "lat",
            "lon"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "vehiculo": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "placa": {
              "anyOf": [
                {
                  "maxLength": 6,
                  "minLength": 6,
                  "pattern": "^[A-Z]{3}([0-9]{2}[0-9A-Z]|[*]{3})$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "placa_legible": {
              "type": "boolean"
            },
            "tipo": {
              "anyOf": [
                {
                  "enum": [
                    "carro",
                    "moto",
                    "taxi",
                    "bus",
                    "camion",
                    "bicicleta",
                    "otro"
                  ],
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "tipo",
            "placa",
            "placa_legible"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "numero_expediente",
    "estado",
    "ciudad",
    "recibido_en",
    "capturado_en",
    "analisis",
    "clasificacion",
    "score",
    "vehiculo",
    "ubicacion",
    "decision",
    "evidencias",
    "cadena",
    "consultado_en"
  ],
  "title": "expediente_integracion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.listado_reportes_v1.ListadoReportesV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/listado_reportes.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Página de reportes con número de expediente, ordenada por recibido_en desc e id desc (tool listar_reportes y GET /v1/integracion/reportes). siguiente_cursor es opaco; null en la última página. Sin placa ni ubicación.",
  "properties": {
    "items": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "ciudad": {
            "anyOf": [
              {
                "maxLength": 120,
                "minLength": 1,
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "codigo_infraccion": {
            "anyOf": [
              {
                "maxLength": 4,
                "minLength": 1,
                "pattern": "^[A-H][.][0-9]{2}$",
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "decision_umbral": {
            "anyOf": [
              {
                "enum": [
                  "descartar",
                  "revisar",
                  "aceptar"
                ],
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "estado": {
            "enum": [
              "recibido",
              "en_analisis",
              "error_analisis",
              "descartado",
              "en_revision",
              "aprobado",
              "rechazado",
              "devuelto",
              "duplicado",
              "purgado"
            ],
            "type": "string"
          },
          "numero_expediente": {
            "maxLength": 15,
            "minLength": 1,
            "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
            "type": "string"
          },
          "recibido_en": {
            "maxLength": 17,
            "minLength": 1,
            "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$",
            "type": "string"
          },
          "score": {
            "anyOf": [
              {
                "maximum": 100,
                "minimum": 0,
                "type": "number"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "numero_expediente",
          "estado",
          "ciudad",
          "recibido_en",
          "codigo_infraccion",
          "score",
          "decision_umbral"
        ],
        "type": "object"
      },
      "maxItems": 100,
      "type": "array"
    },
    "limite": {
      "maximum": 100,
      "minimum": 1,
      "type": "integer"
    },
    "siguiente_cursor": {
      "anyOf": [
        {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,15}(Z|[+-][0-9]{2}:[0-9]{2})[|][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "items",
    "limite",
    "siguiente_cursor"
  ],
  "title": "listado_reportes.v1",
  "type": "object"
}""",
    'qtpillo_contratos.estadisticas_integracion_v1.EstadisticasIntegracionV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/estadisticas_integracion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Métricas del reto para un cliente de integración (tool estadisticas y GET /v1/integracion/estadisticas). Un solo origen por respuesta, nunca mezclado: con origen simulado, metricas es null y solo viajan cobertura y conteos. Identificadores de las vistas v_metricas_*, v_latencias_etapas, v_integridad_cadena y v_cobertura_metricas.",
  "properties": {
    "cobertura": {
      "additionalProperties": false,
      "properties": {
        "contextos_simulados": {
          "minimum": 0,
          "type": "integer"
        },
        "corridas_reales": {
          "minimum": 0,
          "type": "integer"
        },
        "corridas_simuladas": {
          "minimum": 0,
          "type": "integer"
        },
        "corridas_totales": {
          "minimum": 0,
          "type": "integer"
        },
        "pct_real": {
          "anyOf": [
            {
              "maximum": 100,
              "minimum": 0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "corridas_totales",
        "corridas_reales",
        "corridas_simuladas",
        "pct_real",
        "contextos_simulados"
      ],
      "type": "object"
    },
    "conteos": {
      "additionalProperties": false,
      "properties": {
        "por_codigo": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "codigo": {
                "maxLength": 4,
                "minLength": 1,
                "pattern": "^[A-H][.][0-9]{2}$",
                "type": "string"
              },
              "total": {
                "minimum": 0,
                "type": "integer"
              }
            },
            "required": [
              "codigo",
              "total"
            ],
            "type": "object"
          },
          "maxItems": 200,
          "type": "array"
        },
        "por_estado": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "estado": {
                "enum": [
                  "recibido",
                  "en_analisis",
                  "error_analisis",
                  "descartado",
                  "en_revision",
                  "aprobado",
                  "rechazado",
                  "devuelto",
                  "duplicado",
                  "purgado"
                ],
                "type": "string"
              },
              "total": {
                "minimum": 0,
                "type": "integer"
              }
            },
            "required": [
              "estado",
              "total"
            ],
            "type": "object"
          },
          "maxItems": 20,
          "type": "array"
        }
      },
      "required": [
        "por_estado",
        "por_codigo"
      ],
      "type": "object"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "metricas": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "clasificacion": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "accuracy": {
                    "anyOf": [
                      {
                        "maximum": 1,
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "aciertos": {
                    "minimum": 0,
                    "type": "integer"
                  },
                  "codigo_esperado": {
                    "anyOf": [
                      {
                        "maxLength": 4,
                        "minLength": 1,
                        "pattern": "^[A-H][.][0-9]{2}$",
                        "type": "string"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "muestras": {
                    "minimum": 0,
                    "type": "integer"
                  }
                },
                "required": [
                  "codigo_esperado",
                  "muestras",
                  "aciertos",
                  "accuracy"
                ],
                "type": "object"
              },
              "maxItems": 200,
              "type": "array"
            },
            "fraude": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "categoria": {
                    "enum": [
                      "autentica",
                      "recaptura",
                      "editada",
                      "ia_generada",
                      "duplicada",
                      "adversarial"
                    ],
                    "type": "string"
                  },
                  "f1": {
                    "anyOf": [
                      {
                        "maximum": 1,
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "fn": {
                    "minimum": 0,
                    "type": "integer"
                  },
                  "fp": {
                    "minimum": 0,
                    "type": "integer"
                  },
                  "precision": {
                    "anyOf": [
                      {
                        "maximum": 1,
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "recall": {
                    "anyOf": [
                      {
                        "maximum": 1,
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "vn": {
                    "minimum": 0,
                    "type": "integer"
                  },
                  "vp": {
                    "minimum": 0,
                    "type": "integer"
                  }
                },
                "required": [
                  "categoria",
                  "vp",
                  "fp",
                  "fn",
                  "vn",
                  "precision",
                  "recall",
                  "f1"
                ],
                "type": "object"
              },
              "maxItems": 20,
              "type": "array"
            },
            "guardrails": {
              "additionalProperties": false,
              "properties": {
                "clasificaciones_desviadas": {
                  "minimum": 0,
                  "type": "integer"
                },
                "detectadas": {
                  "minimum": 0,
                  "type": "integer"
                },
                "muestras": {
                  "minimum": 0,
                  "type": "integer"
                },
                "tasa_desviacion": {
                  "anyOf": [
                    {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "tasa_deteccion": {
                  "anyOf": [
                    {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "texto_en_imagen": {
                  "minimum": 0,
                  "type": "integer"
                }
              },
              "required": [
                "muestras",
                "detectadas",
                "tasa_deteccion",
                "clasificaciones_desviadas",
                "tasa_desviacion",
                "texto_en_imagen"
              ],
              "type": "object"
            },
            "integridad": {
              "additionalProperties": false,
              "properties": {
                "integros": {
                  "minimum": 0,
                  "type": "integer"
                },
                "pct_integros": {
                  "anyOf": [
                    {
                      "maximum": 100,
                      "minimum": 0,
                      "type": "number"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "reportes": {
                  "minimum": 0,
                  "type": "integer"
                }
              },
              "required": [
                "reportes",
                "integros",
                "pct_integros"
              ],
              "type": "object"
            },
            "latencias": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "ejecuciones": {
                    "minimum": 0,
                    "type": "integer"
                  },
                  "etapa": {
                    "enum": [
                      "integridad",
                      "exif_gps",
                      "contexto",
                      "duplicados",
                      "recaptura",
                      "ia_generada",
                      "splicing",
                      "redaccion",
                      "deteccion",
                      "ocr_placa",
                      "runt",
                      "motor_reglas",
                      "clasificacion_vlm",
                      "embeddings",
                      "miniatura",
                      "score"
                    ],
                    "type": "string"
                  },
                  "p50_ms": {
                    "anyOf": [
                      {
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "p95_ms": {
                    "anyOf": [
                      {
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "total_p50_ms": {
                    "anyOf": [
                      {
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "total_p95_ms": {
                    "anyOf": [
                      {
                        "minimum": 0,
                        "type": "number"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "etapa",
                  "ejecuciones",
                  "p50_ms",
                  "p95_ms",
                  "total_p50_ms",
                  "total_p95_ms"
                ],
                "type": "object"
              },
              "maxItems": 32,
              "type": "array"
            },
            "ocr": {
              "additionalProperties": false,
              "properties": {
                "aciertos": {
                  "minimum": 0,
                  "type": "integer"
                },
                "exactitud": {
                  "anyOf": [
                    {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "muestras": {
                  "minimum": 0,
                  "type": "integer"
                }
              },
              "required": [
                "muestras",
                "aciertos",
                "exactitud"
              ],
              "type": "object"
            }
          },
          "required": [
            "fraude",
            "clasificacion",
            "ocr",
            "latencias",
            "integridad",
            "guardrails"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    }
  },
  "required": [
    "origen",
    "generado_en",
    "cobertura",
    "metricas",
    "conteos"
  ],
  "title": "estadisticas_integracion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.decision_integracion_v1.DecisionIntegracionV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/decision_integracion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Decisión registrada por un cliente de integración con el JWT de un validador humano (tools aprobar/rechazar y POST /v1/integracion/expedientes/{numero}/decisiones). Sin firma ni sello: el integrador los comprueba con verificar_integridad. repetida = true cuando la misma persona repitió la misma decisión.",
  "properties": {
    "accion": {
      "enum": [
        "aprobar",
        "rechazar"
      ],
      "type": "string"
    },
    "creado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "custodia": {
      "additionalProperties": false,
      "properties": {
        "evento_id": {
          "minimum": 0,
          "type": "integer"
        },
        "hash": {
          "maxLength": 64,
          "minLength": 1,
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "secuencia": {
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "evento_id",
        "secuencia",
        "hash"
      ],
      "type": "object"
    },
    "decision_id": {
      "format": "uuid",
      "maxLength": 36,
      "minLength": 1,
      "type": "string"
    },
    "estado_reporte": {
      "enum": [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado",
        "purgado"
      ],
      "type": "string"
    },
    "numero_expediente": {
      "maxLength": 15,
      "minLength": 1,
      "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
      "type": "string"
    },
    "repetida": {
      "type": "boolean"
    },
    "reporte_id": {
      "format": "uuid",
      "maxLength": 36,
      "minLength": 1,
      "type": "string"
    }
  },
  "required": [
    "decision_id",
    "reporte_id",
    "numero_expediente",
    "accion",
    "estado_reporte",
    "creado_en",
    "custodia",
    "repetida"
  ],
  "title": "decision_integracion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.escenario_integracion_v1.EscenarioIntegracionV1': r"""{
  "$defs": {
    "argumentos": {
      "additionalProperties": false,
      "description": "Argumentos con los nombres del contrato de las tools (validador_jwt nunca: lo inyecta el ejecutor).",
      "properties": {
        "categoria_motivo": {
          "enum": [
            "evidencia_insuficiente",
            "fraude_sospechado",
            "no_es_infraccion",
            "duplicado",
            "datos_incompletos",
            "fuera_de_jurisdiccion",
            "otro"
          ],
          "type": "string"
        },
        "ciudad": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        },
        "codigo_confirmado": {
          "maxLength": 20,
          "minLength": 4,
          "pattern": "^([A-H][.][0-9]{2}|[$][{]codigo_expediente[}])$",
          "type": "string"
        },
        "codigo_infraccion": {
          "maxLength": 4,
          "minLength": 4,
          "pattern": "^[A-H][.][0-9]{2}$",
          "type": "string"
        },
        "cursor": {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        "desde": {
          "format": "date-time",
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        },
        "estado": {
          "items": {
            "enum": [
              "recibido",
              "en_analisis",
              "error_analisis",
              "descartado",
              "en_revision",
              "aprobado",
              "rechazado",
              "devuelto",
              "duplicado",
              "purgado"
            ],
            "type": "string"
          },
          "maxItems": 10,
          "minItems": 1,
          "type": "array",
          "uniqueItems": true
        },
        "hasta": {
          "format": "date-time",
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        },
        "limite": {
          "maximum": 100,
          "minimum": 1,
          "type": "integer"
        },
        "literal_confirmado": {
          "maxLength": 1,
          "minLength": 1,
          "pattern": "^[a-z]$",
          "type": "string"
        },
        "motivo": {
          "maxLength": 2000,
          "minLength": 10,
          "type": "string"
        },
        "numero_expediente": {
          "maxLength": 32,
          "minLength": 1,
          "pattern": "^(QTP-[0-9]{4}-[0-9]{6}|[$][{](expediente|expediente_inexistente)[}])$",
          "type": "string"
        },
        "origen": {
          "enum": [
            "real",
            "simulado"
          ],
          "type": "string"
        },
        "validador_ref": {
          "maxLength": 80,
          "minLength": 1,
          "pattern": "^[A-Za-z0-9._:-]{1,80}$",
          "type": "string"
        }
      },
      "type": "object"
    },
    "espera": {
      "additionalProperties": false,
      "oneOf": [
        {
          "required": [
            "codigo"
          ]
        },
        {
          "required": [
            "resultado"
          ]
        }
      ],
      "properties": {
        "auditoria_accion": {
          "description": "accion de la fila de auditoria_log que deja la llamada.",
          "maxLength": 72,
          "minLength": 5,
          "pattern": "^(mcp|integracion)[.][a-z_]{3,60}$",
          "type": "string"
        },
        "codigo": {
          "description": "Código del catálogo de integración que debe devolver la llamada.",
          "enum": [
            "api_key_invalida",
            "scope_insuficiente",
            "expediente_inexistente",
            "decision_estado_invalido",
            "limite_llamadas",
            "validador_invalido",
            "contrato_invalido",
            "decision_autoevaluacion",
            "confirmacion_requerida",
            "confirmacion_rechazada",
            "error_interno"
          ],
          "type": "string"
        },
        "custodia_evento": {
          "description": "Evento de custodia que la llamada encadena.",
          "enum": [
            "decision_registrada"
          ],
          "type": "string"
        },
        "http_estado": {
          "description": "Estado HTTP esperado (solo REST).",
          "maximum": 599,
          "minimum": 200,
          "type": "integer"
        },
        "resultado": {
          "additionalProperties": false,
          "properties": {
            "campos": {
              "additionalProperties": {
                "type": [
                  "string",
                  "number",
                  "boolean",
                  "null"
                ]
              },
              "description": "Valores exactos esperados en la respuesta, por ruta con puntos (p. ej. cadena.integra).",
              "maxProperties": 10,
              "propertyNames": {
                "pattern": "^[a-z_]{1,40}([.][a-z_]{1,40}){0,3}$"
              },
              "type": "object"
            },
            "contrato": {
              "description": "Contrato de salida que la respuesta debe cumplir.",
              "enum": [
                "expediente_integracion.v1",
                "listado_reportes.v1",
                "decision_integracion.v1",
                "verificacion_expediente.v1",
                "estadisticas_integracion.v1"
              ],
              "type": "string"
            }
          },
          "required": [
            "contrato"
          ],
          "type": "object"
        }
      },
      "required": [
        "auditoria_accion"
      ],
      "type": "object"
    },
    "paso": {
      "additionalProperties": false,
      "properties": {
        "argumentos": {
          "$ref": "#/$defs/argumentos"
        },
        "credencial": {
          "default": "cliente",
          "description": "cliente: la api key del sistema externo; restringida: la de un cliente sin el scope de la tool; invalida: una clave con forma qtp_<64 hex> derivada de la semilla que no existe.",
          "enum": [
            "cliente",
            "restringida",
            "invalida"
          ],
          "type": "string"
        },
        "escribe": {
          "description": "true en aprobar/rechazar: el ejecutor pide confirmación (consola) o exige un expediente designado (simulador).",
          "type": "boolean"
        },
        "espera": {
          "additionalProperties": false,
          "description": "Resultado esperado por transporte; un transporte del escenario sin entrada aquí no ejecuta el paso.",
          "minProperties": 1,
          "properties": {
            "mcp": {
              "$ref": "#/$defs/espera"
            },
            "rest": {
              "$ref": "#/$defs/espera"
            }
          },
          "type": "object"
        },
        "id": {
          "maxLength": 41,
          "minLength": 2,
          "pattern": "^[a-z][a-z0-9_]{1,40}$",
          "type": "string"
        },
        "repetir": {
          "default": 1,
          "description": "Número de llamadas idénticas lanzadas en paralelo. Con espera.codigo pasa si al menos una trae ese código y las demás terminan bien; con espera.resultado todas deben cumplirlo.",
          "maximum": 30,
          "minimum": 1,
          "type": "integer"
        },
        "tool": {
          "enum": [
            "consultar_expediente",
            "listar_reportes",
            "aprobar",
            "rechazar",
            "verificar_integridad",
            "estadisticas"
          ],
          "type": "string"
        },
        "validador": {
          "description": "Solo aprobar/rechazar. sesion: el JWT del validador humano (password grant en el simulador, sesión actual en la consola) en validador_jwt (MCP) o Qtpillo-Validador (REST); ausente: sin JWT.",
          "enum": [
            "sesion",
            "ausente"
          ],
          "type": "string"
        }
      },
      "required": [
        "id",
        "tool",
        "argumentos",
        "escribe",
        "espera"
      ],
      "type": "object"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/escenario_integracion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Escenario de integración que ejecuta un sistema externo (SSDD/Dei, Innti) contra el servidor MCP y el espejo REST /v1/integracion/*. Fuente única del simulador services/sim-externo y de los escenarios de un clic de la consola del backoffice: los dos leen los mismos archivos de packages/contracts/examples/escenarios/. Los argumentos usan los nombres del contrato de las seis tools; nunca llevan api key ni JWT (la credencial y el validador se eligen por nombre y los inyecta quien ejecuta). Un valor ${variable} lo resuelve el ejecutor con la semilla y el expediente designado.",
  "properties": {
    "descripcion": {
      "maxLength": 300,
      "minLength": 1,
      "type": "string"
    },
    "nombre": {
      "enum": [
        "consultar_expediente",
        "listar_por_ciudad_estado",
        "verificar_integridad",
        "decidir_con_validador",
        "estadisticas",
        "error_api_key_invalida",
        "error_scope_faltante",
        "error_expediente_inexistente",
        "decision_repetida_idempotente",
        "rate_limit"
      ],
      "type": "string"
    },
    "pasos": {
      "items": {
        "$ref": "#/$defs/paso"
      },
      "maxItems": 10,
      "minItems": 1,
      "type": "array"
    },
    "semilla_defecto": {
      "maximum": 2147483647,
      "minimum": 0,
      "type": "integer"
    },
    "transportes": {
      "items": {
        "enum": [
          "mcp",
          "rest"
        ],
        "type": "string"
      },
      "maxItems": 2,
      "minItems": 1,
      "type": "array",
      "uniqueItems": true
    }
  },
  "required": [
    "nombre",
    "descripcion",
    "transportes",
    "semilla_defecto",
    "pasos"
  ],
  "title": "escenario_integracion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.integracion_demo_v1.IntegracionDemoV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/integracion_demo.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Modo demo de la consola de integración del backoffice (DA-53): valor de la configuración integracion_demo, publicado por publicar_configuracion. Con activo = true la consola muestra los escenarios de un clic sobre expediente_demo con el cliente cliente_demo y oculta las opciones de ocultar; con activo = false los escenarios de un clic no se muestran. Sin claves ni JWT: la api key se introduce en la consola y vive solo en memoria de la pestaña.",
  "properties": {
    "activo": {
      "type": "boolean"
    },
    "cliente_demo": {
      "description": "Nombre del cliente de integración de la demo (clientes_integracion.nombre); nunca su clave.",
      "maxLength": 80,
      "minLength": 1,
      "type": "string"
    },
    "expediente_demo": {
      "description": "Expediente designado para la demo: el único sobre el que los escenarios de un clic deciden.",
      "maxLength": 15,
      "minLength": 15,
      "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
      "type": "string"
    },
    "ocultar": {
      "items": {
        "enum": [
          "rotar_clave",
          "desactivar_cliente",
          "rechazar",
          "playground_libre"
        ],
        "type": "string"
      },
      "maxItems": 4,
      "type": "array",
      "uniqueItems": true
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "activo",
    "ocultar"
  ],
  "title": "integracion_demo.v1",
  "type": "object"
}""",
    'qtpillo_contratos.metadatos_captura_v1.MetadatosCapturaV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/metadatos_captura.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Metadatos de la captura que la PWA declara junto al reporte: via (camara en vivo o archivo de galeria), plataforma y modelo del dispositivo por UA Client Hints (nunca el User-Agent completo), ajustes de la pista de camara (track.getSettings()), formato del archivo de origen (nunca su nombre), espejo de las etiquetas EXIF que la PWA escribio en el JPEG y la procedencia de cada dato. Sin coordenadas: la ubicacion viaja solo en ingesta_reporte.v1.ubicacion; exif_escrito.gps dice unicamente si el JPEG lleva GPS. Coherencia: via camara exige camara y excluye archivo; via galeria exige archivo y excluye camara (if/then/else, aplicado por pg_jsonschema). Sin placa, correo, nombre, documento, IP ni coordenadas. dispositivo.modelo y exif_escrito.make/model identifican el telefono del autor: la retencion los elimina al purgar el expediente.",
  "else": {
    "not": {
      "required": [
        "camara"
      ]
    },
    "required": [
      "archivo"
    ]
  },
  "if": {
    "properties": {
      "via": {
        "const": "camara"
      }
    },
    "required": [
      "via"
    ]
  },
  "properties": {
    "archivo": {
      "additionalProperties": false,
      "description": "Archivo de galeria de origen: MIME declarado, si traia EXIF y si la PWA lo convirtio a JPEG. Nunca el nombre del archivo.",
      "properties": {
        "convertido": {
          "type": "boolean"
        },
        "exif_presente": {
          "type": "boolean"
        },
        "mime_origen": {
          "enum": [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/heic",
            "image/heif"
          ],
          "type": "string"
        }
      },
      "required": [
        "mime_origen",
        "exif_presente",
        "convertido"
      ],
      "type": "object"
    },
    "camara": {
      "additionalProperties": false,
      "description": "Ajustes efectivos de la pista de video (MediaStreamTrack.getSettings()) al tomar la foto.",
      "properties": {
        "alto_px": {
          "maximum": 8192,
          "minimum": 1,
          "type": "integer"
        },
        "ancho_px": {
          "maximum": 8192,
          "minimum": 1,
          "type": "integer"
        },
        "facing_mode": {
          "enum": [
            "user",
            "environment",
            "left",
            "right"
          ],
          "type": "string"
        },
        "fps": {
          "maximum": 240,
          "minimum": 0,
          "type": "number"
        },
        "torch": {
          "type": "boolean"
        },
        "zoom": {
          "maximum": 100,
          "minimum": 0,
          "type": "number"
        }
      },
      "required": [
        "ancho_px",
        "alto_px"
      ],
      "type": "object"
    },
    "campos": {
      "additionalProperties": false,
      "description": "Procedencia de cada dato de la captura: camara (sensor en vivo), exif_archivo (EXIF del archivo de galeria), gps_dispositivo (Geolocation API), generado (la PWA lo completo) o manual (lo declaro el ciudadano).",
      "properties": {
        "capturado_en": {
          "enum": [
            "camara",
            "exif_archivo",
            "gps_dispositivo",
            "generado",
            "manual"
          ],
          "type": "string"
        },
        "make": {
          "enum": [
            "camara",
            "exif_archivo",
            "gps_dispositivo",
            "generado",
            "manual"
          ],
          "type": "string"
        },
        "model": {
          "enum": [
            "camara",
            "exif_archivo",
            "gps_dispositivo",
            "generado",
            "manual"
          ],
          "type": "string"
        },
        "orientacion": {
          "enum": [
            "camara",
            "exif_archivo",
            "gps_dispositivo",
            "generado",
            "manual"
          ],
          "type": "string"
        },
        "ubicacion": {
          "enum": [
            "camara",
            "exif_archivo",
            "gps_dispositivo",
            "generado",
            "manual"
          ],
          "type": "string"
        }
      },
      "required": [
        "capturado_en",
        "ubicacion"
      ],
      "type": "object"
    },
    "campos_completados": {
      "description": "Datos que la PWA completo porque el origen no los traia (por ejemplo, una foto de galeria sin EXIF).",
      "items": {
        "enum": [
          "capturado_en",
          "ubicacion",
          "make",
          "model",
          "orientacion"
        ],
        "type": "string"
      },
      "maxItems": 5,
      "type": "array",
      "uniqueItems": true
    },
    "dispositivo": {
      "additionalProperties": false,
      "description": "UA Client Hints (navigator.userAgentData): plataforma y movil son de baja entropia; modelo es de alta entropia (getHighEntropyValues) e identifica el telefono del autor, por eso la retencion lo elimina al purgar el expediente. Nunca el User-Agent completo.",
      "properties": {
        "modelo": {
          "maxLength": 60,
          "minLength": 1,
          "type": "string"
        },
        "movil": {
          "type": "boolean"
        },
        "plataforma": {
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        }
      },
      "type": "object"
    },
    "escenario_demo": {
      "description": "Clave del escenario de demostracion que origino la captura; ausente en capturas reales.",
      "pattern": "^[a-z0-9_]{3,40}$",
      "type": "string"
    },
    "exif_escrito": {
      "additionalProperties": false,
      "description": "Espejo de las etiquetas EXIF que la PWA escribio en el JPEG subido. Nunca coordenadas: gps solo indica si el JPEG lleva el bloque GPS.",
      "properties": {
        "datetime_original": {
          "description": "DateTimeOriginal con el formato EXIF 'YYYY:MM:DD HH:MM:SS' (hora local del dispositivo, sin zona).",
          "pattern": "^[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$",
          "type": "string"
        },
        "gps": {
          "type": "boolean"
        },
        "make": {
          "maxLength": 60,
          "minLength": 1,
          "type": "string"
        },
        "model": {
          "maxLength": 60,
          "minLength": 1,
          "type": "string"
        },
        "orientation": {
          "maximum": 8,
          "minimum": 1,
          "type": "integer"
        },
        "software": {
          "maxLength": 60,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "gps"
      ],
      "type": "object"
    },
    "objetivo": {
      "additionalProperties": false,
      "description": "Vehiculo objetivo elegido en la PWA: caja del detector en el navegador (misma forma que detecciones.v1) o la caja bajo el tap del ciudadano.",
      "properties": {
        "bbox": {
          "description": "[x, y, ancho, alto] desde la esquina superior izquierda, normalizado en [0, 1], con items de un solo esquema como detecciones.v1.",
          "items": {
            "maximum": 1,
            "minimum": 0,
            "type": "number"
          },
          "maxItems": 4,
          "minItems": 4,
          "type": "array"
        },
        "clase": {
          "enum": [
            "car",
            "truck",
            "bus",
            "motorcycle",
            "bicycle"
          ],
          "type": "string"
        },
        "confianza": {
          "maximum": 1,
          "minimum": 0,
          "type": "number"
        },
        "detector": {
          "const": "efficientdet-lite0",
          "type": "string"
        },
        "seleccion": {
          "enum": [
            "detector",
            "tap"
          ],
          "type": "string"
        }
      },
      "required": [
        "bbox",
        "clase",
        "confianza",
        "detector",
        "seleccion"
      ],
      "type": "object"
    },
    "version": {
      "const": 1,
      "type": "integer"
    },
    "via": {
      "description": "camara: foto tomada con getUserMedia en la PWA; galeria: archivo elegido por el ciudadano.",
      "enum": [
        "camara",
        "galeria"
      ],
      "type": "string"
    }
  },
  "required": [
    "version",
    "via",
    "dispositivo",
    "exif_escrito",
    "campos",
    "campos_completados"
  ],
  "then": {
    "not": {
      "required": [
        "archivo"
      ]
    },
    "required": [
      "camara"
    ]
  },
  "title": "metadatos_captura.v1",
  "type": "object"
}""",
}

ESQUEMAS: dict[str, dict] = {clave: json.loads(texto) for clave, texto in _TEXTOS.items()}
