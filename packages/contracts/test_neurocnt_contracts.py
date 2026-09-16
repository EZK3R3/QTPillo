"""Boundary fixtures exercise closed payloads, typed facts and lifecycle coherence."""
import copy
import json
import unittest
from check_contracts import SCHEMAS, expand
from jsonschema import Draft202012Validator
import neurocnt_contracts
import pg_jsonschema_contracts

U='11111111-1111-4111-8111-111111111111'

def payload(name, **values): return {'schema_version':f'neurocnt_{name}.v1',**values}
FACT={'clave':'conductor.casco','catalogo_version':1,'valor':'ausente','indeterminado':False,'confianza':0.9}
SUPPORT={'evidencia_id':U,'bbox':[0.2,0.2,0.1,0.1],'descripcion':'Cabeza observable'}
CASE=payload('caso_clasificacion',ejecucion_id=U,hechos=[dict(FACT,hecho_id=U)],contexto={'disponible':False,'ciudad_id':None,'fecha_hora_local':None},vehiculo=None,capacidades_evaluables=['casco'],capacidades_omitidas=[])
FRAGMENT={'orden':1,'url_final':'https://www.mintransporte.gov.co/norma','titulo':'Norma','referencia_detectada':None,'fragmento_snapshot':'Fragmento institucional de prueba','hash_fragmento':'a'*64,'recuperado_en':'2026-09-09T12:00:00Z','puntaje_recuperacion':None}
CONSULTA={'consulta_id':U,'fuente_id':U,'estado':'completada','resultados':[FRAGMENT]}
CANDIDATE={'codigo':'C24','literal':None,'confianza':0.9,'hechos_ids':[U],'soportes_normativos':[{'consulta_id':U,'resultado_orden':1}],'explicacion':'Hecho respaldado por fragmento entregado.','incertidumbres':[]}
VALID={
 'trabajo':payload('trabajo',analisis_id=U,reporte_id=U,pipeline_version='neurocnt.v1',idempotency_key='job:1'),
 'solicitud_visual':payload('solicitud_visual',extraccion_id=U,modelo_id=U,prompt_version='observacion.v1',schema_salida='neurocnt_hechos_visuales.v1',catalogo_version=1,evidencias=[{'evidencia_id':U,'orden':1,'transformacion_version':'minimizada.v1','mime_type':'image/jpeg','bytes':1024,'longitud_px':100,'altura_px':100}],catalogo=[{'clave':'conductor.casco','tipo_valor':'texto','valores_permitidos':['presente','ausente'],'cardinalidad':'unico','requiere_soporte_visual':True,'version':1}]),
 'hechos_visuales':payload('hechos_visuales',hechos=[dict(FACT,soportes=[SUPPORT])]),
 'caso_clasificacion':CASE,
 'solicitud_consulta_normativa':payload('solicitud_consulta_normativa',ejecucion_id=U,fuente_id=U,hechos=[dict(FACT,hecho_id=U)],jurisdiccion=None,fecha=None,codigos_habilitados=['C24']),
 'resultado_consulta_normativa':payload('resultado_consulta_normativa',consultas=[CONSULTA]),
 'solicitud_evaluacion_normativa':payload('solicitud_evaluacion_normativa',evaluacion_id=U,modelo_id=U,prompt_version='evaluacion.v1',schema_salida='neurocnt_resultado_normativo.v1',catalogo_version=1,confianza_version='declarada.v1',caso=CASE,consultas=[CONSULTA],catalogo_habilitado=[{'codigo':'C24','literal':None}]),
 'resultado_normativo':payload('resultado_normativo',estado='con_candidatas',candidatas=[CANDIDATE],omisiones=[]),
 'completado':payload('completado',ejecucion_id=U,analisis_id=U,estado='completada',clasificaciones_ids=[U],capacidades_omitidas=[]),
 'error':payload('error',ejecucion_id=U,codigo='salida_vlm_invalida',reintentable=True,etapa='extraccion_visual',mensaje_seguro='Salida fuera de contrato.'),
}

def validator(name):
 s=json.loads((SCHEMAS/f'neurocnt_{name}.v1.json').read_text(encoding='utf8'))
 return Draft202012Validator(expand(s,s))

