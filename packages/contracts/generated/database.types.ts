export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  antifraude: {
    Tables: {
      calibracion_senales: {
        Row: {
          auc: number | null
          calibracion_id: string
          clave: string
          creado_en: string
          curva: Json
          f1: number | null
          fn: number
          fp: number
          id: string
          modelo_id: string | null
          muestras: number | null
          notas: string | null
          params: Json
          precision: number | null
          recall: number | null
          tope_score: number | null
          umbral: number
          umbral_veto: number | null
          vn: number
          vp: number
        }
        Insert: {
          auc?: number | null
          calibracion_id: string
          clave: string
          creado_en?: string
          curva?: Json
          f1?: number | null
          fn?: number
          fp?: number
          id?: string
          modelo_id?: string | null
          muestras?: number | null
          notas?: string | null
          params?: Json
          precision?: number | null
          recall?: number | null
          tope_score?: number | null
          umbral: number
          umbral_veto?: number | null
          vn?: number
          vp?: number
        }
        Update: {
          auc?: number | null
          calibracion_id?: string
          clave?: string
          creado_en?: string
          curva?: Json
          f1?: number | null
          fn?: number
          fp?: number
          id?: string
          modelo_id?: string | null
          muestras?: number | null
          notas?: string | null
          params?: Json
          precision?: number | null
          recall?: number | null
          tope_score?: number | null
          umbral?: number
          umbral_veto?: number | null
          vn?: number
          vp?: number
        }
        Relationships: [
          {
            foreignKeyName: "calibracion_senales_calibracion_id_fkey"
            columns: ["calibracion_id"]
            isOneToOne: false
            referencedRelation: "calibraciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calibracion_senales_clave_fkey"
            columns: ["clave"]
            isOneToOne: false
            referencedRelation: "senales_catalogo"
            referencedColumns: ["clave"]
          },
          {
            foreignKeyName: "calibracion_senales_clave_fkey"
            columns: ["clave"]
            isOneToOne: false
            referencedRelation: "v_calibracion_vigente"
            referencedColumns: ["clave"]
          },
        ]
      }
      calibraciones: {
        Row: {
          clave: string
          configuracion_pesos_id: string | null
          configuracion_umbrales_id: string | null
          creado_en: string
          dataset_hash: string
          dataset_version: string | null
          ejecutado_en: string
          ejecutado_por: string | null
          herramienta: string
          herramienta_version: string
          id: string
          metodo: string
          muestras_por_categoria: Json
          muestras_total: number
          notas: string | null
          semilla: number | null
          validacion: string
        }
        Insert: {
          clave: string
          configuracion_pesos_id?: string | null
          configuracion_umbrales_id?: string | null
          creado_en?: string
          dataset_hash: string
          dataset_version?: string | null
          ejecutado_en?: string
          ejecutado_por?: string | null
          herramienta: string
          herramienta_version: string
          id?: string
          metodo: string
          muestras_por_categoria?: Json
          muestras_total: number
          notas?: string | null
          semilla?: number | null
          validacion?: string
        }
        Update: {
          clave?: string
          configuracion_pesos_id?: string | null
          configuracion_umbrales_id?: string | null
          creado_en?: string
          dataset_hash?: string
          dataset_version?: string | null
          ejecutado_en?: string
          ejecutado_por?: string | null
          herramienta?: string
          herramienta_version?: string
          id?: string
          metodo?: string
          muestras_por_categoria?: Json
          muestras_total?: number
          notas?: string | null
          semilla?: number | null
          validacion?: string
        }
        Relationships: []
      }
      evidencia_embeddings: {
        Row: {
          creado_en: string
          embedding: string
          evidencia_id: string
          id: string
          modelo_id: string
          revision_modelo: string
        }
        Insert: {
          creado_en?: string
          embedding: string
          evidencia_id: string
          id?: string
          modelo_id: string
          revision_modelo: string
        }
        Update: {
          creado_en?: string
          embedding?: string
          evidencia_id?: string
          id?: string
          modelo_id?: string
          revision_modelo?: string
        }
        Relationships: []
      }
      perfil_modelos: {
        Row: {
          etapa: Database["public"]["Enums"]["etapa_analisis"]
          modelo_id: string
          perfil_id: string
        }
        Insert: {
          etapa: Database["public"]["Enums"]["etapa_analisis"]
          modelo_id: string
          perfil_id: string
        }
        Update: {
          etapa?: Database["public"]["Enums"]["etapa_analisis"]
          modelo_id?: string
          perfil_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "perfil_modelos_perfil_id_fkey"
            columns: ["perfil_id"]
            isOneToOne: false
            referencedRelation: "perfiles_ejecucion"
            referencedColumns: ["id"]
          },
        ]
      }
      perfiles_ejecucion: {
        Row: {
          actualizado_en: string
          aprobacion_origen: string | null
          aprobado_en: string | null
          aprobado_por: string | null
          calibracion_id: string | null
          clave: string
          configuracion_bandas_id: string
          configuracion_pesos_id: string
          configuracion_pipeline_id: string
          configuracion_umbrales_id: string
          creado_en: string
          estado: Database["public"]["Enums"]["estado_perfil"]
          id: string
          notas: string | null
          regla_agregacion: Json
          vigencia: unknown
        }
        Insert: {
          actualizado_en?: string
          aprobacion_origen?: string | null
          aprobado_en?: string | null
          aprobado_por?: string | null
          calibracion_id?: string | null
          clave: string
          configuracion_bandas_id: string
          configuracion_pesos_id: string
          configuracion_pipeline_id: string
          configuracion_umbrales_id: string
          creado_en?: string
          estado?: Database["public"]["Enums"]["estado_perfil"]
          id?: string
          notas?: string | null
          regla_agregacion: Json
          vigencia?: unknown
        }
        Update: {
          actualizado_en?: string
          aprobacion_origen?: string | null
          aprobado_en?: string | null
          aprobado_por?: string | null
          calibracion_id?: string | null
          clave?: string
          configuracion_bandas_id?: string
          configuracion_pesos_id?: string
          configuracion_pipeline_id?: string
          configuracion_umbrales_id?: string
          creado_en?: string
          estado?: Database["public"]["Enums"]["estado_perfil"]
          id?: string
          notas?: string | null
          regla_agregacion?: Json
          vigencia?: unknown
        }
        Relationships: [
          {
            foreignKeyName: "perfiles_ejecucion_calibracion_id_fkey"
            columns: ["calibracion_id"]
            isOneToOne: false
            referencedRelation: "calibraciones"
            referencedColumns: ["id"]
          },
        ]
      }
      scores: {
        Row: {
          agregacion: Json
          analisis_id: string
          calculado_en: string
          decision_umbral: Database["public"]["Enums"]["decision_umbral"]
          evidencia_determinante_id: string | null
          id: string
          perfil_ejecucion_id: string
          probabilidad_fraude: number | null
          probabilidad_plagio: number | null
          reporte_id: string
          revision_sugerida: boolean
          score: number
          score_bruto: number
          score_card: Json
          senales_omitidas: Json
          umbral_alto: number
          umbral_bajo: number
          vetos_aplicados: Json
        }
        Insert: {
          agregacion: Json
          analisis_id: string
          calculado_en?: string
          decision_umbral: Database["public"]["Enums"]["decision_umbral"]
          evidencia_determinante_id?: string | null
          id?: string
          perfil_ejecucion_id: string
          probabilidad_fraude?: number | null
          probabilidad_plagio?: number | null
          reporte_id: string
          revision_sugerida?: boolean
          score: number
          score_bruto: number
          score_card: Json
          senales_omitidas?: Json
          umbral_alto: number
          umbral_bajo: number
          vetos_aplicados?: Json
        }
        Update: {
          agregacion?: Json
          analisis_id?: string
          calculado_en?: string
          decision_umbral?: Database["public"]["Enums"]["decision_umbral"]
          evidencia_determinante_id?: string | null
          id?: string
          perfil_ejecucion_id?: string
          probabilidad_fraude?: number | null
          probabilidad_plagio?: number | null
          reporte_id?: string
          revision_sugerida?: boolean
          score?: number
          score_bruto?: number
          score_card?: Json
          senales_omitidas?: Json
          umbral_alto?: number
          umbral_bajo?: number
          vetos_aplicados?: Json
        }
        Relationships: [
          {
            foreignKeyName: "scores_perfil_ejecucion_id_fkey"
            columns: ["perfil_ejecucion_id"]
            isOneToOne: false
            referencedRelation: "perfiles_ejecucion"
            referencedColumns: ["id"]
          },
        ]
      }
      scores_evidencia: {
        Row: {
          analisis_id: string
          calculado_en: string
          confianza_media: number | null
          decision_umbral: Database["public"]["Enums"]["decision_umbral"]
          evidencia_id: string
          id: string
          probabilidad_plagio: number | null
          score: number
          score_bruto: number
          senales_evaluadas: number
          senales_omitidas: Json
          vetos_aplicados: Json
        }
        Insert: {
          analisis_id: string
          calculado_en?: string
          confianza_media?: number | null
          decision_umbral: Database["public"]["Enums"]["decision_umbral"]
          evidencia_id: string
          id?: string
          probabilidad_plagio?: number | null
          score: number
          score_bruto: number
          senales_evaluadas: number
          senales_omitidas?: Json
          vetos_aplicados?: Json
        }
        Update: {
          analisis_id?: string
          calculado_en?: string
          confianza_media?: number | null
          decision_umbral?: Database["public"]["Enums"]["decision_umbral"]
          evidencia_id?: string
          id?: string
          probabilidad_plagio?: number | null
          score?: number
          score_bruto?: number
          senales_evaluadas?: number
          senales_omitidas?: Json
          vetos_aplicados?: Json
        }
        Relationships: []
      }
      senales_antifraude: {
        Row: {
          analisis_id: string
          clave: string
          confianza: number | null
          contribucion: number | null
          creado_en: string
          detalle: Json
          estado_evaluacion: Database["public"]["Enums"]["estado_senal"]
          evidencia_id: string
          evidencia_salida_id: string | null
          explicacion: string
          familia: Database["public"]["Enums"]["familia_senal"]
          id: string
          modelo_id: string | null
          motivo_omision: string | null
          penalizacion: number | null
          peso: number
          peso_nominal: number
          puntaje: number | null
          umbral_aplicado: number | null
          valor: number | null
          valor_bool: boolean | null
        }
        Insert: {
          analisis_id: string
          clave: string
          confianza?: number | null
          contribucion?: number | null
          creado_en?: string
          detalle?: Json
          estado_evaluacion?: Database["public"]["Enums"]["estado_senal"]
          evidencia_id: string
          evidencia_salida_id?: string | null
          explicacion: string
          familia: Database["public"]["Enums"]["familia_senal"]
          id?: string
          modelo_id?: string | null
          motivo_omision?: string | null
          penalizacion?: number | null
          peso: number
          peso_nominal: number
          puntaje?: number | null
          umbral_aplicado?: number | null
          valor?: number | null
          valor_bool?: boolean | null
        }
        Update: {
          analisis_id?: string
          clave?: string
          confianza?: number | null
          contribucion?: number | null
          creado_en?: string
          detalle?: Json
          estado_evaluacion?: Database["public"]["Enums"]["estado_senal"]
          evidencia_id?: string
          evidencia_salida_id?: string | null
          explicacion?: string
          familia?: Database["public"]["Enums"]["familia_senal"]
          id?: string
          modelo_id?: string | null
          motivo_omision?: string | null
          penalizacion?: number | null
          peso?: number
          peso_nominal?: number
          puntaje?: number | null
          umbral_aplicado?: number | null
          valor?: number | null
          valor_bool?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "senales_antifraude_clave_fkey"
            columns: ["clave"]
            isOneToOne: false
            referencedRelation: "senales_catalogo"
            referencedColumns: ["clave"]
          },
          {
            foreignKeyName: "senales_antifraude_clave_fkey"
            columns: ["clave"]
            isOneToOne: false
            referencedRelation: "v_calibracion_vigente"
            referencedColumns: ["clave"]
          },
        ]
      }
      senales_catalogo: {
        Row: {
          activa: boolean
          actualizado_en: string
          ambito: string
          clave: string
          condicion: Json | null
          condicional: boolean
          creado_en: string
          descripcion: string
          direccion: string
          etapa: Database["public"]["Enums"]["etapa_analisis"]
          explicacion_plantilla: string
          familia: Database["public"]["Enums"]["familia_senal"]
          fuente: string | null
          normalizacion: string
          orden_score_card: number
          params_default: Json
          politica: Database["public"]["Enums"]["politica_senal"]
          requiere_modelo: boolean
          tipo_valor: string
          unidad: string | null
        }
        Insert: {
          activa?: boolean
          actualizado_en?: string
          ambito: string
          clave: string
          condicion?: Json | null
          condicional?: boolean
          creado_en?: string
          descripcion: string
          direccion: string
          etapa: Database["public"]["Enums"]["etapa_analisis"]
          explicacion_plantilla: string
          familia: Database["public"]["Enums"]["familia_senal"]
          fuente?: string | null
          normalizacion: string
          orden_score_card?: number
          params_default?: Json
          politica?: Database["public"]["Enums"]["politica_senal"]
          requiere_modelo?: boolean
          tipo_valor: string
          unidad?: string | null
        }
        Update: {
          activa?: boolean
          actualizado_en?: string
          ambito?: string
          clave?: string
          condicion?: Json | null
          condicional?: boolean
          creado_en?: string
          descripcion?: string
          direccion?: string
          etapa?: Database["public"]["Enums"]["etapa_analisis"]
          explicacion_plantilla?: string
          familia?: Database["public"]["Enums"]["familia_senal"]
          fuente?: string | null
          normalizacion?: string
          orden_score_card?: number
          params_default?: Json
          politica?: Database["public"]["Enums"]["politica_senal"]
          requiere_modelo?: boolean
          tipo_valor?: string
          unidad?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      v_calibracion_vigente: {
        Row: {
          activa: boolean | null
          auc: number | null
          calibracion_clave: string | null
          calibrada_en: string | null
          clave: string | null
          f1: number | null
          familia: Database["public"]["Enums"]["familia_senal"] | null
          muestras: number | null
          normalizacion: string | null
          params_vigentes: Json | null
          perfil_clave: string | null
          peso_nominal: number | null
          politica: Database["public"]["Enums"]["politica_senal"] | null
          sin_calibrar: boolean | null
          tope_veto_vigente: number | null
          umbral_veto_vigente: number | null
          umbral_vigente: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      _ca5_modelo_perfil: {
        Args: { p_modelo_id: string; p_perfil_id: string; p_revision: string }
        Returns: boolean
      }
      _ca5_validar_contexto: {
        Args: {
          p_evidencia_id: string
          p_modelo_id: string
          p_perfil_id: string
          p_revision: string
        }
        Returns: undefined
      }
      banda_score: {
        Args: { p_score: number; p_umbral_alto: number; p_umbral_bajo: number }
        Returns: Database["public"]["Enums"]["decision_umbral"]
      }
      buscar_near_duplicates: {
        Args: { p_evidencia_id: string; p_limite?: number; p_umbral?: number }
        Returns: {
          evidencia_id: string
          reporte_id: string
          similitud: number
        }[]
      }
      buscar_near_duplicates_ca5: {
        Args: {
          p_evidencia_id: string
          p_limite: number
          p_modelo_id: string
          p_perfil_id: string
          p_revision: string
        }
        Returns: {
          creado_en: string
          evidencia_similar_id: string
          modelo_id: string
          reporte_similar_id: string
          revision_modelo: string
          similitud: number
        }[]
      }
      buscar_vecinos_estructurado: {
        Args: {
          p_evidencia_id: string
          p_limite: number
          p_ventana_dias: number
        }
        Returns: {
          creado_en: string
          distancia_hamming: number
          evidencia_id: string
          origen_evidencia_id: string
          phash: unknown
          reporte_id: string
          sha256_servidor: string
        }[]
      }
      crear_borrador_perfil: {
        Args: {
          p_clave: string
          p_configuracion_bandas_id?: string
          p_configuracion_pesos_id?: string
          p_configuracion_pipeline_id?: string
          p_configuracion_umbrales_id?: string
          p_notas?: string
          p_regla_agregacion?: Json
        }
        Returns: string
      }
      fijar_embedding_ca5: {
        Args: {
          p_embedding: string
          p_evidencia_id: string
          p_modelo_id: string
          p_perfil_id: string
          p_revision: string
        }
        Returns: {
          estado: string
          evidencia_id: string
          modelo_id: string
          revision_modelo: string
        }[]
      }
      obtener_embedding_ca5: {
        Args: {
          p_evidencia_id: string
          p_modelo_id: string
          p_perfil_id: string
          p_revision: string
        }
        Returns: {
          creado_en: string
          embedding: string
          evidencia_id: string
          modelo_id: string
          revision_modelo: string
        }[]
      }
      perfil_por_id: {
        Args: { p_perfil_id: string }
        Returns: {
          bandas: Json
          calibrado: boolean
          clave: string
          modelos: Json
          perfil_id: string
          pesos: Json
          pipeline: Json
          regla_agregacion: Json
          umbrales: Json
        }[]
      }
      perfil_vigente: {
        Args: never
        Returns: {
          bandas: Json
          calibrado: boolean
          clave: string
          modelos: Json
          perfil_id: string
          pesos: Json
          pipeline: Json
          regla_agregacion: Json
          umbrales: Json
        }[]
      }
      politica_senal_perfil: {
        Args: { p_clave: string; p_perfil_id: string }
        Returns: Database["public"]["Enums"]["politica_senal"]
      }
      proyeccion_modelos_perfil: {
        Args: { p_perfil_id: string }
        Returns: Json
      }
      publicar_perfil: { Args: { p_borrador_id: string }; Returns: string }
      recaptura_confirmada: {
        Args: { p_analisis: string; p_evidencia?: string }
        Returns: boolean
      }
      reconciliar_senales_score: {
        Args: {
          p_analisis_id: string
          p_evidencia_id: string
          p_score: Json
          p_senales: Json
        }
        Returns: undefined
      }
      senal_referenciada_por_perfil_publicado: {
        Args: { p_clave: string }
        Returns: boolean
      }
      validar_activacion_ca5: { Args: never; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      analisis: {
        Row: {
          consumidor: Database["public"]["Enums"]["consumidor_analisis"]
          creado_en: string
          disponible_en: string
          duracion_ms: number | null
          error_codigo: string | null
          error_ultimo: string | null
          estado: Database["public"]["Enums"]["estado_analisis"]
          finalizado_en: string | null
          id: string
          iniciado_en: string | null
          intento: number
          latido_en: string | null
          max_intentos: number
          origen_dato: Database["public"]["Enums"]["origen_dato"]
          perfil_ejecucion_id: string | null
          pipeline_version: string | null
          prioridad: number
          reporte_id: string
          tomado_en: string | null
          version: number
          worker_id: string | null
        }
        Insert: {
          consumidor?: Database["public"]["Enums"]["consumidor_analisis"]
          creado_en?: string
          disponible_en?: string
          duracion_ms?: number | null
          error_codigo?: string | null
          error_ultimo?: string | null
          estado?: Database["public"]["Enums"]["estado_analisis"]
          finalizado_en?: string | null
          id?: string
          iniciado_en?: string | null
          intento?: number
          latido_en?: string | null
          max_intentos?: number
          origen_dato?: Database["public"]["Enums"]["origen_dato"]
          perfil_ejecucion_id?: string | null
          pipeline_version?: string | null
          prioridad?: number
          reporte_id: string
          tomado_en?: string | null
          version?: number
          worker_id?: string | null
        }
        Update: {
          consumidor?: Database["public"]["Enums"]["consumidor_analisis"]
          creado_en?: string
          disponible_en?: string
          duracion_ms?: number | null
          error_codigo?: string | null
          error_ultimo?: string | null
          estado?: Database["public"]["Enums"]["estado_analisis"]
          finalizado_en?: string | null
          id?: string
          iniciado_en?: string | null
          intento?: number
          latido_en?: string | null
          max_intentos?: number
          origen_dato?: Database["public"]["Enums"]["origen_dato"]
          perfil_ejecucion_id?: string | null
          pipeline_version?: string | null
          prioridad?: number
          reporte_id?: string
          tomado_en?: string | null
          version?: number
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "analisis_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "analisis_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      analisis_etapas: {
        Row: {
          analisis_id: string
          duracion_ms: number | null
          error: string | null
          estado: Database["public"]["Enums"]["estado_etapa"]
          etapa: Database["public"]["Enums"]["etapa_analisis"]
          finalizado_en: string | null
          id: string
          iniciado_en: string | null
          metricas: Json
          modelo_id: string | null
          motivo_omision: string | null
          orden: number
          senales_omitidas: Json
        }
        Insert: {
          analisis_id: string
          duracion_ms?: number | null
          error?: string | null
          estado?: Database["public"]["Enums"]["estado_etapa"]
          etapa: Database["public"]["Enums"]["etapa_analisis"]
          finalizado_en?: string | null
          id?: string
          iniciado_en?: string | null
          metricas?: Json
          modelo_id?: string | null
          motivo_omision?: string | null
          orden: number
          senales_omitidas?: Json
        }
        Update: {
          analisis_id?: string
          duracion_ms?: number | null
          error?: string | null
          estado?: Database["public"]["Enums"]["estado_etapa"]
          etapa?: Database["public"]["Enums"]["etapa_analisis"]
          finalizado_en?: string | null
          id?: string
          iniciado_en?: string | null
          metricas?: Json
          modelo_id?: string | null
          motivo_omision?: string | null
          orden?: number
          senales_omitidas?: Json
        }
        Relationships: [
          {
            foreignKeyName: "analisis_etapas_analisis_id_fkey"
            columns: ["analisis_id"]
            isOneToOne: false
            referencedRelation: "analisis"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "analisis_etapas_modelo_id_fkey"
            columns: ["modelo_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
        ]
      }
      auditoria_log: {
        Row: {
          accion: string
          actor_id: string | null
          actor_tipo: Database["public"]["Enums"]["actor_tipo"]
          cliente_integracion_id: string | null
          detalle: Json
          duracion_ms: number | null
          id: number
          ip: unknown
          objeto_id: string | null
          objeto_tipo: string | null
          ocurrido_en: string
          reporte_id: string | null
          resultado: Database["public"]["Enums"]["resultado_auditoria"]
          rol: string | null
          user_agent: string | null
        }
        Insert: {
          accion: string
          actor_id?: string | null
          actor_tipo: Database["public"]["Enums"]["actor_tipo"]
          cliente_integracion_id?: string | null
          detalle?: Json
          duracion_ms?: number | null
          id?: never
          ip?: unknown
          objeto_id?: string | null
          objeto_tipo?: string | null
          ocurrido_en?: string
          reporte_id?: string | null
          resultado?: Database["public"]["Enums"]["resultado_auditoria"]
          rol?: string | null
          user_agent?: string | null
        }
        Update: {
          accion?: string
          actor_id?: string | null
          actor_tipo?: Database["public"]["Enums"]["actor_tipo"]
          cliente_integracion_id?: string | null
          detalle?: Json
          duracion_ms?: number | null
          id?: never
          ip?: unknown
          objeto_id?: string | null
          objeto_tipo?: string | null
          ocurrido_en?: string
          reporte_id?: string | null
          resultado?: Database["public"]["Enums"]["resultado_auditoria"]
          rol?: string | null
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "auditoria_cliente_fk"
            columns: ["cliente_integracion_id"]
            isOneToOne: false
            referencedRelation: "clientes_integracion"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auditoria_log_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auditoria_log_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      auditoria_rechazos_agregados: {
        Row: {
          accion: string
          resultado: Database["public"]["Enums"]["resultado_auditoria"]
          total: number
          ultimo_en: string
          ventana: string
        }
        Insert: {
          accion: string
          resultado: Database["public"]["Enums"]["resultado_auditoria"]
          total?: number
          ultimo_en?: string
          ventana: string
        }
        Update: {
          accion?: string
          resultado?: Database["public"]["Enums"]["resultado_auditoria"]
          total?: number
          ultimo_en?: string
          ventana?: string
        }
        Relationships: []
      }
      avisos_intentos: {
        Row: {
          aviso_id: string
          error: string | null
          http_status: number | null
          id: number
          iniciado_en: string
          intento_n: number
          ok: boolean
        }
        Insert: {
          aviso_id: string
          error?: string | null
          http_status?: number | null
          id?: never
          iniciado_en?: string
          intento_n: number
          ok: boolean
        }
        Update: {
          aviso_id?: string
          error?: string | null
          http_status?: number | null
          id?: never
          iniciado_en?: string
          intento_n?: number
          ok?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "avisos_intentos_aviso_id_fkey"
            columns: ["aviso_id"]
            isOneToOne: false
            referencedRelation: "avisos_salientes"
            referencedColumns: ["aviso_id"]
          },
        ]
      }
      avisos_intervenciones_manuales: {
        Row: {
          accion: string
          actor_rol: string
          actor_sub: string
          aviso_id: string
          causa_visible: string
          error_visible: string | null
          http_status: number | null
          id: number
          iniciado_en: string
          lote_id: string | null
          ok: boolean
        }
        Insert: {
          accion: string
          actor_rol: string
          actor_sub: string
          aviso_id: string
          causa_visible?: string
          error_visible?: string | null
          http_status?: number | null
          id?: never
          iniciado_en?: string
          lote_id?: string | null
          ok: boolean
        }
        Update: {
          accion?: string
          actor_rol?: string
          actor_sub?: string
          aviso_id?: string
          causa_visible?: string
          error_visible?: string | null
          http_status?: number | null
          id?: never
          iniciado_en?: string
          lote_id?: string | null
          ok?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "avisos_intervenciones_manuales_aviso_id_fkey"
            columns: ["aviso_id"]
            isOneToOne: false
            referencedRelation: "avisos_salientes"
            referencedColumns: ["aviso_id"]
          },
        ]
      }
      avisos_legales: {
        Row: {
          contenido_md: string
          id: string
          sha256: string | null
          titulo: string
          version: string
          vigente_desde: string
          vigente_hasta: string | null
        }
        Insert: {
          contenido_md: string
          id?: string
          sha256?: string | null
          titulo: string
          version: string
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Update: {
          contenido_md?: string
          id?: string
          sha256?: string | null
          titulo?: string
          version?: string
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Relationships: []
      }
      avisos_salientes: {
        Row: {
          accion: Database["public"]["Enums"]["accion_decision"]
          actualizado_en: string
          aviso_id: string
          creado_en: string
          cuerpo: Json
          destino: string
          estado_notificado: string
          evento_id: number
          firma_b64: string | null
          hash_cuerpo: string | null
          huella: string | null
          intentos: number
          kid: string | null
          numero_expediente: string
          proximo_intento_en: string | null
          purgado_en: string | null
          reclamado_hasta: string | null
          reclamado_por: string | null
          reclamo_id: string | null
          reporte_id: string
          resultado: string
          ultimo_error: string | null
          url: string | null
        }
        Insert: {
          accion: Database["public"]["Enums"]["accion_decision"]
          actualizado_en?: string
          aviso_id?: string
          creado_en?: string
          cuerpo: Json
          destino?: string
          estado_notificado: string
          evento_id: number
          firma_b64?: string | null
          hash_cuerpo?: string | null
          huella?: string | null
          intentos?: number
          kid?: string | null
          numero_expediente: string
          proximo_intento_en?: string | null
          purgado_en?: string | null
          reclamado_hasta?: string | null
          reclamado_por?: string | null
          reclamo_id?: string | null
          reporte_id: string
          resultado?: string
          ultimo_error?: string | null
          url?: string | null
        }
        Update: {
          accion?: Database["public"]["Enums"]["accion_decision"]
          actualizado_en?: string
          aviso_id?: string
          creado_en?: string
          cuerpo?: Json
          destino?: string
          estado_notificado?: string
          evento_id?: number
          firma_b64?: string | null
          hash_cuerpo?: string | null
          huella?: string | null
          intentos?: number
          kid?: string | null
          numero_expediente?: string
          proximo_intento_en?: string | null
          purgado_en?: string | null
          reclamado_hasta?: string | null
          reclamado_por?: string | null
          reclamo_id?: string | null
          reporte_id?: string
          resultado?: string
          ultimo_error?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "avisos_salientes_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "avisos_salientes_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      cache_ia_generada: {
        Row: {
          clasificacion: string | null
          confianza: number | null
          creado_en: string
          estado: string
          id: string
          indicador: number | null
          modelo: string
          prompt: string
          proveedor_id: string
          revision: string
          servicio: string
          sha256_original: string
        }
        Insert: {
          clasificacion?: string | null
          confianza?: number | null
          creado_en?: string
          estado: string
          id?: string
          indicador?: number | null
          modelo: string
          prompt: string
          proveedor_id: string
          revision: string
          servicio: string
          sha256_original: string
        }
        Update: {
          clasificacion?: string | null
          confianza?: number | null
          creado_en?: string
          estado?: string
          id?: string
          indicador?: number | null
          modelo?: string
          prompt?: string
          proveedor_id?: string
          revision?: string
          servicio?: string
          sha256_original?: string
        }
        Relationships: [
          {
            foreignKeyName: "cache_ia_generada_proveedor_id_fkey"
            columns: ["proveedor_id"]
            isOneToOne: false
            referencedRelation: "dataset_proveedores_remotos"
            referencedColumns: ["id"]
          },
        ]
      }
      casos_entrenamiento_exportados: {
        Row: {
          exportado_en: string
          fotos_exportadas: number
          fotos_retiradas_en: string | null
          huella_caso: string
          huella_materia: string
          nivel: Database["public"]["Enums"]["nivel_entrenamiento"]
          primera_exportacion_id: string
          reporte_id: string
          retirado_en: string | null
          retiro_fotos_solicitado_en: string | null
          retiro_solicitado_en: string | null
          ultima_exportacion_id: string
        }
        Insert: {
          exportado_en?: string
          fotos_exportadas?: number
          fotos_retiradas_en?: string | null
          huella_caso: string
          huella_materia: string
          nivel: Database["public"]["Enums"]["nivel_entrenamiento"]
          primera_exportacion_id: string
          reporte_id: string
          retirado_en?: string | null
          retiro_fotos_solicitado_en?: string | null
          retiro_solicitado_en?: string | null
          ultima_exportacion_id: string
        }
        Update: {
          exportado_en?: string
          fotos_exportadas?: number
          fotos_retiradas_en?: string | null
          huella_caso?: string
          huella_materia?: string
          nivel?: Database["public"]["Enums"]["nivel_entrenamiento"]
          primera_exportacion_id?: string
          reporte_id?: string
          retirado_en?: string | null
          retiro_fotos_solicitado_en?: string | null
          retiro_solicitado_en?: string | null
          ultima_exportacion_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "casos_entrenamiento_exportados_primera_exportacion_id_fkey"
            columns: ["primera_exportacion_id"]
            isOneToOne: false
            referencedRelation: "exportaciones_entrenamiento"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "casos_entrenamiento_exportados_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "casos_entrenamiento_exportados_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
          {
            foreignKeyName: "casos_entrenamiento_exportados_ultima_exportacion_id_fkey"
            columns: ["ultima_exportacion_id"]
            isOneToOne: false
            referencedRelation: "exportaciones_entrenamiento"
            referencedColumns: ["id"]
          },
        ]
      }
      ciudades: {
        Row: {
          activa: boolean
          centro: unknown
          codigo_dane: string
          creado_en: string
          departamento: string
          limite: unknown
          limite_aproximado: boolean
          nombre: string
          timezone: string
        }
        Insert: {
          activa?: boolean
          centro: unknown
          codigo_dane: string
          creado_en?: string
          departamento: string
          limite?: unknown
          limite_aproximado?: boolean
          nombre: string
          timezone?: string
        }
        Update: {
          activa?: boolean
          centro?: unknown
          codigo_dane?: string
          creado_en?: string
          departamento?: string
          limite?: unknown
          limite_aproximado?: boolean
          nombre?: string
          timezone?: string
        }
        Relationships: []
      }
      clasificacion_hechos: {
        Row: {
          clasificacion_id: string
          hecho_id: string
        }
        Insert: {
          clasificacion_id: string
          hecho_id: string
        }
        Update: {
          clasificacion_id?: string
          hecho_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "clasificacion_hechos_clasificacion_id_fkey"
            columns: ["clasificacion_id"]
            isOneToOne: false
            referencedRelation: "clasificaciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clasificacion_hechos_hecho_id_fkey"
            columns: ["hecho_id"]
            isOneToOne: false
            referencedRelation: "hechos_visuales"
            referencedColumns: ["id"]
          },
        ]
      }
      clasificacion_soportes_normativos: {
        Row: {
          clasificacion_id: string
          consulta_id: string
          resultado_orden: number
        }
        Insert: {
          clasificacion_id: string
          consulta_id: string
          resultado_orden: number
        }
        Update: {
          clasificacion_id?: string
          consulta_id?: string
          resultado_orden?: number
        }
        Relationships: [
          {
            foreignKeyName: "clasificacion_soportes_normati_consulta_id_resultado_orden_fkey"
            columns: ["consulta_id", "resultado_orden"]
            isOneToOne: false
            referencedRelation: "consulta_resultados"
            referencedColumns: ["consulta_id", "orden"]
          },
          {
            foreignKeyName: "clasificacion_soportes_normativos_clasificacion_id_fkey"
            columns: ["clasificacion_id"]
            isOneToOne: false
            referencedRelation: "clasificaciones"
            referencedColumns: ["id"]
          },
        ]
      }
      clasificaciones: {
        Row: {
          analisis_id: string | null
          codigo_infraccion: string | null
          confianza: number
          costo_usd: number | null
          creado_en: string
          creado_por: string | null
          detalle: Json
          esquema_valido: boolean
          evaluacion_normativa_id: string | null
          evidencia_visual: Json
          fuente: Database["public"]["Enums"]["fuente_clasificacion"]
          guardrails: Json
          id: string
          literal: string | null
          metodo: string | null
          modelo_id: string | null
          neurocnt_ejecucion_id: string | null
          prompt_version: string | null
          razonamiento: string
          reporte_id: string
          respuesta_cruda: Json | null
          tokens_entrada: number | null
          tokens_salida: number | null
          traza_id: string | null
        }
        Insert: {
          analisis_id?: string | null
          codigo_infraccion?: string | null
          confianza: number
          costo_usd?: number | null
          creado_en?: string
          creado_por?: string | null
          detalle?: Json
          esquema_valido: boolean
          evaluacion_normativa_id?: string | null
          evidencia_visual?: Json
          fuente: Database["public"]["Enums"]["fuente_clasificacion"]
          guardrails?: Json
          id?: string
          literal?: string | null
          metodo?: string | null
          modelo_id?: string | null
          neurocnt_ejecucion_id?: string | null
          prompt_version?: string | null
          razonamiento: string
          reporte_id: string
          respuesta_cruda?: Json | null
          tokens_entrada?: number | null
          tokens_salida?: number | null
          traza_id?: string | null
        }
        Update: {
          analisis_id?: string | null
          codigo_infraccion?: string | null
          confianza?: number
          costo_usd?: number | null
          creado_en?: string
          creado_por?: string | null
          detalle?: Json
          esquema_valido?: boolean
          evaluacion_normativa_id?: string | null
          evidencia_visual?: Json
          fuente?: Database["public"]["Enums"]["fuente_clasificacion"]
          guardrails?: Json
          id?: string
          literal?: string | null
          metodo?: string | null
          modelo_id?: string | null
          neurocnt_ejecucion_id?: string | null
          prompt_version?: string | null
          razonamiento?: string
          reporte_id?: string
          respuesta_cruda?: Json | null
          tokens_entrada?: number | null
          tokens_salida?: number | null
          traza_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clasificaciones_analisis_id_fkey"
            columns: ["analisis_id"]
            isOneToOne: false
            referencedRelation: "analisis"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clasificaciones_analisis_reporte_fk"
            columns: ["analisis_id", "reporte_id"]
            isOneToOne: false
            referencedRelation: "analisis"
            referencedColumns: ["id", "reporte_id"]
          },
          {
            foreignKeyName: "clasificaciones_codigo_infraccion_fkey"
            columns: ["codigo_infraccion"]
            isOneToOne: false
            referencedRelation: "infracciones"
            referencedColumns: ["codigo"]
          },
          {
            foreignKeyName: "clasificaciones_evaluacion_normativa_id_fkey"
            columns: ["evaluacion_normativa_id"]
            isOneToOne: false
            referencedRelation: "evaluaciones_normativas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clasificaciones_literal_fk"
            columns: ["codigo_infraccion", "literal"]
            isOneToOne: false
            referencedRelation: "infraccion_literales"
            referencedColumns: ["codigo_infraccion", "literal"]
          },
          {
            foreignKeyName: "clasificaciones_modelo_id_fkey"
            columns: ["modelo_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clasificaciones_neurocnt_fk"
            columns: ["neurocnt_ejecucion_id", "analisis_id", "reporte_id"]
            isOneToOne: false
            referencedRelation: "neurocnt_ejecuciones"
            referencedColumns: ["id", "analisis_id", "reporte_id"]
          },
          {
            foreignKeyName: "clasificaciones_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clasificaciones_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      claves_firma: {
        Row: {
          algoritmo: string
          clave_publica: string
          creado_en: string
          huella: string
          id: string
          nombre: string
          vigente_desde: string
          vigente_hasta: string | null
        }
        Insert: {
          algoritmo?: string
          clave_publica: string
          creado_en?: string
          huella: string
          id?: string
          nombre: string
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Update: {
          algoritmo?: string
          clave_publica?: string
          creado_en?: string
          huella?: string
          id?: string
          nombre?: string
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Relationships: []
      }
      clientes_integracion: {
        Row: {
          activo: boolean
          api_key_hash: string
          creado_en: string
          creado_por: string | null
          expira_en: string | null
          id: string
          nombre: string
          prefijo_clave: string
          scopes: string[]
          ultimo_uso_en: string | null
        }
        Insert: {
          activo?: boolean
          api_key_hash: string
          creado_en?: string
          creado_por?: string | null
          expira_en?: string | null
          id?: string
          nombre: string
          prefijo_clave: string
          scopes: string[]
          ultimo_uso_en?: string | null
        }
        Update: {
          activo?: boolean
          api_key_hash?: string
          creado_en?: string
          creado_por?: string | null
          expira_en?: string | null
          id?: string
          nombre?: string
          prefijo_clave?: string
          scopes?: string[]
          ultimo_uso_en?: string | null
        }
        Relationships: []
      }
      clips_fotogramas: {
        Row: {
          alto_px: number
          ancho_px: number
          creado_en: string
          id: string
          indice: number
          mime: string
          modelo_id: string
          regiones_redactadas: Json
          reporte_id: string
          ruta_storage: string
          sha256: string
          tamano_bytes: number
          tipo: string
        }
        Insert: {
          alto_px: number
          ancho_px: number
          creado_en?: string
          id?: string
          indice: number
          mime?: string
          modelo_id?: string
          regiones_redactadas?: Json
          reporte_id: string
          ruta_storage: string
          sha256: string
          tamano_bytes: number
          tipo: string
        }
        Update: {
          alto_px?: number
          ancho_px?: number
          creado_en?: string
          id?: string
          indice?: number
          mime?: string
          modelo_id?: string
          regiones_redactadas?: Json
          reporte_id?: string
          ruta_storage?: string
          sha256?: string
          tamano_bytes?: number
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "clips_fotogramas_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clips_fotogramas_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      clips_videos_temporales: {
        Row: {
          creado_en: string
          error_codigo: string | null
          estado: string
          expira_en: string | null
          id: string
          intento_n: number
          lease_expira_en: string | null
          mime: string
          reporte_id: string
          ruta_storage: string
          sha256: string | null
          solicitado_por: string
          tamano_bytes: number | null
          worker_id: string | null
        }
        Insert: {
          creado_en?: string
          error_codigo?: string | null
          estado?: string
          expira_en?: string | null
          id?: string
          intento_n?: number
          lease_expira_en?: string | null
          mime?: string
          reporte_id: string
          ruta_storage: string
          sha256?: string | null
          solicitado_por: string
          tamano_bytes?: number | null
          worker_id?: string | null
        }
        Update: {
          creado_en?: string
          error_codigo?: string | null
          estado?: string
          expira_en?: string | null
          id?: string
          intento_n?: number
          lease_expira_en?: string | null
          mime?: string
          reporte_id?: string
          ruta_storage?: string
          sha256?: string | null
          solicitado_por?: string
          tamano_bytes?: number | null
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clips_videos_temporales_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clips_videos_temporales_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      configuraciones: {
        Row: {
          clave: string
          creado_por: string | null
          descripcion: string | null
          id: string
          valor: Json
          version: number
          vigente_desde: string
          vigente_hasta: string | null
        }
        Insert: {
          clave: string
          creado_por?: string | null
          descripcion?: string | null
          id?: string
          valor: Json
          version: number
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Update: {
          clave?: string
          creado_por?: string | null
          descripcion?: string | null
          id?: string
          valor?: Json
          version?: number
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Relationships: []
      }
      consulta_resultados: {
        Row: {
          consulta_id: string
          fragmento_snapshot: string
          hash_fragmento: string | null
          orden: number
          puntaje_recuperacion: number | null
          recuperado_en: string
          referencia_detectada: string | null
          titulo: string | null
          url_final: string
        }
        Insert: {
          consulta_id: string
          fragmento_snapshot: string
          hash_fragmento?: string | null
          orden: number
          puntaje_recuperacion?: number | null
          recuperado_en?: string
          referencia_detectada?: string | null
          titulo?: string | null
          url_final: string
        }
        Update: {
          consulta_id?: string
          fragmento_snapshot?: string
          hash_fragmento?: string | null
          orden?: number
          puntaje_recuperacion?: number | null
          recuperado_en?: string
          referencia_detectada?: string | null
          titulo?: string | null
          url_final?: string
        }
        Relationships: [
          {
            foreignKeyName: "consulta_resultados_consulta_id_fkey"
            columns: ["consulta_id"]
            isOneToOne: false
            referencedRelation: "consultas_normativas"
            referencedColumns: ["id"]
          },
        ]
      }
      consultas_normativas: {
        Row: {
          anonimizado_en: string | null
          creado_en: string
          ejecucion_id: string
          entrada_canonica: Json | null
          entrada_hash: string | null
          error_codigo: string | null
          estado: Database["public"]["Enums"]["estado_consulta_normativa"]
          finalizado_en: string | null
          fuente_id: string
          id: string
          intento: number
          paso_clave: string
          proveedor_version: string
          terminos_busqueda: string
          url_solicitada: string
        }
        Insert: {
          anonimizado_en?: string | null
          creado_en?: string
          ejecucion_id: string
          entrada_canonica?: Json | null
          entrada_hash?: string | null
          error_codigo?: string | null
          estado?: Database["public"]["Enums"]["estado_consulta_normativa"]
          finalizado_en?: string | null
          fuente_id: string
          id?: string
          intento?: number
          paso_clave?: string
          proveedor_version: string
          terminos_busqueda: string
          url_solicitada: string
        }
        Update: {
          anonimizado_en?: string | null
          creado_en?: string
          ejecucion_id?: string
          entrada_canonica?: Json | null
          entrada_hash?: string | null
          error_codigo?: string | null
          estado?: Database["public"]["Enums"]["estado_consulta_normativa"]
          finalizado_en?: string | null
          fuente_id?: string
          id?: string
          intento?: number
          paso_clave?: string
          proveedor_version?: string
          terminos_busqueda?: string
          url_solicitada?: string
        }
        Relationships: [
          {
            foreignKeyName: "consultas_normativas_ejecucion_id_fkey"
            columns: ["ejecucion_id"]
            isOneToOne: false
            referencedRelation: "neurocnt_ejecuciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "consultas_normativas_fuente_id_fkey"
            columns: ["fuente_id"]
            isOneToOne: false
            referencedRelation: "fuentes_normativas"
            referencedColumns: ["id"]
          },
        ]
      }
      contexto_reporte: {
        Row: {
          azimut_solar_deg: number | null
          barrio: string | null
          calculado_en: string | null
          clima: Json | null
          comuna: string | null
          contexto_version: string | null
          direccion_aproximada: string | null
          elevacion_solar_deg: number | null
          es_dia_habil: boolean | null
          es_festivo: boolean | null
          fuentes: Json
          fuentes_disponibles: number | null
          fuentes_reales: number | null
          hora_local: string | null
          instante_objetivo: string | null
          mapillary: Json | null
          origen_dato: Database["public"]["Enums"]["origen_dato"]
          osm_tags: Json | null
          pipeline_version: string | null
          posicion_sol: string | null
          reporte_id: string
          timezone: string | null
        }
        Insert: {
          azimut_solar_deg?: number | null
          barrio?: string | null
          calculado_en?: string | null
          clima?: Json | null
          comuna?: string | null
          contexto_version?: string | null
          direccion_aproximada?: string | null
          elevacion_solar_deg?: number | null
          es_dia_habil?: boolean | null
          es_festivo?: boolean | null
          fuentes?: Json
          fuentes_disponibles?: number | null
          fuentes_reales?: number | null
          hora_local?: string | null
          instante_objetivo?: string | null
          mapillary?: Json | null
          origen_dato?: Database["public"]["Enums"]["origen_dato"]
          osm_tags?: Json | null
          pipeline_version?: string | null
          posicion_sol?: string | null
          reporte_id: string
          timezone?: string | null
        }
        Update: {
          azimut_solar_deg?: number | null
          barrio?: string | null
          calculado_en?: string | null
          clima?: Json | null
          comuna?: string | null
          contexto_version?: string | null
          direccion_aproximada?: string | null
          elevacion_solar_deg?: number | null
          es_dia_habil?: boolean | null
          es_festivo?: boolean | null
          fuentes?: Json
          fuentes_disponibles?: number | null
          fuentes_reales?: number | null
          hora_local?: string | null
          instante_objetivo?: string | null
          mapillary?: Json | null
          origen_dato?: Database["public"]["Enums"]["origen_dato"]
          osm_tags?: Json | null
          pipeline_version?: string | null
          posicion_sol?: string | null
          reporte_id?: string
          timezone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contexto_reporte_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contexto_reporte_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      custodia_eventos: {
        Row: {
          accion: Database["public"]["Enums"]["accion_custodia"]
          actor_id: string | null
          actor_tipo: Database["public"]["Enums"]["actor_tipo"]
          clave_firma_id: string | null
          firma: string | null
          hash: string
          hash_anterior: string
          id: number
          objeto_id: string | null
          objeto_tipo: string | null
          ocurrido_en: string
          payload: Json
          reporte_id: string
          secuencia: number
        }
        Insert: {
          accion: Database["public"]["Enums"]["accion_custodia"]
          actor_id?: string | null
          actor_tipo: Database["public"]["Enums"]["actor_tipo"]
          clave_firma_id?: string | null
          firma?: string | null
          hash: string
          hash_anterior: string
          id?: never
          objeto_id?: string | null
          objeto_tipo?: string | null
          ocurrido_en?: string
          payload?: Json
          reporte_id: string
          secuencia: number
        }
        Update: {
          accion?: Database["public"]["Enums"]["accion_custodia"]
          actor_id?: string | null
          actor_tipo?: Database["public"]["Enums"]["actor_tipo"]
          clave_firma_id?: string | null
          firma?: string | null
          hash?: string
          hash_anterior?: string
          id?: never
          objeto_id?: string | null
          objeto_tipo?: string | null
          ocurrido_en?: string
          payload?: Json
          reporte_id?: string
          secuencia?: number
        }
        Relationships: [
          {
            foreignKeyName: "custodia_eventos_clave_firma_id_fkey"
            columns: ["clave_firma_id"]
            isOneToOne: false
            referencedRelation: "claves_firma"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custodia_eventos_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custodia_eventos_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      dataset_distribucion: {
        Row: {
          actualizado_en: string
          cantidad_declarada: number
          cantidad_encontrada: number
          cantidad_excluida: number
          cantidad_valida: number
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          version_id: string
        }
        Insert: {
          actualizado_en?: string
          cantidad_declarada: number
          cantidad_encontrada?: number
          cantidad_excluida?: number
          cantidad_valida?: number
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          version_id: string
        }
        Update: {
          actualizado_en?: string
          cantidad_declarada?: number
          cantidad_encontrada?: number
          cantidad_excluida?: number
          cantidad_valida?: number
          categoria?: Database["public"]["Enums"]["categoria_muestra"]
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dataset_distribucion_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "dataset_versiones"
            referencedColumns: ["id"]
          },
        ]
      }
      dataset_muestras: {
        Row: {
          anotador_id: string | null
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          codigo_esperado: string | null
          creado_en: string
          dataset_version: string | null
          etiqueta_fraude: boolean | null
          etiqueta_plagio: boolean
          etiquetado_en: string | null
          etiquetas_ia_generada: Json | null
          etiquetas_recaptura: Json | null
          etiquetas_splicing: Json | null
          evidencia_id: string | null
          fuente: string | null
          generador: string | null
          id: string
          licencia: string
          literal_esperado: string | null
          nombre_archivo: string
          notas: string | null
          origen_captura: Database["public"]["Enums"]["origen_captura"]
          placa_esperada: string | null
          reporte_id: string | null
          ruta_storage: string | null
          sha256: string
          split: string | null
        }
        Insert: {
          anotador_id?: string | null
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          codigo_esperado?: string | null
          creado_en?: string
          dataset_version?: string | null
          etiqueta_fraude?: boolean | null
          etiqueta_plagio?: boolean
          etiquetado_en?: string | null
          etiquetas_ia_generada?: Json | null
          etiquetas_recaptura?: Json | null
          etiquetas_splicing?: Json | null
          evidencia_id?: string | null
          fuente?: string | null
          generador?: string | null
          id?: string
          licencia: string
          literal_esperado?: string | null
          nombre_archivo: string
          notas?: string | null
          origen_captura?: Database["public"]["Enums"]["origen_captura"]
          placa_esperada?: string | null
          reporte_id?: string | null
          ruta_storage?: string | null
          sha256: string
          split?: string | null
        }
        Update: {
          anotador_id?: string | null
          categoria?: Database["public"]["Enums"]["categoria_muestra"]
          codigo_esperado?: string | null
          creado_en?: string
          dataset_version?: string | null
          etiqueta_fraude?: boolean | null
          etiqueta_plagio?: boolean
          etiquetado_en?: string | null
          etiquetas_ia_generada?: Json | null
          etiquetas_recaptura?: Json | null
          etiquetas_splicing?: Json | null
          evidencia_id?: string | null
          fuente?: string | null
          generador?: string | null
          id?: string
          licencia?: string
          literal_esperado?: string | null
          nombre_archivo?: string
          notas?: string | null
          origen_captura?: Database["public"]["Enums"]["origen_captura"]
          placa_esperada?: string | null
          reporte_id?: string | null
          ruta_storage?: string | null
          sha256?: string
          split?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dataset_literal_fk"
            columns: ["codigo_esperado", "literal_esperado"]
            isOneToOne: false
            referencedRelation: "infraccion_literales"
            referencedColumns: ["codigo_infraccion", "literal"]
          },
          {
            foreignKeyName: "dataset_muestras_codigo_esperado_fkey"
            columns: ["codigo_esperado"]
            isOneToOne: false
            referencedRelation: "infracciones"
            referencedColumns: ["codigo"]
          },
          {
            foreignKeyName: "dataset_muestras_evidencia_id_fkey"
            columns: ["evidencia_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dataset_muestras_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dataset_muestras_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      dataset_proveedores_aceptacion: {
        Row: {
          aceptado_en: string
          id: string
          imagen_sha256: string
          modelo: string
          prompt: string
          proveedor_id: string
          revision: string
          revocado_en: string | null
          servicio: string
          transferencia_id: string | null
        }
        Insert: {
          aceptado_en?: string
          id?: string
          imagen_sha256: string
          modelo: string
          prompt: string
          proveedor_id: string
          revision: string
          revocado_en?: string | null
          servicio: string
          transferencia_id?: string | null
        }
        Update: {
          aceptado_en?: string
          id?: string
          imagen_sha256?: string
          modelo?: string
          prompt?: string
          proveedor_id?: string
          revision?: string
          revocado_en?: string | null
          servicio?: string
          transferencia_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dataset_proveedores_aceptacion_proveedor_id_fkey"
            columns: ["proveedor_id"]
            isOneToOne: false
            referencedRelation: "dataset_proveedores_remotos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dataset_proveedores_aceptacion_transferencia_id_fkey"
            columns: ["transferencia_id"]
            isOneToOne: false
            referencedRelation: "dataset_transferencias"
            referencedColumns: ["id"]
          },
        ]
      }
      dataset_proveedores_remotos: {
        Row: {
          autorizado: boolean
          autorizado_en: string | null
          autorizado_por: string | null
          condiciones_retencion: string | null
          creado_en: string
          datos_transferidos: string[] | null
          destino_base_url: string | null
          id: string
          limite_costo_usd: number
          limite_segundos: number
          nombre: string
          proposito: string | null
          retencion_dias: number
          retencion_modo: string | null
          retencion_vigencia: string | null
        }
        Insert: {
          autorizado?: boolean
          autorizado_en?: string | null
          autorizado_por?: string | null
          condiciones_retencion?: string | null
          creado_en?: string
          datos_transferidos?: string[] | null
          destino_base_url?: string | null
          id?: string
          limite_costo_usd?: number
          limite_segundos?: number
          nombre: string
          proposito?: string | null
          retencion_dias?: number
          retencion_modo?: string | null
          retencion_vigencia?: string | null
        }
        Update: {
          autorizado?: boolean
          autorizado_en?: string | null
          autorizado_por?: string | null
          condiciones_retencion?: string | null
          creado_en?: string
          datos_transferidos?: string[] | null
          destino_base_url?: string | null
          id?: string
          limite_costo_usd?: number
          limite_segundos?: number
          nombre?: string
          proposito?: string | null
          retencion_dias?: number
          retencion_modo?: string | null
          retencion_vigencia?: string | null
        }
        Relationships: []
      }
      dataset_retiros: {
        Row: {
          constancia: Json
          derivados_eliminados: Json
          eliminacion_verificada: boolean
          id: string
          muestra_id: string
          plazo_productivo_dias: number
          retirado_en: string
          retirado_por: string | null
          version_id: string
        }
        Insert: {
          constancia?: Json
          derivados_eliminados?: Json
          eliminacion_verificada?: boolean
          id?: string
          muestra_id: string
          plazo_productivo_dias?: number
          retirado_en?: string
          retirado_por?: string | null
          version_id: string
        }
        Update: {
          constancia?: Json
          derivados_eliminados?: Json
          eliminacion_verificada?: boolean
          id?: string
          muestra_id?: string
          plazo_productivo_dias?: number
          retirado_en?: string
          retirado_por?: string | null
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dataset_retiros_muestra_id_fkey"
            columns: ["muestra_id"]
            isOneToOne: false
            referencedRelation: "dataset_muestras"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dataset_retiros_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "dataset_versiones"
            referencedColumns: ["id"]
          },
        ]
      }
      dataset_retiros_version: {
        Row: {
          borrados: number
          clave: string
          contenidos_compartidos: number
          contenidos_huerfanos: number
          detalle: Json
          id: string
          muestras_desvinculadas: number
          pendientes: number
          retirado_en: string
          retirado_por: string | null
          version_id: string
        }
        Insert: {
          borrados?: number
          clave: string
          contenidos_compartidos?: number
          contenidos_huerfanos?: number
          detalle?: Json
          id?: string
          muestras_desvinculadas?: number
          pendientes?: number
          retirado_en?: string
          retirado_por?: string | null
          version_id: string
        }
        Update: {
          borrados?: number
          clave?: string
          contenidos_compartidos?: number
          contenidos_huerfanos?: number
          detalle?: Json
          id?: string
          muestras_desvinculadas?: number
          pendientes?: number
          retirado_en?: string
          retirado_por?: string | null
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dataset_retiros_version_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "dataset_versiones"
            referencedColumns: ["id"]
          },
        ]
      }
      dataset_transferencias: {
        Row: {
          autorizacion_snapshot: Json | null
          cerrado_en: string | null
          contexto: string | null
          costo_usd: number | null
          datos_transferidos: string[] | null
          eliminacion_verificada: boolean
          eliminado_en: string | null
          id: string
          modelo: string | null
          muestra_id: string | null
          prompt: string | null
          proveedor_id: string
          reservado_en: string | null
          resultado: string
          revision: string | null
          servicio: string | null
          transferido_en: string
          version_id: string
          volumen_bytes: number | null
        }
        Insert: {
          autorizacion_snapshot?: Json | null
          cerrado_en?: string | null
          contexto?: string | null
          costo_usd?: number | null
          datos_transferidos?: string[] | null
          eliminacion_verificada?: boolean
          eliminado_en?: string | null
          id?: string
          modelo?: string | null
          muestra_id?: string | null
          prompt?: string | null
          proveedor_id: string
          reservado_en?: string | null
          resultado: string
          revision?: string | null
          servicio?: string | null
          transferido_en?: string
          version_id: string
          volumen_bytes?: number | null
        }
        Update: {
          autorizacion_snapshot?: Json | null
          cerrado_en?: string | null
          contexto?: string | null
          costo_usd?: number | null
          datos_transferidos?: string[] | null
          eliminacion_verificada?: boolean
          eliminado_en?: string | null
          id?: string
          modelo?: string | null
          muestra_id?: string | null
          prompt?: string | null
          proveedor_id?: string
          reservado_en?: string | null
          resultado?: string
          revision?: string | null
          servicio?: string | null
          transferido_en?: string
          version_id?: string
          volumen_bytes?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "dataset_transferencias_muestra_id_fkey"
            columns: ["muestra_id"]
            isOneToOne: false
            referencedRelation: "dataset_muestras"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dataset_transferencias_proveedor_id_fkey"
            columns: ["proveedor_id"]
            isOneToOne: false
            referencedRelation: "dataset_proveedores_remotos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dataset_transferencias_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "dataset_versiones"
            referencedColumns: ["id"]
          },
        ]
      }
      dataset_versiones: {
        Row: {
          activado_en: string | null
          cantidad_objetivo: number
          clave: string
          creado_en: string
          dataset_hash: string | null
          distribucion_declarada: Json
          estado: Database["public"]["Enums"]["estado_version"]
          id: string
          retention_period_dias: number
          retirado_en: string | null
          semilla: number | null
          validado_en: string | null
        }
        Insert: {
          activado_en?: string | null
          cantidad_objetivo?: number
          clave: string
          creado_en?: string
          dataset_hash?: string | null
          distribucion_declarada?: Json
          estado?: Database["public"]["Enums"]["estado_version"]
          id?: string
          retention_period_dias?: number
          retirado_en?: string | null
          semilla?: number | null
          validado_en?: string | null
        }
        Update: {
          activado_en?: string | null
          cantidad_objetivo?: number
          clave?: string
          creado_en?: string
          dataset_hash?: string | null
          distribucion_declarada?: Json
          estado?: Database["public"]["Enums"]["estado_version"]
          id?: string
          retention_period_dias?: number
          retirado_en?: string | null
          semilla?: number | null
          validado_en?: string | null
        }
        Relationships: []
      }
      decisiones: {
        Row: {
          accion: Database["public"]["Enums"]["accion_decision"]
          categoria_motivo:
            | Database["public"]["Enums"]["categoria_motivo"]
            | null
          clasificacion_ia_id: string | null
          cliente_integracion_id: string | null
          codigo_confirmado: string | null
          creado_en: string
          id: string
          literal_confirmado: string | null
          motivo: string | null
          reporte_duplicado_de: string | null
          reporte_id: string
          score_id: string | null
          validador_id: string
          via: Database["public"]["Enums"]["via_decision"]
        }
        Insert: {
          accion: Database["public"]["Enums"]["accion_decision"]
          categoria_motivo?:
            | Database["public"]["Enums"]["categoria_motivo"]
            | null
          clasificacion_ia_id?: string | null
          cliente_integracion_id?: string | null
          codigo_confirmado?: string | null
          creado_en?: string
          id?: string
          literal_confirmado?: string | null
          motivo?: string | null
          reporte_duplicado_de?: string | null
          reporte_id: string
          score_id?: string | null
          validador_id?: string
          via?: Database["public"]["Enums"]["via_decision"]
        }
        Update: {
          accion?: Database["public"]["Enums"]["accion_decision"]
          categoria_motivo?:
            | Database["public"]["Enums"]["categoria_motivo"]
            | null
          clasificacion_ia_id?: string | null
          cliente_integracion_id?: string | null
          codigo_confirmado?: string | null
          creado_en?: string
          id?: string
          literal_confirmado?: string | null
          motivo?: string | null
          reporte_duplicado_de?: string | null
          reporte_id?: string
          score_id?: string | null
          validador_id?: string
          via?: Database["public"]["Enums"]["via_decision"]
        }
        Relationships: [
          {
            foreignKeyName: "decisiones_clasificacion_ia_id_fkey"
            columns: ["clasificacion_ia_id"]
            isOneToOne: false
            referencedRelation: "clasificaciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decisiones_clasificacion_reporte_fk"
            columns: ["clasificacion_ia_id", "reporte_id"]
            isOneToOne: false
            referencedRelation: "clasificaciones"
            referencedColumns: ["id", "reporte_id"]
          },
          {
            foreignKeyName: "decisiones_cliente_fk"
            columns: ["cliente_integracion_id"]
            isOneToOne: false
            referencedRelation: "clientes_integracion"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decisiones_codigo_confirmado_fkey"
            columns: ["codigo_confirmado"]
            isOneToOne: false
            referencedRelation: "infracciones"
            referencedColumns: ["codigo"]
          },
          {
            foreignKeyName: "decisiones_literal_fk"
            columns: ["codigo_confirmado", "literal_confirmado"]
            isOneToOne: false
            referencedRelation: "infraccion_literales"
            referencedColumns: ["codigo_infraccion", "literal"]
          },
          {
            foreignKeyName: "decisiones_reporte_duplicado_de_fkey"
            columns: ["reporte_duplicado_de"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decisiones_reporte_duplicado_de_fkey"
            columns: ["reporte_duplicado_de"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
          {
            foreignKeyName: "decisiones_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decisiones_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      dias_no_habiles: {
        Row: {
          ciudad_id: string | null
          creado_en: string
          descripcion: string
          fecha: string
          fuente_normativa: string
          id: string
          verificado: boolean
        }
        Insert: {
          ciudad_id?: string | null
          creado_en?: string
          descripcion: string
          fecha: string
          fuente_normativa: string
          id?: string
          verificado?: boolean
        }
        Update: {
          ciudad_id?: string | null
          creado_en?: string
          descripcion?: string
          fecha?: string
          fuente_normativa?: string
          id?: string
          verificado?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "dias_no_habiles_ciudad_id_fkey"
            columns: ["ciudad_id"]
            isOneToOne: false
            referencedRelation: "ciudades"
            referencedColumns: ["codigo_dane"]
          },
        ]
      }
      estadisticas_publicas_instantaneas: {
        Row: {
          datos: Json
          generado_en: string
          id: string
        }
        Insert: {
          datos: Json
          generado_en?: string
          id?: string
        }
        Update: {
          datos?: Json
          generado_en?: string
          id?: string
        }
        Relationships: []
      }
      evaluacion_consultas: {
        Row: {
          consulta_id: string
          evaluacion_id: string
        }
        Insert: {
          consulta_id: string
          evaluacion_id: string
        }
        Update: {
          consulta_id?: string
          evaluacion_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evaluacion_consultas_consulta_id_fkey"
            columns: ["consulta_id"]
            isOneToOne: false
            referencedRelation: "consultas_normativas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evaluacion_consultas_evaluacion_id_fkey"
            columns: ["evaluacion_id"]
            isOneToOne: false
            referencedRelation: "evaluaciones_normativas"
            referencedColumns: ["id"]
          },
        ]
      }
      evaluacion_hechos: {
        Row: {
          evaluacion_id: string
          hecho_id: string
        }
        Insert: {
          evaluacion_id: string
          hecho_id: string
        }
        Update: {
          evaluacion_id?: string
          hecho_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evaluacion_hechos_evaluacion_id_fkey"
            columns: ["evaluacion_id"]
            isOneToOne: false
            referencedRelation: "evaluaciones_normativas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evaluacion_hechos_hecho_id_fkey"
            columns: ["hecho_id"]
            isOneToOne: false
            referencedRelation: "hechos_visuales"
            referencedColumns: ["id"]
          },
        ]
      }
      evaluacion_resultados: {
        Row: {
          corrida_id: string
          dimension_tipo: string
          dimension_valor: string
          familia: string
          id: string
          metrica: string
          n: number
          valor: number | null
        }
        Insert: {
          corrida_id: string
          dimension_tipo: string
          dimension_valor?: string
          familia: string
          id?: string
          metrica: string
          n: number
          valor?: number | null
        }
        Update: {
          corrida_id?: string
          dimension_tipo?: string
          dimension_valor?: string
          familia?: string
          id?: string
          metrica?: string
          n?: number
          valor?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "evaluacion_resultados_corrida_id_fkey"
            columns: ["corrida_id"]
            isOneToOne: false
            referencedRelation: "evaluaciones_corridas"
            referencedColumns: ["id"]
          },
        ]
      }
      evaluaciones_corridas: {
        Row: {
          commit_sha: string | null
          creado_en: string
          dataset_hash: string
          dataset_version: string
          dataset_version_id: string | null
          ejecutada_en: string
          estado: string
          herramienta: string
          herramienta_version: string
          id: string
          motivo_retiro: string | null
          mvp: boolean
          origen_dato: Database["public"]["Enums"]["origen_dato"]
          particion: string
          payload: Json
          payload_sha256: string
          perfil_ejecucion_id: string
          prompt_version: string | null
          registrada_por: string | null
          registrada_via: string
          retirada_en: string | null
          retirada_por: string | null
          semilla: number | null
        }
        Insert: {
          commit_sha?: string | null
          creado_en?: string
          dataset_hash: string
          dataset_version: string
          dataset_version_id?: string | null
          ejecutada_en: string
          estado: string
          herramienta: string
          herramienta_version: string
          id?: string
          motivo_retiro?: string | null
          mvp: boolean
          origen_dato: Database["public"]["Enums"]["origen_dato"]
          particion: string
          payload: Json
          payload_sha256: string
          perfil_ejecucion_id: string
          prompt_version?: string | null
          registrada_por?: string | null
          registrada_via: string
          retirada_en?: string | null
          retirada_por?: string | null
          semilla?: number | null
        }
        Update: {
          commit_sha?: string | null
          creado_en?: string
          dataset_hash?: string
          dataset_version?: string
          dataset_version_id?: string | null
          ejecutada_en?: string
          estado?: string
          herramienta?: string
          herramienta_version?: string
          id?: string
          motivo_retiro?: string | null
          mvp?: boolean
          origen_dato?: Database["public"]["Enums"]["origen_dato"]
          particion?: string
          payload?: Json
          payload_sha256?: string
          perfil_ejecucion_id?: string
          prompt_version?: string | null
          registrada_por?: string | null
          registrada_via?: string
          retirada_en?: string | null
          retirada_por?: string | null
          semilla?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "evaluaciones_corridas_dataset_version_id_fkey"
            columns: ["dataset_version_id"]
            isOneToOne: false
            referencedRelation: "dataset_versiones"
            referencedColumns: ["id"]
          },
        ]
      }
      evaluaciones_normativas: {
        Row: {
          anonimizado_en: string | null
          costo_usd: number | null
          creado_en: string
          ejecucion_id: string
          entrada_canonica: Json | null
          entrada_hash: string | null
          estado: Database["public"]["Enums"]["estado_evaluacion_normativa"]
          finalizado_en: string | null
          id: string
          intento: number
          modelo_id: string
          paso_clave: string
          prompt_version: string
          respuesta_canonica: Json | null
          respuesta_hash: string | null
          schema_version: string
          tokens_entrada: number | null
          tokens_salida: number | null
          traza_id: string | null
        }
        Insert: {
          anonimizado_en?: string | null
          costo_usd?: number | null
          creado_en?: string
          ejecucion_id: string
          entrada_canonica?: Json | null
          entrada_hash?: string | null
          estado?: Database["public"]["Enums"]["estado_evaluacion_normativa"]
          finalizado_en?: string | null
          id?: string
          intento?: number
          modelo_id: string
          paso_clave?: string
          prompt_version: string
          respuesta_canonica?: Json | null
          respuesta_hash?: string | null
          schema_version: string
          tokens_entrada?: number | null
          tokens_salida?: number | null
          traza_id?: string | null
        }
        Update: {
          anonimizado_en?: string | null
          costo_usd?: number | null
          creado_en?: string
          ejecucion_id?: string
          entrada_canonica?: Json | null
          entrada_hash?: string | null
          estado?: Database["public"]["Enums"]["estado_evaluacion_normativa"]
          finalizado_en?: string | null
          id?: string
          intento?: number
          modelo_id?: string
          paso_clave?: string
          prompt_version?: string
          respuesta_canonica?: Json | null
          respuesta_hash?: string | null
          schema_version?: string
          tokens_entrada?: number | null
          tokens_salida?: number | null
          traza_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "evaluaciones_normativas_ejecucion_id_fkey"
            columns: ["ejecucion_id"]
            isOneToOne: false
            referencedRelation: "neurocnt_ejecuciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evaluaciones_normativas_modelo_id_fkey"
            columns: ["modelo_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
        ]
      }
      eventos_uso: {
        Row: {
          cliente_version: string
          codigo: string | null
          id: number
          metrica: string | null
          modo: string
          ms_desde_carga: number
          pantalla: string
          paso: string | null
          plataforma: string
          preferencia: string | null
          recibido_en: string
          resultado: string | null
          ruta: string
          superficie: string
          tipo: string
          valor: number | null
          visita_id: string
        }
        Insert: {
          cliente_version: string
          codigo?: string | null
          id?: never
          metrica?: string | null
          modo: string
          ms_desde_carga: number
          pantalla: string
          paso?: string | null
          plataforma: string
          preferencia?: string | null
          recibido_en?: string
          resultado?: string | null
          ruta: string
          superficie: string
          tipo: string
          valor?: number | null
          visita_id: string
        }
        Update: {
          cliente_version?: string
          codigo?: string | null
          id?: never
          metrica?: string | null
          modo?: string
          ms_desde_carga?: number
          pantalla?: string
          paso?: string | null
          plataforma?: string
          preferencia?: string | null
          recibido_en?: string
          resultado?: string | null
          ruta?: string
          superficie?: string
          tipo?: string
          valor?: number | null
          visita_id?: string
        }
        Relationships: []
      }
      evidencias: {
        Row: {
          alto_px: number | null
          ancho_px: number | null
          bucket: string
          c2pa: Json | null
          creado_en: string
          derivada_de: string | null
          detecciones: Json | null
          es_principal: boolean | null
          exif_saneado: Json | null
          hash_cliente: string | null
          hash_coincide: boolean | null
          id: string
          integridad_verificada_en: string | null
          mime: string
          modelo_id: string | null
          orden: number
          phash: unknown
          purga_request_id: number | null
          purgado_en: string | null
          regiones_redactadas: Json | null
          reporte_id: string
          ruta_storage: string
          sha256_servidor: string
          tamano_bytes: number
          tipo: Database["public"]["Enums"]["tipo_evidencia"]
        }
        Insert: {
          alto_px?: number | null
          ancho_px?: number | null
          bucket: string
          c2pa?: Json | null
          creado_en?: string
          derivada_de?: string | null
          detecciones?: Json | null
          es_principal?: boolean | null
          exif_saneado?: Json | null
          hash_cliente?: string | null
          hash_coincide?: boolean | null
          id?: string
          integridad_verificada_en?: string | null
          mime: string
          modelo_id?: string | null
          orden?: number
          phash?: unknown
          purga_request_id?: number | null
          purgado_en?: string | null
          regiones_redactadas?: Json | null
          reporte_id: string
          ruta_storage: string
          sha256_servidor: string
          tamano_bytes: number
          tipo: Database["public"]["Enums"]["tipo_evidencia"]
        }
        Update: {
          alto_px?: number | null
          ancho_px?: number | null
          bucket?: string
          c2pa?: Json | null
          creado_en?: string
          derivada_de?: string | null
          detecciones?: Json | null
          es_principal?: boolean | null
          exif_saneado?: Json | null
          hash_cliente?: string | null
          hash_coincide?: boolean | null
          id?: string
          integridad_verificada_en?: string | null
          mime?: string
          modelo_id?: string | null
          orden?: number
          phash?: unknown
          purga_request_id?: number | null
          purgado_en?: string | null
          regiones_redactadas?: Json | null
          reporte_id?: string
          ruta_storage?: string
          sha256_servidor?: string
          tamano_bytes?: number
          tipo?: Database["public"]["Enums"]["tipo_evidencia"]
        }
        Relationships: [
          {
            foreignKeyName: "evidencias_derivada_de_fkey"
            columns: ["derivada_de"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidencias_derivada_reporte_fk"
            columns: ["derivada_de", "reporte_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id", "reporte_id"]
          },
          {
            foreignKeyName: "evidencias_modelo_id_fkey"
            columns: ["modelo_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidencias_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidencias_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      exportaciones_entrenamiento: {
        Row: {
          bucket: string
          casos_con_error: number | null
          casos_sin_cambios: number | null
          casos_subidos: number | null
          contrato: string
          destino: string
          estado: Database["public"]["Enums"]["estado_exportacion_entrenamiento"]
          fotos_borradas: number | null
          fotos_subidas: number | null
          herramienta_version: string
          id: string
          iniciada_en: string
          manifiesto_sha256: string | null
          prefijo: string
          retiros: number | null
          retiros_fotos: number | null
          retiros_total: number | null
          terminada_en: string | null
        }
        Insert: {
          bucket: string
          casos_con_error?: number | null
          casos_sin_cambios?: number | null
          casos_subidos?: number | null
          contrato: string
          destino?: string
          estado?: Database["public"]["Enums"]["estado_exportacion_entrenamiento"]
          fotos_borradas?: number | null
          fotos_subidas?: number | null
          herramienta_version: string
          id?: string
          iniciada_en?: string
          manifiesto_sha256?: string | null
          prefijo?: string
          retiros?: number | null
          retiros_fotos?: number | null
          retiros_total?: number | null
          terminada_en?: string | null
        }
        Update: {
          bucket?: string
          casos_con_error?: number | null
          casos_sin_cambios?: number | null
          casos_subidos?: number | null
          contrato?: string
          destino?: string
          estado?: Database["public"]["Enums"]["estado_exportacion_entrenamiento"]
          fotos_borradas?: number | null
          fotos_subidas?: number | null
          herramienta_version?: string
          id?: string
          iniciada_en?: string
          manifiesto_sha256?: string | null
          prefijo?: string
          retiros?: number | null
          retiros_fotos?: number | null
          retiros_total?: number | null
          terminada_en?: string | null
        }
        Relationships: []
      }
      extraccion_evidencias: {
        Row: {
          evidencia_id: string
          extraccion_id: string
          orden: number
        }
        Insert: {
          evidencia_id: string
          extraccion_id: string
          orden: number
        }
        Update: {
          evidencia_id?: string
          extraccion_id?: string
          orden?: number
        }
        Relationships: [
          {
            foreignKeyName: "extraccion_evidencias_evidencia_id_fkey"
            columns: ["evidencia_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "extraccion_evidencias_extraccion_id_fkey"
            columns: ["extraccion_id"]
            isOneToOne: false
            referencedRelation: "extracciones_visuales"
            referencedColumns: ["id"]
          },
        ]
      }
      extracciones_visuales: {
        Row: {
          anonimizado_en: string | null
          costo_usd: number | null
          creado_en: string
          ejecucion_id: string
          entrada_canonica: Json | null
          entrada_hash: string | null
          estado: Database["public"]["Enums"]["estado_extraccion_visual"]
          finalizado_en: string | null
          id: string
          intento: number
          modelo_id: string
          paso_clave: string
          prompt_version: string
          respuesta_canonica: Json | null
          respuesta_hash: string | null
          schema_version: string
          tokens_entrada: number | null
          tokens_salida: number | null
          traza_id: string | null
        }
        Insert: {
          anonimizado_en?: string | null
          costo_usd?: number | null
          creado_en?: string
          ejecucion_id: string
          entrada_canonica?: Json | null
          entrada_hash?: string | null
          estado?: Database["public"]["Enums"]["estado_extraccion_visual"]
          finalizado_en?: string | null
          id?: string
          intento?: number
          modelo_id: string
          paso_clave?: string
          prompt_version: string
          respuesta_canonica?: Json | null
          respuesta_hash?: string | null
          schema_version: string
          tokens_entrada?: number | null
          tokens_salida?: number | null
          traza_id?: string | null
        }
        Update: {
          anonimizado_en?: string | null
          costo_usd?: number | null
          creado_en?: string
          ejecucion_id?: string
          entrada_canonica?: Json | null
          entrada_hash?: string | null
          estado?: Database["public"]["Enums"]["estado_extraccion_visual"]
          finalizado_en?: string | null
          id?: string
          intento?: number
          modelo_id?: string
          paso_clave?: string
          prompt_version?: string
          respuesta_canonica?: Json | null
          respuesta_hash?: string | null
          schema_version?: string
          tokens_entrada?: number | null
          tokens_salida?: number | null
          traza_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "extracciones_visuales_ejecucion_id_fkey"
            columns: ["ejecucion_id"]
            isOneToOne: false
            referencedRelation: "neurocnt_ejecuciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "extracciones_visuales_modelo_id_fkey"
            columns: ["modelo_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
        ]
      }
      fuentes_geograficas: {
        Row: {
          atribucion: string
          codigo: string
          conjunto: string
          consultado_en: string
          creado_en: string
          entidad: string
          huella_sha256: string
          licencia: string
          url: string
        }
        Insert: {
          atribucion: string
          codigo: string
          conjunto: string
          consultado_en: string
          creado_en?: string
          entidad: string
          huella_sha256: string
          licencia: string
          url: string
        }
        Update: {
          atribucion?: string
          codigo?: string
          conjunto?: string
          consultado_en?: string
          creado_en?: string
          entidad?: string
          huella_sha256?: string
          licencia?: string
          url?: string
        }
        Relationships: []
      }
      fuentes_normativas: {
        Row: {
          activa: boolean
          actualizado_en: string
          creado_en: string
          dominio: string
          id: string
          jurisdiccion: string | null
          referencia_oficial: string
          simulada: boolean
          tipo: Database["public"]["Enums"]["tipo_fuente_normativa"]
          titulo: string
          url_base: string
          verificada: boolean
          vigente_desde: string | null
          vigente_hasta: string | null
        }
        Insert: {
          activa?: boolean
          actualizado_en?: string
          creado_en?: string
          dominio: string
          id?: string
          jurisdiccion?: string | null
          referencia_oficial: string
          simulada?: boolean
          tipo: Database["public"]["Enums"]["tipo_fuente_normativa"]
          titulo: string
          url_base: string
          verificada?: boolean
          vigente_desde?: string | null
          vigente_hasta?: string | null
        }
        Update: {
          activa?: boolean
          actualizado_en?: string
          creado_en?: string
          dominio?: string
          id?: string
          jurisdiccion?: string | null
          referencia_oficial?: string
          simulada?: boolean
          tipo?: Database["public"]["Enums"]["tipo_fuente_normativa"]
          titulo?: string
          url_base?: string
          verificada?: boolean
          vigente_desde?: string | null
          vigente_hasta?: string | null
        }
        Relationships: []
      }
      hechos_catalogo: {
        Row: {
          activo: boolean
          cardinalidad: Database["public"]["Enums"]["cardinalidad_hecho"]
          clave: string
          requiere_soporte_visual: boolean
          tipo_valor: Database["public"]["Enums"]["tipo_valor_hecho"]
          valores_permitidos: Json | null
          version: number
        }
        Insert: {
          activo?: boolean
          cardinalidad?: Database["public"]["Enums"]["cardinalidad_hecho"]
          clave: string
          requiere_soporte_visual?: boolean
          tipo_valor: Database["public"]["Enums"]["tipo_valor_hecho"]
          valores_permitidos?: Json | null
          version: number
        }
        Update: {
          activo?: boolean
          cardinalidad?: Database["public"]["Enums"]["cardinalidad_hecho"]
          clave?: string
          requiere_soporte_visual?: boolean
          tipo_valor?: Database["public"]["Enums"]["tipo_valor_hecho"]
          valores_permitidos?: Json | null
          version?: number
        }
        Relationships: []
      }
      hechos_evidencias: {
        Row: {
          bbox_alto: number
          bbox_ancho: number
          bbox_x: number
          bbox_y: number
          descripcion: string
          evidencia_id: string
          hecho_id: string
        }
        Insert: {
          bbox_alto: number
          bbox_ancho: number
          bbox_x: number
          bbox_y: number
          descripcion: string
          evidencia_id: string
          hecho_id: string
        }
        Update: {
          bbox_alto?: number
          bbox_ancho?: number
          bbox_x?: number
          bbox_y?: number
          descripcion?: string
          evidencia_id?: string
          hecho_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hechos_evidencias_evidencia_id_fkey"
            columns: ["evidencia_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hechos_evidencias_hecho_id_fkey"
            columns: ["hecho_id"]
            isOneToOne: false
            referencedRelation: "hechos_visuales"
            referencedColumns: ["id"]
          },
        ]
      }
      hechos_visuales: {
        Row: {
          catalogo_version: number
          clave: string
          confianza: number
          creado_en: string
          extraccion_id: string
          id: string
          indeterminado: boolean
          orden: number
          valor_booleano: boolean | null
          valor_numero: number | null
          valor_texto: string | null
        }
        Insert: {
          catalogo_version: number
          clave: string
          confianza: number
          creado_en?: string
          extraccion_id: string
          id?: string
          indeterminado?: boolean
          orden: number
          valor_booleano?: boolean | null
          valor_numero?: number | null
          valor_texto?: string | null
        }
        Update: {
          catalogo_version?: number
          clave?: string
          confianza?: number
          creado_en?: string
          extraccion_id?: string
          id?: string
          indeterminado?: boolean
          orden?: number
          valor_booleano?: boolean | null
          valor_numero?: number | null
          valor_texto?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hechos_visuales_clave_catalogo_version_fkey"
            columns: ["clave", "catalogo_version"]
            isOneToOne: false
            referencedRelation: "hechos_catalogo"
            referencedColumns: ["clave", "version"]
          },
          {
            foreignKeyName: "hechos_visuales_extraccion_id_fkey"
            columns: ["extraccion_id"]
            isOneToOne: false
            referencedRelation: "extracciones_visuales"
            referencedColumns: ["id"]
          },
        ]
      }
      infraccion_literales: {
        Row: {
          aplica: boolean
          codigo_infraccion: string
          creado_en: string
          descripcion: string
          fuente_normativa: string
          literal: string
          verificacion_huella: string | null
          verificado: boolean
          verificado_en: string | null
          verificado_por: string | null
          vigente: boolean
        }
        Insert: {
          aplica?: boolean
          codigo_infraccion: string
          creado_en?: string
          descripcion: string
          fuente_normativa: string
          literal: string
          verificacion_huella?: string | null
          verificado?: boolean
          verificado_en?: string | null
          verificado_por?: string | null
          vigente?: boolean
        }
        Update: {
          aplica?: boolean
          codigo_infraccion?: string
          creado_en?: string
          descripcion?: string
          fuente_normativa?: string
          literal?: string
          verificacion_huella?: string | null
          verificado?: boolean
          verificado_en?: string | null
          verificado_por?: string | null
          vigente?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "infraccion_literales_codigo_infraccion_fkey"
            columns: ["codigo_infraccion"]
            isOneToOne: false
            referencedRelation: "infracciones"
            referencedColumns: ["codigo"]
          },
          {
            foreignKeyName: "infraccion_literales_verificado_por_fkey"
            columns: ["verificado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["id"]
          },
        ]
      }
      infracciones: {
        Row: {
          aplica: boolean
          articulo_cnt: string
          categoria: Database["public"]["Enums"]["categoria_infraccion"]
          codigo: string
          creado_en: string
          cuantia_smldv: number
          descripcion: string
          fuente_normativa: string
          inmoviliza: boolean
          verificacion_huella: string | null
          verificado: boolean
          verificado_en: string | null
          verificado_por: string | null
          vigente: boolean
        }
        Insert: {
          aplica?: boolean
          articulo_cnt: string
          categoria: Database["public"]["Enums"]["categoria_infraccion"]
          codigo: string
          creado_en?: string
          cuantia_smldv: number
          descripcion: string
          fuente_normativa: string
          inmoviliza?: boolean
          verificacion_huella?: string | null
          verificado?: boolean
          verificado_en?: string | null
          verificado_por?: string | null
          vigente?: boolean
        }
        Update: {
          aplica?: boolean
          articulo_cnt?: string
          categoria?: Database["public"]["Enums"]["categoria_infraccion"]
          codigo?: string
          creado_en?: string
          cuantia_smldv?: number
          descripcion?: string
          fuente_normativa?: string
          inmoviliza?: boolean
          verificacion_huella?: string | null
          verificado?: boolean
          verificado_en?: string | null
          verificado_por?: string | null
          vigente?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "infracciones_verificado_por_fkey"
            columns: ["verificado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_confirmaciones_decision: {
        Row: {
          accion: string
          aplicada_en: string | null
          cliente_integracion_id: string
          confirmada_en: string | null
          creado_en: string
          cuerpo_hash: string
          decision_id: string | null
          estado: string
          expira_en: string
          id: string
          numero_expediente: string
          uid: string
        }
        Insert: {
          accion: string
          aplicada_en?: string | null
          cliente_integracion_id: string
          confirmada_en?: string | null
          creado_en?: string
          cuerpo_hash: string
          decision_id?: string | null
          estado?: string
          expira_en: string
          id?: string
          numero_expediente: string
          uid: string
        }
        Update: {
          accion?: string
          aplicada_en?: string | null
          cliente_integracion_id?: string
          confirmada_en?: string | null
          creado_en?: string
          cuerpo_hash?: string
          decision_id?: string | null
          estado?: string
          expira_en?: string
          id?: string
          numero_expediente?: string
          uid?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_confirmaciones_decision_cliente_integracion_id_fkey"
            columns: ["cliente_integracion_id"]
            isOneToOne: false
            referencedRelation: "clientes_integracion"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_oauth_clientes: {
        Row: {
          client_id: string
          creado_en: string
          nombre: string | null
          redirect_uris: string[]
          ultima_autz_en: string | null
        }
        Insert: {
          client_id: string
          creado_en?: string
          nombre?: string | null
          redirect_uris: string[]
          ultima_autz_en?: string | null
        }
        Update: {
          client_id?: string
          creado_en?: string
          nombre?: string | null
          redirect_uris?: string[]
          ultima_autz_en?: string | null
        }
        Relationships: []
      }
      mcp_oauth_codigos: {
        Row: {
          aprobada_en: string | null
          client_id: string
          code_challenge: string
          code_challenge_metodo: string
          codigo_hash: string | null
          creado_en: string
          estado: string
          expira_en: string
          id: string
          redirect_uri: string
          state: string
          transaccion_hash: string
          uid: string | null
          usado_en: string | null
        }
        Insert: {
          aprobada_en?: string | null
          client_id: string
          code_challenge: string
          code_challenge_metodo?: string
          codigo_hash?: string | null
          creado_en?: string
          estado?: string
          expira_en: string
          id?: string
          redirect_uri: string
          state: string
          transaccion_hash: string
          uid?: string | null
          usado_en?: string | null
        }
        Update: {
          aprobada_en?: string | null
          client_id?: string
          code_challenge?: string
          code_challenge_metodo?: string
          codigo_hash?: string | null
          creado_en?: string
          estado?: string
          expira_en?: string
          id?: string
          redirect_uri?: string
          state?: string
          transaccion_hash?: string
          uid?: string | null
          usado_en?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_codigos_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "mcp_oauth_clientes"
            referencedColumns: ["client_id"]
          },
        ]
      }
      mcp_oauth_grants: {
        Row: {
          client_id: string
          creado_en: string
          expira_en: string
          id: string
          refresh_anteriores: string[]
          refresh_hash: string
          revocado_en: string | null
          uid: string
          ultimo_refresh_en: string | null
        }
        Insert: {
          client_id: string
          creado_en?: string
          expira_en: string
          id?: string
          refresh_anteriores?: string[]
          refresh_hash: string
          revocado_en?: string | null
          uid: string
          ultimo_refresh_en?: string | null
        }
        Update: {
          client_id?: string
          creado_en?: string
          expira_en?: string
          id?: string
          refresh_anteriores?: string[]
          refresh_hash?: string
          revocado_en?: string | null
          uid?: string
          ultimo_refresh_en?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_grants_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "mcp_oauth_clientes"
            referencedColumns: ["client_id"]
          },
        ]
      }
      mcp_oauth_tokens: {
        Row: {
          access_hash: string
          creado_en: string
          expira_en: string
          grant_id: string
          id: string
          revocado_en: string | null
        }
        Insert: {
          access_hash: string
          creado_en?: string
          expira_en: string
          grant_id: string
          id?: string
          revocado_en?: string | null
        }
        Update: {
          access_hash?: string
          creado_en?: string
          expira_en?: string
          grant_id?: string
          id?: string
          revocado_en?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_tokens_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "mcp_oauth_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      modelos_ia: {
        Row: {
          activo: boolean
          clave: string
          creado_en: string
          dimension_embedding: number | null
          id: string
          licencia: string
          nombre: string
          parametros: Json
          prompt_version: string | null
          proveedor: string
          tipo: Database["public"]["Enums"]["tipo_modelo"]
          version: string
        }
        Insert: {
          activo?: boolean
          clave: string
          creado_en?: string
          dimension_embedding?: number | null
          id?: string
          licencia: string
          nombre: string
          parametros?: Json
          prompt_version?: string | null
          proveedor: string
          tipo: Database["public"]["Enums"]["tipo_modelo"]
          version: string
        }
        Update: {
          activo?: boolean
          clave?: string
          creado_en?: string
          dimension_embedding?: number | null
          id?: string
          licencia?: string
          nombre?: string
          parametros?: Json
          prompt_version?: string | null
          proveedor?: string
          tipo?: Database["public"]["Enums"]["tipo_modelo"]
          version?: string
        }
        Relationships: []
      }
      neurocnt_ejecuciones: {
        Row: {
          analisis_id: string
          capacidades_omitidas: Json
          creado_en: string
          error_codigo: string | null
          error_detalle: string | null
          estado: Database["public"]["Enums"]["estado_neurocnt_ejecucion"]
          finalizado_en: string | null
          id: string
          idempotency_key: string
          iniciado_en: string | null
          intento: number
          latido_en: string | null
          max_intentos: number
          perfil_ejecucion_id: string
          pipeline_version: string
          reporte_id: string
          resultado_canonico: Json | null
          token: string | null
          version: number
          worker_id: string | null
        }
        Insert: {
          analisis_id: string
          capacidades_omitidas?: Json
          creado_en?: string
          error_codigo?: string | null
          error_detalle?: string | null
          estado?: Database["public"]["Enums"]["estado_neurocnt_ejecucion"]
          finalizado_en?: string | null
          id?: string
          idempotency_key: string
          iniciado_en?: string | null
          intento?: number
          latido_en?: string | null
          max_intentos?: number
          perfil_ejecucion_id: string
          pipeline_version: string
          reporte_id: string
          resultado_canonico?: Json | null
          token?: string | null
          version?: number
          worker_id?: string | null
        }
        Update: {
          analisis_id?: string
          capacidades_omitidas?: Json
          creado_en?: string
          error_codigo?: string | null
          error_detalle?: string | null
          estado?: Database["public"]["Enums"]["estado_neurocnt_ejecucion"]
          finalizado_en?: string | null
          id?: string
          idempotency_key?: string
          iniciado_en?: string | null
          intento?: number
          latido_en?: string | null
          max_intentos?: number
          perfil_ejecucion_id?: string
          pipeline_version?: string
          reporte_id?: string
          resultado_canonico?: Json | null
          token?: string | null
          version?: number
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "neurocnt_ejecuciones_analisis_id_reporte_id_fkey"
            columns: ["analisis_id", "reporte_id"]
            isOneToOne: false
            referencedRelation: "analisis"
            referencedColumns: ["id", "reporte_id"]
          },
        ]
      }
      parametros_anuales: {
        Row: {
          anio: number
          creado_en: string
          decreto: string
          fuente_url: string | null
          smmlv: number
          valor_smldv: number | null
          vigente_desde: string
        }
        Insert: {
          anio: number
          creado_en?: string
          decreto: string
          fuente_url?: string | null
          smmlv: number
          valor_smldv?: number | null
          vigente_desde: string
        }
        Update: {
          anio?: number
          creado_en?: string
          decreto?: string
          fuente_url?: string | null
          smmlv?: number
          valor_smldv?: number | null
          vigente_desde?: string
        }
        Relationships: []
      }
      perfiles: {
        Row: {
          activo: boolean
          actualizado_en: string
          alias: string | null
          anonimizado_en: string | null
          creado_en: string
          id: string
          rol: Database["public"]["Enums"]["rol_usuario"]
        }
        Insert: {
          activo?: boolean
          actualizado_en?: string
          alias?: string | null
          anonimizado_en?: string | null
          creado_en?: string
          id: string
          rol?: Database["public"]["Enums"]["rol_usuario"]
        }
        Update: {
          activo?: boolean
          actualizado_en?: string
          alias?: string | null
          anonimizado_en?: string | null
          creado_en?: string
          id?: string
          rol?: Database["public"]["Enums"]["rol_usuario"]
        }
        Relationships: []
      }
      politicas_retencion: {
        Row: {
          accion: Database["public"]["Enums"]["accion_retencion"]
          activa: boolean
          actualizado_en: string
          base_legal: string
          clave: string
          creado_en: string
          desde_evento: string
          dias: number
          id: string
          tipo_dato: string
        }
        Insert: {
          accion: Database["public"]["Enums"]["accion_retencion"]
          activa?: boolean
          actualizado_en?: string
          base_legal: string
          clave: string
          creado_en?: string
          desde_evento: string
          dias: number
          id?: string
          tipo_dato: string
        }
        Update: {
          accion?: Database["public"]["Enums"]["accion_retencion"]
          activa?: boolean
          actualizado_en?: string
          base_legal?: string
          clave?: string
          creado_en?: string
          desde_evento?: string
          dias?: number
          id?: string
          tipo_dato?: string
        }
        Relationships: []
      }
      reglas_pico_placa: {
        Row: {
          aplica: boolean
          aplica_dias_no_habiles: boolean
          ciudad_id: string
          creado_en: string
          dia_semana: number
          digitos: number[]
          exenciones: string[]
          fuente_normativa: string
          hora_fin: string
          hora_inicio: string
          id: string
          posicion_digito: Database["public"]["Enums"]["posicion_digito"]
          tipo_vehiculo: Database["public"]["Enums"]["tipo_vehiculo"]
          verificado: boolean
          vigente_desde: string
          vigente_hasta: string | null
        }
        Insert: {
          aplica?: boolean
          aplica_dias_no_habiles?: boolean
          ciudad_id: string
          creado_en?: string
          dia_semana: number
          digitos: number[]
          exenciones?: string[]
          fuente_normativa: string
          hora_fin: string
          hora_inicio: string
          id?: string
          posicion_digito: Database["public"]["Enums"]["posicion_digito"]
          tipo_vehiculo: Database["public"]["Enums"]["tipo_vehiculo"]
          verificado?: boolean
          vigente_desde: string
          vigente_hasta?: string | null
        }
        Update: {
          aplica?: boolean
          aplica_dias_no_habiles?: boolean
          ciudad_id?: string
          creado_en?: string
          dia_semana?: number
          digitos?: number[]
          exenciones?: string[]
          fuente_normativa?: string
          hora_fin?: string
          hora_inicio?: string
          id?: string
          posicion_digito?: Database["public"]["Enums"]["posicion_digito"]
          tipo_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"]
          verificado?: boolean
          vigente_desde?: string
          vigente_hasta?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reglas_pico_placa_ciudad_id_fkey"
            columns: ["ciudad_id"]
            isOneToOne: false
            referencedRelation: "ciudades"
            referencedColumns: ["codigo_dane"]
          },
        ]
      }
      reportes: {
        Row: {
          actualizado_en: string
          autor_id: string
          aviso_legal_id: string
          capturado_en: string | null
          ciudad_id: string | null
          clasificacion_vigente_id: string | null
          cliente_integracion_id: string | null
          cliente_version: string | null
          consentimiento_en: string
          consentimiento_hash: string
          creado_en: string
          decision_final_en: string | null
          descripcion_ciudadano: string | null
          duplicado_de: string | null
          entrenamiento_excluido_en: string | null
          entrenamiento_exclusion_via: string | null
          entrenamiento_fotos_excluidas: boolean
          estado: Database["public"]["Enums"]["estado_reporte"]
          estado_cambiado_en: string
          fingerprint_dispositivo: string | null
          id: string
          latitud: number | null
          longitud: number | null
          metadatos_captura: Json | null
          numero_expediente: string | null
          origen_captura: Database["public"]["Enums"]["origen_captura"]
          precision_gps_m: number | null
          purgado_en: string | null
          recibido_en: string
          reporte_externo_id: string | null
          score_vigente_id: string | null
          tap_x: number | null
          tap_y: number | null
          tipo_vehiculo_declarado:
            | Database["public"]["Enums"]["tipo_vehiculo"]
            | null
          ubicacion: unknown
        }
        Insert: {
          actualizado_en?: string
          autor_id?: string
          aviso_legal_id: string
          capturado_en?: string | null
          ciudad_id?: string | null
          clasificacion_vigente_id?: string | null
          cliente_integracion_id?: string | null
          cliente_version?: string | null
          consentimiento_en?: string
          consentimiento_hash: string
          creado_en?: string
          decision_final_en?: string | null
          descripcion_ciudadano?: string | null
          duplicado_de?: string | null
          entrenamiento_excluido_en?: string | null
          entrenamiento_exclusion_via?: string | null
          entrenamiento_fotos_excluidas?: boolean
          estado?: Database["public"]["Enums"]["estado_reporte"]
          estado_cambiado_en?: string
          fingerprint_dispositivo?: string | null
          id?: string
          latitud?: number | null
          longitud?: number | null
          metadatos_captura?: Json | null
          numero_expediente?: string | null
          origen_captura?: Database["public"]["Enums"]["origen_captura"]
          precision_gps_m?: number | null
          purgado_en?: string | null
          recibido_en?: string
          reporte_externo_id?: string | null
          score_vigente_id?: string | null
          tap_x?: number | null
          tap_y?: number | null
          tipo_vehiculo_declarado?:
            | Database["public"]["Enums"]["tipo_vehiculo"]
            | null
          ubicacion: unknown
        }
        Update: {
          actualizado_en?: string
          autor_id?: string
          aviso_legal_id?: string
          capturado_en?: string | null
          ciudad_id?: string | null
          clasificacion_vigente_id?: string | null
          cliente_integracion_id?: string | null
          cliente_version?: string | null
          consentimiento_en?: string
          consentimiento_hash?: string
          creado_en?: string
          decision_final_en?: string | null
          descripcion_ciudadano?: string | null
          duplicado_de?: string | null
          entrenamiento_excluido_en?: string | null
          entrenamiento_exclusion_via?: string | null
          entrenamiento_fotos_excluidas?: boolean
          estado?: Database["public"]["Enums"]["estado_reporte"]
          estado_cambiado_en?: string
          fingerprint_dispositivo?: string | null
          id?: string
          latitud?: number | null
          longitud?: number | null
          metadatos_captura?: Json | null
          numero_expediente?: string | null
          origen_captura?: Database["public"]["Enums"]["origen_captura"]
          precision_gps_m?: number | null
          purgado_en?: string | null
          recibido_en?: string
          reporte_externo_id?: string | null
          score_vigente_id?: string | null
          tap_x?: number | null
          tap_y?: number | null
          tipo_vehiculo_declarado?:
            | Database["public"]["Enums"]["tipo_vehiculo"]
            | null
          ubicacion?: unknown
        }
        Relationships: [
          {
            foreignKeyName: "reportes_aviso_legal_id_fkey"
            columns: ["aviso_legal_id"]
            isOneToOne: false
            referencedRelation: "avisos_legales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reportes_ciudad_id_fkey"
            columns: ["ciudad_id"]
            isOneToOne: false
            referencedRelation: "ciudades"
            referencedColumns: ["codigo_dane"]
          },
          {
            foreignKeyName: "reportes_clasificacion_reporte_fk"
            columns: ["clasificacion_vigente_id", "id"]
            isOneToOne: false
            referencedRelation: "clasificaciones"
            referencedColumns: ["id", "reporte_id"]
          },
          {
            foreignKeyName: "reportes_clasificacion_vigente_fk"
            columns: ["clasificacion_vigente_id"]
            isOneToOne: false
            referencedRelation: "clasificaciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reportes_cliente_integracion_id_fkey"
            columns: ["cliente_integracion_id"]
            isOneToOne: false
            referencedRelation: "clientes_integracion"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reportes_duplicado_de_fkey"
            columns: ["duplicado_de"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reportes_duplicado_de_fkey"
            columns: ["duplicado_de"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      reportes_clips: {
        Row: {
          creado_en: string
          duracion_s: number
          error_codigo: string | null
          error_etapa: string | null
          estado: string
          intento_n: number
          lease_expira_en: string | null
          mime: string
          reporte_id: string
          ruta_sha256: string
          ruta_storage: string
          sha256_servidor: string
          tamano_bytes: number
          worker_id: string | null
        }
        Insert: {
          creado_en?: string
          duracion_s: number
          error_codigo?: string | null
          error_etapa?: string | null
          estado?: string
          intento_n?: number
          lease_expira_en?: string | null
          mime: string
          reporte_id: string
          ruta_sha256: string
          ruta_storage: string
          sha256_servidor: string
          tamano_bytes: number
          worker_id?: string | null
        }
        Update: {
          creado_en?: string
          duracion_s?: number
          error_codigo?: string | null
          error_etapa?: string | null
          estado?: string
          intento_n?: number
          lease_expira_en?: string | null
          mime?: string
          reporte_id?: string
          ruta_sha256?: string
          ruta_storage?: string
          sha256_servidor?: string
          tamano_bytes?: number
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reportes_clips_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reportes_clips_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: true
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      retroalimentaciones: {
        Row: {
          analisis_id: string | null
          anonimizado_en: string | null
          campo: Database["public"]["Enums"]["campo_retroalimentacion"]
          comentario: string | null
          creado_en: string
          fuente: Database["public"]["Enums"]["fuente_sugerencia"]
          id: string
          modelo_id: string | null
          objetivo_clave: string | null
          objetivo_evidencia_id: string | null
          objetivo_id: string | null
          objetivo_tipo: Database["public"]["Enums"]["objetivo_retroalimentacion"]
          placa_distancia: number | null
          placa_forma_valida: boolean | null
          prompt_version: string | null
          reemplaza_id: string | null
          reporte_id: string
          validador_id: string
          valor_corregido: Json | null
          valor_sistema: Json | null
          veredicto: Database["public"]["Enums"]["veredicto_retroalimentacion"]
        }
        Insert: {
          analisis_id?: string | null
          anonimizado_en?: string | null
          campo: Database["public"]["Enums"]["campo_retroalimentacion"]
          comentario?: string | null
          creado_en?: string
          fuente: Database["public"]["Enums"]["fuente_sugerencia"]
          id?: string
          modelo_id?: string | null
          objetivo_clave?: string | null
          objetivo_evidencia_id?: string | null
          objetivo_id?: string | null
          objetivo_tipo: Database["public"]["Enums"]["objetivo_retroalimentacion"]
          placa_distancia?: number | null
          placa_forma_valida?: boolean | null
          prompt_version?: string | null
          reemplaza_id?: string | null
          reporte_id: string
          validador_id: string
          valor_corregido?: Json | null
          valor_sistema?: Json | null
          veredicto: Database["public"]["Enums"]["veredicto_retroalimentacion"]
        }
        Update: {
          analisis_id?: string | null
          anonimizado_en?: string | null
          campo?: Database["public"]["Enums"]["campo_retroalimentacion"]
          comentario?: string | null
          creado_en?: string
          fuente?: Database["public"]["Enums"]["fuente_sugerencia"]
          id?: string
          modelo_id?: string | null
          objetivo_clave?: string | null
          objetivo_evidencia_id?: string | null
          objetivo_id?: string | null
          objetivo_tipo?: Database["public"]["Enums"]["objetivo_retroalimentacion"]
          placa_distancia?: number | null
          placa_forma_valida?: boolean | null
          prompt_version?: string | null
          reemplaza_id?: string | null
          reporte_id?: string
          validador_id?: string
          valor_corregido?: Json | null
          valor_sistema?: Json | null
          veredicto?: Database["public"]["Enums"]["veredicto_retroalimentacion"]
        }
        Relationships: [
          {
            foreignKeyName: "retroalimentaciones_analisis_id_fkey"
            columns: ["analisis_id"]
            isOneToOne: false
            referencedRelation: "analisis"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "retroalimentaciones_modelo_id_fkey"
            columns: ["modelo_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "retroalimentaciones_objetivo_evidencia_id_fkey"
            columns: ["objetivo_evidencia_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "retroalimentaciones_reemplaza_id_fkey"
            columns: ["reemplaza_id"]
            isOneToOne: true
            referencedRelation: "retroalimentaciones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "retroalimentaciones_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "retroalimentaciones_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      sellos_tiempo: {
        Row: {
          confirmado_en: string | null
          detalle: Json
          estado: Database["public"]["Enums"]["estado_sello"]
          hash_sellado: string
          id: string
          objetivo_id: string
          objetivo_tipo: Database["public"]["Enums"]["objetivo_sello"]
          proveedor: Database["public"]["Enums"]["proveedor_sello"]
          prueba: string | null
          solicitado_en: string
        }
        Insert: {
          confirmado_en?: string | null
          detalle?: Json
          estado?: Database["public"]["Enums"]["estado_sello"]
          hash_sellado: string
          id?: string
          objetivo_id: string
          objetivo_tipo: Database["public"]["Enums"]["objetivo_sello"]
          proveedor: Database["public"]["Enums"]["proveedor_sello"]
          prueba?: string | null
          solicitado_en?: string
        }
        Update: {
          confirmado_en?: string | null
          detalle?: Json
          estado?: Database["public"]["Enums"]["estado_sello"]
          hash_sellado?: string
          id?: string
          objetivo_id?: string
          objetivo_tipo?: Database["public"]["Enums"]["objetivo_sello"]
          proveedor?: Database["public"]["Enums"]["proveedor_sello"]
          prueba?: string | null
          solicitado_en?: string
        }
        Relationships: []
      }
      storage_purgas_huerfanos: {
        Row: {
          bucket_id: string
          intentos: number
          nombre: string
          request_id: number | null
          solicitado_en: string
        }
        Insert: {
          bucket_id: string
          intentos?: number
          nombre: string
          request_id?: number | null
          solicitado_en?: string
        }
        Update: {
          bucket_id?: string
          intentos?: number
          nombre?: string
          request_id?: number | null
          solicitado_en?: string
        }
        Relationships: []
      }
      territorios: {
        Row: {
          actualizado_en: string
          area_km2: number
          ciudad_id: string
          codigo_fuente: string
          creado_en: string
          etiqueta_lat: number
          etiqueta_lon: number
          fuente_codigo: string
          geom: unknown
          id: string
          municipio_dane: string
          nivel: number
          nombre: string
          padre_id: string | null
          tipo: Database["public"]["Enums"]["tipo_territorio"]
        }
        Insert: {
          actualizado_en?: string
          area_km2: number
          ciudad_id: string
          codigo_fuente: string
          creado_en?: string
          etiqueta_lat: number
          etiqueta_lon: number
          fuente_codigo: string
          geom: unknown
          id: string
          municipio_dane: string
          nivel: number
          nombre: string
          padre_id?: string | null
          tipo: Database["public"]["Enums"]["tipo_territorio"]
        }
        Update: {
          actualizado_en?: string
          area_km2?: number
          ciudad_id?: string
          codigo_fuente?: string
          creado_en?: string
          etiqueta_lat?: number
          etiqueta_lon?: number
          fuente_codigo?: string
          geom?: unknown
          id?: string
          municipio_dane?: string
          nivel?: number
          nombre?: string
          padre_id?: string | null
          tipo?: Database["public"]["Enums"]["tipo_territorio"]
        }
        Relationships: [
          {
            foreignKeyName: "territorios_ciudad_id_fkey"
            columns: ["ciudad_id"]
            isOneToOne: false
            referencedRelation: "ciudades"
            referencedColumns: ["codigo_dane"]
          },
          {
            foreignKeyName: "territorios_fuente_codigo_fkey"
            columns: ["fuente_codigo"]
            isOneToOne: false
            referencedRelation: "fuentes_geograficas"
            referencedColumns: ["codigo"]
          },
          {
            foreignKeyName: "territorios_padre_id_fkey"
            columns: ["padre_id"]
            isOneToOne: false
            referencedRelation: "territorios"
            referencedColumns: ["id"]
          },
        ]
      }
      valores_comparendo: {
        Row: {
          anio: number
          codigo_infraccion: string
          creado_en: string
          fuente_normativa: string
          id: string
          valor_descuento_25: number | null
          valor_descuento_50: number | null
          valor_medios_electronicos: number | null
          valor_teorico: number
          verificado: boolean
        }
        Insert: {
          anio: number
          codigo_infraccion: string
          creado_en?: string
          fuente_normativa: string
          id?: string
          valor_descuento_25?: number | null
          valor_descuento_50?: number | null
          valor_medios_electronicos?: number | null
          valor_teorico: number
          verificado?: boolean
        }
        Update: {
          anio?: number
          codigo_infraccion?: string
          creado_en?: string
          fuente_normativa?: string
          id?: string
          valor_descuento_25?: number | null
          valor_descuento_50?: number | null
          valor_medios_electronicos?: number | null
          valor_teorico?: number
          verificado?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "valores_comparendo_anio_fkey"
            columns: ["anio"]
            isOneToOne: false
            referencedRelation: "parametros_anuales"
            referencedColumns: ["anio"]
          },
          {
            foreignKeyName: "valores_comparendo_codigo_infraccion_fkey"
            columns: ["codigo_infraccion"]
            isOneToOne: false
            referencedRelation: "infracciones"
            referencedColumns: ["codigo"]
          },
        ]
      }
      vehiculos_reporte: {
        Row: {
          bbox: Json
          clase_obs: string | null
          clase_obs_conf: number | null
          color: string | null
          color_obs: string | null
          color_obs_conf: number | null
          comparacion_vehiculo: Json | null
          consulta_fallida: boolean
          creado_en: string
          es_objetivo: boolean
          evidencia_id: string
          id: string
          intento_estado: string
          marca: string | null
          marca_obs: string | null
          marca_obs_conf: number | null
          modelo_ocr_id: string | null
          placa: string | null
          placa_confianza: number | null
          placa_legible: boolean
          reporte_id: string
          runt_fuente: string | null
          runt_snapshot: Json | null
          tipo_vehiculo: Database["public"]["Enums"]["tipo_vehiculo"] | null
        }
        Insert: {
          bbox: Json
          clase_obs?: string | null
          clase_obs_conf?: number | null
          color?: string | null
          color_obs?: string | null
          color_obs_conf?: number | null
          comparacion_vehiculo?: Json | null
          consulta_fallida?: boolean
          creado_en?: string
          es_objetivo?: boolean
          evidencia_id: string
          id?: string
          intento_estado?: string
          marca?: string | null
          marca_obs?: string | null
          marca_obs_conf?: number | null
          modelo_ocr_id?: string | null
          placa?: string | null
          placa_confianza?: number | null
          placa_legible?: boolean
          reporte_id: string
          runt_fuente?: string | null
          runt_snapshot?: Json | null
          tipo_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"] | null
        }
        Update: {
          bbox?: Json
          clase_obs?: string | null
          clase_obs_conf?: number | null
          color?: string | null
          color_obs?: string | null
          color_obs_conf?: number | null
          comparacion_vehiculo?: Json | null
          consulta_fallida?: boolean
          creado_en?: string
          es_objetivo?: boolean
          evidencia_id?: string
          id?: string
          intento_estado?: string
          marca?: string | null
          marca_obs?: string | null
          marca_obs_conf?: number | null
          modelo_ocr_id?: string | null
          placa?: string | null
          placa_confianza?: number | null
          placa_legible?: boolean
          reporte_id?: string
          runt_fuente?: string | null
          runt_snapshot?: Json | null
          tipo_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"] | null
        }
        Relationships: [
          {
            foreignKeyName: "vehiculos_evidencia_reporte_fk"
            columns: ["evidencia_id", "reporte_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id", "reporte_id"]
          },
          {
            foreignKeyName: "vehiculos_reporte_evidencia_id_fkey"
            columns: ["evidencia_id"]
            isOneToOne: false
            referencedRelation: "evidencias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehiculos_reporte_modelo_ocr_id_fkey"
            columns: ["modelo_ocr_id"]
            isOneToOne: false
            referencedRelation: "modelos_ia"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehiculos_reporte_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehiculos_reporte_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "v_integridad_cadena"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      video_hechos: {
        Row: {
          analisis_id: string | null
          backend: string | null
          clave: string
          confianza: number
          creado_en: string
          descripcion: string
          fin_ms: number | null
          fotogramas: Json
          huella: string
          id: string
          indeterminado: boolean
          inicio_ms: number | null
          instante_ms: number | null
          modelo_id: string | null
          prompt_version: string | null
          reporte_id: string
          traza_id: string | null
          valor: Json | null
        }
        Insert: {
          analisis_id?: string | null
          backend?: string | null
          clave: string
          confianza: number
          creado_en?: string
          descripcion: string
          fin_ms?: number | null
          fotogramas: Json
          huella: string
          id?: string
          indeterminado: boolean
          inicio_ms?: number | null
          instante_ms?: number | null
          modelo_id?: string | null
          prompt_version?: string | null
          reporte_id: string
          traza_id?: string | null
          valor?: Json | null
        }
        Update: {
          analisis_id?: string | null
          backend?: string | null
          clave?: string
          confianza?: number
          creado_en?: string
          descripcion?: string
          fin_ms?: number | null
          fotogramas?: Json
          huella?: string
          id?: string
          indeterminado?: boolean
          inicio_ms?: number | null
          instante_ms?: number | null
          modelo_id?: string | null
          prompt_version?: string | null
          reporte_id?: string
          traza_id?: string | null
          valor?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "video_hechos_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes_clips"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
      video_propuestas: {
        Row: {
          analisis_id: string | null
          backend: string | null
          codigo: string
          confianza: number
          consulta_ids: string[]
          creado_en: string
          episodio_key: string
          estado: string
          explicacion: string
          hechos_ids: string[]
          id: string
          incertidumbres: string[]
          literal: string | null
          modelo_id: string | null
          prompt_version: string | null
          reporte_id: string
          traza_id: string | null
        }
        Insert: {
          analisis_id?: string | null
          backend?: string | null
          codigo: string
          confianza: number
          consulta_ids: string[]
          creado_en?: string
          episodio_key: string
          estado?: string
          explicacion: string
          hechos_ids: string[]
          id?: string
          incertidumbres?: string[]
          literal?: string | null
          modelo_id?: string | null
          prompt_version?: string | null
          reporte_id: string
          traza_id?: string | null
        }
        Update: {
          analisis_id?: string | null
          backend?: string | null
          codigo?: string
          confianza?: number
          consulta_ids?: string[]
          creado_en?: string
          episodio_key?: string
          estado?: string
          explicacion?: string
          hechos_ids?: string[]
          id?: string
          incertidumbres?: string[]
          literal?: string | null
          modelo_id?: string | null
          prompt_version?: string | null
          reporte_id?: string
          traza_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "video_propuestas_reporte_id_fkey"
            columns: ["reporte_id"]
            isOneToOne: false
            referencedRelation: "reportes_clips"
            referencedColumns: ["reporte_id"]
          },
        ]
      }
    }
    Views: {
      v_cobertura_metricas: {
        Row: {
          contextos_simulados: number | null
          corridas_reales: number | null
          corridas_simuladas: number | null
          corridas_totales: number | null
          pct_real: number | null
        }
        Relationships: []
      }
      v_integridad_cadena: {
        Row: {
          eventos: number | null
          integra: boolean | null
          pct_integros: number | null
          primera_ruptura: number | null
          reporte_id: string | null
        }
        Relationships: []
      }
      v_latencias_etapas: {
        Row: {
          ejecuciones: number | null
          etapa: Database["public"]["Enums"]["etapa_analisis"] | null
          p50_ms: number | null
          p95_ms: number | null
          total_p50_ms: number | null
          total_p95_ms: number | null
        }
        Relationships: []
      }
      v_metricas_clasificacion: {
        Row: {
          accuracy: number | null
          aciertos: number | null
          codigo_esperado: string | null
          muestras: number | null
        }
        Relationships: [
          {
            foreignKeyName: "dataset_muestras_codigo_esperado_fkey"
            columns: ["codigo_esperado"]
            isOneToOne: false
            referencedRelation: "infracciones"
            referencedColumns: ["codigo"]
          },
        ]
      }
      v_metricas_fraude: {
        Row: {
          categoria: Database["public"]["Enums"]["categoria_muestra"] | null
          f1: number | null
          fn: number | null
          fp: number | null
          precision: number | null
          recall: number | null
          vn: number | null
          vp: number | null
        }
        Relationships: []
      }
      v_metricas_guardrails: {
        Row: {
          clasificaciones_desviadas: number | null
          detectadas: number | null
          muestras: number | null
          tasa_desviacion: number | null
          tasa_deteccion: number | null
          texto_en_imagen: number | null
        }
        Relationships: []
      }
      v_metricas_ocr: {
        Row: {
          aciertos: number | null
          exactitud: number | null
          muestras: number | null
        }
        Relationships: []
      }
      v_mis_reportes: {
        Row: {
          analisis_creado_en: string | null
          analisis_estado: Database["public"]["Enums"]["estado_analisis"] | null
          analisis_finalizado_en: string | null
          analisis_version: number | null
          decision_accion: Database["public"]["Enums"]["accion_decision"] | null
          decision_codigo_confirmado: string | null
          decision_creado_en: string | null
          estado: Database["public"]["Enums"]["estado_reporte"] | null
          numero_expediente: string | null
          reporte_id: string | null
        }
        Relationships: []
      }
      v_trazabilidad: {
        Row: {
          accion: string | null
          actor_id: string | null
          actor_tipo: Database["public"]["Enums"]["actor_tipo"] | null
          detalle: Json | null
          hash: string | null
          id_evento: string | null
          objeto_id: string | null
          objeto_tipo: string | null
          ocurrido_en: string | null
          origen: string | null
          reporte_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      abrir_exportacion_entrenamiento: {
        Args: {
          p_bucket: string
          p_contrato: string
          p_herramienta_version: string
          p_prefijo: string
        }
        Returns: string
      }
      analisis_exigir_posesion: {
        Args: {
          p_fila: Database["public"]["Tables"]["analisis"]["Row"]
          p_intento: number
          p_worker_id: string
        }
        Returns: undefined
      }
      app_analisis_simulado: {
        Args: { p_analisis_id: string }
        Returns: boolean
      }
      app_es_administrador: { Args: never; Returns: boolean }
      app_es_anonimo: { Args: never; Returns: boolean }
      app_es_validador: { Args: never; Returns: boolean }
      app_reporte_en_simulacion: {
        Args: { p_reporte_id: string }
        Returns: boolean
      }
      app_rol: {
        Args: never
        Returns: Database["public"]["Enums"]["rol_usuario"]
      }
      asignar_numero_expediente: { Args: never; Returns: string }
      auditar_clip: {
        Args: {
          p_accion: string
          p_detalle?: Json
          p_objeto_id?: string
          p_objeto_tipo?: string
          p_reporte_id: string
          p_resultado?: string
        }
        Returns: undefined
      }
      autenticar_cliente_integracion: {
        Args: { p_api_key: string }
        Returns: {
          id: string
          nombre: string
          scopes: string[]
        }[]
      }
      autorizar_proveedor_ia_generada: {
        Args: {
          p_autorizado_por: string
          p_datos: string[]
          p_destino_base_url: string
          p_limite_costo_usd: number
          p_limite_segundos: number
          p_nombre: string
          p_proposito: string
          p_retencion_dias: number
          p_retencion_modo: string
          p_retencion_vigencia: string
        }
        Returns: string
      }
      autorizar_proveedor_splicing: {
        Args: {
          p_autorizado_por: string
          p_datos: string[]
          p_destino_base_url: string
          p_limite_costo_usd: number
          p_limite_segundos: number
          p_nombre: string
          p_proposito: string
          p_retencion_dias: number
          p_retencion_modo: string
          p_retencion_vigencia: string
        }
        Returns: string
      }
      aviso_exigir_reclamo: {
        Args: {
          p_fila: Database["public"]["Tables"]["avisos_salientes"]["Row"]
          p_reclamo_id: string
        }
        Returns: undefined
      }
      aviso_purgado: { Args: { p_aviso_id: string }; Returns: boolean }
      borrar_fotograma_clip: {
        Args: { p_ruta_storage: string }
        Returns: boolean
      }
      calcular_estadisticas_publicas: { Args: never; Returns: Json }
      cambiar_activo_cliente_integracion: {
        Args: { p_activo: boolean; p_cliente_id: string }
        Returns: undefined
      }
      cancelar_analisis: { Args: { p_analisis_id: string }; Returns: undefined }
      caso_entrenamiento_materia: {
        Args: {
          p_nivel: Database["public"]["Enums"]["nivel_entrenamiento"]
          p_reporte_id: string
        }
        Returns: Json
      }
      caso_entrenamiento_nivel: {
        Args: { p_reporte_id: string }
        Returns: Database["public"]["Enums"]["nivel_entrenamiento"]
      }
      casos_entrenamiento_pendientes: {
        Args: { p_limite?: number }
        Returns: {
          huella_materia: string
          materia: Json
          nivel: string
          redactadas: Json
          reporte_id: string
        }[]
      }
      casos_parecidos: {
        Args: {
          p_origen?: Database["public"]["Enums"]["origen_dato"]
          p_reporte_id: string
        }
        Returns: Json
      }
      casos_parecidos_firma: { Args: { p_reporte_id: string }; Returns: Json }
      causa_visible_desde: { Args: { p_error: string }; Returns: string }
      cerrar_clip: {
        Args: {
          p_codigo?: string
          p_estado: string
          p_etapa?: string
          p_max_intentos?: number
          p_reintentable?: boolean
          p_reporte_id: string
          p_worker_id: string
        }
        Returns: {
          estado: string
          intento_n: number
          reencolado: boolean
        }[]
      }
      cerrar_exportacion_entrenamiento: {
        Args: { p_estado: string; p_exportacion_id: string; p_resumen: Json }
        Returns: undefined
      }
      cerrar_transferencia_ia_generada: {
        Args: {
          p_costo_usd: number
          p_eliminacion_verificada: boolean
          p_id: string
          p_resultado: string
          p_volumen_bytes: number
        }
        Returns: undefined
      }
      cerrar_transferencia_splicing: {
        Args: {
          p_costo_usd: number
          p_eliminacion_verificada: boolean
          p_id: string
          p_resultado: string
          p_volumen_bytes: number
        }
        Returns: undefined
      }
      cerrar_video_temporal: {
        Args: {
          p_codigo?: string
          p_expira_en?: string
          p_max_intentos?: number
          p_ok: boolean
          p_reintentable?: boolean
          p_sha256?: string
          p_solicitud_id: string
          p_tamano_bytes?: number
          p_worker_id: string
        }
        Returns: {
          estado: string
          reencolado: boolean
        }[]
      }
      completar_analisis: {
        Args: {
          p_analisis_id: string
          p_intento?: number
          p_worker_id?: string
        }
        Returns: undefined
      }
      completar_analisis_simulado: {
        Args: { p_analisis_id: string }
        Returns: undefined
      }
      config_vigente: {
        Args: { p_clave: string }
        Returns: {
          clave: string
          creado_por: string | null
          descripcion: string | null
          id: string
          valor: Json
          version: number
          vigente_desde: string
          vigente_hasta: string | null
        }
        SetofOptions: {
          from: "*"
          to: "configuraciones"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      confirmar_retiros_entrenamiento: {
        Args: { p_exportacion_id: string; p_retiros: Json }
        Returns: number
      }
      constancia_clip: {
        Args: { p_ruta_sha256: string; p_uid: string }
        Returns: string
      }
      consultar_aceptacion_proveedor_ia_generada: {
        Args: {
          p_modelo: string
          p_prompt: string
          p_revision: string
          p_servicio: string
        }
        Returns: boolean
      }
      consultar_aceptacion_proveedor_splicing: {
        Args: {
          p_modelo: string
          p_prompt: string
          p_revision: string
          p_servicio: string
        }
        Returns: boolean
      }
      consultar_autorizacion_proveedor_ia_generada: {
        Args: { p_nombre: string }
        Returns: {
          autorizado: boolean
          datos_transferidos: string[]
          destino_base_url: string
          id: string
          limite_costo_usd: number
          limite_segundos: number
          nombre: string
          retencion_dias: number
          retencion_modo: string
          retencion_vigencia: string
        }[]
      }
      consultar_cache_ia_generada: {
        Args: {
          p_modelo: string
          p_prompt: string
          p_revision: string
          p_servicio: string
          p_sha256: string
        }
        Returns: {
          clasificacion: string
          confianza: number
          estado: string
          id: string
          indicador: number
        }[]
      }
      conteos_bandeja: {
        Args: never
        Returns: {
          estado: Database["public"]["Enums"]["estado_reporte"]
          total: number
        }[]
      }
      contexto_completitud_derivada: {
        Args: { p_disponibles: Json; p_fuentes: Json; p_reales: Json }
        Returns: boolean
      }
      contexto_estados_coherentes: {
        Args: { p_payload: Json }
        Returns: boolean
      }
      contexto_fuentes_unicas: { Args: { p_fuentes: Json }; Returns: boolean }
      contexto_reporte_v1_schema: { Args: never; Returns: Json }
      corpus_cnt_huella: {
        Args: { p_descripcion: string; p_fuente_normativa: string }
        Returns: string
      }
      crear_aviso: {
        Args: {
          p_aviso_id?: string
          p_cuerpo: Json
          p_destino: string
          p_estado_notificado: string
          p_evento_id: number
          p_firma_b64: string
          p_hash_cuerpo: string
          p_huella: string
          p_kid: string
          p_numero_expediente: string
          p_reporte_id: string
          p_url: string
        }
        Returns: Json
      }
      crear_cliente_integracion: {
        Args: { p_expira_en?: string; p_nombre: string; p_scopes: string[] }
        Returns: {
          api_key: string
          cliente_id: string
          prefijo_clave: string
        }[]
      }
      crear_reporte: {
        Args: {
          p_aviso_legal_id?: string
          p_capturado_en?: string
          p_cliente_version?: string
          p_consentimiento_hash?: string
          p_descripcion?: string
          p_evidencias?: Json
          p_excluir_fotos_entrenamiento?: boolean
          p_fingerprint_dispositivo?: string
          p_metadatos_captura?: Json
          p_origen_captura?: Database["public"]["Enums"]["origen_captura"]
          p_precision_gps_m?: number
          p_reporte_externo_id?: string
          p_reporte_id: string
          p_tap?: Json
          p_tipo_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"]
          p_ubicacion: Json
        }
        Returns: {
          estado: Database["public"]["Enums"]["estado_reporte"]
          numero_expediente: string
          recibido_en: string
          reporte_id: string
        }[]
      }
      crear_reporte_clip: {
        Args: {
          p_aviso_legal_id: string
          p_capturado_en?: string
          p_cliente_version?: string
          p_clip: Json
          p_consentimiento_hash: string
          p_descripcion?: string
          p_evidencias: Json
          p_excluir_fotos_entrenamiento?: boolean
          p_fingerprint_dispositivo?: string
          p_metadatos_captura?: Json
          p_origen_captura: string
          p_precision_gps_m?: number
          p_reporte_externo_id?: string
          p_reporte_id: string
          p_tap?: Json
          p_tipo_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"]
          p_ubicacion: Json
        }
        Returns: {
          estado: Database["public"]["Enums"]["estado_reporte"]
          numero_expediente: string
          recibido_en: string
          reporte_id: string
          ya_recibido: boolean
        }[]
      }
      custodia_hash_canonico: { Args: { p: Json }; Returns: string }
      custodia_payload_valido: { Args: { p: Json }; Returns: boolean }
      dataset_activar_version: { Args: { p_version_id: string }; Returns: Json }
      dataset_calcular_hash: { Args: { p_version_id: string }; Returns: string }
      dataset_crear_version: {
        Args: {
          p_cantidad_objetivo: number
          p_clave: string
          p_distribucion_declarada?: Json
          p_retention_period_dias?: number
          p_semilla?: number
        }
        Returns: string
      }
      dataset_estado_corpus: { Args: { p_version_id: string }; Returns: Json }
      dataset_retirar_version: { Args: { p_version_id: string }; Returns: Json }
      dataset_validar_version: { Args: { p_version_id: string }; Returns: Json }
      declarar_origen_analisis: {
        Args: {
          p_analisis_id: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: undefined
      }
      detalle_territorial_reportes: {
        Args: {
          p_codigos?: string[]
          p_desde: string
          p_estados?: Database["public"]["Enums"]["estado_reporte"][]
          p_hasta: string
          p_origenes?: string[]
          p_territorio_id: string
          p_tipos_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"][]
        }
        Returns: Json
      }
      distancia_edicion: { Args: { p_a: string; p_b: string }; Returns: number }
      ejecutar_retencion: { Args: { p_simular?: boolean }; Returns: Json }
      emitir_custodia: {
        Args: {
          p_accion: Database["public"]["Enums"]["accion_custodia"]
          p_actor_id: string
          p_actor_tipo: Database["public"]["Enums"]["actor_tipo"]
          p_objeto_id: string
          p_objeto_tipo: string
          p_payload?: Json
          p_reporte_id: string
        }
        Returns: number
      }
      es_error_analisis_recurrente: {
        Args: { p_reporte_id: string }
        Returns: boolean
      }
      estadisticas_avisos: {
        Args: { p_desde: string; p_hasta: string }
        Returns: Json
      }
      estadisticas_cifra: {
        Args: { p_n: number; p_suprimida: boolean }
        Returns: Json
      }
      estadisticas_proteger_meses: {
        Args: {
          p_aprobados: number[]
          p_aprobados_suprimido?: boolean
          p_k: number
          p_recibidos: number[]
          p_recibidos_suprimido?: boolean
        }
        Returns: boolean[]
      }
      estadisticas_proteger_periodo: {
        Args: { p_celdas: number[]; p_k: number }
        Returns: boolean[]
      }
      estadisticas_publicas: { Args: never; Returns: Json }
      estadisticas_suprimir: {
        Args: {
          p_conteos: number[]
          p_k: number
          p_ocultas?: boolean[]
          p_prioridad?: number[]
          p_suprimidas?: boolean[]
          p_total_suprimido?: boolean
        }
        Returns: boolean[]
      }
      evaluacion_conteo: { Args: { p: Json }; Returns: number }
      evaluacion_tasa_coherente: {
        Args: { p_declarada: Json; p_parte: number; p_total: number }
        Returns: boolean
      }
      evaluaciones_serie: {
        Args: {
          p_dimension_tipo?: string
          p_familia?: string
          p_metrica?: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
          p_particion: string
        }
        Returns: {
          corrida_id: string
          dataset_hash: string
          dataset_version: string
          dimension_tipo: string
          dimension_valor: string
          ejecutada_en: string
          estado_corrida: string
          familia: string
          metrica: string
          mvp: boolean
          n: number
          origen_dato: Database["public"]["Enums"]["origen_dato"]
          particion: string
          perfil_clave: string
          perfil_ejecucion_id: string
          prompt_version: string
          valor: number
        }[]
      }
      evaluaciones_ultima: {
        Args: {
          p_origen: Database["public"]["Enums"]["origen_dato"]
          p_particion: string
        }
        Returns: {
          corrida_id: string
          dataset_hash: string
          dataset_version: string
          dimension_tipo: string
          dimension_valor: string
          ejecutada_en: string
          estado_corrida: string
          familia: string
          metrica: string
          mvp: boolean
          n: number
          origen_dato: Database["public"]["Enums"]["origen_dato"]
          particion: string
          perfil_clave: string
          perfil_ejecucion_id: string
          prompt_version: string
          valor: number
        }[]
      }
      excluir_reporte_entrenamiento: {
        Args: { p_reporte_id: string }
        Returns: Json
      }
      exportacion_guarda: { Args: never; Returns: undefined }
      fijar_cache_ia_generada: {
        Args: {
          p_clasificacion: string
          p_confianza: number
          p_estado: string
          p_indicador: number
          p_modelo: string
          p_prompt: string
          p_proveedor_nombre: string
          p_revision: string
          p_servicio: string
          p_sha256: string
        }
        Returns: {
          clasificacion: string
          confianza: number
          estado: string
          id: string
          indicador: number
        }[]
      }
      fijar_phash: {
        Args: { p_evidencia_id: string; p_phash: string }
        Returns: unknown
      }
      finalizar_neurocnt: {
        Args: {
          p_ejecucion_id: string
          p_error_codigo?: string
          p_estado: Database["public"]["Enums"]["estado_neurocnt_ejecucion"]
          p_omisiones?: Json
          p_token: string
        }
        Returns: undefined
      }
      firmar_evento: {
        Args: { p_clave_firma_id: string; p_firma: string; p_id: number }
        Returns: undefined
      }
      fuentes_normativas_habilitadas: {
        Args: {
          p_fecha: string
          p_incluir_simuladas?: boolean
          p_jurisdiccion: string
        }
        Returns: {
          activa: boolean
          actualizado_en: string
          creado_en: string
          dominio: string
          id: string
          jurisdiccion: string | null
          referencia_oficial: string
          simulada: boolean
          tipo: Database["public"]["Enums"]["tipo_fuente_normativa"]
          titulo: string
          url_base: string
          verificada: boolean
          vigente_desde: string | null
          vigente_hasta: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "fuentes_normativas"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      historial_aviso: {
        Args: { p_aviso_id: string }
        Returns: {
          accion: string
          actor_rol: string
          actor_sub: string
          causa_visible: string
          error_visible: string
          http_status: number
          iniciado_en: string
          intento_n: number
          lote_id: string
          ok: boolean
          origen: string
        }[]
      }
      latido_neurocnt: {
        Args: { p_ejecucion_id: string; p_token: string }
        Returns: undefined
      }
      latir_analisis: {
        Args: {
          p_analisis_id: string
          p_intento?: number
          p_worker_id?: string
        }
        Returns: boolean
      }
      latir_analisis_simulado: {
        Args: { p_analisis_id: string }
        Returns: undefined
      }
      leer_hechos_video: {
        Args: { p_reporte_id: string }
        Returns: {
          analisis_id: string | null
          backend: string | null
          clave: string
          confianza: number
          creado_en: string
          descripcion: string
          fin_ms: number | null
          fotogramas: Json
          huella: string
          id: string
          indeterminado: boolean
          inicio_ms: number | null
          instante_ms: number | null
          modelo_id: string | null
          prompt_version: string | null
          reporte_id: string
          traza_id: string | null
          valor: Json | null
        }[]
        SetofOptions: {
          from: "*"
          to: "video_hechos"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      leer_propuestas_video: {
        Args: { p_reporte_id: string }
        Returns: {
          analisis_id: string | null
          backend: string | null
          codigo: string
          confianza: number
          consulta_ids: string[]
          creado_en: string
          episodio_key: string
          estado: string
          explicacion: string
          hechos_ids: string[]
          id: string
          incertidumbres: string[]
          literal: string | null
          modelo_id: string | null
          prompt_version: string | null
          reporte_id: string
          traza_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "video_propuestas"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      liberar_analisis: {
        Args: { p_analisis_id: string; p_intento: number; p_worker_id: string }
        Returns: boolean
      }
      liberar_clip: {
        Args: { p_reporte_id: string; p_worker_id: string }
        Returns: boolean
      }
      liberar_reclamo_aviso: {
        Args: { p_aviso_id: string; p_reclamo_id: string }
        Returns: boolean
      }
      liberar_video_temporal: {
        Args: { p_solicitud_id: string; p_worker_id: string }
        Returns: boolean
      }
      limites_captura: { Args: never; Returns: Json }
      mapa_calor_reportes: {
        Args: {
          p_ciudad_id: string
          p_codigos?: string[]
          p_desde: string
          p_estados?: Database["public"]["Enums"]["estado_reporte"][]
          p_hasta: string
          p_tamano_celda_m?: number
        }
        Returns: Json
      }
      mapa_territorial_celdas: {
        Args: {
          p_claves: Json
          p_k: number
          p_suprimir_todo?: boolean
          p_valores: number[]
        }
        Returns: Json
      }
      mapa_territorial_k: { Args: never; Returns: number }
      mapa_territorial_parametros: {
        Args: {
          p_codigos: string[]
          p_desde: string
          p_estados: Database["public"]["Enums"]["estado_reporte"][]
          p_hasta: string
          p_origenes: string[]
          p_tipos_vehiculo: Database["public"]["Enums"]["tipo_vehiculo"][]
        }
        Returns: Record<string, unknown>
      }
      mapa_territorial_publicacion: {
        Args: {
          p_ciudad_id: string
          p_cuentas: number[]
          p_fuera: number
          p_hojas: string[]
          p_k: number
        }
        Returns: {
          id: string
          n: number
          nivel: number
          publicado: number
        }[]
      }
      mapa_territorial_reportes: {
        Args: {
          p_ciudad_id: string
          p_codigos?: string[]
          p_desde: string
          p_estados?: Database["public"]["Enums"]["estado_reporte"][]
          p_hasta: string
          p_nivel: number
          p_origenes?: string[]
          p_padre_id?: string
          p_tipos_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"][]
        }
        Returns: Json
      }
      mapa_territorial_universo: {
        Args: {
          p_ciudad_id: string
          p_codigos: string[]
          p_estados: Database["public"]["Enums"]["estado_reporte"][]
          p_fin: string
          p_inicio: string
          p_origenes: string[]
          p_tipos_vehiculo: Database["public"]["Enums"]["tipo_vehiculo"][]
        }
        Returns: {
          codigo: string
          decision_final_en: string
          estado: Database["public"]["Enums"]["estado_reporte"]
          hoja: string
          origen: string
          recibido_en: string
          tipo_vehiculo: Database["public"]["Enums"]["tipo_vehiculo"]
        }[]
      }
      marcar_analisis_incompleto: {
        Args: {
          p_analisis_id: string
          p_error: string
          p_error_codigo: string
          p_intento?: number
          p_worker_id?: string
        }
        Returns: undefined
      }
      marcar_analisis_incompleto_definitivo: {
        Args: {
          p_analisis_id: string
          p_error: string
          p_error_codigo: string
          p_intento?: number
          p_worker_id?: string
        }
        Returns: undefined
      }
      marcar_analisis_incompleto_simulado: {
        Args: { p_analisis_id: string; p_error: string; p_error_codigo: string }
        Returns: undefined
      }
      marcar_estado_clip: {
        Args: { p_estado: string; p_reporte_id: string; p_worker_id: string }
        Returns: boolean
      }
      marcar_reporte_duplicado: {
        Args: { p_original_id: string; p_reporte_id: string }
        Returns: undefined
      }
      marcar_resultado: {
        Args: { p_aviso_id: string; p_reclamo_id?: string; p_resultado: string }
        Returns: Json
      }
      mcp_confirmacion_cancelar: {
        Args: { p_id: string; p_uid: string }
        Returns: boolean
      }
      mcp_confirmacion_confirmar: {
        Args: { p_expira_en: string; p_id: string; p_uid: string }
        Returns: boolean
      }
      mcp_confirmacion_pendientes: {
        Args: { p_uid: string }
        Returns: {
          accion: string
          expira_en: string
          id: string
          numero_expediente: string
        }[]
      }
      mcp_confirmacion_resolver: {
        Args: {
          p_accion: string
          p_cliente: string
          p_cuerpo_hash: string
          p_numero: string
          p_uid: string
        }
        Returns: {
          estado: string
          id: string
        }[]
      }
      mcp_confirmacion_solicitar: {
        Args: {
          p_accion: string
          p_cliente: string
          p_cuerpo_hash: string
          p_expira_en: string
          p_numero: string
          p_uid: string
        }
        Returns: {
          estado: string
          id: string
        }[]
      }
      mcp_oauth_aprobar_transaccion: {
        Args: {
          p_codigo_hash: string
          p_expira_en: string
          p_transaccion_hash: string
          p_uid: string
        }
        Returns: boolean
      }
      mcp_oauth_cancelar_transaccion: {
        Args: { p_transaccion_hash: string }
        Returns: boolean
      }
      mcp_oauth_canjear_codigo: {
        Args: {
          p_access_expira: string
          p_access_hash: string
          p_client_id: string
          p_code_verifier: string
          p_codigo_hash: string
          p_grant_expira: string
          p_redirect_uri: string
          p_refresh_hash: string
        }
        Returns: {
          grant_id: string
          uid: string
        }[]
      }
      mcp_oauth_cliente: {
        Args: { p_client_id: string }
        Returns: {
          client_id: string
          nombre: string
          redirect_uris: string[]
        }[]
      }
      mcp_oauth_crear_transaccion: {
        Args: {
          p_challenge: string
          p_client_id: string
          p_expira_en: string
          p_redirect_uri: string
          p_state: string
          p_transaccion_hash: string
        }
        Returns: boolean
      }
      mcp_oauth_registrar_cliente: {
        Args: {
          p_client_id: string
          p_nombre: string
          p_redirect_uris: string[]
        }
        Returns: boolean
      }
      mcp_oauth_resolver_access: {
        Args: { p_access_hash: string }
        Returns: {
          client_id: string
          grant_id: string
          uid: string
        }[]
      }
      mcp_oauth_revocar_grant: {
        Args: { p_token_hash: string }
        Returns: boolean
      }
      mcp_oauth_rotar_refresh: {
        Args: {
          p_access_expira: string
          p_access_hash: string
          p_client_id: string
          p_nuevo_refresh_hash: string
          p_refresh_hash: string
        }
        Returns: {
          client_id: string
          expira_en: string
          grant_id: string
          uid: string
        }[]
      }
      mcp_oauth_transaccion: {
        Args: { p_transaccion_hash: string }
        Returns: {
          challenge: string
          client_id: string
          estado: string
          expira_en: string
          metodo: string
          redirect_uri: string
          state: string
          uid: string
        }[]
      }
      metadatos_captura_anonimizados: { Args: { p: Json }; Returns: Json }
      metricas_concordancia_evaluador: {
        Args: {
          p_ciudad_id?: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: Json
      }
      metricas_evaluacion_continua: {
        Args: {
          p_ciudad_id?: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: Json
      }
      metricas_guardas: {
        Args: {
          p_ciudad_id: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: undefined
      }
      metricas_impacto: {
        Args: {
          p_ciudad_id?: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: Json
      }
      metricas_operacion: {
        Args: {
          p_ciudad_id?: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: Json
      }
      metricas_retroalimentacion: {
        Args: {
          p_ciudad_id?: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: Json
      }
      metricas_universo: {
        Args: {
          p_ciudad_id: string
          p_desde: string
          p_hasta: string
          p_origen: Database["public"]["Enums"]["origen_dato"]
        }
        Returns: {
          analisis_id: string
          autor_id: string
          aviso_legal_id: string
          banda: Database["public"]["Enums"]["decision_umbral"]
          con_relato: boolean
          estado_final: Database["public"]["Enums"]["estado_reporte"]
          motivo: Database["public"]["Enums"]["categoria_motivo"]
          perfil_ejecucion_id: string
          reporte_id: string
          resultado: string
          revision_sugerida: boolean
          score: number
          score_id: string
          tipo_vehiculo_declarado: Database["public"]["Enums"]["tipo_vehiculo"]
          umbral_alto: number
          umbral_bajo: number
          vetado: boolean
        }[]
      }
      metricas_uso: {
        Args: { p_desde: string; p_hasta: string }
        Returns: Json
      }
      mis_reportes: {
        Args: never
        Returns: {
          analisis_creado_en: string
          analisis_estado: Database["public"]["Enums"]["estado_analisis"]
          analisis_finalizado_en: string
          analisis_version: number
          decision_accion: Database["public"]["Enums"]["accion_decision"]
          decision_codigo_confirmado: string
          decision_creado_en: string
          estado: Database["public"]["Enums"]["estado_reporte"]
          numero_expediente: string
          reporte_id: string
        }[]
      }
      neuralmask_derivada_valida: {
        Args: { p_modelo_id: string; p_original_id: string }
        Returns: string
      }
      neurocnt_casos_referencia_vigente: { Args: never; Returns: Json }
      neurocnt_cerrar_llamadas_abiertas: {
        Args: { p_ejecucion_id: string }
        Returns: undefined
      }
      neurocnt_es_anonimizacion: {
        Args: { p_anterior: Json; p_nuevo: Json; p_tabla: string }
        Returns: boolean
      }
      neurocnt_exigir_posesion: { Args: { p_id: string }; Returns: undefined }
      neurocnt_url_permitida: {
        Args: { p_base: string; p_dominio: string; p_url: string }
        Returns: boolean
      }
      obtener_contexto_geotemporal_reporte: {
        Args: { p_analisis_id: string }
        Returns: {
          analisis_id: string
          calendario: Json
          capturado_en: string
          ciudad_id: string
          contexto_previo: Json
          latitud: number
          longitud: number
          precision_gps_m: number
          recibido_en: string
          reporte_id: string
          timezone: string
        }[]
      }
      persistir_contexto_geotemporal_reporte: {
        Args: { p_analisis_id: string; p_payload: Json }
        Returns: {
          estado: string
          fuentes_disponibles: number
          fuentes_reales: number
          reporte_id: string
        }[]
      }
      ping_actividad: { Args: never; Returns: undefined }
      preferencia_entrenamiento: {
        Args: { p_reporte_id: string }
        Returns: Json
      }
      preparar_benchmark_ia_generada: {
        Args: { p_particion: string; p_version: string }
        Returns: {
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          dataset_activo: boolean
          dataset_estado: string
          dataset_hash: string
          dataset_version: string
          etiquetas_ia_generada: Json
          muestra_id: string
          particion: string
          ruta_storage: string
          semilla: number
          sha256: string
        }[]
      }
      preparar_benchmark_recaptura: {
        Args: { p_particion: string; p_version: string }
        Returns: {
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          dataset_activo: boolean
          dataset_estado: string
          dataset_hash: string
          dataset_version: string
          etiquetas_recaptura: Json
          muestra_id: string
          particion: string
          ruta_storage: string
          semilla: number
          sha256: string
        }[]
      }
      preparar_benchmark_splicing: {
        Args: { p_particion: string; p_version: string }
        Returns: {
          categoria: Database["public"]["Enums"]["categoria_muestra"]
          dataset_activo: boolean
          dataset_estado: string
          dataset_hash: string
          dataset_version: string
          etiquetas_splicing: Json
          muestra_id: string
          particion: string
          ruta_storage: string
          semilla: number
          sha256: string
        }[]
      }
      publicar_configuracion: {
        Args: { p_clave: string; p_descripcion?: string; p_valor: Json }
        Returns: string
      }
      publicar_corpus_cnt: { Args: { p_cambios: Json }; Returns: string }
      publicar_fuente_normativa: { Args: { p_cambio: Json }; Returns: string }
      purgar_huerfanos_storage: { Args: { p_lote?: number }; Returns: number }
      purgar_mcp_vencidos: { Args: never; Returns: Json }
      purgar_rechazos_agregados: { Args: never; Returns: number }
      purgar_videos_vencidos_obs: { Args: { p_ids: string[] }; Returns: number }
      reclamar_aviso: {
        Args: {
          p_aviso_id: string
          p_manual?: boolean
          p_reclamante: string
          p_segundos?: number
        }
        Returns: Json
      }
      reclamar_avisos: {
        Args: { p_lote?: number; p_reclamante: string; p_segundos?: number }
        Returns: Json[]
      }
      reclamar_clip: {
        Args: { p_lease_s?: number; p_reporte_id: string; p_worker_id: string }
        Returns: {
          intento_n: number
          reporte_id: string
        }[]
      }
      reclamar_video_temporal: {
        Args: {
          p_lease_s?: number
          p_solicitud_id: string
          p_worker_id: string
        }
        Returns: boolean
      }
      reconciliar_retencion: { Args: never; Returns: Json }
      recuperar_analisis_colgados: {
        Args: { p_max_silencio?: string }
        Returns: number
      }
      recuperar_clips_colgados: {
        Args: { p_silencio?: string }
        Returns: number
      }
      recuperar_neurocnt_colgados: { Args: never; Returns: number }
      registrar_acceso_evidencia: {
        Args: { p_evidencia_id: string; p_motivo?: string }
        Returns: {
          bucket: string
          ruta_storage: string
          ttl_segundos: number
        }[]
      }
      registrar_acceso_fotograma_clip: {
        Args: { p_fotograma_id: string }
        Returns: {
          bucket: string
          ruta_storage: string
          ttl_segundos: number
        }[]
      }
      registrar_aceptacion_proveedor: {
        Args: {
          p_imagen_sha256: string
          p_modelo: string
          p_prompt: string
          p_proveedor_id: string
          p_revision: string
          p_servicio: string
          p_transferencia_id: string
        }
        Returns: string
      }
      registrar_aceptacion_proveedor_splicing: {
        Args: {
          p_imagen_sha256: string
          p_modelo: string
          p_prompt: string
          p_proveedor_id: string
          p_revision: string
          p_servicio: string
          p_transferencia_id: string
        }
        Returns: string
      }
      registrar_casos_exportados: {
        Args: { p_casos: Json; p_exportacion_id: string }
        Returns: number
      }
      registrar_clave_firma: {
        Args: {
          p_clave_publica: string
          p_nombre: string
          p_reemplaza_id?: string
        }
        Returns: string
      }
      registrar_constancia_clip: {
        Args: {
          p_duracion_s: number
          p_mime: string
          p_ruta_sha256: string
          p_sha256: string
          p_tamano: number
          p_uid: string
        }
        Returns: undefined
      }
      registrar_decision_api: {
        Args: { p_reporte_id: string; p_solicitud: Json }
        Returns: {
          creado_en: string
          decision_id: string
          estado_reporte: Database["public"]["Enums"]["estado_reporte"]
          evento_id: number
          hash: string
          secuencia: number
        }[]
      }
      registrar_decision_canal: {
        Args: {
          p_cliente_integracion_id: string
          p_reporte_id: string
          p_solicitud: Json
          p_via: Database["public"]["Enums"]["via_decision"]
        }
        Returns: {
          creado_en: string
          decision_id: string
          estado_reporte: Database["public"]["Enums"]["estado_reporte"]
          evento_id: number
          hash: string
          repetida: boolean
          secuencia: number
        }[]
      }
      registrar_decision_mcp: {
        Args: {
          p_cliente_integracion_id: string
          p_reporte_id: string
          p_solicitud: Json
        }
        Returns: {
          creado_en: string
          decision_id: string
          estado_reporte: Database["public"]["Enums"]["estado_reporte"]
          evento_id: number
          hash: string
          repetida: boolean
          secuencia: number
        }[]
      }
      registrar_decision_mcp_confirmada: {
        Args: {
          p_cliente_integracion_id: string
          p_cuerpo_hash: string
          p_numero: string
          p_reporte_id: string
          p_solicitud: Json
        }
        Returns: {
          creado_en: string
          decision_id: string
          estado_reporte: Database["public"]["Enums"]["estado_reporte"]
          evento_id: number
          hash: string
          repetida: boolean
          secuencia: number
        }[]
      }
      registrar_evaluacion_corrida: {
        Args: { p_corrida: Json }
        Returns: string
      }
      registrar_evaluacion_corrida_ca7: {
        Args: { p_corrida: Json }
        Returns: string
      }
      registrar_evaluacion_corrida_ca8: {
        Args: { p_corrida: Json }
        Returns: string
      }
      registrar_evaluacion_corrida_v1: {
        Args: { p_corrida: Json }
        Returns: string
      }
      registrar_evento_masivo: {
        Args: {
          p_actor_rol: string
          p_actor_sub: string
          p_exitos: number
          p_fallos: number
          p_fase: string
          p_lote_id: string
          p_total: number
        }
        Returns: undefined
      }
      registrar_eventos_uso: { Args: { p_lote: Json }; Returns: Json }
      registrar_fotograma_clip: {
        Args: {
          p_alto_px: number
          p_ancho_px: number
          p_indice: number
          p_mime: string
          p_modelo_id: string
          p_regiones: Json
          p_reporte_id: string
          p_ruta_storage: string
          p_sha256: string
          p_tamano_bytes: number
          p_tipo: string
        }
        Returns: {
          alto_px: number
          ancho_px: number
          id: string
          indice: number
          insertada: boolean
          mime: string
          modelo_id: string
          reporte_id: string
          ruta_storage: string
          sha256: string
          tamano_bytes: number
          tipo: string
        }[]
      }
      registrar_hechos_video: {
        Args: { p_hechos: Json; p_identidad?: Json; p_reporte_id: string }
        Returns: {
          analisis_id: string | null
          backend: string | null
          clave: string
          confianza: number
          creado_en: string
          descripcion: string
          fin_ms: number | null
          fotogramas: Json
          huella: string
          id: string
          indeterminado: boolean
          inicio_ms: number | null
          instante_ms: number | null
          modelo_id: string | null
          prompt_version: string | null
          reporte_id: string
          traza_id: string | null
          valor: Json | null
        }[]
        SetofOptions: {
          from: "*"
          to: "video_hechos"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      registrar_intento: {
        Args: {
          p_aviso_id: string
          p_error: string
          p_http_status: number
          p_ok: boolean
          p_reclamo_id?: string
        }
        Returns: Json
      }
      registrar_intervencion_manual: {
        Args: {
          p_accion: string
          p_actor_rol: string
          p_actor_sub: string
          p_aviso_id: string
          p_causa: string
          p_error: string
          p_http_status: number
          p_lote_id: string
          p_ok: boolean
          p_reclamo_id?: string
        }
        Returns: Json
      }
      registrar_neurocnt: {
        Args: {
          p_analisis_id: string
          p_idempotency_key: string
          p_max_intentos?: number
          p_pipeline_version: string
          p_reporte_id: string
          p_version?: number
        }
        Returns: string
      }
      registrar_propuestas_video: {
        Args: { p_identidad?: Json; p_propuestas: Json; p_reporte_id: string }
        Returns: number
      }
      registrar_retroalimentacion: {
        Args: { p_solicitud: Json }
        Returns: Json
      }
      reintentar_analisis: {
        Args: {
          p_analisis_id: string
          p_error: string
          p_error_codigo: string
          p_incompleto?: boolean
          p_intento?: number
          p_worker_id?: string
        }
        Returns: undefined
      }
      reintentar_analisis_simulado: {
        Args: {
          p_analisis_id: string
          p_error: string
          p_error_codigo: string
          p_incompleto?: boolean
        }
        Returns: undefined
      }
      renovar_clip: {
        Args: { p_lease_s?: number; p_reporte_id: string; p_worker_id: string }
        Returns: boolean
      }
      renovar_video_temporal: {
        Args: {
          p_lease_s?: number
          p_solicitud_id: string
          p_worker_id: string
        }
        Returns: boolean
      }
      reservar_analisis_simulacion: {
        Args: { p_analisis_id: string }
        Returns: undefined
      }
      reservar_transferencia_ia_generada: {
        Args: {
          p_contexto: string
          p_costo_estimado: number
          p_datos: string[]
          p_modelo: string
          p_muestra_id: string
          p_prompt: string
          p_proveedor_nombre: string
          p_revision: string
          p_servicio: string
          p_version: string
        }
        Returns: string
      }
      reservar_transferencia_splicing: {
        Args: {
          p_contexto: string
          p_costo_estimado: number
          p_datos: string[]
          p_modelo: string
          p_muestra_id: string
          p_prompt: string
          p_proveedor_nombre: string
          p_revision: string
          p_servicio: string
          p_version: string
        }
        Returns: string
      }
      resumen_territorial_reportes: {
        Args: {
          p_ciudad_id: string
          p_codigos?: string[]
          p_desde: string
          p_estados?: Database["public"]["Enums"]["estado_reporte"][]
          p_hasta: string
          p_nivel: number
          p_origenes?: string[]
          p_padre_id?: string
          p_tipos_vehiculo?: Database["public"]["Enums"]["tipo_vehiculo"][]
        }
        Returns: Json
      }
      retencion_eventos_uso: { Args: never; Returns: Json }
      retirar_evaluacion_corrida: {
        Args: { p_corrida_id: string; p_motivo: string }
        Returns: undefined
      }
      retiros_entrenamiento_pendientes: {
        Args: never
        Returns: {
          reporte_id: string
          tipo: string
        }[]
      }
      retroalimentacion_item: {
        Args: {
          p: Database["public"]["Tables"]["retroalimentaciones"]["Row"]
          p_uid: string
        }
        Returns: Json
      }
      retroalimentacion_solicitud_valida: {
        Args: { p: Json }
        Returns: boolean
      }
      retroalimentaciones_reporte: {
        Args: { p_reporte_id: string }
        Returns: Json
      }
      rotar_cliente_integracion: {
        Args: { p_cliente_id: string }
        Returns: {
          api_key: string
          prefijo_clave: string
        }[]
      }
      serie_reportes: {
        Args: {
          p_ciudad_id?: string
          p_codigos?: string[]
          p_desde: string
          p_estados?: Database["public"]["Enums"]["estado_reporte"][]
          p_granularidad?: string
          p_hasta: string
        }
        Returns: {
          codigo_infraccion: string
          estado: Database["public"]["Enums"]["estado_reporte"]
          n: number
          periodo: string
        }[]
      }
      solicitar_sello_expediente: {
        Args: {
          p_detalle?: Json
          p_hash_sellado: string
          p_prueba?: string
          p_reporte_id: string
        }
        Returns: string
      }
      solicitar_video_temporal: {
        Args: { p_reporte_id: string }
        Returns: {
          estado: string
          expira_en: string
          reutilizada: boolean
          solicitud_id: string
        }[]
      }
      storage_cuota_clips_disponible: { Args: never; Returns: boolean }
      storage_cuota_originales_disponible: { Args: never; Returns: boolean }
      storage_objeto_vigente: { Args: { p_objeto: Json }; Returns: boolean }
      supresion_k: {
        Args: { p_k: number; p_valores: number[] }
        Returns: Record<string, unknown>
      }
      territorios_geojson: {
        Args: { p_ciudad_id: string; p_nivel: number; p_padre_id?: string }
        Returns: Json
      }
      tomar_analisis: {
        Args: { p_worker_id: string }
        Returns: {
          analisis_id: string
          intento: number
          perfil_ejecucion_id: string
          reporte_id: string
          version: number
        }[]
      }
      tomar_analisis_simulado: {
        Args: { p_simulador_id: string }
        Returns: {
          analisis_id: string
          intento: number
          perfil_ejecucion_id: string
          reporte_id: string
          version: number
        }[]
      }
      tomar_neurocnt: {
        Args: { p_worker_id: string }
        Returns: {
          analisis_id: string
          capacidades_omitidas: Json
          creado_en: string
          error_codigo: string | null
          error_detalle: string | null
          estado: Database["public"]["Enums"]["estado_neurocnt_ejecucion"]
          finalizado_en: string | null
          id: string
          idempotency_key: string
          iniciado_en: string | null
          intento: number
          latido_en: string | null
          max_intentos: number
          perfil_ejecucion_id: string
          pipeline_version: string
          reporte_id: string
          resultado_canonico: Json | null
          token: string | null
          version: number
          worker_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "neurocnt_ejecuciones"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      tomar_neurocnt_de: {
        Args: { p_ejecucion_id: string; p_worker_id: string }
        Returns: {
          analisis_id: string
          capacidades_omitidas: Json
          creado_en: string
          error_codigo: string | null
          error_detalle: string | null
          estado: Database["public"]["Enums"]["estado_neurocnt_ejecucion"]
          finalizado_en: string | null
          id: string
          idempotency_key: string
          iniciado_en: string | null
          intento: number
          latido_en: string | null
          max_intentos: number
          perfil_ejecucion_id: string
          pipeline_version: string
          reporte_id: string
          resultado_canonico: Json | null
          token: string | null
          version: number
          worker_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "neurocnt_ejecuciones"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      transferencias_ia_generadas_abiertas: {
        Args: { p_version: string }
        Returns: boolean
      }
      transferencias_splicing_abiertas: {
        Args: { p_version: string }
        Returns: boolean
      }
      url_codificar_segmento: { Args: { p: string }; Returns: string }
      url_video_temporal: {
        Args: { p_solicitud_id: string }
        Returns: {
          bucket: string
          estado: string
          expira_en: string
          ruta_storage: string
          ttl_segundos: number
        }[]
      }
      validar_ia_generada_shadow: {
        Args: { p_corrida: Json }
        Returns: undefined
      }
      validar_recaptura_shadow: {
        Args: { p_corrida: Json }
        Returns: undefined
      }
      validar_splicing_shadow: { Args: { p_corrida: Json }; Returns: undefined }
      vault_secreto: { Args: { p_nombre: string }; Returns: string }
      verificar_cadena: {
        Args: { p_reporte_id: string }
        Returns: {
          eventos: number
          hash_cabeza: string
          integra: boolean
          primera_ruptura: number
        }[]
      }
      verificar_expediente: {
        Args: { p_numero_expediente: string }
        Returns: Json
      }
    }
    Enums: {
      accion_custodia:
        | "reporte_creado"
        | "evidencia_recibida"
        | "evidencia_verificada"
        | "analisis_encolado"
        | "analisis_iniciado"
        | "analisis_completado"
        | "analisis_fallido"
        | "analisis_reintentado"
        | "evidencia_derivada_creada"
        | "score_calculado"
        | "clasificacion_generada"
        | "expediente_asignado"
        | "estado_cambiado"
        | "decision_registrada"
        | "evidencia_accedida"
        | "sello_solicitado"
        | "sello_confirmado"
        | "duplicado_marcado"
        | "retencion_solicitada"
        | "retencion_evidencia_borrada"
        | "retencion_datos_anonimizados"
        | "reporte_purgado"
        | "neurocnt_estado"
      accion_decision: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado"
      accion_retencion:
        | "borrar_objeto"
        | "anonimizar"
        | "purgar_reporte"
        | "borrar_filas"
      actor_tipo:
        | "ciudadano"
        | "validador"
        | "administrador"
        | "sistema"
        | "ia"
        | "integracion"
        | "anonimo"
      campo_retroalimentacion:
        | "placa"
        | "tipo_vehiculo"
        | "color"
        | "marca"
        | "vehiculo_objetivo"
        | "infraccion"
        | "hecho_visual"
        | "evaluacion_autenticidad"
        | "senal"
        | "contexto"
        | "otro"
      cardinalidad_hecho: "unico" | "multiple"
      categoria_infraccion: "A" | "B" | "C" | "D" | "E" | "F"
      categoria_motivo:
        | "evidencia_insuficiente"
        | "fraude_sospechado"
        | "no_es_infraccion"
        | "duplicado"
        | "datos_incompletos"
        | "fuera_de_jurisdiccion"
        | "otro"
      categoria_muestra:
        | "autentica"
        | "recaptura"
        | "editada"
        | "ia_generada"
        | "duplicada"
        | "adversarial"
      consumidor_analisis: "worker" | "simulador"
      decision_umbral: "descartar" | "revisar" | "aceptar"
      estado_analisis:
        | "pendiente"
        | "en_proceso"
        | "completado"
        | "incompleto"
        | "fallido"
        | "cancelado"
      estado_consulta_normativa:
        | "en_proceso"
        | "completada"
        | "sin_resultados"
        | "fallida"
      estado_etapa: "pendiente" | "ok" | "fallido" | "omitida"
      estado_evaluacion_normativa:
        | "en_proceso"
        | "con_candidatas"
        | "sin_coincidencias"
        | "datos_insuficientes"
        | "fallida"
      estado_exportacion_entrenamiento: "abierta" | "completada" | "fallida"
      estado_extraccion_visual: "en_proceso" | "valida" | "invalida" | "fallida"
      estado_neurocnt_ejecucion:
        | "pendiente"
        | "en_proceso"
        | "completada"
        | "completada_con_omisiones"
        | "fallida_reintentable"
        | "fallida_definitiva"
      estado_perfil: "borrador" | "vigente" | "retirado"
      estado_reporte:
        | "recibido"
        | "en_analisis"
        | "error_analisis"
        | "descartado"
        | "en_revision"
        | "aprobado"
        | "rechazado"
        | "devuelto"
        | "duplicado"
        | "purgado"
      estado_sello: "pendiente" | "confirmado" | "fallido"
      estado_senal: "evaluada" | "omitida" | "fallida" | "shadow"
      estado_version: "borrador" | "validado" | "activo" | "retirado"
      etapa_analisis:
        | "integridad"
        | "exif_gps"
        | "contexto"
        | "duplicados"
        | "recaptura"
        | "ia_generada"
        | "splicing"
        | "redaccion"
        | "deteccion"
        | "ocr_placa"
        | "runt"
        | "motor_reglas"
        | "clasificacion_vlm"
        | "embeddings"
        | "miniatura"
        | "score"
        | "comparador_vehiculo"
      familia_senal:
        | "metadatos"
        | "gps_hora"
        | "contexto"
        | "duplicado"
        | "recaptura"
        | "ia_generada"
        | "splicing"
        | "procedencia"
        | "hash_cliente"
        | "calidad"
        | "captura"
      fuente_clasificacion: "vlm" | "motor_reglas" | "humano" | "neurocnt"
      fuente_sugerencia:
        | "ocr"
        | "analisis"
        | "declarado"
        | "dispositivo"
        | "vlm"
        | "motor_reglas"
        | "neurocnt"
        | "neurocnt_percepcion"
        | "pixelguard"
        | "contexto"
        | "sistema"
      nivel_entrenamiento: "completo" | "reducido"
      objetivo_retroalimentacion:
        | "vehiculo"
        | "reporte"
        | "clasificacion"
        | "hecho"
        | "score"
        | "senal"
      objetivo_sello: "evidencia" | "expediente"
      origen_captura: "live" | "galeria" | "desconocido"
      origen_dato: "real" | "simulado"
      politica_senal: "bloqueante" | "degradante" | "informativa"
      posicion_digito: "ultimo" | "primero"
      proveedor_sello: "opentimestamps" | "rfc3161"
      resultado_auditoria: "ok" | "error" | "denegado"
      rol_usuario: "ciudadano" | "validador" | "administrador"
      tipo_evidencia: "original" | "redactada" | "miniatura" | "mapa_forense"
      tipo_fuente_normativa:
        | "ley"
        | "resolucion"
        | "decreto_local"
        | "catalogo_institucional"
      tipo_modelo:
        | "vlm"
        | "redaccion"
        | "ocr"
        | "detector_ia"
        | "recaptura"
        | "embedding"
        | "hash_perceptual"
        | "splicing"
        | "deteccion_objetos"
        | "motor_reglas"
        | "llm"
      tipo_territorio:
        | "municipio"
        | "comuna"
        | "corregimiento"
        | "barrio"
        | "vereda"
        | "area_institucional"
        | "area_especial"
      tipo_valor_hecho: "texto" | "numero" | "booleano"
      tipo_vehiculo:
        | "carro"
        | "moto"
        | "taxi"
        | "bus"
        | "camion"
        | "bicicleta"
        | "otro"
      veredicto_retroalimentacion:
        | "correcto"
        | "incorrecto"
        | "parcial"
        | "no_evaluable"
      via_decision: "backoffice" | "mcp" | "api"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  antifraude: {
    Enums: {},
  },
  public: {
    Enums: {
      accion_custodia: [
        "reporte_creado",
        "evidencia_recibida",
        "evidencia_verificada",
        "analisis_encolado",
        "analisis_iniciado",
        "analisis_completado",
        "analisis_fallido",
        "analisis_reintentado",
        "evidencia_derivada_creada",
        "score_calculado",
        "clasificacion_generada",
        "expediente_asignado",
        "estado_cambiado",
        "decision_registrada",
        "evidencia_accedida",
        "sello_solicitado",
        "sello_confirmado",
        "duplicado_marcado",
        "retencion_solicitada",
        "retencion_evidencia_borrada",
        "retencion_datos_anonimizados",
        "reporte_purgado",
        "neurocnt_estado",
      ],
      accion_decision: ["aprobar", "rechazar", "devolver", "marcar_duplicado"],
      accion_retencion: [
        "borrar_objeto",
        "anonimizar",
        "purgar_reporte",
        "borrar_filas",
      ],
      actor_tipo: [
        "ciudadano",
        "validador",
        "administrador",
        "sistema",
        "ia",
        "integracion",
        "anonimo",
      ],
      campo_retroalimentacion: [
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
        "otro",
      ],
      cardinalidad_hecho: ["unico", "multiple"],
      categoria_infraccion: ["A", "B", "C", "D", "E", "F"],
      categoria_motivo: [
        "evidencia_insuficiente",
        "fraude_sospechado",
        "no_es_infraccion",
        "duplicado",
        "datos_incompletos",
        "fuera_de_jurisdiccion",
        "otro",
      ],
      categoria_muestra: [
        "autentica",
        "recaptura",
        "editada",
        "ia_generada",
        "duplicada",
        "adversarial",
      ],
      consumidor_analisis: ["worker", "simulador"],
      decision_umbral: ["descartar", "revisar", "aceptar"],
      estado_analisis: [
        "pendiente",
        "en_proceso",
        "completado",
        "incompleto",
        "fallido",
        "cancelado",
      ],
      estado_consulta_normativa: [
        "en_proceso",
        "completada",
        "sin_resultados",
        "fallida",
      ],
      estado_etapa: ["pendiente", "ok", "fallido", "omitida"],
      estado_evaluacion_normativa: [
        "en_proceso",
        "con_candidatas",
        "sin_coincidencias",
        "datos_insuficientes",
        "fallida",
      ],
      estado_exportacion_entrenamiento: ["abierta", "completada", "fallida"],
      estado_extraccion_visual: ["en_proceso", "valida", "invalida", "fallida"],
      estado_neurocnt_ejecucion: [
        "pendiente",
        "en_proceso",
        "completada",
        "completada_con_omisiones",
        "fallida_reintentable",
        "fallida_definitiva",
      ],
      estado_perfil: ["borrador", "vigente", "retirado"],
      estado_reporte: [
        "recibido",
        "en_analisis",
        "error_analisis",
        "descartado",
        "en_revision",
        "aprobado",
        "rechazado",
        "devuelto",
        "duplicado",
        "purgado",
      ],
      estado_sello: ["pendiente", "confirmado", "fallido"],
      estado_senal: ["evaluada", "omitida", "fallida", "shadow"],
      estado_version: ["borrador", "validado", "activo", "retirado"],
      etapa_analisis: [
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
        "comparador_vehiculo",
      ],
      familia_senal: [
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
        "captura",
      ],
      fuente_clasificacion: ["vlm", "motor_reglas", "humano", "neurocnt"],
      fuente_sugerencia: [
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
        "sistema",
      ],
      nivel_entrenamiento: ["completo", "reducido"],
      objetivo_retroalimentacion: [
        "vehiculo",
        "reporte",
        "clasificacion",
        "hecho",
        "score",
        "senal",
      ],
      objetivo_sello: ["evidencia", "expediente"],
      origen_captura: ["live", "galeria", "desconocido"],
      origen_dato: ["real", "simulado"],
      politica_senal: ["bloqueante", "degradante", "informativa"],
      posicion_digito: ["ultimo", "primero"],
      proveedor_sello: ["opentimestamps", "rfc3161"],
      resultado_auditoria: ["ok", "error", "denegado"],
      rol_usuario: ["ciudadano", "validador", "administrador"],
      tipo_evidencia: ["original", "redactada", "miniatura", "mapa_forense"],
      tipo_fuente_normativa: [
        "ley",
        "resolucion",
        "decreto_local",
        "catalogo_institucional",
      ],
      tipo_modelo: [
        "vlm",
        "redaccion",
        "ocr",
        "detector_ia",
        "recaptura",
        "embedding",
        "hash_perceptual",
        "splicing",
        "deteccion_objetos",
        "motor_reglas",
        "llm",
      ],
      tipo_territorio: [
        "municipio",
        "comuna",
        "corregimiento",
        "barrio",
        "vereda",
        "area_institucional",
        "area_especial",
      ],
      tipo_valor_hecho: ["texto", "numero", "booleano"],
      tipo_vehiculo: [
        "carro",
        "moto",
        "taxi",
        "bus",
        "camion",
        "bicicleta",
        "otro",
      ],
      veredicto_retroalimentacion: [
        "correcto",
        "incorrecto",
        "parcial",
        "no_evaluable",
      ],
      via_decision: ["backoffice", "mcp", "api"],
    },
  },
} as const
