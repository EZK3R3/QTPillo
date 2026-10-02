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
    },
    "ya_recibido": {
      "description": "True cuando la base reconocio el material ya registrado como el mismo envio (idempotencia verificada por sha256, no por un 409 a ciegas) y reemite la fila existente; ausente en la creacion.",
      "type": "boolean"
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
    "excluir_fotos_entrenamiento": {
      "description": "Eleccion de la persona en la tarjeta de consentimiento (casilla «Excluir mis fotos del entrenamiento»), estampada en el envio al crearlo. true excluye las fotos del dataset de entrenamiento (el reporte se exporta en el nivel reducido); ausente equivale a false. Llega a public.crear_reporte() como p_excluir_fotos_entrenamiento.",
      "type": "boolean"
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
    'qtpillo_contratos.ingesta_clip_v1.IngestaClipV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/ingesta_clip.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Frontera PWA -> ingesta write-first de un clip de vigilancia con sus 1-3 fotogramas. Extiende ingesta_reporte.v1 sin tocar su contrato: anade el objeto clip (un unico video por envio) que la PWA sube a evidencias-clips-originales/<uid>/<reporte_id>/ con el JWT del ciudadano; las evidencias (1-3 fotos) viajan por la via de siempre (POST /v1/reportes/{id}/originales). Sus claves se corresponden con los argumentos p_* de public.crear_reporte_clip. Sin datos personales: ni placa, ni correo, ni nombre, ni documento, ni IP. Los fotogramas aqui NO estan anonimizados: la anonimizacion pertenece al procesamiento posterior.",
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
    "clip": {
      "additionalProperties": false,
      "description": "El clip original ya subido, un unico video por envio, en el orden de captura. Limites de limites_clip.v1: 33554432 bytes, duracion entre 1 y 23 s, video/mp4 o video/webm. La API recalcula sha256_servidor sobre el objeto subido y confirma que cuelga de <uid>/<reporte_id>/.",
      "properties": {
        "duracion_s": {
          "maximum": 23,
          "minimum": 1,
          "type": "number"
        },
        "hash_cliente": {
          "description": "SHA-256 hex de los bytes subidos, calculado con WebCrypto en la PWA; la base lo compara con sha256_servidor (hash_coincide).",
          "pattern": "^[0-9a-f]{64}$",
          "type": "string"
        },
        "mime": {
          "enum": [
            "video/mp4",
            "video/webm"
          ],
          "type": "string"
        },
        "ruta_storage": {
          "description": "Clave del objeto en evidencias-clips-originales: <uid>/<reporte_id>/<clip_uuid>.<ext>. crear_reporte_clip comprueba que cuelgue de auth.uid()/<reporte_id>/.",
          "maxLength": 120,
          "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(mp4|webm)$",
          "type": "string"
        },
        "tamano_bytes": {
          "maximum": 33554432,
          "minimum": 1,
          "type": "integer"
        }
      },
      "required": [
        "ruta_storage",
        "mime",
        "tamano_bytes",
        "duracion_s",
        "hash_cliente"
      ],
      "type": "object"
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
    "excluir_fotos_entrenamiento": {
      "description": "Eleccion del ciudadano en la tarjeta de consentimiento (casilla «Excluir mis fotos del entrenamiento»), estampada en el envio al crearlo. true excluye del dataset de entrenamiento sus fotos y los fotogramas del clip (el reporte se exporta en el nivel reducido) y es irreversible; ausente equivale a false: las fotos quedan incluidas. Llega a public.crear_reporte_clip() como p_excluir_fotos_entrenamiento.",
      "type": "boolean"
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
    "clip",
    "evidencias"
  ],
  "title": "ingesta_clip.v1",
  "type": "object"
}""",
    'qtpillo_contratos.recibo_clip_original_v1.ReciboClipOriginalV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/recibo_clip_original.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Constancia de los bytes del clip original recibidos por la API en el bucket evidencias-clips-originales; HMAC vigente siete días. Espejo de recibo_original.v1 con los MIME de video y el tope de limites_clip.v1.",
  "properties": {
    "expira_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "mime": {
      "enum": [
        "video/mp4",
        "video/webm"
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
      "description": "Clave del objeto en evidencias-clips-originales: <uid>/<reporte_id>/<clip_uuid>.<ext>. crear_reporte_clip comprueba que cuelgue de auth.uid()/<reporte_id>/.",
      "maxLength": 120,
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(mp4|webm)$",
      "type": "string"
    },
    "sha256_servidor": {
      "maxLength": 64,
      "minLength": 1,
      "pattern": "^[0-9a-f]{64}$",
      "type": "string"
    },
    "tamano_bytes": {
      "maximum": 33554432,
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
  "title": "recibo_clip_original.v1",
  "type": "object"
}""",
    'qtpillo_contratos.limites_clip_v1.LimitesClipV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/limites_clip.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Contrato unico del clip de video. La PWA reduce ANTES de subir: el original es exactamente el archivo subido y su sha256 cubre esos bytes, no una version recomprimida por el servidor. Debe coincidir con el file_size_limit y los MIME del bucket evidencias-clips-originales. No amplia los limites de limites_captura.v1 (fotos), que siguen intactos.",
  "properties": {
    "max_bytes": {
      "maximum": 33554432,
      "minimum": 1,
      "type": "integer"
    },
    "max_duracion_s": {
      "maximum": 23,
      "minimum": 1,
      "type": "integer"
    },
    "mime": {
      "items": {
        "enum": [
          "video/mp4",
          "video/webm"
        ],
        "type": "string"
      },
      "type": "array"
    },
    "min_duracion_s": {
      "maximum": 23,
      "minimum": 1,
      "type": "integer"
    }
  },
  "required": [
    "max_bytes",
    "min_duracion_s",
    "max_duracion_s",
    "mime"
  ],
  "title": "limites_clip.v1",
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
      "description": "Desglose por categoria forense. Una fila con muestras=0 y evaluadas=0 declara un caso no medido; nunca se omite en silencio. edicion_sitio (placa repintada) es categoria propia y no se mezcla con pegado/clonado.",
      "properties": {
        "abstenciones": {
          "$ref": "#/$defs/conteo"
        },
        "categoria": {
          "enum": [
            "autentica",
            "splicing",
            "copy_move",
            "edicion_sitio"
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
    'qtpillo_contratos.aviso_decision_v1.AvisoDecisionV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/aviso_decision.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Aviso saliente de una decisión humana final (aprobado/rechazado/duplicado) hacia el destino configurado. Cinco bloques cerrados que declaran disponibilidad; los opcionales sin valor se omiten (nunca null). Sin motivo libre, validador, propietario, imágenes, ubicación exacta ni RUNT: additionalProperties:false es la barrera contra datos personales.",
  "properties": {
    "decision": {
      "additionalProperties": false,
      "properties": {
        "accion": {
          "enum": [
            "aprobar",
            "rechazar",
            "marcar_duplicado"
          ],
          "type": "string"
        },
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
        "codigo_confirmado": {
          "maxLength": 4,
          "minLength": 1,
          "pattern": "^[A-H][.][0-9]{2}$",
          "type": "string"
        },
        "decidido_en": {
          "format": "date-time",
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "accion",
        "decidido_en"
      ],
      "type": "object"
    },
    "integridad": {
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
        },
        "sello_estado": {
          "enum": [
            "pendiente",
            "confirmado",
            "no_solicitado"
          ],
          "type": "string"
        },
        "sello_id": {
          "format": "uuid",
          "maxLength": 36,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "evento_id",
        "secuencia",
        "hash"
      ],
      "type": "object"
    },
    "recomendacion": {
      "additionalProperties": false,
      "properties": {
        "banda": {
          "enum": [
            "descartar",
            "revisar",
            "aceptar"
          ],
          "type": "string"
        },
        "codigo": {
          "maxLength": 4,
          "minLength": 1,
          "pattern": "^[A-H][.][0-9]{2}$",
          "type": "string"
        },
        "confianza": {
          "maximum": 1,
          "minimum": 0,
          "type": "number"
        },
        "disponible": {
          "enum": [
            "disponible",
            "no_disponible"
          ],
          "type": "string"
        },
        "literal": {
          "maxLength": 200,
          "minLength": 1,
          "type": "string"
        },
        "puntaje": {
          "maximum": 100,
          "minimum": 0,
          "type": "number"
        },
        "sugerencia": {
          "enum": [
            "aprobar",
            "rechazar",
            "devolver",
            "marcar_duplicado"
          ],
          "type": "string"
        }
      },
      "required": [
        "disponible"
      ],
      "type": "object"
    },
    "sobre": {
      "additionalProperties": false,
      "properties": {
        "aviso_id": {
          "format": "uuid",
          "maxLength": 36,
          "minLength": 1,
          "type": "string"
        },
        "decidido_en": {
          "format": "date-time",
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        },
        "estado_notificado": {
          "enum": [
            "aprobado",
            "rechazado",
            "duplicado"
          ],
          "type": "string"
        },
        "numero_expediente": {
          "maxLength": 15,
          "minLength": 1,
          "pattern": "^QTP-[0-9]{4}-[0-9]{6}$",
          "type": "string"
        },
        "version": {
          "const": 1
        }
      },
      "required": [
        "version",
        "aviso_id",
        "numero_expediente",
        "estado_notificado",
        "decidido_en"
      ],
      "type": "object"
    },
    "vehiculo": {
      "additionalProperties": false,
      "properties": {
        "color": {
          "maxLength": 40,
          "minLength": 1,
          "type": "string"
        },
        "disponible": {
          "enum": [
            "disponible",
            "no_disponible"
          ],
          "type": "string"
        },
        "marca": {
          "maxLength": 60,
          "minLength": 1,
          "type": "string"
        },
        "placa": {
          "maxLength": 6,
          "minLength": 6,
          "pattern": "^[A-Z]{3}[0-9]{3}$",
          "type": "string"
        },
        "placa_legible": {
          "type": "boolean"
        },
        "tipo_vehiculo": {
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
        }
      },
      "required": [
        "disponible"
      ],
      "type": "object"
    }
  },
  "required": [
    "sobre",
    "recomendacion",
    "decision",
    "vehiculo",
    "integridad"
  ],
  "title": "aviso_decision.v1",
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
    'qtpillo_contratos.metricas_operacion_v1.MetricasOperacionV1': r"""{
  "$defs": {
    "conteo": {
      "minimum": 0,
      "type": "integer"
    },
    "dia": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    },
    "por_estado": {
      "additionalProperties": false,
      "description": "Reportes por estado actual (enum estado_reporte); cada estado presente, con 0 si no hay.",
      "properties": {
        "aprobado": {
          "$ref": "#/$defs/conteo"
        },
        "descartado": {
          "$ref": "#/$defs/conteo"
        },
        "devuelto": {
          "$ref": "#/$defs/conteo"
        },
        "duplicado": {
          "$ref": "#/$defs/conteo"
        },
        "en_analisis": {
          "$ref": "#/$defs/conteo"
        },
        "en_revision": {
          "$ref": "#/$defs/conteo"
        },
        "error_analisis": {
          "$ref": "#/$defs/conteo"
        },
        "purgado": {
          "$ref": "#/$defs/conteo"
        },
        "rechazado": {
          "$ref": "#/$defs/conteo"
        },
        "recibido": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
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
      "type": "object"
    },
    "segundos": {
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
    "tiempo": {
      "additionalProperties": false,
      "description": "p50_s y p95_s en segundos, null cuando n es 0; n es el número de pares medidos.",
      "properties": {
        "n": {
          "$ref": "#/$defs/conteo"
        },
        "p50_s": {
          "$ref": "#/$defs/segundos"
        },
        "p95_s": {
          "$ref": "#/$defs/segundos"
        }
      },
      "required": [
        "p50_s",
        "p95_s",
        "n"
      ],
      "type": "object"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/metricas_operacion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Métricas de operación del piloto para la pestaña Operación de /backoffice/metricas: salida de public.metricas_operacion(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado (DA-12): el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en sin_origen. Salvo cola, cada cifra se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días y horas en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Solo conteos, percentiles y códigos de catálogo: sin identificadores de reportes ni datos personales.",
  "properties": {
    "bandas_decision": {
      "description": "Cruce de la banda del score vigente (decision_umbral; sin_score si no hay) con la acción de la última decisión humana (sin_decision si no hay). Sin repetir el par; un par ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "accion": {
            "enum": [
              "aprobar",
              "rechazar",
              "devolver",
              "marcar_duplicado",
              "sin_decision"
            ],
            "type": "string"
          },
          "banda": {
            "enum": [
              "descartar",
              "revisar",
              "aceptar",
              "sin_score"
            ],
            "type": "string"
          },
          "n": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "banda",
          "accion",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 20,
      "type": "array"
    },
    "ciudad_id": {
      "anyOf": [
        {
          "maxLength": 5,
          "minLength": 5,
          "pattern": "^[0-9]{5}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Código DANE de la ciudad filtrada; null sin filtro."
    },
    "cola": {
      "additionalProperties": false,
      "description": "Estado actual de la cola (tabla analisis) del consumidor que produce el origen: worker para real, simulador para simulado. No depende del rango ni de la ciudad. mas_antigua_s: segundos desde creado_en de la corrida pendiente más antigua; null sin pendientes.",
      "properties": {
        "consumidor": {
          "enum": [
            "worker",
            "simulador"
          ],
          "type": "string"
        },
        "en_proceso": {
          "$ref": "#/$defs/conteo"
        },
        "mas_antigua_s": {
          "$ref": "#/$defs/segundos"
        },
        "pendientes": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "consumidor",
        "pendientes",
        "en_proceso",
        "mas_antigua_s"
      ],
      "type": "object"
    },
    "concordancia": {
      "additionalProperties": false,
      "description": "Aprobaciones del rango según el código de la clasificación de IA que la decisión tuvo a la vista (decisiones.clasificacion_ia_id) frente al código confirmado por la persona: n = coincide + corregido + sin_propuesta.",
      "properties": {
        "coincide": {
          "$ref": "#/$defs/conteo"
        },
        "corregido": {
          "$ref": "#/$defs/conteo"
        },
        "n": {
          "$ref": "#/$defs/conteo"
        },
        "sin_propuesta": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "n",
        "coincide",
        "corregido",
        "sin_propuesta"
      ],
      "type": "object"
    },
    "custodia": {
      "additionalProperties": false,
      "description": "sellos: sellos de tiempo (sellos_tiempo) de los reportes del rango por estado; firmas: eventos decision_registrada firmados con Ed25519 o pendientes de firma.",
      "properties": {
        "firmas": {
          "additionalProperties": false,
          "properties": {
            "firmadas": {
              "$ref": "#/$defs/conteo"
            },
            "pendientes": {
              "$ref": "#/$defs/conteo"
            }
          },
          "required": [
            "firmadas",
            "pendientes"
          ],
          "type": "object"
        },
        "sellos": {
          "additionalProperties": false,
          "properties": {
            "confirmado": {
              "$ref": "#/$defs/conteo"
            },
            "fallido": {
              "$ref": "#/$defs/conteo"
            },
            "pendiente": {
              "$ref": "#/$defs/conteo"
            }
          },
          "required": [
            "pendiente",
            "confirmado",
            "fallido"
          ],
          "type": "object"
        }
      },
      "required": [
        "sellos",
        "firmas"
      ],
      "type": "object"
    },
    "desde": {
      "$ref": "#/$defs/dia"
    },
    "embudo": {
      "additionalProperties": false,
      "description": "Recorrido de los reportes del rango: recibidos; analizados (análisis vigente terminado); y, por estado actual, en_revision (esperan una decisión humana), aprobados, rechazados, devueltos, descartados (No verificable, automático), duplicados y error_analisis.",
      "properties": {
        "analizados": {
          "$ref": "#/$defs/conteo"
        },
        "aprobados": {
          "$ref": "#/$defs/conteo"
        },
        "descartados": {
          "$ref": "#/$defs/conteo"
        },
        "devueltos": {
          "$ref": "#/$defs/conteo"
        },
        "duplicados": {
          "$ref": "#/$defs/conteo"
        },
        "en_revision": {
          "$ref": "#/$defs/conteo"
        },
        "error_analisis": {
          "$ref": "#/$defs/conteo"
        },
        "rechazados": {
          "$ref": "#/$defs/conteo"
        },
        "recibidos": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "recibidos",
        "analizados",
        "en_revision",
        "aprobados",
        "rechazados",
        "devueltos",
        "descartados",
        "duplicados",
        "error_analisis"
      ],
      "type": "object"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "hasta": {
      "$ref": "#/$defs/dia"
    },
    "integridad": {
      "additionalProperties": false,
      "description": "Expedientes del rango con la cadena de custodia verificada por verificar_cadena() y cuántos resultaron íntegros (integros no supera expedientes).",
      "properties": {
        "expedientes": {
          "$ref": "#/$defs/conteo"
        },
        "integros": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "expedientes",
        "integros"
      ],
      "type": "object"
    },
    "mapa_horario": {
      "description": "Reportes por día de la semana ISO (1 lunes, 7 domingo) y hora (0 a 23) de recibido_en en Bogotá. Sin repetir la celda; una celda ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "dia_semana": {
            "maximum": 7,
            "minimum": 1,
            "type": "integer"
          },
          "hora": {
            "maximum": 23,
            "minimum": 0,
            "type": "integer"
          },
          "n": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "dia_semana",
          "hora",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 168,
      "type": "array"
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    },
    "plataformas": {
      "description": "Reportes por plataforma del dispositivo (metadatos_captura.dispositivo.plataforma agrupada en android, ios, escritorio u otra; desconocida sin ese dato) y vía de captura (reportes.origen_captura). Sin repetir el par; un par ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "n": {
            "$ref": "#/$defs/conteo"
          },
          "plataforma": {
            "enum": [
              "android",
              "ios",
              "escritorio",
              "otra",
              "desconocida"
            ],
            "type": "string"
          },
          "via": {
            "enum": [
              "live",
              "galeria",
              "desconocido"
            ],
            "type": "string"
          }
        },
        "required": [
          "plataforma",
          "via",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 15,
      "type": "array"
    },
    "sin_origen": {
      "additionalProperties": false,
      "description": "Reportes del rango (y de la ciudad) sin score vigente y, por tanto, sin origen: no entran en ninguna otra cifra de la respuesta y son los mismos para real y simulado.",
      "properties": {
        "reportes": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "reportes"
      ],
      "type": "object"
    },
    "tiempos": {
      "additionalProperties": false,
      "description": "Percentiles 50 y 95 en segundos (percentile_cont) y pares medidos: captura_recepcion (capturado_en que declara el dispositivo hasta recibido_en; las diferencias negativas por reloj adelantado no se cuentan), recepcion_analisis (recibido_en hasta finalizado_en del análisis vigente) y recepcion_decision (recibido_en hasta la primera decisión humana).",
      "properties": {
        "captura_recepcion": {
          "$ref": "#/$defs/tiempo"
        },
        "recepcion_analisis": {
          "$ref": "#/$defs/tiempo"
        },
        "recepcion_decision": {
          "$ref": "#/$defs/tiempo"
        }
      },
      "required": [
        "captura_recepcion",
        "recepcion_analisis",
        "recepcion_decision"
      ],
      "type": "object"
    },
    "version": {
      "const": 1,
      "type": "integer"
    },
    "volumen": {
      "description": "Un elemento por día del rango, en orden ascendente, también los días sin reportes: total recibido ese día y su reparto por estado actual.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "dia": {
            "$ref": "#/$defs/dia"
          },
          "por_estado": {
            "$ref": "#/$defs/por_estado"
          },
          "total": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "dia",
          "total",
          "por_estado"
        ],
        "type": "object"
      },
      "maxItems": 366,
      "minItems": 1,
      "type": "array"
    }
  },
  "required": [
    "version",
    "origen",
    "desde",
    "hasta",
    "ciudad_id",
    "generado_en",
    "volumen",
    "embudo",
    "tiempos",
    "cola",
    "bandas_decision",
    "concordancia",
    "mapa_horario",
    "plataformas",
    "integridad",
    "custodia",
    "sin_origen"
  ],
  "title": "metricas_operacion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.estadisticas_publicas_v1.EstadisticasPublicasV1': r"""{
  "$defs": {
    "cifra": {
      "description": "n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.",
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "minimum": 5,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "cifras_periodo": {
      "additionalProperties": false,
      "description": "recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.",
      "properties": {
        "aprobados": {
          "$ref": "#/$defs/cifra"
        },
        "decididos_por_persona": {
          "$ref": "#/$defs/cifra"
        },
        "en_proceso": {
          "$ref": "#/$defs/cifra"
        },
        "no_verificables": {
          "$ref": "#/$defs/cifra"
        },
        "rechazados": {
          "$ref": "#/$defs/cifra"
        },
        "recibidos": {
          "$ref": "#/$defs/cifra"
        }
      },
      "required": [
        "recibidos",
        "en_proceso",
        "decididos_por_persona",
        "aprobados",
        "rechazados",
        "no_verificables"
      ],
      "type": "object"
    },
    "fila_codigo": {
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "codigo": {
              "enum": [
                "C.02",
                "C.03",
                "C.14",
                "C.24",
                "B.03",
                "otros"
              ],
              "type": "string"
            },
            "n": {
              "minimum": 5,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "codigo",
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "codigo": {
              "enum": [
                "C.02",
                "C.03",
                "C.14",
                "C.24",
                "B.03",
                "otros"
              ],
              "type": "string"
            },
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "codigo",
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "fila_mes": {
      "additionalProperties": false,
      "properties": {
        "aprobados": {
          "$ref": "#/$defs/cifra"
        },
        "mes": {
          "maxLength": 7,
          "minLength": 7,
          "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])$",
          "type": "string"
        },
        "recibidos": {
          "$ref": "#/$defs/cifra"
        }
      },
      "required": [
        "mes",
        "recibidos",
        "aprobados"
      ],
      "type": "object"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/estadisticas_publicas.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Instantánea pública de las cifras del piloto (QTPillo en cifras y datos abiertos de /transparencia, resumen de la portada). La calcula public.calcular_estadisticas_publicas() cada hora (pg_cron) y la guarda en public.estadisticas_publicas_instantaneas.datos, cuyo CHECK es copia literal de este esquema expandido; anon y authenticated leen la última con public.estadisticas_publicas(). Solo cuentan los reportes de origen real, con el origen de metricas_operacion.v1 (el origen_dato del análisis de su score vigente, DA-67): los simulados y los que aún no tienen score vigente no se publican. totales cuenta todos esos reportes y ultimos_30_dias los recibidos en los últimos 30 días, ambos por su estado actual (un reporte purgado por la retención cuenta con el estado que tenía al purgarse). Cada cifra es un objeto {n, suprimido}: con menos de k reportes, o cuando la supresión complementaria la oculta porque restando cifras publicadas se podría deducir una celda suprimida, sale con n null y suprimido true. Toda n publicada está redondeada al múltiplo de 5 más cercano y nunca es menor que 5, así que las cifras de una desagregación no tienen por qué sumar su total. Sin score, banda, umbral, motivo, geografía, hora del día ni identificadores.",
  "properties": {
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "integridad": {
      "additionalProperties": false,
      "description": "Expedientes con la cadena de custodia verificada (verificar_cadena()) y cuántos resultaron íntegros.",
      "properties": {
        "expedientes": {
          "$ref": "#/$defs/cifra"
        },
        "integros": {
          "$ref": "#/$defs/cifra"
        }
      },
      "required": [
        "expedientes",
        "integros"
      ],
      "type": "object"
    },
    "k": {
      "description": "Mínimo de reportes para publicar una cifra: greatest(5, k_minimo) con k_minimo de la configuración mapa_calor (mapa_calor.v1), redondeado hacia arriba a múltiplo de 5 para que el redondeo de las cifras nunca revele un valor exacto.",
      "maximum": 100,
      "minimum": 5,
      "type": "integer"
    },
    "mediana_horas_decision_90d": {
      "anyOf": [
        {
          "minimum": 0,
          "type": "number"
        },
        {
          "type": "null"
        }
      ],
      "description": "Mediana, en horas, entre la recepción y la primera decisión humana de los reportes decididos por una persona en los últimos 90 días; null cuando fueron menos de k."
    },
    "por_codigo": {
      "description": "Reportes aprobados por código de infracción confirmado (Res. 3027/2010); otros agrupa los códigos fuera de la lista. Sin repetir código.",
      "items": {
        "$ref": "#/$defs/fila_codigo"
      },
      "maxItems": 6,
      "type": "array"
    },
    "por_mes": {
      "description": "Hasta seis meses calendario de Bogotá, en orden ascendente y sin repetir: reportes recibidos en el mes y cuántos de ellos están aprobados.",
      "items": {
        "$ref": "#/$defs/fila_mes"
      },
      "maxItems": 6,
      "type": "array"
    },
    "totales": {
      "$ref": "#/$defs/cifras_periodo"
    },
    "ultimos_30_dias": {
      "$ref": "#/$defs/cifras_periodo"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "generado_en",
    "k",
    "totales",
    "ultimos_30_dias",
    "mediana_horas_decision_90d",
    "integridad",
    "por_codigo",
    "por_mes"
  ],
  "title": "estadisticas_publicas.v1",
  "type": "object"
}""",
    'qtpillo_contratos.eventos_uso_v1.EventosUsoV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/eventos_uso.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Lote de medición de uso que la interfaz ciudadana envía a public.registrar_eventos_uso(jsonb) con la clave anon y sin el JWT de la persona, solo si la persona permitió la medición (DA-65). Una visita es una carga de la app: visita_id es aleatorio por carga y no se guarda en el dispositivo. Sin IP, User-Agent, identificadores de reporte, expediente o persona, coordenadas ni texto libre: ruta es el patrón de una lista cerrada (los parámetros quedan como :id y :expediente; una ruta fuera de la lista es otra) y un error es un código de la interfaz. Cada evento lleva exactamente los campos de su tipo (oneOf de objetos cerrados, sin $ref: la base usa este archivo como literal de json_matches_schema). La base fija recibido_en, repite en plpgsql la coherencia por tipo (vital con metrica y valor, error con codigo, captura con paso, accesibilidad con preferencia, verificacion con resultado) y descarta sin error lo que supera los topes diario y por visita.",
  "properties": {
    "cliente_version": {
      "description": "qtpillo-pwa/<versión de package.json>, el mismo valor que cliente_version de la ingesta.",
      "maxLength": 40,
      "minLength": 13,
      "pattern": "^qtpillo-pwa/[0-9A-Za-z.+-]{1,28}$",
      "type": "string"
    },
    "contexto": {
      "additionalProperties": false,
      "description": "Contexto grueso de la visita, común a todos los eventos del lote. superficie: build de la interfaz ciudadana (el backoffice no se mide); plataforma: por navigator.userAgentData.platform o el User-Agent grueso, nunca el User-Agent completo; modo: app si la ventana es standalone (instalada), navegador si es una pestaña; pantalla: por el ancho de la ventana.",
      "properties": {
        "modo": {
          "enum": [
            "app",
            "navegador"
          ],
          "type": "string"
        },
        "pantalla": {
          "enum": [
            "movil",
            "tableta",
            "escritorio"
          ],
          "type": "string"
        },
        "plataforma": {
          "enum": [
            "android",
            "ios",
            "escritorio",
            "otra"
          ],
          "type": "string"
        },
        "superficie": {
          "enum": [
            "portal",
            "todo"
          ],
          "type": "string"
        }
      },
      "required": [
        "superficie",
        "plataforma",
        "modo",
        "pantalla"
      ],
      "title": "contexto_visita",
      "type": "object"
    },
    "eventos": {
      "description": "De 1 a 50 eventos por lote. ms_desde_carga: milisegundos enteros desde la carga de la app (performance.now() redondeado), nunca un instante absoluto.",
      "items": {
        "oneOf": [
          {
            "additionalProperties": false,
            "description": "Navegación a una ruta (NavigationEnd).",
            "properties": {
              "ms_desde_carga": {
                "maximum": 86400000,
                "minimum": 0,
                "type": "integer"
              },
              "ruta": {
                "enum": [
                  "/",
                  "/reportar",
                  "/mis-reportes",
                  "/mis-reportes/:id",
                  "/mis-reportes/:id/comprobante",
                  "/mi-cuenta",
                  "/infracciones",
                  "/infracciones/pico-y-placa",
                  "/infracciones/transparencia",
                  "/verificar",
                  "/verificar/:expediente",
                  "/privacidad",
                  "/privacidad/politica",
                  "/terminos",
                  "/derechos-de-autor",
                  "/accesibilidad",
                  "/como-funciona",
                  "/transparencia",
                  "/contacto",
                  "/mapa-del-sitio",
                  "otra"
                ],
                "type": "string"
              },
              "tipo": {
                "const": "vista",
                "type": "string"
              }
            },
            "required": [
              "tipo",
              "ruta",
              "ms_desde_carga"
            ],
            "title": "evento_vista",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Paso alcanzado en el flujo de captura.",
            "properties": {
              "ms_desde_carga": {
                "maximum": 86400000,
                "minimum": 0,
                "type": "integer"
              },
              "paso": {
                "enum": [
                  "abrir",
                  "aviso_aceptado",
                  "camara_concedida",
                  "camara_denegada",
                  "foto_tomada",
                  "vehiculo_detector",
                  "vehiculo_manual",
                  "envio_directo",
                  "envio_en_cola",
                  "envio_confirmado"
                ],
                "type": "string"
              },
              "ruta": {
                "enum": [
                  "/",
                  "/reportar",
                  "/mis-reportes",
                  "/mis-reportes/:id",
                  "/mis-reportes/:id/comprobante",
                  "/mi-cuenta",
                  "/infracciones",
                  "/infracciones/pico-y-placa",
                  "/infracciones/transparencia",
                  "/verificar",
                  "/verificar/:expediente",
                  "/privacidad",
                  "/privacidad/politica",
                  "/terminos",
                  "/derechos-de-autor",
                  "/accesibilidad",
                  "/como-funciona",
                  "/transparencia",
                  "/contacto",
                  "/mapa-del-sitio",
                  "otra"
                ],
                "type": "string"
              },
              "tipo": {
                "const": "captura",
                "type": "string"
              }
            },
            "required": [
              "tipo",
              "ruta",
              "ms_desde_carga",
              "paso"
            ],
            "title": "evento_captura",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Error mostrado por la interfaz, como código estable de la UI (por ejemplo CAP-FALLO); nunca el texto del error ni el de la base.",
            "properties": {
              "codigo": {
                "maxLength": 67,
                "minLength": 5,
                "pattern": "^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$",
                "type": "string"
              },
              "ms_desde_carga": {
                "maximum": 86400000,
                "minimum": 0,
                "type": "integer"
              },
              "ruta": {
                "enum": [
                  "/",
                  "/reportar",
                  "/mis-reportes",
                  "/mis-reportes/:id",
                  "/mis-reportes/:id/comprobante",
                  "/mi-cuenta",
                  "/infracciones",
                  "/infracciones/pico-y-placa",
                  "/infracciones/transparencia",
                  "/verificar",
                  "/verificar/:expediente",
                  "/privacidad",
                  "/privacidad/politica",
                  "/terminos",
                  "/derechos-de-autor",
                  "/accesibilidad",
                  "/como-funciona",
                  "/transparencia",
                  "/contacto",
                  "/mapa-del-sitio",
                  "otra"
                ],
                "type": "string"
              },
              "tipo": {
                "const": "error",
                "type": "string"
              }
            },
            "required": [
              "tipo",
              "ruta",
              "ms_desde_carga",
              "codigo"
            ],
            "title": "evento_error",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Web Vital medido con la biblioteca web-vitals: valor en milisegundos, salvo CLS, que no tiene unidad.",
            "properties": {
              "metrica": {
                "enum": [
                  "LCP",
                  "INP",
                  "CLS",
                  "FCP",
                  "TTFB"
                ],
                "type": "string"
              },
              "ms_desde_carga": {
                "maximum": 86400000,
                "minimum": 0,
                "type": "integer"
              },
              "ruta": {
                "enum": [
                  "/",
                  "/reportar",
                  "/mis-reportes",
                  "/mis-reportes/:id",
                  "/mis-reportes/:id/comprobante",
                  "/mi-cuenta",
                  "/infracciones",
                  "/infracciones/pico-y-placa",
                  "/infracciones/transparencia",
                  "/verificar",
                  "/verificar/:expediente",
                  "/privacidad",
                  "/privacidad/politica",
                  "/terminos",
                  "/derechos-de-autor",
                  "/accesibilidad",
                  "/como-funciona",
                  "/transparencia",
                  "/contacto",
                  "/mapa-del-sitio",
                  "otra"
                ],
                "type": "string"
              },
              "tipo": {
                "const": "vital",
                "type": "string"
              },
              "valor": {
                "maximum": 600000,
                "minimum": 0,
                "type": "number"
              }
            },
            "required": [
              "tipo",
              "ruta",
              "ms_desde_carga",
              "metrica",
              "valor"
            ],
            "title": "evento_vital",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Preferencia de accesibilidad activa: una por preferencia al iniciar la visita y otra cada vez que la persona activa una.",
            "properties": {
              "ms_desde_carga": {
                "maximum": 86400000,
                "minimum": 0,
                "type": "integer"
              },
              "preferencia": {
                "enum": [
                  "texto_grande",
                  "texto_muy_grande",
                  "texto_maximo",
                  "contraste_alto",
                  "espaciado_amplio",
                  "enlaces_subrayados",
                  "movimiento_reducido",
                  "lectura_facil",
                  "lector_voz"
                ],
                "type": "string"
              },
              "ruta": {
                "enum": [
                  "/",
                  "/reportar",
                  "/mis-reportes",
                  "/mis-reportes/:id",
                  "/mis-reportes/:id/comprobante",
                  "/mi-cuenta",
                  "/infracciones",
                  "/infracciones/pico-y-placa",
                  "/infracciones/transparencia",
                  "/verificar",
                  "/verificar/:expediente",
                  "/privacidad",
                  "/privacidad/politica",
                  "/terminos",
                  "/derechos-de-autor",
                  "/accesibilidad",
                  "/como-funciona",
                  "/transparencia",
                  "/contacto",
                  "/mapa-del-sitio",
                  "otra"
                ],
                "type": "string"
              },
              "tipo": {
                "const": "accesibilidad",
                "type": "string"
              }
            },
            "required": [
              "tipo",
              "ruta",
              "ms_desde_carga",
              "preferencia"
            ],
            "title": "evento_accesibilidad",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Resultado de /verificar: integra o alterada según cadena.integra de verificacion_expediente.v1, no_encontrado o error; nunca el estado ni el número del expediente.",
            "properties": {
              "ms_desde_carga": {
                "maximum": 86400000,
                "minimum": 0,
                "type": "integer"
              },
              "resultado": {
                "enum": [
                  "integra",
                  "alterada",
                  "no_encontrado",
                  "error"
                ],
                "type": "string"
              },
              "ruta": {
                "enum": [
                  "/",
                  "/reportar",
                  "/mis-reportes",
                  "/mis-reportes/:id",
                  "/mis-reportes/:id/comprobante",
                  "/mi-cuenta",
                  "/infracciones",
                  "/infracciones/pico-y-placa",
                  "/infracciones/transparencia",
                  "/verificar",
                  "/verificar/:expediente",
                  "/privacidad",
                  "/privacidad/politica",
                  "/terminos",
                  "/derechos-de-autor",
                  "/accesibilidad",
                  "/como-funciona",
                  "/transparencia",
                  "/contacto",
                  "/mapa-del-sitio",
                  "otra"
                ],
                "type": "string"
              },
              "tipo": {
                "const": "verificacion",
                "type": "string"
              }
            },
            "required": [
              "tipo",
              "ruta",
              "ms_desde_carga",
              "resultado"
            ],
            "title": "evento_verificacion",
            "type": "object"
          }
        ],
        "title": "evento_uso"
      },
      "maxItems": 50,
      "minItems": 1,
      "type": "array"
    },
    "version": {
      "const": 1,
      "type": "integer"
    },
    "visita_id": {
      "description": "UUID v4 en minúsculas (crypto.randomUUID()) generado al cargar la app; identifica la carga, no a la persona.",
      "maxLength": 36,
      "minLength": 36,
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
      "type": "string"
    }
  },
  "required": [
    "version",
    "visita_id",
    "cliente_version",
    "contexto",
    "eventos"
  ],
  "title": "eventos_uso.v1",
  "type": "object"
}""",
    'qtpillo_contratos.metricas_uso_v1.MetricasUsoV1': r"""{
  "$defs": {
    "conteo": {
      "minimum": 0,
      "type": "integer"
    },
    "dia": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    },
    "metrica": {
      "enum": [
        "LCP",
        "INP",
        "CLS",
        "FCP",
        "TTFB"
      ],
      "type": "string"
    },
    "paso": {
      "enum": [
        "abrir",
        "aviso_aceptado",
        "camara_concedida",
        "camara_denegada",
        "foto_tomada",
        "vehiculo_detector",
        "vehiculo_manual",
        "envio_directo",
        "envio_en_cola",
        "envio_confirmado"
      ],
      "type": "string"
    },
    "preferencia": {
      "enum": [
        "texto_grande",
        "texto_muy_grande",
        "texto_maximo",
        "contraste_alto",
        "espaciado_amplio",
        "enlaces_subrayados",
        "movimiento_reducido",
        "lectura_facil",
        "lector_voz"
      ],
      "type": "string"
    },
    "resultado": {
      "enum": [
        "integra",
        "alterada",
        "no_encontrado",
        "error"
      ],
      "type": "string"
    },
    "ruta": {
      "enum": [
        "/",
        "/reportar",
        "/mis-reportes",
        "/mis-reportes/:id",
        "/mis-reportes/:id/comprobante",
        "/mi-cuenta",
        "/infracciones",
        "/infracciones/pico-y-placa",
        "/infracciones/transparencia",
        "/verificar",
        "/verificar/:expediente",
        "/privacidad",
        "/privacidad/politica",
        "/terminos",
        "/derechos-de-autor",
        "/accesibilidad",
        "/como-funciona",
        "/transparencia",
        "/contacto",
        "/mapa-del-sitio",
        "otra"
      ],
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/metricas_uso.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Métricas de uso de la interfaz ciudadana para la pestaña Uso de la app de /backoffice/metricas: salida de public.metricas_uso(p_desde, p_hasta), que solo ejecutan validador y administrador, calculada sobre public.eventos_uso (lotes eventos_uso.v1). Solo cuentan las visitas que permitieron la medición; una visita es una carga de la app (visita_id distinto), no una persona. Días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días (los eventos se conservan 90 días). Las listas cerradas de ruta, paso, métrica, preferencia y resultado son las de eventos_uso.v1.",
  "properties": {
    "accesibilidad": {
      "description": "Visitas con cada preferencia de accesibilidad activa (adopción). Sin repetir preferencia; una preferencia ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "preferencia": {
            "$ref": "#/$defs/preferencia"
          },
          "visitas": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "preferencia",
          "visitas"
        ],
        "type": "object"
      },
      "maxItems": 9,
      "type": "array"
    },
    "desde": {
      "$ref": "#/$defs/dia"
    },
    "embudo_captura": {
      "description": "Visitas que alcanzaron cada paso de la captura. Sin repetir paso; un paso ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "paso": {
            "$ref": "#/$defs/paso"
          },
          "visitas": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "paso",
          "visitas"
        ],
        "type": "object"
      },
      "maxItems": 10,
      "type": "array"
    },
    "errores": {
      "description": "Eventos error por código de la interfaz, de mayor a menor; como máximo los 100 más frecuentes.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "codigo": {
            "maxLength": 67,
            "minLength": 5,
            "pattern": "^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$",
            "type": "string"
          },
          "n": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "codigo",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 100,
      "type": "array"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "hasta": {
      "$ref": "#/$defs/dia"
    },
    "verificacion": {
      "description": "Eventos verificacion por resultado. Sin repetir resultado; un resultado ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "n": {
            "$ref": "#/$defs/conteo"
          },
          "resultado": {
            "$ref": "#/$defs/resultado"
          }
        },
        "required": [
          "resultado",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 4,
      "type": "array"
    },
    "version": {
      "const": 1,
      "type": "integer"
    },
    "visitas": {
      "additionalProperties": false,
      "description": "Visitas del rango: total, por día (un elemento por día del rango, en orden ascendente, también los días sin visitas) y su reparto por plataforma, modo y pantalla del contexto de la visita.",
      "properties": {
        "por_dia": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "dia": {
                "$ref": "#/$defs/dia"
              },
              "visitas": {
                "$ref": "#/$defs/conteo"
              }
            },
            "required": [
              "dia",
              "visitas"
            ],
            "type": "object"
          },
          "maxItems": 366,
          "minItems": 1,
          "type": "array"
        },
        "por_modo": {
          "additionalProperties": false,
          "properties": {
            "app": {
              "$ref": "#/$defs/conteo"
            },
            "navegador": {
              "$ref": "#/$defs/conteo"
            }
          },
          "required": [
            "app",
            "navegador"
          ],
          "type": "object"
        },
        "por_pantalla": {
          "additionalProperties": false,
          "properties": {
            "escritorio": {
              "$ref": "#/$defs/conteo"
            },
            "movil": {
              "$ref": "#/$defs/conteo"
            },
            "tableta": {
              "$ref": "#/$defs/conteo"
            }
          },
          "required": [
            "movil",
            "tableta",
            "escritorio"
          ],
          "type": "object"
        },
        "por_plataforma": {
          "additionalProperties": false,
          "properties": {
            "android": {
              "$ref": "#/$defs/conteo"
            },
            "escritorio": {
              "$ref": "#/$defs/conteo"
            },
            "ios": {
              "$ref": "#/$defs/conteo"
            },
            "otra": {
              "$ref": "#/$defs/conteo"
            }
          },
          "required": [
            "android",
            "ios",
            "escritorio",
            "otra"
          ],
          "type": "object"
        },
        "total": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "total",
        "por_dia",
        "por_plataforma",
        "por_modo",
        "por_pantalla"
      ],
      "type": "object"
    },
    "vistas": {
      "description": "Eventos vista por patrón de ruta. Sin repetir ruta; una ruta ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "n": {
            "$ref": "#/$defs/conteo"
          },
          "ruta": {
            "$ref": "#/$defs/ruta"
          }
        },
        "required": [
          "ruta",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 21,
      "type": "array"
    },
    "vitales": {
      "description": "Percentil 75 (percentile_cont(0.75)) de cada Web Vital por ruta, en milisegundos salvo CLS, que no tiene unidad; n es el número de mediciones. Solo pares con mediciones, sin repetir el par.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "metrica": {
            "$ref": "#/$defs/metrica"
          },
          "n": {
            "minimum": 1,
            "type": "integer"
          },
          "p75": {
            "maximum": 600000,
            "minimum": 0,
            "type": "number"
          },
          "ruta": {
            "$ref": "#/$defs/ruta"
          }
        },
        "required": [
          "metrica",
          "ruta",
          "p75",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 105,
      "type": "array"
    }
  },
  "required": [
    "version",
    "desde",
    "hasta",
    "generado_en",
    "visitas",
    "vistas",
    "embudo_captura",
    "vitales",
    "errores",
    "accesibilidad",
    "verificacion"
  ],
  "title": "metricas_uso.v1",
  "type": "object"
}""",
    'qtpillo_contratos.asistente_consulta_v1.AsistenteConsultaV1': r"""{
  "$defs": {
    "llamada": {
      "additionalProperties": false,
      "description": "Llamada a una herramienta pedida por el modelo y validada por el dominio.",
      "properties": {
        "argumentos": {
          "additionalProperties": {
            "maxLength": 60,
            "type": [
              "string",
              "integer",
              "boolean"
            ]
          },
          "description": "Argumentos escalares; el dominio los valida contra el esquema de cada herramienta.",
          "maxProperties": 8,
          "type": "object"
        },
        "id": {
          "$ref": "#/$defs/llamada_id"
        },
        "nombre": {
          "$ref": "#/$defs/nombre_herramienta"
        }
      },
      "required": [
        "id",
        "nombre",
        "argumentos"
      ],
      "type": "object"
    },
    "llamada_id": {
      "maxLength": 64,
      "minLength": 1,
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "type": "string"
    },
    "nombre_herramienta": {
      "enum": [
        "consultar_infracciones",
        "consultar_pico_y_placa",
        "verificar_expediente",
        "consultar_cifras_publicas"
      ],
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/asistente_consulta.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Cuerpo de POST /v1/asistente/respuestas. El servidor no guarda conversaciones: la web envía en cada petición el historial reciente (hasta 24 mensajes) y el contexto de la pantalla. La web oculta antes de enviar placas ([PLACA_n], el mapa queda solo en el dispositivo), correos, teléfonos y documentos; el dominio vuelve a ocultarlos. Reglas que este esquema no expresa y valida el dominio antes de transmitir (422): el último mensaje es de rol usuario o herramienta, cada llamada_id corresponde a una llamada del mensaje de asistente anterior, como máximo 3 rondas de herramientas por turno, argumentos válidos para cada herramienta y resultado serializado de 4 KiB como máximo.",
  "properties": {
    "contexto": {
      "additionalProperties": false,
      "description": "Dónde está la persona y qué puede ejecutar este build. superficie: build de la web; ruta: solo el camino, sin consulta ni fragmento; herramientas: las que la web sabe ejecutar en el dispositivo (el servidor ofrece al modelo la intersección con el catálogo de la audiencia y la superficie).",
      "properties": {
        "herramientas": {
          "items": {
            "$ref": "#/$defs/nombre_herramienta"
          },
          "maxItems": 4,
          "minItems": 0,
          "type": "array",
          "uniqueItems": true
        },
        "ruta": {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^/([A-Za-z0-9_.-][A-Za-z0-9/_.-]{0,119})?$",
          "type": "string"
        },
        "superficie": {
          "enum": [
            "portal",
            "backoffice",
            "todo"
          ],
          "type": "string"
        }
      },
      "required": [
        "superficie",
        "ruta",
        "herramientas"
      ],
      "title": "contexto_asistente",
      "type": "object"
    },
    "mensajes": {
      "description": "Historial en orden cronológico, de 1 a 24 mensajes; el último es de la persona o el resultado de una herramienta.",
      "items": {
        "oneOf": [
          {
            "additionalProperties": false,
            "description": "Pregunta de la persona, ya sin datos personales.",
            "properties": {
              "rol": {
                "const": "usuario",
                "type": "string"
              },
              "texto": {
                "maxLength": 1000,
                "minLength": 1,
                "type": "string"
              }
            },
            "required": [
              "rol",
              "texto"
            ],
            "title": "mensaje_usuario",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Respuesta anterior del asistente tal como la recibió la web, con las llamadas a herramientas que pidió en esa ronda.",
            "properties": {
              "llamadas": {
                "items": {
                  "$ref": "#/$defs/llamada"
                },
                "maxItems": 4,
                "minItems": 0,
                "type": "array"
              },
              "rol": {
                "const": "asistente",
                "type": "string"
              },
              "texto": {
                "maxLength": 2500,
                "minLength": 0,
                "type": "string"
              }
            },
            "required": [
              "rol",
              "texto"
            ],
            "title": "mensaje_respuesta",
            "type": "object"
          },
          {
            "additionalProperties": false,
            "description": "Resultado de una herramienta que la web ejecutó en el dispositivo con sus propios motores; sin placa ni datos personales.",
            "properties": {
              "llamada_id": {
                "$ref": "#/$defs/llamada_id"
              },
              "nombre": {
                "$ref": "#/$defs/nombre_herramienta"
              },
              "resultado": {
                "additionalProperties": true,
                "description": "Objeto con el resultado de la herramienta; el dominio exige como máximo 4 KiB serializado.",
                "maxProperties": 40,
                "type": "object"
              },
              "rol": {
                "const": "herramienta",
                "type": "string"
              }
            },
            "required": [
              "rol",
              "llamada_id",
              "nombre",
              "resultado"
            ],
            "title": "mensaje_herramienta",
            "type": "object"
          }
        ],
        "title": "mensaje_asistente"
      },
      "maxItems": 24,
      "minItems": 1,
      "type": "array"
    }
  },
  "required": [
    "mensajes",
    "contexto"
  ],
  "title": "asistente_consulta.v1",
  "type": "object"
}""",
    'qtpillo_contratos.asistente_evento_v1.AsistenteEventoV1': r"""{
  "$defs": {
    "enlace": {
      "additionalProperties": false,
      "properties": {
        "etiqueta": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        },
        "ruta": {
          "maxLength": 160,
          "minLength": 1,
          "pattern": "^/([A-Za-z0-9_.-][A-Za-z0-9/_.-]{0,158})?$",
          "type": "string"
        }
      },
      "required": [
        "ruta",
        "etiqueta"
      ],
      "type": "object"
    },
    "fuente": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "maxLength": 60,
          "minLength": 3,
          "pattern": "^[a-z0-9.-]{3,60}$",
          "type": "string"
        },
        "titulo": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "id",
        "titulo"
      ],
      "type": "object"
    },
    "llamada": {
      "additionalProperties": false,
      "description": "Llamada a una herramienta validada por el dominio: nombre ofrecido y argumentos que cumplen su esquema.",
      "properties": {
        "argumentos": {
          "additionalProperties": {
            "maxLength": 60,
            "type": [
              "string",
              "integer",
              "boolean"
            ]
          },
          "maxProperties": 8,
          "type": "object"
        },
        "id": {
          "maxLength": 64,
          "minLength": 1,
          "pattern": "^[A-Za-z0-9_-]{1,64}$",
          "type": "string"
        },
        "nombre": {
          "$ref": "#/$defs/nombre_herramienta"
        }
      },
      "required": [
        "id",
        "nombre",
        "argumentos"
      ],
      "type": "object"
    },
    "motor": {
      "additionalProperties": false,
      "description": "modelo: identificador del modelo que respondió, null en la guía sin IA; prompt_version: 12 hexadecimales del prompt estable.",
      "properties": {
        "audiencia": {
          "enum": [
            "publico",
            "personal"
          ],
          "type": "string"
        },
        "degradado": {
          "type": "boolean"
        },
        "modelo": {
          "maxLength": 60,
          "minLength": 1,
          "type": [
            "string",
            "null"
          ]
        },
        "prompt_version": {
          "maxLength": 12,
          "minLength": 12,
          "pattern": "^[a-f0-9]{12}$",
          "type": "string"
        }
      },
      "required": [
        "modelo",
        "degradado",
        "audiencia",
        "prompt_version"
      ],
      "type": "object"
    },
    "nombre_herramienta": {
      "enum": [
        "consultar_infracciones",
        "consultar_pico_y_placa",
        "verificar_expediente",
        "consultar_cifras_publicas"
      ],
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/asistente_evento.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "allOf": [
    {
      "if": {
        "properties": {
          "tipo": {
            "const": "texto"
          }
        },
        "required": [
          "tipo"
        ]
      },
      "then": {
        "not": {
          "anyOf": [
            {
              "required": [
                "llamadas"
              ]
            },
            {
              "required": [
                "motivo"
              ]
            },
            {
              "required": [
                "enlaces"
              ]
            },
            {
              "required": [
                "sugerencias"
              ]
            },
            {
              "required": [
                "fuentes"
              ]
            },
            {
              "required": [
                "motor"
              ]
            },
            {
              "required": [
                "code"
              ]
            },
            {
              "required": [
                "detail"
              ]
            }
          ]
        },
        "required": [
          "texto"
        ]
      }
    },
    {
      "if": {
        "properties": {
          "tipo": {
            "const": "herramientas"
          }
        },
        "required": [
          "tipo"
        ]
      },
      "then": {
        "not": {
          "anyOf": [
            {
              "required": [
                "texto"
              ]
            },
            {
              "required": [
                "motivo"
              ]
            },
            {
              "required": [
                "enlaces"
              ]
            },
            {
              "required": [
                "sugerencias"
              ]
            },
            {
              "required": [
                "fuentes"
              ]
            },
            {
              "required": [
                "motor"
              ]
            },
            {
              "required": [
                "code"
              ]
            },
            {
              "required": [
                "detail"
              ]
            }
          ]
        },
        "required": [
          "llamadas"
        ]
      }
    },
    {
      "if": {
        "properties": {
          "tipo": {
            "const": "fin"
          }
        },
        "required": [
          "tipo"
        ]
      },
      "then": {
        "not": {
          "anyOf": [
            {
              "required": [
                "texto"
              ]
            },
            {
              "required": [
                "llamadas"
              ]
            },
            {
              "required": [
                "code"
              ]
            },
            {
              "required": [
                "detail"
              ]
            }
          ]
        },
        "required": [
          "motivo",
          "enlaces",
          "sugerencias",
          "fuentes",
          "motor"
        ]
      }
    },
    {
      "if": {
        "properties": {
          "tipo": {
            "const": "error"
          }
        },
        "required": [
          "tipo"
        ]
      },
      "then": {
        "not": {
          "anyOf": [
            {
              "required": [
                "texto"
              ]
            },
            {
              "required": [
                "llamadas"
              ]
            },
            {
              "required": [
                "motivo"
              ]
            },
            {
              "required": [
                "enlaces"
              ]
            },
            {
              "required": [
                "sugerencias"
              ]
            },
            {
              "required": [
                "fuentes"
              ]
            },
            {
              "required": [
                "motor"
              ]
            }
          ]
        },
        "required": [
          "code"
        ]
      }
    }
  ],
  "description": "Evento de la respuesta en streaming de POST /v1/asistente/respuestas: el JSON de cada línea data: del text/event-stream. tipo decide los campos: texto (fragmento incremental de la respuesta en Markdown), herramientas (la web las ejecuta en el dispositivo y reenvía el historial con los resultados), fin (cierre con enlaces internos permitidos, sugerencias, fichas de conocimiento usadas y datos del motor) y error (cierre por falla después de empezar a transmitir). Cada respuesta termina con exactamente un evento fin o error. Sin datos personales, score, señales, pesos ni umbrales.",
  "properties": {
    "code": {
      "description": "Código estable del error (por ejemplo motor_interrumpido).",
      "maxLength": 61,
      "minLength": 3,
      "pattern": "^[a-z][a-z0-9_]{2,60}$",
      "type": "string"
    },
    "detail": {
      "description": "Explicación para la persona, sin datos internos.",
      "maxLength": 300,
      "minLength": 1,
      "type": "string"
    },
    "enlaces": {
      "description": "Rutas internas permitidas para la audiencia y la superficie, con la etiqueta del mapa del sitio.",
      "items": {
        "$ref": "#/$defs/enlace"
      },
      "maxItems": 4,
      "minItems": 0,
      "type": "array"
    },
    "fuentes": {
      "description": "Fichas del conocimiento curado en que se apoya la respuesta.",
      "items": {
        "$ref": "#/$defs/fuente"
      },
      "maxItems": 3,
      "minItems": 0,
      "type": "array"
    },
    "llamadas": {
      "items": {
        "$ref": "#/$defs/llamada"
      },
      "maxItems": 4,
      "minItems": 1,
      "type": "array"
    },
    "motivo": {
      "description": "completo: respuesta terminada; herramientas: la web debe ejecutar las llamadas y reenviar; degradado: respuesta de la guía sin IA; limite_herramientas: se alcanzó el máximo de rondas y el modelo respondió sin herramientas.",
      "enum": [
        "completo",
        "herramientas",
        "degradado",
        "limite_herramientas"
      ],
      "type": "string"
    },
    "motor": {
      "$ref": "#/$defs/motor"
    },
    "sugerencias": {
      "description": "Preguntas de seguimiento deterministas tomadas de las fichas más afines.",
      "items": {
        "maxLength": 120,
        "minLength": 1,
        "type": "string"
      },
      "maxItems": 3,
      "minItems": 0,
      "type": "array"
    },
    "texto": {
      "description": "Fragmento de la respuesta en Markdown, sin emojis.",
      "maxLength": 2000,
      "minLength": 1,
      "type": "string"
    },
    "tipo": {
      "enum": [
        "texto",
        "herramientas",
        "fin",
        "error"
      ],
      "type": "string"
    }
  },
  "required": [
    "tipo"
  ],
  "title": "asistente_evento.v1",
  "type": "object"
}""",
    'qtpillo_contratos.territorios_geojson_v1.TerritoriosGeojsonV1': r"""{
  "$defs": {
    "ciudad_id": {
      "description": "Código DANE de la ciudad (public.ciudades.codigo_dane).",
      "maxLength": 5,
      "minLength": 5,
      "pattern": "^[0-9]{5}$",
      "type": "string"
    },
    "feature": {
      "additionalProperties": false,
      "description": "Un territorio. id repite properties.id para que el mapa lo use como nombre de la región.",
      "properties": {
        "geometry": {
          "$ref": "#/$defs/multipoligono"
        },
        "id": {
          "$ref": "#/$defs/territorio_id"
        },
        "properties": {
          "$ref": "#/$defs/propiedades"
        },
        "type": {
          "const": "Feature",
          "type": "string"
        }
      },
      "required": [
        "type",
        "id",
        "geometry",
        "properties"
      ],
      "type": "object"
    },
    "fuente": {
      "additionalProperties": false,
      "description": "Fila de public.fuentes_geograficas sin su huella SHA-256 de archivo (que se verifica al regenerar los datos, no en el cliente).",
      "properties": {
        "atribucion": {
          "maxLength": 300,
          "minLength": 10,
          "type": "string"
        },
        "codigo": {
          "maxLength": 40,
          "minLength": 3,
          "pattern": "^[a-z0-9_]{3,40}$",
          "type": "string"
        },
        "conjunto": {
          "maxLength": 200,
          "minLength": 1,
          "type": "string"
        },
        "consultado_en": {
          "format": "date",
          "maxLength": 10,
          "minLength": 10,
          "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
          "type": "string"
        },
        "entidad": {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        "licencia": {
          "$ref": "#/$defs/licencia"
        },
        "url": {
          "format": "uri",
          "maxLength": 500,
          "minLength": 9,
          "pattern": "^https://",
          "type": "string"
        }
      },
      "required": [
        "codigo",
        "entidad",
        "conjunto",
        "url",
        "licencia",
        "atribucion",
        "consultado_en"
      ],
      "type": "object"
    },
    "licencia": {
      "enum": [
        "CC BY 4.0",
        "CC BY-SA 4.0"
      ],
      "type": "string"
    },
    "multipoligono": {
      "additionalProperties": false,
      "description": "Geometría GeoJSON MultiPolygon de extensions.st_asgeojson(geom, 5): polígonos, anillos (el primero exterior) y anillos cerrados de al menos cuatro posiciones.",
      "properties": {
        "coordinates": {
          "items": {
            "items": {
              "items": {
                "$ref": "#/$defs/posicion"
              },
              "maxItems": 50000,
              "minItems": 4,
              "type": "array"
            },
            "maxItems": 1000,
            "minItems": 1,
            "type": "array"
          },
          "maxItems": 1000,
          "minItems": 1,
          "type": "array"
        },
        "type": {
          "const": "MultiPolygon",
          "type": "string"
        }
      },
      "required": [
        "type",
        "coordinates"
      ],
      "type": "object"
    },
    "nivel": {
      "description": "1 municipio, 2 comuna, corregimiento o área especial, 3 barrio, vereda, área institucional o área especial.",
      "maximum": 3,
      "minimum": 1,
      "type": "integer"
    },
    "posicion": {
      "description": "[longitud, latitud] en grados WGS 84 (RFC 7946); el rango de cada eje lo comprueba mapa_territorial_contracts.py.",
      "items": {
        "maximum": 180,
        "minimum": -180,
        "type": "number"
      },
      "maxItems": 2,
      "minItems": 2,
      "type": "array"
    },
    "propiedades": {
      "additionalProperties": false,
      "allOf": [
        {
          "if": {
            "properties": {
              "nivel": {
                "const": 1
              }
            },
            "required": [
              "nivel"
            ]
          },
          "then": {
            "properties": {
              "id": {
                "pattern": "^M[0-9]{5}$"
              },
              "padre_id": {
                "type": "null"
              },
              "tipo": {
                "const": "municipio"
              }
            }
          }
        },
        {
          "if": {
            "properties": {
              "nivel": {
                "const": 2
              }
            },
            "required": [
              "nivel"
            ]
          },
          "then": {
            "properties": {
              "id": {
                "pattern": "^M[0-9]{5}-C[0-9A-Z]{2,4}$"
              },
              "padre_id": {
                "pattern": "^M[0-9]{5}$",
                "type": "string"
              },
              "tipo": {
                "enum": [
                  "comuna",
                  "corregimiento",
                  "area_especial"
                ]
              }
            }
          }
        },
        {
          "if": {
            "properties": {
              "nivel": {
                "const": 3
              }
            },
            "required": [
              "nivel"
            ]
          },
          "then": {
            "properties": {
              "id": {
                "pattern": "^M[0-9]{5}-C[0-9A-Z]{2,4}-B[0-9A-Z]{1,8}$"
              },
              "padre_id": {
                "pattern": "^M[0-9]{5}-C[0-9A-Z]{2,4}$",
                "type": "string"
              },
              "tiene_hijos": {
                "const": false
              },
              "tipo": {
                "enum": [
                  "barrio",
                  "vereda",
                  "area_institucional",
                  "area_especial"
                ]
              }
            }
          }
        }
      ],
      "description": "Atributos del territorio; cp es el punto de etiqueta [longitud, latitud], dentro del polígono. El tipo, el formato del id y el padre dependen del nivel, igual que en las restricciones de public.territorios.",
      "properties": {
        "area_km2": {
          "description": "Área en km² calculada en una proyección de áreas iguales, con tres decimales.",
          "exclusiveMinimum": 0,
          "maximum": 100000,
          "type": "number"
        },
        "cp": {
          "$ref": "#/$defs/posicion"
        },
        "id": {
          "$ref": "#/$defs/territorio_id"
        },
        "nivel": {
          "$ref": "#/$defs/nivel"
        },
        "nombre": {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        "padre_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ]
        },
        "tiene_hijos": {
          "description": "true cuando el territorio tiene divisiones en el nivel siguiente (se puede profundizar).",
          "type": "boolean"
        },
        "tipo": {
          "$ref": "#/$defs/tipo_territorio"
        }
      },
      "required": [
        "id",
        "nombre",
        "tipo",
        "nivel",
        "padre_id",
        "area_km2",
        "cp",
        "tiene_hijos"
      ],
      "type": "object"
    },
    "territorio_id": {
      "description": "Identificador jerárquico de public.territorios: M<DANE> en el nivel 1, <padre>-C<comuna> en el 2 y <padre>-B<barrio> en el 3; todo id empieza por el de su padre seguido de un guion.",
      "maxLength": 22,
      "minLength": 6,
      "pattern": "^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$",
      "type": "string"
    },
    "tipo_territorio": {
      "description": "Enum public.tipo_territorio.",
      "enum": [
        "municipio",
        "comuna",
        "corregimiento",
        "barrio",
        "vereda",
        "area_institucional",
        "area_especial"
      ],
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/territorios_geojson.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Geometrías de las divisiones territoriales de una ciudad para el mapa territorial del backoffice: salida de public.territorios_geojson(p_ciudad_id, p_nivel, p_padre_id) (validador y administrador). Es una FeatureCollection GeoJSON (RFC 7946, WGS 84, longitud antes que latitud, 5 decimales) con dos miembros propios: version y meta. Trae los territorios del nivel pedido, todos o solo los descendientes de padre_id, ordenados por id y sin repetir (lo garantiza la función; mapa_territorial_contracts.py lo comprueba). Cada feature lleva el polígono simplificado y properties con nombre, tipo, nivel, padre, área y punto de etiqueta; meta lleva la licencia del conjunto derivado y todas las fuentes, que la web muestra como atribución. Sin datos de reportes: el conteo por territorio es mapa_territorial.v1.",
  "properties": {
    "features": {
      "items": {
        "$ref": "#/$defs/feature"
      },
      "maxItems": 400,
      "type": "array"
    },
    "meta": {
      "additionalProperties": false,
      "properties": {
        "ciudad_id": {
          "$ref": "#/$defs/ciudad_id"
        },
        "fuentes": {
          "description": "Todas las fuentes de public.fuentes_geograficas, se pida el nivel que se pida: la atribución y la licencia compartir igual acompañan siempre al conjunto.",
          "items": {
            "$ref": "#/$defs/fuente"
          },
          "maxItems": 10,
          "minItems": 1,
          "type": "array"
        },
        "licencia_conjunto": {
          "$ref": "#/$defs/licencia",
          "description": "Licencia del conjunto derivado que sirve la base: CC BY-SA 4.0 en cuanto alguna fuente lo es (compartir igual)."
        },
        "nivel": {
          "$ref": "#/$defs/nivel"
        },
        "padre_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ],
          "description": "Territorio cuyos descendientes del nivel pedido se devuelven; null devuelve el nivel completo de la ciudad."
        }
      },
      "required": [
        "ciudad_id",
        "nivel",
        "padre_id",
        "licencia_conjunto",
        "fuentes"
      ],
      "type": "object"
    },
    "type": {
      "const": "FeatureCollection",
      "type": "string"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "type",
    "version",
    "meta",
    "features"
  ],
  "title": "territorios_geojson.v1",
  "type": "object"
}""",
    'qtpillo_contratos.mapa_territorial_v1.MapaTerritorialV1': r"""{
  "$defs": {
    "cifra": {
      "description": "Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.",
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "cifra_origen": {
      "anyOf": [
        {
          "$ref": "#/$defs/cifra"
        },
        {
          "type": "null"
        }
      ],
      "description": "Cifra de un origen seleccionado, o null si el origen no está seleccionado."
    },
    "ciudad_id": {
      "description": "Código DANE de la ciudad (public.ciudades.codigo_dane).",
      "maxLength": 5,
      "minLength": 5,
      "pattern": "^[0-9]{5}$",
      "type": "string"
    },
    "fecha": {
      "description": "Día calendario de America/Bogota (AAAA-MM-DD).",
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
      "type": "string"
    },
    "fila_territorio": {
      "additionalProperties": false,
      "allOf": [
        {
          "else": {
            "properties": {
              "n": {
                "type": "integer"
              }
            }
          },
          "if": {
            "properties": {
              "suprimido": {
                "const": true
              }
            },
            "required": [
              "suprimido"
            ]
          },
          "then": {
            "properties": {
              "codigo_principal": {
                "type": "null"
              },
              "densidad_km2": {
                "type": "null"
              },
              "n": {
                "type": "null"
              },
              "participacion_principal": {
                "type": "null"
              },
              "tasa_aprobacion": {
                "type": "null"
              },
              "tasa_descarte": {
                "type": "null"
              },
              "variacion": {
                "type": "null"
              }
            }
          }
        },
        {
          "else": {
            "properties": {
              "n_anterior": {
                "type": "integer"
              }
            }
          },
          "if": {
            "properties": {
              "suprimido_anterior": {
                "const": true
              }
            },
            "required": [
              "suprimido_anterior"
            ]
          },
          "then": {
            "properties": {
              "n_anterior": {
                "type": "null"
              },
              "variacion": {
                "type": "null"
              }
            }
          }
        },
        {
          "if": {
            "properties": {
              "codigo_principal": {
                "type": "null"
              }
            },
            "required": [
              "codigo_principal"
            ]
          },
          "then": {
            "properties": {
              "participacion_principal": {
                "type": "null"
              }
            }
          }
        }
      ],
      "description": "Cifras de un territorio. n y n_anterior siguen la regla de cifra (suprimida: null; también un 0 puede salir suprimido). densidad_km2 = n / area_km2 con n publicada; variacion = (n - n_anterior) / n_anterior con n y n_anterior publicadas y n_anterior mayor que 0; las demás exigen n publicada y mayor que 0: tasa_aprobacion = aprobados / (aprobados + rechazados) con ambas celdas publicadas en la partición por estado del territorio y al menos k decididos; tasa_descarte = descartados / n con la celda publicada; codigo_principal es el de mayor cuenta publicada entre C.02, C.03, C.14, C.24 y B.03 en la partición por código (empate: el primero en ese orden) y participacion_principal su proporción de n. Las particiones por estado y por código son las de detalle_territorial.v1. Proporciones en [0, 1] con 4 decimales.",
      "properties": {
        "codigo_principal": {
          "anyOf": [
            {
              "enum": [
                "C.02",
                "C.03",
                "C.14",
                "C.24",
                "B.03"
              ],
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "densidad_km2": {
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
        "id": {
          "$ref": "#/$defs/territorio_id"
        },
        "n": {
          "anyOf": [
            {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ]
        },
        "n_anterior": {
          "anyOf": [
            {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ]
        },
        "participacion_principal": {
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
        "suprimido": {
          "type": "boolean"
        },
        "suprimido_anterior": {
          "type": "boolean"
        },
        "tasa_aprobacion": {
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
        "tasa_descarte": {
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
        "variacion": {
          "anyOf": [
            {
              "maximum": 1000000,
              "minimum": -1,
              "type": "number"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "id",
        "n",
        "suprimido",
        "n_anterior",
        "suprimido_anterior",
        "densidad_km2",
        "variacion",
        "tasa_aprobacion",
        "tasa_descarte",
        "codigo_principal",
        "participacion_principal"
      ],
      "type": "object"
    },
    "filtros": {
      "additionalProperties": false,
      "description": "Eco normalizado de los filtros aplicados; null significa sin filtro. sin_clasificar selecciona los reportes sin clasificación vigente.",
      "properties": {
        "codigos": {
          "anyOf": [
            {
              "items": {
                "maxLength": 14,
                "minLength": 4,
                "pattern": "^([A-Z][.][0-9]{2}|sin_clasificar)$",
                "type": "string"
              },
              "maxItems": 200,
              "type": "array",
              "uniqueItems": true
            },
            {
              "type": "null"
            }
          ]
        },
        "estados": {
          "anyOf": [
            {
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
              "type": "array",
              "uniqueItems": true
            },
            {
              "type": "null"
            }
          ]
        },
        "tipos_vehiculo": {
          "anyOf": [
            {
              "items": {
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
              "maxItems": 7,
              "type": "array",
              "uniqueItems": true
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "estados",
        "codigos",
        "tipos_vehiculo"
      ],
      "type": "object"
    },
    "k_minimo": {
      "description": "k aplicado por la función: 1, cifras exactas (DA-97); el mapa territorial es una vista interna del personal de validación y administración. Con k = 1 ninguna cifra sale suprimida; las reglas de supresión del contrato valen para cualquier k.",
      "maximum": 100,
      "minimum": 1,
      "type": "integer"
    },
    "origen": {
      "enum": [
        "real",
        "simulado",
        "sin_origen"
      ],
      "type": "string"
    },
    "origenes": {
      "description": "Orígenes seleccionados (p_origenes), sin repetir y en el orden real, simulado, sin_origen (la función lo garantiza; el esquema no puede exigir el orden).",
      "items": {
        "$ref": "#/$defs/origen"
      },
      "maxItems": 3,
      "minItems": 1,
      "type": "array",
      "uniqueItems": true
    },
    "por_origen": {
      "additionalProperties": false,
      "description": "Las tres claves siempre presentes: null si el origen no está en origenes; si lo está, su cifra. Las seleccionadas forman una partición del total del nodo con supresión primaria y complementaria en el orden real, simulado, sin_origen; con el total suprimido, todas las seleccionadas salen suprimidas, y con un solo origen su cifra es el total.",
      "properties": {
        "real": {
          "$ref": "#/$defs/cifra_origen"
        },
        "simulado": {
          "$ref": "#/$defs/cifra_origen"
        },
        "sin_origen": {
          "$ref": "#/$defs/cifra_origen"
        }
      },
      "required": [
        "real",
        "simulado",
        "sin_origen"
      ],
      "type": "object"
    },
    "territorio_id": {
      "description": "Identificador jerárquico de public.territorios (territorios_geojson.v1).",
      "maxLength": 22,
      "minLength": 6,
      "pattern": "^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$",
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/mapa_territorial.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Reportes agregados por división territorial para el mapa territorial del backoffice: salida de public.mapa_territorial_reportes(p_ciudad_id, p_desde, p_hasta, p_nivel, p_padre_id, p_origenes, p_estados, p_codigos, p_tipos_vehiculo) (validador y administrador). Cada reporte cuenta a lo sumo en una hoja (la que cubre su ubicación; empate por el menor id) y un territorio suma sus hojas. Trae una fila por territorio del alcance, también los de cero, ordenadas por id, y las cifras del periodo pedido y del inmediatamente anterior de igual número de días (días de America/Bogota sobre recibido_en; purgado nunca cuenta). Las cifras son exactas: la función aplica k = 1 (meta.k_minimo, DA-97), así que ninguna sale suprimida. El formato admite supresión por k-anonimato con cualquier k, para que ninguna cifra suprimida se despeje sumando o restando las que publican las tres funciones con los mismos periodo, filtros y orígenes: toda cuenta entre 1 y k-1 sale como {n: null, suprimido: true}, así que una cifra publicada es 0 o al menos k. La partición raíz (municipios de la ciudad y reportes fuera del área mapeada) solo lleva esa supresión primaria y, si suprime alguna celda, oculta los totales que la incluyen (reportes_dentro y reportes_filtrados). Toda otra partición (hijos de un territorio, orígenes) lleva además supresión complementaria en un orden fijo, nunca por valor (hermanos por id; orígenes real, simulado, sin_origen; DA-66, DA-73): se suprime una a una la primera celda positiva que siga publicada hasta que las suprimidas sumen al menos 2k e incluyan alguna no primaria, y si no se alcanza se suprimen todas, también los ceros. Un territorio con algún ancestro suprimido sale suprimido, y con reportes_alcance suprimido por_origen sale suprimido entero. Las métricas derivadas se calculan solo con cifras y celdas publicadas (tasas, código principal y participación, además, con la cifra del territorio mayor que 0) y son null en otro caso o con denominador 0. El origen de un reporte es el origen_dato del análisis de su score vigente, o sin_origen si no lo tiene; mezclar orígenes es una excepción acotada al mapa territorial del backoffice, que la web señala con una insignia. Sin identificadores, ubicaciones ni textos de reportes.",
  "properties": {
    "meta": {
      "additionalProperties": false,
      "properties": {
        "alcance_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ],
          "description": "Territorio cuya cifra es reportes_alcance: padre_id si se pidió; el municipio de la ciudad (M<DANE>) en los niveles 2 y 3 sin padre; null en el nivel 1 sin padre, donde el alcance es todo lo mapeado (reportes_dentro)."
        },
        "anterior_desde": {
          "$ref": "#/$defs/fecha"
        },
        "anterior_hasta": {
          "$ref": "#/$defs/fecha"
        },
        "ciudad_id": {
          "$ref": "#/$defs/ciudad_id"
        },
        "desde": {
          "$ref": "#/$defs/fecha"
        },
        "filtros": {
          "$ref": "#/$defs/filtros"
        },
        "hasta": {
          "$ref": "#/$defs/fecha"
        },
        "k_minimo": {
          "$ref": "#/$defs/k_minimo"
        },
        "nivel": {
          "description": "Nivel de los territorios de la respuesta (1 municipio, 2 comuna o corregimiento, 3 barrio o vereda).",
          "maximum": 3,
          "minimum": 1,
          "type": "integer"
        },
        "origenes": {
          "$ref": "#/$defs/origenes"
        },
        "padre_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ],
          "description": "Territorio cuyos descendientes del nivel pedido forman el alcance; null, el nivel completo de la ciudad."
        },
        "por_origen": {
          "$ref": "#/$defs/por_origen",
          "description": "Reparto de reportes_alcance entre los orígenes seleccionados."
        },
        "reportes_alcance": {
          "$ref": "#/$defs/cifra",
          "description": "Cifra del territorio alcance_id, la misma que tiene como fila en cualquier otra consulta; reportes_dentro si alcance_id es null."
        },
        "reportes_alcance_anterior": {
          "$ref": "#/$defs/cifra"
        },
        "reportes_dentro": {
          "$ref": "#/$defs/cifra",
          "description": "Reportes cuya ubicación cae en alguna hoja territorial de la ciudad (suma de sus municipios); publicado solo si lo están todos los municipios."
        },
        "reportes_filtrados": {
          "$ref": "#/$defs/cifra",
          "description": "Reportes de la ciudad que cumplen los filtros en el periodo: reportes_dentro + reportes_fuera, publicado solo si ambas lo están."
        },
        "reportes_filtrados_anterior": {
          "$ref": "#/$defs/cifra"
        },
        "reportes_fuera": {
          "$ref": "#/$defs/cifra",
          "description": "Reportes de la ciudad fuera del área mapeada (ninguna hoja cubre su ubicación); celda de la partición raíz, con solo supresión primaria."
        },
        "territorios_con_reportes": {
          "description": "Territorios con n publicada mayor que 0.",
          "maximum": 400,
          "minimum": 0,
          "type": "integer"
        },
        "territorios_suprimidos": {
          "description": "Territorios con n suprimida.",
          "maximum": 400,
          "minimum": 0,
          "type": "integer"
        },
        "territorios_total": {
          "description": "Filas de territorios (todos los del alcance).",
          "maximum": 400,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "ciudad_id",
        "nivel",
        "padre_id",
        "alcance_id",
        "desde",
        "hasta",
        "anterior_desde",
        "anterior_hasta",
        "origenes",
        "por_origen",
        "k_minimo",
        "filtros",
        "reportes_filtrados",
        "reportes_dentro",
        "reportes_fuera",
        "reportes_alcance",
        "reportes_filtrados_anterior",
        "reportes_alcance_anterior",
        "territorios_total",
        "territorios_con_reportes",
        "territorios_suprimidos"
      ],
      "type": "object"
    },
    "territorios": {
      "description": "Una fila por territorio del alcance, en orden de id.",
      "items": {
        "$ref": "#/$defs/fila_territorio"
      },
      "maxItems": 400,
      "type": "array"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "meta",
    "territorios"
  ],
  "title": "mapa_territorial.v1",
  "type": "object"
}""",
    'qtpillo_contratos.detalle_territorial_v1.DetalleTerritorialV1': r"""{
  "$defs": {
    "cifra": {
      "description": "Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.",
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "cifra_origen": {
      "anyOf": [
        {
          "$ref": "#/$defs/cifra"
        },
        {
          "type": "null"
        }
      ],
      "description": "Cifra de un origen seleccionado, o null si el origen no está seleccionado."
    },
    "clave_codigo": {
      "description": "Código de infracción (Res. 3027/2010) de la clasificación vigente; otros agrupa los demás códigos y sin_clasificar los reportes sin clasificación vigente.",
      "enum": [
        "C.02",
        "C.03",
        "C.14",
        "C.24",
        "B.03",
        "otros",
        "sin_clasificar"
      ],
      "type": "string"
    },
    "clave_estado": {
      "description": "Estado actual del reporte (enum public.estado_reporte sin purgado, que nunca cuenta).",
      "enum": [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado"
      ],
      "type": "string"
    },
    "clave_vehiculo": {
      "description": "Tipo de vehículo declarado por el ciudadano (enum public.tipo_vehiculo); no_declarado cuando no lo indicó.",
      "enum": [
        "carro",
        "moto",
        "taxi",
        "bus",
        "camion",
        "bicicleta",
        "otro",
        "no_declarado"
      ],
      "type": "string"
    },
    "detalle_publicado": {
      "additionalProperties": false,
      "description": "Territorio con n publicada: n y todas sus particiones.",
      "properties": {
        "ciudad_n": {
          "$ref": "#/$defs/cifra",
          "description": "reportes_dentro de la ciudad con los mismos filtros y orígenes: suprimida si lo está algún municipio, igual que en mapa_territorial.v1."
        },
        "ciudad_por_codigo": {
          "description": "Reparto de ciudad_n por código, siete filas en el orden de clave_codigo, con supresión primaria y complementaria; suprimido entero si ciudad_n lo está. Con por_codigo permite el cociente de localización.",
          "items": {
            "$ref": "#/$defs/fila_codigo"
          },
          "maxItems": 7,
          "minItems": 7,
          "type": "array"
        },
        "mediana_horas_decision": {
          "anyOf": [
            {
              "minimum": 0,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "description": "Mediana, en horas con un decimal, entre recibido_en y decision_final_en de los reportes decididos del territorio; null con menos de k decididos."
        },
        "meta": {
          "$ref": "#/$defs/meta"
        },
        "n": {
          "description": "Reportes del territorio en el periodo con los filtros y orígenes (0 o al menos k).",
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        },
        "por_codigo": {
          "description": "Siete filas en el orden de clave_codigo.",
          "items": {
            "$ref": "#/$defs/fila_codigo"
          },
          "maxItems": 7,
          "minItems": 7,
          "type": "array"
        },
        "por_dia_franja": {
          "description": "Veintiocho filas (7 días × 4 franjas) en orden de día y franja.",
          "items": {
            "$ref": "#/$defs/fila_dia_franja"
          },
          "maxItems": 28,
          "minItems": 28,
          "type": "array"
        },
        "por_estado": {
          "description": "Nueve filas en el orden de clave_estado.",
          "items": {
            "$ref": "#/$defs/fila_estado"
          },
          "maxItems": 9,
          "minItems": 9,
          "type": "array"
        },
        "por_origen": {
          "$ref": "#/$defs/por_origen"
        },
        "por_tipo_vehiculo": {
          "description": "Ocho filas en el orden de clave_vehiculo.",
          "items": {
            "$ref": "#/$defs/fila_vehiculo"
          },
          "maxItems": 8,
          "minItems": 8,
          "type": "array"
        },
        "serie_semanal": {
          "description": "Una fila por semana ISO que toca el periodo, identificada por su lunes, en orden ascendente.",
          "items": {
            "$ref": "#/$defs/fila_semana"
          },
          "maxItems": 54,
          "minItems": 1,
          "type": "array"
        },
        "suprimido": {
          "const": false,
          "type": "boolean"
        },
        "territorio": {
          "$ref": "#/$defs/territorio"
        },
        "version": {
          "const": 1,
          "type": "integer"
        }
      },
      "required": [
        "version",
        "territorio",
        "suprimido",
        "meta",
        "n",
        "por_origen",
        "por_codigo",
        "por_estado",
        "por_tipo_vehiculo",
        "por_dia_franja",
        "serie_semanal",
        "ciudad_n",
        "ciudad_por_codigo",
        "mediana_horas_decision"
      ],
      "type": "object"
    },
    "detalle_suprimido": {
      "additionalProperties": false,
      "description": "Territorio con n suprimida, en su partición o por un ancestro: sin cifras ni particiones.",
      "properties": {
        "meta": {
          "$ref": "#/$defs/meta"
        },
        "suprimido": {
          "const": true,
          "type": "boolean"
        },
        "territorio": {
          "$ref": "#/$defs/territorio"
        },
        "version": {
          "const": 1,
          "type": "integer"
        }
      },
      "required": [
        "version",
        "territorio",
        "suprimido",
        "meta"
      ],
      "type": "object"
    },
    "dia": {
      "description": "Día de la semana ISO en America/Bogota: 1 lunes … 7 domingo.",
      "maximum": 7,
      "minimum": 1,
      "type": "integer"
    },
    "fecha": {
      "description": "Día calendario de America/Bogota (AAAA-MM-DD).",
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
      "type": "string"
    },
    "fila_codigo": {
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "clave": {
              "$ref": "#/$defs/clave_codigo"
            },
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "clave",
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "clave": {
              "$ref": "#/$defs/clave_codigo"
            },
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "clave",
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "fila_dia_franja": {
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "dia": {
              "$ref": "#/$defs/dia"
            },
            "franja": {
              "$ref": "#/$defs/franja"
            },
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "dia",
            "franja",
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "dia": {
              "$ref": "#/$defs/dia"
            },
            "franja": {
              "$ref": "#/$defs/franja"
            },
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "dia",
            "franja",
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "fila_estado": {
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "clave": {
              "$ref": "#/$defs/clave_estado"
            },
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "clave",
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "clave": {
              "$ref": "#/$defs/clave_estado"
            },
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "clave",
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "fila_semana": {
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "semana": {
              "$ref": "#/$defs/fecha"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "semana",
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "n": {
              "type": "null"
            },
            "semana": {
              "$ref": "#/$defs/fecha"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "semana",
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "fila_vehiculo": {
      "oneOf": [
        {
          "additionalProperties": false,
          "properties": {
            "clave": {
              "$ref": "#/$defs/clave_vehiculo"
            },
            "n": {
              "maximum": 2147483647,
              "minimum": 0,
              "type": "integer"
            },
            "suprimido": {
              "const": false,
              "type": "boolean"
            }
          },
          "required": [
            "clave",
            "n",
            "suprimido"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "clave": {
              "$ref": "#/$defs/clave_vehiculo"
            },
            "n": {
              "type": "null"
            },
            "suprimido": {
              "const": true,
              "type": "boolean"
            }
          },
          "required": [
            "clave",
            "n",
            "suprimido"
          ],
          "type": "object"
        }
      ]
    },
    "franja": {
      "description": "Franja de seis horas en America/Bogota sobre recibido_en: 0 de 00 a 06, 1 de 06 a 12, 2 de 12 a 18, 3 de 18 a 24.",
      "maximum": 3,
      "minimum": 0,
      "type": "integer"
    },
    "meta": {
      "additionalProperties": false,
      "description": "Periodo, orígenes, k y filtros con los que se calculó el detalle (mapa_territorial.v1).",
      "properties": {
        "desde": {
          "$ref": "#/$defs/fecha"
        },
        "filtros": {
          "additionalProperties": false,
          "description": "Eco normalizado de los filtros aplicados; null significa sin filtro.",
          "properties": {
            "codigos": {
              "anyOf": [
                {
                  "items": {
                    "maxLength": 14,
                    "minLength": 4,
                    "pattern": "^([A-Z][.][0-9]{2}|sin_clasificar)$",
                    "type": "string"
                  },
                  "maxItems": 200,
                  "type": "array",
                  "uniqueItems": true
                },
                {
                  "type": "null"
                }
              ]
            },
            "estados": {
              "anyOf": [
                {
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
                  "type": "array",
                  "uniqueItems": true
                },
                {
                  "type": "null"
                }
              ]
            },
            "tipos_vehiculo": {
              "anyOf": [
                {
                  "items": {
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
                  "maxItems": 7,
                  "type": "array",
                  "uniqueItems": true
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "estados",
            "codigos",
            "tipos_vehiculo"
          ],
          "type": "object"
        },
        "hasta": {
          "$ref": "#/$defs/fecha"
        },
        "k_minimo": {
          "description": "k aplicado por la función: 1, cifras exactas (DA-97); el mapa territorial es una vista interna del personal de validación y administración. Con k = 1 ninguna cifra sale suprimida; las reglas de supresión del contrato valen para cualquier k.",
          "maximum": 100,
          "minimum": 1,
          "type": "integer"
        },
        "origenes": {
          "$ref": "#/$defs/origenes"
        }
      },
      "required": [
        "desde",
        "hasta",
        "origenes",
        "k_minimo",
        "filtros"
      ],
      "type": "object"
    },
    "origen": {
      "enum": [
        "real",
        "simulado",
        "sin_origen"
      ],
      "type": "string"
    },
    "origenes": {
      "description": "Orígenes seleccionados (p_origenes), sin repetir y en el orden real, simulado, sin_origen (la función lo garantiza; el esquema no puede exigir el orden).",
      "items": {
        "$ref": "#/$defs/origen"
      },
      "maxItems": 3,
      "minItems": 1,
      "type": "array",
      "uniqueItems": true
    },
    "por_origen": {
      "additionalProperties": false,
      "description": "Las tres claves siempre presentes: null si el origen no está en meta.origenes; si lo está, su cifra. Las seleccionadas reparten n con supresión primaria y complementaria en el orden real, simulado, sin_origen; con un solo origen su cifra es n.",
      "properties": {
        "real": {
          "$ref": "#/$defs/cifra_origen"
        },
        "simulado": {
          "$ref": "#/$defs/cifra_origen"
        },
        "sin_origen": {
          "$ref": "#/$defs/cifra_origen"
        }
      },
      "required": [
        "real",
        "simulado",
        "sin_origen"
      ],
      "type": "object"
    },
    "territorio": {
      "additionalProperties": false,
      "allOf": [
        {
          "if": {
            "properties": {
              "nivel": {
                "const": 1
              }
            },
            "required": [
              "nivel"
            ]
          },
          "then": {
            "properties": {
              "id": {
                "pattern": "^M[0-9]{5}$"
              },
              "padre_id": {
                "type": "null"
              },
              "tipo": {
                "const": "municipio"
              }
            }
          }
        },
        {
          "if": {
            "properties": {
              "nivel": {
                "const": 2
              }
            },
            "required": [
              "nivel"
            ]
          },
          "then": {
            "properties": {
              "id": {
                "pattern": "^M[0-9]{5}-C[0-9A-Z]{2,4}$"
              },
              "padre_id": {
                "pattern": "^M[0-9]{5}$",
                "type": "string"
              },
              "tipo": {
                "enum": [
                  "comuna",
                  "corregimiento",
                  "area_especial"
                ]
              }
            }
          }
        },
        {
          "if": {
            "properties": {
              "nivel": {
                "const": 3
              }
            },
            "required": [
              "nivel"
            ]
          },
          "then": {
            "properties": {
              "id": {
                "pattern": "^M[0-9]{5}-C[0-9A-Z]{2,4}-B[0-9A-Z]{1,8}$"
              },
              "padre_id": {
                "pattern": "^M[0-9]{5}-C[0-9A-Z]{2,4}$",
                "type": "string"
              },
              "tipo": {
                "enum": [
                  "barrio",
                  "vereda",
                  "area_institucional",
                  "area_especial"
                ]
              }
            }
          }
        }
      ],
      "description": "Atributos del territorio consultado; el tipo, el formato del id y el padre dependen del nivel (territorios_geojson.v1).",
      "properties": {
        "area_km2": {
          "exclusiveMinimum": 0,
          "maximum": 100000,
          "type": "number"
        },
        "id": {
          "$ref": "#/$defs/territorio_id"
        },
        "nivel": {
          "maximum": 3,
          "minimum": 1,
          "type": "integer"
        },
        "nombre": {
          "maxLength": 120,
          "minLength": 1,
          "type": "string"
        },
        "padre_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ]
        },
        "tipo": {
          "enum": [
            "municipio",
            "comuna",
            "corregimiento",
            "barrio",
            "vereda",
            "area_institucional",
            "area_especial"
          ],
          "type": "string"
        }
      },
      "required": [
        "id",
        "nombre",
        "tipo",
        "nivel",
        "padre_id",
        "area_km2"
      ],
      "type": "object"
    },
    "territorio_id": {
      "description": "Identificador jerárquico de public.territorios (territorios_geojson.v1).",
      "maxLength": 22,
      "minLength": 6,
      "pattern": "^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$",
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/detalle_territorial.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "description": "Detalle de un territorio para el panel del mapa territorial del backoffice: salida de public.detalle_territorial_reportes(p_territorio_id, p_desde, p_hasta, p_origenes, p_estados, p_codigos, p_tipos_vehiculo) (validador y administrador), con los mismos filtros, orígenes y k que mapa_territorial.v1. Si la cifra del territorio está suprimida (en su partición o porque lo está un ancestro), la respuesta es solo {version, territorio, suprimido: true, meta}: ninguna partición, para que no se pueda reconstruir lo que el agregado oculta. Si no, trae n y sus particiones, cada una con las categorías en un orden fijo: por origen (real, simulado, sin_origen), por código (C.02, C.03, C.14, C.24, B.03, otros, sin_clasificar), por estado (el orden del enum, sin purgado), por tipo de vehículo declarado (no_declarado al final), por día ISO × franja de seis horas de America/Bogota sobre recibido_en y por semana ISO; y las cifras de la ciudad para comparar (reportes_dentro y su reparto por código). Cada celda es {n, suprimido}: suprimida con n null. Las cifras son exactas: la función aplica k = 1 (meta.k_minimo, DA-97), así que ninguna sale suprimida. Con cualquier k, cada partición de n lleva supresión primaria (1 a k-1) y complementaria en el orden fijo de sus categorías, nunca por valor (DA-66, DA-73): una a una, la primera celda positiva que siga publicada, hasta que las suprimidas sumen al menos 2k e incluyan alguna no primaria; si no se alcanza, todas, también los ceros. Sin identificadores, ubicaciones ni textos de reportes.",
  "oneOf": [
    {
      "$ref": "#/$defs/detalle_publicado"
    },
    {
      "$ref": "#/$defs/detalle_suprimido"
    }
  ],
  "required": [
    "version",
    "territorio",
    "suprimido",
    "meta"
  ],
  "title": "detalle_territorial.v1",
  "type": "object"
}""",
    'qtpillo_contratos.resumen_territorial_v1.ResumenTerritorialV1': r"""{
  "$defs": {
    "ciudad_id": {
      "description": "Código DANE de la ciudad (public.ciudades.codigo_dane).",
      "maxLength": 5,
      "minLength": 5,
      "pattern": "^[0-9]{5}$",
      "type": "string"
    },
    "fecha": {
      "description": "Día calendario de America/Bogota (AAAA-MM-DD).",
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
      "type": "string"
    },
    "fila_codigo": {
      "additionalProperties": false,
      "properties": {
        "codigo": {
          "maxLength": 14,
          "minLength": 4,
          "pattern": "^([A-Z][.][0-9]{2}|sin_clasificar)$",
          "type": "string"
        },
        "n": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        },
        "n_anterior": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "codigo",
        "n",
        "n_anterior"
      ],
      "type": "object"
    },
    "fila_dia_hora": {
      "additionalProperties": false,
      "properties": {
        "dia": {
          "maximum": 7,
          "minimum": 1,
          "type": "integer"
        },
        "hora": {
          "maximum": 23,
          "minimum": 0,
          "type": "integer"
        },
        "n": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "dia",
        "hora",
        "n"
      ],
      "type": "object"
    },
    "fila_estado": {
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
            "duplicado"
          ],
          "type": "string"
        },
        "n": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "estado",
        "n"
      ],
      "type": "object"
    },
    "fila_vehiculo": {
      "additionalProperties": false,
      "properties": {
        "n": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        },
        "tipo": {
          "enum": [
            "carro",
            "moto",
            "taxi",
            "bus",
            "camion",
            "bicicleta",
            "otro",
            "no_declarado"
          ],
          "type": "string"
        }
      },
      "required": [
        "tipo",
        "n"
      ],
      "type": "object"
    },
    "filtros": {
      "additionalProperties": false,
      "description": "Eco normalizado de los filtros aplicados; null significa sin filtro. sin_clasificar selecciona los reportes sin clasificación vigente.",
      "properties": {
        "codigos": {
          "anyOf": [
            {
              "items": {
                "maxLength": 14,
                "minLength": 4,
                "pattern": "^([A-Z][.][0-9]{2}|sin_clasificar)$",
                "type": "string"
              },
              "maxItems": 200,
              "type": "array",
              "uniqueItems": true
            },
            {
              "type": "null"
            }
          ]
        },
        "estados": {
          "anyOf": [
            {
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
              "type": "array",
              "uniqueItems": true
            },
            {
              "type": "null"
            }
          ]
        },
        "tipos_vehiculo": {
          "anyOf": [
            {
              "items": {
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
              "maxItems": 7,
              "type": "array",
              "uniqueItems": true
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "estados",
        "codigos",
        "tipos_vehiculo"
      ],
      "type": "object"
    },
    "origen": {
      "enum": [
        "real",
        "simulado",
        "sin_origen"
      ],
      "type": "string"
    },
    "origenes": {
      "description": "Orígenes seleccionados (p_origenes), sin repetir y en el orden real, simulado, sin_origen (la función lo garantiza; el esquema no puede exigir el orden).",
      "items": {
        "$ref": "#/$defs/origen"
      },
      "maxItems": 3,
      "minItems": 1,
      "type": "array",
      "uniqueItems": true
    },
    "territorio_id": {
      "description": "Identificador jerárquico de public.territorios (territorios_geojson.v1).",
      "maxLength": 22,
      "minLength": 6,
      "pattern": "^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$",
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/resumen_territorial.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Lectura estratégica del alcance del mapa territorial del backoffice: salida de public.resumen_territorial_reportes(p_ciudad_id, p_desde, p_hasta, p_nivel, p_padre_id, p_origenes, p_estados, p_codigos, p_tipos_vehiculo) (validador y administrador), con los mismos argumentos, errores, periodo anterior y reglas de conteo que mapa_territorial.v1: cada reporte cuenta a lo sumo en una hoja (la que cubre su ubicación; empate por el menor id), días de America/Bogota sobre recibido_en, purgado nunca cuenta y el origen es el origen_dato del análisis de su score vigente o sin_origen. El alcance son los reportes de las hojas bajo alcance_id (todas las hojas de la ciudad si alcance_id es null), así que n es reportes_alcance de mapa_territorial.v1 con los mismos argumentos. Cifras exactas, sin supresión: es una vista interna del personal de validación y administración (DA-97). Sin identificadores, ubicaciones, placas ni textos de reportes.",
  "properties": {
    "decision": {
      "additionalProperties": false,
      "description": "Reportes del alcance en el periodo con decision_final_en: cuántos, cuántos aprobados y rechazados, y la mediana y el percentil 90 (continuo) de horas entre recibido_en y decision_final_en, con un decimal; null sin decididos.",
      "properties": {
        "aprobados": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        },
        "decididos": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        },
        "mediana_horas": {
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
        "p90_horas": {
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
        "rechazados": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "decididos",
        "aprobados",
        "rechazados",
        "mediana_horas",
        "p90_horas"
      ],
      "type": "object"
    },
    "meta": {
      "additionalProperties": false,
      "properties": {
        "alcance_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ],
          "description": "Territorio que forma el alcance: padre_id si se pidió; el municipio de la ciudad (M<DANE>) en los niveles 2 y 3 sin padre; null en el nivel 1 sin padre, donde el alcance es todo lo mapeado."
        },
        "anterior_desde": {
          "$ref": "#/$defs/fecha"
        },
        "anterior_hasta": {
          "$ref": "#/$defs/fecha"
        },
        "ciudad_id": {
          "$ref": "#/$defs/ciudad_id"
        },
        "desde": {
          "$ref": "#/$defs/fecha"
        },
        "filtros": {
          "$ref": "#/$defs/filtros"
        },
        "hasta": {
          "$ref": "#/$defs/fecha"
        },
        "nivel": {
          "description": "Nivel de los territorios de la respuesta (1 municipio, 2 comuna o corregimiento, 3 barrio o vereda).",
          "maximum": 3,
          "minimum": 1,
          "type": "integer"
        },
        "origenes": {
          "$ref": "#/$defs/origenes"
        },
        "padre_id": {
          "anyOf": [
            {
              "$ref": "#/$defs/territorio_id"
            },
            {
              "type": "null"
            }
          ],
          "description": "Territorio cuyos descendientes del nivel pedido forman el alcance; null, el nivel completo de la ciudad."
        }
      },
      "required": [
        "ciudad_id",
        "nivel",
        "padre_id",
        "alcance_id",
        "desde",
        "hasta",
        "anterior_desde",
        "anterior_hasta",
        "origenes",
        "filtros"
      ],
      "type": "object"
    },
    "n": {
      "description": "Reportes del alcance en el periodo con los filtros y orígenes.",
      "maximum": 2147483647,
      "minimum": 0,
      "type": "integer"
    },
    "n_anterior": {
      "description": "Reportes del alcance en el periodo anterior de igual número de días.",
      "maximum": 2147483647,
      "minimum": 0,
      "type": "integer"
    },
    "por_codigo": {
      "description": "Una fila por código de infracción de la clasificación vigente con reportes en el periodo o en el anterior (sin_clasificar para los reportes sin clasificación), ordenadas por n descendente, luego n_anterior descendente y luego código. Las n suman n y las n_anterior suman n_anterior.",
      "items": {
        "$ref": "#/$defs/fila_codigo"
      },
      "maxItems": 201,
      "type": "array"
    },
    "por_dia_hora": {
      "description": "Ciento sesenta y ocho filas (día ISO 1 lunes a 7 domingo × hora 0 a 23 de America/Bogota sobre recibido_en), en orden de día y hora; sus n suman n.",
      "items": {
        "$ref": "#/$defs/fila_dia_hora"
      },
      "maxItems": 168,
      "minItems": 168,
      "type": "array"
    },
    "por_estado": {
      "description": "Nueve filas en el orden del enum estado_reporte sin purgado; sus n suman n.",
      "items": {
        "$ref": "#/$defs/fila_estado"
      },
      "maxItems": 9,
      "minItems": 9,
      "type": "array"
    },
    "por_tipo_vehiculo": {
      "description": "Ocho filas: los tipos del enum tipo_vehiculo en su orden y no_declarado al final; sus n suman n.",
      "items": {
        "$ref": "#/$defs/fila_vehiculo"
      },
      "maxItems": 8,
      "minItems": 8,
      "type": "array"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "meta",
    "n",
    "n_anterior",
    "por_codigo",
    "por_estado",
    "por_tipo_vehiculo",
    "por_dia_hora",
    "decision"
  ],
  "title": "resumen_territorial.v1",
  "type": "object"
}""",
    'qtpillo_contratos.metricas_evaluacion_continua_v1.MetricasEvaluacionContinuaV1': r"""{
  "$defs": {
    "banda": {
      "enum": [
        "descartar",
        "revisar",
        "aceptar"
      ],
      "type": "string"
    },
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
    "codigo": {
      "maxLength": 4,
      "minLength": 4,
      "pattern": "^[A-H][.][0-9]{2}$",
      "type": "string"
    },
    "conteo": {
      "minimum": 0,
      "type": "integer"
    },
    "conteo_positivo": {
      "minimum": 1,
      "type": "integer"
    },
    "dia": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    },
    "fuente": {
      "enum": [
        "vlm",
        "motor_reglas",
        "neurocnt"
      ],
      "type": "string"
    },
    "grupo_decision": {
      "additionalProperties": false,
      "description": "Reportes del grupo con la señal evaluada y mediana de su puntaje mínimo por reporte (null sin reportes).",
      "properties": {
        "puntaje_p50": {
          "$ref": "#/$defs/puntaje"
        },
        "reportes": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "reportes",
        "puntaje_p50"
      ],
      "type": "object"
    },
    "ms": {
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
    "puntaje": {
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
    "resultado": {
      "enum": [
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado_humano",
        "duplicado_ia",
        "descartado_ia",
        "en_espera",
        "en_proceso"
      ],
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/metricas_evaluacion_continua.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Evaluación continua del motor frente a la decisión humana para la subpestaña Producción de /backoffice/metricas: salida de public.metricas_evaluacion_continua(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado: el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en universo.sin_origen. Cada bloque se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Solo conteos, percentiles, umbrales y códigos de catálogo: sin placas, identificadores de reportes, autores o validadores, coordenadas ni textos. La estadística (Wilson, AUC, simulador de umbrales) se calcula en la web a partir de estos conteos.",
  "properties": {
    "ciudad_id": {
      "anyOf": [
        {
          "maxLength": 5,
          "minLength": 5,
          "pattern": "^[0-9]{5}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Código DANE de la ciudad filtrada; null sin filtro."
    },
    "clasificacion": {
      "additionalProperties": false,
      "description": "Concordancia de la clasificación de IA con el código que confirma la persona. aprobaciones: reportes cuya última decisión es aprobar. pares: una fila por combinación de código propuesto por la clasificación que la decisión tuvo a la vista (null si no hubo o no proponía código), su fuente (null si la decisión no tuvo clasificación a la vista), código confirmado y en_candidatas (el código confirmado aparece en alguna clasificación no humana del análisis vigente), con n aprobaciones.",
      "properties": {
        "aprobaciones": {
          "$ref": "#/$defs/conteo"
        },
        "pares": {
          "items": {
            "additionalProperties": false,
            "if": {
              "properties": {
                "fuente": {
                  "type": "null"
                }
              }
            },
            "properties": {
              "confirmado": {
                "$ref": "#/$defs/codigo"
              },
              "en_candidatas": {
                "type": "boolean"
              },
              "fuente": {
                "anyOf": [
                  {
                    "$ref": "#/$defs/fuente"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "n": {
                "$ref": "#/$defs/conteo_positivo"
              },
              "propuesto": {
                "anyOf": [
                  {
                    "$ref": "#/$defs/codigo"
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "propuesto",
              "fuente",
              "confirmado",
              "en_candidatas",
              "n"
            ],
            "then": {
              "properties": {
                "propuesto": {
                  "type": "null"
                }
              }
            },
            "type": "object"
          },
          "maxItems": 4096,
          "type": "array"
        }
      },
      "required": [
        "aprobaciones",
        "pares"
      ],
      "type": "object"
    },
    "costo": {
      "additionalProperties": false,
      "description": "Consumo de modelos en todas las corridas de análisis de los reportes del origen (también las no vigentes); una corrida pendiente sin origen declarado cuenta como simulado. corridas: corridas contadas. componentes: una fila por componente presente con llamadas, cuántas registran costo, tokens de entrada y salida y costo_usd sumado (null cuando ninguna llamada registra costo).",
      "properties": {
        "componentes": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "componente": {
                "enum": [
                  "clasificacion_vlm",
                  "neurocnt_extraccion",
                  "neurocnt_evaluacion"
                ],
                "type": "string"
              },
              "con_costo": {
                "$ref": "#/$defs/conteo"
              },
              "costo_usd": {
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
              "llamadas": {
                "$ref": "#/$defs/conteo"
              },
              "tokens_entrada": {
                "$ref": "#/$defs/conteo"
              },
              "tokens_salida": {
                "$ref": "#/$defs/conteo"
              }
            },
            "required": [
              "componente",
              "llamadas",
              "con_costo",
              "tokens_entrada",
              "tokens_salida",
              "costo_usd"
            ],
            "type": "object"
          },
          "maxItems": 3,
          "type": "array"
        },
        "corridas": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "corridas",
        "componentes"
      ],
      "type": "object"
    },
    "desde": {
      "$ref": "#/$defs/dia"
    },
    "etapas": {
      "description": "Etapas de los análisis vigentes, una fila por etapa presente: orden típico en la corrida (mediana de analisis_etapas.orden), corridas en que aparece, cuántas terminaron ok, omitidas o fallidas, p50_ms y p95_ms de duración de las ok (percentile_cont; null sin ninguna ok) y las omisiones por motivo.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "corridas": {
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
              "comparador_vehiculo"
            ],
            "type": "string"
          },
          "fallidas": {
            "$ref": "#/$defs/conteo"
          },
          "ok": {
            "$ref": "#/$defs/conteo"
          },
          "omisiones": {
            "items": {
              "additionalProperties": false,
              "properties": {
                "motivo": {
                  "enum": [
                    "sin_sospecha_previa",
                    "fuente_externa_no_disponible",
                    "dato_ausente",
                    "no_aplica",
                    "desactivada_por_configuracion",
                    "senal_bloqueante_no_calculable",
                    "recurso_no_accesible"
                  ],
                  "type": "string"
                },
                "n": {
                  "$ref": "#/$defs/conteo_positivo"
                }
              },
              "required": [
                "motivo",
                "n"
              ],
              "type": "object"
            },
            "maxItems": 7,
            "type": "array"
          },
          "omitidas": {
            "$ref": "#/$defs/conteo"
          },
          "orden": {
            "maximum": 32,
            "minimum": 1,
            "type": "integer"
          },
          "p50_ms": {
            "$ref": "#/$defs/ms"
          },
          "p95_ms": {
            "$ref": "#/$defs/ms"
          }
        },
        "required": [
          "etapa",
          "orden",
          "corridas",
          "ok",
          "omitidas",
          "fallidas",
          "p50_ms",
          "p95_ms",
          "omisiones"
        ],
        "type": "object"
      },
      "maxItems": 17,
      "type": "array"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "guardrails": {
      "description": "Alertas de los guardrails en las clasificaciones no humanas de los análisis vigentes, una fila por fuente presente: clasificaciones de esa fuente, cuántas tienen el esquema de salida válido y cuántas marcan cada alerta (texto en la imagen, inyección sospechada, salida truncada, código fuera del catálogo). No hay verdad de terreno: son tasas de alerta, no de acierto.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "clasificaciones": {
            "$ref": "#/$defs/conteo"
          },
          "esquema_valido": {
            "$ref": "#/$defs/conteo"
          },
          "fuente": {
            "$ref": "#/$defs/fuente"
          },
          "fuera_de_catalogo": {
            "$ref": "#/$defs/conteo"
          },
          "inyeccion_sospechosa": {
            "$ref": "#/$defs/conteo"
          },
          "salida_truncada": {
            "$ref": "#/$defs/conteo"
          },
          "texto_en_imagen": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "fuente",
          "clasificaciones",
          "esquema_valido",
          "texto_en_imagen",
          "inyeccion_sospechosa",
          "salida_truncada",
          "fuera_de_catalogo"
        ],
        "type": "object"
      },
      "maxItems": 3,
      "type": "array"
    },
    "hasta": {
      "$ref": "#/$defs/dia"
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    },
    "placa": {
      "additionalProperties": false,
      "description": "Lectura de placa del vehículo objetivo de cada reporte (conteos, nunca la placa). La lectura es la del reporte y puede provenir de una corrida anterior del mismo reporte, no necesariamente del análisis vigente. vehiculos_objetivo; intentadas (intento distinto de no_intentada), obtenidas, sin_resultado y en_curso por estado del intento; con_placa (lectura presente), legibles (hoy coincide con con_placa), consulta_fallida; confianza_p50 de la lectura (0 a 1, null sin lecturas con confianza) y con_confianza, las lecturas que la registran. La purga de un reporte anula su placa: con_placa baja con la retención mientras obtenidas se conserva.",
      "properties": {
        "con_confianza": {
          "$ref": "#/$defs/conteo"
        },
        "con_placa": {
          "$ref": "#/$defs/conteo"
        },
        "confianza_p50": {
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
        "consulta_fallida": {
          "$ref": "#/$defs/conteo"
        },
        "en_curso": {
          "$ref": "#/$defs/conteo"
        },
        "intentadas": {
          "$ref": "#/$defs/conteo"
        },
        "legibles": {
          "$ref": "#/$defs/conteo"
        },
        "obtenidas": {
          "$ref": "#/$defs/conteo"
        },
        "sin_resultado": {
          "$ref": "#/$defs/conteo"
        },
        "vehiculos_objetivo": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "vehiculos_objetivo",
        "intentadas",
        "obtenidas",
        "sin_resultado",
        "en_curso",
        "con_placa",
        "legibles",
        "consulta_fallida",
        "confianza_p50",
        "con_confianza"
      ],
      "type": "object"
    },
    "senales": {
      "description": "Salud de las señales anti-fraude en los análisis vigentes, una fila por señal del catálogo presente: familia, clave y política; la política es la efectiva en el perfil del score vigente más reciente del universo (antifraude.politica_senal_perfil), no la del catálogo. mediciones (todas las filas de la señal; la diferencia con evaluadas + omitidas + fallidas son mediciones en sombra); vetos: una entrada por evidencia vetada por la señal en los scores vigentes, no reportes; puntaje_p50 de las evaluadas; aprobados y rechazados_fraude comparan el puntaje mínimo por reporte entre los reportes aprobados y los rechazados por fraude_sospechado.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "aprobados": {
            "$ref": "#/$defs/grupo_decision"
          },
          "clave": {
            "maxLength": 60,
            "minLength": 2,
            "pattern": "^[a-z][a-z0-9_]{1,59}$",
            "type": "string"
          },
          "evaluadas": {
            "$ref": "#/$defs/conteo"
          },
          "fallidas": {
            "$ref": "#/$defs/conteo"
          },
          "familia": {
            "enum": [
              "metadatos",
              "gps_hora",
              "contexto",
              "duplicado",
              "recaptura",
              "ia_generada",
              "splicing",
              "procedencia",
              "hash_cliente",
              "calidad",
              "captura"
            ],
            "type": "string"
          },
          "mediciones": {
            "$ref": "#/$defs/conteo"
          },
          "omitidas": {
            "$ref": "#/$defs/conteo"
          },
          "politica": {
            "enum": [
              "bloqueante",
              "degradante",
              "informativa"
            ],
            "type": "string"
          },
          "puntaje_p50": {
            "$ref": "#/$defs/puntaje"
          },
          "rechazados_fraude": {
            "$ref": "#/$defs/grupo_decision"
          },
          "vetos": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "familia",
          "clave",
          "politica",
          "mediciones",
          "evaluadas",
          "omitidas",
          "fallidas",
          "vetos",
          "puntaje_p50",
          "aprobados",
          "rechazados_fraude"
        ],
        "type": "object"
      },
      "maxItems": 64,
      "type": "array"
    },
    "total": {
      "additionalProperties": false,
      "description": "Duración total de los análisis vigentes completados: corridas medidas y sus percentiles 50 y 95 en milisegundos (null sin corridas).",
      "properties": {
        "corridas": {
          "$ref": "#/$defs/conteo"
        },
        "p50_ms": {
          "$ref": "#/$defs/ms"
        },
        "p95_ms": {
          "$ref": "#/$defs/ms"
        }
      },
      "required": [
        "corridas",
        "p50_ms",
        "p95_ms"
      ],
      "type": "object"
    },
    "triage": {
      "description": "Distribución del score vigente frente al resultado: una fila por combinación presente de score entero (floor del score, 100 como máximo), banda del score, resultado y motivo, con n reportes. resultado: aprobado, rechazado o devuelto por el estado del reporte; duplicado_humano si la última decisión fue marcar_duplicado y duplicado_ia si no; descartado_ia para el descarte automático; en_espera para en_revision; en_proceso para el resto. motivo es la categoria_motivo de la última decisión cuando el resultado es rechazado o devuelto, y null en cualquier otro resultado. Sin repetir la combinación; una combinación ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "else": {
          "properties": {
            "motivo": {
              "type": "null"
            }
          }
        },
        "if": {
          "properties": {
            "resultado": {
              "enum": [
                "rechazado",
                "devuelto"
              ]
            }
          }
        },
        "properties": {
          "banda": {
            "$ref": "#/$defs/banda"
          },
          "motivo": {
            "anyOf": [
              {
                "$ref": "#/$defs/categoria_motivo"
              },
              {
                "type": "null"
              }
            ]
          },
          "n": {
            "$ref": "#/$defs/conteo_positivo"
          },
          "resultado": {
            "$ref": "#/$defs/resultado"
          },
          "score": {
            "maximum": 100,
            "minimum": 0,
            "type": "integer"
          }
        },
        "required": [
          "score",
          "banda",
          "resultado",
          "motivo",
          "n"
        ],
        "then": {
          "properties": {
            "motivo": {
              "$ref": "#/$defs/categoria_motivo"
            }
          }
        },
        "type": "object"
      },
      "maxItems": 6060,
      "type": "array"
    },
    "umbrales": {
      "description": "Umbrales de los perfiles de ejecución con los que se calcularon los scores vigentes del universo: una fila por perfil y par de umbrales, con los reportes que puntuó y el instante de su último cálculo. La web toma como umbral vigente el de ultimo_calculo más reciente.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "perfil_clave": {
            "maxLength": 40,
            "minLength": 17,
            "pattern": "^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$",
            "type": "string"
          },
          "reportes": {
            "$ref": "#/$defs/conteo_positivo"
          },
          "ultimo_calculo": {
            "format": "date-time",
            "maxLength": 40,
            "minLength": 1,
            "type": "string"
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
          "perfil_clave",
          "umbral_bajo",
          "umbral_alto",
          "reportes",
          "ultimo_calculo"
        ],
        "type": "object"
      },
      "maxItems": 50,
      "type": "array"
    },
    "universo": {
      "additionalProperties": false,
      "description": "reportes: reportes del origen en el rango; con_decision: cuántos de ellos tienen al menos una decisión humana, también los devueltos (una decisión no es necesariamente final); sin_origen: reportes del rango (y de la ciudad) sin score vigente, que no entran en ningún otro bloque y son los mismos para real y simulado.",
      "properties": {
        "con_decision": {
          "$ref": "#/$defs/conteo"
        },
        "reportes": {
          "$ref": "#/$defs/conteo"
        },
        "sin_origen": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "reportes",
        "con_decision",
        "sin_origen"
      ],
      "type": "object"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "origen",
    "desde",
    "hasta",
    "ciudad_id",
    "generado_en",
    "universo",
    "triage",
    "umbrales",
    "clasificacion",
    "guardrails",
    "costo",
    "etapas",
    "total",
    "senales",
    "placa"
  ],
  "title": "metricas_evaluacion_continua.v1",
  "type": "object"
}""",
    'qtpillo_contratos.metricas_impacto_v1.MetricasImpactoV1': r"""{
  "$defs": {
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
    "conteo": {
      "minimum": 0,
      "type": "integer"
    },
    "conteo_positivo": {
      "minimum": 1,
      "type": "integer"
    },
    "dia": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/metricas_impacto.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Analítica de impacto del piloto para la vista Infracciones y ciudadanía de /backoffice/metricas: salida de public.metricas_impacto(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado: el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en universo.sin_origen. Cada bloque se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Conteos exactos, sin supresión por k, porque la vista es interna; aun así la respuesta no contiene placas, identificadores de reportes, autores o validadores, coordenadas ni textos: las personas y las placas aparecen solo como cantidades agregadas.",
  "properties": {
    "ciudad_id": {
      "anyOf": [
        {
          "maxLength": 5,
          "minLength": 5,
          "pattern": "^[0-9]{5}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Código DANE de la ciudad filtrada; null sin filtro."
    },
    "ciudadania": {
      "additionalProperties": false,
      "description": "Participación ciudadana agregada, nunca por persona: autores distintos del universo; nuevos y recurrentes (con algún reporte recibido antes de desde, de cualquier origen y ciudad: el origen describe al motor, no a la persona); anonimas y registradas según el estado actual de la cuenta del autor; tramos por número de reportes del autor en el rango, siempre los cuatro en el orden 1, 2-3, 4-9, 10+, con sus autores, reportes, aprobados y rechazados; con_relato: reportes con descripción del ciudadano (baja con la retención, porque la purga anula el relato); con_tipo_declarado: reportes con tipo de vehículo declarado; avisos: reportes por versión del aviso legal aceptado.",
      "properties": {
        "anonimas": {
          "$ref": "#/$defs/conteo"
        },
        "autores": {
          "$ref": "#/$defs/conteo"
        },
        "avisos": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "reportes": {
                "$ref": "#/$defs/conteo_positivo"
              },
              "version": {
                "maxLength": 20,
                "minLength": 10,
                "pattern": "^[0-9]{4}-[0-9]{2}-v[0-9]+$",
                "type": "string"
              }
            },
            "required": [
              "version",
              "reportes"
            ],
            "type": "object"
          },
          "maxItems": 20,
          "type": "array"
        },
        "con_relato": {
          "$ref": "#/$defs/conteo"
        },
        "con_tipo_declarado": {
          "$ref": "#/$defs/conteo"
        },
        "nuevos": {
          "$ref": "#/$defs/conteo"
        },
        "recurrentes": {
          "$ref": "#/$defs/conteo"
        },
        "registradas": {
          "$ref": "#/$defs/conteo"
        },
        "tramos": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "aprobados": {
                "$ref": "#/$defs/conteo"
              },
              "autores": {
                "$ref": "#/$defs/conteo"
              },
              "rechazados": {
                "$ref": "#/$defs/conteo"
              },
              "reportes": {
                "$ref": "#/$defs/conteo"
              },
              "tramo": {
                "enum": [
                  "1",
                  "2-3",
                  "4-9",
                  "10+"
                ],
                "type": "string"
              }
            },
            "required": [
              "tramo",
              "autores",
              "reportes",
              "aprobados",
              "rechazados"
            ],
            "type": "object"
          },
          "maxItems": 4,
          "minItems": 4,
          "type": "array"
        }
      },
      "required": [
        "autores",
        "nuevos",
        "recurrentes",
        "anonimas",
        "registradas",
        "tramos",
        "con_relato",
        "con_tipo_declarado",
        "avisos"
      ],
      "type": "object"
    },
    "decisiones": {
      "description": "Todas las decisiones humanas sobre los reportes del universo, una fila por combinación presente de acción, categoria_motivo (obligatoria al rechazar o devolver; null si la decisión no la lleva) y vía, con n decisiones. Sin validadores ni textos de motivo.",
      "items": {
        "additionalProperties": false,
        "if": {
          "properties": {
            "accion": {
              "enum": [
                "rechazar",
                "devolver"
              ]
            }
          }
        },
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
                "$ref": "#/$defs/categoria_motivo"
              },
              {
                "type": "null"
              }
            ]
          },
          "n": {
            "$ref": "#/$defs/conteo_positivo"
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
          "categoria_motivo",
          "via",
          "n"
        ],
        "then": {
          "properties": {
            "categoria_motivo": {
              "$ref": "#/$defs/categoria_motivo"
            }
          }
        },
        "type": "object"
      },
      "maxItems": 96,
      "type": "array"
    },
    "desde": {
      "$ref": "#/$defs/dia"
    },
    "flujo": {
      "description": "Recorrido recibidos → banda del score vigente → resultado: una fila por par presente de banda y resultado con n reportes (resultado con el mismo significado que en metricas_evaluacion_continua.v1). Sin repetir el par; un par ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "banda": {
            "enum": [
              "descartar",
              "revisar",
              "aceptar"
            ],
            "type": "string"
          },
          "n": {
            "$ref": "#/$defs/conteo_positivo"
          },
          "resultado": {
            "enum": [
              "aprobado",
              "rechazado",
              "devuelto",
              "duplicado_humano",
              "duplicado_ia",
              "descartado_ia",
              "en_espera",
              "en_proceso"
            ],
            "type": "string"
          }
        },
        "required": [
          "banda",
          "resultado",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 24,
      "type": "array"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "hasta": {
      "$ref": "#/$defs/dia"
    },
    "infracciones": {
      "additionalProperties": false,
      "description": "Infracciones por código oficial. La propuesta principal de un reporte es la clasificación no humana de su análisis vigente con código de mayor confianza; puede diferir de la clasificación que la persona tuvo a la vista al decidir (la de clasificacion.pares en metricas_evaluacion_continua.v1). sin_propuesta: reportes sin esa propuesta. codigos: una fila por código presente con los reportes que lo tienen como propuesta principal (propuestos) y, entre ellos, aprobados, rechazados y en_espera por su resultado; confirmados cuenta las aprobaciones cuyo código confirmado por la persona es ese código, tuvieran o no esa propuesta.",
      "properties": {
        "codigos": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "aprobados": {
                "$ref": "#/$defs/conteo"
              },
              "codigo": {
                "maxLength": 4,
                "minLength": 4,
                "pattern": "^[A-H][.][0-9]{2}$",
                "type": "string"
              },
              "confirmados": {
                "$ref": "#/$defs/conteo"
              },
              "en_espera": {
                "$ref": "#/$defs/conteo"
              },
              "propuestos": {
                "$ref": "#/$defs/conteo"
              },
              "rechazados": {
                "$ref": "#/$defs/conteo"
              }
            },
            "required": [
              "codigo",
              "propuestos",
              "aprobados",
              "rechazados",
              "en_espera",
              "confirmados"
            ],
            "type": "object"
          },
          "maxItems": 64,
          "type": "array"
        },
        "sin_propuesta": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "sin_propuesta",
        "codigos"
      ],
      "type": "object"
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    },
    "placas": {
      "additionalProperties": false,
      "description": "Placas del vehículo objetivo como cantidades, nunca sus valores. La lectura es la del reporte y puede provenir de una corrida anterior del mismo reporte; la purga anula la placa, así que con_placa y distintas bajan con la retención. vehiculos_objetivo, con_placa (lectura presente) y distintas; reincidencia por número de reportes de la misma placa en el rango, siempre los tres tramos en el orden 1, 2, 3+ con las placas de cada uno; pares_autor_placa_repetidos: pares de autor y placa con dos o más reportes.",
      "properties": {
        "con_placa": {
          "$ref": "#/$defs/conteo"
        },
        "distintas": {
          "$ref": "#/$defs/conteo"
        },
        "pares_autor_placa_repetidos": {
          "$ref": "#/$defs/conteo"
        },
        "reincidencia": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "placas": {
                "$ref": "#/$defs/conteo"
              },
              "tramo": {
                "enum": [
                  "1",
                  "2",
                  "3+"
                ],
                "type": "string"
              }
            },
            "required": [
              "tramo",
              "placas"
            ],
            "type": "object"
          },
          "maxItems": 3,
          "minItems": 3,
          "type": "array"
        },
        "vehiculos_objetivo": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "vehiculos_objetivo",
        "con_placa",
        "distintas",
        "reincidencia",
        "pares_autor_placa_repetidos"
      ],
      "type": "object"
    },
    "universo": {
      "additionalProperties": false,
      "description": "reportes: reportes del origen en el rango; decididos: cuántos de ellos tienen al menos una decisión humana, también los devueltos (una decisión no es necesariamente final); sin_origen: reportes del rango (y de la ciudad) sin score vigente, que no entran en ningún otro bloque y son los mismos para real y simulado.",
      "properties": {
        "decididos": {
          "$ref": "#/$defs/conteo"
        },
        "reportes": {
          "$ref": "#/$defs/conteo"
        },
        "sin_origen": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "reportes",
        "decididos",
        "sin_origen"
      ],
      "type": "object"
    },
    "vehiculos": {
      "description": "Tipo de vehículo que declara la persona (no_declarado si no lo indicó) frente al tipo del vehículo objetivo detectado (no_detectado si no hay); el tipo detectado es el del reporte y puede provenir de una corrida anterior del mismo reporte: una fila por par presente con n reportes. Sin repetir el par; un par ausente vale 0.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "declarado": {
            "enum": [
              "carro",
              "moto",
              "taxi",
              "bus",
              "camion",
              "bicicleta",
              "otro",
              "no_declarado"
            ],
            "type": "string"
          },
          "detectado": {
            "enum": [
              "carro",
              "moto",
              "taxi",
              "bus",
              "camion",
              "bicicleta",
              "otro",
              "no_detectado"
            ],
            "type": "string"
          },
          "n": {
            "$ref": "#/$defs/conteo_positivo"
          }
        },
        "required": [
          "declarado",
          "detectado",
          "n"
        ],
        "type": "object"
      },
      "maxItems": 64,
      "type": "array"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "origen",
    "desde",
    "hasta",
    "ciudad_id",
    "generado_en",
    "universo",
    "flujo",
    "infracciones",
    "vehiculos",
    "ciudadania",
    "placas",
    "decisiones"
  ],
  "title": "metricas_impacto.v1",
  "type": "object"
}""",
    'qtpillo_contratos.voz_solicitud_v1.VozSolicitudV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/voz_solicitud.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Cuerpo de POST /v1/voz/audio: un fragmento de texto de la pantalla que la web quiere oír con la voz de QTPillo (DA-74). La web parte la lectura en frases de hasta 300 caracteres y pide una a la vez. El texto es transitorio: el servidor lo sintetiza en memoria y no lo guarda ni lo registra, ni en logs ni en caché, y tampoco guarda el audio. La API puede exigir un tope menor (QTPILLO_VOZ_MAX_CARACTERES, publicado en voz_estado.v1.max_caracteres) y rechaza con 422 el texto sin nada pronunciable.",
  "properties": {
    "texto": {
      "description": "Texto a leer, de 1 a 300 caracteres con al menos uno que no sea espacio.",
      "maxLength": 300,
      "minLength": 1,
      "pattern": "\\S",
      "type": "string"
    },
    "velocidad": {
      "description": "Velocidad de lectura relativa a la natural de la voz: 0.75 más lenta, 1 natural, 1.25 más rápida.",
      "enum": [
        0.75,
        1,
        1.25
      ],
      "type": "number"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "texto",
    "velocidad"
  ],
  "title": "voz_solicitud.v1",
  "type": "object"
}""",
    'qtpillo_contratos.voz_estado_v1.VozEstadoV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/voz_estado.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Respuesta de GET /v1/voz: si la voz de QTPillo está lista en este proceso de la API y con qué límites (DA-74). disponible es false mientras el modelo carga al arrancar, si falta, si no carga o si la voz está deshabilitada; entonces la web usa las voces del dispositivo. Sin rutas, versiones de bibliotecas ni datos de quien pregunta.",
  "properties": {
    "disponible": {
      "description": "true solo cuando POST /v1/voz/audio puede sintetizar.",
      "type": "boolean"
    },
    "idioma": {
      "description": "Etiqueta BCP 47 del idioma de la voz, por ejemplo es-ES.",
      "maxLength": 16,
      "minLength": 2,
      "pattern": "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$",
      "type": "string"
    },
    "max_caracteres": {
      "description": "Caracteres admitidos por petición en voz_solicitud.v1.texto.",
      "maximum": 1000,
      "minimum": 1,
      "type": "integer"
    },
    "velocidades": {
      "description": "Velocidades que admite voz_solicitud.v1.velocidad, de menor a mayor.",
      "items": {
        "enum": [
          0.75,
          1,
          1.25
        ],
        "type": "number"
      },
      "maxItems": 3,
      "minItems": 1,
      "type": "array",
      "uniqueItems": true
    },
    "version": {
      "const": 1,
      "type": "integer"
    },
    "voz": {
      "description": "Nombre de la voz configurada, por ejemplo es_ES-carlfm-x_low; se publica aunque no esté disponible.",
      "maxLength": 64,
      "minLength": 1,
      "pattern": "^[A-Za-z0-9._-]{1,64}$",
      "type": "string"
    }
  },
  "required": [
    "version",
    "disponible",
    "voz",
    "idioma",
    "max_caracteres",
    "velocidades"
  ],
  "title": "voz_estado.v1",
  "type": "object"
}""",
    'qtpillo_contratos.metricas_retroalimentacion_v1.MetricasRetroalimentacionV1': r"""{
  "$defs": {
    "campo": {
      "enum": [
        "placa",
        "tipo_vehiculo",
        "color",
        "marca",
        "vehiculo_objetivo",
        "infraccion",
        "hecho_visual",
        "evaluacion_autenticidad",
        "senal",
        "contexto",
        "otro"
      ],
      "type": "string"
    },
    "conteo": {
      "minimum": 0,
      "type": "integer"
    },
    "conteo_positivo": {
      "minimum": 1,
      "type": "integer"
    },
    "dia": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    },
    "fuente": {
      "enum": [
        "ocr",
        "analisis",
        "declarado",
        "dispositivo",
        "vlm",
        "motor_reglas",
        "neurocnt",
        "neurocnt_percepcion",
        "pixelguard",
        "contexto",
        "sistema"
      ],
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/metricas_retroalimentacion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Acierto de las sugerencias del sistema según la retroalimentación del equipo: salida de public.metricas_retroalimentacion(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validación y administración (errores de metricas_guardas). Un solo origen por respuesta, el del análisis del score vigente de cada reporte (DA-12, DA-67); los reportes del rango sin score vigente solo cuentan en universo.sin_origen. Cuenta las retroalimentaciones vigentes (no reemplazadas) de los reportes del origen recibidos en el rango (días de America/Bogota, extremos incluidos, 1 a 366 días) y de la ciudad si se filtra. Mide solo lo que el equipo revisó y opinó: no es la exactitud global del motor (sesgo de verificación) y no repite la concordancia del código propuesto con el confirmado de metricas_evaluacion_continua.v1. Solo conteos y enums de catálogo: sin placas, identificadores, autores, validadores, coordenadas ni textos. Los intervalos de Wilson y el aviso de n pequeño los calcula la web.",
  "properties": {
    "acuerdo": {
      "description": "Acuerdo entre personas por campo: objetivos con retroalimentación vigente de dos o más personas, pares de personas sobre el mismo objetivo y cuántos de esos pares dan el mismo veredicto. Los campos sin objetivos compartidos se omiten.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "campo": {
            "$ref": "#/$defs/campo"
          },
          "coinciden": {
            "$ref": "#/$defs/conteo"
          },
          "objetivos": {
            "$ref": "#/$defs/conteo_positivo"
          },
          "pares": {
            "$ref": "#/$defs/conteo_positivo"
          }
        },
        "required": [
          "campo",
          "objetivos",
          "pares",
          "coinciden"
        ],
        "type": "object"
      },
      "maxItems": 11,
      "type": "array"
    },
    "ciudad_id": {
      "anyOf": [
        {
          "maxLength": 5,
          "minLength": 5,
          "pattern": "^[0-9]{5}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Código DANE de la ciudad filtrada; null sin filtro."
    },
    "cobertura": {
      "additionalProperties": false,
      "description": "Reportes del origen con decisión humana (revisados), cuántos de ellos tienen retroalimentación vigente y, por campo, cuántos reportes revisados tienen al menos una retroalimentación vigente de ese campo (los campos sin ninguna se omiten).",
      "properties": {
        "con_retroalimentacion": {
          "$ref": "#/$defs/conteo"
        },
        "por_campo": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "campo": {
                "$ref": "#/$defs/campo"
              },
              "reportes": {
                "$ref": "#/$defs/conteo_positivo"
              }
            },
            "required": [
              "campo",
              "reportes"
            ],
            "type": "object"
          },
          "maxItems": 11,
          "type": "array"
        },
        "revisados": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "revisados",
        "con_retroalimentacion",
        "por_campo"
      ],
      "type": "object"
    },
    "descartados": {
      "additionalProperties": false,
      "description": "Auditoría de los descartes de la IA por muestreo: reportes del origen descartados por la IA en el rango, cuántos tienen retroalimentación vigente y el veredicto vigente sobre su evaluacion_autenticidad.",
      "properties": {
        "con_retroalimentacion": {
          "$ref": "#/$defs/conteo"
        },
        "correctos": {
          "$ref": "#/$defs/conteo"
        },
        "incorrectos": {
          "$ref": "#/$defs/conteo"
        },
        "no_evaluables": {
          "$ref": "#/$defs/conteo"
        },
        "reportes": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "reportes",
        "con_retroalimentacion",
        "correctos",
        "incorrectos",
        "no_evaluables"
      ],
      "type": "object"
    },
    "desde": {
      "$ref": "#/$defs/dia"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "hasta": {
      "$ref": "#/$defs/dia"
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    },
    "por_campo": {
      "description": "Una fila por combinación presente de campo y fuente de la sugerencia, con n retroalimentaciones vigentes (n = correctos + incorrectos + parciales + no_evaluables). Una combinación ausente vale 0; la combinación no se repite.",
      "items": {
        "additionalProperties": false,
        "allOf": [
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "placa"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "const": "ocr"
                }
              }
            }
          },
          {
            "$comment": "Color y marca son los observados por el VLM (vehiculos_reporte.color_obs y marca_obs), nunca la ficha registral.",
            "if": {
              "properties": {
                "campo": {
                  "enum": [
                    "color",
                    "marca"
                  ]
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "const": "vlm"
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "tipo_vehiculo"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "enum": [
                    "analisis",
                    "declarado",
                    "dispositivo"
                  ]
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "vehiculo_objetivo"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "const": "analisis"
                },
                "no_evaluables": {
                  "const": 0
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "infraccion"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "enum": [
                    "vlm",
                    "motor_reglas",
                    "neurocnt"
                  ]
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "hecho_visual"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "const": "neurocnt_percepcion"
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "enum": [
                    "evaluacion_autenticidad",
                    "senal"
                  ]
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "const": "pixelguard"
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "contexto"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "fuente": {
                  "const": "contexto"
                }
              }
            }
          },
          {
            "if": {
              "properties": {
                "campo": {
                  "const": "otro"
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "correctos": {
                  "const": 0
                },
                "fuente": {
                  "const": "sistema"
                },
                "incorrectos": {
                  "const": 0
                }
              }
            }
          },
          {
            "$comment": "parcial solo existe en placa e infraccion.",
            "if": {
              "properties": {
                "campo": {
                  "not": {
                    "enum": [
                      "placa",
                      "infraccion"
                    ]
                  }
                }
              },
              "required": [
                "campo"
              ]
            },
            "then": {
              "properties": {
                "parciales": {
                  "const": 0
                }
              }
            }
          }
        ],
        "properties": {
          "campo": {
            "$ref": "#/$defs/campo"
          },
          "correctos": {
            "$ref": "#/$defs/conteo"
          },
          "fuente": {
            "$ref": "#/$defs/fuente"
          },
          "incorrectos": {
            "$ref": "#/$defs/conteo"
          },
          "n": {
            "$ref": "#/$defs/conteo_positivo"
          },
          "no_evaluables": {
            "$ref": "#/$defs/conteo"
          },
          "parciales": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "campo",
          "fuente",
          "n",
          "correctos",
          "incorrectos",
          "parciales",
          "no_evaluables"
        ],
        "type": "object"
      },
      "maxItems": 15,
      "type": "array"
    },
    "universo": {
      "additionalProperties": false,
      "description": "reportes: del origen en el rango; con_decision: con al menos una decisión humana; con_retroalimentacion: con al menos una retroalimentación vigente; sin_origen: del rango sin score vigente, fuera de todos los demás bloques.",
      "properties": {
        "con_decision": {
          "$ref": "#/$defs/conteo"
        },
        "con_retroalimentacion": {
          "$ref": "#/$defs/conteo"
        },
        "reportes": {
          "$ref": "#/$defs/conteo"
        },
        "sin_origen": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "reportes",
        "con_decision",
        "con_retroalimentacion",
        "sin_origen"
      ],
      "type": "object"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "origen",
    "desde",
    "hasta",
    "ciudad_id",
    "generado_en",
    "universo",
    "por_campo",
    "cobertura",
    "descartados",
    "acuerdo"
  ],
  "title": "metricas_retroalimentacion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.casos_parecidos_v1.CasosParecidosV1': r"""{
  "$defs": {
    "codigo": {
      "maxLength": 4,
      "minLength": 4,
      "pattern": "^[A-H][.][0-9]{2}$",
      "type": "string"
    },
    "firma": {
      "additionalProperties": false,
      "properties": {
        "codigo": {
          "$ref": "#/$defs/codigo"
        },
        "fuente": {
          "anyOf": [
            {
              "enum": [
                "vlm",
                "motor_reglas",
                "neurocnt"
              ],
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "hechos": {
          "description": "Hechos clave de la propuesta (clave de public.hechos_catalogo y su valor), sin repetir clave.",
          "items": {
            "additionalProperties": false,
            "properties": {
              "clave": {
                "maxLength": 60,
                "minLength": 3,
                "pattern": "^[a-z][a-z_]*[.][a-z][a-z_]*$",
                "type": "string"
              },
              "valor": {
                "anyOf": [
                  {
                    "maxLength": 60,
                    "minLength": 1,
                    "pattern": "^[a-z0-9_]+$",
                    "type": "string"
                  },
                  {
                    "maximum": 1000,
                    "minimum": 0,
                    "type": "number"
                  },
                  {
                    "type": "boolean"
                  }
                ]
              }
            },
            "required": [
              "clave",
              "valor"
            ],
            "type": "object"
          },
          "maxItems": 5,
          "type": "array"
        },
        "literal": {
          "$ref": "#/$defs/literal"
        },
        "tipo_vehiculo": {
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
        "codigo",
        "literal",
        "fuente",
        "tipo_vehiculo",
        "hechos"
      ],
      "type": "object"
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
    },
    "resultado": {
      "additionalProperties": false,
      "allOf": [
        {
          "else": {
            "properties": {
              "categoria_motivo": {
                "type": "string"
              },
              "codigo": {
                "type": "null"
              },
              "literal": {
                "type": "null"
              }
            }
          },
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
              "categoria_motivo": {
                "type": "null"
              },
              "codigo": {
                "type": "string"
              }
            }
          }
        }
      ],
      "properties": {
        "accion": {
          "enum": [
            "aprobar",
            "rechazar"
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
        "codigo": {
          "anyOf": [
            {
              "$ref": "#/$defs/codigo"
            },
            {
              "type": "null"
            }
          ]
        },
        "literal": {
          "$ref": "#/$defs/literal"
        },
        "n": {
          "minimum": 5,
          "type": "integer"
        }
      },
      "required": [
        "accion",
        "codigo",
        "literal",
        "categoria_motivo",
        "n"
      ],
      "type": "object"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/casos_parecidos.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "allOf": [
    {
      "else": {
        "properties": {
          "casos": {
            "type": "integer"
          },
          "firma": {
            "type": "object"
          },
          "motivo_supresion": {
            "type": "null"
          },
          "nivel": {
            "type": "integer"
          }
        }
      },
      "if": {
        "properties": {
          "suprimido": {
            "const": true
          }
        },
        "required": [
          "suprimido"
        ]
      },
      "then": {
        "properties": {
          "casos": {
            "type": "null"
          },
          "firma": {
            "type": "null"
          },
          "motivo_supresion": {
            "type": "string"
          },
          "nivel": {
            "type": "null"
          },
          "otros": {
            "const": 0
          },
          "resultados": {
            "maxItems": 0
          }
        }
      }
    },
    {
      "if": {
        "properties": {
          "nivel": {
            "const": 2
          }
        },
        "required": [
          "nivel"
        ]
      },
      "then": {
        "properties": {
          "firma": {
            "properties": {
              "fuente": {
                "type": "null"
              },
              "hechos": {
                "maxItems": 0
              }
            }
          }
        }
      }
    },
    {
      "if": {
        "properties": {
          "nivel": {
            "const": 3
          }
        },
        "required": [
          "nivel"
        ]
      },
      "then": {
        "properties": {
          "firma": {
            "properties": {
              "fuente": {
                "type": "null"
              },
              "hechos": {
                "maxItems": 0
              },
              "literal": {
                "type": "null"
              },
              "tipo_vehiculo": {
                "type": "null"
              }
            }
          }
        }
      }
    }
  ],
  "description": "Casos parecidos ya decididos por el equipo: salida de public.casos_parecidos(p_reporte_id, p_origen), que ejecutan validación y administración con cuenta y qtpillo_worker. Compara la firma estructurada de la propuesta vigente del reporte con los otros reportes del mismo origen (DA-67) cuya última decisión es aprobar o rechazar, nivel por nivel: 1 (código, literal, fuente, tipo de vehículo y hechos clave), 2 (código, literal y tipo de vehículo) y 3 (código), y responde con el primer nivel que reúne k casos, k = greatest(5, k_minimo de mapa_calor). Cada resultado agrupa los casos por la última decisión; los grupos con menos de k casos se suman en otros (casos = suma de resultados + otros). Sin propuesta o sin k casos en ningún nivel, la respuesta va suprimida. Es una referencia del equipo, no evidencia del caso: sin ids, placas, fechas, textos ni coordenadas.",
  "properties": {
    "casos": {
      "anyOf": [
        {
          "minimum": 5,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "description": "Casos parecidos del nivel; null si está suprimida."
    },
    "firma": {
      "anyOf": [
        {
          "$ref": "#/$defs/firma"
        },
        {
          "type": "null"
        }
      ],
      "description": "Firma de la propuesta con la que se buscó, recortada al nivel: en 2 sin fuente ni hechos; en 3 solo el código. null si está suprimida."
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "k": {
      "description": "Mínimo de casos por nivel y por resultado publicado.",
      "maximum": 100,
      "minimum": 5,
      "type": "integer"
    },
    "motivo_supresion": {
      "anyOf": [
        {
          "enum": [
            "sin_propuesta",
            "casos_insuficientes"
          ],
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "sin_propuesta: el reporte no tiene una propuesta con código; casos_insuficientes: ningún nivel reúne k casos. null si no está suprimida."
    },
    "nivel": {
      "anyOf": [
        {
          "enum": [
            1,
            2,
            3
          ],
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "description": "Nivel de la firma que reunió k casos; null si está suprimida."
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    },
    "otros": {
      "description": "Casos de los grupos con menos de k casos.",
      "minimum": 0,
      "type": "integer"
    },
    "resultados": {
      "description": "Grupos de al menos k casos por última decisión, de mayor a menor n: aprobar con el código y el literal confirmados, rechazar con la categoría del motivo.",
      "items": {
        "$ref": "#/$defs/resultado"
      },
      "maxItems": 50,
      "type": "array"
    },
    "suprimido": {
      "type": "boolean"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "origen",
    "k",
    "suprimido",
    "motivo_supresion",
    "nivel",
    "firma",
    "casos",
    "resultados",
    "otros",
    "generado_en"
  ],
  "title": "casos_parecidos.v1",
  "type": "object"
}""",
    'qtpillo_contratos.neurocnt_casos_referencia_v1.NeurocntCasosReferenciaV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/neurocnt_casos_referencia.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Interruptor de los casos de referencia del evaluador NeuroCNT: valor de la clave neurocnt_casos_referencia de public.configuraciones, publicado solo con public.publicar_configuracion y leído por el worker con public.neurocnt_casos_referencia_vigente(). Con habilitado true, la solicitud neurocnt_solicitud_evaluacion_normativa.v3 lleva el apartado casos_referencia con como máximo max_casos resultados de casos_parecidos; con false, o sin casos publicables, sale sin el apartado. Rige en la corrida siguiente, sin redespliegue.",
  "properties": {
    "habilitado": {
      "type": "boolean"
    },
    "max_casos": {
      "description": "Máximo de resultados (grupos por decisión) que se entregan al evaluador; el resto se suma en otros.",
      "maximum": 10,
      "minimum": 1,
      "type": "integer"
    },
    "schema_version": {
      "const": "neurocnt_casos_referencia.v1"
    }
  },
  "required": [
    "schema_version",
    "habilitado",
    "max_casos"
  ],
  "title": "neurocnt_casos_referencia.v1",
  "type": "object"
}""",
    'qtpillo_contratos.metricas_concordancia_evaluador_v1.MetricasConcordanciaEvaluadorV1': r"""{
  "$defs": {
    "conteo": {
      "minimum": 0,
      "type": "integer"
    },
    "dia": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/metricas_concordancia_evaluador.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Concordancia del evaluador normativo NeuroCNT con la decisión humana, por versión del prompt: salida de public.metricas_concordancia_evaluador(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validación y administración (errores de metricas_guardas). Un solo origen por respuesta (DA-12, DA-67); días de America/Bogota sobre recibido_en, extremos incluidos, de 1 a 366 días; ciudad opcional. Cuenta los reportes del origen cuya última decisión es aprobar y que tienen una evaluación NeuroCNT cerrada del análisis del score vigente; cada uno cuenta en la prompt_version de esa evaluación. Solo conteos y versiones de catálogo: sin códigos por reporte, identificadores, placas, autores, validadores, coordenadas ni textos. La web calcula los intervalos de Wilson.",
  "properties": {
    "ciudad_id": {
      "anyOf": [
        {
          "maxLength": 5,
          "minLength": 5,
          "pattern": "^[0-9]{5}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Código DANE de la ciudad filtrada; null sin filtro."
    },
    "desde": {
      "$ref": "#/$defs/dia"
    },
    "generado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "hasta": {
      "$ref": "#/$defs/dia"
    },
    "origen": {
      "enum": [
        "real",
        "simulado"
      ],
      "type": "string"
    },
    "por_prompt": {
      "description": "Una fila por prompt_version presente, sin repetirla. n: aprobados evaluados con esa versión; coincide: la candidata principal (mayor confianza) propone el código confirmado; en_candidatas: el código confirmado aparece en alguna candidata; sin_candidatas: la evaluación no propuso candidatas. coincide ≤ en_candidatas ≤ n − sin_candidatas.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "coincide": {
            "$ref": "#/$defs/conteo"
          },
          "en_candidatas": {
            "$ref": "#/$defs/conteo"
          },
          "n": {
            "minimum": 1,
            "type": "integer"
          },
          "prompt_version": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^[a-zA-Z0-9_.:-]{1,120}$",
            "type": "string"
          },
          "sin_candidatas": {
            "$ref": "#/$defs/conteo"
          }
        },
        "required": [
          "prompt_version",
          "n",
          "coincide",
          "en_candidatas",
          "sin_candidatas"
        ],
        "type": "object"
      },
      "maxItems": 20,
      "type": "array"
    },
    "universo": {
      "additionalProperties": false,
      "description": "aprobados: reportes del origen en el rango cuya última decisión es aprobar; con_evaluacion: cuántos de ellos tienen una evaluación NeuroCNT cerrada; sin_origen: reportes del rango sin score vigente, fuera de los demás conteos.",
      "properties": {
        "aprobados": {
          "$ref": "#/$defs/conteo"
        },
        "con_evaluacion": {
          "$ref": "#/$defs/conteo"
        },
        "sin_origen": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "aprobados",
        "con_evaluacion",
        "sin_origen"
      ],
      "type": "object"
    },
    "version": {
      "const": 1,
      "type": "integer"
    }
  },
  "required": [
    "version",
    "origen",
    "desde",
    "hasta",
    "ciudad_id",
    "generado_en",
    "universo",
    "por_prompt"
  ],
  "title": "metricas_concordancia_evaluador.v1",
  "type": "object"
}""",
    'qtpillo_contratos.caso_entrenamiento_v1.CasoEntrenamientoV1': r"""{
  "$defs": {
    "clave": {
      "maxLength": 64,
      "minLength": 2,
      "pattern": "^[a-z][a-z0-9_]{1,63}$",
      "type": "string"
    },
    "codigo": {
      "maxLength": 4,
      "minLength": 4,
      "pattern": "^[A-H][.][0-9]{2}$",
      "type": "string"
    },
    "color": {
      "enum": [
        "blanco",
        "negro",
        "gris",
        "plateado",
        "rojo",
        "azul",
        "verde",
        "amarillo",
        "naranja",
        "marron",
        "beige",
        "dorado",
        "morado",
        "otro"
      ],
      "type": "string"
    },
    "confianza": {
      "maximum": 1,
      "minimum": 0,
      "type": "number"
    },
    "hex64": {
      "maxLength": 64,
      "minLength": 64,
      "pattern": "^[0-9a-f]{64}$",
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
    },
    "marca": {
      "maxLength": 30,
      "minLength": 2,
      "pattern": "^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$",
      "type": "string"
    },
    "nombre_territorial": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .,'()/-]{0,119}$",
      "type": "string"
    },
    "placa": {
      "maxLength": 6,
      "minLength": 6,
      "pattern": "^[A-Z]{3}[0-9]{2}[0-9A-Z]$",
      "type": "string"
    },
    "tipo_vehiculo": {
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
    "valor_catalogo": {
      "anyOf": [
        {
          "maxLength": 60,
          "minLength": 1,
          "pattern": "^[a-z0-9_]+$",
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        }
      ],
      "description": "Valor de un hecho o de un dato del contexto: texto de catálogo, número o booleano."
    },
    "valor_ilegible": {
      "additionalProperties": false,
      "properties": {
        "ilegible": {
          "const": true,
          "type": "boolean"
        }
      },
      "required": [
        "ilegible"
      ],
      "type": "object"
    },
    "valor_placa": {
      "additionalProperties": false,
      "properties": {
        "placa": {
          "$ref": "#/$defs/placa"
        }
      },
      "required": [
        "placa"
      ],
      "type": "object"
    },
    "version_catalogo": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^[a-zA-Z0-9_.:-]{1,120}$",
      "type": "string"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/caso_entrenamiento.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "allOf": [
    {
      "$comment": "Completo: fotos y placa obligatorias. Reducido: sin las claves fotos ni placa, sin marca (texto que podría identificar) y sin placa ni marca corregidas en la retroalimentación.",
      "else": {
        "not": {
          "anyOf": [
            {
              "required": [
                "fotos"
              ]
            },
            {
              "required": [
                "placa"
              ]
            }
          ]
        },
        "properties": {
          "retroalimentacion": {
            "items": {
              "properties": {
                "valor_corregido": {
                  "not": {
                    "anyOf": [
                      {
                        "required": [
                          "placa"
                        ],
                        "type": "object"
                      },
                      {
                        "required": [
                          "marca"
                        ],
                        "type": "object"
                      }
                    ]
                  }
                }
              }
            }
          },
          "vehiculos": {
            "items": {
              "properties": {
                "marca": {
                  "type": "null"
                }
              }
            }
          }
        }
      },
      "if": {
        "properties": {
          "nivel": {
            "const": "completo"
          }
        },
        "required": [
          "nivel"
        ]
      },
      "then": {
        "required": [
          "fotos",
          "placa"
        ]
      }
    }
  ],
  "description": "Un reporte real en el dataset de entrenamiento: objeto casos/v1/<seudonimo>.json del bucket privado de Cloudflare R2, escrito por python -m qtpillo_worker.exportar_dataset_cli con la materia que entrega public.casos_entrenamiento_pendientes() (lote 144, solo qtpillo_worker) más el seudónimo, el nivel y las fotos. seudonimo = HMAC-SHA256(QTPILLO_DATASET_SAL, reporte_id) en hexadecimal; la sal vive fuera de la base. Nivel completo cuando el aviso aceptado es 2026-10-v4 o posterior y las fotos no están excluidas: lleva las derivadas redactadas (fotos/v1/<seudonimo>/<orden>.jpg) y la placa del OCR y la corregida. Nivel reducido con aviso 2026-09-v3 o anterior, o con las fotos excluidas: sin fotos, sin placa, sin marca y sin texto libre (ni las claves fotos y placa, ni marca en los vehículos, ni placa o marca corregidas en la retroalimentación). En ningún nivel el original, coordenadas, la dirección, el relato, comentarios, el motivo de la decisión, rutas de Storage ni ids reales: los vehículos se nombran por su posición en la lista y el territorio es la ciudad, la comuna y el barrio.",
  "properties": {
    "aviso_version": {
      "description": "Versión del aviso de privacidad que aceptó el reporte (avisos_legales.version).",
      "maxLength": 40,
      "minLength": 1,
      "pattern": "^[0-9]{4}-[0-9]{2}-v[0-9]{1,3}$",
      "type": "string"
    },
    "contexto": {
      "additionalProperties": false,
      "description": "Condiciones de la escena calculadas por el sistema (contexto_reporte): posición del sol, día hábil o festivo, código de tiempo de Open-Meteo y tipo de vía de OSM. Sin hora exacta ni nombre de la vía.",
      "properties": {
        "es_dia_habil": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ]
        },
        "es_festivo": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ]
        },
        "posicion_sol": {
          "anyOf": [
            {
              "enum": [
                "dia",
                "crepusculo",
                "noche"
              ],
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "tipo_via": {
          "anyOf": [
            {
              "maxLength": 40,
              "minLength": 1,
              "pattern": "^[a-z_]{1,40}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "weather_code": {
          "anyOf": [
            {
              "maximum": 99,
              "minimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "posicion_sol",
        "es_dia_habil",
        "es_festivo",
        "weather_code",
        "tipo_via"
      ],
      "type": "object"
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
                  "$ref": "#/$defs/codigo"
                },
                {
                  "type": "null"
                }
              ]
            },
            "literal_confirmado": {
              "$ref": "#/$defs/literal"
            }
          },
          "required": [
            "accion",
            "codigo_confirmado",
            "literal_confirmado",
            "categoria_motivo"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ],
      "description": "Última decisión humana sin su motivo ni quién la tomó; null sin decisión."
    },
    "fotos": {
      "description": "Solo en el nivel completo: las derivadas redactadas del reporte (nunca el original), una por evidencia con su orden.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "clave": {
            "maxLength": 79,
            "minLength": 79,
            "pattern": "^fotos/v1/[0-9a-f]{64}/[1-3][.]jpg$",
            "type": "string"
          },
          "orden": {
            "maximum": 3,
            "minimum": 1,
            "type": "integer"
          },
          "sha256": {
            "$ref": "#/$defs/hex64"
          }
        },
        "required": [
          "orden",
          "clave",
          "sha256"
        ],
        "type": "object"
      },
      "maxItems": 3,
      "minItems": 1,
      "type": "array"
    },
    "nivel": {
      "enum": [
        "completo",
        "reducido"
      ],
      "type": "string"
    },
    "placa": {
      "additionalProperties": false,
      "description": "Solo en el nivel completo: la placa del vehículo objetivo leída por el OCR y la corregida por el equipo (vigente; null sin corrección).",
      "properties": {
        "corregida": {
          "anyOf": [
            {
              "$ref": "#/$defs/valor_placa"
            },
            {
              "$ref": "#/$defs/valor_ilegible"
            },
            {
              "type": "null"
            }
          ]
        },
        "ocr": {
          "anyOf": [
            {
              "$ref": "#/$defs/placa"
            },
            {
              "type": "null"
            }
          ]
        },
        "ocr_confianza": {
          "anyOf": [
            {
              "$ref": "#/$defs/confianza"
            },
            {
              "type": "null"
            }
          ]
        },
        "ocr_legible": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "ocr",
        "ocr_confianza",
        "ocr_legible",
        "corregida"
      ],
      "type": "object"
    },
    "reporte": {
      "additionalProperties": false,
      "description": "Lo que declaró el reporte, sin texto libre: tipo de vehículo declarado y procedencia de las fotos.",
      "properties": {
        "origen_captura": {
          "enum": [
            "live",
            "galeria",
            "desconocido"
          ],
          "type": "string"
        },
        "tipo_vehiculo_declarado": {
          "anyOf": [
            {
              "$ref": "#/$defs/tipo_vehiculo"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "tipo_vehiculo_declarado",
        "origen_captura"
      ],
      "type": "object"
    },
    "retroalimentacion": {
      "description": "Retroalimentaciones vigentes del equipo sin identificar a la persona ni copiar comentarios; el objetivo se nombra por la clave del dato (señal, hecho o dato del reporte) cuando no basta el campo y la fuente.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "campo": {
            "enum": [
              "placa",
              "tipo_vehiculo",
              "color",
              "marca",
              "vehiculo_objetivo",
              "infraccion",
              "hecho_visual",
              "evaluacion_autenticidad",
              "senal",
              "contexto",
              "otro"
            ],
            "type": "string"
          },
          "clave": {
            "anyOf": [
              {
                "maxLength": 64,
                "minLength": 2,
                "pattern": "^[a-z][a-z0-9_.]{1,63}$",
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "fuente": {
            "enum": [
              "ocr",
              "analisis",
              "declarado",
              "dispositivo",
              "vlm",
              "motor_reglas",
              "neurocnt",
              "neurocnt_percepcion",
              "pixelguard",
              "contexto",
              "sistema"
            ],
            "type": "string"
          },
          "valor_corregido": {
            "anyOf": [
              {
                "$ref": "#/$defs/valor_placa"
              },
              {
                "$ref": "#/$defs/valor_ilegible"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "tipo": {
                    "$ref": "#/$defs/tipo_vehiculo"
                  }
                },
                "required": [
                  "tipo"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "color": {
                    "$ref": "#/$defs/color"
                  }
                },
                "required": [
                  "color"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "marca": {
                    "$ref": "#/$defs/marca"
                  }
                },
                "required": [
                  "marca"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "description": "El vehículo objetivo correcto, por su posicion en vehiculos.",
                "properties": {
                  "vehiculo_posicion": {
                    "maximum": 20,
                    "minimum": 1,
                    "type": "integer"
                  }
                },
                "required": [
                  "vehiculo_posicion"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "ninguno": {
                    "const": true,
                    "type": "boolean"
                  }
                },
                "required": [
                  "ninguno"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "codigo": {
                    "$ref": "#/$defs/codigo"
                  },
                  "literal": {
                    "$ref": "#/$defs/literal"
                  }
                },
                "required": [
                  "codigo",
                  "literal"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "valor": {
                    "$ref": "#/$defs/valor_catalogo"
                  }
                },
                "required": [
                  "valor"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "indeterminado": {
                    "const": true,
                    "type": "boolean"
                  }
                },
                "required": [
                  "indeterminado"
                ],
                "type": "object"
              },
              {
                "additionalProperties": false,
                "properties": {
                  "autenticidad": {
                    "enum": [
                      "autentica",
                      "manipulada",
                      "no_determinable"
                    ],
                    "type": "string"
                  }
                },
                "required": [
                  "autenticidad"
                ],
                "type": "object"
              },
              {
                "type": "null"
              }
            ]
          },
          "veredicto": {
            "enum": [
              "correcto",
              "incorrecto",
              "parcial",
              "no_evaluable"
            ],
            "type": "string"
          }
        },
        "required": [
          "campo",
          "fuente",
          "clave",
          "veredicto",
          "valor_corregido"
        ],
        "type": "object"
      },
      "maxItems": 200,
      "type": "array"
    },
    "salidas": {
      "additionalProperties": false,
      "description": "Lo que propuso el sistema en el análisis del score vigente.",
      "properties": {
        "clasificaciones": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "codigo": {
                "anyOf": [
                  {
                    "$ref": "#/$defs/codigo"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "confianza": {
                "anyOf": [
                  {
                    "$ref": "#/$defs/confianza"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "fuente": {
                "enum": [
                  "vlm",
                  "motor_reglas",
                  "neurocnt"
                ],
                "type": "string"
              },
              "literal": {
                "$ref": "#/$defs/literal"
              },
              "prompt_version": {
                "anyOf": [
                  {
                    "$ref": "#/$defs/version_catalogo"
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
              "confianza",
              "prompt_version"
            ],
            "type": "object"
          },
          "maxItems": 20,
          "type": "array"
        },
        "hechos": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "clave": {
                "maxLength": 60,
                "minLength": 3,
                "pattern": "^[a-z][a-z_]*[.][a-z][a-z_]*$",
                "type": "string"
              },
              "confianza": {
                "$ref": "#/$defs/confianza"
              },
              "indeterminado": {
                "type": "boolean"
              },
              "valor": {
                "anyOf": [
                  {
                    "$ref": "#/$defs/valor_catalogo"
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "clave",
              "valor",
              "indeterminado",
              "confianza"
            ],
            "type": "object"
          },
          "maxItems": 30,
          "type": "array"
        },
        "score": {
          "anyOf": [
            {
              "additionalProperties": false,
              "properties": {
                "banda": {
                  "enum": [
                    "descartar",
                    "revisar",
                    "aceptar"
                  ],
                  "type": "string"
                },
                "calibrado": {
                  "type": "boolean"
                },
                "score": {
                  "maximum": 100,
                  "minimum": 0,
                  "type": "number"
                }
              },
              "required": [
                "score",
                "banda",
                "calibrado"
              ],
              "type": "object"
            },
            {
              "type": "null"
            }
          ]
        },
        "senales": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "clave": {
                "$ref": "#/$defs/clave"
              },
              "evidencia_orden": {
                "maximum": 3,
                "minimum": 1,
                "type": "integer"
              },
              "valor": {
                "anyOf": [
                  {
                    "type": "number"
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "evidencia_orden",
              "clave",
              "valor"
            ],
            "type": "object"
          },
          "maxItems": 200,
          "type": "array"
        }
      },
      "required": [
        "clasificaciones",
        "score",
        "senales",
        "hechos"
      ],
      "type": "object"
    },
    "schema_version": {
      "const": "caso_entrenamiento.v1"
    },
    "seudonimo": {
      "$ref": "#/$defs/hex64"
    },
    "territorio": {
      "additionalProperties": false,
      "description": "Dónde ocurrió, sin coordenadas ni dirección: código DANE de la ciudad, comuna y barrio de contexto_reporte (null si no se calcularon).",
      "properties": {
        "barrio": {
          "anyOf": [
            {
              "$ref": "#/$defs/nombre_territorial"
            },
            {
              "type": "null"
            }
          ]
        },
        "ciudad_id": {
          "maxLength": 5,
          "minLength": 5,
          "pattern": "^[0-9]{5}$",
          "type": "string"
        },
        "comuna": {
          "anyOf": [
            {
              "$ref": "#/$defs/nombre_territorial"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "ciudad_id",
        "comuna",
        "barrio"
      ],
      "type": "object"
    },
    "vehiculos": {
      "description": "Vehículos detectados con su caja; posicion (1..n) es el nombre del vehículo dentro del caso. color y marca son los observados por el VLM en la foto (vehiculos_reporte.color_obs y marca_obs); ningún dato registral (RUNT, comparación con la ficha) cabe en el caso.",
      "items": {
        "additionalProperties": false,
        "properties": {
          "bbox": {
            "description": "[x, y, ancho, alto] normalizado en [0, 1] desde la esquina superior izquierda (detecciones.v1).",
            "items": {
              "maximum": 1,
              "minimum": 0,
              "type": "number"
            },
            "maxItems": 4,
            "minItems": 4,
            "type": "array"
          },
          "color": {
            "anyOf": [
              {
                "$ref": "#/$defs/color"
              },
              {
                "type": "null"
              }
            ],
            "description": "Color observado por el VLM; null sin observación."
          },
          "es_objetivo": {
            "type": "boolean"
          },
          "evidencia_orden": {
            "maximum": 3,
            "minimum": 1,
            "type": "integer"
          },
          "marca": {
            "anyOf": [
              {
                "$ref": "#/$defs/marca"
              },
              {
                "type": "null"
              }
            ],
            "description": "Marca observada por el VLM; null sin observación."
          },
          "posicion": {
            "maximum": 20,
            "minimum": 1,
            "type": "integer"
          },
          "tipo_vehiculo": {
            "anyOf": [
              {
                "$ref": "#/$defs/tipo_vehiculo"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "posicion",
          "evidencia_orden",
          "es_objetivo",
          "tipo_vehiculo",
          "bbox",
          "color",
          "marca"
        ],
        "type": "object"
      },
      "maxItems": 20,
      "type": "array"
    }
  },
  "required": [
    "schema_version",
    "seudonimo",
    "nivel",
    "aviso_version",
    "territorio",
    "contexto",
    "reporte",
    "vehiculos",
    "salidas",
    "retroalimentacion",
    "decision"
  ],
  "title": "caso_entrenamiento.v1",
  "type": "object"
}""",
    'qtpillo_contratos.manifiesto_entrenamiento_v1.ManifiestoEntrenamientoV1': r"""{
  "$defs": {
    "conteo": {
      "minimum": 0,
      "type": "integer"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/manifiesto_entrenamiento.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Manifiesto de una corrida de exportación del dataset de entrenamiento: objeto manifiestos/<AAAA-MM-DD>/<HHMMSS>Z.json del bucket privado de Cloudflare R2, escrito al final de la corrida por python -m qtpillo_worker.exportar_dataset_cli; su SHA-256 queda en public.exportaciones_entrenamiento al cerrar (lote 144). Lista los casos que la corrida escribió o encontró sin cambios (clave, sha256 del objeto, nivel y fotos) y los totales. huella_sal identifica la sal del seudónimo sin revelarla. Sin ids reales, rutas de Storage, placas ni datos de los casos.",
  "properties": {
    "casos": {
      "description": "Ordenados por clave, sin repetirla.",
      "items": {
        "additionalProperties": false,
        "allOf": [
          {
            "else": {
              "properties": {
                "fotos": {
                  "minimum": 1
                }
              }
            },
            "if": {
              "properties": {
                "nivel": {
                  "const": "reducido"
                }
              },
              "required": [
                "nivel"
              ]
            },
            "then": {
              "properties": {
                "fotos": {
                  "const": 0
                }
              }
            }
          }
        ],
        "properties": {
          "clave": {
            "maxLength": 78,
            "minLength": 78,
            "pattern": "^casos/v1/[0-9a-f]{64}[.]json$",
            "type": "string"
          },
          "fotos": {
            "maximum": 3,
            "minimum": 0,
            "type": "integer"
          },
          "nivel": {
            "enum": [
              "completo",
              "reducido"
            ],
            "type": "string"
          },
          "sha256": {
            "maxLength": 64,
            "minLength": 64,
            "pattern": "^[0-9a-f]{64}$",
            "type": "string"
          }
        },
        "required": [
          "clave",
          "sha256",
          "nivel",
          "fotos"
        ],
        "type": "object"
      },
      "maxItems": 100000,
      "type": "array"
    },
    "contrato_caso": {
      "const": "caso_entrenamiento.v1"
    },
    "creado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 20,
      "type": "string"
    },
    "herramienta_version": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^[a-zA-Z0-9_.:/-]{1,120}$",
      "type": "string"
    },
    "huella_sal": {
      "maxLength": 16,
      "minLength": 16,
      "pattern": "^[0-9a-f]{16}$",
      "type": "string"
    },
    "schema_version": {
      "const": "manifiesto_entrenamiento.v1"
    },
    "totales": {
      "additionalProperties": false,
      "properties": {
        "casos_con_error": {
          "$ref": "#/$defs/conteo"
        },
        "casos_sin_cambios": {
          "$ref": "#/$defs/conteo"
        },
        "casos_subidos": {
          "$ref": "#/$defs/conteo"
        },
        "fotos_borradas": {
          "$ref": "#/$defs/conteo"
        },
        "fotos_subidas": {
          "$ref": "#/$defs/conteo"
        },
        "retiros_fotos": {
          "$ref": "#/$defs/conteo"
        },
        "retiros_total": {
          "$ref": "#/$defs/conteo"
        }
      },
      "required": [
        "casos_subidos",
        "casos_sin_cambios",
        "casos_con_error",
        "fotos_subidas",
        "fotos_borradas",
        "retiros_total",
        "retiros_fotos"
      ],
      "type": "object"
    }
  },
  "required": [
    "schema_version",
    "creado_en",
    "herramienta_version",
    "contrato_caso",
    "huella_sal",
    "casos",
    "totales"
  ],
  "title": "manifiesto_entrenamiento.v1",
  "type": "object"
}""",
    'qtpillo_contratos.oauth_transaccion_v1.OauthTransaccionV1': r"""{
  "$id": "https://qtpillo.quipux.com/schemas/oauth_transaccion.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "description": "Respuesta de GET /oauth/transaccion/{transaccion} del servidor MCP (canal OpenCode): lo que la persona ve en /autorizar-mcp antes de conectar su cuenta. valido es true solo si la transacción está pendiente, vigente y su redirección cumple la regla vigente (loopback u origen https permitido). cliente_nombre es el nombre que el propio cliente declaró al registrarse (no verificado; saneado o null) y redirect_host el host al que volverá el código de autorización (null si la redirección ya no se admite). Sin client_id, state, challenge, URL completa ni datos de la persona.",
  "properties": {
    "cliente_nombre": {
      "anyOf": [
        {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^[\\w .:()/-]{1,120}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Nombre declarado por el cliente OAuth al registrarse; no está verificado. null si no declaró uno válido."
    },
    "expira_en": {
      "description": "Vencimiento de la transacción (ISO 8601 con zona).",
      "format": "date-time",
      "maxLength": 40,
      "minLength": 1,
      "type": "string"
    },
    "redirect_host": {
      "anyOf": [
        {
          "maxLength": 253,
          "minLength": 1,
          "pattern": "^[a-z0-9.:-]{1,253}$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "description": "Host (sin esquema, puerto ni ruta) al que volverá el código; null si la redirección no se admite."
    },
    "redirect_loopback": {
      "description": "true si el código vuelve a este mismo equipo (127.0.0.1, localhost o ::1), como hace OpenCode.",
      "type": "boolean"
    },
    "valido": {
      "description": "true solo si la transacción puede aprobarse ahora.",
      "type": "boolean"
    }
  },
  "required": [
    "valido",
    "expira_en",
    "cliente_nombre",
    "redirect_host",
    "redirect_loopback"
  ],
  "title": "oauth_transaccion.v1",
  "type": "object"
}""",
    'qtpillo_contratos.ficha_integrada_v1.FichaIntegradaV1': r"""{
  "$defs": {
    "fecha": {
      "format": "date",
      "maxLength": 10,
      "minLength": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      "type": "string"
    },
    "fecha_o_null": {
      "anyOf": [
        {
          "$ref": "#/$defs/fecha"
        },
        {
          "type": "null"
        }
      ]
    },
    "fuente": {
      "additionalProperties": false,
      "description": "Sistema consultado y resultado. sin_resultado: la fuente respondió que no tiene registro; no_disponible: la fuente no respondió y su sección va en null.",
      "properties": {
        "estado": {
          "enum": [
            "ok",
            "sin_resultado",
            "no_disponible"
          ],
          "type": "string"
        },
        "modo": {
          "enum": [
            "simulado",
            "real"
          ],
          "type": "string"
        },
        "sistema": {
          "enum": [
            "runt_vehiculos",
            "runt_personas",
            "runt_licencias",
            "simit"
          ],
          "type": "string"
        }
      },
      "required": [
        "sistema",
        "modo",
        "estado"
      ],
      "type": "object"
    },
    "licencia": {
      "additionalProperties": false,
      "description": "Licencia de conducción del propietario (persona natural). No identifica a quien conducía en la captura.",
      "properties": {
        "categorias": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "categoria": {
                "enum": [
                  "A1",
                  "A2",
                  "B1",
                  "B2",
                  "B3",
                  "C1",
                  "C2",
                  "C3"
                ],
                "type": "string"
              },
              "vigente_hasta": {
                "$ref": "#/$defs/fecha"
              }
            },
            "required": [
              "categoria",
              "vigente_hasta"
            ],
            "type": "object"
          },
          "maxItems": 8,
          "minItems": 1,
          "type": "array"
        },
        "estado": {
          "enum": [
            "vigente",
            "vencida",
            "suspendida",
            "cancelada"
          ],
          "type": "string"
        },
        "expedida_en": {
          "$ref": "#/$defs/fecha"
        },
        "numero": {
          "maxLength": 20,
          "minLength": 4,
          "pattern": "^[0-9A-Z-]+$",
          "type": "string"
        },
        "organismo": {
          "$ref": "#/$defs/texto"
        }
      },
      "required": [
        "numero",
        "estado",
        "organismo",
        "expedida_en",
        "categorias"
      ],
      "type": "object"
    },
    "placa_ficha": {
      "maxLength": 6,
      "minLength": 6,
      "pattern": "^[A-Z]{3}[0-9]{2}[0-9A-Z]$",
      "type": "string"
    },
    "propietario": {
      "additionalProperties": false,
      "properties": {
        "correo": {
          "anyOf": [
            {
              "format": "email",
              "maxLength": 120,
              "minLength": 6,
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "direccion": {
          "$ref": "#/$defs/texto_o_null"
        },
        "documento": {
          "additionalProperties": false,
          "properties": {
            "numero": {
              "maxLength": 20,
              "minLength": 4,
              "pattern": "^[0-9A-Z-]+$",
              "type": "string"
            },
            "tipo": {
              "enum": [
                "CC",
                "CE",
                "NIT",
                "PA",
                "PPT"
              ],
              "type": "string"
            }
          },
          "required": [
            "tipo",
            "numero"
          ],
          "type": "object"
        },
        "municipio": {
          "$ref": "#/$defs/texto"
        },
        "nombre": {
          "$ref": "#/$defs/texto"
        },
        "propietario_desde": {
          "$ref": "#/$defs/fecha"
        },
        "telefono": {
          "anyOf": [
            {
              "maxLength": 20,
              "minLength": 7,
              "pattern": "^\\+?[0-9 ]+$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "tipo_persona": {
          "enum": [
            "natural",
            "juridica"
          ],
          "type": "string"
        }
      },
      "required": [
        "tipo_persona",
        "nombre",
        "documento",
        "municipio",
        "direccion",
        "telefono",
        "correo",
        "propietario_desde"
      ],
      "type": "object"
    },
    "simit": {
      "additionalProperties": false,
      "description": "Estado de cuenta de comparendos del propietario. valor y total_pendiente en pesos colombianos tal como los informa la fuente: QTPillo no calcula multas.",
      "properties": {
        "acuerdos_pago": {
          "maximum": 50,
          "minimum": 0,
          "type": "integer"
        },
        "comparendos": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "ciudad": {
                "$ref": "#/$defs/texto"
              },
              "codigo": {
                "pattern": "^[A-H]\\.[0-9]{2}$",
                "type": "string"
              },
              "descripcion": {
                "maxLength": 200,
                "minLength": 1,
                "type": "string"
              },
              "estado": {
                "enum": [
                  "pendiente",
                  "pagado",
                  "acuerdo_pago",
                  "impugnado",
                  "cobro_coactivo"
                ],
                "type": "string"
              },
              "fecha": {
                "$ref": "#/$defs/fecha"
              },
              "numero": {
                "maxLength": 30,
                "minLength": 4,
                "pattern": "^[0-9A-Z-]+$",
                "type": "string"
              },
              "valor": {
                "maximum": 100000000,
                "minimum": 0,
                "type": "integer"
              }
            },
            "required": [
              "numero",
              "fecha",
              "codigo",
              "descripcion",
              "ciudad",
              "estado",
              "valor"
            ],
            "type": "object"
          },
          "maxItems": 20,
          "type": "array"
        },
        "paz_y_salvo": {
          "type": "boolean"
        },
        "total_pendiente": {
          "maximum": 1000000000,
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "paz_y_salvo",
        "total_pendiente",
        "acuerdos_pago",
        "comparendos"
      ],
      "type": "object"
    },
    "texto": {
      "maxLength": 120,
      "minLength": 1,
      "type": "string"
    },
    "texto_o_null": {
      "anyOf": [
        {
          "$ref": "#/$defs/texto"
        },
        {
          "type": "null"
        }
      ]
    },
    "uuid": {
      "maxLength": 36,
      "minLength": 36,
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
      "type": "string"
    },
    "vehiculo": {
      "additionalProperties": false,
      "properties": {
        "caracteristicas": {
          "additionalProperties": false,
          "properties": {
            "capacidad_pasajeros": {
              "maximum": 120,
              "minimum": 1,
              "type": "integer"
            },
            "carroceria": {
              "$ref": "#/$defs/texto"
            },
            "cilindraje_cc": {
              "anyOf": [
                {
                  "maximum": 20000,
                  "minimum": 50,
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "clase": {
              "enum": [
                "automovil",
                "camioneta",
                "campero",
                "motocicleta",
                "bus",
                "buseta",
                "microbus",
                "camion",
                "tractocamion",
                "volqueta"
              ],
              "type": "string"
            },
            "color": {
              "$ref": "#/$defs/texto"
            },
            "combustible": {
              "enum": [
                "gasolina",
                "diesel",
                "gas_gasolina",
                "electrico",
                "hibrido"
              ],
              "type": "string"
            },
            "linea": {
              "$ref": "#/$defs/texto"
            },
            "marca": {
              "$ref": "#/$defs/texto"
            },
            "modelo": {
              "maximum": 2100,
              "minimum": 1950,
              "type": "integer"
            },
            "puertas": {
              "anyOf": [
                {
                  "maximum": 6,
                  "minimum": 0,
                  "type": "integer"
                },
                {
                  "type": "null"
                }
              ]
            },
            "servicio": {
              "enum": [
                "particular",
                "publico",
                "oficial",
                "diplomatico"
              ],
              "type": "string"
            }
          },
          "required": [
            "marca",
            "linea",
            "modelo",
            "color",
            "clase",
            "servicio",
            "carroceria",
            "combustible",
            "cilindraje_cc",
            "capacidad_pasajeros",
            "puertas"
          ],
          "type": "object"
        },
        "identificacion": {
          "additionalProperties": false,
          "properties": {
            "numero_chasis": {
              "anyOf": [
                {
                  "maxLength": 25,
                  "minLength": 4,
                  "pattern": "^[A-Z0-9-]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "numero_motor": {
              "anyOf": [
                {
                  "maxLength": 25,
                  "minLength": 4,
                  "pattern": "^[A-Z0-9-]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "numero_serie": {
              "anyOf": [
                {
                  "maxLength": 25,
                  "minLength": 4,
                  "pattern": "^[A-Z0-9-]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "vin": {
              "anyOf": [
                {
                  "maxLength": 17,
                  "minLength": 17,
                  "pattern": "^[A-HJ-NPR-Z0-9]{17}$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "vin",
            "numero_motor",
            "numero_chasis",
            "numero_serie"
          ],
          "type": "object"
        },
        "registro": {
          "additionalProperties": false,
          "properties": {
            "blindado": {
              "type": "boolean"
            },
            "estado": {
              "enum": [
                "activo",
                "inactivo",
                "cancelado"
              ],
              "type": "string"
            },
            "fecha_matricula": {
              "$ref": "#/$defs/fecha"
            },
            "importado": {
              "type": "boolean"
            },
            "limitaciones": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "desde": {
                    "$ref": "#/$defs/fecha"
                  },
                  "entidad": {
                    "$ref": "#/$defs/texto"
                  },
                  "tipo": {
                    "enum": [
                      "prenda",
                      "embargo",
                      "limitacion_propiedad"
                    ],
                    "type": "string"
                  }
                },
                "required": [
                  "tipo",
                  "entidad",
                  "desde"
                ],
                "type": "object"
              },
              "maxItems": 5,
              "type": "array"
            },
            "organismo_transito": {
              "$ref": "#/$defs/texto"
            }
          },
          "required": [
            "estado",
            "fecha_matricula",
            "organismo_transito",
            "blindado",
            "importado",
            "limitaciones"
          ],
          "type": "object"
        },
        "rtm": {
          "additionalProperties": false,
          "description": "Revisión técnico-mecánica. no_exigible: el vehículo aún no la necesita por su antigüedad; primera_exigible dice desde cuándo.",
          "properties": {
            "cda": {
              "$ref": "#/$defs/texto_o_null"
            },
            "estado": {
              "enum": [
                "vigente",
                "vencida",
                "no_exigible",
                "sin_registro"
              ],
              "type": "string"
            },
            "numero_certificado": {
              "anyOf": [
                {
                  "maxLength": 25,
                  "minLength": 4,
                  "pattern": "^[A-Z0-9-]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "primera_exigible": {
              "$ref": "#/$defs/fecha_o_null"
            },
            "vigente_desde": {
              "$ref": "#/$defs/fecha_o_null"
            },
            "vigente_hasta": {
              "$ref": "#/$defs/fecha_o_null"
            }
          },
          "required": [
            "estado",
            "cda",
            "numero_certificado",
            "vigente_desde",
            "vigente_hasta",
            "primera_exigible"
          ],
          "type": "object"
        },
        "soat": {
          "additionalProperties": false,
          "properties": {
            "aseguradora": {
              "$ref": "#/$defs/texto_o_null"
            },
            "estado": {
              "enum": [
                "vigente",
                "vencido",
                "sin_registro"
              ],
              "type": "string"
            },
            "numero_poliza": {
              "anyOf": [
                {
                  "maxLength": 25,
                  "minLength": 4,
                  "pattern": "^[A-Z0-9-]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "vigente_desde": {
              "$ref": "#/$defs/fecha_o_null"
            },
            "vigente_hasta": {
              "$ref": "#/$defs/fecha_o_null"
            }
          },
          "required": [
            "estado",
            "aseguradora",
            "numero_poliza",
            "vigente_desde",
            "vigente_hasta"
          ],
          "type": "object"
        }
      },
      "required": [
        "identificacion",
        "caracteristicas",
        "registro",
        "soat",
        "rtm"
      ],
      "type": "object"
    }
  },
  "$id": "https://qtpillo.quipux.com/schemas/ficha_integrada.v1.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "allOf": [
    {
      "else": {
        "properties": {
          "fuentes": {
            "minItems": 1
          },
          "placa": {
            "type": "string"
          }
        }
      },
      "if": {
        "properties": {
          "estado": {
            "const": "sin_placa"
          }
        },
        "required": [
          "estado"
        ]
      },
      "then": {
        "properties": {
          "fuentes": {
            "maxItems": 0
          },
          "licencia": {
            "type": "null"
          },
          "placa": {
            "type": "null"
          },
          "propietario": {
            "type": "null"
          },
          "simit": {
            "type": "null"
          },
          "vehiculo": {
            "type": "null"
          }
        }
      }
    },
    {
      "else": {
        "properties": {
          "fuentes": {
            "items": {
              "properties": {
                "modo": {
                  "const": "real"
                }
              }
            }
          }
        }
      },
      "if": {
        "properties": {
          "simulado": {
            "const": true
          }
        },
        "required": [
          "simulado"
        ]
      },
      "then": {
        "properties": {
          "fuentes": {
            "items": {
              "properties": {
                "modo": {
                  "const": "simulado"
                }
              }
            }
          }
        }
      }
    }
  ],
  "description": "Ficha integrada del vehículo objetivo de un expediente para el personal de validación y administración: registro del vehículo (RUNT), propietario, licencia de conducción del propietario y estado de cuenta de comparendos (SIMIT). Salida de GET /v1/reportes/{reporte_id}/ficha-integrada. La placa sale del vehículo objetivo del propio expediente, nunca del cliente; sin placa legible no se consulta ninguna fuente (estado sin_placa). Se compone en cada consulta y no se guarda; cada consulta queda en auditoria_log sin datos de la ficha. simulado = true cuando la responde el proveedor simulado: todos los datos son inventados y cada fuente lo declara con modo simulado. Nunca se entrega a la ciudadanía.",
  "properties": {
    "consultado_en": {
      "format": "date-time",
      "maxLength": 40,
      "minLength": 20,
      "type": "string"
    },
    "estado": {
      "enum": [
        "consultada",
        "sin_placa"
      ],
      "type": "string"
    },
    "fuentes": {
      "items": {
        "$ref": "#/$defs/fuente"
      },
      "maxItems": 4,
      "type": "array"
    },
    "licencia": {
      "anyOf": [
        {
          "$ref": "#/$defs/licencia"
        },
        {
          "type": "null"
        }
      ]
    },
    "placa": {
      "anyOf": [
        {
          "$ref": "#/$defs/placa_ficha"
        },
        {
          "type": "null"
        }
      ]
    },
    "propietario": {
      "anyOf": [
        {
          "$ref": "#/$defs/propietario"
        },
        {
          "type": "null"
        }
      ]
    },
    "reporte_id": {
      "$ref": "#/$defs/uuid"
    },
    "schema_version": {
      "const": "ficha_integrada.v1",
      "type": "string"
    },
    "simit": {
      "anyOf": [
        {
          "$ref": "#/$defs/simit"
        },
        {
          "type": "null"
        }
      ]
    },
    "simulado": {
      "type": "boolean"
    },
    "vehiculo": {
      "anyOf": [
        {
          "$ref": "#/$defs/vehiculo"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "schema_version",
    "reporte_id",
    "estado",
    "simulado",
    "consultado_en",
    "placa",
    "fuentes",
    "vehiculo",
    "propietario",
    "licencia",
    "simit"
  ],
  "title": "ficha_integrada.v1",
  "type": "object"
}""",
}

ESQUEMAS: dict[str, dict] = {clave: json.loads(texto) for clave, texto in _TEXTOS.items()}