class NeuroCNTContracts(unittest.TestCase):
 def test_all_valid_and_closed(self):
  for name, data in VALID.items():
   with self.subTest(name=name):
    validator(name).validate(data)
    for field in ['placa','base64','signed_url','chain_of_thought','secret']:
     self.assertFalse(validator(name).is_valid(dict(data,**{field:'forbidden'})))
    self.assertFalse(validator(name).is_valid(dict(data,schema_version='unpublished')))
    self.assertFalse(validator(name).is_valid({}))
 def test_observable_fact_types_and_indeterminado(self):
  for key,value in [('conductor.casco','presente'),('vehiculo.tipo','motocicleta'),('vehiculo.posicion','anden'),('calzada.bloqueada',True),('personas.cantidad',2)]:
   data=copy.deepcopy(VALID['hechos_visuales']);f=data['hechos'][0];f.update(clave=key,valor=value)
   validator('hechos_visuales').validate(data)
   f['valor']={};self.assertFalse(validator('hechos_visuales').is_valid(data))
   f.update(indeterminado=True,valor=None);validator('hechos_visuales').validate(data)
   f['valor']=value;self.assertFalse(validator('hechos_visuales').is_valid(data))
  for key,value in [('codigo','C24'),('conductor.casco','infractor'),('personas.cantidad',1.5),('calzada.bloqueada','true')]:
   data=copy.deepcopy(VALID['hechos_visuales']);data['hechos'][0].update(clave=key,valor=value)
   self.assertFalse(validator('hechos_visuales').is_valid(data))
 def test_candidate_state_and_support(self):
  for state in ['sin_coincidencias','datos_insuficientes','fallida']:
   data=copy.deepcopy(VALID['resultado_normativo']);data['estado']=state
   self.assertFalse(validator('resultado_normativo').is_valid(data))
   data['candidatas']=[];validator('resultado_normativo').validate(data)
  for field in ['hechos_ids','soportes_normativos']:
   data=copy.deepcopy(VALID['resultado_normativo']);data['candidatas'][0][field]=[]
   self.assertFalse(validator('resultado_normativo').is_valid(data))
  data=copy.deepcopy(VALID['resultado_normativo']);data['candidatas']=[]
  self.assertFalse(validator('resultado_normativo').is_valid(data))
 def test_safe_web_boundary(self):
  for url in ['http://example.gov/norma','https://example.gov/norma?token=secret','https://user:pass@example.gov/norma','https://example.gov/%61','https://example.gov/#secret']:
   data=copy.deepcopy(VALID['resultado_consulta_normativa']);data['consultas'][0]['resultados'][0]['url_final']=url
   self.assertFalse(validator('resultado_consulta_normativa').is_valid(data),url)
  for field in ['placa','vehiculo','coordenadas','terminos_libres']:
   data=copy.deepcopy(VALID['solicitud_consulta_normativa']);data[field]='unsafe'
   self.assertFalse(validator('solicitud_consulta_normativa').is_valid(data))
 def test_no_results_and_complete_input(self):
  data=copy.deepcopy(VALID['resultado_consulta_normativa']);data['consultas'][0]['estado']='sin_resultados'
  self.assertFalse(validator('resultado_consulta_normativa').is_valid(data))
  data['consultas'][0]['resultados']=[];validator('resultado_consulta_normativa').validate(data)
  data=copy.deepcopy(VALID['solicitud_evaluacion_normativa']);data['caso']['hechos']=[];data['consultas']=[]
  validator('solicitud_evaluacion_normativa').validate(data)
  del data['prompt_version'];self.assertFalse(validator('solicitud_evaluacion_normativa').is_valid(data))
 def test_omissions_and_bounds(self):
  data=copy.deepcopy(VALID['completado']);data['estado']='completada_con_omisiones'
  self.assertFalse(validator('completado').is_valid(data))
  data['capacidades_omitidas']=[{'capacidad':'restriccion_por_placa','motivo':'ocr_ausente'}];validator('completado').validate(data)
  data=copy.deepcopy(VALID['hechos_visuales']);data['hechos'][0]['soportes'][0]['bbox'][2]=0
  validator('hechos_visuales').validate(data)
  self.assertEqual(pg_jsonschema_contracts.bbox_sin_area(data),['hechos[0].soportes[0].bbox[2]: not greater than 0'])
 def test_forward_migration_parity(self): neurocnt_contracts.check()

if __name__=='__main__': unittest.main()
